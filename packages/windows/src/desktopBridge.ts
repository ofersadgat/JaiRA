import type { IpcChannel, JairaBridge, PluginId, PushMessage, QuitChoice, RunningWork } from "@jaira/shared/browser";
import type { HostChannel } from "../../service/src/handlers";
import { engineBridge, type EngineBridge } from "../../client/bridges/engineBridge";
import { CLIENT_VERSION } from "../../client/bridges/clientVersion";
import { host, log, mirrorConsole } from "./host";
import { baseDir, findOrStartEngine, findOwnCommand, machineId, serverStopCommand, startedForWindow, startedServer, type EngineFile } from "./localEngine";
import { createUpdater } from "./updates";
import { pipeSocket } from "./pipeSocket";
import { installMatchMedia } from "./matchMedia";
import { installQuitGuard, quitAnswers } from "./quit";
import { pluginInstall, pluginList, pluginRemove } from "./plugins";
import { artifactAddressOf, installArtifactServing, type Served } from "./artifacts";
import { installFreshening } from "./freshen";
import { installDrawReports } from "./drawReports";
import { installTaskbar } from "./taskbar";

/**
 * `window.jaira` for the Windows app: what Electron's preload gives its window (`preload.ts`), so the
 * universal tree takes the desktop's path everywhere it asks (`Remote`, the quit, update, notice and
 * environment stores). Installed before the app's modules load (`index.js`).
 *
 * As in Electron's main process (`desktop.ts`, `dispatch`), the window's requests split in two:
 *
 * - The host's own channels (`HOST_CHANNELS`, `packages/service/src/handlers.ts`): answered here, by
 *   Windows (`JairaHost`) or by saying what this app does not do yet.
 * - Every other channel is the engine's: carried over its local pipe (`pipeSocket`), proved by
 *   `engine.json`'s token as any client of a local engine is (decision 0012 A§3), with the phone's
 *   bridge doing the framing, the waiting and the resync after a reconnection (`engineBridge`).
 *
 * A request made before the engine first answers waits for it — Electron's window is loaded once main
 * has found or started the engine; here the window draws first.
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

/** The taskbar button's badge and bar, kept from the engine's pushes. */
const taskbar = installTaskbar({
  invoke: (channel) => (current === undefined ? Promise.reject(new Error("the engine is not there yet")) : current.invoke(channel as never, undefined as never)),
  subscribe: (listener) => void listeners.add(listener),
});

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
    client: "JaiRA for Windows",
    version: CLIENT_VERSION,
    where: "this machine's engine",
    socket: pipeSocket,
    // A grant is loaded from the web views' own address, not an HTTP route this pipe does not have.
    artifactAddress: artifactAddressOf,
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
        taskbar.connected();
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
 * an update's installer (`updates.ts`). Two parts go through a script, so neither quotes the other.
 * Resolves once the window has it: a window closed sooner would run what it was told before.
 */
const exitParts = { server: "", update: "" };
async function applyExit(): Promise<void> {
  const parts = [exitParts.server, exitParts.update].filter((p) => p !== "");
  if (parts.length <= 1) {
    host.setExitCommand(parts[0] ?? "");
    return;
  }
  const script = `${host.env("TEMP")}\\jaira-windows-exit.cmd`;
  const ok = await host.writeTextFile(script, `@echo off\r\n${parts.join("\r\n")}\r\n`);
  host.setExitCommand(ok ? `cmd.exe /d /c "${script}"` : parts[1]!);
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
    return applyExit();
  },
});

/** The `jaira` command's forwarding script, which every JaiRA on this machine writes to point at itself. */
const shimPath = (): string => `${host.env("LOCALAPPDATA")}\\Microsoft\\WindowsApps\\jaira.cmd`;

