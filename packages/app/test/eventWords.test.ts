/** What an agent's events say as rows, and what they come to in the chips, the thinking and the live line. */
import { describe, expect, it } from "vitest";
import type { JsonValue } from "@declarative-ai/json";
import type { SessionView } from "@jaira/shared/browser";
import { TURN_ENDED_EVENT } from "@jaira/shared/browser";
import { aboutTokens, modelNameOf, tokenFigure, wordsOfEvent, wordsOfLine } from "../src/renderer/eventWords";
import { statusFigureOf, statusToneOf, verbOf } from "../src/renderer/liveStatusModel";
import { entriesOf, liveStatusOf, sidechainEntriesOf, type EventEntry, type LiveTail, type ThoughtEntry, type ToolEntry, type TranscriptEntry, type WorkEntry } from "../src/renderer/transcript";
import { keptUnderSummary } from "../src/renderer/transcriptRows";
import { chipsOf, phasesOf, runsOf, windowOf } from "../src/renderer/workSummary";

const event = (fields: Record<string, unknown>): JsonValue => fields as JsonValue;
const system = (subtype: string, fields: Record<string, unknown> = {}): JsonValue => event({ type: "system", subtype, ...fields });
const tokens = (delta: number): JsonValue => system("thinking_tokens", { estimated_tokens: delta, estimated_tokens_delta: delta });
const beat = (call: string, n: number, more: Record<string, unknown> = {}): JsonValue =>
  event({ type: "tool_progress", tool_use_id: `${call}-heartbeat-${n}`, tool_name: "Bash", parent_tool_use_id: call, elapsed_time_seconds: 30 * (n + 1), heartbeat: true, ...more });
const thinking = { role: "assistant", parts: [{ type: "thinking", thinking: "" }] as JsonValue, thoughtMs: 12_000 };
const call = (id: string, name = "Bash", input: JsonValue = { command: "npm test" }) => ({ role: "assistant", parts: [{ type: "tool_use", id, name, input }] as JsonValue });
const result = (id: string) => ({ role: "user", parts: [{ type: "tool_result", tool_use_id: id, content: "ok" }] as JsonValue });
const view = (turns: unknown[], events: Array<[number, JsonValue]> = [], more: Partial<SessionView> = {}): SessionView =>
  ({ taskId: "t", instanceId: "i", stateId: "s", sessionId: "x", seq: 0, turns, providerEvents: events.map(([index, e]) => ({ index, event: e })), ...more }) as SessionView;
const live = (...events: Array<JsonValue | { message: { role: string; parts: JsonValue }; at?: number }>): LiveTail => ({
  text: "",
  entries: events.map((e, i) => {
    const m = (e as { message?: { role: string; parts: JsonValue } }).message;
    return (m !== undefined ? { kind: "message", role: m.role, at: 1000 + i, content: { role: m.role, content: m.parts } } : { kind: "event", at: 1000 + i, event: { type: "provider_event", payload: e } }) as JsonValue;
  }),
});
const events = (entries: readonly TranscriptEntry[]): EventEntry[] => entries.filter((e): e is EventEntry => e.kind === "event");
const labels = (entries: readonly TranscriptEntry[]): string[] => chipsOf(entries as WorkEntry[], entries.map((_, i) => i)).map((c) => c.label);

