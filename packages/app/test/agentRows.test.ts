/**
 * Connections → Agents: what JaiRA lays over the framework's row words (`@mist-weaver-framework/connections`'
 * install menu, tested there) — the key an agent's button and chip name is read off its provider spec and
 * its merged config block, and where it was found off JaiRA's secret chain (`connectionsModel.ts`).
 */
import { describe, expect, it } from "vitest";
import type { ExecutorInfo, ProbeResult } from "@jaira/shared";
import { agentActionOf, agentChipOf, keyBoxWords, settingsGistOf } from "../src/renderer/connectionsModel";
import { agentProviders } from "../src/renderer/providerSpecs";

const executor = (over: Partial<ExecutorInfo>): ExecutorInfo => ({ name: "claude-cli", kind: "cli", enabled: true, credentialUse: "none", policyEnforcement: "callback", ...over });
const probe = (over: Partial<ProbeResult>): ProbeResult => ({ name: "claude-cli", status: "ok", detail: "", ...over });

const CLI = agentProviders([executor({})])[0]!;
const SDK = agentProviders([executor({ name: "claude-code", kind: "sdk", credentialUse: "required" })])[0]!;

describe("a closed row's button", () => {
  it("adds the key an agent cannot run without, by the name its spec suggests or its block names", () => {
    expect(agentActionOf(SDK, probe({ status: "failed", detail: "no API key is configured" }), "unavailable", undefined, {})).toEqual({ kind: "add-key", label: "Add a key", title: "store ANTHROPIC_API_KEY" });
    expect(agentActionOf(SDK, probe({ status: "failed", detail: "no value was found" }), "unavailable", undefined, { credential: "MY_KEY" })).toEqual({ kind: "add-key", label: "Replace the key", title: "store MY_KEY" });
  });

  it("has none for an agent that signs itself in", () => {
    expect(agentActionOf(CLI, probe({ status: "failed", detail: "no API key is configured" }), "unavailable", undefined, {})).toBeUndefined();
  });
});

describe("a key box's words", () => {
  it("names the key the block names, else the one the spec suggests", () => {
    expect(keyBoxWords(SDK, {})).toEqual({ named: undefined, plusTitle: "Add a key", plusSub: "ANTHROPIC_API_KEY" });
    expect(keyBoxWords(SDK, { credential: "MY_KEY" })).toEqual({ named: "MY_KEY", plusTitle: "Replace the key", plusSub: "MY_KEY" });
  });
});

describe("a closed row's chip", () => {
  it("is the login in use, before any key", () => {
    expect(agentChipOf(probe({ accounts: [{ label: "me@example.com", plan: "max", active: true }] }), "available", { credential: "ANTHROPIC_API_KEY" })).toEqual({ kind: "login", who: "me@example.com", fact: "Max plan", more: 0 });
  });

  it("is the key the agent names, and where it was found — or that it was not", () => {
    expect(agentChipOf(probe({ credential: { source: "keychain" } }), "available", { credential: "ANTHROPIC_API_KEY" })).toEqual({ kind: "key", name: "ANTHROPIC_API_KEY", where: "in OS keychain", missing: false });
    expect(agentChipOf(probe({ status: "failed", credentialMissing: "OPENAI_API_KEY" }), "unavailable", { credential: "OPENAI_API_KEY" })).toEqual({ kind: "key", name: "OPENAI_API_KEY", where: "not found anywhere", missing: true });
  });

  it("is nothing for an agent that names no key and has nobody signed in", () => {
    expect(agentChipOf(probe({}), "available", {})).toBeUndefined();
  });
});

describe("the folded settings' line", () => {
  it("names the first fields an agent's settings hold", () => {
    expect(settingsGistOf(CLI)).toBe("Command");
    expect(settingsGistOf({ ...CLI, levels: [] })).toBeUndefined();
  });
});
