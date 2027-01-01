/**
 * Settings → Connections → Local engines, below the pixels: what the engine asks the framework's engines
 * module, where JaiRA's own builds go, an install as one of JaiRA's install jobs, and the `local` route a
 * Serve writes, a model's launch options remembered and the route serving it written again with them —
 * and that a `llama-server` a run's router started stops when what it served is no longer
 * served, and when the engine closes (the shared `ServedRouters`).
 *
 * The shared modules are stood in for: `lookAtEngines` answers a machine with one engine of JaiRA's, one
 * build to install and two models; `localRouteForModel` makes the route the framework would; the store
 * records what it is asked. The view itself is the framework's own `enginesViewOf`, unmocked.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelRouter } from "@declarative-ai/llm";
import { initProject } from "@jaira/persistence";
import { testHome } from "@jaira/testing";
import { buildPromptExecutor, type PromptExecutorOptions } from "@jaira/runtime";
import type { PushMessage } from "@jaira/shared";
import { AppService, withLocalServe } from "@jaira/service";

const fake = vi.hoisted(() => {
  const BIG = "C:/hf/hub/models--unsloth--Big-GGUF/snapshots/abc/Big-Q4_K_M.gguf";
  const SMALL = "C:/hf/hub/models--unsloth--Small-GGUF/snapshots/def/Small-Q8_0.gguf";
  const build = {
    id: "ggml-org:b13526:windows-x64-cuda-13.5",
    source: "ggml-org",
    tag: "b13526",
    os: "windows",
    arch: "x64",
    backend: "cuda",
    flavor: "cuda-13.5",
    assets: [{ name: "llama-b13526-bin-win-cuda-13.5-x64.zip", url: "https://example.invalid/a.zip", size: 240_000_000 }],
    sizeBytes: 240_000_000,
    cuda: { version: "13.5" },
  };
  /** The launch profile the store remembers for each model, by its path (`rememberProfile`; `{}` forgets it). */
  const profiles: Record<string, Record<string, unknown>> = {};
  const remembered: Array<{ directory: string; path: string; profile: Record<string, unknown> }> = [];
  const found = () => ({
    machine: { os: "windows", arch: "x64", gpus: [{ vendor: "nvidia", name: "NVIDIA GeForce RTX 4090", memoryBytes: 24 * 2 ** 30, cudaVersion: "13.0" }], memoryBytes: 128 * 2 ** 30, freeMemoryBytes: 100 * 2 ** 30, notes: [] },
    choices: [{ build, recommended: true, why: "your RTX 4090 and its driver's CUDA 13.0" }],
    engines: [{ path: "C:/jaira/system/engines/b13526/llama-server.exe", origin: "store", id: "b13526", runs: true, devices: ["CUDA0: NVIDIA GeForce RTX 4090 (24563 MiB, 23036 MiB free)"] }, { path: "C:/unsloth/llama-server.exe", origin: "unsloth", runs: true }],
    inUse: { kind: "store", id: "b13526" },
    installed: [{ id: "b13526", build, dir: "C:/jaira/system/engines/b13526", server: "C:/jaira/system/engines/b13526/llama-server.exe", installedAt: "2026-12-19T00:00:00.000Z" }],
    models: [
      { repo: "unsloth/Big-GGUF", revision: "abc", quant: "Q4_K_M", files: [BIG], path: BIG, parts: 1, complete: true, sizeBytes: 20_000_000_000, label: "Big · Q4_K_M", alias: "Big-Q4_K_M" },
      { repo: "unsloth/Small-GGUF", revision: "def", quant: "Q8_0", files: [SMALL], path: SMALL, parts: 1, complete: true, sizeBytes: 8_000_000_000, label: "Small · Q8_0", alias: "Small-Q8_0" },
    ],
    fits: { [BIG]: { where: "gpu", says: "fits in the GPU" }, [SMALL]: { where: "gpu", says: "fits in the GPU" } },
    modelsFrom: ["C:/hf/hub"],
    profiles: { ...profiles },
    at: 1,
  });
  const looks: Array<Record<string, unknown>> = [];
  const routes: Array<{ path: string; port: number; profile?: Record<string, unknown> }> = [];
  const stores: Array<{ directory: string }> = [];
  const used: unknown[] = [];
  const removed: string[] = [];
  /** Set to hold an install until the test lets it go, or have it fail. */
  const install = { hold: undefined as Promise<void> | undefined, fail: undefined as string | undefined };
  const hubAsked: Array<{ request: unknown; context: Record<string, unknown> }> = [];
  const downloads: Array<Record<string, unknown>> = [];
  const removals: Array<{ path: string; options: unknown }> = [];
  /** Set to hold a download until the test lets it go, or have it fail. */
  const download = { hold: undefined as Promise<void> | undefined, fail: undefined as string | undefined };
  class EngineStore {
    constructor(private readonly options: { directory: string; onProgress?: (progress: unknown) => void }) {
      stores.push({ directory: options.directory });
    }
    async install(chosen: { id: string }, signal?: AbortSignal): Promise<{ server: string }> {
      const asset = "llama-b13526-bin-win-cuda-13.5-x64.zip";
      for (let received = 0; received <= 240_000_000; received += 12_000_000) this.options.onProgress?.({ buildId: chosen.id, asset, phase: "download", receivedBytes: received, totalBytes: 240_000_000 });
      if (install.hold !== undefined) await install.hold;
      if (signal?.aborted === true) throw new Error("aborted");
      if (install.fail !== undefined) throw new Error(install.fail);
      this.options.onProgress?.({ buildId: chosen.id, asset, phase: "verify", receivedBytes: 240_000_000, totalBytes: 240_000_000 });
      this.options.onProgress?.({ buildId: chosen.id, asset, phase: "extract", receivedBytes: 0 });
      return { server: `${this.options.directory}/b13526/llama-server.exe` };
    }
    use(choice: unknown): void {
      used.push(choice);
    }
    remove(id: string): void {
      removed.push(id);
    }
  }
  return { BIG, SMALL, build, found, profiles, remembered, looks, routes, stores, used, removed, install, hubAsked, downloads, removals, download, EngineStore };
});

