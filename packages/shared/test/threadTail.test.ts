import { describe, expect, it } from "vitest";
import { joinThread, threadPart, threadTail } from "../src/threadTail";
import type { ChatThreadView, SessionTurn } from "../src/view";

/** A conversation: the person says something every `every` turns, the agent works between. */
function conversation(n: number, every = 10): ChatThreadView {
  const turns: SessionTurn[] = Array.from({ length: n }, (_, i): SessionTurn =>
    i % every === 0
      ? { role: "user", text: `message ${i}` }
      : i % 2 === 1
        ? { role: "assistant", parts: [{ type: "tool_use", id: `call-${i}`, name: "Read" }] }
        : { role: "user", parts: [{ type: "tool_result", tool_use_id: `call-${i - 1}`, content: "…" }] },
  );
  return {
    taskId: "t",
    instanceId: "i",
    points: [{ turn: 10, at: "s@1" }],
    forks: [{ turn: 5, left: [] }, { turn: 95, left: [] }],
    session: {
      taskId: "t",
      instanceId: "i",
      stateId: "s",
      sessionId: "s",
      seq: 1,
      turns,
      sidechains: { "call-3": [{ role: "assistant", text: "early agent" }], "call-91": [{ role: "assistant", text: "late agent" }] },
      providerEvents: [{ index: 4, event: { type: "early" } }, { index: 80, event: { type: "before the message at 80" } }, { index: 92, event: { type: "late" } }],
      native: [{ index: 2, line: { type: "early" } }, { index: 80, line: { type: "before the message at 80" } }, { index: 97, line: { type: "late" } }],
      outputs: [{ turn: 3, value: 1 }, { turn: 93, value: 2 }, { callId: "call-91", value: 3 }, { callId: "call-1", value: 4 }],
    },
  };
}

describe("a conversation's end", () => {
  it("starts at the message that begins its last turns, and counts them from the conversation's start", () => {
    const tail = threadTail(conversation(100), 15);
    // 85 is mid-work: back to the message at 80.
    expect(tail.session.first).toBe(80);
    expect(tail.session.turns).toHaveLength(20);
    expect(tail.session.turns[0]).toEqual({ role: "user", text: "message 80" });
  });

  it("keeps only what belongs to the turns it holds — what comes before its first message is the turns' above", () => {
    const tail = threadTail(conversation(100), 15);
    expect(tail.session.providerEvents).toEqual([{ index: 92, event: { type: "late" } }]);
    expect(tail.session.native).toEqual([{ index: 97, line: { type: "late" } }]);
    expect(tail.session.outputs).toEqual([{ turn: 93, value: 2 }, { callId: "call-91", value: 3 }]);
    expect(Object.keys(tail.session.sidechains ?? {})).toEqual(["call-91"]);
    expect(tail.forks).toEqual([{ turn: 95, left: [] }]);
    // What is not by turn stands.
    expect(tail.points).toEqual([{ turn: 10, at: "s@1" }]);
  });

  it("is the whole of a conversation no longer than it", () => {
    const whole = conversation(40);
    expect(threadTail(whole, 40)).toBe(whole);
    expect(threadTail(whole, 100)).toBe(whole);
  });

  it("cuts where it falls when no message is near enough above", () => {
    // One message, at the start: none within 10 turns above 90.
    const tail = threadTail(conversation(100, 1000), 10);
    expect(tail.session.first).toBe(90);
    expect(tail.session.turns).toHaveLength(10);
  });

  it("takes more from an end it already holds", () => {
    const tail = threadTail(threadTail(conversation(100), 25), 15);
    expect(tail.session.first).toBe(80);
  });
});

describe("a conversation in parts", () => {
  it("sends the part above one held, from the message that begins it, up to that one", () => {
    const whole = conversation(100);
    const end = threadTail(whole, 15);
    const above = threadPart(whole, { before: end.session.first, last: 25 });
    // 80 − 25 = 55 is mid-work: back to the message at 50; it stops where the end begins.
    expect(above.session.first).toBe(50);
    expect(above.session.turns).toHaveLength(30);
    // What came before the message at 80 goes with the part above it.
    expect(above.session.providerEvents).toEqual([{ index: 80, event: { type: "before the message at 80" } }]);
    expect(above.forks).toBeUndefined();
  });

  it("sends every turn from one, for an end that has moved past the parts held", () => {
    const part = threadPart(conversation(100), { from: 70 });
    expect(part.session.first).toBe(70);
    expect(part.session.turns).toHaveLength(30);
  });

  it("joins the parts into the conversation they were cut from", () => {
    const whole = conversation(100);
    const end = threadTail(whole, 15);
    const above = threadPart(whole, { before: 80, last: 25 });
    const top = threadPart(whole, { before: 50, last: 100 });
    const joined = joinThread(end, [above, top]);
    expect(joined.session.first).toBeUndefined();
    expect(joined.session.turns).toEqual(whole.session.turns);
    expect(joined.session.providerEvents).toEqual(whole.session.providerEvents);
    expect(joined.session.native).toEqual(whole.session.native);
    expect(joined.session.sidechains).toEqual(whole.session.sidechains);
    expect(joined.forks).toEqual(whole.forks);
  });

  it("leaves out a part that does not meet the one below it, and what is above it", () => {
    const whole = conversation(100);
    const end = threadTail(whole, 15);
    const stray = threadPart(whole, { before: 60, last: 10 });
    const joined = joinThread(end, [stray, threadPart(whole, { before: 50, last: 20 })]);
    expect(joined.session.first).toBe(80);
    expect(joined.session.turns).toHaveLength(20);
  });
});
