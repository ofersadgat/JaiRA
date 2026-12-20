import { ENGINE_FOR_WINDOW_FILE, startedForWindowIn, type EngineForWindow } from "@jaira/shared/browser";
import { host, log } from "./host";

/**
 * Finding this machine's engine from the Mac's window, as JaiRA for Windows' does
 * (`packages/windows/src/localEngine.ts`, which says the whole of it; decision 0012 A§2–A§5): one
 * engine per person and base root, described by `<base>/system/engine.json` — its socket, and the token
 * a client proves it is the person with. What is the Mac's here: paths with `/`, a Unix socket where
 * Windows has a named pipe, and command lines a shell runs (`/bin/sh -c`, `JairaHost.mm`).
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

const join = (...parts: string[]): string => parts.map((p, i) => (i === 0 ? p.replace(/\/+$/, "") : p.replace(/^\/+|\/+$/g, ""))).join("/");

/** A word of a command line, quoted for the shell. */
const quote = (word: string): string => `'${word.replace(/'/g, `'\\''`)}'`;

let baseDirKept: string | undefined;
/** The base root a development switch named, which the server this window starts must be given too. */
let homeOverride: string | undefined;

export async function baseDir(): Promise<string> {
  if (baseDirKept !== undefined) return baseDirKept;
  // Development: `$TMPDIR/jaira-macos-home.txt` names another base root, so a test can stand up its own
  // engine there without touching the person's (an app opened from the Finder takes no environment).
  const devHome = (await host.readTextFile(join(host.tempDir(), "jaira-macos-home.txt")))?.trim();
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

/** The engine's description, when one is hosted and its socket is there. */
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
 * This install's own `jaira` (decision 0034 §2, as on Windows): `<resources>/engine/`, the CLI bundle
 * (`cli/jaira.mjs`) and the Node it runs on (`node`), staged by `scripts/engine.mjs` for a release
 * (`scripts/dist.mjs`) and for a build run from a checkout (`scripts/dev.mjs`). An app built without one
 * (Xcode's own Run) uses the `jaira` it is told of or finds (`jairaCommand`).
 */
let ownCommand: string | null | undefined;
export async function findOwnCommand(): Promise<string | null> {
  if (ownCommand !== undefined) return ownCommand;
  const cli = join(host.appDir(), "engine", "cli", "jaira.mjs");
  ownCommand = (await host.readTextFile(cli)) !== null ? join(host.appDir(), "engine") : null;
  return ownCommand;
}

/**
 * A `jaira` command line on this window's base root (`args` as the command takes them, unquoted words).
 * This install's own when it carries one; else `JAIRA_COMMAND` when it names one (a development
 * checkout's, as `JAIRA_ENGINE_COMMAND` names a server), else the `jaira` on the PATH — the PATH of the
 * person's login shell, since an app opened from the Finder has only the system's.
 */
export function jairaCommand(args: string): string {
  const home = homeOverride !== undefined ? ` --home ${quote(homeOverride)}` : "";
  if (typeof ownCommand === "string") return `${quote(join(ownCommand, "node"))} ${quote(join(ownCommand, "cli", "jaira.mjs"))}${home} ${args}`;
  const checkout = host.env("JAIRA_COMMAND");
  if (checkout !== "") return `${checkout}${home} ${args}`;
  const shell = host.env("SHELL") || "/bin/zsh";
  return `${quote(shell)} -l -c ${quote(`jaira${home} ${args}`)}`;
}

const forWindowPath = (base: string): string => join(base, "system", ENGINE_FOR_WINDOW_FILE);

/**
 * Whether the server `pid` was started on a window's behalf (`ENGINE_FOR_WINDOW_FILE`): by this window,
 * an earlier one, or the desktop. Closing this window stops such a server too.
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
 * window's module, which outlives a reload of this script.
 */
export let startedServer = host.startedServerHere();
let starting: Promise<EngineFile> | undefined;

/**
 * The engine, started when nothing hosts it. `JAIRA_ENGINE_COMMAND` names another command line to
 * start it with (a development checkout's); otherwise `jaira serve --detach`.
 */
export function findOrStartEngine(): Promise<EngineFile> {
  if (starting !== undefined) return starting;
  starting = (async () => {
    await findOwnCommand();
    const found = await readEngineFile();
    if (found !== undefined) return found;
    await baseDir();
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
      // Marked for any window, so the next one stops it too: this process may end without closing, and
      // `startedServer` goes with it.
      const mark: EngineForWindow = { pid: up.pid, by: "JaiRA for Mac", at: Date.now() };
      if (!(await host.writeTextFile(forWindowPath(await baseDir()), `${JSON.stringify(mark)}\n`))) log("engine: could not mark the server as started for a window");
      return up;
    }
    throw new Error("JaiRA could not start its engine: `jaira serve` did not answer within 45 seconds");
  })().finally(() => {
    starting = undefined;
  });
  return starting;
}