vi.mock("@declarative-ai/llm/engines", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  EngineStore: fake.EngineStore,
  freePort: vi.fn(async () => 50123),
}));

vi.mock("@mist-weaver-framework/connections/engines", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  lookAtEngines: vi.fn(async (options: Record<string, unknown>) => {
    fake.looks.push(options);
    return fake.found();
  }),
  // As the framework's: the profile given, else the one the store remembers (`found.profiles`), its
  // flags after the rest and the profile itself in `serve.profile`; none for the defaults.
  localRouteForModel: vi.fn(async (found: { profiles?: Record<string, Record<string, unknown>> }, path: string, options: { port: number; profile?: Record<string, unknown> }) => {
    if (!path.endsWith(".gguf")) throw new Error(`${path} is not among the models found here`);
    fake.routes.push({ path, port: options.port, ...(options.profile !== undefined ? { profile: options.profile } : {}) });
    const profile = options.profile ?? found.profiles?.[path];
    const set = profile !== undefined && Object.keys(profile).length > 0 ? profile : undefined;
    const args = ["-m", path, "--port", String(options.port), "--fit", "on"];
    if (typeof set?.["contextSize"] === "number") args.push("-c", String(set["contextSize"]));
    if (typeof set?.["kvCacheType"] === "string") args.push("-ctk", set["kvCacheType"], "-ctv", set["kvCacheType"]);
    return { baseURL: `http://127.0.0.1:${options.port}/v1`, serve: { command: "C:/jaira/system/engines/b13526/llama-server.exe", args, readyTimeoutMs: 600_000, ...(set !== undefined ? { profile: set } : {}) } };
  }),
  rememberProfile: vi.fn(async (directory: string, path: string, profile: Record<string, unknown>) => {
    fake.remembered.push({ directory, path, profile });
    if (Object.keys(profile).length === 0) delete fake.profiles[path];
    else fake.profiles[path] = profile;
  }),
  answerHub: vi.fn(async (request: { type: string; query?: string; repo?: string }, context: Record<string, unknown>) => {
    fake.hubAsked.push({ request, context });
    return request.type === "hub-search" ? { type: "hub-search", query: request.query, models: [{ repo: "unsloth/Qwen3-0.6B-GGUF", line: "1.2M downloads" }] } : { type: "hub-error", error: `${request.repo} is not on Hugging Face` };
  }),
  downloadModel: vi.fn(async (options: { repo: string; quant: string; say: (text: string) => void; signal?: AbortSignal } & Record<string, unknown>) => {
    fake.downloads.push(options);
    options.say(`Getting ${options.quant} of ${options.repo}, into C:/hf/hub\n`);
    options.say("Downloading Qwen3-0.6B-UD-IQ1_S.gguf: 0 B of 215 MB\n");
    if (fake.download.hold !== undefined) await fake.download.hold;
    if (options.signal?.aborted === true) throw new Error("aborted");
    if (fake.download.fail !== undefined) throw new Error(fake.download.fail);
    const path = "C:/hf/hub/models--unsloth--Qwen3-0.6B-GGUF/snapshots/ghi/Qwen3-0.6B-UD-IQ1_S.gguf";
    options.say("Qwen3-0.6B · UD-IQ1_S is in C:/hf/hub/models--unsloth--Qwen3-0.6B-GGUF/snapshots/ghi\n");
    return { path };
  }),
  removeModel: vi.fn(async (found: { models: Array<{ path: string; label: string }> }, path: string, options: { serving?: string }) => {
    fake.removals.push({ path, options });
    const model = found.models.find((one) => one.path === path);
    if (model === undefined) throw new Error(`${path} is not among the models found on this machine.`);
    if (options.serving === path) throw new Error(`${model.label} is what the local route serves: stop serving it first.`);
    return 20_000_000_000;
  }),
}));

