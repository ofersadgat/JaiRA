/**
 * Names in JaiRA (decision 0041): what settings make a model field mean (`namesIn`), where they are applied
 * in `buildPromptExecutor`, and what the check at a run's start makes of them. What a name comes to, and the
 * layer itself, are tested in declarative-ai (`names.test.ts` in `llm` and in `promptop`).
 */
import { describe, expect, it } from "vitest";
import type { ExecServices, JsonValue, Operation } from "@declarative-ai/exec";
import type { WorkflowBundle } from "@declarative-ai/hw";
import { resolveNames } from "@declarative-ai/llm/names";
import { mergeConfigLayers, parseConfig, resolveExecutorTree, type JairaConfig, type ModelAvailability } from "@jaira/shared";
import { askedBy, namesIn } from "../src/callNames";
import { buildPromptExecutor, defaultExecutorTree, hasUnnamedPromptModel, modelNamesOf } from "../src/wiring";

const NAMED = {
  aliases: {
    coder_opus: { from: "claude-opus-5-5", set: { reasoning: { effort: "high" } } },
    coder_terra: { from: "gpt-5.6-terra", set: { reasoning: { effort: "high" } } },
    plain: { from: "claude-sonnet-5", set: { temperature: 0.1 } },
  },
  families: {
    simple: { type: "text", lines: [{ when: { canAnswer: "claude-haiku-4-5" }, then: "claude-haiku-4-5" }, { then: "gpt-5.6-luna" }] },
    coder: { type: "text", lines: [{ when: { canAnswer: "coder_opus" }, then: "coder_opus" }, { then: "coder_terra" }] },
  },
};
const machine =
  (...runs: string[]) =>
  (model: string): ModelAvailability =>
    runs.includes(model) ? { available: true, route: "claude-cli" } : { available: false, why: "not here" };

const config = parseConfig({ agents: { cli: { enabled: true }, codex: { enabled: false } }, models: NAMED });
const withModels = (models: unknown): JairaConfig => parseConfig({ agents: { cli: { enabled: true }, codex: { enabled: false } }, models });

describe("the names settings give", () => {
  it("are its aliases and families, settings and all", () => {
    const names = namesIn(config);
    expect(resolveNames("plain", names)).toMatchObject({ model: "claude-sonnet-5", set: { temperature: 0.1 } });
    expect(resolveNames("coder", names, { facts: { canAnswer: machine("gpt-5.6-terra") } })).toMatchObject({ model: "gpt-5.6-terra", set: { reasoning: { effort: "high" } } });
  });
  it("know the routes", () => {
    const names = namesIn(config);
    for (const id of ["openrouter/anthropic/claude-sonnet-5", "claude-cli/default", "local/my.gguf", "anthropic/claude-haiku-4-5", "gpt-5.5"]) expect(resolveNames(id, names)).toMatchObject({ model: id, set: {} });
  });
  it("start an alias again in the layer that says where it starts", () => {
    const layers = [{ models: { aliases: { a: { from: "x-1", set: { seed: 1 } } } } }, { models: { aliases: { a: { set: { topK: 2 } } } } }, { models: { aliases: { a: { from: "y-2" } } } }, {}];
    expect(mergeConfigLayers(layers.slice(0, 2))).toEqual({ models: { aliases: { a: { from: "x-1", set: { seed: 1, topK: 2 } } } } });
    expect(mergeConfigLayers(layers)).toEqual({ models: { aliases: { a: { from: "y-2" } } } });
    expect(mergeConfigLayers([undefined, null])).toBeUndefined();
  });
});

