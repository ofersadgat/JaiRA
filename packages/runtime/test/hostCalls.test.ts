/**
 * Calls a tool made — `approve_tool_call` — as ordinary calls in the conversation's record.
 */
import { describe, expect, it } from "vitest";
import type { JsonValue, RecordStore } from "@declarative-ai/exec";
import { messagesOfRecord } from "@jaira/persistence";
import { joinedMessageEntries, approvalCallEntries, approvalResultEntries, callIdsOf, callingCallOf, callingCallOfTurn, checkCallEntries, checkResultEntries, endedCallsOf, mergeHostCalls, questionResultEntries, rememberedAnswersOf, unansweredAsksOf, withHostCalls } from "../src/hostCalls";
import { ApprovalHub } from "../src/approval";

const LINE = 'git fetch origin --quiet && echo "master=$(git rev-parse origin/master)"';
const bashCall = (id: string, command: string): JsonValue => ({ kind: "message", role: "assistant", content: [{ type: "tool_use", id, name: "mcp__dai__bash", input: { command } }] });
const bashResult = (id: string): JsonValue => ({ kind: "message", role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "master=490fb08" }] });
const answer = { decision: "allow" as const, scope: "once", by: "person" as const, waitedMs: 62_000 };

describe("the call that needs permission", () => {
  it("is the newest call whose input is the one the request carries — whatever the key order", () => {
    const streamed = [
      { kind: "message", role: "assistant", content: { role: "assistant", content: [{ type: "tool_use", id: "t0", name: "mcp__dai__bash", input: { command: LINE } }] } },
      { kind: "message", role: "assistant", content: { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "mcp__dai__bash", input: { cwd: "/r", command: LINE } }] } },
    ] as JsonValue[];
    expect(callingCallOf(streamed, { command: LINE, cwd: "/r" })).toBe("t1");
    expect(callingCallOf(streamed, { command: LINE })).toBe("t0");
    expect(callingCallOf(streamed, { command: "ls" })).toBeUndefined();
  });
});

describe("the call that needs permission, in a turn with a subagent", () => {
  const use = (id: string, command: string, at: number): JsonValue => ({ kind: "message", role: "assistant", at, content: { role: "assistant", content: [{ type: "tool_use", id, name: "mcp__dai__shell", input: { command } }] } });

  it("is found in the subagent's chain, where a background agent's calls ride", () => {
    expect(callingCallOfTurn({ entries: [use("m1", "ls", 1)], sidechains: { spawn: [use("s1", LINE, 2)] } }, { command: LINE })).toEqual({ call: "s1", chain: "spawn" });
  });

  it("is the main thread's when the call is the main thread's", () => {
    expect(callingCallOfTurn({ entries: [use("m1", LINE, 1)], sidechains: {} }, { command: LINE })).toEqual({ call: "m1" });
  });

  it("is the newest of the same input in both", () => {
    expect(callingCallOfTurn({ entries: [use("m1", LINE, 5)], sidechains: { spawn: [use("s1", LINE, 2)] } }, { command: LINE })).toEqual({ call: "m1" });
    expect(callingCallOfTurn({ entries: [use("m1", LINE, 1)], sidechains: { spawn: [use("s1", LINE, 2)] } }, { command: LINE })).toEqual({ call: "s1", chain: "spawn" });
  });

  it("is nobody's when no call has that input", () => {
    expect(callingCallOfTurn({ entries: [], sidechains: {} }, { command: LINE })).toBeUndefined();
  });
});

