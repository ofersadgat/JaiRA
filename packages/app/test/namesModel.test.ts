/** What Settings → Models hands the framework's Families and Aliases (`namesModel.ts`). */
import { describe, expect, it } from "vitest";
import type { AvailabilitySnapshot, CatalogStatusView, ConfigView } from "@jaira/shared";
import { aboutModelOf } from "@mist-weaver-framework/settings-ui/names/model";
import { modelOptionsOf, nameSuggestions, namesBlockOf, namesHere, namesPatch, othersOf, routesForOf, standingOf } from "../src/renderer/namesModel";

const agent = (name: string, vendor: string) => ({ kind: "agent", agent: name, vendor });
const snapshot = {
  checkedAt: 1,
  routes: [],
  executors: [{ name: "claude-cli", status: "ok" }, { name: "claude-code", status: "ok" }, { name: "codex-cli", status: "needs-sign-in" }],
  configured: { prompt: { kind: "router", routes: { "claude-cli": agent("claude-cli", "anthropic"), "claude-code": agent("claude-code", "anthropic"), "codex-cli": agent("codex-cli", "openai") } } },
} as unknown as AvailabilitySnapshot;
const catalog = { refreshing: false, modelIds: ["claude-opus-5-6", "gpt-6.2-sol"], sources: [{ name: "local-models", models: [{ id: "qwen" }, { id: "local/llama" }, { id: "gone", hidden: true }] }] } as unknown as CatalogStatusView;

describe("what the Models page hands the names panes", () => {
  it("says what would answer a model, or why nothing does, and nothing before the first check", () => {
    const standing = standingOf(snapshot);
    expect(standing("claude-opus-5-6")).toEqual({ through: "Claude (cli)" });
    expect(standing("gpt-6.2-sol")).toEqual({ warn: "codex-cli is not signed in" });
    expect(standingOf({ ...snapshot, checkedAt: 0 })("claude-opus-5-6")).toBeUndefined();
  });

  it("offers the models something here serves, and a local server's own", () => {
    expect(modelOptionsOf(snapshot, catalog)).toEqual([
      { id: "claude-opus-5-6", group: "Claude (cli)" },
      { id: "local/qwen", group: "Local server" },
      { id: "local/llama", group: "Local server" },
    ]);
    expect(modelOptionsOf(snapshot, null)).toEqual([]);
    expect(routesForOf(snapshot)("claude-opus-5-6").map((one) => one.route).sort()).toEqual(["claude-cli", "claude-code"]);
    expect(routesForOf(snapshot)("local/qwen")).toEqual([]);
  });

  it("reads each layer's own names, and writes only what changed", () => {
    const named = (alias: string) => ({ models: { aliases: { [alias]: { from: "a-1" } } } });
    const config = { effective: { models: { ...named("mine").models, families: { text: { type: "text", lines: [{ then: "mine" }] } } } }, project: named("mine"), base: named("shared"), you: null, machine: null, projectMachine: null, projectYou: null } as unknown as ConfigView;
    expect(namesBlockOf(config.project)).toEqual({ aliases: { mine: { from: "a-1" } } });
    expect(namesBlockOf(null)).toEqual({});
    expect(othersOf(config, "project")).toEqual({ aliases: { shared: { from: "a-1" } }, families: {} });
    expect(nameSuggestions(config.effective)).toEqual(["text", "mine"]);
    expect(namesPatch({ aliases: { mine: undefined }, families: { text: { type: "text", lines: [{ then: "x-1" }] } } })).toEqual({ "aliases.mine": undefined, "families.text": { type: "text", lines: [{ then: "x-1" }] } });
    const names = namesHere(config, snapshot, modelOptionsOf(snapshot, catalog));
    expect(names.routes).toContain("claude-code");
    const about = aboutModelOf(names, standingOf(snapshot));
    expect([about("claude-opus-5-6"), about("mine")]).toEqual(["Answers through Claude (cli).", undefined]);
  });
});
