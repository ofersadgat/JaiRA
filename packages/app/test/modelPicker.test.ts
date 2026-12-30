/**
 * What the model picker works out (`modelPicker.ts`): one model known by three spellings, the families and
 * versions a route offers, moving a pick to another route, Find, the pins, and the single column's path.
 */
import { DEFAULT_MODELS, ModelInfo, type ModelInfoInterface } from "@declarative-ai/llm";
import { describe, expect, it } from "vitest";
import { MODEL_PIN_LIMIT, parseSettings } from "@jaira/shared/browser";
import type { PickModel } from "../src/renderer/composerCards";
import {
  familiesOf,
  familyInForce,
  findModels,
  modelNameOf,
  modelTitleOf,
  newestOf,
  pickerBack,
  pickerPath,
  pickerWide,
  pinRowsOf,
  effortsOf,
  repoint,
  routeGroupsOf,
  versionCostOf,
  versionHintOf,
  withPinToggled,
  type PickerAt,
} from "../src/renderer/modelPicker";

const SEP = Date.UTC(2026, 8, 25) / 1000;
const DEC = Date.UTC(2026, 11, 10) / 1000;
/** Named as the engine names a row: by the library, from its own catalog. */
const catalog = new ModelInfo<readonly ModelInfoInterface[]>(DEFAULT_MODELS.map((row) => ({ ...row })));
const m = (id: string, more: Partial<PickModel> = {}): PickModel => {
  const [route = "", ...rest] = id.split("/");
  if (more.runs !== undefined) catalog.upsert({ route, model: rest.join("/"), canonicalId: more.runs });
  return { id, input: ["text"], output: ["text"], naming: catalog.naming(id), ...more };
};
const NONE = { input: [], output: [] };
const nameOf = (id: string) => modelNameOf(id, [m(id)]);
const titleOf = (id: string) => modelTitleOf(id, [m(id)]);

const MODELS: PickModel[] = [
  m("claude-cli/default", { runs: "claude-opus-5-5", levels: "low–max" }),
  m("claude-cli/opus", { runs: "claude-opus-5-5", levels: "low–max" }),
  m("claude-cli/claude-opus-5-5", { levels: "low–max" }),
  m("claude-cli/claude-fable-5-1", {}),
  m("claude-cli/claude-fable-5-1[1m]", {}),
  m("codex-cli/default", { runs: "gpt-6-3-astra" }),
  m("anthropic/claude-opus-5-6", { released: DEC, price: { input: 4, output: 20 }, input: ["text", "image"] }),
  m("anthropic/claude-haiku-4-5-20251001", { price: { input: 0.1, output: 0.5 } }),
  m("openai/gpt-6.2-astra", { released: SEP }),
  m("openai/gpt-6.2-astra-pro", { released: SEP + 5 }),
  m("openai/gpt-6.3-astra", { released: DEC }),
  m("openrouter/anthropic/claude-opus-5.5", { released: SEP, price: { input: 4, output: 20 } }),
  m("openrouter/anthropic/claude-opus-5.5:batch", { released: SEP, price: { input: 2, output: 10 } }),
  m("openrouter/~anthropic/claude-opus-latest", {}),
  m("openrouter/~google/gemini-flash-latest"),
  m("openrouter/google/gemini-4-argon", { released: SEP }),
  m("openrouter/google/gemini-4-carbon", { released: DEC, input: ["text", "image", "audio"] }),
  m("openrouter/deepseek/deepseek-v4-pro", { released: SEP }),
  m("openrouter/tngtech/deepseek-r1t2-chimera", { released: SEP }),
  m("openrouter/x-ai/grok-4.6:batch", { released: SEP }),
];

const labels = (route: string, family: string, keep: string[] = []): string[] | undefined =>
  familiesOf(route, MODELS, NONE, keep)
    .find((f) => f.name === family)
    ?.versions.map((v) => v.label);