let dir: string;
let home: string;
let service: AppService;
let pushes: PushMessage[];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "jaira-engines-"));
  home = testHome();
  initProject(dir, home);
  pushes = [];
  fake.looks.length = 0;
  fake.routes.length = 0;
  for (const path of Object.keys(fake.profiles)) delete fake.profiles[path];
  fake.remembered.length = 0;
  fake.stores.length = 0;
  fake.used.length = 0;
  fake.removed.length = 0;
  fake.install.hold = undefined;
  fake.install.fail = undefined;
  fake.hubAsked.length = 0;
  fake.downloads.length = 0;
  fake.removals.length = 0;
  fake.download.hold = undefined;
  fake.download.fail = undefined;
  service = new AppService({ baseDir: home, watchWorkflows: false, publish: (message) => pushes.push(message) });
  await service.open(dir);
});

afterEach(async () => {
  await service.close();
  rmSync(dir, { recursive: true, force: true });
});

/** The `local` route the open project's settings now say. */
const localRoute = (): { baseURL?: string; serve?: { args?: string[]; profile?: Record<string, unknown> } } | undefined =>
  (service.readConfig().effective as { models: { routes?: Record<string, { baseURL?: string; serve?: { args?: string[]; profile?: Record<string, unknown> } }> } }).models.routes?.["local"];

/** What an install (or, of kind `model`, a download) said, as the window would have drawn it. */
const said = (name: string, kind: "engine" | "model" = "engine"): string =>
  pushes
    .filter((message): message is Extract<PushMessage, { type: "install:output" }> => message.type === "install:output" && message.target.kind === kind && message.target.name === name)
    .map((message) => message.text)
    .join("");

