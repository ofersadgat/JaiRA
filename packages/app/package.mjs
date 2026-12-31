/**
 * Package the built app into an installer for THIS machine's platform and architecture
 * (decision 0011 §2). Run after `build.mjs` and the client build: `npm run dist`.
 *
 *   node package.mjs                 # installer(s) for this platform, into release/<version>/
 *   node package.mjs --dir           # the unpacked app only, no installer: quicker, and what the smoke test needs
 *   node package.mjs --skip-smoke    # do not launch the packaged app afterwards
 *
 * The stage, electron-builder's shared configuration and the packaged app's checks are the framework's
 * (`@mist-weaver-framework/desktop`, as topodiff's); what is JaiRA's is below.
 *
 * electron-builder never sees this package. It runs over a STAGED directory holding the bundle and a
 * generated `package.json` whose dependencies are only what the bundle loads by name at run time, so
 * nothing the workspace happens to have installed rides along — the two plugins least of all
 * (`@anthropic-ai/claude-agent-sdk`, `node-llama-cpp`): they are downloaded on demand (§6), and a
 * base installer without them is the point.
 *
 * Each architecture is built on its own machine, because an installed native package holds only its
 * own platform's binary; nothing here cross-builds.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { appRequire, builderConfig as sharedBuilderConfig, ciArguments, electronBuild, macGatekeeper, NIGHTLY_VERSION, packagedExecutable as sharedExecutable, stageApp as sharedStage } from "@mist-weaver-framework/desktop/package";
import { commandFiles, stageCli } from "./packageCli.mjs";
import { prune, RUNTIME_MODULES } from "./runtimeModules.mjs";
import { buildSandbox, SANDBOX_OUT } from "./buildSandbox.mjs";
import { buildTailnet, TAILNET_ADDON, TAILNET_OUT } from "./buildTailnet.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const require = appRequire(here);
const args = new Set(process.argv.slice(2));

const appPackage = JSON.parse(readFileSync(join(here, "package.json"), "utf8"));
const version = process.env.JAIRA_BUILD_VERSION ?? appPackage.version;
const electronVersion = require("electron/package.json").version;

/**
 * The feed, as `@jaira/shared` `updates.ts` has it (`UPDATE_FEED_REPOSITORY`) — repeated because this
 * script runs on plain Node, which cannot load that source. The nightly spelling is the framework's.
 */
const UPDATE_FEED = { owner: "ofersadgat", repo: "releases" };

/**
 * A mac build signed with a Developer ID (decision 0011, amended 2026-11-20): one given its certificate
 * in `CSC_LINK`, which the release workflow sets only when every signing secret is present. electron-builder
 * then signs every binary in the app with it, and notarizes and staples the app when `APPLE_API_KEY`,
 * `APPLE_API_KEY_ID` and `APPLE_API_ISSUER` name an App Store Connect key. Any other mac build, every
 * local one included, is signed ad hoc.
 */
const macSigned = process.platform === "darwin" && (process.env.CSC_LINK ?? "") !== "";

function stageApp() {
  const dist = join(here, "dist");
  for (const file of ["main.cjs", "preload.cjs", "tsProjectWorker.cjs", "mcpBridgeWorker.cjs", "client/index.html", "client/third-party-licenses.json", "builtin"]) {
    if (!existsSync(join(dist, file))) throw new Error(`dist/${file} is missing — run the build first (npm run build)`);
  }
  const stage = sharedStage({
    appDir: here,
    prefix: "jaira",
    runtimeModules: RUNTIME_MODULES,
    copy: (dir) => {
      cpSync(join(here, "entry.cjs"), join(dir, "entry.cjs"));
      cpSync(dist, join(dir, "dist"), {
        recursive: true,
        // `builtin/` and `sandbox/` ship as resources instead (see `extraResources`); the snapshot harness's output and
        // the license build's hand-over file are not part of the app.
        filter: (src) => {
          const rel = src.slice(dist.length).replace(/\\/g, "/");
          return !/^\/(builtin|sandbox|snapshot)(\/|$)/.test(rel) && rel !== "/main-modules.json";
        },
      });
    },
    manifest: {
      name: "jaira",
      productName: "JaiRA",
      version,
      description: appPackage.description ?? "JaiRA",
      author: "JaiRA",
      license: "UNLICENSED",
      private: true,
      main: "entry.cjs",
      // Read by the updater (`index.ts` `buildInfo`): a mac build installs updates only once it is
      // signed with a Developer ID, and says so here rather than finding out from Squirrel.Mac.
      jairaBuild: { macSigned },
    },
  });
  prune(stage);
  return stage;
}

