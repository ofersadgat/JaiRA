import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * JaiRA for Windows' updater (`packages/windows/src/updates.ts`) behind the Update button, which asks
 * only for `update:install` (`updatesStore.ts`): what is available is downloaded first, and the window
 * closes only once it holds the installer's command line.
 */
const fake = vi.hoisted(() => ({ calls: [] as string[], sha512: "sum", build: {} as Record<string, unknown> }));

// The copy the Windows app resolves: its own, or the workspace's where npm hoisted it.
const reactNative = vi.hoisted(() => () => ({ DeviceEventEmitter: { addListener: () => ({ remove: () => undefined }) } }));
vi.mock("react-native", reactNative);
vi.mock("../../windows/node_modules/react-native/index.js", reactNative);
vi.mock("../../windows/src/localEngine", () => ({ baseDir: async () => "C:\\home" }));
vi.mock("../../windows/src/host", () => ({
  log: () => undefined,
  host: {
    appDir: () => "C:\\app",
    env: (name: string) => (name === "TEMP" ? "C:\\temp" : ""),
    readTextFile: async (path: string) => (path.endsWith("build.json") ? JSON.stringify(fake.build) : null),
    writeTextFile: async () => true,
    downloadFile: async (_id: number, url: string) => (fake.calls.push(`download ${url}`), fake.sha512),
    stagePackage: async (_id: number, uri: string, _any: boolean, restart: boolean) => (fake.calls.push(`${restart ? "register" : "stage"} ${uri}`), true),
    closeWindow: () => void fake.calls.push("close"),
  },
}));

import type { PushMessage, RunningWork, UpdateChannel, UpdateRestartAnswer, UpdateRestartChoice, UpdateState } from "@jaira/shared/browser";

/** The updater as this test uses it. Loaded by an address TypeScript does not follow: the Windows app's
 * sources bring React Native's global types, which would replace Node's in this whole type check. */
type CreateUpdater = (ports: {
  channelSetting(): Promise<UpdateChannel | undefined>;
  runningWork(): Promise<RunningWork[]>;
  stopOwnEngine(): Promise<void>;
  push(message: PushMessage): void;
  setUpdateExit(commandLine: string): Promise<void>;
}) => { state(): Promise<UpdateState>; check(): Promise<UpdateState>; install(when: UpdateRestartChoice): Promise<UpdateRestartAnswer> };
const source: string = "../../windows/src/updates";
const { createUpdater } = (await import(source)) as { createUpdater: CreateUpdater };

const file = (name: string) => ({ name, url: `https://example.test/${name}`, size: 1, sha512: "sum" });
const INSTALLER = '"C:\\temp\\jaira-windows-update\\setup.exe" /S';

function updater(work: RunningWork[] = []) {
  return createUpdater({
    channelSetting: async () => undefined,
    runningWork: async () => work,
    stopOwnEngine: async () => void fake.calls.push("stop engine"),
    push: () => undefined,
    setUpdateExit: async (line) => {
      // Two parts go through a script, which takes a moment to write.
      await new Promise((done) => setTimeout(done, 5));
      fake.calls.push(`exit ${line}`);
    },
  });
}

beforeEach(() => {
  fake.calls = [];
  fake.sha512 = "sum";
  fake.build = { version: "0.1.0", flavor: "unpackaged", arch: "x64" };
  const feed = { version: "0.1.1", tag: "windows-v0.1.1", files: { x64: { installer: file("setup.exe"), msix: file("app.msix") } } };
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify(feed)));
});
afterEach(() => vi.unstubAllGlobals());

describe("JaiRA for Windows' Update button", () => {
  it("downloads what is available, then closes into the installer", async () => {
    const u = updater();
    expect((await u.check()).status).toBe("available");
    expect(await u.install("wait")).toEqual({ installing: true });
    expect(fake.calls).toEqual(["download https://example.test/setup.exe", "stop engine", `exit ${INSTALLER} --relaunch`, "close"]);
  });

  it("stages the MSIX, then has Windows register it", async () => {
    fake.build = { ...fake.build, flavor: "msix" };
    const u = updater();
    await u.check();
    expect(await u.install("wait")).toEqual({ installing: true });
    expect(fake.calls).toEqual(["stage https://example.test/app.msix", "stop engine", "register https://example.test/app.msix"]);
  });

  it("installs nothing from a download that does not match the feed", async () => {
    fake.sha512 = "other";
    const u = updater();
    await u.check();
    expect(await u.install("wait")).toEqual({ installing: false });
    expect((await u.state()).status).toBe("error");
    expect(fake.calls).toEqual(["download https://example.test/setup.exe"]);
  });

  it("downloads, and leaves the restart to a choice, while work is going", async () => {
    const u = updater([{ kind: "run" } as RunningWork]);
    await u.check();
    expect(await u.install("now")).toEqual({ installing: false, busy: { runs: 1, turns: 0 } });
    expect((await u.state()).status).toBe("downloaded");
    expect(await u.install("later")).toEqual({ installing: false, pending: "on-quit" });
    expect(fake.calls).toEqual(["download https://example.test/setup.exe", `exit ${INSTALLER}`]);
  });

  it("does nothing when there is no update", async () => {
    expect(await updater().install("wait")).toEqual({ installing: false });
    expect(fake.calls).toEqual([]);
  });
});