describe("looking at the engines", () => {
  it("asks the framework with JaiRA's own engines folder, this machine's home and environment, and draws its view", async () => {
    const view = await service.probeEngines();
    expect(fake.looks).toHaveLength(1);
    expect(fake.looks[0]).toMatchObject({ directory: join(home, "system", "engines"), env: process.env });
    expect(typeof fake.looks[0]!["home"]).toBe("string");
    expect(fake.looks[0]!["refreshBuilds"]).toBeUndefined();
    expect(view.machine).toBe("NVIDIA GeForce RTX 4090 · 24 GB · CUDA 13.0 · 128 GB memory");
    expect(view.engines.map((engine) => [engine.key, engine.origin, engine.inUse, engine.canRemove])).toEqual([
      ["store:b13526", "installed by JaiRA", true, true],
      ["path:C:/unsloth/llama-server.exe", "Unsloth Studio's", false, false],
    ]);
    expect(view.install).toMatchObject([{ build: fake.build.id, recommended: true, installed: true, size: "240 MB" }]);
    expect(view.serving).toBeUndefined();
    // Re-check reads the releases again.
    await service.probeEngines({ refresh: true });
    expect(fake.looks[1]!["refreshBuilds"]).toBe(true);
  });
});

describe("installing a build", () => {
  it("runs as an install job: sparse progress, the check and the unpacking, where it went, and the machine looked at again", async () => {
    await service.probeEngines();
    const outcome = await service.installEngine(fake.build.id);
    expect(outcome).toMatchObject({ ok: true, server: `${join(home, "system", "engines")}/b13526/llama-server.exe` });
    expect(outcome.view?.engines[0]?.key).toBe("store:b13526");
    expect(fake.stores[0]?.directory).toBe(join(home, "system", "engines"));
    const lines = said(fake.build.id).trim().split("\n");
    // Twenty-one chunks, said as a line at each tenth: 0 B, 24 MB … 240 MB.
    expect(lines.filter((line) => line.startsWith("Downloading "))).toHaveLength(11);
    expect(lines[0]).toBe("Downloading llama-b13526-bin-win-cuda-13.5-x64.zip: 0 B of 240 MB");
    expect(lines).toContain("Downloading llama-b13526-bin-win-cuda-13.5-x64.zip: 120 MB of 240 MB");
    expect(lines.slice(-3)).toEqual(["Checking llama-b13526-bin-win-cuda-13.5-x64.zip", "Unpacking llama-b13526-bin-win-cuda-13.5-x64.zip", `Installed at ${join(home, "system", "engines")}/b13526/llama-server.exe.`]);
    expect(fake.looks).toHaveLength(2);
  });

  it("is cancelled with Cancel, and says so as an install's log does", async () => {
    await service.probeEngines();
    let release!: () => void;
    fake.install.hold = new Promise((resolve) => (release = resolve));
    const running = service.installEngine(fake.build.id);
    await vi.waitFor(() => expect(fake.stores).toHaveLength(1));
    // One at a time per build.
    await expect(service.installEngine(fake.build.id)).resolves.toMatchObject({ ok: false, reason: `${fake.build.id} is already being installed` });
    service.cancelEngineInstall(fake.build.id);
    release();
    await expect(running).resolves.toMatchObject({ ok: false, reason: "the install was cancelled" });
  });

  it("says why it failed, and refuses a build the last look did not offer", async () => {
    await service.probeEngines();
    fake.install.fail = "sha256 of llama-b13526-bin-win-cuda-13.5-x64.zip does not match its release";
    await expect(service.installEngine(fake.build.id)).resolves.toMatchObject({ ok: false, reason: fake.install.fail });
    await expect(service.installEngine("ggml-org:b1:linux-x64-cpu")).rejects.toThrow(/is not among the builds that run here/);
  });
});

