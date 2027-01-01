/**
 * The engine JaiRA for Windows carries beside its window (decision 0034 §2):
 * `engine\{node.exe, cli\, node_modules\, builtin\, tailnet\, jaira.cmd}`.
 *
 * One staging for both the release (`dist.mjs`) and a build run from this checkout (`dev.mjs`), so a
 * window opened by `npm run app:native` runs the engine an installed one runs: the pinned Node, the CLI
 * bundle and the modules it loads by name, installed as the installer has them. The person, 2026-12-03:
 * "it should be as close to possible as how the real build works" (it had been the checkout's Electron
 * as a windowless main, which no JaiRA for Windows install has).
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stageCli } from "../../app/packageCli.mjs";
import { buildSandbox } from "../../app/buildSandbox.mjs";
import { buildTailnet, replaceLoaded, TAILNET_ADDON, TAILNET_OUT } from "../../app/buildTailnet.mjs";
import { prune, RUNTIME_MODULES, installedVersion } from "../../app/runtimeModules.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..", "..");
const appDir = join(repo, "packages", "app");

/** The Node the engine runs on: the current LTS, as development runs on (checked against Node's own sums). */
export const NODE_VERSION = "26.13.1";

/** Whether two files hold the same bytes. */
function sameFile(a, b) {
  if (statSync(a).size !== statSync(b).size) return false;
  return createHash("sha256").update(readFileSync(a)).digest("hex") === createHash("sha256").update(readFileSync(b)).digest("hex");
}

function run(command, argv, options = {}) {
  console.log(`engine: $ ${basename(command)} ${argv.join(" ")}`);
  const done = spawnSync(command, argv, { stdio: "inherit", shell: /\.(cmd|bat)$/i.test(command), ...options });
  if (done.status !== 0) throw new Error(`${basename(command)} failed: exit ${done.status ?? done.signal}`);
}

/** The official Node for `arch`, checked against its SHASUMS256.txt, cached between builds. */
export async function nodeExe(arch) {
  const name = `node-v${NODE_VERSION}-win-${arch}`;
  const cache = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "jaira-build", name);
  const exe = join(cache, "node.exe");
  if (existsSync(exe)) return exe;
  const base = `https://nodejs.org/dist/v${NODE_VERSION}`;
  const sums = await (await fetch(`${base}/SHASUMS256.txt`)).text();
  const want = sums.split(/\r?\n/).find((l) => l.endsWith(`  ${name}.zip`))?.split(/\s+/)[0];
  if (want === undefined) throw new Error(`Node's sums do not list ${name}.zip`);
  console.log(`engine: downloading ${name}.zip`);
  const zip = Buffer.from(await (await fetch(`${base}/${name}.zip`)).arrayBuffer());
  const got = createHash("sha256").update(zip).digest("hex");
  if (got !== want) throw new Error(`${name}.zip does not match Node's SHASUMS256.txt`);
  const scratch = mkdtempSync(join(tmpdir(), "jaira-node-"));
  writeFileSync(join(scratch, "node.zip"), zip);
  // Windows' own tar (bsdtar) reads a zip, and by its full path: a Git Bash GNU tar earlier on the PATH (as
  // on GitHub's machines) takes `C:` for a remote host (as buildTailnet.mjs found).
  const tar = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
  run(tar, ["-xf", join(scratch, "node.zip"), "-C", scratch, `${name}/node.exe`, `${name}/LICENSE`]);
  mkdirSync(cache, { recursive: true });
  copyFileSync(join(scratch, name, "node.exe"), exe);
  copyFileSync(join(scratch, name, "LICENSE"), join(cache, "LICENSE"));
  rmSync(scratch, { recursive: true, force: true });
  return exe;
}

/**
 * Stage the engine into `engine` from the app's main build (`build:main`: `dist/builtin`,
 * `dist/plugins.json`, `dist/tailnet`).
 *
 * `reuseModules`: keep the `node_modules` already there when it was installed for the same modules at
 * the same versions (a build from this checkout, staged again on every run); the release always installs
 * them afresh. `fresh`: build Tailscale whatever is on disk, as the release does; a build from this
 * checkout takes the one `build:main` keeps current (`--if-stale`).
 */