/** The electron-builder configuration: the framework's, with JaiRA's own. */
function builderConfig(stage, output, command) {
  return sharedBuilderConfig({
    appId: "com.mistlabs.jaira",
    productName: "JaiRA",
    electronVersion,
    stage,
    output,
    version,
    macSigned,
    // The update feed (0011 §4): electron-builder writes it into `resources/app-update.yml` and writes
    // the channel's `latest*.yml` or `nightly*.yml` beside the installers; the release pipeline
    // publishes those, never electron-builder itself.
    publish: { provider: "github", owner: UPDATE_FEED.owner, repo: UPDATE_FEED.repo, releaseType: NIGHTLY_VERSION.test(version) ? "prerelease" : "release" },
    maintainer: "JaiRA",
    files: ["entry.cjs", "dist/**", "cli/**", "node_modules/**", "package.json"],
    config: {
      // Read with plain `node:fs` from worker threads and by the TypeScript compiler host, so a real
      // directory: `defaultBuiltInDir` looks in `<resources>/builtin` first.
      // `bin/` holds the `jaira` command's wrapper (packageCli.mjs, decision 0011 §7).
      // `tailnet/` holds JaiRA's Tailscale, the addon the engine loads, found beside `builtin/` (`helperBinary`):
      // only it, not a copy a running engine still held when it was built again (`replaceLoaded`).
      extraResources: [
        { from: join(here, "dist", "builtin"), to: "builtin" },
        { from: command.bin, to: "bin" },
        { from: TAILNET_OUT, to: "tailnet", filter: [TAILNET_ADDON] },
        // `sandbox/` holds what holds an agent's commands (decision 0036), Windows' alone: a program, so a real file.
        ...(buildSandbox() ? [{ from: SANDBOX_OUT, to: "sandbox" }] : []),
      ],
      // The addon must be a real file to be loaded; the compiler reads its lib files off the real disk
      // (from a worker thread too).
      asarUnpack: ["**/*.node", "node_modules/typescript/**"],
      // The app's icon (scripts/appIcon.ps1 draws all three): the installer, the exe and the window
      // take Windows' from `win`; the Dock and Finder take the margined one from `mac`.
      win: { icon: join(here, "icons", "icon.ico") },
      nsis: command.nsisInclude !== undefined ? { include: command.nsisInclude } : {},
      // Under the hardened runtime, with electron-builder's own entitlements (JIT, unsigned executable
      // memory, no library validation), Developer ID or ad hoc alike.
      mac: { icon: join(here, "icons", "icon-mac.png") },
      // The app is `jaira-app`, so `jaira` on the PATH is the command line and not the window.
      linux: { icon: join(here, "icons", "icon.png"), executableName: "jaira-app" },
      deb: command.afterInstall !== undefined ? { afterInstall: command.afterInstall, afterRemove: command.afterRemove } : {},
    },
  });
}

/** Where electron-builder put the unpacked app's executable. */
const packagedExecutable = (output) => sharedExecutable(output, { win: "JaiRA.exe", mac: "JaiRA.app/Contents/MacOS/JaiRA", linux: "jaira-app" });

/** Run `packageProbe.cjs` with the packaged executable in Node mode; it says what it checks. */
function probe(exe) {
  const modules = [
    ...Object.keys(RUNTIME_MODULES).filter((m) => m !== "@modelcontextprotocol/sdk"),
    // The entry points declarative-ai actually imports: the package itself has no root export.
    "@modelcontextprotocol/sdk/server/index.js",
    "@modelcontextprotocol/sdk/client/stdio.js",
  ];
  const run = spawnSync(exe, [join(here, "packageProbe.cjs")], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", JAIRA_PROBE_MODULES: JSON.stringify(modules) },
    encoding: "utf8",
    timeout: 60_000,
  });
  process.stdout.write(run.stdout ?? "");
  if (run.status !== 0) throw new Error(`probe failed: exit ${run.status ?? run.signal}\n${run.stderr ?? ""}`);
}

/** The last lines of every log under `dir`, for an error: what a server said before its scratch home goes. */
function logsUnder(dir) {
  const found = [];
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".log")) found.push(`--- ${path}\n${readFileSync(path, "utf8").split(/\r?\n/).slice(-40).join("\n")}`);
    }
  };
  try {
    walk(dir);
  } catch {
    // Whatever was read is still worth showing.
  }
  return found.length > 0 ? `\n${found.join("\n")}` : "\n(no log file under the scratch home)";
}

/**
 * Run the packaged `jaira` command through its wrapper (decision 0011 §7), and the engine it starts
 * (decision 0012 §5):
 *
 *  - `plugin list` needs the CLI bundle to load from the asar in Node mode, reach SQLite-free code
 *    paths, and find its plugin manifest, and answers with JSON;
 *  - `serve --detach` starts the app's own Electron as a windowless main (`--serve`) — the one path a
 *    development build cannot take — and `server status` / `server stop` reach it over the pipe.
 */