describe("serving a model", () => {
  it("writes the local route into the layer named, keeps its port on a switch, and Stop unsets only what it set", async () => {
    await service.probeEngines();
    const served = await service.serveEngine({ model: fake.BIG, layer: "project" });
    expect(localRoute()).toEqual({ baseURL: "http://127.0.0.1:50123/v1", serve: { command: "C:/jaira/system/engines/b13526/llama-server.exe", args: ["-m", fake.BIG, "--port", "50123", "--fit", "on"], readyTimeoutMs: 600_000 } });
    expect((service.readConfig().project as { models?: unknown }).models).toBeDefined();
    expect(served.serving).toMatchObject({ model: fake.BIG, alias: "Big-Q4_K_M", url: "http://127.0.0.1:50123/v1" });
    expect(served.models.filter((model) => model.serving).map((model) => model.alias)).toEqual(["Big-Q4_K_M"]);

    // Another model on the same URL: the port the route already serves on.
    service.writeConfig({ layer: "project", config: withLocalServe(service.readConfig().project, { baseURL: "http://127.0.0.1:51000/v1", serve: { command: "x", args: ["-m", fake.BIG] } }) });
    await service.serveEngine({ model: fake.SMALL, layer: "project" });
    expect(fake.routes.at(-1)).toEqual({ path: fake.SMALL, port: 51000 });
    expect(localRoute()?.serve?.args).toContain(fake.SMALL);

    // Stop: the route goes, and the project's layer says nothing of models any more.
    const stopped = await service.serveEngine({ model: null, layer: "project" });
    expect(localRoute()).toBeUndefined();
    expect((service.readConfig().project as { models?: unknown }).models).toBeUndefined();
    expect(stopped.serving).toBeUndefined();
  });

  it("leaves a local server set by its URL alone on Stop, and refuses a model it was not shown", async () => {
    await service.probeEngines();
    service.writeConfig({ layer: "project", config: { ...(service.readConfig().project as object), models: { routes: { local: { baseURL: "http://localhost:11434/v1" } } } } });
    await service.serveEngine({ model: null, layer: "project" });
    expect(localRoute()).toEqual({ baseURL: "http://localhost:11434/v1" });
    await expect(service.serveEngine({ model: "C:/elsewhere/model.bin", layer: "project" })).rejects.toThrow(/is not among the models found here/);
  });

  it("uses an engine, serving again with it what is served from here; removes only JaiRA's own", async () => {
    await service.probeEngines();
    await service.serveEngine({ model: fake.BIG, layer: "project" });
    await service.useEngine({ engine: "path:C:/unsloth/llama-server.exe", layer: "project" });
    expect(fake.used).toEqual([{ kind: "external", path: "C:/unsloth/llama-server.exe" }]);
    // Served again on its own port, with the engine now in use.
    expect(fake.routes.at(-1)).toEqual({ path: fake.BIG, port: 50123 });
    await expect(service.useEngine({ engine: "path:C:/nowhere/llama-server.exe", layer: "project" })).rejects.toThrow("C:/nowhere/llama-server.exe cannot be used: it is not there any more.");
    await expect(service.useEngine({ engine: "path:C:/nowhere/ollama.exe", layer: "project" })).rejects.toThrow("is not a llama-server");

    await service.removeEngine("store:b13526");
    expect(fake.removed).toEqual(["b13526"]);
    await expect(service.removeEngine("path:C:/unsloth/llama-server.exe")).rejects.toThrow(/was not installed by JaiRA/);
  });
});

