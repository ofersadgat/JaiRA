/** Who answered a run's calls, as the Outputs tab lists it (`panelViewsModel.ts`, decision 0041). */
import { describe, expect, it } from "vitest";
import type { NamedAnswer, SessionRef } from "@jaira/shared/browser";
import { answeredRowsOf } from "../src/renderer/panelViewsModel";

const call = (named?: NamedAnswer): SessionRef => ({ instanceId: "1", stateId: "s", sessionId: "c", seq: 0, at: 1, ...(named !== undefined ? { named } : {}) });
const coder: NamedAnswer = {
  asked: "coder",
  model: "gpt-5.6-terra",
  from: { model: "coder_gpt", reasoning: "coder_gpt" },
  picks: [{ family: "coder", line: [2], then: "coder_gpt", passed: [{ line: [1], why: "claude-opus-5-5 can't answer here: signed out", cannot: true }] }],
};

describe("who answered", () => {
  it("says nothing of a call that named its model outright", () => {
    expect(answeredRowsOf([call()])).toEqual([]);
  });
  it("gives a name asked the same way twice one row, and says why in order", () => {
    expect(answeredRowsOf([call(coder), call(), call(coder)])).toEqual([
      { asked: "coder", model: "gpt-5.6-terra", calls: 2, why: ["coder, line 1: claude-opus-5-5 can't answer here: signed out", "coder, line 2: coder_gpt", "reasoning from coder_gpt"] },
    ]);
  });
  it("names the workflow where one answered in a model's place", () => {
    expect(answeredRowsOf([call({ asked: "writer", workflow: "release/notes", from: { model: "release_notes" }, picks: [] })])).toEqual([{ asked: "writer", model: "the workflow release/notes", calls: 1, why: [] }]);
  });
  it("keeps apart two calls one name sent to different models", () => {
    expect(answeredRowsOf([call(coder), call({ asked: "coder", model: "claude-opus-5-5", from: {}, picks: [] })]).map((row) => row.model)).toEqual(["gpt-5.6-terra", "claude-opus-5-5"]);
  });
});
