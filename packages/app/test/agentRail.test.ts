/**
 * A conversation's agents as lanes (`agentRail.ts`): which wait and which run in the background, where a
 * background agent crosses over (the conversation waits for it) or comes back (its notification), and
 * which gutter column each lane takes, and an agent resumed after it returned.
 */
import { describe, expect, it } from "vitest";
import type { JsonValue } from "@declarative-ai/json";
import { agentIdOf, agentRailOf, columnsOver, gutterOf, laneHueOf, laneXOf, notifiedCallOf, resumedAgentOf, runningCallsOf, trunkXOf, waitedAgentOf } from "../src/renderer/agentRail";
import type { EventEntry, MessageEntry, ToolEntry, TranscriptEntry } from "../src/renderer/transcript";

const tool = (callId: string, name: string, extra: Partial<ToolEntry> = {}): ToolEntry => ({ kind: "tool", name, summary: "", callId, ...extra }) as ToolEntry;
const said = (text: string): MessageEntry => ({ kind: "message", role: "assistant", text }) as MessageEntry;
const launched = (id: string): JsonValue => [{ type: "text", text: `Async agent launched successfully.\nagentId: ${id} (internal ID - do not mention to user.)` }] as unknown as JsonValue;
const agent = (call: string, extra: Partial<ToolEntry> = {}): ToolEntry => tool(call, "Agent", { sidechain: call, args: { description: call }, ...extra });
const notified = (call: string): EventEntry => ({ kind: "event", tone: "plain", text: "system: task_notification", detail: { type: "system", subtype: "task_notification", tool_use_id: call, status: "completed" } });
const waits = (id: string, extra: Record<string, unknown> = {}): ToolEntry => tool(`w_${id}`, "TaskOutput", { args: { task_id: id, block: true, timeout: 600000, ...extra } });

describe("reading the record", () => {
  it("finds the agent id a background call's note names", () => {
    expect(agentIdOf(launched("a3fb691e81b1a7512"))).toBe("a3fb691e81b1a7512");
    expect(agentIdOf("the agent's report")).toBeUndefined();
  });
  it("takes a blocking TaskOutput as waiting, and a non-blocking one as not", () => {
    expect(waitedAgentOf(waits("a1"))).toBe("a1");
    expect(waitedAgentOf(waits("a1", { block: false }))).toBeUndefined();
    expect(waitedAgentOf(tool("x", "TaskOutput", { args: { task_id: "a1" } }))).toBe("a1");
  });
  it("reads the call a task_notification reports", () => {
    expect(notifiedCallOf(notified("c1"))).toBe("c1");
    expect(notifiedCallOf(said("hello"))).toBeUndefined();
  });
});

describe("an agent's lane", () => {
  it("is waited for when its call answered with the agent's report", () => {
    const rail = agentRailOf([said("handing it over"), agent("c1", { result: "done", ok: true })]);
    expect(rail.lanes).toEqual([{ key: "c1", call: "c1", background: false, fork: 1, column: 0 }]);
    expect(rail.columns).toBe(0);
  });

  it("runs in the background from the launch note to its notification", () => {
    const entries: TranscriptEntry[] = [agent("c1", { result: launched("a1") }), said("meanwhile"), notified("c1"), said("it is back")];
    const rail = agentRailOf(entries);
    expect(rail.lanes[0]).toMatchObject({ call: "c1", agentId: "a1", background: true, fork: 0, back: 2, column: 1 });
    expect(rail.marks.get(entries[2]!)).toMatchObject({ mark: "back" });
    expect(rail.columns).toBe(1);
  });

  it("crosses over where the conversation waits for it, and then has no return of its own", () => {
    const entries: TranscriptEntry[] = [agent("c1", { result: launched("a1") }), said("meanwhile"), waits("a1"), notified("c1")];
    const lane = agentRailOf(entries).lanes[0]!;
    expect(lane.cross).toBe(2);
    expect(lane.back).toBeUndefined();
  });

  it("counts a call that asked for the background as background before any answer", () => {
    expect(agentRailOf([agent("c1", { args: { description: "x", run_in_background: true } })], new Set(["c1"])).lanes[0]).toMatchObject({ background: true, column: 1 });
  });

  it("draws no left lane for a background agent the record never saw end, unless it still runs", () => {
    const entries = [agent("c1", { result: launched("a1") }), said("then nothing")];
    expect(agentRailOf(entries).lanes[0]!.column).toBe(0);
    expect(agentRailOf(entries, new Set(["c1"])).lanes[0]!.column).toBe(1);
  });

  it("leaves out the calls a tool made (an approval's own call)", () => {
    expect(agentRailOf([tool("approve_x", "approve_tool_call", { sidechain: "s", calledBy: "c" })]).lanes).toEqual([]);
  });
});