describe("a model's launch options", () => {
  const OPTIONS = { contextSize: 8192, kvCacheType: "q8_0" };

  it("refuses before a look, for a model it was not shown, and for options that are not an object", async () => {
    await expect(service.setEngineOptions({ model: fake.BIG, profile: OPTIONS, layer: "project" })).rejects.toThrow(/have not been looked at yet/);
    await service.probeEngines();
    await expect(service.setEngineOptions({ model: "C:/elsewhere/x.gguf", profile: OPTIONS, layer: "project" })).rejects.toThrow(/is not among the models found here/);
    for (const profile of [null, [], "8192"]) {
      await expect(service.setEngineOptions({ model: fake.BIG, profile: profile as never, layer: "project" })).rejects.toThrow(/given as an object/);
    }
    expect(fake.remembered).toEqual([]);
  });

  it("remembers them in JaiRA's engines store and looks again, leaving a route that serves another model as it is", async () => {
    await service.probeEngines();
    await service.serveEngine({ model: fake.SMALL, layer: "project" });
    const route = localRoute();
    const looks = fake.looks.length;
    const view = await service.setEngineOptions({ model: fake.BIG, profile: OPTIONS, layer: "project" });
    expect(fake.remembered).toEqual([{ directory: join(home, "system", "engines"), path: fake.BIG, profile: OPTIONS }]);
    expect(fake.looks).toHaveLength(looks + 1);
    // The view is the new look's: the model's options say what was remembered.
    expect(view.models.find((model) => model.path === fake.BIG)?.options?.profile).toEqual(OPTIONS);
    expect(localRoute()).toEqual(route);
  });

  it("writes the route serving that model again with them, on its port, and back to the defaults with {}", async () => {
    await service.probeEngines();
    await service.serveEngine({ model: fake.BIG, layer: "project" });
    const view = await service.setEngineOptions({ model: fake.BIG, profile: OPTIONS, layer: "project" });
    expect(localRoute()?.serve?.args?.slice(-6)).toEqual(["-c", "8192", "-ctk", "q8_0", "-ctv", "q8_0"]);
    expect(localRoute()?.serve?.profile).toEqual(OPTIONS);
    expect(fake.routes.at(-1)).toEqual({ path: fake.BIG, port: 50123, profile: OPTIONS });
    expect(view.serving).toMatchObject({ model: fake.BIG, url: "http://127.0.0.1:50123/v1" });
    expect(view.models.find((model) => model.path === fake.BIG)?.options?.profile).toEqual(OPTIONS);

    await service.setEngineOptions({ model: fake.BIG, profile: { ...OPTIONS, contextSize: 16384 }, layer: "project" });
    expect(localRoute()?.serve?.args?.slice(-6)).toEqual(["-c", "16384", "-ctk", "q8_0", "-ctv", "q8_0"]);
    expect(localRoute()?.serve?.profile).toEqual({ ...OPTIONS, contextSize: 16384 });

    await service.setEngineOptions({ model: fake.BIG, profile: {}, layer: "project" });
    expect(localRoute()?.serve?.args).toEqual(["-m", fake.BIG, "--port", "50123", "--fit", "on"]);
    expect(localRoute()?.serve?.profile).toBeUndefined();
    expect(fake.remembered.at(-1)).toEqual({ directory: join(home, "system", "engines"), path: fake.BIG, profile: {} });
  });
});

