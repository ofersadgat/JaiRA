import { describe, expect, it } from "vitest";
import { LONGEST, runEventOf, trimmed } from "../src/runEvents";

describe("a journal event for the state graph", () => {
  it("keeps only the fields the graph reads", () => {
    const event = { type: "instance.entered", instanceId: "i", stateId: "s", childKey: "k", parentInstanceId: "p", inputs: { a: 1 }, snapshotHash: "h", resolved: { big: true } };
    expect(runEventOf(event)).toEqual({ type: "instance.entered", instanceId: "i", stateId: "s", childKey: "k", parentInstanceId: "p", inputs: { a: 1 } });
  });

  it("cuts a long string short, however deep", () => {
    const long = "x".repeat(LONGEST + 50);
    const cut = trimmed({ history: [{ text: long }] }) as { history: { text: string }[] };
    expect(cut.history[0]?.text).toHaveLength(LONGEST);
    expect(cut.history[0]?.text.endsWith("…")).toBe(true);
  });

  it("keeps an operation's value and a move's target", () => {
    expect(runEventOf({ type: "operation.completed", instanceId: "i", value: "done" })).toEqual({ type: "operation.completed", instanceId: "i", value: "done" });
    expect(runEventOf({ type: "transition.taken", instanceId: "i", to: "goals", index: 0 })).toEqual({ type: "transition.taken", instanceId: "i", to: "goals" });
  });
});
