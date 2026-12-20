import { DeviceEventEmitter } from "react-native";
import type { PushMessage, RunningWork, UpdateChannel, UpdateRestartAnswer, UpdateRestartChoice, UpdateState } from "@jaira/shared/browser";
import { host, log } from "./host";
import { baseDir, serverStopCommand } from "./localEngine";
import { bundleOf, passingPlace, replaceableLine, updateExitLine, updateScript } from "./installed";
import { channelOf, compareVersions } from "../../windows/src/updateVersions";

/**
 * JaiRA for Mac's own updates (decision 0034 §5, as JaiRA for Windows': `packages/windows/src/updates.ts`):
 * the same `update:*` channels and rules as Electron's main (`packages/app/src/main/updates.ts`), so the
 * sidebar's notice and About work as they are — a check 15 s after start and then hourly, download and
 * restart only when the person asks, a restart that waits for running work or pauses it.
 *
 * The feed is the releases repository's `macos-feed` release, whose `macos-<channel>.json` names the
 * newest JaiRA for Mac of that channel and its files by architecture (`scripts/release/macosFeed.mjs`).
 * Electron's line never reads it, nor this one Electron's or Windows'.
 *
 * The archive (`…-<arch>.zip`, the app as `scripts/dist.mjs` signed it) is downloaded and its SHA-512
 * checked against the feed; at the restart a script puts it in this app's place once the window has
 * closed, and opens it (`installed.ts`, `updateScript`: the signature and the team that signed are
 * checked there, and this version stays where anything fails). The engine this window started is
 * stopped first: the update replaces the Node it runs on.
 *
 * An app that cannot be replaced where it stands does not update itself, and says why: a development
 * build, one still where it was downloaded, one in a folder the person may not write.
 */

/** What the build says of itself, written into its resources by `scripts/dist.mjs`. Absent: a development build. */
interface BuildInfo {
  version: string;
  flavor: "app";
  arch: "x64" | "arm64";
}

interface FeedFile {
  name: string;
  url: string;
  size: number;
  sha512: string;
}

/** `macos-<channel>.json`. */
interface Feed {
  version: string;
  tag: string;
  date?: string;
  notes?: string;
  files: Partial<Record<BuildInfo["arch"], { zip?: FeedFile; dmg?: FeedFile }>>;
}

export const FEED_BASE = "https://github.com/ofersadgat/releases/releases/download/macos-feed";
const releasePage = (tag: string): string => `https://github.com/ofersadgat/releases/releases/tag/${tag}`;
const IDENTIFIER = "com.mistlabs.jaira.mac";
/** A release's version as the release scripts write one: nothing else is taken from a feed as a version. */
const VERSION = /^\d+\.\d+\.\d+(-nightly\.\d{8}\.\d+)?$/;

export interface UpdatePorts {
  /** The person's `updates.channel`, when set. */
  channelSetting(): Promise<UpdateChannel | undefined>;
  runningWork(): Promise<RunningWork[]>;
  /** Stops the engine when it is this install's (the update replaces its Node); resolves once it has. */
  stopOwnEngine(): Promise<void>;
  push(message: PushMessage): void;
  /** What runs once the window has closed, after the engine's own stop (the script that installs). */
  setUpdateExit(commandLine: string): void;
}

const CHECK_AFTER_MS = 15_000;
const CHECK_EVERY_MS = 60 * 60 * 1000;
const WAIT_POLL_MS = 5_000;