describe("a model is a maker, a family and a version, as the library has it", () => {
  it.each([
    ["claude-cli/claude-opus-5-5", "Opus", "5.5"],
    ["openrouter/anthropic/claude-opus-5.5", "Opus", "5.5"],
    ["anthropic/claude-haiku-4-5-20251001", "Haiku", "4.5"],
    ["anthropic/claude-3-5-sonnet", "Sonnet", "3.5"],
    ["anthropic/claude-opus-4-0", "Opus", "4"],
    ["anthropic/claude-opus-4-20250514", "Opus", "4"],
    ["openai/gpt-6.2-astra-pro", "Astra", "6.2 Pro"],
    ["openai/gpt-5-mini", "Mini", "5"],
    ["openai/gpt-oss-120b", "oss", "120b"],
    ["openrouter/openai/o3-mini", "o series", "o3-mini"],
    ["openrouter/~openai/gpt-sol-latest", "Sol", "latest"],
    ["openrouter/z-ai/glm-5.3-flash", "GLM", "5.3 Flash"],
    ["local/llama3.3:70b", "llama", "3.3:70b"],
  ])("%s", (id, family, version) => {
    expect(nameOf(id)).toMatchObject({ family, version });
  });

  it("is what its maker's row says where an agent is asked for one its menu does not list", () => {
    expect(modelTitleOf("claude-cli/claude-opus-5-6", [m("anthropic/claude-opus-5-6")])).toBe("Opus 5.6");
  });

  it("is its id where no row, or an older engine's, says", () => {
    expect(modelTitleOf("openrouter/x/y-1", [])).toBe("y-1");
    expect(modelNameOf("openai/some-model", [{ id: "openai/some-model", input: [], output: [] }])).toMatchObject({ family: "some-model", version: "some-model", maker: "openai" });
  });

  it("names it in full where no column says its family", () => {
    expect(titleOf("claude-cli/claude-opus-5-6")).toBe("Opus 5.6");
    expect(titleOf("openrouter/openai/gpt-6.2-astra-pro")).toBe("GPT-6.2 Astra Pro");
    expect(titleOf("openrouter/openai/o3-mini")).toBe("o3-mini");
    expect(titleOf("openrouter/scaledown/summarize")).toBe("Summarize");
    expect(titleOf("codex-cli/default")).toBe("Default");
  });
});

describe("the routes are grouped by how they are paid for", () => {
  it("puts one it does not know under Other, and leaves out a group with none", () => {
    expect(routeGroupsOf(["my-agent", "codex-cli", "claude-cli"], [m("openrouter/x/y")])).toEqual([
      { title: "Your plans", routes: ["claude-cli", "codex-cli"] },
      { title: "Relay", routes: ["openrouter"] },
      { title: "Other", routes: ["my-agent"] },
    ]);
  });
});

