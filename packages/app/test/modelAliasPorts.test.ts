/**
 * JaiRA's side of the shared Models pane (`@mist-weaver-framework/settings-ui`'s `ModelAliases`): the
 * ports it fills. What the pane works out from them — the rail, each model's standing, the sentence an
 * alias resolves to — is tested with the pane, in the framework (`settings-ui/test/models.test.ts`).
 */
import { describe, expect, it } from "vitest";
import type { AvailabilitySnapshot, LimitsView } from "@jaira/shared";
import { suggestionsOf } from "../src/renderer/modelsPageModel";
import { candidateLookupOf, usageLeftOf } from "../src/renderer/presetCandidates";
import { summariseLlmConfig, llmSummariesOf } from "../src/renderer/llmConfigModel";

describe("the Models pane's ports", () => {
  it("answers 'not checked yet' for every model until the startup check has run", () => {
    const lookup = candidateLookupOf({ checkedAt: 0, executors: [], routes: [] } as unknown as AvailabilitySnapshot);
    expect(lookup("claude-cli/opus")).toEqual({ state: "unchecked" });
  });

  it("knows nothing of an account's usage the limits board has no reading for", () => {
    const none: LimitsView = { accounts: [], routeAccounts: {} };
    expect(usageLeftOf(none)("claude-cli/opus", "claude-cli")).toBeNull();
  });

  it("suggests every model an alias in view names, then the catalog's, once each", () => {
    expect(suggestionsOf(["anthropic/claude-opus-5-5", "openai/gpt-5.5"], { deep: { model: { candidates: ["claude-cli/opus", "anthropic/claude-opus-5-5"], choose: "first-available" } } })).toEqual([
      "claude-cli/opus",
      "anthropic/claude-opus-5-5",
      "openai/gpt-5.5",
    ]);
  });

  it("takes the call settings' words from the framework, unchanged", () => {
    expect(summariseLlmConfig({ temperature: 0 })).toBe("temperature 0");
    expect(llmSummariesOf({ reasoning: { effort: "high" } }).sampling).toBe("not applicable — reasoning is on");
  });
});
