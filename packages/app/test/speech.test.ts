/**
 * Speech in Settings → Connections (its engines) and Models → Library (its models), below the pixels: what the
 * engine asks the framework's speech half, where JaiRA's own speech builds go, an install and a download as
 * JaiRA's install jobs, what putting a model on a task writes into the layer Settings is editing (the model by
 * name, an alias, the family), and dictation and reading aloud through ONE kept speech router.
 *
 * The machine is stood in for: `lookAtSpeech` answers Unsloth Studio's audio.cpp, a whisper.cpp of JaiRA's, the
 * builds to install and the catalog with two models here; the store and the router record what they are asked.
 * What is written, refused and shown is the framework's own.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { initProject } from "@jaira/persistence";
import { testHome } from "@jaira/testing";
import type { PushMessage } from "@jaira/shared";
import { AppService, withModelEntries } from "@jaira/service";
import { base64Of } from "../src/renderer/speechOffer";

const fake = vi.hoisted(() => {
  // Real files: a model or an engine that is gone can't answer.
  const ROOT = `${(process.env["TEMP"] ?? process.env["TMPDIR"] ?? "/tmp").replace(/\\/g, "/")}/jaira-speech-machine-${process.pid}`;
  const HUB = `${ROOT}/hub`;
  const BASE_EN = `${HUB}/models--ggerganov--whisper.cpp/snapshots/w1/ggml-base.en-q8_0.bin`;
  const KOKORO = `${HUB}/models--unsloth--Kokoro-82M-GGUF/snapshots/k1`;
  const STUDIO_AUDIO = `${ROOT}/unsloth/audiocpp_server.exe`;
  const WHISPER = `${ROOT}/engines/w1/whisper-server.exe`;
  const whisperCpu = { id: "whisper:ggml-org:b5907:windows-x64-cpu", kind: "whisper", repo: "ggml-org/whisper.cpp", tag: "b5907", os: "windows", arch: "x64", backend: "cpu", flavor: "cpu", assets: [], sizeBytes: 9_400_000 };
  const baseEn = { id: "whisper:base.en-q8_0", kind: "whisper", tasks: ["transcribe"], label: "Whisper base.en (q8_0)", note: "Dictation in English, quick anywhere", repo: "ggerganov/whisper.cpp", files: ["ggml-base.en-q8_0.bin"], sizeBytes: 82_000_000, languages: "English", recommended: true };
  const kokoro = { id: "audiocpp:Kokoro-82M-GGUF:q8_0", kind: "audiocpp", tasks: ["speak"], label: "Kokoro 82M", note: "A natural voice", repo: "unsloth/Kokoro-82M-GGUF", files: ["Kokoro-82M-Q8_0.gguf", "voices/af_heart.bin"], sizeBytes: 190_000_000, family: "kokoro_tts", entry: "Kokoro-82M-Q8_0.gguf", voices: ["af_heart", "am_adam"], needsEspeak: true, recommended: true };
  const found = (directory = `${ROOT}/engines`) => ({
    machine: { os: "windows", arch: "x64", gpus: [], memoryBytes: 64 * 2 ** 30, freeMemoryBytes: 32 * 2 ** 30, notes: [] },
    choices: [{ build: whisperCpu, recommended: true, why: "any x64 processor" }],
    engines: [
      { kind: "whisper", path: WHISPER, origin: "store", id: "w1", version: "whisper.cpp b5907", backend: "cpu", runs: true },
      { kind: "audiocpp", path: STUDIO_AUDIO, origin: "unsloth", version: "audio.cpp v0.9.8-mr3-acemusic-unsloth.1", backend: "cuda", runs: true, espeak: true },
    ],
    installed: [{ id: "w1", build: whisperCpu, dir: `${directory}/w1`, server: `${directory}/w1/whisper-server.exe`, installedAt: "2026-12-20T00:00:00.000Z" }],
    inUse: { whisper: { kind: "store", id: "w1" } },
    catalog: [baseEn, kokoro],
    models: [
      { entry: baseEn, complete: true, bytes: 82_000_000, path: BASE_EN, revision: "w1" },
      { entry: kokoro, complete: true, bytes: 190_000_000, path: KOKORO, revision: "k1" },
    ],
    cacheDirs: [HUB],
    at: 1,
  });
  const looks: Array<Record<string, unknown>> = [];
  const routes: Array<{ path: string; task: string; name: string; port: number; voice?: string; directory: string }> = [];
  const installs: Array<Record<string, unknown>> = [];
  const downloads: Array<Record<string, unknown>> = [];
  const removals: string[] = [];
  const used: unknown[] = [];
  const removed: string[] = [];
  const stores: string[] = [];
  /** Set to hold an install or a download until the test lets it go, or have it fail. */
  const job = { hold: undefined as Promise<void> | undefined, fail: undefined as string | undefined };
  /** Each speech router made: the routes it was made over, what it was asked, and its close. */
  const routers: Array<{ config: Record<string, unknown>; transcribed: Array<{ audio: Uint8Array; options: unknown }>; spoken: Array<{ text: string; options: unknown }>; close: ReturnType<typeof vi.fn> }> = [];
  class SpeechEngineStore {
    constructor(options: { directory: string }) {
      stores.push(options.directory);
    }
    async use(kind: string, inUse: unknown): Promise<void> {
      used.push({ kind, inUse });
    }
    async remove(id: string): Promise<void> {
      removed.push(id);
    }
  }
  /** The engine package, as far as a route and a removal go. */
  const engines = {
    speechRouteFor: (engine: { kind: string; path: string }, model: { path: string; entry: { id: string } }, options: { port: number; task: string; name: string; voice?: string; directory: string }) => {
      routes.push({ path: model.path, task: options.task, name: options.name, port: options.port, directory: options.directory, ...(options.voice !== undefined ? { voice: options.voice } : {}) });
      const base = { model: model.path, entry: model.entry.id, baseURL: `http://127.0.0.1:${options.port}` };
      return engine.kind === "whisper"
        ? { kind: "whisper", ...base, serve: { command: engine.path, args: ["-m", model.path] } }
        : { kind: "audiocpp", ...base, modelId: "kokoro-1a2b", voice: options.voice ?? "af_heart", serve: { command: engine.path, args: ["--config", "server.json"], config: { models: [{ task: "tts" }] } } };
    },
    removeSpeechModel: async (model: { entry: { id: string } }) => {
      removals.push(model.entry.id);
      return 82_000_000;
    },
  };
  const createSpeechRouter = (config: { transcribe?: unknown; speak?: unknown }) => {
    const made = { config: config as Record<string, unknown>, transcribed: [] as Array<{ audio: Uint8Array; options: unknown }>, spoken: [] as Array<{ text: string; options: unknown }>, close: vi.fn(async () => undefined) };
    routers.push(made);
    return {
      tasks: (["transcribe", "speak"] as const).filter((task) => config[task] !== undefined),
      async transcribe(audio: Uint8Array, options: unknown) {
        made.transcribed.push({ audio, options });
        return { text: "hello from the microphone", language: "en", ms: 120 };
      },
      async speak(text: string, options: unknown) {
        made.spoken.push({ text, options });
        return new Uint8Array([82, 73, 70, 70, 1, 2, 3]);
      },
      close: made.close,
    };
  };
  return { HUB, BASE_EN, KOKORO, STUDIO_AUDIO, whisperCpu, baseEn, kokoro, found, looks, routes, installs, downloads, removals, used, removed, stores, job, routers, engines, ROOT, WHISPER, SpeechEngineStore, createSpeechRouter };
});

