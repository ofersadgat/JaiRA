/**
 * Package JaiRA for Mac for THIS machine's architecture, as `packages/windows/scripts/dist.mjs` packages
 * JaiRA for Windows (decision 0034 §3): `npm run dist` in packages/macos (`npm run mac:dist` at the
 * root), into `release/<version>/`.
 *
 *   node scripts/dist.mjs                 # the app with its engine, the disk image and the zip, and the smoke tests
 *   node scripts/dist.mjs --skip-smoke    # do not start the packaged app afterwards (its window opens for some seconds)
 *   node scripts/dist.mjs --skip-builds   # reuse the app's main build and the island pages as they are
 *
 * The version is `JAIRA_BUILD_VERSION`, else the app's own (packages/app/package.json): the same numbers
 * as Electron's line, released on their own.
 *
 * Signing is the Electron build's, by the same names (`packages/app/package.mjs`, release.yml): with
 * `CSC_LINK` in the environment (the Developer ID Application certificate and its key: a `.p12` file's
 * path, or its base64; `CSC_KEY_PASSWORD` when it has a password) every binary is signed with it under
 * the hardened runtime, from a keychain made for this build and removed after it. With `APPLE_API_KEY`
 * (the `.p8` file), `APPLE_API_KEY_ID` and `APPLE_API_ISSUER` as well, the disk image and the app are
 * notarized and stapled. Without `CSC_LINK` the build is signed ad hoc: it runs here, and Gatekeeper
 * holds it on another Mac until the person allows it. The environment only, never `.env.local`: a
 * build from a checkout does not reach for a certificate.
 *
 * What it makes:
 *
 * 1. `JaiRA for Mac.app`: the Release build (Xcode's, this architecture), its script built in.
 * 2. Its engine inside it (`Contents/Resources/engine/`: the pinned Node, the CLI bundle with the modules
 *    it loads by name, the built-in layer, Tailscale, and `jaira`), which the window starts when no engine
 *    runs (`engine.mjs`), and the Licenses page's manifest (`licenses.mts`).
 * 3. `JaiRA-for-Mac-<version>-<arch>.dmg`: the app beside a link to Applications.
 * 4. `JaiRA-for-Mac-<version>-<arch>.zip`: the app alone.
 * 5. `macos-build-<arch>.json`: each file's name, size and SHA-512.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { closeSync, cpSync, createReadStream, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyPatches } from "@mist-weaver-framework/repo-tools/patches";
import { appleVersionOf } from "@mist-weaver-framework/release/versions";
import { stageEngine } from "./engine.mjs";

if (process.platform !== "darwin") throw new Error("JaiRA for Mac is packaged on a Mac");

const here = dirname(fileURLToPath(import.meta.url));
const pkg = join(here, "..");
const repo = join(pkg, "..", "..");
const appDir = join(repo, "packages", "app");
const args = new Set(process.argv.slice(2));
const env = process.env;

const arch = process.arch;
if (arch !== "x64" && arch !== "arm64") throw new Error(`JaiRA for Mac is built for x64 or arm64, not ${arch}`);
const version = env.JAIRA_BUILD_VERSION || JSON.parse(readFileSync(join(appDir, "package.json"), "utf8")).version;
const APP_NAME = "JaiRA for Mac";
const say = (line) => console.log(`mac:dist: ${line}`);

/** A tool run to the end. `secret` words are never written to the log. */
function run(command, argv, { secret = [], ...options } = {}) {
  const shown = argv.map((word) => (secret.includes(word) && word !== "" ? "***" : word));
  say(`$ ${basename(command)} ${shown.join(" ")}`);
  const done = spawnSync(command, argv, { stdio: "inherit", ...options });
  if (done.status !== 0) throw new Error(`${basename(command)} failed: exit ${done.status ?? done.signal}`);
}

/** A tool's output, or an error that says what it said. */
function read(command, argv, options = {}) {
  const done = spawnSync(command, argv, { encoding: "utf8", ...options });
  if (done.status !== 0) throw new Error(`${basename(command)} ${argv[0] ?? ""} failed: exit ${done.status ?? done.signal}\n${done.stdout ?? ""}${done.stderr ?? ""}`);
  return done.stdout;
}

const sha512Of = (file) =>
  new Promise((resolve, reject) => {
    const hash = createHash("sha512");
    createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("base64")));
  });

const size = (dir) => readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isSymbolicLink() ? 0 : e.isDirectory() ? size(join(dir, e.name)) : statSync(join(dir, e.name)).size), 0);

// --- signing ---------------------------------------------------------------------------------------

/** Whether a file is a program or a library (Mach-O, thin or fat), which is what a signature is put on. */
function isMachO(file) {
  const head = Buffer.alloc(4);
  const fd = openSync(file, "r");
  try {
    if (readSync(fd, head, 0, 4, 0) < 4) return false;
  } finally {
    closeSync(fd);
  }
  return [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca].includes(head.readUInt32BE(0));
}