describe("a route's families", () => {
  it("lists an agent's own menu and its maker's list as one, each model once, the alias first", () => {
    expect(labels("claude-cli", "Opus")).toEqual(["latest", "5.6", "5.5"]);
    expect(familiesOf("claude-cli", MODELS, NONE).map((f) => f.name)).toEqual(["Default", "Opus", "Fable", "Haiku"]);
  });

  it("dates an agent's row from the provider's, and says what an alias runs", () => {
    const opus = familiesOf("claude-cli", MODELS, NONE).find((f) => f.name === "Opus")!;
    expect(opus.versions.map(versionHintOf)).toEqual(["now 5.5 · low–max", "Dec 2026", "Sep 2026 · low–max"]);
    // What it picks is a version by name, which does not move under the person.
    expect(newestOf(opus)?.id).toBe("claude-cli/claude-opus-5-6");
  });

  it("says what each CLI's default is now, in the maker's own spelling", () => {
    const first = (route: string) => familiesOf(route, MODELS, NONE)[0]!.versions[0]!;
    expect(first("claude-cli")).toMatchObject({ id: "claude-cli/default", now: "Opus 5.5" });
    expect(first("codex-cli")).toMatchObject({ id: "codex-cli/default", now: "GPT-6.3 Astra" });
  });

  it("knows a route written alone as that route's default", () => {
    expect(familyInForce(familiesOf("claude-cli", MODELS, NONE), "claude-cli")?.name).toBe("Default");
  });

  it("folds a batch copy under the model it copies, unless it is in force or all there is", () => {
    expect(labels("openrouter", "Opus")).toEqual(["latest", "5.5"]);
    expect(labels("openrouter", "Opus", ["openrouter/anthropic/claude-opus-5.5:batch"])).toEqual(["latest", "5.5", "5.5 · batch"]);
    expect(labels("openrouter", "Grok")).toEqual(["4.6 · batch"]);
  });

  it("keeps another context size as a version of its own", () => {
    expect(labels("claude-cli", "Fable")).toEqual(["5.1", "5.1 · 1M context"]);
  });

  it("puts the newest first, a plain version before its Pro", () => {
    expect(labels("openai", "Astra")).toEqual(["6.3", "6.2", "6.2 Pro"]);
    expect(labels("openrouter", "Gemini")).toEqual(["4 Carbon", "4 Argon", "Flash Latest"]);
  });

  it("leads with the family whose newest model is newest, and tells two of one name apart", () => {
    expect(familiesOf("openrouter", MODELS, NONE).map((f) => f.name)).toEqual(["Gemini", "DeepSeek", "DeepSeek · tngtech", "Grok", "Opus"]);
  });

  it("holds only what does everything asked, with no default, whose model nobody can say", () => {
    expect(familiesOf("claude-cli", MODELS, { input: ["image"], output: [] }).map((f) => f.name)).toEqual(["Opus"]);
    expect(familiesOf("my-agent", MODELS, NONE)).toEqual([]);
  });
});

describe("the library's own facts", () => {
  const rows: PickModel[] = [
    { id: "openai/one-of-theirs", input: ["text"], output: ["text"], canonical: "the-model", efforts: ["low", "high"], released: 1_790_000_000 },
    { id: "codex-cli/spelled-otherwise", input: ["text"], output: ["text"], canonical: "the-model" },
    { id: "codex-cli/an-alias", input: ["text"], output: ["text"], canonical: "the-model", runs: "the-model" },
    { id: "openai/takes-none", input: ["text"], output: ["text"], efforts: [] },
  ];

  it("say which rows are one model, whatever their ids look like", () => {
    expect(repoint("codex-cli", "openai/one-of-theirs", rows)).toBe("codex-cli/spelled-otherwise");
    expect(repoint("openai", "codex-cli/spelled-otherwise", rows)).toBe("openai/one-of-theirs");
    expect(repoint("openai", "codex-cli/an-alias", rows)).toBeUndefined();
  });

  it("say what levels a model takes, on an agent's route as on its maker's", () => {
    expect(effortsOf("openai/one-of-theirs", rows)).toEqual(["low", "high"]);
    expect(effortsOf("codex-cli/one-of-theirs", rows)).toEqual(["low", "high"]);
    expect(effortsOf("codex-cli/takes-none", rows)).toEqual([]);
    expect(effortsOf("codex-cli/spelled-otherwise", rows)).toBeUndefined();
  });
});

describe("the same model on another route", () => {
  it("is found across the routes' spellings", () => {
    expect(repoint("openrouter", "claude-cli/claude-opus-5-5", MODELS)).toBe("openrouter/anthropic/claude-opus-5.5");
    expect(repoint("claude-cli", "openrouter/anthropic/claude-opus-5.5", MODELS)).toBe("claude-cli/claude-opus-5-5");
    expect(repoint("claude-cli", "anthropic/claude-opus-5-6", MODELS)).toBe("claude-cli/claude-opus-5-6");
  });

  it("is nothing where the route does not have it, rather than an id nobody serves", () => {
    expect(repoint("anthropic", "openrouter/google/gemini-4-argon", MODELS)).toBeUndefined();
    expect(repoint("codex-cli", "claude-cli/default", MODELS)).toBeUndefined();
  });
});