function commandSmoke(exe) {
  const resources = process.platform === "darwin" ? join(dirname(exe), "..", "Resources") : join(dirname(exe), "resources");
  const home = mkdtempSync(join(tmpdir(), "jaira-smoke-cli-"));
  const wrapper = join(resources, "bin", process.platform === "win32" ? "jaira.cmd" : "jaira");
  const jaira = (...args) => {
    const run =
      process.platform === "win32"
        ? // `/s` strips the outermost pair of quotes, so the whole line is quoted once more.
          spawnSync(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", `""${wrapper}" --home "${home}" ${args.join(" ")}"`], { encoding: "utf8", timeout: 90_000, windowsVerbatimArguments: true })
        : spawnSync(wrapper, ["--home", home, ...args], { encoding: "utf8", timeout: 90_000 });
    let answer;
    try {
      answer = JSON.parse(run.stdout ?? "");
    } catch {
      answer = undefined;
    }
    return { run, answer, said: `exit ${run.status ?? run.signal}
${run.stdout ?? ""}${run.stderr ?? ""}` };
  };
  try {
    const listed = jaira("plugin", "list");
    if (listed.run.status !== 0 || !Array.isArray(listed.answer) || listed.answer.length === 0) throw new Error(`the jaira command failed: ${listed.said}`);
    console.log(`command: jaira plugin list answered ${listed.answer.length} plugins`);

    const served = jaira("serve", "--detach");
    if (served.run.status !== 0 || served.answer?.serving !== true) throw new Error(`jaira serve --detach failed: ${served.said}${logsUnder(home)}`);
    // A server that has just answered may be too busy to answer the next 1.5-second ping while it
    // finishes starting (it refreshes the catalog): `stuck` for a few seconds is not stuck. Seen on a
    // GitHub Windows machine, 2026-10-04.
    let status = jaira("server", "status");
    for (let tries = 0; tries < 15 && status.answer?.stuck !== undefined; tries += 1) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
      status = jaira("server", "status");
    }
    if (status.run.status !== 0 || status.answer?.host?.kind !== "server") throw new Error(`jaira server status failed: ${status.said}${logsUnder(home)}`);
    const stopped = jaira("server", "stop");
    if (stopped.run.status !== 0 || stopped.answer?.stopped !== true) throw new Error(`jaira server stop failed: ${stopped.said}`);
    console.log(`command: jaira serve hosted the engine windowless (pid ${served.answer.pid}), and jaira server stop ended it`);
  } finally {
    try {
      rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch (e) {
      console.warn(`left the command smoke test's scratch home at ${home}: ${e.message}`);
    }
  }
}

/**
 * Probe the packaged app's modules, then launch it against a scratch base root, let it open that
 * project (which opens its SQLite database) and render, and require a screenshot back. A wrong or
 * missing native binary, a runtime module left out of the stage, or a renderer that fails to load all
 * end here rather than on somebody's first launch.
 */
function smoke(output) {
  const exe = packagedExecutable(output);
  probe(exe);
  commandSmoke(exe);
  const home = mkdtempSync(join(tmpdir(), "jaira-smoke-home-"));
  const shot = join(output, "smoke.png");
  rmSync(shot, { force: true });
  console.log(`smoke test: ${exe}`);
  // On a CI machine, no sandbox on Linux and no GPU (`ciArguments`): under xvfb on GitHub's x64 machine
  // Chromium's display compositor failed (`UnknownVizError`, 2026-10-04), and GitHub's Intel Mac
  // (macos-15-intel) is a VM whose EGL display never initialised (every mac-x64 nightly from 2026-11-21).
  const run = spawnSync(exe, ciArguments(), {
    env: { ...process.env, JAIRA_HOME: home, JAIRA_CAPTURE: shot, JAIRA_CAPTURE_DELAY_MS: "4000", ELECTRON_ENABLE_LOGGING: "1" },
    encoding: "utf8",
    timeout: 120_000,
  });
  // Windows can hold the database a moment after the app has exited (a scanner reading the new file),
  // so the scratch home is removed with retries, and one that still will not go is left with a warning
  // rather than failing a build whose app has already proved itself.
  try {
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch (e) {
    console.warn(`left the smoke test's scratch home at ${home}: ${e.message}`);
  }
  const out = `${run.stdout ?? ""}${run.stderr ?? ""}`;
  if (run.status !== 0 || !existsSync(shot)) {
    console.error(out);
    throw new Error(`smoke test failed: exit ${run.status ?? run.signal}, ${existsSync(shot) ? "captured" : "no capture"}`);
  }
  console.log(`smoke test passed: ${shot}`);
}

const output = join(here, "release", version);
rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });
const stage = stageApp();
await stageCli(stage, Object.keys(RUNTIME_MODULES));
// JaiRA's Tailscale helper for this machine, shipped beside the built-in layer (decision 0013 §2).
await buildTailnet();
const command = commandFiles(stage);
try {
  await electronBuild(here, builderConfig(stage, output, command), { dir: args.has("--dir") });
} finally {
  rmSync(stage, { recursive: true, force: true });
}
if (macSigned) macGatekeeper(packagedExecutable(output));
if (!args.has("--skip-smoke")) smoke(output);