describe("models from Hugging Face", () => {
  const SUBJECT = "model:unsloth/Qwen3-0.6B-GGUF:UD-IQ1_S";
  const QUANT = { repo: "unsloth/Qwen3-0.6B-GGUF", revision: "ghi", quant: "UD-IQ1_S" };

  it("asks the hub for this machine, with the machine of the last look once there is one", async () => {
    const before = await service.askHub({ type: "hub-search", query: "Qwen3-0.6B" });
    expect(before).toMatchObject({ type: "hub-search", models: [{ repo: "unsloth/Qwen3-0.6B-GGUF" }] });
    expect(fake.hubAsked[0]!.context).toMatchObject({ env: process.env });
    expect(typeof fake.hubAsked[0]!.context["home"]).toBe("string");
    expect(fake.hubAsked[0]!.context["machine"]).toBeUndefined();
    // No token or fetch of JaiRA's: the framework's own.
    expect(fake.hubAsked[0]!.context["token"]).toBeUndefined();
    expect(fake.hubAsked[0]!.context["fetch"]).toBeUndefined();

    await service.probeEngines();
    await expect(service.askHub({ type: "hub-repo", repo: "nobody/nothing" })).resolves.toEqual({ type: "hub-error", error: "nobody/nothing is not on Hugging Face" });
    expect(fake.hubAsked[1]!.context["machine"]).toEqual(fake.found().machine);
  });

  it("reads every layer's model folders, and puts a download in the one asked for", async () => {
    service.writeConfig({ layer: "base", config: { models: { folders: { load: ["D:/models"], install: "D:/models" } } } as never });
    service.writeConfig({ layer: "project", config: { models: { folders: { load: ["E:/more"] } } } as never });
    service.setSecret({ name: "HF_TOKEN", value: "hf_kept", target: "base-env-local" });
    await service.probeEngines();
    const folders = { load: ["D:/models", "E:/more"], install: "D:/models" };
    expect(fake.looks.at(-1)).toMatchObject({ folders, hubToken: "hf_kept" });
    await service.askHub({ type: "hub-search", query: "qwen" });
    expect(fake.hubAsked.at(-1)!.context).toMatchObject({ folders, token: "hf_kept" });
    await service.downloadHubModel({ repo: "unsloth/Qwen3-0.6B-GGUF", revision: "ghi", quant: "UD-IQ1_S", into: "E:/more" });
    expect(fake.downloads.at(-1)).toMatchObject({ folders, token: "hf_kept", into: "E:/more" });
  });

  it("downloads as an install job under its subject, then looks at the machine again", async () => {
    await service.probeEngines();
    const outcome = await service.downloadHubModel(QUANT);
    expect(outcome).toMatchObject({ ok: true, model: "C:/hf/hub/models--unsloth--Qwen3-0.6B-GGUF/snapshots/ghi/Qwen3-0.6B-UD-IQ1_S.gguf" });
    expect(outcome.view?.models).toHaveLength(2);
    expect(fake.looks).toHaveLength(2);
    expect(fake.downloads[0]).toMatchObject({ ...QUANT, env: process.env });
    // The framework's own HTTP/1.1 agent: no fetch handed in.
    expect(fake.downloads[0]!["fetch"]).toBeUndefined();
    expect(said(SUBJECT, "model").split("\n")).toEqual([
      "Getting UD-IQ1_S of unsloth/Qwen3-0.6B-GGUF, into C:/hf/hub",
      "Downloading Qwen3-0.6B-UD-IQ1_S.gguf: 0 B of 215 MB",
      "Qwen3-0.6B · UD-IQ1_S is in C:/hf/hub/models--unsloth--Qwen3-0.6B-GGUF/snapshots/ghi",
      "",
    ]);
    await expect(service.downloadHubModel({ ...QUANT, quant: " " })).rejects.toThrow(/names its quant/);
  });

  it("is cancelled with Cancel, one at a time per quant, and says why one failed", async () => {
    await service.probeEngines();
    let release!: () => void;
    fake.download.hold = new Promise((resolve) => (release = resolve));
    const running = service.downloadHubModel(QUANT);
    await vi.waitFor(() => expect(fake.downloads).toHaveLength(1));
    await expect(service.downloadHubModel(QUANT)).resolves.toMatchObject({ ok: false, reason: "UD-IQ1_S of unsloth/Qwen3-0.6B-GGUF is already being downloaded" });
    service.cancelModelDownload(SUBJECT);
    release();
    await expect(running).resolves.toMatchObject({ ok: false, reason: "the download was cancelled" });

    fake.download.hold = undefined;
    fake.download.fail = "sha256 of Qwen3-0.6B-UD-IQ1_S.gguf does not match";
    await expect(service.downloadHubModel(QUANT)).resolves.toMatchObject({ ok: false, reason: fake.download.fail });
  });

  it("removes a model found here, refusing in the framework's words the one the local route serves", async () => {
    await expect(service.removeEngineModel({ model: fake.SMALL })).rejects.toThrow(/have not been looked at yet/);
    await service.probeEngines();
    await service.serveEngine({ model: fake.BIG, layer: "project" });
    await expect(service.removeEngineModel({ model: fake.BIG })).rejects.toThrow("Big · Q4_K_M is what the local route serves: stop serving it first.");
    expect(fake.removals[0]).toEqual({ path: fake.BIG, options: { serving: fake.BIG } });
    const looks = fake.looks.length;
    const view = await service.removeEngineModel({ model: fake.SMALL });
    expect(fake.removals[1]!.path).toBe(fake.SMALL);
    expect(fake.looks).toHaveLength(looks + 1);
    expect(view.models.length).toBeGreaterThan(0);
    await expect(service.removeEngineModel({ model: "C:/elsewhere/x.gguf" })).rejects.toThrow(/is not among the models found on this machine/);
  });
});

