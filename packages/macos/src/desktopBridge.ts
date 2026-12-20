import type { IpcChannel, JairaBridge, PluginId, PushMessage, QuitChoice, RunningWork } from "@jaira/shared/browser";
import type { HostChannel } from "../../service/src/handlers";
import { engineBridge, type EngineBridge } from "../../client/bridges/engineBridge";
import { CLIENT_VERSION } from "../../client/bridges/clientVersion";
import { host, log, mirrorConsole } from "./host";
import { baseDir, findOrStartEngine, findOwnCommand, machineId, serverStopCommand, startedForWindow, startedServer, type EngineFile } from "./localEngine";
import { createUpdater } from "./updates";
import { COMMAND_LINK, bundleOf, commandOf, commandStatus, linkAsAdministratorLine, linkLine, promptDeclined, readLinkLine, type CommandStatus } from "./installed";
import { pipeSocket } from "../../windows/src/pipeSocket";
import { installMatchMedia } from "../../windows/src/matchMedia";
import { installQuitGuard, quitAnswers } from "../../windows/src/quit";
import { pluginInstall, pluginList, pluginRemove } from "../../windows/src/plugins";
import { installFreshening } from "../../windows/src/freshen";

/**
 * `window.jaira` for the Mac app: what Electron's preload gives its window (`preload.ts`), as JaiRA for
 * Windows' bridge is (`packages/windows/src/desktopBridge.ts`, which this follows line for line and
 * which says the whole of it). Installed before the app's modules load (`index.js`).
 *
 * The window's requests split in two: the host's own channels (`HOST_CHANNELS`), answered here by macOS
 * (`JairaHost`) or by saying what this app does not do yet; and every other channel, the engine's,
 * carried over its local socket (`pipeSocket`) and proved by `engine.json`'s token.
 *
 * What the Mac does not do yet, and says so rather than pretend: serve a granted artifact to a web view,
 * and export an artboard.
 */

type Answer = (request: unknown) => unknown;

let engine: EngineFile | undefined;
let current: EngineBridge | undefined;
let connected = false;
/** Whether closing the window stops the server it is on (`settleQuit`), for the quit guard. */
let stopsOnClose = false;
const listeners = new Set<(message: PushMessage) => void>();

/** A push of this window's own (the quit's, the plugins'), to its listeners as the engine's are. */
function pushToWindow(message: PushMessage): void {
  for (const listener of [...listeners]) {
    try {
      listener(message);
    } catch (e) {
      console.error("[jaira] a push listener threw", message.type, e);
    }
  }
}
let firstConnection: Promise<void>;
let markConnected!: () => void;
firstConnection = new Promise((resolve) => (markConnected = resolve));

/** The shell's line across its top, as the phone says it (`connectionLost`/`connectionRestored`). */
function shell(): { connectionLost: (reason: string) => void; connectionRestored: () => void } {
  // Required when needed, not imported: this module runs before the app's, and must not load them.
  return require("@jaira/universal") as { connectionLost: (reason: string) => void; connectionRestored: () => void };
}

/** Until when no engine is looked for or started: set as an update stops this window's own. */
let engineHeldUntil = 0;
const UPDATE_HOLD_MS = 30_000;

