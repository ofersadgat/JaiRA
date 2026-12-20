import { DeviceEventEmitter } from "react-native";
import type { PushMessage, RunningWork, UpdateChannel, UpdateRestartAnswer, UpdateRestartChoice, UpdateState } from "@jaira/shared/browser";
import { host, log } from "./host";
import { baseDir } from "./localEngine";
import { channelOf, compareVersions } from "./updateVersions";

/**
 * JaiRA for Windows' own updates (decision 0034 §5): the same `update:*` channels and rules as
 * Electron's main (`packages/app/src/main/updates.ts`), so the sidebar's notice and About work as they
 * are — a check 15 s after start and then hourly, download and restart only when the person asks, a
 * restart that waits for running work or pauses it.
 *
 * The feed is the releases repository's `windows-feed` release, whose `windows-<channel>.json` names the
 * newest JaiRA for Windows of that channel and its files by architecture. Electron's line never reads
 * it, nor this one Electron's.
 *
 * - **Unpackaged:** the installer is downloaded, its SHA-512 checked against the feed, and on restart run
 *   silently (`/S --relaunch`) once the window has closed.
 * - **MSIX:** Windows downloads and stages the package now, and registers it at the restart, ending the
 *   app and starting it again (`stagePackage`).
 *
 * Either way the engine this window started is stopped first: the update replaces the Node it runs on.
 */

/** What the build says of itself, written beside the executable by `scripts/dist.mjs`. Absent: a development build. */
interface BuildInfo {
  version: string;
  flavor: "unpackaged" | "msix";
  arch: "x64" | "arm64";
}

interface FeedFile {
  name: string;
  url: string;
  size: number;
  sha512: string;
}

/** `windows-<channel>.json`. */
interface Feed {
  version: string;
  tag: string;
  date?: string;
  notes?: string;
  files: Partial<Record<BuildInfo["arch"], { installer?: FeedFile; msix?: FeedFile }>>;
}

export const FEED_BASE = "https://github.com/ofersadgat/releases/releases/download/windows-feed";
const releasePage = (tag: string): string => `https://github.com/ofersadgat/releases/releases/tag/${tag}`;

export interface UpdatePorts {
  /** The person's `updates.channel`, when set. */
  channelSetting(): Promise<UpdateChannel | undefined>;
  runningWork(): Promise<RunningWork[]>;
  /** Stops the engine when it is this install's (the update replaces its Node); resolves once it has. */
  stopOwnEngine(): Promise<void>;
  push(message: PushMessage): void;
  /** What runs once the window has closed, after the engine's own stop (the installer); resolves once the window has it. */
  setUpdateExit(commandLine: string): Promise<void>;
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

  const dismissedFile = async (): Promise<string> => `${await baseDir()}\\system\\windows-updates.json`;

  const load = async (): Promise<BuildInfo | null> => {
    if (build !== undefined) return build;
    const text = await host.readTextFile(`${host.appDir()}\\build.json`);
    build = text === null ? null : (JSON.parse(text) as BuildInfo);
    const version = build?.version ?? "0.0.0";
    let dismissed: string | undefined;
    try {
      const kept = await host.readTextFile(await dismissedFile());
      if (kept !== null) dismissed = (JSON.parse(kept) as { dismissed?: string }).dismissed;
    } catch {
      // Nothing dismissed.
    }
    const disabled =
      build === null ? "This is a development build, which does not update itself." : host.env("JAIRA_DISABLE_AUTO_UPDATE") !== "" ? "JAIRA_DISABLE_AUTO_UPDATE is set." : undefined;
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

  const fileFor = (f: Feed): FeedFile | undefined => {
    const files = f.files[build!.arch];
    return build!.flavor === "msix" ? files?.msix : files?.installer;
  };

  const check = (): Promise<UpdateState> => {
    if (checking !== undefined) return checking;
    checking = (async () => {
      if ((await load()) === null || state.status === "disabled") return state;
      if (state.status === "downloading" || state.status === "downloaded") return state;
      const following = await channel();
      set({ status: "checking", channel: following }, ["error"]);
      try {
        const response = await fetch(`${FEED_BASE}/windows-${following}.json`, { cache: "no-store" } as RequestInit);
        if (response.status === 404) return set({ status: "up-to-date", checkedAt: Date.now() }, ["available"]);
        if (!response.ok) throw new Error(`the update feed answered HTTP ${response.status}`);
        const f = (await response.json()) as Feed;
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
      if (build!.flavor === "msix") {
        await host.stagePackage(id, file.url, channelOf(feed.version) !== channelOf(state.version), false);
        downloaded = file.url;
      } else {
        const target = `${host.env("TEMP")}\\jaira-windows-update\\${file.name}`;
        const sha512 = await host.downloadFile(id, file.url, target);
        if (sha512 !== file.sha512) throw new Error(`the download does not match the feed's checksum (${file.name})`);
        downloaded = target;
      }
      log(`updates: ${feed.version} is ready`);
      return set({ status: "downloaded" }, ["percent"]);
    } catch (e) {
      log("updates: the download failed", e);
      return set({ status: "error", error: (e as Error).message }, ["percent"]);
    } finally {
      sub.remove();
    }
  };

  /** Ends the window into the update: the engine stopped, then the installer, or Windows' registration. */
  const restart = async (): Promise<void> => {
    if (downloaded === undefined || feed === undefined) throw new Error("no update has been downloaded");
    await ports.stopOwnEngine();
    if (build!.flavor === "msix") {
      // Windows ends this process to register the staged package and starts it again.
      await host.stagePackage(++nextDownload, downloaded, channelOf(feed.version) !== channelOf(state.version), true);
      return;
    }
    await ports.setUpdateExit(`"${downloaded}" /S --relaunch`);
    host.closeWindow();
  };

  const busyOf = (work: RunningWork[]): { runs: number; turns: number } => ({
    runs: work.filter((w) => w.kind === "run").length,
    turns: work.filter((w) => w.kind === "turn").length,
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
    const work = await ports.runningWork().catch(() => [] as RunningWork[]);
    const busy = busyOf(work);
    if (when === "now" && work.length > 0) return { installing: false, busy };
    if (when === "later") {
      // The next close of the window installs it: the installer after the window, as a restart does.
      if (build!.flavor !== "msix") await ports.setUpdateExit(`"${downloaded}" /S`);
      set({ pending: "on-quit" });
      return { installing: false, pending: "on-quit" };
    }
    if (when === "wait" && work.length > 0) {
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