vi.mock("@declarative-ai/llm/engines", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  SpeechEngineStore: fake.SpeechEngineStore,
  createSpeechRouter: fake.createSpeechRouter,
  freePort: vi.fn(async () => 50200),
}));

vi.mock("@mist-weaver-framework/connections/engines", async (importOriginal) => {
  const real = await importOriginal<typeof import("@mist-weaver-framework/connections/engines")>();
  const engines = fake.engines as never;
  return {
  ...real,
  lookAtSpeech: vi.fn(async (options: Record<string, unknown>) => {
    fake.looks.push(options);
    return fake.found();
  }),
  installSpeechEngine: vi.fn(async (options: { build: string; directory: string; say: (text: string) => void; signal?: AbortSignal }) => {
    fake.installs.push(options);
    options.say("Downloading whisper-bin-x64.zip: 0 B of 9.4 MB\n");
    if (fake.job.hold !== undefined) await fake.job.hold;
    if (options.signal?.aborted === true) throw new Error("aborted");
    if (fake.job.fail !== undefined) throw new Error(fake.job.fail);
    options.say(`Installed at ${options.directory}/w1/whisper-server.exe\n`);
    return { id: "w1" };
  }),
  downloadSpeechModelJob: vi.fn(async (options: { entry: string; say: (text: string) => void; signal?: AbortSignal } & Record<string, unknown>) => {
    fake.downloads.push(options);
    options.say(`Downloading ggml-base.en-q8_0.bin: 0 B of 82 MB\n`);
    if (fake.job.hold !== undefined) await fake.job.hold;
    if (options.signal?.aborted === true) throw new Error("aborted");
    if (fake.job.fail !== undefined) throw new Error(fake.job.fail);
    options.say(`Whisper base.en (q8_0) is in ${fake.HUB}\n`);
    return { path: fake.BASE_EN };
  }),
  removeSpeechModelOf: (found: never, entry: string, options: object) => real.removeSpeechModelOf(found, entry, { ...options, engines }),
  speechSettingsFor: (found: never, ask: never, options: object) => real.speechSettingsFor(found, ask, { ...options, engines } as never),
  speechRoutesWith: (found: never, kind: never, options: object) => real.speechRoutesWith(found, kind, { ...options, engines } as never),
  };
});