describe("in the record", () => {
  const call = approvalCallEntries("approve_1", "t1", { tool: "shell", command: LINE, reason: "command substitution" }, 1000).record;
  const result = approvalResultEntries("approve_1", "t1", answer, 63_000).record;

  it("goes right after the call that made it, call then result, and leaves another record's for that one", () => {
    const entries = [bashCall("t1", LINE), bashResult("t1")];
    const other = approvalCallEntries("approve_2", "t9", { tool: "shell" }, 5).record;
    const merged = mergeHostCalls(entries, [call, result, other]);
    expect(merged.entries.map((e) => (e as { calledBy?: string; role: string }).calledBy ?? (e as { role: string }).role)).toEqual(["assistant", "t1", "t1", "user"]);
    expect(merged.left).toEqual([other]);
  });

  it("is a call with a result: named approve_tool_call, answered with the answer as its data", () => {
    expect(call).toMatchObject({ kind: "message", role: "assistant", calledBy: "t1", content: [{ type: "tool_use", id: "approve_1", name: "approve_tool_call", input: { tool: "shell", command: LINE } }], timing: { at: 1000 } });
    expect(result).toMatchObject({ role: "user", calledBy: "t1", content: [{ type: "tool_result", tool_use_id: "approve_1", content: "allowed", data: answer }] });
    const closed = approvalResultEntries("approve_1", "t1", { ...answer, decision: "deny", by: "closed" }, 2).record;
    expect(closed).toMatchObject({ content: [{ content: "not answered: the app closed" }] });
  });

  it("is never replayed to a model — the model made no such call", () => {
    const value = { value: { entries: mergeHostCalls([bashCall("t1", LINE), bashResult("t1")], [call, result]).entries } } as JsonValue;
    expect(messagesOfRecord(value)).toHaveLength(2);
  });

  it("stays in a subagent's chain when the call that made it is the subagent's", () => {
    const sidechain = { id: "agent-1", parentToolUseId: "spawn" };
    const inChain = { ...(bashCall("s1", LINE) as object), sidechain } as JsonValue;
    const asked = approvalCallEntries("approve_1", "s1", { tool: "shell", command: LINE }, 1000).record;
    const merged = mergeHostCalls([inChain], [asked]);
    expect(merged.left).toEqual([]);
    expect((merged.entries[1] as { sidechain?: unknown }).sidechain).toEqual(sidechain);
    expect(callIdsOf(merged.entries).has("s1")).toBe(true);
  });

  it("hears what the record holds before taking what waits, so a call let go of lands in this record", async () => {
    const order: string[] = [];
    const inner = { append: (s: { id: string }) => ({ id: s.id }), finish: () => undefined } as unknown as RecordStore;
    const store = withHostCalls(
      inner,
      () => {
        order.push("take");
        return [];
      },
      () => undefined,
      (entries) => void order.push(`ending ${[...callIdsOf(entries)].join()}`),
    );
    await store.finish({ id: "r" }, { result: { value: { entries: [bashCall("t1", LINE)] } } } as never);
    expect(order).toEqual(["ending t1", "take"]);
  });

  it("is folded in when the record settles, and what it could not place is kept for the next", async () => {
    const finished: unknown[] = [];
    const inner = { append: (s: { id: string }) => ({ id: s.id }), finish: (_ref: unknown, settled: unknown) => void finished.push(settled) } as unknown as RecordStore;
    let waiting: JsonValue[] = [call, result, approvalCallEntries("approve_2", "t9", { tool: "shell" }, 5).record];
    const store = withHostCalls(
      inner,
      () => {
        const out = waiting;
        waiting = [];
        return out;
      },
      (left) => (waiting = [...left, ...waiting]),
    );
    await store.finish({ id: "r" }, { result: { value: { entries: [bashCall("t1", LINE), bashResult("t1")] } } } as never);
    const settled = finished[0] as { result: { value: { entries: JsonValue[] } } };
    expect(settled.result.value.entries).toHaveLength(4);
    expect(waiting).toHaveLength(1);
  });
});