describe("an event in words", () => {
  it("says what the agent streamed", () => {
    expect(wordsOfEvent(system("status", { status: "requesting" }))).toEqual({ text: "Asked the model for its next step", tone: "plain", routine: true });
    expect(wordsOfEvent(system("init", { model: "claude-opus-5-6" })).text).toBe("Session started · Opus 5.6");
    expect(wordsOfEvent(system("api_retry", { attempt: 1, max_retries: 10, error_status: null })).text).toBe("The model didn't answer, tried again · 1 of 10");
    expect(wordsOfEvent(system("api_retry", { attempt: 2, max_retries: 10, error_status: 401, error: "authentication_failed" })).text).toBe(
      "The model's service answered with an error (401 · authentication failed), tried again · 2 of 10",
    );
    expect(wordsOfEvent(system("task_notification", { status: "failed", summary: "npm test" }))).toMatchObject({ tone: "bad", text: "the background task “npm test” failed" });
  });

  it("says what its session file holds", () => {
    expect(wordsOfLine({ type: "session-owner", accountUuid: "a" })).toMatchObject({ text: "Signed-in account recorded", routine: true });
    expect(wordsOfLine({ type: "api-request", params: { model: "claude-haiku-4-5" } }).text).toBe("Request sent to the model · Haiku 4.5");
    expect(wordsOfLine({ type: "attachment", attachment: { type: "instructions", files: [{}] } }).text).toBe("Added the project's instructions · 1 file");
  });

  it("keeps the agent's own name for a type it has no words for, and counts it", () => {
    expect(wordsOfEvent(system("brand_new"))).toEqual({ text: "system: brand_new", tone: "plain" });
    expect(wordsOfEvent(event({ type: "brand_new" })).text).toBe("brand_new");
    expect(wordsOfLine({ type: "attachment", attachment: { type: "brand_new" } }).text).toBe("context: brand_new");
  });

  it("reads a payload with its fields missing, or held elsewhere, without inventing them", () => {
    for (const subtype of ["init", "status", "api_retry", "task_started", "notification", "informational", "permission_denied", "model_refusal_fallback", "hook_response"]) {
      const { text } = wordsOfEvent(system(subtype, { content: { $blob: "a" }, summary: null }));
      expect(text).not.toMatch(/undefined|null|\[object|NaN/);
      expect(text.length).toBeGreaterThan(0);
    }
    expect(wordsOfEvent(event({ type: "rate_limit_event" })).text).toBe("Usage limits checked");
    expect(wordsOfEvent(null).text).toBe("provider event");
  });

  it("names a model and a figure as a person does", () => {
    expect(["claude-opus-4-7[1m]", "claude-haiku-4-5-20251001", "claude-sonnet-5", "gpt-5"].map(modelNameOf)).toEqual(["Opus 4.7", "Haiku 4.5", "Sonnet 5", "gpt-5"]);
    expect([850, 2000, 6200, 999_600, 1_340_000].map(tokenFigure)).toEqual(["850", "2k", "6.2k", "1M", "1.3M"]);
  });
});

describe("what the chips count", () => {
  const limit = (fields: Record<string, unknown>): JsonValue => event({ type: "rate_limit_event", rate_limit_info: { rateLimitType: "seven_day", ...fields } });

  it("leaves the agent's bookkeeping out, which stays in the full list", () => {
    const entries = entriesOf(view([call("a"), result("a")], [[0, system("status", { status: "requesting" })], [0, limit({ status: "allowed" })], [2, system("notification", { text: "Rebuilt the index" })]]));
    expect(events(entries)).toHaveLength(3);
    expect(labels(entries)).toEqual(["1 command", "1 note"]);
  });

  it("does not count what stands as a line of its own", () => {
    const denied = system("permission_denied", { tool_name: "Bash", tool_use_id: "a", message: "Not allowed here" });
    expect(labels(entriesOf(view([call("a"), result("a")], [[2, denied]])))).toEqual(["1 command"]);
  });

  it("gives a usage limit a chip only when it warns or blocks, the latest one", () => {
    expect(labels(entriesOf(view([call("a")], [[0, limit({ status: "allowed_warning", utilization: 0.8 })], [1, limit({ status: "allowed_warning", utilization: 0.91 })]])))).toContain("Usage at 91%");
    expect(labels(entriesOf(view([call("a")], [[0, limit({ status: "rejected" })]])))).toContain("Usage limit reached");
  });

  it("makes no phase and no row of bookkeeping alone", () => {
    const entries = entriesOf(view([call("a"), result("a")], [[0, system("status", { status: "requesting" })]])) as WorkEntry[];
    const all = entries.map((_, i) => i);
    expect(windowOf(entries, all, 3).shown.map((run) => run.kind)).toEqual(["run"]);
    expect(runsOf(entries, all).flatMap((run) => [...run.rows, ...run.notes, ...run.thoughts]).sort()).toEqual(all);
    const only = entries.filter((e) => e.kind === "event");
    for (const dropIdle of [true, false]) expect(phasesOf(only, { merge: "none", dropIdle })).toEqual([]);
  });
});

describe("thinking tokens", () => {
  it("are the thought's that follows them, and no row", () => {
    const entries = entriesOf(view([thinking, call("a"), result("a"), thinking], [[0, tokens(50)], [0, tokens(2850)], [3, tokens(3300)]]));
    expect(events(entries)).toEqual([]);
    expect(entries.filter((e): e is ThoughtEntry => e.kind === "thought").map((e) => e.tokens)).toEqual([2900, 3300]);
    const chip = chipsOf(entries as WorkEntry[], entries.map((_, i) => i)).find((c) => c.kind === "think")!;
    expect(chip).toMatchObject({ label: "24 s", title: "Thinking: 24 s, about 6.2k tokens", counted: "2 thoughts" });
  });

  it("whose thought was not kept keep a row", () => {
    const row = { text: "Thinking that was not kept · about 400 tokens", routine: true };
    expect(events(entriesOf(view([call("a")], [[0, tokens(400)]])))).toMatchObject([row]);
    expect(events(entriesOf(view([call("a")], [[1, tokens(400)]])))).toMatchObject([row]);
  });

  it("are the live line's, while it thinks", () => {
    const tail: LiveTail = { ...live(tokens(50), tokens(1950)), thinkingStartedAt: 0 };
    const entries = entriesOf(null, [], tail);
    expect(entries).toMatchObject([{ kind: "thought", live: true, tokens: 2000 }]);
    const status = liveStatusOf(entries, tail, true)!;
    expect(statusFigureOf(status, 12_400)).toBe(`12.4 seconds, ${aboutTokens(2000)}`);
  });
});

describe("the wait to ask the model again", () => {
  const retry = system("api_retry", { attempt: 2, max_retries: 10, retry_delay_ms: 5000, error_status: 529 });

  it("is said, counting down, until anything else arrives", () => {
    const tail: LiveTail = { ...live(tokens(50), retry), thinkingStartedAt: 0 };
    const status = liveStatusOf(entriesOf(null, [], tail), tail, true)!;
    expect(status).toEqual({ kind: "retrying", attempt: 2, of: 10, nextAt: 6001 });
    expect([verbOf(status), statusToneOf(status)]).toEqual(["Retrying", "retry"]);
    expect(statusFigureOf(status, 0, 2500)).toBe("2 of 10, next try in 4 s");
    expect(statusFigureOf(status, 0, 7000)).toBe("2 of 10, trying now");
    const on: LiveTail = { ...live(retry, tokens(50)), thinkingStartedAt: 0 };
    expect(liveStatusOf(entriesOf(null, [], on), on, true)?.kind).toBe("thinking");
    expect(liveStatusOf(entriesOf(null, [], tail), tail, false)).toBeNull();
  });
});

describe("a call reported still running", () => {
  const tool = (entries: readonly TranscriptEntry[], id: string): ToolEntry => entries.find((e): e is ToolEntry => e.kind === "tool" && e.callId === id)!;

  it("holds its reports, which are no rows", () => {
    const entries = entriesOf(view([call("a"), call("b"), result("a")], [[1, beat("a", 0)], [2, beat("b", 0)], [2, beat("a", 1)]]));
    expect(events(entries)).toEqual([]);
    expect(tool(entries, "a").reported).toEqual({ count: 2, lastMs: 60_000 });
    expect(tool(entries, "b").reported).toEqual({ count: 1, lastMs: 30_000 });
  });

  it("keeps a row where the call is not here", () => {
    const [row] = events(entriesOf(view([call("a")], [[1, beat("gone", 0)]])));
    expect(row).toMatchObject({ routine: true, text: expect.stringMatching(/ is still running · 30 s so far$/) as string });
  });

  it("says its subagent is retrying until a report without it", () => {
    const retry = { subagent_retry: { agent_id: "x", attempt: 2, max_retries: 10, retry_delay_ms: 1, error_status: 529 } };
    expect(tool(entriesOf(null, [], live({ message: call("a", "Task", {}) }, beat("a", 0, retry))), "a").retrying).toEqual({ attempt: 2, of: 10 });
    expect(tool(entriesOf(null, [], live({ message: call("a", "Task", {}) }, beat("a", 0, retry), beat("a", 1))), "a").retrying).toBeUndefined();
  });

  it("is held, not running, while its permission is asked", () => {
    const asking = { ...call("p", "approve_tool_call", {}), calledBy: "a" };
    expect(tool(entriesOf(view([call("a"), asking])), "a").held).toBe(true);
    expect(tool(entriesOf(view([call("a"), asking, result("p")])), "a").held).toBeUndefined();
  });
});

describe("a line of the conversation itself", () => {
  const ended = (reason: string): JsonValue => event({ type: TURN_ENDED_EVENT, reason });
  const said = { role: "assistant", text: "Half a reply" };

  it("says why a turn stopped early, and offers what helps while it is the last thing there", () => {
    const [notice] = events(entriesOf(view([said], [[1, ended("context-full")]])));
    expect(notice).toMatchObject({ tone: "warn", text: "Stopped: the conversation is full · The reply may be cut off.", notice: { next: "compact" } });
    expect(keptUnderSummary(notice!)).toBe(true);
    expect(events(entriesOf(view([said], [[1, ended("length")], [1, system("status", { status: null })]])))[0]!.notice?.next).toBe("continue");
    expect(events(entriesOf(view([said, { role: "user", text: "go on" }], [[1, ended("length")]])))[0]!.notice).toEqual({ title: "Stopped: the reply reached its length limit" });
  });

  it("says nothing of an ending that is not one", () => {
    for (const reason of ["stop", "tool-calls", "aborted", "unknown"]) expect(events(entriesOf(view([said], [[1, ended(reason)]])))).toEqual([]);
  });

  it("says another model answered, and why", () => {
    const [row] = events(
      entriesOf(view([said], [[1, system("model_refusal_fallback", { direction: "retry", original_model: "claude-opus-5-6", fallback_model: "claude-sonnet-5-6", api_refusal_explanation: "It asked for X", retracted_message_uuids: ["u"], content: "…" })]])),
    );
    expect(row!.notice).toEqual({ title: "Switched to another model", more: "Opus 5.6 declined, so Sonnet 5.6 answered from here. It asked for X. What was written before that was withdrawn." });
  });

  it("does not repeat a refusal its call's row already says", () => {
    const denial = system("permission_denied", { tool_name: "Bash", tool_use_id: "a", message: "Not allowed here" });
    expect(events(entriesOf(view([call("a")], [[1, denial]])))[0]!.notice).toMatchObject({ more: "Not allowed here" });
    const check = { role: "assistant", calledBy: "a", parts: [{ type: "tool_use", id: "c", name: "check_permission", input: { function: "smart" } }] as JsonValue };
    const answer = { role: "user", calledBy: "a", parts: [{ type: "tool_result", tool_use_id: "c", content: "no", data: { verdict: "deny" } }] as JsonValue };
    const entries = entriesOf(view([call("a"), check, answer, result("a")], [[4, denial]]));
    expect(entries.some((e) => e.kind === "tool" && e.refused !== undefined)).toBe(true);
    expect(events(entries)[0]!.notice).toBeUndefined();
  });

  it("marks a message the provider took back", () => {
    expect(entriesOf(view([{ ...said, withdrawn: true }, said])).map((e) => e.kind === "message" && e.withdrawn === true)).toEqual([true, false]);
  });

  it("reads a subagent's conversation the same way", () => {
    const entries = sidechainEntriesOf(view([], [], { sidechains: { a: [call("b")] } }), "a");
    expect(entries).toMatchObject([{ kind: "tool", callId: "b" }]);
  });
});