beforeAll(() => {
  for (const file of [fake.BASE_EN, fake.KOKORO, fake.STUDIO_AUDIO, fake.WHISPER]) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "");
  }
});
afterAll(() => rmSync(fake.ROOT, { recursive: true, force: true }));

let dir: string;
let home: string;
let service: AppService;
let pushes: PushMessage[];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "jaira-speech-"));
  home = testHome();
  initProject(dir, home);
  pushes = [];
  for (const list of [fake.looks, fake.routes, fake.installs, fake.downloads, fake.removals, fake.used, fake.removed, fake.stores, fake.routers] as unknown[][]) list.length = 0;
  fake.job.hold = undefined;
  fake.job.fail = undefined;
  service = new AppService({ baseDir: home, watchWorkflows: false, publish: (message) => pushes.push(message) });
  await service.open(dir);
});

afterEach(async () => {
  await service.close();
  rmSync(dir, { recursive: true, force: true });
});

const SPEECH_DIR = (): string => join(home, "system", "engines", "speech");

/** What the open project's settings now say: the speech models by name, the aliases and the two families. */
const models = (layer: "effective" | "project" = "effective"): { speech?: Record<string, { baseURL: string; voice?: string }>; aliases?: Record<string, unknown>; families?: Record<string, { lines: unknown[] }> } =>
  ((service.readConfig()[layer] as { models?: object } | null)?.models ?? {}) as never;

/** What a speech job said, as the window would have drawn it. */
const said = (subject: string): string =>
  pushes
    .filter((message): message is Extract<PushMessage, { type: "install:output" }> => message.type === "install:output" && message.target.kind === "speech" && message.target.name === subject)
    .map((message) => message.text)
    .join("");

