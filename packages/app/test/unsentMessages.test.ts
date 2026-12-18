/**
 * A message that never reached its conversation (`ChatThreadView.unsent`).
 *
 * 2026-11-12: a chat's opening message went to a signed-out CLI, the call failed before it landed in the
 * conversation, and the thread — which is only the records that landed — drew nothing: no message, no
 * failure. The person: "i sent a message and no error showed up on screen".
 */
import { describe, expect, it } from "vitest";
import type { RecordedCall } from "@jaira/persistence";
import { AppService } from "@jaira/service";
import type { ChatUnsent } from "@jaira/shared";
import { unsentErrorOf, unsentShownOf, unsentText, withoutUnsentTurns } from "../src/renderer/chatThreadModel";
import type { TranscriptEntry } from "../src/renderer/transcript";

const prompt = (id: string, status: string, user: string, extra: Partial<RecordedCall> = {}): RecordedCall => ({
  recordId: id,
  status,
  request: { kind: "prompt", user, config: { model: "claude-cli/default" } },
  ...extra,
});
const WHY = "Claude (cli) is signed out. Sign in to it (Settings → Connections → Agents), then send again.";

describe("the messages that never reached a conversation", () => {
  it("is the opening message whose call failed before anything landed, with why", () => {
    const records = [prompt("a", "failed", "make 16 mockups", { error: { classification: "permanent", reason: WHY }, endedAt: 5 })];
    expect(AppService.unsentOf(records, new Set())).toEqual([{ id: "a", message: "make 16 mockups", reason: WHY, model: "claude-cli/default", at: 5 }]);
  });

  it("is only what failed AFTER the last message that landed — one answered since is history the thread tells", () => {
    const records = [
      prompt("a", "failed", "first try", { error: { reason: WHY } }),
      prompt("b", "succeeded", "first try"),
      prompt("c", "failed", "and then", { error: { reason: WHY } }),
    ];
    expect(AppService.unsentOf(records, new Set(["b"])).map((u) => u.message)).toEqual(["and then"]);
  });

  it("leaves out what is not a message: a gate, an empty prompt, a call that is still going or was stopped", () => {
    const records: RecordedCall[] = [
      { recordId: "g", status: "failed", request: { kind: "gate" } },
      prompt("e", "failed", "  "),
      prompt("r", "running", "still going"),
      prompt("s", "interrupted", "stopped"),
      // Interrupted while it ran (decision 0033 §6): it reached the agent, which was stopped.
      prompt("i", "failed", "left: both", { error: { classification: "canceled", reason: "interrupted", interrupted: {} } }),
    ];
    expect(AppService.unsentOf(records, new Set())).toEqual([]);
  });

  it("says something even when the failure gave no reason", () => {
    expect(AppService.unsentOf([prompt("a", "failed", "hello")], new Set())[0]!.reason).toBe("the call failed before it reached the agent");
  });

  it("is said under the thread as not sent, with the reason", () => {
    expect(unsentText(WHY)).toBe(`Not sent — ${WHY}`);
  });

  it("says which were refused for a sign-in — the ones sent again when that sign-in works again", () => {
    const refused = { classification: "permanent", reason: "claude-cli: Failed to authenticate: OAuth session expired", code: "authentication_failed" };
    const records = [prompt("a", "failed", "make 16 mockups", { error: refused, endedAt: 5 }), prompt("b", "failed", "and then", { error: { reason: "no model" } })];
    expect(AppService.unsentOf(records, new Set()).map((u) => u.signIn)).toEqual([true, undefined]);
  });

  it("is the message the thread ends on too, where its call failed with nothing said back — with its turn", () => {
    const records = [prompt("a", "succeeded", "one"), prompt("b", "failed", "two", { error: { reason: "the model is overloaded" }, endedAt: 9 })];
    // Both landed in the thread; the second is where it ends, and was not answered.
    expect(AppService.unsentOf(records, new Set(["a", "b"]), { recordId: "b", turn: 2 })).toEqual([
      { id: "b", message: "two", reason: "the model is overloaded", model: "claude-cli/default", at: 9, turn: 2 },
    ]);
    // Stopped by the person there: it reached the agent, and is no message unsent.
    const stopped = [prompt("a", "failed", "one", { error: { reason: "interrupted", interrupted: {} } })];
    expect(AppService.unsentOf(stopped, new Set(["a"]), { recordId: "a", turn: 0 })).toEqual([]);
  });

  it("is drawn under the thread as not sent — not while a message is being taken, sent again, or held for the allowance", () => {
    const held: ChatUnsent = { id: "b", message: "two", reason: "overloaded", turn: 2 };
    const never: ChatUnsent = { id: "c", message: "three", reason: WHY };
    expect(unsentShownOf([held, never], false, [], [])).toEqual([held, never]);
    expect(unsentShownOf([held, never], true, [], [])).toEqual([]);
    expect(unsentShownOf([held, never], false, ["b"], [])).toEqual([never]);
    // Refused for the allowance: its own line says when it is tried again.
    expect(unsentShownOf([held, never], false, [], ["two"])).toEqual([never]);
    expect(unsentShownOf(undefined, false, [], [])).toEqual([]);
  });

  it("is said once: the turn that holds it is not drawn above its not-sent bubble", () => {
    const entries: TranscriptEntry[] = [
      { kind: "message", role: "user", text: "one", turn: 0 },
      { kind: "message", role: "assistant", text: "first answer", turn: 1 },
      { kind: "message", role: "user", text: "two", turn: 2 },
    ];
    expect(withoutUnsentTurns(entries, [{ id: "b", message: "two", reason: "overloaded", turn: 2 }]).map((e) => (e.kind === "message" ? e.text : e.kind))).toEqual(["one", "first answer"]);
    // One the conversation never held has no turn to leave out, and nothing unsent changes nothing.
    expect(withoutUnsentTurns(entries, [{ id: "c", message: "three", reason: WHY }])).toBe(entries);
    expect(withoutUnsentTurns(entries, [])).toBe(entries);
  });

  it("is not said over a reply being made: the message is being answered after all (2026-12-18)", () => {
    expect(unsentErrorOf({ reason: WHY }, false)).toBe(`Not sent — ${WHY}`);
    expect(unsentErrorOf({ reason: WHY }, true)).toBeNull();
    expect(unsentErrorOf(undefined, false)).toBeNull();
  });
});
