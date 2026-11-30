/**
 * Package JaiRA for Windows for THIS machine's architecture (decision 0034 §3): `npm run dist` in
 * packages/windows, into `release/<version>/`.
 *
 *   node scripts/dist.mjs                 # the installer, the MSIX when there is a certificate, and the smoke test
 *   node scripts/dist.mjs --skip-msix     # no MSIX
 *   node scripts/dist.mjs --skip-smoke    # do not start the packaged app afterwards
 *   node scripts/dist.mjs --skip-installer  # no NSIS installer (the MSIX alone, when iterating on it)
 *   node scripts/dist.mjs --skip-builds   # reuse the app's main build and this package's bundle as they are
 *
 * The version is `JAIRA_BUILD_VERSION`, else the app's own (packages/app/package.json): the same numbers
 * as Electron's line, released on their own. The MSIX is signed with `WINDOWS_MSIX_PFX` (base64) and
 * `WINDOWS_MSIX_PASSWORD`, read from the environment or the checkout's `.env.local`; without them it is
 * left out, with a warning.
 *
 * What it makes:
 *
 * 1. The app, unpackaged (`WindowsPackageType=None`) with the Windows App SDK self-contained, so a folder
 *    runs on any Windows 10 2004 or later with nothing installed beside it.
 * 2. Its engine (`engine\`): the pinned Node, the CLI bundle with the modules it loads by name
 *    (`RUNTIME_MODULES`), the built-in layer, the Tailscale helper, and `jaira.cmd` (§2).
 * 3. `JaiRA-for-Windows-Setup-<version>-<arch>.exe`: NSIS over that folder (installer/installer.nsi).
 * 4. `JaiRA-for-Windows-<version>-<arch>.msix`: the same app through the packaging project, the engine
 *    added, signed with the Mist certificate.
 * 5. `windows-build-<arch>.json`: each file's name, size and SHA-512, which publishing merges into the
 *    feed (`scripts/release/windowsFeed.mjs`).
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stageCli } from "../../app/packageCli.mjs";
import { buildTailnet, TAILNET_OUT } from "../../app/buildTailnet.mjs";
import { prune, RUNTIME_MODULES, installedVersion } from "../../app/runtimeModules.mjs";
import { msixVersion } from "./msixVersion.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const pkg = join(here, "..");
const repo = join(pkg, "..", "..");
const appDir = join(repo, "packages", "app");
const args = new Set(process.argv.slice(2));

/** The Node the engine runs on: the current LTS, as development runs on (checked against Node's own sums). */
export const NODE_VERSION = "26.13.1";

const arch = process.env.JAIRA_ARCH ?? process.arch;
if (arch !== "x64" && arch !== "arm64") throw new Error(`JaiRA for Windows is built for x64 or arm64, not ${arch}`);
const platform = arch === "arm64" ? "ARM64" : "x64";
const version = process.env.JAIRA_BUILD_VERSION ?? JSON.parse(readFileSync(join(appDir, "package.json"), "utf8")).version;
const say = (line) => console.log(`windows:dist: ${line}`);

function run(command, argv, options = {}) {
  // A password (signtool's `/p`) is never written to the log.
  const shown = argv.map((a, i) => (argv[i - 1] === "/p" && /signtool/i.test(command) ? "***" : a));
  say(`$ ${basename(command)} ${shown.join(" ")}`);
  const done = spawnSync(command, argv, { stdio: "inherit", shell: /\.(cmd|bat)$/i.test(command), ...options });
  if (done.status !== 0) throw new Error(`${basename(command)} failed: exit ${done.status ?? done.signal}`);
}

/** What `.env.local` says, for the signing secrets a local build reads from there. */
function envLocal() {
  const file = join(repo, ".env.local");
  if (!existsSync(file)) return {};
  const values = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (m !== null) values[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
  return values;
}

function sha512Of(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha512");
    createReadStream(file).on("data", (chunk) => hash.update(chunk)).on("end", () => resolve(hash.digest("base64"))).on("error", reject);
  });
}

// --- the tools -------------------------------------------------------------------------------------

function msbuildPath() {
  const vswhere = join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Microsoft Visual Studio", "Installer", "vswhere.exe");
  const found = execFileSync(vswhere, ["-latest", "-prerelease", "-products", "*", "-requires", "Microsoft.Component.MSBuild", "-find", "MSBuild\\**\\Bin\\MSBuild.exe"], { encoding: "utf8" }).trim().split(/\r?\n/)[0];
  if (!found) throw new Error("no MSBuild: install Visual Studio with the C++ desktop and UWP workloads");
  const major = Number(execFileSync(vswhere, ["-latest", "-prerelease", "-products", "*", "-property", "installationVersion"], { encoding: "utf8" }).split(".")[0]);
  return { msbuild: found, toolset: process.env.JAIRA_PLATFORM_TOOLSET ?? (major >= 18 ? "v145" : "v143") };
}