async function cliStatus(): Promise<unknown> {
  const own = await findOwnCommand();
  if (own === null) return { state: "development", reason: "a development build: the jaira on the PATH is used", canInstall: false };
  // A terminal is outside the package, and Windows runs none of a package's files from there.
  if (host.packageFamily() !== "") {
    return { state: "unavailable", reason: "the MSIX's engine runs only inside its package; JaiRA for Windows' installer, or JaiRA's, puts the jaira command on the PATH", canInstall: false };
  }
  const text = await host.readTextFile(shimPath());
  return text !== null && text.includes(own) ? { state: "installed", path: shimPath(), canInstall: true } : { state: "missing", canInstall: true };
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
  // The `jaira` command on the PATH (decision 0034 §2): `jaira.cmd` in WindowsApps, pointing at one
  // install. Installed here when it points at this install's own engine; About's action points it here.
  "cli:status": () => cliStatus(),
  "cli:install": async () => {
    const own = await findOwnCommand();
    if (own === null || host.packageFamily() !== "") return cliStatus();
    await host.writeTextFile(shimPath(), `@echo off\r\nrem Installed by JaiRA for Windows: the jaira command.\r\n"${own}" %*\r\n`);
    return cliStatus();
  },
  "engine:status": () => ({
    mode: connected ? "remote" : "starting",
    ...(engine !== undefined ? { host: { kind: engine.kind, pid: engine.pid, version: engine.version, startedAt: engine.startedAt } } : {}),
    pid: 0,
    startedServer,
  }),
  // This build's own manifest (scripts/licenses.mts), which the package carries beside the executable.
  "licenses:read": async () => {
    const file = `${host.appDir()}\\licenses\\third-party-licenses.json`;
    const text = await host.readTextFile(file);
    if (text === null) throw new Error(`JaiRA for Windows was built without its license manifest (${file}). Run npm run bundle and npm run licenses in packages/windows, then build again.`);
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
 * Development: what `%TEMP%\jaira-windows-screen.txt` says of where the window opens — `fresh` (nowhere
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
      await applyExit();
      stopsOnClose = false;
      return;
    }
    const config = (await current.invoke("config:read", undefined as never)) as { effective?: { engine?: { keepServerRunning?: boolean } } };
    const keep = config.effective?.engine?.keepServerRunning === true;
    exitParts.server = keep ? "" : serverStopCommand();
    await applyExit();
    stopsOnClose = !keep;
    log(`engine: closing the window ${keep ? "keeps" : "stops"} the server ${startedServer ? "it started" : "started for a window"}`);
  } catch (e) {
    log("engine: could not read whether to keep the server", e);
  }
}

let fresh: Promise<string | undefined> | undefined;
function freshStart(): Promise<string | undefined> {
  fresh ??= host.readTextFile(`${host.env("TEMP")}\\jaira-windows-screen.txt`).then(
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
    // Development: `%TEMP%\jaira-windows-screen.txt` saying `fresh` opens the window on nothing of the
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
  log("JaiRA for Windows: starting");
  (globalThis as { window?: { jaira?: JairaBridge } }).window ??= globalThis as never;
  (globalThis as unknown as { window: { jaira?: JairaBridge } }).window.jaira = bridge;
  connect();
  installQuitGuard({
    stopsOnClose: () => stopsOnClose,
    runningWork: async () => (current === undefined ? [] : ((await current.invoke("engine:runningWork" as never, undefined as never)) as RunningWork[])),
    push: pushToWindow,
  });
  installArtifactServing(async (token, path) => {
    if (!connected) await firstConnection;
    if (current === undefined) throw new Error("no engine");
    return (await current.invoke("engine:servedArtifact" as never, { token, path } as never)) as Served | null;
  });
  updater.start();
  installDrawReports((level, message, detail) => bridge.invoke("engine:recordApp" as IpcChannel, { level, message, detail } as never));
  installFreshening((channel) => (current === undefined || !connected ? Promise.resolve() : current.invoke(channel as never, undefined as never)));
}
