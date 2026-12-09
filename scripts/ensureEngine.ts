/**
 * Make this machine's engine the one this checkout builds, as it is now, run as an installed JaiRA for
 * Windows runs it. `npm run app:native` and `npm run dev:native` (`packages/windows/scripts/dev.mjs`)
 * build it, stage it beside the window as the installer does (`packages/windows/scripts/engine.mjs`:
 * `<build>\engine\{node.exe, cli\, node_modules\, builtin\, tailnet\, jaira.cmd}`), and run this.
 *
 * The window is only a client of the engine (decision 0034): it joins whatever engine this machine runs.
 * Before this, that was whatever happened to be running. On 2026-12-03 it was the installed 2026-11-21
 * nightly, which still had two bugs the checkout had fixed a week earlier, so a conversation hung where
 * the source said it would fail, and showed nothing. The person: "running `npm run app:native` should
 * make sure that everything has been compiled / is up to date before starting the client". Then, of the
 * engine this script started on the checkout's Electron as a windowless main: "switch to node. it should
 * be as close to possible as how the real build works".
 *
 *  1. Keep the running engine if this script started it from that same stage
 *     (`<engine>\started.json`: its pid and the stage's hash).
 *  2. Otherwise stop a server (`engine:stop` drains its runs; they resume on the new one) and start the
 *     staged one as the window would: `<engine>\node.exe <engine>\cli\jaira.mjs serve --detach`,
 *     marked as started for a window (`ENGINE_FOR_WINDOW_FILE`): closing the window stops it, unless
 *     `engine.keepServerRunning` keeps it. A JaiRA window that hosts the engine is the person's to quit:
 *     the script says so and stops, unless `--any-engine`.
 *
 *   tsx scripts/ensureEngine.ts --engine <dir> [--as <label>] [--any-engine] [--force]
 *
 * `--any-engine`: use whatever engine runs, as it is (or start the staged one if none does).
 * `--force`: end a server that agreed to stop and has not ended within a minute, or one that holds the
 * engine and does not answer. Without it the script names the process and stops. 2026-12-03: the
 * installed 2026-11-21 engine took the stop, closed one project, and then waited for ever on the
 * next. Its close waits for every live run to settle, and a run whose start had thrown stayed live with
 * nothing to settle it; the checkout gives such a run back (`StartUnwind`).
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { jairaBasePaths } from "@jaira/shared";
import { connectEngine } from "@jaira/service/engineClient";
import { markEngineForWindow } from "@jaira/service/enginePipe";
import { discoverEngine, pidAlive, stuckWords } from "@jaira/service/engineDiscovery";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const appDir = join(root, "packages", "app");
const argv = process.argv.slice(2);
const asIndex = argv.indexOf("--as");
const engineIndex = argv.indexOf("--engine");
const engineDir = engineIndex >= 0 ? argv[engineIndex + 1] : undefined;
const label = asIndex >= 0 ? (argv[asIndex + 1] ?? "engine") : "engine";
const anyEngine = argv.includes("--any-engine");
const force = argv.includes("--force");
/** How long a server that agreed to stop is given to end. */
const STOP_WAIT_MS = 60_000;
const say = (line: string): void => console.log(`${label}: ${line}`);

/** Where this script notes the engine it started, and from which stage. */
const stampFile = (engine: string): string => join(engine, "started.json");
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

function readStamp(engine: string): Stamp | undefined {
  try {
    return JSON.parse(readFileSync(stampFile(engine), "utf8")) as Stamp;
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
  const deadline = Date.now() + STOP_WAIT_MS;
  while (pidAlive(pid) && Date.now() < deadline) await sleep(250);
  if (pidAlive(pid)) await endWedged(pid, `the engine (pid ${pid}) agreed to stop and is still running after ${STOP_WAIT_MS / 1000} s, stuck closing (its log's last line says which project)`);
}

/**
 * End an engine that will not end of itself, under `--force`. Without it, say how and stop: ending a
 * process is the person's call. Its runs are not lost: the next engine finds their claims gone quiet
 * and takes them as interrupted.
 */
async function endWedged(pid: number, what: string): Promise<void> {
  if (!force) throw new Error(`${what}. Run again with --force to end it (\`npm run ${label} -- --force\`), or end process ${pid} yourself`);
  say(`${what}: ending it (--force)`);
  try {
    process.kill(pid);
  } catch (e) {
    throw new Error(`could not end process ${pid}: ${(e as Error).message}`);
  }
  const deadline = Date.now() + 15_000;
  while (pidAlive(pid) && Date.now() < deadline) await sleep(250);
  if (pidAlive(pid)) throw new Error(`process ${pid} is still running after it was ended`);
}

/**
 * What the engine runs, as one hash: everything staged but Node's own modules (installed for named
 * versions, which `package.json` names) and `node.exe` (named by its size). The built-in layer is in it:
 * the engine reads the `.dc.html` runtime it serves to every artboard once and keeps it
 * (`designRuntime.ts`), so a change to that alone must replace it too.
 */
function stageHash(engine: string): string {
  const hash = createHash("sha256");
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(dir, entry.name);
      if (dir === engine && (entry.name === "node_modules" || entry.name === "node.exe" || entry.name === "started.json")) continue;
      if (entry.isDirectory()) walk(path);
      else hash.update(path.slice(engine.length)).update(readFileSync(path));
    }
  };
  walk(engine);
  hash.update(String(statSync(join(engine, "node.exe")).size));
  return hash.digest("hex");
}