function connect(): void {
  const mine = engineBridge({
    url: "local",
    resolveUrl: async () => {
      // An update stopped the engine and is closing the window: no engine is started from the app about
      // to be replaced. Past the hold the window is evidently staying, and gets its engine back.
      const hold = engineHeldUntil - Date.now();
      if (hold > 0) await new Promise((done) => setTimeout(done, hold));
      return (engine = await findOrStartEngine()).pipe;
    },
    token: () => engine?.token ?? "",
    client: "JaiRA for Mac",
    version: CLIENT_VERSION,
    where: "this machine's engine",
    socket: pipeSocket,
    retryMs: 500,
    maxRetryMs: 5000,
  });
  current = mine;
  mine.subscribe((message) => {
    // The settings moved: whether quitting stops the server may have too.
    if (message.type === "store:invalidate" && (message as { scope?: string }).scope === "config") void settleQuit();
    // A page an engine with no screen of its own (`--serve`, which `app:native` starts) wants opened —
    // a forge sign-in's device-code page: opened here, where the person is, as Electron's main does
    // (`desktop.ts`, decision 0013 §8). Only http(s): the URL came from a forge's answer.
    if (message.type === "open:external" && /^https?:\/\//i.test(message.url)) void host.openExternal(message.url).catch(() => false);
    for (const listener of [...listeners]) {
      try {
        listener(message);
      } catch (e) {
        console.error("[jaira] a push listener threw", message.type, e);
      }
    }
  });
  let wasConnected = false;
  mine.onState((state) => {
    log(`engine: ${state.state}${"reason" in state ? ` (${state.reason})` : ""}${state.state === "connected" ? ` to ${engine?.kind ?? "?"} pid ${engine?.pid ?? "?"}` : ""}`);
    if (current !== mine) return;
    switch (state.state) {
      case "connected":
        connected = true;
        markConnected();
        void settleQuit();
        if (wasConnected) shell().connectionRestored();
        wasConnected = true;
        return;
      case "waiting":
        connected = false;
        if (wasConnected) shell().connectionLost(state.reason);
        return;
      case "refused":
      case "mismatch":
        // A token read just before its host was replaced, or another JaiRA's engine: read engine.json
        // again from scratch, in a moment.
        connected = false;
        if (wasConnected) shell().connectionLost(state.reason);
        current = undefined;
        setTimeout(connect, 1000);
        return;
      default:
        return;
    }
  });
}

/**
 * What runs once the window has closed: the stop of the server this window started (`settleQuit`), then
 * an update's installer (`updates.ts`), as one line for the shell.
 */
const exitParts = { server: "", update: "" };
function applyExit(): void {
  host.setExitCommand([exitParts.server, exitParts.update].filter((p) => p !== "").join(" ; "));
}

const updater = createUpdater({
  channelSetting: async () => {
    if (current === undefined || !connected) return undefined;
    const config = (await current.invoke("config:read", undefined as never)) as { effective?: { updates?: { channel?: "stable" | "nightly" } } };
    return config.effective?.updates?.channel;
  },
  runningWork: async () => (current === undefined ? [] : ((await current.invoke("engine:runningWork" as never, undefined as never)) as RunningWork[])),
  // The update replaces the Node this install's engine runs on: a server this window started is stopped
  // (draining its runs, which resume at its next start) whatever `keepServerRunning` says.
  stopOwnEngine: async () => {
    if (!startedServer || engine?.kind !== "server") return;
    log("updates: stopping the engine this window started, for the update");
    engineHeldUntil = Date.now() + UPDATE_HOLD_MS;
    await host.runCommand(0, serverStopCommand(), await baseDir()).catch((e: unknown) => log("updates: the engine did not stop", e));
  },
  push: pushToWindow,
  setUpdateExit: (commandLine) => {
    exitParts.update = commandLine;
    applyExit();
  },
});

/**
 * The `jaira` command on the PATH (decision 0034 §2): a link at `/usr/local/bin/jaira`, where Electron's
 * JaiRA puts its own, pointing at one install. Installed here when it points at this install's own
 * command (`<engine>/jaira`); About's action points it here. A build run from a checkout has no engine
 * of its own, and an app still where it was downloaded has no place that lasts (`installed.ts`).
 */
async function cliStatus(): Promise<CommandStatus> {
  const engine = await findOwnCommand();
  const read = engine === null ? undefined : await host.runCommand(0, readLinkLine(COMMAND_LINK), host.homeDir()).catch(() => undefined);
  const linked = read !== undefined && read.exitCode === 0 ? read.stdout.trim() : null;
  return commandStatus({ engine, bundle: bundleOf(host.appDir()), linked });
}

/** Points the link here: as the person where they may write `/usr/local/bin`, else with macOS's own administrator prompt. */
async function cliInstall(): Promise<CommandStatus> {
  const engine = await findOwnCommand();
  const before = await cliStatus();
  if (engine === null || !before.canInstall) return before;
  const command = commandOf(engine);
  const plain = await host.runCommand(0, linkLine(command, COMMAND_LINK), host.homeDir());
  if (plain.exitCode !== 0) {
    const asked = await host.runCommand(0, linkAsAdministratorLine(command, COMMAND_LINK), host.homeDir());
    if (asked.exitCode !== 0 && !promptDeclined(asked.stderr)) throw new Error(`the jaira command could not be put at ${COMMAND_LINK}: ${asked.stderr.trim() || plain.stderr.trim() || "the link was not made"}`);
  }
  return cliStatus();
}

const hostAnswers: Record<HostChannel, Answer> = {
  "device:self": () => machineId(),
  "update:state": () => updater.state(),
  "update:check": () => updater.check(),
  "update:download": () => updater.download(),
  "update:install": (request) => updater.install((request as { when?: "now" | "later" | "pause" | "wait" | "cancel" } | undefined)?.when ?? "wait"),
  "update:dismiss": (request) => updater.dismiss((request as { version: string }).version),
  "quit:state": () => quitAnswers.state(),
  "quit:answer": (request) => quitAnswers.answer((request as { choice: QuitChoice }).choice),
  "quit:shown": () => quitAnswers.shown(),
  // Through the installed `jaira` command, on the store every JaiRA here shares (`plugins.ts`).
  "plugin:list": () => pluginList(),
  "plugin:install": (request) => pluginInstall((request as { id: PluginId }).id, pushToWindow),
  "plugin:remove": (request) => pluginRemove((request as { id: PluginId }).id, pushToWindow),
  "cli:status": () => cliStatus(),
  "cli:install": () => cliInstall(),
  "engine:status": () => ({
    mode: connected ? "remote" : "starting",
    ...(engine !== undefined ? { host: { kind: engine.kind, pid: engine.pid, version: engine.version, startedAt: engine.startedAt } } : {}),
    pid: 0,
    startedServer,
  }),
  // This build's own manifest, which the app carries in its resources.
  "licenses:read": async () => {
    const file = `${host.appDir()}/licenses/third-party-licenses.json`;
    const text = await host.readTextFile(file);
    if (text === null) throw new Error(`JaiRA for Mac was built without its license manifest (${file}).`);
    return JSON.parse(text) as unknown;
  },
  "shell:saveFile": async (request) => {
    const { name, data } = request as { name: string; data: string };
    return { file: await host.saveFileDialog(name, data) };
  },
  // As Electron's (`exportArtboard`): drawn unseen at the artboard's size, then saved where the person says.
  "shell:exportArtboard": async (request) => {
    const { url, width, height, format, name } = request as { url: string; width: number; height: number; format: "png" | "pdf"; name: string };
    // Only what the engine grants a frame (http(s), as the board's frames are served here): never a file.
    if (!/^https?:\/\//i.test(url)) throw new Error("only an artboard of a canvas can be exported");
    const size = (n: number): number => Math.max(1, Math.min(8000, Math.round(n)));
    const data = await host.exportPage(url, size(width), size(height), format);
    return { file: await host.saveFileDialog(`${name.replace(/[\\/:*?"<>|]+/g, "-")}.${format}`, data) };
  },
  "shell:download": async (request) => ({ started: await host.openExternal((request as { url: string }).url) }),
  "shell:copyImageAt": () => ({ copied: false }),
  "shell:edit": (request) => ({ verb: (request as { verb: string }).verb }),
  // Chromium's spellchecker answers this in Electron (a right-clicked misspelled word); this window has
  // none feeding its menus, so none is offered and nothing is done.
  "shell:spelling": () => ({ done: false }),
};

/**
 * Development: what `$TMPDIR/jaira-macos-screen.txt` says of where the window opens — `fresh` (nowhere
 * the device stood), `open:<address JSON>` (that place), else where the device's last window stood.
 */
/**
 * What closing the window does to the engine, as Electron's quit (`quitStopsRemote`, desktop.ts): a
 * server this window started, or one started on any window's behalf (`startedForWindow`: an earlier
 * window's, the desktop's, `npm run app:native`'s), is stopped with it unless `engine.keepServerRunning`
 * keeps it; anything else (a desktop's engine, a server a person started) is not this window's. Said to
 * the native host ahead of time, since nothing runs in here once the window has gone.
 */
async function settleQuit(): Promise<void> {
  try {
    const forWindow = engine?.kind === "server" && (startedServer || (await startedForWindow(engine.pid)));
    if (!forWindow || engine?.kind !== "server" || current === undefined) {
      exitParts.server = "";
      applyExit();
      stopsOnClose = false;
      return;
    }
    const config = (await current.invoke("config:read", undefined as never)) as { effective?: { engine?: { keepServerRunning?: boolean } } };
    const keep = config.effective?.engine?.keepServerRunning === true;
    exitParts.server = keep ? "" : serverStopCommand();
    applyExit();
    stopsOnClose = !keep;
    log(`engine: closing the window ${keep ? "keeps" : "stops"} the server ${startedServer ? "it started" : "started for a window"}`);
  } catch (e) {
    log("engine: could not read whether to keep the server", e);
  }
}

let fresh: Promise<string | undefined> | undefined;
function freshStart(): Promise<string | undefined> {
  fresh ??= host.readTextFile(`${host.tempDir()}/jaira-macos-screen.txt`).then(
    (text) => text?.trim() || undefined,
    () => undefined,
  );
  return fresh;
}

const bridge: JairaBridge = {
  invoke(channel: IpcChannel, request: unknown) {
    const local = (hostAnswers as Record<string, Answer | undefined>)[channel];
    if (local !== undefined) {
      try {
        return Promise.resolve(local(request)) as never;
      } catch (e) {
        return Promise.reject(e instanceof Error ? e : new Error(String(e))) as never;
      }
    }
    // Development: `$TMPDIR/jaira-macos-screen.txt` saying `fresh` opens the window on nothing of the
    // device's (no `window:last`), rather than where the device's last window stood.
    if (channel === "window:last") {
      return freshStart().then(async (screen) => {
        if (screen === "fresh") return null;
        const opened = screen?.startsWith("open:") === true ? JSON.parse(screen.slice("open:".length)) : undefined;
        if (opened !== undefined) return opened;
        if (!connected) await firstConnection;
        const last = await current!.invoke(channel, request as never);
        log("window:last", last);
        return last;
      }) as never;
    }
    const send = (): Promise<unknown> => {
      if (current === undefined) return Promise.reject(new Error("JaiRA is finding or starting its engine"));
      return current.invoke(channel, request as never);
    };
    return (connected ? send() : firstConnection.then(send)) as never;
  },
  subscribe(listener) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
} as JairaBridge;

export function installDesktopBridge(): void {
  mirrorConsole();
  installMatchMedia();
  log("JaiRA for Mac: starting");
  (globalThis as { window?: { jaira?: JairaBridge } }).window ??= globalThis as never;
  (globalThis as unknown as { window: { jaira?: JairaBridge } }).window.jaira = bridge;
  connect();
  installQuitGuard({
    stopsOnClose: () => stopsOnClose,
    runningWork: async () => (current === undefined ? [] : ((await current.invoke("engine:runningWork" as never, undefined as never)) as RunningWork[])),
    push: pushToWindow,
  });
  updater.start();
  installFreshening((channel) => (current === undefined || !connected ? Promise.resolve() : current.invoke(channel as never, undefined as never)));
}