describe("agents started together", () => {
  it("are one batch when one turn started them in a row and waited for them all", () => {
    const rail = agentRailOf([said("splitting it"), agent("c1", { result: "a" }), agent("c2", { result: "b" }), agent("c3", { result: "c" }), said("all three are in")]);
    expect(rail.lanes[0]!.batch).toEqual(["c1", "c2", "c3"]);
    expect(rail.lanes.slice(1).map((lane) => lane.inBatch)).toEqual(["c1", "c1"]);
  });
  it("are, with a rate limit or a note arriving between the calls", () => {
    const limit: EventEntry = { kind: "event", tone: "warn", text: "rate limit" };
    expect(agentRailOf([agent("c1", { result: "a" }), limit, agent("c2", { result: "b" })]).lanes[0]!.batch).toEqual(["c1", "c2"]);
  });
  it("are not, with anything said between them, or when one ran in the background", () => {
    expect(agentRailOf([agent("c1", { result: "a" }), said("then"), agent("c2", { result: "b" })]).lanes[0]!.batch).toBeUndefined();
    expect(agentRailOf([agent("c1", { result: "a" }), agent("c2", { result: launched("a2") })]).lanes[0]!.batch).toBeUndefined();
  });
});

describe("gutter columns", () => {
  it("gives two agents running at once two columns, and reuses a column once its lane ended", () => {
    const entries: TranscriptEntry[] = [
      agent("c1", { result: launched("a1") }),
      agent("c2", { result: launched("a2") }),
      notified("c1"),
      agent("c3", { result: launched("a3") }),
      notified("c2"),
      notified("c3"),
    ];
    const rail = agentRailOf(entries);
    expect(rail.lanes.map((lane) => lane.column)).toEqual([1, 2, 1]);
    expect(rail.columns).toBe(2);
  });

  it("is as wide at each row as the lanes running past it: wider from a fork, back in on the row after an end", () => {
    const entries: TranscriptEntry[] = [
      said("before any"),
      agent("c1", { result: launched("a1") }),
      agent("c2", { result: launched("a2") }),
      notified("c2"),
      said("only c1 left"),
      notified("c1"),
      said("none left"),
      agent("c3", { result: launched("a3") }),
      said("c3 still going"),
    ];
    const rail = agentRailOf(entries, new Set(["c3"]));
    expect([...entries.keys()].map((i) => columnsOver(rail, i))).toEqual([0, 1, 2, 2, 1, 1, 0, 1, 1]);
    // A stretch takes the widest of its rows.
    expect(columnsOver(rail, 4, 6)).toBe(1);
    expect(columnsOver(rail, 0, 3)).toBe(2);
  });

  it("stays as wide as an outer lane while it runs, though an inner one ended first", () => {
    const entries: TranscriptEntry[] = [agent("c1", { result: launched("a1") }), agent("c2", { result: launched("a2") }), notified("c1"), said("c2 still out"), notified("c2"), said("done")];
    const rail = agentRailOf(entries);
    expect([...entries.keys()].map((i) => columnsOver(rail, i))).toEqual([1, 2, 2, 2, 2, 0]);
  });

  it("keeps the trunk at the gutter's left edge, each lane column 18 right of it", () => {
    expect(gutterOf(0)).toBe(20);
    expect(gutterOf(2)).toBe(56);
    expect(trunkXOf(2)).toBe(9);
    expect(laneXOf(1)).toBe(27);
    expect(laneXOf(2)).toBe(45);
    // Every lane between the trunk and the conversation (which starts past the gutter).
    expect(laneXOf(2)).toBeLessThan(gutterOf(2));
  });
});

