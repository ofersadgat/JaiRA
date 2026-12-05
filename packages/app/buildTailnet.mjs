/**
 * Build JaiRA's Tailscale (`packages/tailnet`, decision 0013 §2) for THIS machine, into `dist/tailnet/`,
 * which the installer ships as `resources/tailnet` beside the built-in layer (JaiRA for Windows as
 * `engine\tailnet`).
 *
 * What it builds is `jaira-tailnet.node`, a Node-API addon (`packages/tailnet/addon`): the engine loads it
 * into its own process, Node's or Electron's. The person, 2026-12-03: "tailscale should, by default be
 * part of the process. we can have an option make it spawn as a separate process, but that should be off
 * by default". The option (`engine.separateTailscale`) loads the same file in a Node of its own, so there
 * is one Tailscale to ship. Until then it was a program of its own, `jaira-tailnet[.exe]`.
 *
 * Bundled rather than a plugin (the person, 2026-09-27: "bundle it in the installer and drop the
 * plugin"): it is about 9 MB compressed against a 129 MB installer, where the plugins are split out
 * because each is as big as the app.
 *
 * Every installer is built on a machine of its own platform and architecture (package.mjs), so this
 * builds for the machine it runs on. An addon is Go built with cgo, so it needs Go and a C compiler:
 *
 *  - Go: the `go` on the PATH, else the current release for this machine, downloaded into the OS's
 *    temporary directory.
 *  - C: `CC` when it is set; on Windows, else a MinGW `gcc` or `clang` on the PATH, else llvm-mingw
 *    (`LLVM_MINGW`, pinned and checked against its published SHA-256), downloaded beside Go. Go builds
 *    for Windows with a MinGW compiler only, never Visual Studio's. On macOS Xcode's `clang`, on Linux
 *    `gcc`: what cgo finds by itself, and what every machine that builds an installer has.
 *
 * So a Windows packaging machine needs nothing installed for it, the CI ones included.
 *
 * The app's own build (`build:main`) runs it with `--if-stale`, so a development build has it too: it
 * builds when `dist/tailnet` has none, or one older than its sources (`staleBecause`). The person,
 * 2026-11-15, of a development build saying "this build of JaiRA carries no Tailscale helper": only the
 * installers built it. There a failure is said and the build goes on without it (the app says so, as
 * before), and a CI build leaves it to the packaging, which always builds it (package.mjs).
 *
 *   node packages/app/buildTailnet.mjs              # dist/tailnet/jaira-tailnet.node
 *   node packages/app/buildTailnet.mjs --if-stale   # only when missing or older than its sources
 */
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const source = join(here, "..", "tailnet");
export const TAILNET_OUT = join(here, "dist", "tailnet");
/** The addon's name on every platform: Node loads a `.node` whatever the platform calls a shared library. */
export const TAILNET_ADDON = "jaira-tailnet.node";

const say = (line) => console.log(`buildTailnet: ${line}`);

/**
 * What `go build ./addon` reads: go.mod, go.sum and every Go and C file but the tests', leaving out
 * `mobile/`, the phone's package (built by jaira-net, never imported by the addon).
 */
export function helperSources(dir = source) {
  const found = [];
  const walk = (at) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, entry.name);
      if (entry.isDirectory()) {
        if (!(at === dir && entry.name === "mobile")) walk(path);
      } else if (at === dir && (entry.name === "go.mod" || entry.name === "go.sum")) found.push(path);
      else if ((entry.name.endsWith(".go") && !entry.name.endsWith("_test.go")) || entry.name.endsWith(".c") || entry.name.endsWith(".h")) found.push(path);
    }
  };
  walk(dir);
  return found;
}

/** Why the addon at `binary` must be built again from `dir`, or undefined when it is newer than all of it. */
export function staleBecause(binary = join(TAILNET_OUT, TAILNET_ADDON), dir = source) {
  if (!existsSync(binary)) return "not built";
  const built = statSync(binary).mtimeMs;
  const changed = helperSources(dir).filter((file) => statSync(file).mtimeMs > built);
  return changed.length === 0 ? undefined : `${changed.map((file) => relative(dir, file).split("\\").join("/")).join(", ")} changed since it was built`;
}

/**
 * The addon for a development build: built when stale, and a failure said rather than thrown, since the
 * app runs without it (and says why). Under CI nothing: a CI build that ships it packages, and
 * package.mjs builds it there whatever is on disk.
 */
export async function ensureTailnet() {
  if (process.env.CI) {
    say("not built under CI (the installer's packaging builds it)");
    return;
  }
  const why = staleBecause();
  if (why === undefined) {
    say("built since its sources last changed");
    return;
  }
  say(`${why}; building`);
  try {
    say(`built ${await buildTailnet({ tries: 1 })}`);
  } catch (e) {
    say(`not built (${e instanceof Error ? e.message : String(e)}); this build runs without it`);
  }
}

