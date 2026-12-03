/**
 * Make this machine's engine the one this checkout builds, as it is now. `npm run app:native` and
 * `npm run dev:native` run this before they open the window.
 *
 * The window is only a client of the engine (decision 0034): it joins whatever engine this machine runs.
 * Before this, that was whatever happened to be running. On 2026-12-03 it was the installed 2026-11-21
 * nightly, which still had two bugs the checkout had fixed a week earlier, so a conversation hung where
 * the source said it would fail, and showed nothing. The person: "running `npm run app:native` should
 * make sure that everything has been compiled / is up to date before starting the client".
 *
 *  1. Build the engine (`@jaira/app`'s `build:main`): the bundle `JaiRA --serve` runs.
 *  2. Keep the running engine if this script started it from that same bundle
 *     (`packages/app/dist/engine-started.json`: its pid and the bundle's hash).
 *  3. Otherwise stop a server (`engine:stop` drains its runs; they resume on the new one) and start one
 *     from this checkout: `electron packages/app --serve`, detached, so it outlives this command as the
 *     installed one would. A JaiRA window that hosts the engine is the person's to quit: the script says
 *     so and stops, unless `--any-engine`.
 *
 *   tsx scripts/ensureEngine.ts [--as <label>] [--any-engine]
 *
 * `--any-engine`: build, then use whatever engine runs, as it is (or start this checkout's if none does).
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { jairaBasePaths } from "@jaira/shared";
import { connectEngine } from "@jaira/service/engineClient";
import { discoverEngine, pidAlive } from "@jaira/service/engineDiscovery";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const appDir = join(root, "packages", "app");
const argv = process.argv.slice(2);
const asIndex = argv.indexOf("--as");
const label = asIndex >= 0 ? (argv[asIndex + 1] ?? "engine") : "engine";
const anyEngine = argv.includes("--any-engine");
const say = (line: string): void => console.log(`${label}: ${line}`);

/** Where this script notes the engine it started, and from which bundle. */
const STAMP = join(appDir, "dist", "engine-started.json");
interface Stamp {
  pid: number;
  hash: string;
  startedAt: number;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * The JaiRA home the engine runs under, by the service's rule (`resolveBaseDir`): `JAIRA_HOME`, else the
 * one the settings file names, else `~/.jaira`. Not imported: the service's index does not load as ESM.
 */
function baseDirOf(): string {
  const fromEnv = process.env["JAIRA_HOME"];
  if (fromEnv !== undefined && fromEnv !== "") return jairaBasePaths(fromEnv).baseDir;
  try {
    const saved = (JSON.parse(readFileSync(jairaBasePaths().userSettingsFile, "utf8")) as { baseDir?: unknown }).baseDir;
    if (typeof saved === "string" && saved !== "") return jairaBasePaths(saved).baseDir;
  } catch {
    // No settings file, or not readable: the default, as the service takes it.
  }
  return jairaBasePaths().baseDir;
}

function npm(args: string[]): void {
  // Under npm, the npm that ran us; else whichever is on PATH (a shell, for npm.cmd on Windows).
  const execPath = process.env["npm_execpath"];
  const done =
    execPath !== undefined && execPath !== ""
      ? spawnSync(process.execPath, [execPath, ...args], { cwd: root, stdio: "inherit" })
      : spawnSync("npm", args, { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
  if (done.status !== 0) throw new Error(`npm ${args.join(" ")} failed (${done.status ?? done.signal})`);
}

function readStamp(): Stamp | undefined {
  try {
    return JSON.parse(readFileSync(STAMP, "utf8")) as Stamp;
  } catch {
    return undefined;
  }
}

async function stopServer(baseDir: string, address: Parameters<typeof connectEngine>[0]["address"], pid: number, version: string): Promise<void> {
  const client = await connectEngine({ baseDir, client: `${label} (replacing the engine)`, version, ...(address !== undefined ? { address } : {}) });
  try {
    // A server can end before its answer is written: its going is the answer, checked below.
    await client.invoke("engine:stop").catch((e: unknown) => {
      if (!/went away|closed/i.test((e as Error).message)) throw e;
    });
  } finally {
    client.close();
  }
  const deadline = Date.now() + 120_000;
  while (pidAlive(pid) && Date.now() < deadline) await sleep(250);
  if (pidAlive(pid)) throw new Error(`the engine (pid ${pid}) was asked to stop and is still running after 2 minutes: end it, then run again`);
}

async function main(): Promise<void> {
  say("building the engine (packages/app, build:main)");
  npm(["--workspace", "@jaira/app", "run", "build:main"]);
  const bundle = join(appDir, "dist", "main.cjs");
  if (!existsSync(bundle)) throw new Error(`the build left no ${bundle}`);
  const hash = createHash("sha256").update(readFileSync(bundle)).digest("hex");
  const version = (JSON.parse(readFileSync(join(appDir, "package.json"), "utf8")) as { version: string }).version;
  const electron = createRequire(join(appDir, "package.json"))("electron") as unknown as string;

  const baseDir = baseDirOf();
  const found = await discoverEngine({ baseDir });
  if (found.kind === "stuck") {
    throw new Error(`process ${found.pid}${found.name !== undefined ? ` (${found.name})` : ""} holds the engine and does not answer at ${found.address}: end it, then run again`);
  }
  if (found.kind === "found") {
    const host = found.host;
    const stamp = readStamp();
    if (stamp !== undefined && stamp.pid === host.pid && stamp.hash === hash) {
      say(`the engine this checkout built is running as built (pid ${host.pid}): using it`);
      return;
    }
    const whose = `JaiRA ${host.version}, pid ${host.pid}, ${host.exe}`;
    if (anyEngine) {
      say(`using the engine that runs (${host.kind}: ${whose}), as it is (--any-engine)`);
      return;
    }
    const why = resolve(host.exe).toLowerCase() !== resolve(electron).toLowerCase() ? "it is not this checkout's" : "it runs an older build of this checkout";
    if (host.kind !== "server") {
      const what = host.kind === "desktop" ? "a JaiRA window" : "a jaira command";
      throw new Error(`${what} hosts this machine's engine (${whose}), and ${why}: quit it and run again, or pass --any-engine to use it as it is`);
    }
    say(`stopping the engine that runs (${whose}): ${why}. Its runs drain, and resume on the new one`);
    await stopServer(baseDir, found.address, host.pid, version);
  }

  const env = { ...process.env };
  delete env["ELECTRON_RUN_AS_NODE"];
  const child = spawn(electron, [appDir, "--serve"], { detached: true, stdio: "ignore", windowsHide: true, env });
  child.unref();
  const pid = child.pid;
  if (pid === undefined) throw new Error(`${electron} could not be started`);
  say(`starting this checkout's engine (pid ${pid})`);
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    await sleep(400);
    const now = await discoverEngine({ baseDir });
    if (now.kind !== "found") {
      if (!pidAlive(pid)) throw new Error(`this checkout's engine (pid ${pid}) ended as it started: run \`${electron} ${appDir} --serve\` to see why`);
      continue;
    }
    if (now.host.pid !== pid) {
      throw new Error(`another JaiRA took the engine as this one started (${now.host.kind}: JaiRA ${now.host.version}, pid ${now.host.pid}, ${now.host.exe}) — an installed window, most likely: quit it, then run again`);
    }
    writeFileSync(STAMP, `${JSON.stringify({ pid, hash, startedAt: now.host.startedAt } satisfies Stamp)}\n`);
    say(`this checkout's engine is running (pid ${pid})`);
    return;
  }
  throw new Error(`this checkout's engine (pid ${pid}) did not answer within 60 seconds`);
}

main().then(
  () => process.exit(0),
  (e: unknown) => {
    console.error(`${label}: ${(e as Error).message}`);
    process.exit(1);
  },
);