/**
 * The Windows SDK to build against: `JAIRA_WINDOWS_SDK`, else the newest installed with its headers and
 * this architecture's libraries. Not a fixed one: GitHub's Windows machines (Visual Studio 2026) have
 * 10.0.26100.0 and not the 10.0.22621.0 this was first built with (2026-11-30, MSB8036).
 */
function windowsSdk() {
  if (process.env.JAIRA_WINDOWS_SDK) return process.env.JAIRA_WINDOWS_SDK;
  const kits = join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Windows Kits", "10");
  const found = readdirSync(join(kits, "Include"))
    .filter((v) => /^10\.0\.\d+\.\d+$/.test(v) && existsSync(join(kits, "Include", v, "um", "windows.h")) && existsSync(join(kits, "Lib", v, "um", arch)))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
  if (found === undefined) throw new Error("no Windows 10/11 SDK with headers and libraries: install one with Visual Studio");
  return found;
}

/** A Windows SDK tool (makeappx, signtool), from the newest SDK that has it. */
function sdkTool(name) {
  const root = join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Windows Kits", "10", "bin");
  const versions = readdirSync(root).filter((d) => /^10\./.test(d)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  for (const v of versions) {
    const file = join(root, v, "x64", name);
    if (existsSync(file)) return file;
  }
  throw new Error(`no ${name} in the Windows SDK`);
}

async function makensis() {
  const require = createRequire(join(appDir, "package.json"));
  const { getMakeNsisPath } = require("app-builder-lib/out/toolsets/windows");
  return (await getMakeNsisPath("1.2.1")).path;
}

/** The official Node for this architecture, checked against its SHASUMS256.txt, cached between builds. */
async function nodeExe() {
  const name = `node-v${NODE_VERSION}-win-${arch}`;
  const cache = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "jaira-build", name);
  const exe = join(cache, "node.exe");
  if (existsSync(exe)) return exe;
  const base = `https://nodejs.org/dist/v${NODE_VERSION}`;
  const sums = await (await fetch(`${base}/SHASUMS256.txt`)).text();
  const want = sums.split(/\r?\n/).find((l) => l.endsWith(`  ${name}.zip`))?.split(/\s+/)[0];
  if (want === undefined) throw new Error(`Node's sums do not list ${name}.zip`);
  say(`downloading ${name}.zip`);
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

// --- the builds ------------------------------------------------------------------------------------

/** Release, for this architecture, as `run-windows` builds it but with the given packaging properties. */
function msbuild(target, extra) {
  const { msbuild: exe, toolset } = msbuildPath();
  run(
    exe,
    [
      join(pkg, "windows", "JaiRA.sln"),
      `/t:${target}`,
      "/restore",
      "/m",
      "/nologo",
      "/v:minimal",
      "/p:Configuration=Release",
      `/p:Platform=${platform}`,
      "/p:RunCodegenWindows=false",
      `/p:PlatformToolset=${toolset}`,
      `/p:WindowsTargetPlatformVersion=${windowsSdk()}`,
      "/p:WindowsAppSDKSelfContained=true",
      ...extra,
    ],
    { env: { ...process.env, PATH: `${join(process.env.ProgramFiles ?? "C:\\Program Files", "dotnet")};${process.env.PATH}` } },
  );
}

/**
 * What of the build output is not the app: debug symbols and source maps, and the Windows App SDK's
 * AI and machine-learning parts, which its metapackage brings and nothing here loads.
 */
const NOT_SHIPPED = [/\.pdb$/i, /^sourcemaps$/i, /^onnxruntime/i, /^DirectML\.dll$/i, /^Microsoft\.Windows\.AI\./i, /^Microsoft\.Windows\.Workloads/i, /^workloads.*\.json$/i, /^NpuDetect$/i, /^Microsoft\.Windows\.Vision/i, /^Microsoft\.Windows\.Internal\.Vision/i, /^Microsoft\.Graphics\.Imaging/i, /^Microsoft\.Windows\.SemanticSearch/i, /\.winmd$/i];

function stageApp(stage) {
  const built = join(pkg, "windows", platform, "Release");
  if (!existsSync(join(built, "JaiRA.exe"))) throw new Error(`no JaiRA.exe under ${built}`);
  cpSync(built, stage, { recursive: true, filter: (src) => src === built || !NOT_SHIPPED.some((re) => re.test(basename(src))) });
  for (const needed of ["Bundle\\index.windows.bundle", "licenses\\third-party-licenses.json", "Fonts", "Microsoft.ReactNative.dll"]) {
    if (!existsSync(join(stage, needed))) throw new Error(`the staged app has no ${needed}`);
  }
}

/** The engine beside the app (§2): `engine\{node.exe, cli\, node_modules\, builtin\, tailnet\, jaira.cmd}`. */
async function stageEngine(engine) {
  mkdirSync(engine, { recursive: true });
  const node = await nodeExe();
  copyFileSync(node, join(engine, "node.exe"));
  copyFileSync(join(dirname(node), "LICENSE"), join(engine, "node.LICENSE"));
  await stageCli(engine, Object.keys(RUNTIME_MODULES));
  const dependencies = Object.fromEntries(Object.keys(RUNTIME_MODULES).map((name) => [name, installedVersion(name)]));
  writeFileSync(join(engine, "package.json"), `${JSON.stringify({ name: "jaira-engine", version, private: true, type: "module", dependencies }, null, 2)}\n`);
  run("npm.cmd", ["install", "--omit=dev", "--no-audit", "--no-fund", "--ignore-scripts", "--no-package-lock"], { cwd: engine });
  for (const name of Object.keys(RUNTIME_MODULES)) {
    if (!existsSync(join(engine, "node_modules", name, "package.json"))) throw new Error(`the engine did not install ${name}`);
  }
  prune(engine, "win32", arch);
  cpSync(join(appDir, "dist", "builtin"), join(engine, "builtin"), { recursive: true });
  await buildTailnet();
  cpSync(TAILNET_OUT, join(engine, "tailnet"), { recursive: true });
  writeFileSync(
    join(engine, "jaira.cmd"),
    ["@echo off", "rem JaiRA for Windows' command line: the CLI on the Node this install ships (decision 0034 §2).", "setlocal", '"%~dp0node.exe" "%~dp0cli\\jaira.mjs" %*', "exit /b %ERRORLEVEL%", ""].join("\r\n"),
  );
}

/** The packaged engine answers: its command lists the plugins, and it serves and stops on a scratch root. */
function engineSmoke(engine) {
  const home = mkdtempSync(join(tmpdir(), "jaira-win-smoke-cli-"));
  const jaira = (...argv) => {
    const done = spawnSync(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", `""${join(engine, "jaira.cmd")}" ${argv.join(" ")}"`], {
      encoding: "utf8",
      timeout: 120_000,
      windowsVerbatimArguments: true,
      env: { ...process.env, JAIRA_HOME: home },
    });
    let answer;
    try {
      answer = JSON.parse(done.stdout ?? "");
    } catch {
      answer = undefined;
    }
    return { done, answer, said: `exit ${done.status ?? done.signal}\n${done.stdout ?? ""}${done.stderr ?? ""}` };
  };
  try {
    const listed = jaira("plugin", "list");
    if (listed.done.status !== 0 || !Array.isArray(listed.answer)) throw new Error(`the engine's jaira failed: ${listed.said}`);
    const served = jaira("serve", "--detach");
    if (served.done.status !== 0 || served.answer?.serving !== true) throw new Error(`jaira serve --detach failed: ${served.said}`);
    const stopped = jaira("server", "stop");
    if (stopped.answer?.stopped !== true) throw new Error(`jaira server stop failed: ${stopped.said}`);
    say(`engine: plugin list answered ${listed.answer.length} plugins; serve hosted it on Node (pid ${served.answer.pid}) and stop ended it`);
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
}

/**
 * The staged app starts, finds no engine on a scratch root, starts its OWN (Node from this stage), and
 * stays up; asked to close (a WM_CLOSE, as the window's ×), it stops the server it started.
 */
async function appSmoke(stage) {
  // The development switches would send the app elsewhere than the scratch root (localEngine.ts).
  for (const name of ["jaira-windows-home.txt", "jaira-windows-screen.txt"]) {
    if (existsSync(join(tmpdir(), name))) throw new Error(`%TEMP%\\${name} is a development switch: remove it before packaging, or the smoke test opens the app where it says`);
  }
  const home = mkdtempSync(join(tmpdir(), "jaira-win-smoke-home-"));
  const exe = join(stage, "JaiRA.exe");
  const child = spawn(exe, [], { env: { ...process.env, JAIRA_HOME: home }, stdio: "ignore", detached: false });
  const engineFile = join(home, "system", "engine.json");
  const until = async (ok, ms, what) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      if (ok()) return;
      if (child.exitCode !== null) throw new Error(`the app exited (${child.exitCode}) before ${what}`);
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error(`the app did not ${what} within ${ms / 1000} s`);
  };
  try {
    await until(() => existsSync(engineFile), 60_000, "start its engine");
    const started = JSON.parse(readFileSync(engineFile, "utf8"));
    const path = execFileSync("powershell.exe", ["-NoProfile", "-Command", `(Get-Process -Id ${started.pid}).Path`], { encoding: "utf8" }).trim();
    if (!path.toLowerCase().startsWith(join(stage, "engine").toLowerCase())) throw new Error(`the app's engine is not its own: ${path}`);
    say(`app: started its own engine (${started.kind}, pid ${started.pid}, ${path})`);
    await new Promise((r) => setTimeout(r, 5000));
    if (child.exitCode !== null) throw new Error(`the app exited (${child.exitCode}) after starting`);
    spawnSync("taskkill.exe", ["/PID", String(child.pid)]);
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline && existsSync(engineFile)) {
      const alive = spawnSync("powershell.exe", ["-NoProfile", "-Command", `[bool](Get-Process -Id ${started.pid} -ErrorAction SilentlyContinue)`], { encoding: "utf8" }).stdout.trim();
      if (alive !== "True") break;
      await new Promise((r) => setTimeout(r, 500));
    }
    say("app: closed, and the server it started stopped");
  } finally {
    if (child.exitCode === null) child.kill();
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
}