const GOOS = { win32: "windows", darwin: "darwin", linux: "linux" }[process.platform];
const GOARCH = { x64: "amd64", arm64: "arm64" }[process.arch];

/** A `go` that answers, on the PATH. */
function pathGo() {
  const found = spawnSync(process.platform === "win32" ? "go.exe" : "go", ["version"], { encoding: "utf8" });
  return found.status === 0 ? (process.platform === "win32" ? "go.exe" : "go") : undefined;
}

/** Windows' own tar (bsdtar), which reads a zip — by its full path: a Git Bash GNU tar earlier on the PATH takes `C:` for a remote host. */
const tarTool = () => (process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar");

/**
 * `url` unpacked into `root` once, kept until it is unpacked wholly. A temporary folder is pruned file
 * by file (Windows' Storage Sense, 2026-11-30: `go.exe` was there and `src\unsafe` empty, and every build
 * failed with "package unsafe is not in std"), so a toolchain without its mark is unpacked again.
 */
async function unpacked(root, url, filename, sha256, needed) {
  const complete = join(root, ".complete");
  if (existsSync(complete) && needed.every((file) => existsSync(join(root, file)))) return;
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  const archive = join(root, filename);
  say(`downloading ${filename}`);
  writeFileSync(archive, Buffer.from(await (await fetch(url)).arrayBuffer()));
  if (sha256 !== undefined) {
    const got = await new Promise((resolve, reject) => {
      const hash = createHash("sha256");
      createReadStream(archive).on("data", (chunk) => hash.update(chunk)).on("end", () => resolve(hash.digest("hex"))).on("error", reject);
    });
    if (got !== sha256) {
      rmSync(root, { recursive: true, force: true });
      throw new Error(`${filename} does not match its published SHA-256`);
    }
  }
  execFileSync(tarTool(), ["-xf", archive, "-C", root], { stdio: "inherit" });
  rmSync(archive, { force: true });
  writeFileSync(complete, `${filename}\n`);
}

/** The current Go release for this machine, downloaded once into the temporary directory. */
async function downloadedGo() {
  const releases = await (await fetch("https://go.dev/dl/?mode=json")).json();
  const release = releases.find((r) => r.stable);
  const file = release.files.find((f) => f.os === GOOS && f.arch === GOARCH && f.kind === "archive");
  if (file === undefined) throw new Error(`no Go release for ${GOOS}/${GOARCH}`);
  const root = join(tmpdir(), "jaira-go", release.version);
  // `unsafe`: what Storage Sense took (above).
  await unpacked(root, `https://go.dev/dl/${file.filename}`, file.filename, file.sha256, [join("go", "bin", process.platform === "win32" ? "go.exe" : "go"), join("go", "src", "unsafe", "unsafe.go")]);
  return join(root, "go", "bin", process.platform === "win32" ? "go.exe" : "go");
}

/**
 * The C compiler Go builds the addon's C with on Windows (MinGW's, for this machine's architecture),
 * pinned: https://github.com/mstorsjo/llvm-mingw/releases/tag/20261202, its assets' SHA-256 as GitHub
 * publishes them.
 */
export const LLVM_MINGW = {
  version: "20261202",
  sha256: {
    x64: "89853ceeae5863c9e69b13576d0da910b586aff5b250a3a4c2951cd71b497158",
    arm64: "cd0f47fbc4ce22b9b584fc57e0b9a0107fca4230c462c26302415834fa880d0a",
  },
};

/**
 * `name` runs and builds for Windows on `target` (`x86_64`, `aarch64`) with MinGW's runtime. The
 * architecture counts (2026-12-04): the windows-11-arm runner has an x86-64 MinGW `gcc` on its PATH, and
 * the arm64 Go handed it its arm64 assembly ("gcc_arm64.S: no such instruction: stp").
 */
function mingwCompiler(name, target) {
  const machine = spawnSync(name, ["-dumpmachine"], { encoding: "utf8", shell: false });
  const triple = machine.status === 0 ? machine.stdout.trim() : "";
  return triple.startsWith(`${target}-`) && /mingw|windows-gnu/i.test(triple) ? name : undefined;
}

/** What cgo compiles the addon's C with: `CC`, else (on Windows) a MinGW compiler, found or fetched. */
async function cCompiler() {
  if (process.env.CC) return process.env.CC;
  if (process.platform !== "win32") return undefined;
  const target = process.arch === "arm64" ? "aarch64" : "x86_64";
  const onPath = mingwCompiler("gcc", target) ?? mingwCompiler(`${target}-w64-mingw32-gcc`, target) ?? mingwCompiler(`${target}-w64-mingw32-clang`, target);
  if (onPath !== undefined) return onPath;
  const sha256 = LLVM_MINGW.sha256[process.arch];
  if (sha256 === undefined) throw new Error(`no llvm-mingw for ${process.arch}`);
  const name = `llvm-mingw-${LLVM_MINGW.version}-ucrt-${target}`;
  const root = join(tmpdir(), "jaira-llvm-mingw", name);
  const compiler = join(name, "bin", `${target}-w64-mingw32-clang.exe`);
  await unpacked(root, `https://github.com/mstorsjo/llvm-mingw/releases/download/${LLVM_MINGW.version}/${name}.zip`, `${name}.zip`, sha256, [compiler, join(name, "include", "windows.h")]);
  return join(root, compiler);
}

/** Tries at fetching the modules, and the wait before the next (it grows: 10 s, 20 s, 30 s). */
const DOWNLOAD_TRIES = 4;
const DOWNLOAD_WAIT_MS = 10_000;

/**
 * The modules go.mod needs (and the toolchain it asks for), fetched before the build and fetched again
 * when that fails: the module proxy fails now and then, and a build fetching as it went failed with it
 * (the linux-arm64 nightly, 2026-10-26: "stream error: stream ID 1; INTERNAL_ERROR" reading
 * github.com/klauspost/compress). The build then finds every module in the cache.
 */
async function downloadModules(go, env, tries) {
  for (let attempt = 1; ; attempt++) {
    if (spawnSync(go, ["mod", "download"], { cwd: source, stdio: "inherit", env }).status === 0) return;
    if (attempt === tries) throw new Error(tries === 1 ? "go mod download failed" : `go mod download failed ${tries} times`);
    const wait = DOWNLOAD_WAIT_MS * attempt;
    say(`go mod download failed (try ${attempt} of ${tries}); again in ${wait / 1000} s`);
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}

/**
 * `next` put at `out`. Never written over in place: a running engine has the old one loaded, which
 * Windows will not let be replaced or removed but does let be renamed, and macOS kills a process whose
 * loaded pages no longer match their signature. So the old one is moved aside first, and removed when
 * nothing holds it (now, or on a later build).
 */
export function replaceLoaded(next, out) {
  const dir = dirname(out);
  for (const old of readdirSync(dir).filter((name) => name.endsWith(".old"))) {
    try {
      rmSync(join(dir, old), { force: true });
    } catch {
      // Still loaded by a running engine: removed by a later build.
    }
  }
  if (existsSync(out)) renameSync(out, `${out}.${Date.now()}.old`);
  renameSync(next, out);
}

/**
 * `tries`: at fetching the modules. A development build tries once (`ensureTailnet`): offline, it should
 * not wait a minute for something it can run without.
 */
export async function buildTailnet({ tries = DOWNLOAD_TRIES } = {}) {
  if (GOOS === undefined || GOARCH === undefined) throw new Error(`no Tailscale for ${process.platform}/${process.arch}`);
  const go = pathGo() ?? (await downloadedGo());
  const cc = await cCompiler();
  mkdirSync(TAILNET_OUT, { recursive: true });
  const cache = join(tmpdir(), "jaira-go-cache");
  const env = {
    ...process.env,
    CGO_ENABLED: "1",
    ...(cc !== undefined ? { CC: cc } : {}),
    GOOS,
    GOARCH,
    // The toolchain go.mod asks for, fetched when this one is older.
    GOTOOLCHAIN: process.env.GOTOOLCHAIN ?? "auto",
    GOMODCACHE: process.env.GOMODCACHE ?? join(cache, "mod"),
    GOCACHE: process.env.GOCACHE ?? join(cache, "build"),
  };
  await downloadModules(go, env, tries);
  const out = join(TAILNET_OUT, TAILNET_ADDON);
  const next = join(TAILNET_OUT, "next", TAILNET_ADDON);
  rmSync(dirname(next), { recursive: true, force: true });
  execFileSync(go, ["build", "-buildmode=c-shared", "-trimpath", "-ldflags=-s -w", "-o", next, "./addon"], { cwd: source, stdio: "inherit", env });
  replaceLoaded(next, out);
  // The C header a shared library is built with, which nothing here includes.
  rmSync(dirname(next), { recursive: true, force: true });
  // The program it was until 2026-12-03, which a development build may still have beside it.
  // Still running (an engine started before then), it stays until a later build.
  for (const program of ["jaira-tailnet", "jaira-tailnet.exe"]) {
    try {
      rmSync(join(TAILNET_OUT, program), { force: true });
    } catch {
      // Held by that engine.
    }
  }
  return out;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv.includes("--if-stale")) await ensureTailnet();
  else console.log(await buildTailnet());
}