describe("looking at the speech engines", () => {
  it("asks the framework with JaiRA's own speech folder, this machine's home and environment, and draws its view", async () => {
    const view = await service.probeSpeech();
    expect(fake.looks[0]).toMatchObject({ directory: SPEECH_DIR(), env: process.env });
    expect(typeof fake.looks[0]!["home"]).toBe("string");
    expect(fake.looks[0]!["refreshBuilds"]).toBeUndefined();
    expect(view.tasks.map((task) => [task.task, task.serving])).toEqual([
      ["transcribe", undefined],
      ["speak", undefined],
    ]);
    expect(view.engines.map((engine) => [engine.kind, engine.using?.key, engine.using?.origin])).toEqual([
      ["whisper", "store:w1", "installed by JaiRA"],
      ["audiocpp", `path:${fake.STUDIO_AUDIO}`, "Unsloth Studio's"],
    ]);
    expect(view.models.map((group) => group.models.map((model) => [model.entry, model.state, model.use]))).toEqual([[["whisper:base.en-q8_0", "here", ["transcribe"]]], [["audiocpp:Kokoro-82M-GGUF:q8_0", "here", ["speak"]]]]);
    await service.probeSpeech({ refresh: true });
    expect(fake.looks[1]!["refreshBuilds"]).toBe(true);
  });
});

describe("installing a speech engine and downloading a speech model", () => {
  it("installs as an install job under the kind's subject, into JaiRA's speech folder, and looks again", async () => {
    await expect(service.installSpeech(fake.whisperCpu.id)).rejects.toThrow(/have not been looked at yet/);
    await service.probeSpeech();
    const outcome = await service.installSpeech(fake.whisperCpu.id);
    expect(outcome.ok).toBe(true);
    expect(outcome.view?.engines[0]?.kind).toBe("whisper");
    expect(fake.installs[0]).toMatchObject({ build: fake.whisperCpu.id, directory: SPEECH_DIR() });
    expect(said("speech-engine:whisper").trim().split("\n")).toEqual(["Downloading whisper-bin-x64.zip: 0 B of 9.4 MB", `Installed at ${SPEECH_DIR()}/w1/whisper-server.exe`]);
    expect(fake.looks).toHaveLength(2);
    await expect(service.installSpeech("whisper:ggml-org:b1:linux-x64-cpu")).rejects.toThrow(/is not among the speech builds that run here/);
  });

  it("is cancelled with Cancel, one at a time per kind, and says why one failed", async () => {
    await service.probeSpeech();
    let release!: () => void;
    fake.job.hold = new Promise((resolve) => (release = resolve));
    const running = service.installSpeech(fake.whisperCpu.id);
    await vi.waitFor(() => expect(fake.installs).toHaveLength(1));
    await expect(service.installSpeech(fake.whisperCpu.id)).resolves.toMatchObject({ ok: false, reason: "whisper.cpp is already being installed" });
    service.cancelSpeechInstall("whisper");
    release();
    await expect(running).resolves.toMatchObject({ ok: false, reason: "the install was cancelled" });
    fake.job.hold = undefined;
    fake.job.fail = "sha256 of whisper-bin-x64.zip does not match";
    await expect(service.installSpeech(fake.whisperCpu.id)).resolves.toMatchObject({ ok: false, reason: fake.job.fail });
  });

  it("downloads a catalog model as an install job under its subject, cancellable, and refuses one not offered", async () => {
    await service.probeSpeech();
    const outcome = await service.downloadSpeech({ entry: "whisper:base.en-q8_0" });
    expect(outcome).toMatchObject({ ok: true });
    expect(fake.downloads[0]).toMatchObject({ entry: "whisper:base.en-q8_0", env: process.env });
    expect(said("speech-model:whisper:base.en-q8_0")).toContain(`Whisper base.en (q8_0) is in ${fake.HUB}`);
    await expect(service.downloadSpeech({ entry: "whisper:huge" })).rejects.toThrow(/is not a speech model JaiRA offers/);

    let release!: () => void;
    fake.job.hold = new Promise((resolve) => (release = resolve));
    const running = service.downloadSpeech({ entry: fake.kokoro.id });
    await vi.waitFor(() => expect(fake.downloads).toHaveLength(2));
    await expect(service.downloadSpeech({ entry: fake.kokoro.id })).resolves.toMatchObject({ ok: false, reason: "Kokoro 82M is already being downloaded" });
    service.cancelSpeechDownload(fake.kokoro.id);
    release();
    await expect(running).resolves.toMatchObject({ ok: false, reason: "the download was cancelled" });
  });
});

