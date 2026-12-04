import { ENGINE_FOR_WINDOW_FILE, startedForWindowIn, type EngineForWindow } from "@jaira/shared/browser";
import { host, log } from "./host";

/**
 * Finding this machine's engine, as the desktop's main process does (decision 0012 A§2–A§5,
 * `packages/service/src/engineDiscovery.ts`): one engine per person and base root, described by
 * `<base>/system/engine.json` — its pipe, and the token a client proves it is the person with.
 *
 * The base root is `JAIRA_HOME`, else the one `~/.jaira/user-settings.json` moved it to, else `~/.jaira`
 * (`resolveBaseDir`). When nothing hosts the engine, the window starts a server the way the `jaira`
 * command does (`jaira serve --detach`) and waits for it to answer: a window does not host the engine
 * itself here, since the engine is Node and this window is not.
 */
export interface EngineFile {
  kind: "desktop" | "server" | "cli";
  pid: number;
  version: string;
  protocol: number;
  pipe: string;
  token: string;
  startedAt: number;
}

const join = (...parts: string[]): string => parts.map((p, i) => (i === 0 ? p.replace(/[\\/]+$/, "") : p.replace(/^[\\/]+|[\\/]+$/g, ""))).join("\\");

let baseDirKept: string | undefined;
/** The base root a development switch named, which the server this window starts must be given too. */
let homeOverride: string | undefined;

export async function baseDir(): Promise<string> {
  if (baseDirKept !== undefined) return baseDirKept;
  // Development: `%TEMP%\jaira-windows-home.txt` names another base root, so a test can stand up its
  // own engine there without touching the person's (a packaged app takes no environment of its own).
  const devHome = (await host.readTextFile(`${host.env("TEMP")}\\jaira-windows-home.txt`))?.trim();
  if (devHome !== undefined && devHome !== "") return (baseDirKept = homeOverride = devHome);
  const fromEnv = host.env("JAIRA_HOME");
  if (fromEnv !== "") return (baseDirKept = fromEnv);
  const fallback = join(host.homeDir(), ".jaira");
  const settings = await host.readTextFile(join(fallback, "user-settings.json"));
  if (settings !== null) {
    try {
      const moved = (JSON.parse(settings) as { baseDir?: unknown }).baseDir;
      if (typeof moved === "string" && moved.trim() !== "") return (baseDirKept = moved);
    } catch {
      // Unreadable settings: the default root, as the service does.
    }
  }
  return (baseDirKept = fallback);
}

/** The engine's description, when one is hosted and its pipe is there. */
export async function readEngineFile(): Promise<EngineFile | undefined> {
  const text = await host.readTextFile(join(await baseDir(), "system", "engine.json"));
  if (text === null) return undefined;
  let file: Partial<EngineFile>;
  try {
    file = JSON.parse(text) as Partial<EngineFile>;
  } catch {
    return undefined;
  }
  if (typeof file.pipe !== "string" || typeof file.token !== "string") return undefined;
  if (!host.pipeExists(file.pipe)) return undefined;
  return file as EngineFile;
}

/** The machine's identity (`device:self`): `<base>/system/machine.json`'s id, as `machineIdentity` reads it. */
export async function machineId(): Promise<string> {
  const text = await host.readTextFile(join(await baseDir(), "system", "machine.json"));
  if (text !== null) {
    try {
      const id = (JSON.parse(text) as { id?: unknown }).id;
      if (typeof id === "string" && id !== "") return id;
    } catch {
      // Below.
    }
  }
  throw new Error("this machine has no identity yet: the engine writes it when it first starts");
}

/**
 * This install's own `jaira` (decision 0034 §2): `<app>\engine\jaira.cmd`, the CLI on the Node the
 * install ships. `npm run app:native` stages one beside the window it builds, as an install has it.
 */
let ownCommand: string | null | undefined;
export async function findOwnCommand(): Promise<string | null> {
  if (ownCommand !== undefined) return ownCommand;
  const path = join(host.appDir(), "engine", "jaira.cmd");
  ownCommand = (await host.readTextFile(path)) !== null ? path : null;
  return ownCommand;
}

