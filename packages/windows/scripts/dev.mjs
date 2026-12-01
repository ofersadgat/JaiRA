/**
 * Run JaiRA for Windows from this checkout (`npm run app:native` at the root): Metro serving the
 * universal tree, and the app built, deployed and opened by `react-native run-windows` as a Debug MSIX
 * against the newest Windows SDK and the platform toolset of the Visual Studio installed (the same
 * choice as the release build, `toolchain.mjs`).
 *
 *   node scripts/dev.mjs                  # Metro (unless one already answers on 8081), then build and open
 *   node scripts/dev.mjs --no-metro       # build and open only; Metro is someone else's
 *   node scripts/dev.mjs -- --release     # anything after `--` goes to run-windows as it is
 *
 * Metro keeps running after the window opens, until Ctrl+C. The window is a client of this machine's
 * engine (decision 0034): it finds the one the desktop or `jaira serve` hosts.
 */
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { msbuildPath, windowsSdkFor } from "./toolchain.mjs";

const pkg = join(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const passIndex = argv.indexOf("--");
const own = passIndex === -1 ? argv : argv.slice(0, passIndex);
const passed = passIndex === -1 ? [] : argv.slice(passIndex + 1);
const say = (line) => console.log(`app:native: ${line}`);

if (process.platform !== "win32") throw new Error("JaiRA for Windows runs on Windows");
const arch = process.env.JAIRA_ARCH ?? process.arch;
if (arch !== "x64" && arch !== "arm64") throw new Error(`JaiRA for Windows is built for x64 or arm64, not ${arch}`);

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
if (!own.includes("--no-metro")) {
  if (await metroAnswers()) say("a Metro already answers on 8081; using it (stop it first if it is another app's)");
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

const { toolset } = msbuildPath();
const sdk = windowsSdkFor(arch);
say(`building with ${toolset} and Windows SDK ${sdk}`);
const run = spawnSync(
  process.execPath,
  [cli, "run-windows", "--arch", arch, "--no-packager", "--msbuildprops", `RunCodegenWindows=false,PlatformToolset=${toolset},WindowsTargetPlatformVersion=${sdk}`, ...passed],
  { cwd: pkg, stdio: "inherit" },
);
if (run.status !== 0) {
  metro?.kill();
  process.exit(run.status ?? 1);
}
if (metro === undefined) process.exit(0);
say("JaiRA for Windows is open; Metro keeps serving it until Ctrl+C");
