/**
 * The engine JaiRA for Mac carries inside its bundle, as JaiRA for Windows carries one beside its window
 * (decision 0034 §2, `packages/windows/scripts/engine.mjs`):
 * `JaiRA.app/Contents/Resources/engine/{node, cli/, node_modules/, builtin/, tailnet/, jaira}`.
 *
 * One staging for the release (`dist.mjs`) and a build run from this checkout (`dev.mjs`), so a window
 * opened by `npm run app:mac` starts the engine an installed one starts: the pinned Node, the CLI bundle
 * and the modules it loads by name. The window finds it by `cli/jaira.mjs` (`src/localEngine.ts`,
 * `findOwnCommand`).
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stageCli } from "../../app/packageCli.mjs";
import { buildTailnet, TAILNET_ADDON, TAILNET_OUT } from "../../app/buildTailnet.mjs";
import { prune, RUNTIME_MODULES, installedVersion } from "../../app/runtimeModules.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..", "..");
const appDir = join(repo, "packages", "app");

/** The Node the engine runs on: the one JaiRA for Windows' engine runs on (its `engine.mjs`). */
export const NODE_VERSION = "26.13.1";

/** Whether two files hold the same bytes. */
function sameFile(a, b) {
  if (statSync(a).size !== statSync(b).size) return false;
  return createHash("sha256").update(readFileSync(a)).digest("hex") === createHash("sha256").update(readFileSync(b)).digest("hex");
}

function run(command, argv, options = {}) {
  console.log(`engine: $ ${basename(command)} ${argv.join(" ")}`);
  const done = spawnSync(command, argv, { stdio: "inherit", ...options });
  if (done.status !== 0) throw new Error(`${basename(command)} failed: exit ${done.status ?? done.signal}`);
}

/** The official Node for `arch` (x64 or arm64), checked against its SHASUMS256.txt, cached between builds. */
export async function nodeBinary(arch) {
  const name = `node-v${NODE_VERSION}-darwin-${arch}`;
  const cache = join(homedir(), "Library", "Caches", "jaira-build", name);
  const binary = join(cache, "node");
  if (existsSync(binary)) return binary;
  const base = `https://nodejs.org/dist/v${NODE_VERSION}`;
  const sums = await (await fetch(`${base}/SHASUMS256.txt`)).text();
  const want = sums.split(/\r?\n/).find((l) => l.endsWith(`  ${name}.tar.gz`))?.split(/\s+/)[0];
  if (want === undefined) throw new Error(`Node's sums do not list ${name}.tar.gz`);
  console.log(`engine: downloading ${name}.tar.gz`);
  const archive = Buffer.from(await (await fetch(`${base}/${name}.tar.gz`)).arrayBuffer());
  const got = createHash("sha256").update(archive).digest("hex");
  if (got !== want) throw new Error(`${name}.tar.gz does not match Node's SHASUMS256.txt`);
  const scratch = mkdtempSync(join(tmpdir(), "jaira-node-"));
  writeFileSync(join(scratch, "node.tar.gz"), archive);
  run("tar", ["-xzf", join(scratch, "node.tar.gz"), "-C", scratch, `${name}/bin/node`, `${name}/LICENSE`]);
  mkdirSync(cache, { recursive: true });
  copyFileSync(join(scratch, name, "LICENSE"), join(cache, "LICENSE"));
  // Last, so a cache with a `node` in it is a whole one.
  copyFileSync(join(scratch, name, "bin", "node"), binary);
  chmodSync(binary, 0o755);
  rmSync(scratch, { recursive: true, force: true });
  return binary;
}

/**
 * Stage the engine into `engine` from the app's main build (`build:main`: `dist/builtin`,
 * `dist/plugins.json`, `dist/tailnet`).
 *
 * `reuseModules`: keep the `node_modules` already there when it was installed for the same modules at
 * the same versions (a build from this checkout, staged again on every run); the release always installs
 * them afresh. `fresh`: build Tailscale whatever is on disk, as the release does; a build from this
 * checkout takes the one `build:main` keeps current.
 */
export async function stageEngine(engine, { arch, version, reuseModules = false, fresh = true }) {
  if (arch !== process.arch) throw new Error(`the engine is staged for the machine it is built on (${process.arch}), not ${arch}: Tailscale and the installed modules are this machine's`);
  mkdirSync(engine, { recursive: true });
  const node = await nodeBinary(arch);
  const placedNode = join(engine, "node");
  // Not over the one a running engine staged here before runs on, when it is the same Node.
  if (!(existsSync(placedNode) && sameFile(node, placedNode))) {
    rmSync(placedNode, { force: true });
    copyFileSync(node, placedNode);
    chmodSync(placedNode, 0o755);
  }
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
      run("npm", install, { cwd: engine });
    } catch (e) {
      // npm's cache can list what it no longer holds, and fails every install that needs it until the
      // cache is verified (as the Windows engine's staging found, 2026-12-04). Once, then the install again.
      console.warn(`engine: ${e.message}; verifying npm's cache and installing once more`);
      run("npm", ["cache", "verify"], { cwd: engine });
      run("npm", install, { cwd: engine });
    }
    for (const name of Object.keys(RUNTIME_MODULES)) {
      if (!installed(name)) throw new Error(`the engine did not install ${name}`);
    }
    prune(engine, "darwin", arch);
  }
  rmSync(join(engine, "builtin"), { recursive: true, force: true });
  cpSync(join(appDir, "dist", "builtin"), join(engine, "builtin"), { recursive: true });
  if (fresh) await buildTailnet();
  // Tailscale, the addon the engine loads into its own process. Moved into place whole: a running engine
  // staged here before keeps the old file it has loaded.
  const addon = join(TAILNET_OUT, TAILNET_ADDON);
  if (existsSync(addon)) {
    mkdirSync(join(engine, "tailnet"), { recursive: true });
    const placed = join(engine, "tailnet", TAILNET_ADDON);
    if (!(existsSync(placed) && sameFile(addon, placed))) {
      rmSync(placed, { force: true });
      copyFileSync(addon, placed);
    }
  } else console.warn("engine: no Tailscale was built (build:main says why): this engine runs without it");
  const command = join(engine, "jaira");
  writeFileSync(
    command,
    [
      "#!/bin/sh",
      "# JaiRA for Mac's command line: the CLI on the Node this app carries (decision 0034 §2).",
      "# Reached through a link too (/usr/local/bin/jaira: About's \"Install the jaira command\"), which is followed to here.",
      'self="$0"',
      'while [ -L "$self" ]; do',
      '  to="$(readlink "$self")"',
      '  case "$to" in',
      '    /*) self="$to" ;;',
      '    *) self="$(dirname "$self")/$to" ;;',
      "  esac",
      "done",
      'here="$(cd "$(dirname "$self")" && pwd)"',
      'exec "$here/node" "$here/cli/jaira.mjs" "$@"',
      "",
    ].join("\n"),
  );
  chmodSync(command, 0o755);
}