describe("a call on its way into the tree", () => {
  /** A tree whose one route keeps the config each call reached it with. */
  const run = async (asks: Record<string, JsonValue>[], options: { defaults?: Record<string, JsonValue>; can: string[]; floor?: Record<string, JsonValue> }) => {
    const seen: Array<Record<string, unknown>> = [];
    const route = {
      capabilities: { memoizable: true },
      metrics: { merge: (a: unknown) => a },
      start: (op: { config: Record<string, unknown> }) => {
        seen.push(op.config);
        return { events: (async function* () {})(), result: Promise.resolve({ value: "ok", metrics: { durationMs: 0 } }), cancel: async () => undefined };
      },
    };
    const tree = resolveExecutorTree(undefined, { providers: [], agents: ["claude-cli", "codex-cli"], vendors: { "claude-cli": "anthropic", "codex-cli": "openai" } }).prompt as Record<string, unknown>;
    const prompt = buildPromptExecutor({
      tree: { ...tree, ...(options.defaults !== undefined ? { defaults: options.defaults } : {}) } as never,
      routes: { "claude-cli": route, "codex-cli": route } as never,
      names: { names: () => namesIn(config), facts: () => ({ canAnswer: machine(...options.can) }) },
      ...(options.floor !== undefined ? { securityFloor: options.floor } : {}),
    });
    const results = [];
    for (const ask of asks) results.push(await prompt.start({ kind: "prompt", user: "hi", config: ask, input: {}, output: { name: "value", kind: "text" } } as unknown as Operation<never>, {} as ExecServices).result);
    return { seen, results: results as Array<{ error?: { reason: string } }> };
  };

  it("has its model before a route is chosen, and the settings that come with it", async () => {
    const { seen } = await run([{ configRef: "coder" }, { model: "coder", temperature: 0 }], { can: ["gpt-5.6-terra"] });
    expect(seen).toMatchObject([{ reasoning: { effort: "high" } }, { reasoning: { effort: "high" }, temperature: 0 }]);
    expect(seen.map((one) => String(one["model"]).replace(/^.*\//, ""))).toEqual(["gpt-5.6-terra", "gpt-5.6-terra"]);
  });
  it("asks the Default model when it names nothing, a name there included", async () => {
    const { seen } = await run([{}], { can: ["claude-haiku-4-5"], defaults: { model: "simple" } });
    expect(String(seen[0]!["model"])).toMatch(/claude-haiku-4-5$/);
  });
  it("reads the lines again at each message, so a conversation follows them", async () => {
    const can = ["claude-opus-5-5", "gpt-5.6-terra"];
    const first = await run([{ model: "coder" }], { can });
    const then = await run([{ model: "coder" }], { can: can.slice(1) });
    expect([first.seen[0]!["model"], then.seen[0]!["model"]].map((id) => String(id).replace(/^.*\//, ""))).toEqual(can);
  });
  it("fails, saying each one tried and why, when none can answer", async () => {
    const { seen, results } = await run([{ model: "coder" }], { can: [] });
    expect(results[0]!.error!.reason).toBe("line 2 of 'coder' chose coder_terra, and gpt-5.6-terra can't answer here: not here. Before it, coder_opus can't answer here: not here");
    expect(seen).toHaveLength(0);
  });
  it("goes to the leaf the executor is pinned to when it names nothing, whatever `text` says", async () => {
    const named = withModels({ ...NAMED, families: { ...NAMED.families, text: { type: "text", lines: [{ then: "plain" }] } } });
    const pinned = parseConfig({ agents: { cli: { enabled: true } }, models: { ...NAMED, families: { text: { type: "text", lines: [{ then: "gpt-5" }] } } }, executors: { default: { prompt: { kind: "agent", agent: "claude-cli" } } } });
    const silent = { rootId: "s", states: { s: { operation: { kind: "prompt", config: {} } } } } as unknown as WorkflowBundle;
    expect(() => defaultExecutorTree(pinned, silent)).not.toThrow();
    expect(() => defaultExecutorTree(named, silent)).not.toThrow();
  });
  it("is still held to the security floor", async () => {
    const { seen } = await run([{ model: "plain" }], { can: ["claude-sonnet-5"], floor: { temperature: 0.9 } });
    expect(seen[0]).toMatchObject({ temperature: 0.9 });
  });
});

describe("the check at a run's start", () => {
  const bundle = (...configs: Record<string, unknown>[]): WorkflowBundle =>
    ({ rootId: "s", states: Object.fromEntries(configs.map((one, i) => [`s${i}`, { operation: { kind: "prompt", config: one } }])) }) as unknown as WorkflowBundle;

  it("asks about every name a state gives", () => {
    expect(askedBy({ configRef: "coder", model: "gpt-5.5" })).toBe("coder/gpt-5.5");
    expect(askedBy({ model: "" })).toBeUndefined();
    expect(modelNamesOf(bundle({ configRef: "coder" }, { model: "gpt-5.5" }, {}))).toEqual(["coder", "gpt-5.5"]);
    expect(hasUnnamedPromptModel(bundle({ configRef: "coder" }))).toBe(false);
    expect(hasUnnamedPromptModel(bundle({ configRef: "coder" }, {}))).toBe(true);
  });
  it("starts one that something it may come to is served", () => {
    for (const ask of [{ configRef: "coder" }, { model: "coder" }, { model: "coder/plain" }]) expect(() => defaultExecutorTree(config, bundle(ask))).not.toThrow();
  });
  it("refuses one nothing is, and one naming nothing there is", () => {
    const openai = withModels({ families: { ours: { type: "text", lines: [{ when: { online: true }, then: "gpt-5" }, { then: "gpt-5-mini" }] } } });
    expect(() => defaultExecutorTree(openai, bundle({ model: "ours" }))).toThrow(/nothing 'ours' may come to is served here: 'gpt-5' is a openai model/);
    expect(() => defaultExecutorTree(config, bundle({ model: "codr" }))).toThrow("nothing here is called 'codr'; did you mean 'coder'?");
  });
  it("lets the `text` family answer for a state that names nothing", () => {
    const openai = withModels({ families: { text: { type: "text", lines: [{ then: "gpt-5" }] } } });
    expect(() => defaultExecutorTree(openai, bundle({}))).toThrow(/gpt-5/);
    expect(() => defaultExecutorTree(withModels({ families: { text: { type: "text", lines: [{ then: "claude-opus-5-6" }] } } }), bundle({}))).not.toThrow();
  });
});