describe("serving dictation and reading aloud", () => {
  it("writes the model by name, an alias and the family into the layer named; null takes only that family out", async () => {
    await expect(service.useSpeech({ task: "transcribe", model: fake.BASE_EN, layer: "project" })).rejects.toThrow(/have not been looked at yet/);
    await service.probeSpeech();
    const view = await service.useSpeech({ task: "transcribe", model: fake.BASE_EN, layer: "project" });
    expect(fake.routes).toEqual([{ path: fake.BASE_EN, task: "transcribe", name: "whisper-base.en", port: 50200, directory: SPEECH_DIR() }]);
    expect(models("project")).toMatchObject({
      speech: { "whisper-base.en": { kind: "whisper", model: fake.BASE_EN } },
      aliases: { dictation: { from: "speech/whisper-base.en" } },
      families: { transcribe: { type: "transcribe", lines: [{ then: "dictation" }] } },
    });
    expect(view.tasks[0]?.serving).toMatchObject({ model: fake.BASE_EN, label: "Whisper base.en (q8_0)" });

    await service.useSpeech({ task: "speak", model: fake.KOKORO, voice: "am_adam", layer: "project" });
    expect(models("project").aliases).toMatchObject({ narrator: { from: "speech/kokoro-82m", set: { voice: "am_adam" } } });
    // Its port kept on another use; the voice is the alias's.
    service.writeConfig({ layer: "project", config: withModelEntries(service.readConfig().project, { speech: { "kokoro-82m": { ...models().speech!["kokoro-82m"], baseURL: "http://127.0.0.1:51000" } } }) });
    await service.useSpeech({ task: "speak", model: fake.KOKORO, voice: "af_heart", layer: "project" });
    expect(fake.routes.at(-1)).toMatchObject({ port: 51000 });
    expect(models("project").aliases).toMatchObject({ narrator: { set: { voice: "af_heart" } } });

    await service.useSpeech({ task: "transcribe", model: null, layer: "project" });
    expect(Object.keys(models("project").families!)).toEqual(["speak"]);
    expect(Object.keys(models("project").speech!)).toEqual(["whisper-base.en", "kokoro-82m"]);
    await expect(service.useSpeech({ task: "speak", model: null, layer: "you" })).rejects.toThrow("reading aloud is not set in the settings being edited");
  });

  it("makes an alias of a model and nothing else", async () => {
    await service.probeSpeech();
    await service.useSpeech({ task: "speak", model: fake.KOKORO, voice: "am_adam", alias: "adam", layer: "project" });
    expect(models("project").aliases).toEqual({ adam: { from: "speech/kokoro-82m", set: { voice: "am_adam" } } });
    expect(models("project").families).toBeUndefined();
    await expect(service.useSpeech({ task: "speak", model: fake.KOKORO, alias: "adam", layer: "project" })).rejects.toThrow("'adam' is a name already");
  });

  it("refuses, in the framework's words, a model it was not shown, a voice the model lacks, and a task that is neither", async () => {
    await service.probeSpeech();
    await expect(service.useSpeech({ task: "transcribe", model: "C:/elsewhere/x.bin", layer: "project" })).rejects.toThrow(/is not among the speech/);
    await expect(service.useSpeech({ task: "speak", model: fake.KOKORO, voice: "nobody", layer: "project" })).rejects.toThrow("Kokoro 82M has no voice nobody.");
    await expect(service.useSpeech({ task: "sing" as never, model: fake.KOKORO, layer: "project" })).rejects.toThrow(/transcribe or speak/);
    expect(models().speech).toBeUndefined();
  });

  it("uses a speech engine, saying again the models of its kind where they are said; removes only JaiRA's own, and not while it serves", async () => {
    await service.probeSpeech();
    await service.useSpeech({ task: "transcribe", model: fake.BASE_EN, layer: "project" });
    await service.useSpeech({ task: "speak", model: fake.KOKORO, voice: "am_adam", layer: "you" });
    const before = fake.routes.length;
    await service.useSpeechEngine({ engine: `path:${fake.STUDIO_AUDIO}`, layer: "project" });
    expect(fake.used).toEqual([{ kind: "audiocpp", inUse: { kind: "external", path: fake.STUDIO_AUDIO } }]);
    // Only reading aloud is audio.cpp's.
    expect(fake.routes.slice(before)).toEqual([{ path: fake.KOKORO, task: "speak", name: "kokoro-82m", port: 50200, voice: "af_heart", directory: SPEECH_DIR() }]);
    expect(Object.keys(models("project").speech!)).toEqual(["whisper-base.en"]);
    await expect(service.useSpeechEngine({ engine: "path:C:/nowhere/audiocpp_server.exe", layer: "project" })).rejects.toThrow("C:/nowhere/audiocpp_server.exe cannot be used: it is not there any more.");

    await expect(service.removeSpeechEngine({ engine: `path:${fake.STUDIO_AUDIO}` })).rejects.toThrow(/was not installed by JaiRA/);
    // What dictation is served with is not under the store's folder here (the fake's engine path), so it goes.
    await service.removeSpeechEngine({ engine: "store:w1" });
    expect(fake.removed).toEqual(["w1"]);
    expect(fake.stores.every((directory) => directory === SPEECH_DIR())).toBe(true);
  });

  it("refuses to remove the speech engine dictation is served with, and not once it is stopped", async () => {
    await service.probeSpeech();
    await service.useSpeech({ task: "transcribe", model: fake.BASE_EN, layer: "project" });
    service.writeConfig({
      layer: "project",
      config: withModelEntries(service.readConfig().project, { speech: { "whisper-base.en": { kind: "whisper", model: fake.BASE_EN, baseURL: "http://127.0.0.1:50200/s", serve: { command: join(SPEECH_DIR(), "w1", "whisper-server.exe"), args: [] } } } }),
    });
    await expect(service.removeSpeechEngine({ engine: "store:w1" })).rejects.toThrow("it serves dictation: stop that first");
    expect(fake.removed).toEqual([]);
    await service.useSpeech({ task: "transcribe", model: null, layer: "project" });
    await service.removeSpeechEngine({ engine: "store:w1" });
    expect(fake.removed).toEqual(["w1"]);
  });

  it("removes a speech model, refusing in the framework's words the one a task comes to, and serves it no more", async () => {
    await expect(service.removeSpeechModel({ model: fake.baseEn.id })).rejects.toThrow(/have not been looked at yet/);
    await service.probeSpeech();
    await service.useSpeech({ task: "transcribe", model: fake.BASE_EN, layer: "project" });
    await service.useSpeech({ task: "speak", model: fake.KOKORO, alias: "adam", layer: "project" });
    await expect(service.removeSpeechModel({ model: fake.baseEn.id })).rejects.toThrow("is used for dictation: stop that first.");
    const looks = fake.looks.length;
    await service.removeSpeechModel({ model: fake.kokoro.id });
    expect(fake.removals).toEqual([fake.kokoro.id]);
    expect(fake.looks).toHaveLength(looks + 1);
    expect(Object.keys(models("project").speech!)).toEqual(["whisper-base.en"]);
  });
});