export async function stageEngine(engine, { arch, version, reuseModules = false, fresh = true }) {
  mkdirSync(engine, { recursive: true });
  const node = await nodeExe(arch);
  // Not over the one a running engine staged here before runs on, when it is the same Node.
  if (!(existsSync(join(engine, "node.exe")) && sameFile(node, join(engine, "node.exe")))) copyFileSync(node, join(engine, "node.exe"));
  copyFileSync(join(dirname(node), "LICENSE"), join(engine, "node.LICENSE"));
  rmSync(join(engine, "cli"), { recursive: true, force: true });
  await stageCli(engine, Object.keys(RUNTIME_MODULES));
  const dependencies = Object.fromEntries(Object.keys(RUNTIME_MODULES).map((name) => [name, installedVersion(name)]));
  const manifest = `${JSON.stringify({ name: "jaira-engine", version, private: true, type: "module", dependencies }, null, 2)}\n`;
  const manifestFile = join(engine, "package.json");
  const installed = (name) => existsSync(join(engine, "node_modules", name, "package.json"));
  const before = reuseModules && existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, "utf8")).dependencies : undefined;
  const same = JSON.stringify(before) === JSON.stringify(dependencies);
  writeFileSync(manifestFile, manifest);
  if (!(same && Object.keys(RUNTIME_MODULES).every(installed))) {
    rmSync(join(engine, "node_modules"), { recursive: true, force: true });
    const install = ["install", "--omit=dev", "--no-audit", "--no-fund", "--ignore-scripts", "--no-package-lock"];
    try {
      run("npm.cmd", install, { cwd: engine });
    } catch (e) {
      // npm's cache can list what it no longer holds (2026-12-04: "ENOENT … content-v2 … while trying to
      // fetch https://registry.npmjs.org/typescript"), and fails every install that needs it until the cache
      // is verified, which drops those entries. Once, then the install again.
      console.warn(`engine: ${e.message}; verifying npm's cache and installing once more`);
      run("npm.cmd", ["cache", "verify"], { cwd: engine });
      run("npm.cmd", install, { cwd: engine });
    }
    for (const name of Object.keys(RUNTIME_MODULES)) {
      if (!installed(name)) throw new Error(`the engine did not install ${name}`);
    }
    prune(engine, "win32", arch);
  }
  rmSync(join(engine, "builtin"), { recursive: true, force: true });
  cpSync(join(appDir, "dist", "builtin"), join(engine, "builtin"), { recursive: true });
  if (fresh) await buildTailnet();
  // Tailscale, the addon the engine loads into its own process. Put as a build puts it (`replaceLoaded`):
  // a running engine staged here before has the old one loaded, which Windows lets be moved aside only.
  const addon = join(TAILNET_OUT, TAILNET_ADDON);
  if (existsSync(addon)) {
    mkdirSync(join(engine, "tailnet"), { recursive: true });
    const placed = join(engine, "tailnet", TAILNET_ADDON);
    if (!(existsSync(placed) && sameFile(addon, placed))) {
      copyFileSync(addon, `${placed}.next`);
      replaceLoaded(`${placed}.next`, placed);
    }
  } else console.warn("engine: no Tailscale was built (build:main says why): this engine runs without it");
  // What holds an agent's commands (decision 0036). Not over one a command is running in now.
  buildSandbox(join(engine, "sandbox"), arch);
  writeFileSync(
    join(engine, "jaira.cmd"),
    ["@echo off", "rem JaiRA for Windows' command line: the CLI on the Node this install ships (decision 0034 §2).", "setlocal", '"%~dp0node.exe" "%~dp0cli\\jaira.mjs" %*', "exit /b %ERRORLEVEL%", ""].join("\r\n"),
  );
}