describe("the one approval prompt, asked by a function", () => {
  it("parks on the same hub the policy does, says who asked, and answers the word", async () => {
    const asked: Array<{ asker?: string; command?: string; reason?: string }> = [];
    const answered: string[] = [];
    const hub = new ApprovalHub({ onRequest: (r) => asked.push(r), onResolved: (_id, decision, by) => answered.push(`${decision.decision} by ${by}`) });
    const pending = hub.askFor(
      { tool: "shell", subject: "git push", function: "smart", input: { command: "git push origin main" }, line: "git push origin main" },
      { taskId: "t1", prompt: "smart is unsure — allow this?" },
    );
    expect(asked).toEqual([expect.objectContaining({ asker: "smart", command: "git push origin main", reason: "smart is unsure — allow this?" })]);
    hub.decide(hub.list()[0]!.requestId, "allow");
    expect(await pending).toBe("allow");
    // Nobody answered this one: the app closed under it, and the record says so.
    const later = hub.askFor({ tool: "shell", subject: "shell", function: "smart", input: { command: "ls" } }, { taskId: "t1" });
    hub.denyAll();
    expect(await later).toBe("deny");
    expect(answered).toEqual(["allow by person", "deny by closed"]);
  });

  it("is let go of as abandoned when the call that asked ends without it — and only once", async () => {
    const answered: string[] = [];
    const hub = new ApprovalHub({ onRequest: () => undefined, onResolved: (_id, decision, by) => answered.push(`${decision.decision} by ${by}`) });
    const pending = hub.askFor({ tool: "shell", subject: "shell", function: "smart", input: { command: "Get-Content a.jsonl" } }, { taskId: "t1", prompt: "smart is unsure" });
    const { requestId } = hub.list()[0]!;
    expect(hub.abandon(requestId)).toBe(true);
    expect(await pending).toBe("deny");
    expect(hub.list()).toEqual([]);
    expect(hub.abandon(requestId)).toBe(false);
    expect(answered).toEqual(["deny by abandoned"]);
    const words = approvalResultEntries("approve_1", "t1", { decision: "deny", scope: "once", by: "abandoned", waitedMs: 288_000 }, 2).record;
    expect(words).toMatchObject({ content: [{ content: "not answered: the call ended without it", data: { by: "abandoned" } }] });
  });
});

describe("a permission function asked about the call — `check_permission` (option B, 2026-10-24)", () => {
  it("is a call the call made, with what the function came to as its result's data — and never replayed to a model", () => {
    const call = checkCallEntries("check_1", "t1", { function: "smart", tool: "shell", subject: "shell", command: LINE, part: "git fetch origin --quiet" }, 1000);
    const unsure = checkResultEntries("check_1", "t1", { verdict: "unsure", reason: "pushes are irreversible", tookMs: 11_000 }, 12_000);
    expect(call.record).toMatchObject({ role: "assistant", calledBy: "t1", content: [{ type: "tool_use", id: "check_1", name: "check_permission", input: { function: "smart", tool: "shell", part: "git fetch origin --quiet" } }] });
    expect(unsure.record).toMatchObject({ role: "user", calledBy: "t1", content: [{ type: "tool_result", tool_use_id: "check_1", content: "unsure: put to the person", data: { verdict: "unsure", reason: "pushes are irreversible", tookMs: 11_000 } }] });
    expect(checkResultEntries("c", "t1", { verdict: "failed", reason: "the judge failed", tookMs: 1 }, 2).record).toMatchObject({ content: [{ content: "could not decide: the judge failed" }] });
    // Folded in right after the call it is about, before the approval it led to, and asked of nobody again.
    const approval = approvalCallEntries("approve_1", "t1", { tool: "shell", command: LINE, asker: "smart" }, 12_500).record;
    const merged = mergeHostCalls([bashCall("t1", LINE), bashResult("t1")], [call.record, unsure.record, approval]);
    expect(merged.entries.map((e) => (e as { content: Array<{ id?: string; tool_use_id?: string }> }).content[0]!.id ?? (e as { content: Array<{ tool_use_id?: string }> }).content[0]!.tool_use_id)).toEqual(["t1", "check_1", "check_1", "approve_1", "t1"]);
    expect(unansweredAsksOf([bashCall("t1", LINE), call.record])).toEqual([]);
    expect(messagesOfRecord({ value: { entries: merged.entries } } as JsonValue)).toHaveLength(2);
  });
});

describe("the calls an entry ends", () => {
  it("are the ids its tool results answer, streamed or recorded — and none for a call or a text", () => {
    const streamedResult = { kind: "message", role: "user", content: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "MCP server \"dai\" tool \"shell\" sent no response or progress for 300s; aborting." }] } } as JsonValue;
    expect(endedCallsOf(streamedResult)).toEqual(["t1"]);
    expect(endedCallsOf(bashResult("t2"))).toEqual(["t2"]);
    expect(endedCallsOf(bashCall("t3", "ls"))).toEqual([]);
    expect(endedCallsOf({ kind: "message", role: "assistant", content: "done" } as JsonValue)).toEqual([]);
    expect(endedCallsOf(undefined)).toEqual([]);
  });
});