describe("an agent resumed after it returned", () => {
  const resumes = (callId: string, to: string, answered = true): ToolEntry =>
    tool(callId, "SendMessage", {
      args: { to, summary: "more", message: "go on" },
      ...(answered ? { result: [{ type: "text", text: `{"success":true,"message":"Resuming agent ${to.slice(0, 7)}","resumedAgentId":"${to}"}` }] as unknown as JsonValue } : {}),
    });

  it("reads the agent a SendMessage resumed, and not a message to a peer", () => {
    expect(resumedAgentOf(resumes("s1", "a1"))).toBe("a1");
    expect(resumedAgentOf(resumes("s1", "a1", false))).toBe("a1");
    expect(resumedAgentOf(tool("s2", "SendMessage", { args: { to: "Another session" }, result: "sent to its inbox" }))).toBeUndefined();
  });

  it("ends its lane where it returned and starts a new one at the call that resumed it", () => {
    const entries: TranscriptEntry[] = [agent("c1", { result: launched("a1") }), notified("c1"), said("one more thing"), resumes("s1", "a1"), said("meanwhile"), notified("c1")];
    const rail = agentRailOf(entries);
    expect(rail.lanes).toHaveLength(2);
    expect(rail.lanes[0]).toMatchObject({ key: "c1", call: "c1", fork: 0, back: 1, next: "s1", column: 1 });
    expect(rail.lanes[1]).toMatchObject({ key: "s1", call: "c1", resumed: 1, background: true, fork: 3, back: 5, column: 1 });
    expect(rail.marks.get(entries[3]!)).toMatchObject({ mark: "fork", lane: { key: "s1" } });
    expect(rail.marks.get(entries[5]!)).toMatchObject({ mark: "back", lane: { key: "s1" } });
  });

  it("resumes an agent the conversation waited for, by the id its report named", () => {
    const report = [{ type: "text", text: "all done\nagentId: a9 (use SendMessage with to: 'a9')" }] as unknown as JsonValue;
    const rail = agentRailOf([agent("c1", { result: report }), said("now"), resumes("s1", "a9")], new Set(["s1"]));
    expect(rail.lanes.map((lane) => [lane.key, lane.background, lane.column])).toEqual([
      ["c1", false, 0],
      ["s1", true, 1],
    ]);
  });

  it("keeps the agent's hue for every run, and gives the next agent the next hue", () => {
    const rail = agentRailOf([agent("c1", { result: launched("a1") }), notified("c1"), resumes("s1", "a1"), agent("c2", { result: launched("a2") })]);
    expect(laneHueOf(rail, "c1")).toBe(laneHueOf(agentRailOf([agent("c1", { result: launched("a1") })]), "c1"));
    const unresumed = agentRailOf([agent("c1", { result: launched("a1") }), notified("c1"), agent("c2", { result: launched("a2") })]);
    expect(laneHueOf(rail, "c2")).toBe(laneHueOf(unresumed, "c2"));
  });

  it("never runs an earlier run on to the foot, though the conversation is still being written", () => {
    const entries: TranscriptEntry[] = [agent("c1", { result: launched("a1") }), resumes("s1", "a1")];
    const rail = agentRailOf(entries, runningCallsOf(entries, new Set(), true));
    expect(rail.lanes[0]!.column).toBe(0);
    expect(rail.lanes[1]!.column).toBe(1);
  });
});
