/**
 * Run JaiRA for Windows from this checkout, built against the newest Windows SDK and the platform
 * toolset of the Visual Studio installed (the same choice as the release build, `toolchain.mjs`).
 *
 * `npm run app:native` (this package's `app`) — a production build, as `npm run app` is of the desktop's:
 *
 *   node scripts/dev.mjs --production     # the Release build with its bundle built in (production JavaScript, as Hermes bytecode), and opened. No Metro.
 *
 * `npm run dev:native` (this package's `dev`) — for working on it: the same optimized native code, loading
 * from Metro, which keeps running until Ctrl+C:
 *
 *   node scripts/dev.mjs                  # development JavaScript: fast refresh, React's warnings, the debugger
 *   node scripts/dev.mjs --prod-js        # production JavaScript from Metro, as bytecode (`bytecode.js`), debugger off: a production build's speed, and a change seen on reload
 *   node scripts/dev.mjs --prod-js --debugger   # the same with Hermes's debugger on (Metro's debugger can look into the window)
 *   node scripts/dev.mjs --debug          # the Debug build, as an MSIX (`react-native run-windows`): for the native code's debugger
 *   node scripts/dev.mjs --no-metro       # build and open only; Metro is someone else's
 *   node scripts/dev.mjs --debug -- --logging   # with --debug, anything after `--` goes to run-windows as it is
 *   node scripts/dev.mjs --any-engine     # keep the engine that runs, whatever build it is (see below)
 *   node scripts/dev.mjs --force          # end an engine that agreed to stop and did not, to replace it
 *
 * Why neither is the Debug build unless asked (2026-12-01, the person: "make native dev perform at least
 * as fast as electron", then "what if we made `npm run app:native` run a production build by default?").
 * The Debug build ran the window's JavaScript thread at 50–70% of a core at rest and took seconds to draw
 * a block: React's development build calls into React Native's debugger for every element it makes
 * (`console.createTask`) and every component it draws (`performance.measure`), and in unoptimized C++
 * with the debug heap each such call cost 40–90 µs where a browser's costs under one. So the native code
 * is always built Release, unpackaged, as the installer ships it. For development it is built with
 * `UseBundle=false`, which leaves it loading from Metro (`windows/JaiRA/JaiRA.cpp`): development
 * JavaScript draws at about half a production build's speed, and keeps fast refresh.
 *
 * Each has its own build folder — `windows/<platform>/Release` and `windows/<platform>/Dev`
 * (`JairaDevBuild` in `JaiRA.vcxproj`) — so one is built and run while the other's window is open, and
 * neither recompiles for the other. Each closes only its own window, to replace it.
 *
 * The window is a client of this machine's engine (decision 0034): it finds the one the desktop or
 * `jaira serve` hosts. So first the engine is made this checkout's, as it is now (`scripts/ensureEngine.ts`):
 * built, and a server running anything else replaced by one running that build. A window that hosts it
 * is the person's to quit (2026-12-03: the window had joined the installed nightly from twelve days
 * before, which still had bugs the checkout had fixed; the person: "running `npm run app:native` should
 * make sure that everything has been compiled / is up to date before starting the client").
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildEnv, msbuildPath, windowsSdkFor } from "./toolchain.mjs";
import { patchRnw } from "./patchRnw.mjs";

const pkg = join(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const passIndex = argv.indexOf("--");
const own = passIndex === -1 ? argv : argv.slice(0, passIndex);
const passed = passIndex === -1 ? [] : argv.slice(passIndex + 1);
const production = own.includes("--production");
const say = (line) => console.log(`${production ? "app:native" : "dev:native"}: ${line}`);
const debug = own.includes("--debug");
const prodJs = own.includes("--prod-js");
const debuggerOn = !prodJs || own.includes("--debugger");
if (production && (debug || prodJs)) throw new Error("--production is the whole of a production build: for --debug or --prod-js, run without it (`npm run dev:native -- …`)");

if (process.platform !== "win32") throw new Error("JaiRA for Windows runs on Windows");
const arch = process.env.JAIRA_ARCH ?? process.arch;
if (arch !== "x64" && arch !== "arm64") throw new Error(`JaiRA for Windows is built for x64 or arm64, not ${arch}`);
const platform = arch === "arm64" ? "ARM64" : "x64";

// The engine the window will join: this checkout's, built as it is now.
{
  const repo = resolve(pkg, "..", "..");
  const tsx = createRequire(join(repo, "package.json")).resolve("tsx/cli");
  const engine = spawnSync(process.execPath, [tsx, join(repo, "scripts", "ensureEngine.ts"), "--as", production ? "app:native" : "dev:native", ...own.filter((flag) => flag === "--any-engine" || flag === "--force")], { cwd: repo, stdio: "inherit" });
  if (engine.status !== 0) process.exit(engine.status ?? 1);
}

// This package's own React Native (0.85, for react-native-windows), not the root's.
const cli = createRequire(join(pkg, "package.json")).resolve("react-native/cli.js");
const reactNative = (args, options) => spawn(process.execPath, [cli, ...args], { cwd: pkg, stdio: "inherit", ...options });

async function metroAnswers() {
  try {
    const res = await fetch("http://localhost:8081/status", { signal: AbortSignal.timeout(1500) });
    return (await res.text()).includes("packager-status:running");
  } catch {
    return false;
  }
}

let metro;
// A production build has its bundle in it: nothing serves it.
if (!production && !own.includes("--no-metro")) {
  if (await metroAnswers()) say("a Metro already answers on 8081; using it (stop it first if it is another app's, or one started before `metro.config.js` last changed)");
  else {
    say("starting Metro");
    metro = reactNative(["start"]);
    metro.on("exit", (code) => {
      say(`Metro ended (${code})`);
      process.exit(code ?? 0);
    });
    for (let i = 0; i < 60 && !(await metroAnswers()); i++) await new Promise((r) => setTimeout(r, 500));
  }
}

const { msbuild, toolset } = msbuildPath();
const sdk = windowsSdkFor(arch);
// react-native-windows is built from source with this package's patches (`patchRnw.mjs`).
patchRnw();
const fail = (status) => {
  metro?.kill();
  process.exit(status ?? 1);
};

if (debug) {
  say(`building Debug with ${toolset} and Windows SDK ${sdk}`);
  const run = spawnSync(
    process.execPath,
    [cli, "run-windows", "--arch", arch, "--no-packager", "--msbuildprops", `RunCodegenWindows=false,PlatformToolset=${toolset},WindowsTargetPlatformVersion=${sdk},ShouldUnsetParentConfigurationAndPlatform=false`, ...passed],
    { cwd: pkg, stdio: "inherit", env: buildEnv() },
  );
  if (run.status !== 0) fail(run.status);
} else {
  const exe = join(pkg, "windows", platform, production ? "Release" : "Dev", "JaiRA.exe");
  // The one this build replaces, if it is running: its files cannot be written while it is. Ended, not
  // closed: a close would run its exit step, which stops a server started for a window, the one
  // `ensureEngine.ts` has just made this checkout's. What that window knew of starting its server is not
  // lost with it: the server is marked as started for a window (`ENGINE_FOR_WINDOW_FILE`), so closing the
  // new window stops it.
  try {
    const stopped = execFileSync(
      "powershell.exe",
      ["-NoProfile", "-Command", `Get-Process JaiRA -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq '${exe.replace(/'/g, "''")}' } | ForEach-Object { Stop-Process -Id $_.Id -Confirm:$false; $_.Id }`],
      { encoding: "utf8" },
    ).trim();
    if (stopped !== "") say(`closed the window this build replaces (pid ${stopped.split(/\s+/).join(", ")})`);
  } catch {
    // None running, or not ours to stop: the build says so if a file is held.
  }
  const what = production ? "a production build: its bundle built in, as bytecode" : prodJs ? "optimized; production JavaScript as bytecode, from Metro" : "optimized; development JavaScript, from Metro";
  say(`building with ${toolset} and Windows SDK ${sdk} (${what})`);
  if (production) say("the bundle is made from scratch and compiled each time: a minute or two before the window opens");
  const built = spawnSync(
    msbuild,
    [
      join(pkg, "windows", "JaiRA.sln"),
      "/t:JaiRA",
      "/restore",
      "/m",
      "/nologo",
      "/v:minimal",
      "/p:Configuration=Release",
      `/p:Platform=${platform}`,
      "/p:RunCodegenWindows=false",
      // react-native-windows, built from source, is not in the solution: it builds for this configuration
      // and platform only when they are passed on to it.
      "/p:ShouldUnsetParentConfigurationAndPlatform=false",
      `/p:PlatformToolset=${toolset}`,
      `/p:WindowsTargetPlatformVersion=${sdk}`,
      "/p:WindowsAppSDKSelfContained=true",
      // Unpackaged, as the installer ships it: started as a program, nothing deployed.
      "/p:WindowsPackageType=None",
      // Production: the build makes the bundle and compiles it to bytecode (react-native-windows'
      // `Bundle.Common.targets`), and the app loads it from beside itself. Development: no bundle built
      // in, and it loads from Metro (`BUNDLE` in `JaiRA.cpp`), built into folders of its own.
      ...(production ? [] : ["/p:UseBundle=false", "/p:JairaDevBuild=true"]),
    ],
    { cwd: pkg, stdio: "inherit", env: buildEnv() },
  );
  if (built.status !== 0) fail(built.status);
  // What a window served by Metro asks it for, and whether Hermes's debugger is on (`JaiRA.cpp` reads
  // both); a production build reads neither.
  const env = { ...process.env };
  delete env.JAIRA_JS;
  delete env.JAIRA_DEBUGGER;
  if (!production) Object.assign(env, { JAIRA_JS: prodJs ? "prod" : "dev", JAIRA_DEBUGGER: debuggerOn ? "on" : "off" });
  // An engine the window has to start itself (none answers: another window's close stopped it) is this
  // checkout's too, not the `jaira` on the PATH, which is the installed app's (`localEngine.ts`).
  if (!own.includes("--any-engine")) {
    const appDir = resolve(pkg, "..", "app");
    const electron = createRequire(join(appDir, "package.json"))("electron");
    env.JAIRA_ENGINE_COMMAND = `"${electron}" "${appDir}" --serve`;
  }
  const window = spawn(exe, [], { cwd: dirname(exe), detached: true, stdio: "ignore", env });
  window.unref();
  if (prodJs) say("the first start after a change compiles the bundle to bytecode: about half a minute before the window draws");
}
if (metro === undefined) {
  say("JaiRA for Windows is open");
  process.exit(0);
}
say("JaiRA for Windows is open; Metro keeps serving it until Ctrl+C");