export function createUpdater(ports: UpdatePorts): {
  state(): Promise<UpdateState>;
  check(): Promise<UpdateState>;
  download(): Promise<UpdateState>;
  install(when: UpdateRestartChoice): Promise<UpdateRestartAnswer>;
  dismiss(version: string): Promise<UpdateState>;
  start(): void;
} {
  let build: BuildInfo | null | undefined;
  let state: UpdateState = { status: "idle", version: "0.0.0", channel: "stable" };
  let feed: Feed | undefined;
  let downloaded: string | undefined;
  let checking: Promise<UpdateState> | undefined;
  let waiting: ReturnType<typeof setInterval> | undefined;
  let nextDownload = 1_000_000;

  const set = (next: Partial<UpdateState>, clear: (keyof UpdateState)[] = []): UpdateState => {
    const merged = { ...state, ...next } as Record<string, unknown>;
    for (const key of clear) delete merged[key];
    state = merged as unknown as UpdateState;
    ports.push({ type: "update:changed", state } as PushMessage);
    return state;
  };

  const bundle = bundleOf(host.appDir());
  const work = `${host.tempDir().replace(/\/+$/, "")}/jaira-macos-update`;
  const dismissedFile = async (): Promise<string> => `${await baseDir()}/system/macos-updates.json`;
  /** The feed's folder: the release's own, or the one a development check names (`JAIRA_UPDATE_FEED`). */
  const feedBase = (): string => (host.env("JAIRA_UPDATE_FEED") || FEED_BASE).replace(/\/+$/, "");

  /** Why this app does not update itself, when it does not. */
  const whyNot = async (): Promise<string | undefined> => {
    if (build === null) return "This is a development build, which does not update itself.";
    if (host.env("JAIRA_DISABLE_AUTO_UPDATE") !== "") return "JAIRA_DISABLE_AUTO_UPDATE is set.";
    const passing = passingPlace(bundle);
    if (passing !== undefined) return `${passing}.`;
    const writable = await host.runCommand(0, replaceableLine(bundle), host.homeDir()).catch(() => undefined);
    if (writable?.exitCode !== 0) return `JaiRA for Mac cannot replace itself in ${bundle.replace(/\/[^/]*$/, "") || "/"}, which is not yours to write: a new version is installed as this one was.`;
    return undefined;
  };

  const load = async (): Promise<BuildInfo | null> => {
    if (build !== undefined) return build;
    const text = await host.readTextFile(`${host.appDir()}/build.json`);
    build = text === null ? null : (JSON.parse(text) as BuildInfo);
    const version = build?.version ?? "0.0.0";
    let dismissed: string | undefined;
    try {
      const kept = await host.readTextFile(await dismissedFile());
      if (kept !== null) dismissed = (JSON.parse(kept) as { dismissed?: string }).dismissed;
    } catch {
      // Nothing dismissed.
    }
    const disabled = await whyNot();
    state = {
      status: disabled !== undefined ? "disabled" : "idle",
      version,
      channel: channelOf(version),
      ...(disabled !== undefined ? { reason: disabled } : {}),
      ...(dismissed !== undefined ? { dismissed } : {}),
    };
    return build;
  };

  const channel = async (): Promise<UpdateChannel> => (await ports.channelSetting().catch(() => undefined)) ?? channelOf(state.version);

  const fileFor = (f: Feed): FeedFile | undefined => f.files?.[build!.arch]?.zip;

  const check = (): Promise<UpdateState> => {
    if (checking !== undefined) return checking;
    checking = (async () => {
      if ((await load()) === null || state.status === "disabled") return state;
      if (state.status === "downloading" || state.status === "downloaded") return state;
      const following = await channel();
      set({ status: "checking", channel: following }, ["error"]);
      try {
        const response = await fetch(`${feedBase()}/macos-${following}.json`, { cache: "no-store" } as RequestInit);
        if (response.status === 404) return set({ status: "up-to-date", checkedAt: Date.now() }, ["available"]);
        if (!response.ok) throw new Error(`the update feed answered HTTP ${response.status}`);
        const f = (await response.json()) as Feed;
        if (typeof f.version !== "string" || !VERSION.test(f.version)) throw new Error("the update feed names no version");
        // Newer on the channel being followed; after a switch away from the build's own channel, any
        // other version (going back from nightly to stable is a step back in numbers).
        const switched = following !== channelOf(state.version);
        const wanted = switched ? f.version !== state.version : compareVersions(f.version, state.version) > 0;
        if (!wanted || fileFor(f) === undefined) {
          feed = undefined;
          return set({ status: "up-to-date", checkedAt: Date.now() }, ["available"]);
        }
        feed = f;
        return set({
          status: "available",
          checkedAt: Date.now(),
          available: { version: f.version, url: releasePage(f.tag), ...(f.date !== undefined ? { releaseDate: f.date } : {}), ...(f.notes !== undefined ? { notes: f.notes } : {}) },
        });
      } catch (e) {
        log("updates: the check failed", e);
        return set({ status: "error", error: (e as Error).message, checkedAt: Date.now() });
      }
    })().finally(() => {
      checking = undefined;
    });
    return checking;
  };

  const download = async (): Promise<UpdateState> => {
    await load();
    if (state.status !== "available" || feed === undefined) return state;
    const file = fileFor(feed)!;
    const id = ++nextDownload;
    const sub = DeviceEventEmitter.addListener("jairaDownload", (e: { id: number; done: number; total: number }) => {
      if (e.id !== id) return;
      const total = e.total > 0 ? e.total : file.size;
      set({ percent: Math.max(0, Math.min(100, Math.round((e.done / Math.max(1, total)) * 100))) });
    });
    set({ status: "downloading", percent: 0 }, ["error"]);
    try {
      // Named by the version, not by the feed's own word for the file: that is a name, not a path.
      const target = `${work}/JaiRA-for-Mac-${feed.version}-${build!.arch}.zip`;
      const sha512 = await host.downloadFile(id, file.url, target);
      if (sha512 !== file.sha512) throw new Error(`the download does not match the feed's checksum (${file.name})`);
      downloaded = target;
      log(`updates: ${feed.version} is ready`);
      return set({ status: "downloaded" }, ["percent"]);
    } catch (e) {
      log("updates: the download failed", e);
      return set({ status: "error", error: (e as Error).message }, ["percent"]);
    } finally {
      sub.remove();
    }
  };

  /** The script that installs what was downloaded, written; the line that starts it once the window has closed. */
  const exitLine = async (reopen: boolean): Promise<string> => {
    const script = `${work}/install.sh`;
    const text = updateScript({
      version: feed!.version,
      zip: downloaded!,
      bundle,
      stage: `${work}/stage`,
      log: `${host.tempDir().replace(/\/+$/, "")}/jaira-macos-update.log`,
      identifier: IDENTIFIER,
      stopEngine: serverStopCommand(),
    });
    if (!(await host.writeTextFile(script, text))) throw new Error(`could not write ${script}`);
    return updateExitLine(script, reopen);
  };

  /** Ends the window into the update: the engine stopped, then the script that installs and opens the new version. */
  const restart = async (): Promise<void> => {
    if (downloaded === undefined || feed === undefined) throw new Error("no update has been downloaded");
    const line = await exitLine(true);
    await ports.stopOwnEngine();
    ports.setUpdateExit(line);
    host.closeWindow();
  };

  const busyOf = (running: RunningWork[]): { runs: number; turns: number } => ({
    runs: running.filter((w) => w.kind === "run").length,
    turns: running.filter((w) => w.kind === "turn").length,
  });

  const install = async (when: UpdateRestartChoice): Promise<UpdateRestartAnswer> => {
    await load();
    if (when === "cancel") {
      if (waiting !== undefined) clearInterval(waiting);
      waiting = undefined;
      set({}, ["pending", "busy"]);
      return { installing: false };
    }
    // The Update button downloads what is available first, as Electron's does (`apply`): no screen asks
    // for the download alone, and the choice is the restart's once it has finished.
    const ready = state.status === "available" ? await download() : state;
    if (ready.status !== "downloaded") return { installing: false };
    const running = await ports.runningWork().catch(() => [] as RunningWork[]);
    const busy = busyOf(running);
    if (when === "now" && running.length > 0) return { installing: false, busy };
    if (when === "later") {
      // The next close of the window installs it: the script after the window, as a restart does, and
      // the app is not opened again.
      ports.setUpdateExit(await exitLine(false));
      set({ pending: "on-quit" });
      return { installing: false, pending: "on-quit" };
    }
    if (when === "wait" && running.length > 0) {
      set({ pending: "waiting", busy });
      if (waiting !== undefined) clearInterval(waiting);
      waiting = setInterval(() => {
        void ports.runningWork().then(async (now) => {
          if (now.length > 0) return void set({ busy: busyOf(now) });
          clearInterval(waiting);
          waiting = undefined;
          await restart().catch((e: unknown) => set({ status: "error", error: (e as Error).message }, ["pending", "busy"]));
        });
      }, WAIT_POLL_MS);
      return { installing: false, pending: "waiting", busy };
    }
    // `now` with nothing going, `pause` (stopping the engine drains its runs, which resume at its next
    // start), or `wait` with nothing to wait for.
    await restart();
    return { installing: true };
  };

  const dismiss = async (version: string): Promise<UpdateState> => {
    await load();
    await host.writeTextFile(await dismissedFile(), `${JSON.stringify({ dismissed: version })}\n`).catch(() => false);
    return set({ dismissed: version });
  };

  return {
    state: async () => (await load(), state),
    check,
    download,
    install,
    dismiss,
    start: () => {
      setTimeout(() => {
        void check();
        setInterval(() => void check(), CHECK_EVERY_MS);
      }, CHECK_AFTER_MS);
    },
  };
}