/**
 * A `jaira` command line on this window's base root (`args` as the command takes them, unquoted words).
 * This install's own runs its Node directly, not through `jaira.cmd`: inside the MSIX a shell may not
 * run the package's own script (2026-11-30: the `cmd.exe` the app started ended at once and nothing
 * served), while a package's executable started by the package's app runs.
 *
 * Without one of its own (`npm run app:native` stages one, `scripts/dev.mjs`): `JAIRA_COMMAND` when it
 * names one, as `JAIRA_ENGINE_COMMAND` names a server, else the `jaira.cmd` on the PATH. Named with its `.cmd`:
 * `cmd.exe` takes a bare `jaira` for a `JaiRA.exe` in the folder it runs in first — this app's own,
 * when that is the window's folder (2026-12-03: closing the window opened another).
 */
export function jairaCommand(args: string): string {
  const home = homeOverride !== undefined ? ` --home "${homeOverride}"` : "";
  if (typeof ownCommand === "string") {
    const engine = ownCommand.replace(/\\jaira\.cmd$/i, "");
    return `"${engine}\\node.exe" "${engine}\\cli\\jaira.mjs"${home} ${args}`;
  }
  const checkout = host.env("JAIRA_COMMAND");
  if (checkout !== "") return `${checkout}${home} ${args}`;
  return `cmd.exe /d /s /c "jaira.cmd${home} ${args}"`;
}

const forWindowPath = (base: string): string => join(base, "system", ENGINE_FOR_WINDOW_FILE);

/**
 * Whether the server `pid` was started on a window's behalf (`ENGINE_FOR_WINDOW_FILE`): by this window,
 * an earlier one, the desktop, or `npm run app:native`. Closing this window stops such a server too.
 */
export async function startedForWindow(pid: number): Promise<boolean> {
  return startedForWindowIn(await host.readTextFile(forWindowPath(await baseDir())), pid);
}

/** The command line that stops the server on this window's base root (`jaira server stop`). */
export function serverStopCommand(): string {
  return jairaCommand("server stop");
}

/**
 * Whether this window started the server it is on (`engine:status`'s `startedServer`): kept by the
 * window's module, which outlives a reload of this script (a reloaded window that started its server
 * still stops it on closing).
 */
export let startedServer = host.startedServerHere();
let starting: Promise<EngineFile> | undefined;

/**
 * The engine, started when nothing hosts it. `JAIRA_ENGINE_COMMAND` names another command line to
 * start it with (a development checkout's); otherwise the installed `jaira` command's.
 */
export function findOrStartEngine(): Promise<EngineFile> {
  if (starting !== undefined) return starting;
  starting = (async () => {
    await findOwnCommand();
    const found = await readEngineFile();
    if (found !== undefined) return found;
    await baseDir();
    // The server is told the base root this window reads, when it is not the one it would find itself;
    // it is this install's own engine when the install has one (decision 0034 §2).
    const command = host.env("JAIRA_ENGINE_COMMAND") || jairaCommand("serve --detach");
    log(`engine: none hosted; starting one: ${command}`);
    await host.spawnDetached(command, host.homeDir());
    startedServer = true;
    host.markStartedServer();
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 400));
      const up = await readEngineFile();
      if (up === undefined) continue;
      // Marked for any window, so the next one stops it too: this process may end without closing (a
      // rebuild ends it), and `startedServer` goes with it.
      const mark: EngineForWindow = { pid: up.pid, by: "JaiRA for Windows", at: Date.now() };
      if (!(await host.writeTextFile(forWindowPath(await baseDir()), `${JSON.stringify(mark)}
`))) log("engine: could not mark the server as started for a window");
      return up;
    }
    throw new Error("JaiRA could not start its engine: `jaira serve` did not answer within 45 seconds");
  })().finally(() => {
    starting = undefined;
  });
  return starting;
}
