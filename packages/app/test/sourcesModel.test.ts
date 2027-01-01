/** Settings → Models → Sources (`sourcesModel.ts`), below the pixels. */
import { describe, expect, it } from "vitest";
import type { CatalogStatusView } from "@jaira/shared/browser";
import { catalogSourcesOf, routesServed } from "../src/renderer/sourcesModel";

describe("what makes pictures", () => {
  const view = {
    refreshing: false,
    modelIds: [],
    pictureModels: [
      { id: "openai/gpt-image-2", types: ["image", "image_edit"], price: "$30 a million picture tokens" },
      { id: "openrouter/a/both", types: ["text", "image"], price: "$0.04 a picture" },
    ],
    sources: [
      { name: "openrouter-models", state: "ok", asks: "", at: 0, models: [{ id: "a/b" }, { id: "a/both", price: "$3 in, $15 out" }] },
      { name: "openrouter-pictures", state: "ok", asks: "", at: 0, models: [] },
    ],
  } as unknown as CatalogStatusView;

  it("is listed once under its route with everything it does, OpenAI's too, which no source of its own lists", () => {
    expect(routesServed(view, () => true)).toEqual([
      { route: "openrouter", label: "OpenRouter", models: [{ id: "openrouter/a/b", name: "a/b" }, { id: "openrouter/a/both", name: "a/both", types: ["text", "image"], price: "$0.04 a picture" }] },
      { route: "openai", label: "OpenAI", models: [{ id: "openai/gpt-image-2", name: "gpt-image-2", types: ["image"], price: "$30 a million picture tokens" }] },
    ]);
    expect(routesServed(view, (route) => route !== "openai").map((group) => group.route)).toEqual(["openrouter"]);
  });

  it("has a row among the sources only when it could not be read", () => {
    expect(catalogSourcesOf(view, 0, () => true).map((row) => row.key)).toEqual(["openrouter-models", "openai"]);
    const failed = { ...view, sources: view.sources.map((source) => (source.name === "openrouter-pictures" ? { ...source, state: "failed" as const, error: "HTTP 500" } : source)) };
    expect(catalogSourcesOf(failed, 0, () => true).map((row) => [row.key, row.state])).toEqual([["openrouter-models", "ready"], ["openrouter-pictures", "failed"], ["openai", "ready"]]);
  });
});

describe("the sources", () => {
  const view = {
    refreshing: false,
    modelIds: [],
    sources: [
      { name: "openrouter-models", state: "ok", asks: "OpenRouter's public model list", at: 0, fetched: 2, models: [{ id: "a/b", price: "$3 in, $15 out" }, { id: "a/old", hidden: true }] },
      { name: "openrouter-native-mirrors", state: "ok", asks: "", models: [] },
      { name: "anthropic-models", state: "not configured", asks: "", error: "no Anthropic key is set", models: [] },
      { name: "claude-cli-models", state: "ok", asks: "the installed claude", at: 0, version: "2.8.1", models: [{ id: "opus", alias: "→ claude-opus-5-6" }] },
      { name: "local-models", state: "failed", asks: "", error: "refused", fix: "start it", at: 0, models: [{ id: "x" }] },
    ],
  } as unknown as CatalogStatusView;

  it("each say what was asked, how many it has, and the one thing that sets it up", () => {
    const rows = catalogSourcesOf(view, 60_000, () => false);
    expect(rows.map((row) => [row.route, row.state, row.count, row.action])).toEqual([
      ["openrouter", "ready", "2 models", "Add a key"],
      ["anthropic", "off", undefined, "Add a key"],
      ["openai", "off", undefined, "Add a key"],
      ["claude-cli", "ready", "1 model", undefined],
      ["local", "failed", "1 model, kept", "Address…"],
    ]);
    expect(rows[0]!.says).toMatch(/^asked OpenRouter's public model list .* none can be asked without a key$/);
    expect(rows[1]!.says).toBe("not set up: no Anthropic key is set");
    expect(catalogSourcesOf(view, 0, () => true)[0]).toMatchObject({ action: "Key…" });
    expect(catalogSourcesOf(null, 0, () => true)).toEqual([]);
  });

  it("serve the library what can be asked, this machine's own left to it", () => {
    expect(routesServed(view, () => true).map((group) => [group.route, group.models])).toEqual([
      ["openrouter", [{ id: "openrouter/a/b", name: "a/b", price: "$3 in, $15 out" }]],
      ["claude-cli", [{ id: "claude-cli/opus", name: "opus" }]],
    ]);
    expect(routesServed(view, (route) => route !== "openrouter").map((group) => group.route)).toEqual(["claude-cli"]);
  });
});