function machOsUnder(dir) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) found.push(...machOsUnder(path));
    else if (entry.isFile() && isMachO(path)) found.push(path);
  }
  return found;
}

/**
 * The Developer ID this build signs with, in a keychain of its own, or undefined for an ad hoc build.
 * `done()` puts the person's keychain list back and removes the keychain.
 */
function developerId(scratch) {
  const link = (env.CSC_LINK ?? "").trim();
  if (link === "") return undefined;
  const p12 = existsSync(link) ? link : join(scratch, "developer-id.p12");
  if (p12 !== link) writeFileSync(p12, Buffer.from(link, "base64"));
  const p12Password = (env.CSC_KEY_PASSWORD ?? "").replace(/\r?\n$/, "");
  const keychain = join(scratch, "jaira-build.keychain-db");
  const password = randomBytes(24).toString("hex");
  const listed = read("security", ["list-keychains", "-d", "user"])
    .split("\n")
    .map((line) => line.trim().replace(/^"|"$/g, ""))
    .filter(Boolean);
  run("security", ["create-keychain", "-p", password, keychain], { secret: [password] });
  const done = () => {
    spawnSync("security", ["list-keychains", "-d", "user", "-s", ...listed]);
    spawnSync("security", ["delete-keychain", keychain]);
  };
  try {
    run("security", ["set-keychain-settings", "-lut", "21600", keychain]);
    run("security", ["unlock-keychain", "-p", password, keychain], { secret: [password] });
    run("security", ["import", p12, "-k", keychain, "-P", p12Password, "-T", "/usr/bin/codesign", "-T", "/usr/bin/security"], { secret: [p12Password] });
    // So codesign reads the key without a dialog.
    run("security", ["set-key-partition-list", "-S", "apple-tool:,apple:", "-s", "-k", password, keychain], { secret: [password], stdio: "ignore" });
    run("security", ["list-keychains", "-d", "user", "-s", keychain, ...listed]);
    const identities = read("security", ["find-identity", "-v", "-p", "codesigning", keychain]);
    const found = /^\s*\d+\)\s+([0-9A-F]{40})\s+"(Developer ID Application: [^"]+)"/m.exec(identities);
    if (found === null) throw new Error(`CSC_LINK holds no Developer ID Application identity:\n${identities}`);
    return { identity: found[1], name: found[2], keychain, done };
  } catch (e) {
    done();
    throw e;
  }
}

/**
 * Sign the app from the inside out: the engine's programs and libraries (Node under the entitlements a
 * JavaScript engine needs, `macos/engine.entitlements`), the frameworks, then the app itself.
 */
function sign(app, id) {
  const base = id === undefined ? ["--force", "--sign", "-"] : ["--force", "--sign", id.identity, "--keychain", id.keychain, "--options", "runtime", "--timestamp"];
  const codesign = (target, extra = []) => {
    const done = spawnSync("codesign", [...base, ...extra, target], { encoding: "utf8" });
    if (done.status !== 0) throw new Error(`codesign failed on ${target}: ${done.stderr || done.stdout}`);
  };
  const engine = join(app, "Contents", "Resources", "engine");
  const inEngine = machOsUnder(engine);
  for (const file of inEngine) codesign(file, file === join(engine, "node") ? ["--entitlements", join(pkg, "macos", "engine.entitlements")] : []);
  const frameworks = join(app, "Contents", "Frameworks");
  const inFrameworks = existsSync(frameworks) ? readdirSync(frameworks).map((name) => join(frameworks, name)) : [];
  for (const framework of inFrameworks) codesign(framework);
  codesign(app, ["--entitlements", join(pkg, "macos", "JaiRA-macOS", "JaiRA.entitlements")]);
  run("codesign", ["--verify", "--deep", "--strict", app]);
  say(`signed ${id === undefined ? "ad hoc" : `as ${id.name}`}: ${inEngine.length} of the engine's binaries, ${inFrameworks.length} framework(s), the app`);
}

/** Apple's notary keys, when all three are named. */
function notaryKeys() {
  const keys = { key: env.APPLE_API_KEY ?? "", id: env.APPLE_API_KEY_ID ?? "", issuer: env.APPLE_API_ISSUER ?? "" };
  return keys.key !== "" && keys.id !== "" && keys.issuer !== "" ? keys : undefined;
}

function notarize(file, keys) {
  run("xcrun", ["notarytool", "submit", file, "--key", keys.key, "--key-id", keys.id, "--issuer", keys.issuer, "--wait"], { secret: [keys.id, keys.issuer] });
}

// --- the smoke tests -------------------------------------------------------------------------------

