import { describe, expect, it } from "vitest";
import { holdsSentMessage, toldOf, withNamedRuns, withoutNamedRuns, type NamedRunNote } from "../src/index";

const done: NamedRunNote = { task: "t1", workflow: "release/notes", message: "@release/notes x", standing: "done", said: "Line one.\n\nLine two." };

describe("what a conversation is told of the workflows its messages started", () => {
  it("goes after the person's words, and comes off again", () => {
    const sent = withNamedRuns("and for iOS?", [done, { ...done, task: "t2", workflow: "docs/draw", standing: "failed", said: "no key" }]);
    expect(sent.startsWith("and for iOS?\n\n")).toBe(true);
    expect(withoutNamedRuns(sent)).toEqual({ said: "and for iOS?", told: ["release/notes", "docs/draw"] });
    expect(withNamedRuns("plain", [])).toBe("plain");
    expect(withoutNamedRuns("plain")).toEqual({ said: "plain", told: [] });
  });
  it("is told once for each way it stands", () => {
    const sent = withNamedRuns("a", [{ ...done, standing: "running", said: undefined }]);
    expect(toldOf(sent, { ...done, standing: "running" })).toBe(true);
    expect(toldOf(sent, done)).toBe(false);
  });
  it("leaves a sent message the one it was", () => {
    expect(holdsSentMessage(withNamedRuns("and for iOS?", [done]), "and for iOS?")).toBe(true);
    expect(holdsSentMessage(withNamedRuns("and for iOS?", [done]), "and for")).toBe(false);
  });
});