async function installer(stage, out) {
  const file = join(out, `JaiRA-for-Windows-Setup-${version}-${arch}.exe`);
  const fileVersion = msixVersion(version);
  run(await makensis(), [
    "/V2",
    `/DVERSION=${version}`,
    `/DFILEVERSION=${fileVersion}`,
    `/DSTAGE=${stage}`,
    `/DOUTFILE=${file}`,
    `/DTOOLS=${join(pkg, "installer", "tools.ps1")}`,
    `/DICON=${join(pkg, "windows", "JaiRA", "JaiRA.ico")}`,
    join(pkg, "installer", "installer.nsi"),
  ]);
  return file;
}

/** The release identity, in the packaging project's manifest for this build only (put back after). */
function withReleaseManifest(build) {
  const manifest = join(pkg, "windows", "JaiRA.Package", "Package.appxmanifest");
  const original = readFileSync(manifest, "utf8");
  const release = original
    .replace(/<Identity\s+Name="[^"]*"\s+Publisher="[^"]*"\s+Version="[^"]*"\s*\/>/, `<Identity\n    Name="Mist.JaiRAforWindows"\n    Publisher="CN=Mist"\n    Version="${msixVersion(version)}" />`)
    .replace(/<DisplayName>[^<]*<\/DisplayName>/, "<DisplayName>JaiRA for Windows</DisplayName>")
    .replace(/<PublisherDisplayName>[^<]*<\/PublisherDisplayName>/, "<PublisherDisplayName>Mist</PublisherDisplayName>")
    .replace(/(<uap:VisualElements\s+DisplayName=")[^"]*(")/, "$1JaiRA for Windows$2")
    .replace(/(Description=")[^"]*(")/, "$1JaiRA for Windows$2")
    // With the Windows App SDK self-contained, the packaging project lays the app out at the package's
    // root, not under `JaiRA\` as a development deploy does: the faces are `Fonts\…` there.
    .replace(/File="JaiRA\\Fonts\\/g, 'File="Fonts\\');
  if (!release.includes('Publisher="CN=Mist"')) throw new Error("could not set the MSIX's identity");
  writeFileSync(manifest, release);
  try {
    return build();
  } finally {
    writeFileSync(manifest, original);
  }
}

async function msix(engine, out, secrets) {
  const packages = mkdtempSync(join(tmpdir(), "jaira-msix-"));
  try {
    withReleaseManifest(() =>
      msbuild("JaiRA_Package", ["/p:AppxBundle=Never", "/p:UapAppxPackageBuildMode=SideloadOnly", "/p:AppxPackageSigningEnabled=false", "/p:GenerateAppxPackageOnBuild=true", `/p:AppxPackageDir=${packages}\\`]),
    );
    const built = [];
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) walk(join(dir, entry.name));
        else if (entry.name.endsWith(".msix")) built.push(join(dir, entry.name));
      }
    };
    walk(packages);
    if (built.length !== 1) throw new Error(`expected one .msix from the packaging project, found ${built.length}`);
    // The engine and the build's own record go in beside the executable; the package is made again.
    const layout = join(packages, "layout");
    run(sdkTool("makeappx.exe"), ["unpack", "/p", built[0], "/d", layout, "/o"]);
    for (const generated of ["AppxBlockMap.xml", "AppxSignature.p7x", "[Content_Types].xml", "AppxMetadata"]) rmSync(join(layout, generated), { recursive: true, force: true });
    // Wherever the packaging project put the executable: the root, with the SDK self-contained.
    const appRoot = existsSync(join(layout, "JaiRA.exe")) ? layout : join(layout, "JaiRA");
    cpSync(engine, join(appRoot, "engine"), { recursive: true });
    writeFileSync(join(appRoot, "build.json"), `${JSON.stringify({ version, flavor: "msix", arch }, null, 2)}\n`);
    const file = join(out, `JaiRA-for-Windows-${version}-${arch}.msix`);
    run(sdkTool("makeappx.exe"), ["pack", "/d", layout, "/p", file, "/h", "SHA256", "/o"]);
    const pfx = join(packages, "mist.pfx");
    writeFileSync(pfx, Buffer.from(secrets.pfx, "base64"));
    try {
      run(sdkTool("signtool.exe"), ["sign", "/fd", "SHA256", "/f", pfx, "/p", secrets.password, file]);
    } finally {
      rmSync(pfx, { force: true });
    }
    copyFileSync(join(pkg, "msix", "JaiRA-for-Windows.cer"), join(out, "JaiRA-for-Windows.cer"));
    return file;
  } finally {
    rmSync(packages, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}

// --- the build -------------------------------------------------------------------------------------

const out = join(pkg, "release", version);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
say(`JaiRA for Windows ${version}, ${arch}`);

if (!args.has("--skip-builds")) {
  // The engine's parts (plugins.json, builtin/, the workers) from the app's main build; this package's
  // release bundle and its licences.
  run("npm.cmd", ["run", "build:main"], { cwd: appDir });
  // The island pages (Monaco, CodeMirror, documents, artifacts), which the app carries as `island\`.
  run("npm.cmd", ["run", "build:island"], { cwd: join(repo, "packages", "client") });
  run("npm.cmd", ["run", "bundle"], { cwd: pkg });
  run("npm.cmd", ["run", "licenses"], { cwd: pkg });
}
msbuild("JaiRA", ["/p:WindowsPackageType=None"]);

const staging = mkdtempSync(join(tmpdir(), "jaira-win-stage-"));
const stage = join(staging, "app");
try {
  stageApp(stage);
  const engine = join(stage, "engine");
  await stageEngine(engine);
  writeFileSync(join(stage, "build.json"), `${JSON.stringify({ version, flavor: "unpackaged", arch }, null, 2)}\n`);
  const size = (dir) => readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? size(join(dir, e.name)) : statSync(join(dir, e.name)).size), 0);
  say(`staged: ${Math.round(size(stage) / 1e6)} MB (the engine ${Math.round(size(engine) / 1e6)} MB)`);
  engineSmoke(engine);
  if (!args.has("--skip-smoke")) await appSmoke(stage);

  const files = {};
  if (!args.has("--skip-installer")) {
    const setup = await installer(stage, out);
    files.installer = { name: basename(setup), size: statSync(setup).size, sha512: await sha512Of(setup) };
    say(`installer: ${setup} (${Math.round(files.installer.size / 1e6)} MB)`);
  }

  const local = envLocal();
  // Trimmed: a secret set from a pipe may end in a line break, which signtool would take as part of the password.
  const secrets = { pfx: (process.env.WINDOWS_MSIX_PFX || local.WINDOWS_MSIX_PFX || "").trim(), password: (process.env.WINDOWS_MSIX_PASSWORD || local.WINDOWS_MSIX_PASSWORD || "").trim() };
  if (args.has("--skip-msix")) say("no MSIX: --skip-msix");
  else if (!secrets.pfx || !secrets.password) console.warn("windows:dist: warning: no MSIX: WINDOWS_MSIX_PFX and WINDOWS_MSIX_PASSWORD are not set");
  else {
    const file = await msix(engine, out, secrets);
    files.msix = { name: basename(file), size: statSync(file).size, sha512: await sha512Of(file) };
    say(`msix: ${file} (${Math.round(files.msix.size / 1e6)} MB)`);
  }
  writeFileSync(join(out, `windows-build-${arch}.json`), `${JSON.stringify({ version, arch, msixVersion: msixVersion(version), files }, null, 2)}\n`);
} finally {
  // Never in the way of the error that ended the build.
  try {
    rmSync(staging, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch (e) {
    console.warn(`windows:dist: left the stage at ${staging}: ${e.message}`);
  }
}
say(`done: ${out}`);