describe("a question a cut record was left asking", () => {
  const caller = bashCall("t1", LINE);
  const call = approvalCallEntries("approve_1", "t1", { tool: "shell", command: LINE, parts: { line: LINE } as never }, 1000).record;

  it("is an approve_tool_call with no result, matched again by the input of the call that asked", () => {
    const [ask] = unansweredAsksOf([caller, call]);
    expect(ask).toMatchObject({ kind: "approval", callId: "approve_1", calledBy: "t1", request: { tool: "shell", command: LINE }, toolInput: { command: LINE }, at: 1000 });
  });

  it("is not one once it has a result — any result, a stop's included", () => {
    const stopped = approvalResultEntries("approve_1", "t1", { decision: "deny", scope: "once", by: "stopped", waitedMs: 5 }, 2000).record;
    expect(unansweredAsksOf([caller, call, stopped])).toEqual([]);
  });

  it("carries the tool's own input when the call that asked is not in the record beside it", () => {
    const alone = approvalCallEntries("approve_2", undefined, { tool: "write_file", input: { path: "a.txt" } }, 5).record;
    expect(unansweredAsksOf([alone])).toMatchObject([{ kind: "approval", callId: "approve_2", toolInput: { path: "a.txt" } }]);
  });

  it("is the agent's own AskUserQuestion with no result — of the main conversation, not a subagent's", () => {
    const asked = (id: string, sidechain?: object): JsonValue =>
      ({ kind: "message", role: "assistant", ...(sidechain ? { sidechain } : {}), content: [{ type: "tool_use", id, name: "AskUserQuestion", input: { questions: [{ question: "Which?", options: [] }] } }] }) as JsonValue;
    const asks = unansweredAsksOf([asked("q1"), asked("q2", { id: "c", parentToolUseId: "c" })]);
    expect(asks).toEqual([{ kind: "question", toolUseId: "q1", input: { questions: [{ question: "Which?", options: [] }] } }]);
    const answered = questionResultEntries("q1", { answers: { "Which?": "this" } }, 3).record;
    expect(unansweredAsksOf([asked("q1"), answered])).toEqual([]);
    expect(answered).toMatchObject({ role: "user", provider: "jaira", content: [{ type: "tool_result", tool_use_id: "q1", content: "The person answered:\nWhich? → this", data: { by: "person" } }] });
  });

  it("is answered as stopped right after the agent's call when the run stops — a result the host gave the model's own call", () => {
    const asked = { kind: "message", role: "assistant", content: [{ type: "tool_use", id: "q1", name: "AskUserQuestion", input: {} }] } as JsonValue;
    const stopped = questionResultEntries("q1", { stopped: true }, 9).record;
    const merged = mergeHostCalls([asked, bashCall("t2", "ls")], [stopped]);
    expect(merged.entries).toEqual([asked, stopped, bashCall("t2", "ls")]);
    expect(merged.left).toEqual([]);
  });
});

