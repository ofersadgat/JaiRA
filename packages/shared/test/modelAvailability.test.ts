/**
 * What ships as settings, and whether a model can answer here (`modelAvailability.ts`).
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { nameProblems } from "@declarative-ai/llm/names";
import {
  EVENT_NAMES,
  isEventEnabled,
  mergeConfigLayers,
  modelAvailability,
  modelAvailabilityIn,
  parseConfig,
  routeHealthOf,
  type JairaPromptNode,
} from "../src/index";

const BUILT_IN = fileURLToPath(new URL("../builtin/settings.json", import.meta.url));

/** A machine with the claude CLI and codex, and an OpenAI key — the routes a derived tree would have. */
const ROUTES: Record<string, JairaPromptNode> = {
  openai: { kind: "provider", provider: "openai", vendor: "openai" },
  "claude-cli": { kind: "agent", agent: "claude-cli", vendor: "anthropic" },
  "codex-cli": { kind: "agent", agent: "codex-cli", vendor: "openai" },
};

describe("the built-in settings layer", () => {
  it("ships a document the strict parser accepts: names that come to something, and the judge on simple", () => {
    const config = parseConfig(JSON.parse(readFileSync(BUILT_IN, "utf8")));
    expect(Object.keys(config.models.families ?? {}).sort()).toEqual(["agent", "coder", "image", "image_edit", "planner", "simple", "text"]);
    expect(nameProblems({ ...config.models, routes: ["claude-cli", "claude-code", "codex-cli", "opencode", "gemini-cli", "antigravity-cli", "muse-code"] })).toEqual([]);
    for (const alias of Object.values(config.models.aliases ?? {})) expect(alias.set).toEqual({ reasoning: { effort: "high" } });
    expect(config.functions.smart.model).toBe("simple");
    expect(config.executors["default"]).toBeUndefined();
  });

  it("switches every event on, so a layer above only ever turns one off", () => {
    const config = parseConfig(JSON.parse(readFileSync(BUILT_IN, "utf8")));
    for (const name of EVENT_NAMES) expect(isEventEnabled(config, name, "origin"), name).toBe(true);
    const off = parseConfig(mergeConfigLayers([JSON.parse(readFileSync(BUILT_IN, "utf8")), { events: { "git.pushed": { enabled: false } } }]) ?? {});
    expect(isEventEnabled(off, "git.pushed", "origin")).toBe(false);
    expect(isEventEnabled(off, "task.failed")).toBe(true);
  });

  it("merges weakest first, each layer over the one below, key by key", () => {
    const merged = mergeConfigLayers([
      { models: { aliases: { coder: { from: "claude-opus-5-5", set: { reasoning: { effort: "high" } } } } } },
      null,
      { models: { aliases: { coder: { set: { reasoning: { effort: "low" } } } } } },
      undefined,
    ]);
    expect(merged).toEqual({ models: { aliases: { coder: { from: "claude-opus-5-5", set: { reasoning: { effort: "low" } } } } } });
    expect(mergeConfigLayers([undefined, null])).toBeUndefined();
  });
});

describe("whether a model is available here", () => {
  it("routes a bare id by family, agents first, and names the route", () => {
    expect(modelAvailability(ROUTES, "claude-opus-5-5")).toEqual({ available: true, route: "claude-cli" });
    expect(modelAvailability(ROUTES, "gpt-5")).toEqual({ available: true, route: "codex-cli" });
  });

  it("falls to the next route that serves it when the first is signed out, and says why when none is left", () => {
    const signedOut = routeHealthOf({
      checkedAt: 1,
      routes: [],
      executors: [
        { name: "codex-cli", status: "needs-sign-in", detail: "not signed in" },
        { name: "claude-cli", status: "failed", detail: "claude was not found on PATH" },
      ],
    });
    expect(modelAvailability(ROUTES, "gpt-5", signedOut)).toEqual({ available: true, route: "openai" });
    expect(modelAvailability(ROUTES, "claude-opus-5-5", signedOut)).toEqual({
      available: false,
      why: "claude-cli: claude was not found on PATH",
    });
    const noKey = { ...ROUTES };
    delete noKey["openai"];
    expect(modelAvailability(noKey, "gpt-5", signedOut)).toEqual({ available: false, why: "codex-cli is not signed in" });
  });

  it("judges a prefixed id by the route it names, alone", () => {
    expect(modelAvailability(ROUTES, "claude-cli/opus")).toEqual({ available: true, route: "claude-cli" });
    expect(modelAvailability(ROUTES, "anthropic/claude-opus-5-5")).toEqual({ available: false, why: "the anthropic route is not set up here" });
  });

  it("says when nothing here serves the family, or nothing recognises the id", () => {
    expect(modelAvailability({ "codex-cli": ROUTES["codex-cli"]! }, "claude-fable-5-1")).toEqual({
      available: false,
      why: "nothing here serves anthropic models",
    });
    expect(modelAvailability(ROUTES, "phi4")).toEqual({ available: false, why: "no route here recognises it" });
  });

  it("treats a prompt half pinned to one leaf as serving everything, as far as its health goes", () => {
    expect(modelAvailabilityIn({ kind: "agent", agent: "claude-cli" }, "gpt-5")).toEqual({ available: true, route: "claude-cli" });
    expect(modelAvailabilityIn({ kind: "router", routes: ROUTES }, "gpt-5")).toEqual({ available: true, route: "codex-cli" });
    expect(modelAvailabilityIn(undefined, "gpt-5").available).toBe(false);
  });

  it("is optimistic about a route no check has looked at", () => {
    expect(routeHealthOf(undefined)("claude-cli")).toEqual({ ok: true });
    expect(routeHealthOf({ checkedAt: 1, routes: [], executors: [{ name: "claude-cli", status: "not-checked", detail: "" }] })("claude-cli")).toEqual({ ok: true });
  });
});