describe("dictation and reading aloud through the kept speech router", () => {
  const WAV = Buffer.from([82, 73, 70, 70, 9, 9, 9, 9]).toString("base64");

  it("refuses with nothing set, and says where to set one", async () => {
    await expect(service.transcribe({ wav: WAV })).rejects.toThrow("no dictation model is set: choose one in Settings → Models → Library");
    await expect(service.speak({ text: "hello" })).rejects.toThrow("no reading-aloud voice is set: choose one in Settings → Models → Library");
    await expect(service.speak({ text: " " })).rejects.toThrow(/the text to read/);
    await expect(service.transcribe({ wav: "" })).rejects.toThrow(/a WAV, as base64/);
    expect(service.speechOffer({})).toEqual({ transcribe: false, speak: false });
    expect(fake.routers).toHaveLength(0);
  });

  it("offers dictation and reading aloud once each has a family, from the settings alone", async () => {
    await service.probeSpeech();
    await service.useSpeech({ task: "transcribe", model: fake.BASE_EN, layer: "project" });
    expect(service.speechOffer({})).toEqual({ transcribe: true, speak: false });
    await service.useSpeech({ task: "speak", model: fake.KOKORO, voice: "am_adam", layer: "project" });
    expect(service.speechOffer({})).toEqual({ transcribe: true, speak: true });
    await service.useSpeech({ task: "transcribe", model: null, layer: "project" });
    expect(service.speechOffer({})).toEqual({ transcribe: false, speak: true });
    expect(fake.routers).toHaveLength(0);
  });

  it("transcribes the WAV's bytes and reads aloud as a WAV, with one router kept across calls", async () => {
    await service.probeSpeech();
    await service.useSpeech({ task: "transcribe", model: fake.BASE_EN, layer: "project" });
    await service.useSpeech({ task: "speak", model: fake.KOKORO, voice: "am_adam", layer: "project" });
    await expect(service.transcribe({ wav: WAV, language: "en" })).resolves.toEqual({ text: "hello from the microphone", language: "en" });
    const spoken = await service.speak({ text: "Hello, this is JaiRA.", voice: "af_heart" });
    expect([...Buffer.from(spoken.wav, "base64")]).toEqual([82, 73, 70, 70, 1, 2, 3]);
    expect(fake.routers).toHaveLength(1);
    const [router] = fake.routers;
    expect([...router!.transcribed[0]!.audio]).toEqual([82, 73, 70, 70, 9, 9, 9, 9]);
    expect(router!.transcribed[0]!.options).toEqual({ language: "en", route: "whisper-base.en" });
    expect(router!.spoken[0]).toEqual({ text: "Hello, this is JaiRA.", options: { voice: "af_heart", route: "kokoro-82m" } });
    expect(Object.keys(router!.config)).toEqual(["whisper-base.en", "kokoro-82m"]);
  });

  it("asks the line that holds: one family, two voices of one server", async () => {
    await service.probeSpeech();
    await service.useSpeech({ task: "speak", model: fake.KOKORO, voice: "am_adam", layer: "project" });
    const lines = [{ when: { tokens: { over: 20 } }, then: "brisk" }, { then: "narrator" }];
    service.writeConfig({ layer: "project", config: withModelEntries(service.readConfig().project, { aliases: { brisk: { from: "narrator", set: { voice: "af_heart", speed: 1.3 } } }, families: { speak: { type: "speak", lines } } }) });
    await service.speak({ text: "Short." });
    await service.speak({ text: "A much longer page. ".repeat(10) });
    await service.speak({ text: "Short.", model: "brisk" });
    await service.speak({ text: "Short.", model: "speech/kokoro-82m" });
    expect(fake.routers).toHaveLength(1);
    expect(fake.routers[0]!.spoken.map((one) => one.options)).toEqual([
      { voice: "am_adam", route: "kokoro-82m" },
      { voice: "af_heart", speed: 1.3, route: "kokoro-82m" },
      { voice: "af_heart", speed: 1.3, route: "kokoro-82m" },
      { route: "kokoro-82m" },
    ]);
    // Another model on it is the last line's; the others stay.
    await service.useSpeech({ task: "speak", model: fake.KOKORO, voice: "af_heart", layer: "project" });
    expect(models("project").families!["speak"]!.lines).toEqual(lines);
    await expect(service.speak({ text: "x", model: "claude-opus-5-6" })).rejects.toThrow(/this asks for text in, sound out/);
    rmSync(fake.KOKORO);
    await expect(service.speak({ text: "x" })).rejects.toThrow(/its file is gone from this machine/);
    writeFileSync(fake.KOKORO, "");
  });

  it("is closed when the speech models change or a task is stopped, kept through a write that leaves them, and closed with the engine", async () => {
    await service.probeSpeech();
    await service.useSpeech({ task: "speak", model: fake.KOKORO, voice: "am_adam", layer: "project" });
    await service.speak({ text: "one" });
    const first = fake.routers[0]!;
    // A write that leaves the speech models as they are keeps the server it started.
    service.writeConfig({ layer: "project", config: { ...(service.readConfig().project as object), files: { hidden: ["*.log"] } } });
    // So does another voice, which is the alias's.
    await service.useSpeech({ task: "speak", model: fake.KOKORO, voice: "af_heart", layer: "project" });
    await service.speak({ text: "two" });
    expect(first.spoken.map((one) => (one.options as { voice: string }).voice)).toEqual(["am_adam", "af_heart"]);
    expect(first.close).not.toHaveBeenCalled();
    expect(fake.routers).toHaveLength(1);

    // Another model served: the router is made again, over both.
    await service.useSpeech({ task: "transcribe", model: fake.BASE_EN, layer: "project" });
    await vi.waitFor(() => expect(first.close).toHaveBeenCalledTimes(1));
    await service.speak({ text: "three" });
    const second = fake.routers[1]!;

    // Unset: its server stops, and reading aloud is refused.
    await service.useSpeech({ task: "speak", model: null, layer: "project" });
    await vi.waitFor(() => expect(second.close).toHaveBeenCalledTimes(1));
    await expect(service.speak({ text: "four" })).rejects.toThrow(/no reading-aloud voice is set/);

    await service.useSpeech({ task: "speak", model: fake.KOKORO, layer: "project" });
    await service.speak({ text: "five" });
    const third = fake.routers[2]!;
    await service.close();
    expect(third.close).toHaveBeenCalledTimes(1);
    // `afterEach` closes it again: a closed service closes nothing twice.
    service = new AppService({ baseDir: home, watchWorkflows: false });
  });
});