describe("what the person answered for this run, read back from the record", () => {
  it("is each answer the person gave with widths to remember, with the parts its call carried", () => {
    const parts = { line: "git push", parts: [] } as never;
    const call = approvalCallEntries("approve_1", "t1", { tool: "shell", command: "git push", parts }, 1).record;
    const remembered = approvalResultEntries("approve_1", "t1", { decision: "allow", scope: "workflow-run", remember: ["git"], by: "person", waitedMs: 1 }, 2).record;
    const once = approvalCallEntries("approve_2", "t2", { tool: "shell", command: "ls", parts }, 3).record;
    const onceAnswer = approvalResultEntries("approve_2", "t2", { decision: "allow", scope: "once", by: "person", waitedMs: 1 }, 4).record;
    expect(rememberedAnswersOf([call, remembered, once, onceAnswer])).toEqual([{ parts, decision: "allow", remember: ["git"], at: 2 }]);
  });

  it("is each ROW answered past its call, as the one part it was about — a deny as well as an allow, at its place", () => {
    const part = (subject: string, widths: string[], within?: number, at?: string): object => ({ span: { start: 0, end: 1 }, matched: [], text: subject, kind: "command", subject, verdict: "asks", decidedBy: { source: "permissionSet", reason: "" }, widths, ...(within !== undefined ? { within } : {}), ...(at !== undefined ? { where: { kind: "path", at, widths: [{ width: "folder", place: at }] } } : {}) });
    const parts = { line: "npm run build", dialect: "posix", verdict: "asks", parts: [part("runner:npm", ["runner:npm"]), part("npm run build", ["npm run build", "npm"], 0, "packages"), part("script", ["script"], 1)] } as never;
    const call = approvalCallEntries("approve_1", "t1", { tool: "shell", command: "npm run build", parts }, 1).record;
    const rows = [
      { part: 0, decision: "allow" as const, reach: "once" as const },
      { part: 1, decision: "allow" as const, reach: "run" as const, width: "npm", place: "packages" },
      { part: 2, decision: "deny" as const, reach: "add" as const, layer: "project/build-safe", addTo: "project" as const },
    ];
    const answered = approvalResultEntries("approve_1", "t1", { decision: "deny", scope: "workflow-run", answers: rows, by: "person", waitedMs: 1 }, 2).record;
    const read = rememberedAnswersOf([call, answered]);
    // The once row is not remembered; each other row alone, judged under nothing (`within` dropped).
    expect(read.map((r) => [(r.parts as unknown as { parts: Array<{ subject: string; within?: number }> }).parts, r.decision, r.lines, r.at])).toEqual([
      [[{ ...(part("npm run build", ["npm run build", "npm"], undefined, "packages") as object) }], "allow", { npm: { packages: "allow" } }, 2],
      [[{ ...(part("script", ["script"]) as object) }], "deny", { script: { "**": "deny" } }, 2],
    ]);
    // And the hub remembers them again as the person left them.
    const hub = new ApprovalHub();
    hub.rememberAgain("t1", read as never);
    expect(hub.grants("t1").list()).toEqual({ "npm @ packages": "allow", script: "deny" });
    // What was let go of after it was given stays let go of; what was given since does not.
    const after = new ApprovalHub();
    after.rememberAgain("t1", read, { keys: { script: 3, "npm @ packages": 1 } });
    expect(after.grants("t1").list()).toEqual({ "npm @ packages": "allow" });
    const none = new ApprovalHub();
    none.rememberAgain("t1", read, { all: 2 });
    expect(none.grants("t1").list()).toEqual({});
  });
});

describe("rows answered one by one, at the hub", () => {
  it("remembers each row that reaches past its call as its own part, and answers upstream once", async () => {
    const parts = {
      line: "git commit -m x && terraform plan && ls",
      dialect: "posix",
      verdict: "asks",
      parts: [
        { span: { start: 0, end: 15 }, matched: [], text: "git commit -m x", kind: "command", subject: "git commit", verdict: "asks", decidedBy: { source: "permissionSet", reason: "" }, widths: ["git commit", "git"] },
        { span: { start: 19, end: 33 }, matched: [], text: "terraform plan", kind: "command", subject: "terraform plan", verdict: "asks", decidedBy: { source: "permissionSet", reason: "" }, widths: ["terraform plan", "terraform"] },
        { span: { start: 37, end: 39 }, matched: [], text: "ls", kind: "tool", subject: "glob", verdict: "asks", decidedBy: { source: "permissionSet", reason: "" }, widths: ["ls"] },
      ],
    };
    const seen: unknown[] = [];
    const hub = new ApprovalHub({ onRequest: () => undefined, onResolved: (_id, decision, _by, reach) => seen.push([decision, reach]) });
    const input = { command: parts.line };
    const asked = (hub as unknown as { hold: (r: object) => Promise<unknown> }).hold({ requestId: "r1", tool: "shell", command: parts.line, parts, input, sessionId: "s", taskId: "t1", at: 0 });
    const rows = [
      { part: 0, decision: "allow" as const, reach: "run" as const, width: "git" },
      { part: 1, decision: "deny" as const, reach: "run" as const },
      { part: 2, decision: "allow" as const, reach: "once" as const },
    ];
    expect(hub.decide("r1", "deny", "workflow-run", undefined, undefined, "person", undefined, rows)).toBe(true);
    await expect(asked).resolves.toEqual({ decision: "deny", scope: "once" });
    expect(hub.grants("t1").list()).toEqual({ git: "allow", "terraform plan": "deny" });
    // The record keeps the rows as the person gave them.
    expect(seen).toEqual([[{ decision: "deny", scope: "once" }, { scope: "workflow-run", answers: rows }]]);
  });
});

