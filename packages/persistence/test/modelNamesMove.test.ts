/**
 * Settings files that say presets, moved to aliases and families (`modelNamesMove.ts`). What each block comes
 * to is tested with `movedNames` in declarative-ai; here, that the files are moved, once, over what ships.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chooseFirstAvailable, chooseMostLeft } from "@declarative-ai/llm/presets";
import { resolveNames } from "@declarative-ai/llm/names";
import { initProject, keptFileOf, openProject, personalProjectSettingsFileOf, type Project } from "../src/index";

const read = (file: string): Record<string, unknown> => JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;

describe("settings that say presets", () => {
  let base: string;
  let dir: string;
  let project: Project | undefined;
  const write = (file: string, doc: unknown): void => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(doc));
  };
  // The layer JaiRA really ships is under these, not the empty one every other test runs on.
  const open = (): Project => (project = openProject(dir, { baseDir: base, builtInDir: join(import.meta.dirname, "../../shared/builtin") }));
  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), "jaira-names-base-"));
    dir = mkdtempSync(join(tmpdir(), "jaira-names-"));
    initProject(dir, base);
  });
  afterEach(() => {
    project?.close();
    project = undefined;
    rmSync(base, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  });

  it("are moved in every layer, each over those under it, and kept beside the file", () => {
    const shared = join(base, "settings.json");
    const own = join(dir, ".jaira", "settings.json");
    const old = { models: { presets: { coder: { model: { candidates: ["claude-sonnet-5-6", "gpt-6-sol"], choose: "most-left" }, temperature: 0 } } }, appearance: { mode: "dark" } };
    write(shared, old);
    write(join(base, "personal-settings.json"), { models: { presets: { planner: { temperature: 1 } } } });
    write(own, { models: { presets: { coder: { topP: 0.5 }, mine: { model: "x/y-1" } }, routes: { anthropic: {} } } });
    const { config, paths } = open();
    expect(read(shared)["appearance"]).toEqual(old.appearance);
    expect(JSON.stringify([read(shared), read(own)])).not.toContain("presets");
    expect(read(keptFileOf(shared))).toEqual({ models: old.models });
    expect(existsSync(keptFileOf(personalProjectSettingsFileOf(paths)))).toBe(false);
    // What the project stated with no model lies over the shared layer's two.
    const { aliases = {}, families = {} } = config.models;
    for (const then of ["coder_sonnet", "coder_gpt_6_sol"]) expect(aliases[then]!.set).toEqual({ reasoning: { effort: "high" }, temperature: 0, topP: 0.5 });
    expect(families["coder"]!.lines.map((line) => line.then)).toEqual(["coder_gpt_6_sol", "coder_sonnet"]);
    expect(aliases["mine"]).toEqual({ from: "x/y-1" });
    // And the personal one over what ships.
    for (const then of ["fable_deep", "astra_deep"]) expect(aliases[then]!.set).toEqual({ reasoning: { effort: "high" }, temperature: 1 });
    expect(config.models.routes).toEqual({ anthropic: {} });
  });

  it("say their speech as names, over what the layer below says, and keep it beside what was kept before", () => {
    const route = (kind: string, model: string, more: object = {}): object => ({ kind, model, baseURL: "http://127.0.0.1:50200", serve: { command: "C:/e/server.exe", args: [] }, ...more });
    const machine = join(base, "machine-settings.json");
    const shared = join(base, "settings.json");
    const speak = route("audiocpp", "C:/hub/k", { entry: "audiocpp:Kokoro-82M-GGUF:q8_0", modelId: "k", voice: "am_adam", serve: { command: "C:/e/server.exe", args: ["--config", "s.json"], config: { models: [{ task: "tts" }] } } });
    const transcribe = route("whisper", "C:/hub/small.bin", { entry: "whisper:small" });
    write(shared, { models: { speech: { speak, transcribe } } });
    writeFileSync(keptFileOf(shared), JSON.stringify({ models: { presets: { old: {} } } }));
    const { config } = open();
    expect(config.models.speech).toEqual({ "kokoro-82m": speak, "whisper-small": transcribe });
    expect(config.models.aliases).toMatchObject({ narrator: { from: "speech/kokoro-82m", set: { voice: "am_adam" } }, dictation: { from: "speech/whisper-small" } });
    expect(config.models.families).toMatchObject({ speak: { lines: [{ then: "narrator" }] }, transcribe: { lines: [{ then: "dictation" }] } });
    expect(read(keptFileOf(shared))).toEqual({ models: { presets: { old: {} }, speech: { speak, transcribe } } });
    expect(existsSync(keptFileOf(machine))).toBe(false);
  });

  it("choose the models they chose, for the same readings", () => {
    const ids = ["claude-opus-5-5", "gpt-5.6-terra"];
    write(join(base, "settings.json"), { models: { presets: { first: { model: { candidates: ids, choose: "first-available" }, seed: 1 }, most: { model: { candidates: ids, choose: "most-left" } } } } });
    const { models } = open().config;
    for (const a of [null, 0, 40, "off"] as const)
      for (const b of [null, 0, 40, 90, "off"] as const) {
        const reading = (model: string) => (model === ids[0] ? a : b);
        const canAnswer = (model: string) => (reading(model) === "off" ? { available: false as const, why: "off" } : { available: true as const, route: "r" });
        const left = (model: string): number | null => (typeof reading(model) === "number" ? (reading(model) as number) : null);
        for (const [name, was] of [["first", chooseFirstAvailable(ids, canAnswer)], ["most", chooseMostLeft(ids, canAnswer, left)]] as const) {
          const now = resolveNames(name, { families: models.families!, aliases: models.aliases! }, { facts: { canAnswer, left } });
          expect("refused" in now ? undefined : now.model, `${name} ${a} ${b}`).toBe("refused" in was ? undefined : was.model);
        }
      }
  });

  it("rename one called what a route is, and leave alone what would not load", () => {
    const shared = join(base, "settings.json");
    write(shared, { models: { presets: { local: { model: "local/qwen", seed: 1 }, opencode: { model: "x-1" } } }, functions: { smart: { model: "local" } } });
    const own = join(dir, ".jaira", "settings.json");
    const bad = { models: { presets: { "not a name": { model: "x-1" } } } };
    write(own, bad);
    const { config } = open();
    expect(config.models.aliases).toMatchObject({ local_model: { from: "local/qwen", set: { seed: 1 } }, opencode_model: { from: "x-1" } });
    expect(config.functions.smart.model).toBe("local_model");
    expect(read(own)).toEqual(bad);
  });

  it("say what a state naming nothing runs on with everyday, and the text family", () => {
    write(join(base, "settings.json"), { executors: { default: { prompt: { defaults: { model: "coder", temperature: 0.3 } }, description: "mine" } } });
    const { config } = open();
    expect(read(join(base, "settings.json"))).toEqual({
      executors: { default: { description: "mine" } },
      models: { aliases: { everyday: { from: "coder", set: { temperature: 0.3 } } }, families: { text: { type: "text", lines: [{ then: "everyday" }] } } },
    });
    expect(config.models.families!["text"]!.lines).toEqual([{ then: "everyday" }]);
  });

  it("keep asking a route that was given a model first, until the person says otherwise", () => {
    const shared = join(base, "settings.json");
    write(shared, { models: { routes: { local: { baseURL: "http://localhost:1/v1" } } }, executors: { default: { prompt: { kind: "router", routes: { local: { kind: "provider", provider: "local", model: "qwen" } } } } } });
    expect(open().config.models.families!["text"]!.lines[0]).toEqual({ when: { canAnswer: "local/qwen" }, then: "local/qwen" });
    project!.close();
    const { models: _gone, ...rest } = read(shared);
    write(shared, rest);
    expect(open().config.models.families!["text"]!.lines[0]!.then).toBe("claude-cli/default");
  });

  it("are moved once, and a file with none is left as it is", () => {
    const shared = join(base, "settings.json");
    write(shared, { models: { presets: { quick: { model: "x-1" } } } });
    open().close();
    const after = readFileSync(shared, "utf8");
    const own = join(dir, ".jaira", "settings.json");
    writeFileSync(own, `{"models":{"aliases":{"a":{"from":"b-1"}}}}`);
    open();
    expect(readFileSync(shared, "utf8")).toBe(after);
    expect(readFileSync(own, "utf8")).toBe(`{"models":{"aliases":{"a":{"from":"b-1"}}}}`);
  });
});