describe("a dictation's WAV sent to the engine", () => {
  it("goes as base64, in pieces, whatever its size", () => {
    const small = new Uint8Array([82, 73, 70, 70, 0, 255]);
    expect(base64Of(small)).toBe(Buffer.from(small).toString("base64"));
    const large = new Uint8Array(100_000).map((_, i) => (i * 7) % 256);
    expect(base64Of(large)).toBe(Buffer.from(large).toString("base64"));
  });
});

describe("withModelEntries", () => {
  it("sets and takes out entries, leaving the rest of the layer, and drops what is left empty", () => {
    const route = { kind: "whisper" as const, model: "m", baseURL: "http://127.0.0.1:1", serve: { command: "w", args: [] } };
    const doc = { models: { routes: { local: { baseURL: "http://127.0.0.1:2/v1" } } }, files: { hidden: ["x"] } };
    const set = withModelEntries(doc, { speech: { small: route } });
    expect(set).toEqual({ models: { routes: { local: { baseURL: "http://127.0.0.1:2/v1" } }, speech: { small: route } }, files: { hidden: ["x"] } });
    expect(doc.models).not.toHaveProperty("speech");
    expect(withModelEntries(set, { speech: { small: undefined } })).toEqual(doc);
    expect(withModelEntries({ models: { speech: { small: route } } }, { speech: { small: undefined } })).toEqual({});
    expect(withModelEntries(null, { families: { speak: undefined } })).toEqual({});
  });
});