/** The packaged engine answers: its command lists the plugins, and it serves and stops on a scratch root. */
function engineSmoke(engine) {
  const home = mkdtempSync(join(tmpdir(), "jaira-mac-smoke-cli-"));
  const jaira = (...argv) => {
    const done = spawnSync(join(engine, "jaira"), argv, { encoding: "utf8", timeout: 120_000, env: { ...env, JAIRA_HOME: home } });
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

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * The packaged app starts, finds no engine on a scratch root, starts its OWN (Node from inside its
 * bundle), and stays up; asked to end (SIGTERM, which it takes as Quit: `AppDelegate.mm`), it stops the
 * server it started.
 */
async function appSmoke(app) {
  // The development switch would send the app elsewhere than the scratch root (localEngine.ts).
  const devSwitch = join(tmpdir(), "jaira-macos-home.txt");
  if (existsSync(devSwitch)) throw new Error(`${devSwitch} is a development switch: remove it before packaging, or the smoke test opens the app where it says`);
  const home = mkdtempSync(join(tmpdir(), "jaira-mac-smoke-home-"));
  const child = spawn(join(app, "Contents", "MacOS", "JaiRA"), [], { env: { ...env, JAIRA_HOME: home, JAIRA_COMMAND: "", JAIRA_ENGINE_COMMAND: "" }, stdio: "ignore" });
  const engineFile = join(home, "system", "engine.json");
  const until = async (ok, ms, what) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      if (ok()) return;
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(`the app exited (${child.exitCode ?? child.signalCode}) before it could ${what}`);
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error(`the app did not ${what} within ${ms / 1000} s`);
  };
  let started;
  try {
    await until(() => existsSync(engineFile), 90_000, "start its engine");
    started = JSON.parse(readFileSync(engineFile, "utf8"));
    const path = read("ps", ["-o", "command=", "-p", String(started.pid)]).trim();
    // By its real path: the stage is under the temporary folder, which the system names two ways.
    if (!path.startsWith(realpathSync(join(app, "Contents", "Resources", "engine")))) throw new Error(`the app's engine is not its own: ${path}`);
    say(`app: started its own engine (${started.kind}, pid ${started.pid})`);
    await new Promise((r) => setTimeout(r, 5000));
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(`the app exited (${child.exitCode ?? child.signalCode}) after starting`);
    child.kill("SIGTERM");
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline && (child.exitCode === null && child.signalCode === null)) await new Promise((r) => setTimeout(r, 300));
    if (child.exitCode === null && child.signalCode === null) throw new Error("the app did not quit within 60 s of being asked");
    while (Date.now() < deadline && alive(started.pid)) await new Promise((r) => setTimeout(r, 500));
    if (alive(started.pid)) throw new Error(`the app quit and left the server it started running (pid ${started.pid})`);
    say("app: quit when asked, and the server it started stopped");
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    if (started !== undefined && alive(started.pid)) process.kill(started.pid, "SIGKILL");
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
}

// --- the build -------------------------------------------------------------------------------------

const out = join(pkg, "release", version);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
say(`${APP_NAME} ${version}, ${arch}`);

// react-native-macos is built from source with the framework's Mac patches (mist-weaver-framework
// patches/macos, which `patches apply` puts in at install too).
applyPatches(repo);
if (!args.has("--skip-builds")) {
  // The engine's parts (plugins.json, builtin/, Tailscale) from the app's main build.
  run("npm", ["run", "build:main"], { cwd: appDir });
  // The island pages (Monaco, CodeMirror, documents, artifacts), which the app carries as `island/`.
  run("npm", ["run", "build:island"], { cwd: join(repo, "packages", "client") });
}
{
  const lock = join(pkg, "macos", "Podfile.lock");
  const manifest = join(pkg, "macos", "Pods", "Manifest.lock");
  if (!(existsSync(manifest) && readFileSync(lock, "utf8") === readFileSync(manifest, "utf8"))) run("pod", ["install"], { cwd: join(pkg, "macos") });
}

// The Release app, unsigned (signed below, once its engine is in it), its script built in by Xcode's own
// phase, which leaves the script's source map for the licences.
const derived = join(pkg, "macos", "build", "derived");
const sourceMap = join(pkg, "dist", "main.jsbundle.map");
mkdirSync(dirname(sourceMap), { recursive: true });
rmSync(sourceMap, { force: true });
run(
  "xcodebuild",
  // SOURCEMAP_FILE as a build setting: a script phase is given those, whatever of this process's
  // environment reaches it (react-native-xcode.sh reads it).
  ["-workspace", "JaiRA.xcworkspace", "-scheme", "JaiRA-macOS", "-configuration", "Release", "-derivedDataPath", derived, "-quiet", `ARCHS=${arch === "arm64" ? "arm64" : "x86_64"}`, "ONLY_ACTIVE_ARCH=NO", "CODE_SIGNING_ALLOWED=NO", `SOURCEMAP_FILE=${sourceMap}`],
  { cwd: join(pkg, "macos") },
);
const built = join(derived, "Build", "Products", "Release", "JaiRA.app");
if (!existsSync(sourceMap)) throw new Error(`the build left no source map at ${sourceMap}`);
run("npm", ["run", "licenses"], { cwd: pkg });

const staging = mkdtempSync(join(tmpdir(), "jaira-mac-stage-"));
let id;
try {
  const app = join(staging, "image", `${APP_NAME}.app`);
  mkdirSync(dirname(app), { recursive: true });
  // Links kept as links: a framework's are how it names its current version.
  cpSync(built, app, { recursive: true, verbatimSymlinks: true });
  const resources = join(app, "Contents", "Resources");
  for (const needed of ["main.jsbundle", "Fonts", join("island", "markdown", "index.html"), "AppIcon.icns"]) {
    if (!existsSync(join(resources, needed))) throw new Error(`the built app has no ${needed}`);
  }
  // A development build's engine, staged there by `npm run app:mac`: the release stages its own.
  rmSync(join(resources, "engine"), { recursive: true, force: true });

  const apple = appleVersionOf(version);
  const plist = join(app, "Contents", "Info.plist");
  run("plutil", ["-replace", "CFBundleShortVersionString", "-string", apple.version, plist]);
  run("plutil", ["-replace", "CFBundleVersion", "-string", apple.build, plist]);

  const engine = join(resources, "engine");
  await stageEngine(engine, { arch, version });
  mkdirSync(join(resources, "licenses"), { recursive: true });
  cpSync(join(pkg, "dist", "third-party-licenses.json"), join(resources, "licenses", "third-party-licenses.json"));
  writeFileSync(join(resources, "build.json"), `${JSON.stringify({ version, flavor: "app", arch }, null, 2)}\n`);
  say(`staged: ${Math.round(size(app) / 1e6)} MB (the engine ${Math.round(size(engine) / 1e6)} MB)`);

  id = developerId(staging);
  if (id === undefined) console.warn("mac:dist: warning: no CSC_LINK: this build is signed ad hoc, not with a Developer ID");
  sign(app, id);
  engineSmoke(engine);
  if (!args.has("--skip-smoke")) await appSmoke(app);

  const keys = id === undefined ? undefined : notaryKeys();
  if (id !== undefined && keys === undefined) console.warn("mac:dist: warning: not notarized: APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER are not all set");
  const zip = join(out, `JaiRA-for-Mac-${version}-${arch}.zip`);
  const zipApp = () => {
    rmSync(zip, { force: true });
    run("ditto", ["-c", "-k", "--sequesterRsrc", "--keepParent", app, zip]);
  };
  zipApp();
  if (keys !== undefined) {
    // The app's ticket, stapled to it, so it opens on a Mac that cannot ask Apple; then the zip of that.
    notarize(zip, keys);
    run("xcrun", ["stapler", "staple", app]);
    zipApp();
  }

  const dmg = join(out, `JaiRA-for-Mac-${version}-${arch}.dmg`);
  symlinkSync("/Applications", join(dirname(app), "Applications"));
  run("hdiutil", ["create", "-volname", APP_NAME, "-srcfolder", dirname(app), "-fs", "HFS+", "-format", "UDZO", "-ov", dmg]);
  if (id !== undefined) {
    const done = spawnSync("codesign", ["--force", "--sign", id.identity, "--keychain", id.keychain, "--timestamp", dmg], { encoding: "utf8" });
    if (done.status !== 0) throw new Error(`codesign failed on ${dmg}: ${done.stderr || done.stdout}`);
  }
  if (keys !== undefined) {
    notarize(dmg, keys);
    run("xcrun", ["stapler", "staple", dmg]);
  }

  const files = {};
  for (const [kind, file] of [["dmg", dmg], ["zip", zip]]) {
    files[kind] = { name: basename(file), size: statSync(file).size, sha512: await sha512Of(file) };
    say(`${kind}: ${file} (${Math.round(files[kind].size / 1e6)} MB)`);
  }
  writeFileSync(
    join(out, `macos-build-${arch}.json`),
    `${JSON.stringify({ version, arch, bundleVersion: apple, signed: id === undefined ? "adhoc" : "developer-id", notarized: keys !== undefined, files }, null, 2)}\n`,
  );
} finally {
  id?.done();
  // Never in the way of the error that ended the build.
  try {
    rmSync(staging, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch (e) {
    console.warn(`mac:dist: left the stage at ${staging}: ${e.message}`);
  }
}
say(`done: ${out}`);
