/**
 * Run JaiRA for Mac from this checkout.
 *
 *   node scripts/dev.mjs               # `npm run dev:mac`: the Debug build, loading from Metro (fast refresh, React's warnings), which keeps running until Ctrl+C
 *   node scripts/dev.mjs --production  # `npm run app:mac`: the Release build with its script built in, and opened. No Metro.
 *   node scripts/dev.mjs --no-metro    # build and open only; Metro is someone else's
 *   node scripts/dev.mjs --no-open     # build only
 *
 * The window is a client of this machine's engine, as JaiRA for Windows' is (decision 0034): it joins the
 * one that runs, and starts one itself when none does. So this checkout's engine is built (`build:main`)
 * and staged inside the built app as a release has it (`engine.mjs`: `Contents/Resources/engine/`, the
 * pinned Node, the CLI bundle, the built-in layer), and an engine the window starts is that one, started
 * as an installed app starts its own (`src/localEngine.ts`, `findOwnCommand`). An engine that already
 * runs is joined as it is, whatever build it is: nothing here replaces it, as
 * `packages/windows/scripts/dev.mjs` does for Windows (`scripts/ensureEngine.ts`, which knows Windows'
 * engine only).
 *
 * The native build is Xcode's (`macos/JaiRA.xcworkspace`, CocoaPods' pods beside it), unsigned: a signed
 * build is a release's, and asks the person for their keychain.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { applyPatches } from "@mist-weaver-framework/repo-tools/patches";
import { stageEngine } from "./engine.mjs";

const pkg = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = resolve(pkg, "..", "..");
const own = process.argv.slice(2);
const production = own.includes("--production");
const say = (line) => console.log(`${production ? "app:mac" : "dev:mac"}: ${line}`);

if (process.platform !== "darwin") throw new Error("JaiRA for Mac runs on a Mac");

const run = (command, args, options = {}) => {
  const done = spawnSync(command, args, { stdio: "inherit", ...options });
  if (done.status !== 0) process.exit(done.status ?? 1);
};

// The patches react-native-macos needs (the framework's patches/macos), in case an install skipped them.
applyPatches(repo, { log: (line) => (line.includes("applied") ? say(line) : undefined) });

// The engine the window starts when none runs: this checkout's, as it is now (staged below, once the app
// it goes into is built).
say("building the engine (packages/app, build:main)");
run("npm", ["--workspace", "@jaira/app", "run", "build:main"], { cwd: repo });

// The island pages (the code view, the editors, a published page, a canvas's board): web pages the build
// copies into the app (`macos/copy-resources.sh`), built again when a source they are made from is newer
// than the last build — the same stamp `packages/windows/scripts/dev.mjs` keeps.
{
  const built = join(repo, "packages", "client", "dist-island");
  const stamp = join(built, ".built");
  const newest = (dir) => {
    let at = 0;
    if (!existsSync(dir)) return at;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      const path = join(dir, entry.name);
      at = Math.max(at, entry.isDirectory() ? newest(path) : statSync(path).mtimeMs);
    }
    return at;
  };
  const sources = [
    join(repo, "packages", "client", "island"),
    join(repo, "packages", "app", "src", "renderer"),
    join(repo, "packages", "shared", "src"),
    join(repo, "packages", "dc-runtime", "src"),
    join(repo, "node_modules", "@mist-weaver-framework", "documenteditor", "src"),
  ];
  const last = existsSync(stamp) ? statSync(stamp).mtimeMs : 0;
  if (Math.max(...sources.map(newest)) > last) {
    say("building the island pages (their sources changed since the last build): a minute or two");
    run("npm", ["run", "build:island"], { cwd: join(repo, "packages", "client") });
    writeFileSync(stamp, new Date().toISOString());
  }
}

// CocoaPods' pods, when the lock file says more than what is installed.
{
  const lock = join(pkg, "macos", "Podfile.lock");
  const manifest = join(pkg, "macos", "Pods", "Manifest.lock");
  const same = existsSync(lock) && existsSync(manifest) && readFileSync(lock, "utf8") === readFileSync(manifest, "utf8");
  if (!same) {
    say("installing the pods (macos/Podfile): several minutes the first time");
    run("pod", ["install"], { cwd: join(pkg, "macos") });
  }
}

const configuration = production ? "Release" : "Debug";
const derived = join(pkg, "macos", "build", "derived");
say(`building the ${configuration} app (xcodebuild): long the first time, then only what changed`);
run(
  "xcodebuild",
  // This machine's architecture alone: a Release build is otherwise both (twice the compiling), and the
  // engine beside it is this machine's in any case.
  ["-workspace", "JaiRA.xcworkspace", "-scheme", "JaiRA-macOS", "-configuration", configuration, "-derivedDataPath", derived, "-quiet", `ARCHS=${process.arch === "arm64" ? "arm64" : "x86_64"}`, "ONLY_ACTIVE_ARCH=NO", "CODE_SIGNING_ALLOWED=NO"],
  { cwd: join(pkg, "macos") },
);
const app = join(derived, "Build", "Products", configuration, "JaiRA.app");
say(`built ${app}`);

{
  const engineDir = join(app, "Contents", "Resources", "engine");
  const version = JSON.parse(readFileSync(join(repo, "packages", "app", "package.json"), "utf8")).version;
  say(`staging the engine as a release has it (${engineDir})`);
  await stageEngine(engineDir, { arch: process.arch, version, reuseModules: true, fresh: false });
}

async function metroAnswers() {
  try {
    const res = await fetch("http://localhost:8081/status", { signal: AbortSignal.timeout(1500) });
    return (await res.text()).includes("packager-status:running");
  } catch {
    return false;
  }
}

let metro;
if (!production && !own.includes("--no-metro")) {
  if (await metroAnswers()) {
    say("Metro already answers on 8081: using it");
  } else {
    // This package's own React Native (0.83, for react-native-macos), not the root's.
    const cli = createRequire(join(pkg, "package.json")).resolve("react-native/cli.js");
    metro = spawn(process.execPath, [cli, "start", "--port", "8081"], { cwd: pkg, stdio: "inherit" });
    for (let i = 0; i < 60 && !(await metroAnswers()); i++) await new Promise((r) => setTimeout(r, 1000));
  }
}

if (!own.includes("--no-open")) {
  // A window of this build that is open is replaced: the binary under it has just changed.
  spawnSync("pkill", ["-f", join(app, "Contents", "MacOS", "JaiRA")]);
  say("opening the window");
  const window = spawn(join(app, "Contents", "MacOS", "JaiRA"), [], { stdio: "ignore", detached: metro === undefined });
  if (metro === undefined) window.unref();
  else {
    // Metro is this run's: it ends with the window, and the window with Ctrl+C.
    window.on("exit", () => metro.kill());
    process.on("SIGINT", () => {
      window.kill();
      metro.kill();
    });
  }
} else if (metro !== undefined) {
  process.on("SIGINT", () => metro.kill());
}