describe("what a version costs", () => {
  it("is the plan on an agent's route, and the price in and out on a key's", () => {
    expect(versionCostOf("claude-cli", { input: 4, output: 20 })?.text).toBe("your plan");
    expect(versionCostOf("anthropic", { input: 4, output: 20 })?.text).toBe("$4 / $20");
    expect(versionCostOf("openrouter", { input: 0.071, output: 0.5 })?.text).toBe("$0.07 / $0.5");
    expect(versionCostOf("openrouter", undefined)).toBeUndefined();
  });
});

describe("Find", () => {
  const find = (q: string) => findModels(q, [], MODELS, NONE).map((h) => `${h.title}: ${h.ways.map((w) => w.route).join(" ")}`);

  it("lists a model once, with every route to it", () => {
    expect(find("opus 5.5")).toEqual(["Opus 5.5: claude-cli openrouter"]);
    expect(find("ARGON gemini")).toEqual(["Gemini 4 Argon: openrouter"]);
  });

  it("lists a batch copy only when it is asked for", () => {
    expect(find("opus").join()).not.toContain("batch");
    expect(find("opus batch")).toEqual(["Opus 5.5 · batch: openrouter"]);
  });

  it("finds nothing for no words", () => {
    expect(find("  ")).toEqual([]);
    expect(find("nonesuch")).toEqual([]);
  });
});

describe("the pins", () => {
  it("keep the model, its route and the level, and are in force only when all of them are", () => {
    const rows = (effort: string) => pinRowsOf([{ model: "claude-cli/claude-opus-5-5", effort: "high" }], ["claude-cli"], MODELS, "claude-cli/claude-opus-5-5", effort);
    expect(rows("high")).toMatchObject([{ title: "Opus 5.5", route: "claude-cli", on: true }]);
    expect(rows("low")).toMatchObject([{ on: false }]);
  });

  it("are not drawn for a route this machine cannot reach", () => {
    expect(pinRowsOf([{ model: "gemini-cli/pro" }], ["claude-cli"], MODELS, "", undefined)).toEqual([]);
  });

  it("are one to a model: pinned again at another level, it is unpinned", () => {
    const one = withPinToggled([], { model: "a/b", effort: "high" });
    expect(one).toEqual([{ model: "a/b", effort: "high" }]);
    expect(withPinToggled(one, { model: "a/b", effort: "low" })).toEqual([]);
    const many = Array.from({ length: MODEL_PIN_LIMIT }, (_, i) => ({ model: `a/${i}` }));
    expect(withPinToggled(many, { model: "a/new" }).map((p) => p.model)).toEqual([...many.slice(1).map((p) => p.model), "a/new"]);
  });

  it("are read back from the settings file whole or not at all, and the last one's going is kept", () => {
    expect(parseSettings({ modelPins: [{ model: "a/b", effort: "high" }, { model: "a/b" }, { model: 3 }, "x", { model: "a/c", effort: 4 }] }).modelPins).toEqual([{ model: "a/b", effort: "high" }, { model: "a/c" }]);
    expect(parseSettings({ modelPins: [] }).modelPins).toEqual([]);
    expect(parseSettings({}).modelPins).toBeUndefined();
  });
});

describe("one column or three", () => {
  it("is three only with room for them beside the message", () => {
    expect(pickerWide(false, 880, 1400)).toBe(true);
    // A conversation beside its side panel, at 1280; then the side panel's own.
    expect(pickerWide(false, 518, 1280)).toBe(true);
    expect(pickerWide(false, 380, 1400)).toBe(false);
    expect(pickerWide(false, 640, 700)).toBe(false);
    expect(pickerWide(true, 880, 1400)).toBe(false);
  });

  it("goes down a path and back up it a step at a time", () => {
    const at: PickerAt = { at: "versions", route: "openrouter", family: "google/gemini" };
    expect(pickerPath(at, "Gemini").map((s) => s.label)).toEqual(["Model", "openrouter", "Gemini"]);
    expect(pickerBack(at)).toEqual({ at: "families", route: "openrouter" });
    expect(pickerBack(pickerBack(at)!)).toEqual({ at: "routes" });
    expect(pickerBack({ at: "routes" })).toBeUndefined();
  });
});