/**
 * A message the person sent that joined the turn in flight (2026-11-13): the agent answered it inside
 * the turn, and the record held the answer without the words that asked for it.
 */
describe("a message that joined the turn", () => {
  const said = (text: string, at: number): JsonValue => ({ kind: "message", role: "assistant", content: [{ type: "text", text }], provider: "unknown", timing: { at } }) as JsonValue;
  const turn = [{ kind: "message", role: "user", content: "pineapple?", provider: "unknown" } as JsonValue, said("pineapple", 1000), said("zebra", 3000)];

  it("is placed by its time, before what the agent said after it", () => {
    const merged = mergeHostCalls(turn, [joinedMessageEntries("and zebra?", 2000).record]);
    expect(merged.left).toEqual([]);
    expect(merged.entries.map((e) => (typeof (e as { content: unknown }).content === "string" ? (e as { content: string }).content : JSON.stringify((e as { content: unknown }).content)))).toEqual([
      "pineapple?",
      JSON.stringify([{ type: "text", text: "pineapple" }]),
      "and zebra?",
      JSON.stringify([{ type: "text", text: "zebra" }]),
    ]);
    expect(merged.entries[2]).toMatchObject({ role: "user", joined: true, timing: { at: 2000 } });
  });

  it("is placed by the agent file's stamp where a settled turn has no host clock", () => {
    const stamped = (text: string, ms: number): JsonValue => ({ kind: "message", role: "assistant", content: [{ type: "text", text }], provider: "unknown", timestamp: new Date(ms).toISOString() }) as JsonValue;
    // The prompt's entry is stamped when its record settled, after everything: it is not read.
    const prompt = { kind: "message", role: "user", content: "pineapple?", provider: "unknown", timestamp: new Date(9000).toISOString() } as JsonValue;
    const merged = mergeHostCalls([prompt, stamped("pineapple", 1000), stamped("zebra", 3000)], [joinedMessageEntries("and zebra?", 2000).record]);
    expect(merged.entries.map((e) => (e as { joined?: unknown }).joined === true)).toEqual([false, false, true, false]);
    // Sent before the agent said anything: before the first thing it said.
    expect(mergeHostCalls([prompt, stamped("pineapple", 1000)], [joinedMessageEntries("early", 500).record]).entries.map((e) => (e as { joined?: unknown }).joined === true)).toEqual([false, true, false]);
  });

  it("is placed once when a stopped turn's partial already holds it, and last when nothing came after it", () => {
    const withIt = [...turn, joinedMessageEntries("and zebra?", 2000).record];
    expect(mergeHostCalls(withIt, [joinedMessageEntries("and zebra?", 2000).record]).entries).toHaveLength(4);
    expect(mergeHostCalls(turn, [joinedMessageEntries("one more", 9000).record]).entries.at(-1)).toMatchObject({ content: "one more", joined: true });
  });
});

describe("withHostCalls, around a store that moves records", () => {
  it("says where a record landed when the inner store can — a moved record is otherwise lost to its caller", () => {
    const inner = { append: () => ({ id: "r" }), finish: () => undefined, positionOf: (ref: { id: string }) => ({ id: `branch-of-${ref.id}`, seq: 1 }) };
    expect(withHostCalls(inner as never, () => [], () => undefined).positionOf?.({ id: "r" })).toEqual({ id: "branch-of-r", seq: 1 });
    expect(withHostCalls({ append: () => ({ id: "r" }), finish: () => undefined } as never, () => [], () => undefined).positionOf).toBeUndefined();
  });
});