async function main(): Promise<void> {
  if (engineDir === undefined) throw new Error("--engine <dir> names the staged engine to run");
  const engine = resolve(engineDir);
  const node = join(engine, "node.exe");
  const cli = join(engine, "cli", "jaira.mjs");
  if (!existsSync(node) || !existsSync(cli)) throw new Error(`no staged engine at ${engine}`);
  const hash = stageHash(engine);
  const version = (JSON.parse(readFileSync(join(appDir, "package.json"), "utf8")) as { version: string }).version;

  const baseDir = baseDirOf();
  const found = await discoverEngine({ baseDir });
  if (found.kind === "stuck") {
    // Elevated (started from an administrator's terminal): this one may not reach it, nor end it.
    if (found.denied === true) throw new Error(`${stuckWords(found)}: run this from the same kind of terminal, or quit that JaiRA and run this again`);
    await endWedged(found.pid, `process ${found.pid}${found.name !== undefined ? ` (${found.name})` : ""} holds the engine and does not answer at ${found.address}`);
  }
  if (found.kind === "found") {
    const host = found.host;
    const stamp = readStamp(engine);
    if (stamp !== undefined && stamp.pid === host.pid && stamp.hash === hash) {
      say(`the engine this checkout staged is running as staged (pid ${host.pid}): using it`);
      return;
    }
    const whose = `JaiRA ${host.version}, pid ${host.pid}, ${host.exe}`;
    if (anyEngine) {
      say(`using the engine that runs (${host.kind}: ${whose}), as it is (--any-engine)`);
      return;
    }
    const why = resolve(host.exe).toLowerCase() !== node.toLowerCase() ? "it is not this checkout's" : "it runs an older build of this checkout";
    if (host.kind !== "server") {
      const what = host.kind === "desktop" ? "a JaiRA window" : "a jaira command";
      throw new Error(`${what} hosts this machine's engine (${whose}), and ${why}: quit it and run again, or pass --any-engine to use it as it is`);
    }
    say(`stopping the engine that runs (${whose}): ${why}. Its runs drain, and resume on the new one`);
    await stopServer(baseDir, found.address, host.pid, version);
  }

  // As the window starts its own (`localEngine.ts` `jairaCommand`): this Node on this CLI, not through
  // `jaira.cmd`. `serve --detach` starts `node.exe cli\jaira.mjs serve` and answers once it serves.
  say(`starting this checkout's engine (${node})`);
  const env = { ...process.env };
  delete env["ELECTRON_RUN_AS_NODE"];
  const served = spawnSync(node, [cli, "serve", "--detach"], { cwd: engine, encoding: "utf8", env, windowsHide: true, timeout: 90_000 });
  let answer: { serving?: boolean; pid?: number } | undefined;
  try {
    answer = JSON.parse(served.stdout ?? "") as { serving?: boolean; pid?: number };
  } catch {
    answer = undefined;
  }
  if (served.status !== 0 || answer?.serving !== true || typeof answer.pid !== "number") {
    throw new Error(`this checkout's engine did not start (exit ${served.status ?? served.signal}): ${(served.stderr ?? "").trim() || (served.stdout ?? "").trim()}. Run \`"${node}" "${cli}" serve\` to see why`);
  }
  const pid = answer.pid;
  // It answered `serve --detach`, and then opens every project and resumes their runs, busy enough to
  // miss one discovery's 1.5 s. 2026-12-08: it did, and this said another JaiRA had taken the engine
  // while its log showed it serving. Ask again while it is the one that holds the engine and is quiet.
  const answerBy = Date.now() + 60_000;
  let now = await discoverEngine({ baseDir });
  while (now.kind === "stuck" && now.pid === pid && now.denied !== true && Date.now() < answerBy) {
    await sleep(500);
    now = await discoverEngine({ baseDir, timeoutMs: 5000 });
  }
  if (now.kind === "stuck" && now.pid === pid) {
    const why = now.denied === true ? stuckWords(now) : `it started and has not answered at ${now.address} for a minute`;
    throw new Error(`this checkout's engine (pid ${pid}): ${why}. Its log is under ${join(baseDir, "system", "logs")}`);
  }
  if (now.kind === "none") {
    throw new Error(`this checkout's engine (pid ${pid}) answered once and then went away${pidAlive(pid) ? "" : " (it has ended)"}: its log is under ${join(baseDir, "system", "logs")}`);
  }
  if (now.kind === "stuck") {
    throw new Error(`another JaiRA took the engine as this one started: ${stuckWords(now)} — an installed window, most likely: quit it, then run again`);
  }
  if (now.host.pid !== pid || resolve(now.host.exe).toLowerCase() !== node.toLowerCase()) {
    throw new Error(`another JaiRA took the engine as this one started (${now.host.kind}: JaiRA ${now.host.version}, pid ${now.host.pid}, ${now.host.exe}) — an installed window, most likely: quit it, then run again`);
  }
  writeFileSync(stampFile(engine), `${JSON.stringify({ pid, hash, startedAt: now.host.startedAt } satisfies Stamp)}\n`);
  // Started for the window this command opens: closing a window stops it (`ENGINE_FOR_WINDOW_FILE`),
  // unless `engine.keepServerRunning` keeps it, as it would one the window had started itself.
  markEngineForWindow(baseDir, pid, label);
  say(`this checkout's engine is running on Node (pid ${pid})`);
}

main().then(
  () => process.exit(0),
  (e: unknown) => {
    console.error(`${label}: ${(e as Error).message}`);
    process.exit(1);
  },
);