describe("a router that started a llama-server", () => {
  /** What the service keeps, through its own wiring (private: the test reaches in, as nothing else should). */
  type Inside = { promptWiring(config: unknown, opts: object): PromptExecutorOptions; servedRouters: { size: number } };
  const inside = (): Inside => service as unknown as Inside;

  /** A prompt executor built as a run builds one, over the open project's settings now: the router its tree hands over, its close watched. */
  const router = (): { close: ReturnType<typeof vi.fn> } => {
    const wiring = inside().promptWiring(service.readConfig().effective, {});
    let built: ModelRouter | undefined;
    buildPromptExecutor({
      ...wiring,
      onRouter: (made) => {
        built = made;
        wiring.onRouter?.(made);
      },
    });
    expect(built).toBeDefined();
    const close = vi.fn(async () => undefined);
    built!.close = close;
    return { close };
  };

  it("is kept while what it serves is served, and closed when Serve switches the model or Stop", async () => {
    await service.probeEngines();
    // A route that starts nothing keeps no router.
    const before = inside().servedRouters.size;
    router();
    expect(inside().servedRouters.size).toBe(before);

    await service.serveEngine({ model: fake.BIG, layer: "project" });
    const big = router();
    // A write that leaves the route as it is keeps it: the model it loaded is not loaded again.
    service.writeConfig({ layer: "project", config: { ...(service.readConfig().project as object), files: { hidden: ["*.log"] } } });
    expect(big.close).not.toHaveBeenCalled();
    expect(inside().servedRouters.size).toBe(before + 1);

    // Another model on the same port: the old model's server must stop, or the next router adopts it.
    await service.serveEngine({ model: fake.SMALL, layer: "project" });
    await vi.waitFor(() => expect(big.close).toHaveBeenCalledTimes(1));
    const small = router();
    await service.serveEngine({ model: null, layer: "project" });
    await vi.waitFor(() => expect(small.close).toHaveBeenCalledTimes(1));
    expect(inside().servedRouters.size).toBe(before);
  });

  it("is closed when the served model's launch options change, so the next call starts it with them", async () => {
    await service.probeEngines();
    await service.serveEngine({ model: fake.BIG, layer: "project" });
    const before = router();
    await service.setEngineOptions({ model: fake.BIG, profile: { contextSize: 8192 }, layer: "project" });
    await vi.waitFor(() => expect(before.close).toHaveBeenCalledTimes(1));
    const after = router();
    // Options for another model leave the one serving alone.
    await service.setEngineOptions({ model: fake.SMALL, profile: { contextSize: 4096 }, layer: "project" });
    expect(after.close).not.toHaveBeenCalled();
  });

  it("is closed when the engine closes", async () => {
    await service.probeEngines();
    await service.serveEngine({ model: fake.BIG, layer: "project" });
    const big = router();
    await service.close();
    expect(big.close).toHaveBeenCalledTimes(1);
    expect(inside().servedRouters.size).toBe(0);
    // `afterEach` closes it again: a closed service closes nothing twice.
    service = new AppService({ baseDir: home, watchWorkflows: false });
  });
});
