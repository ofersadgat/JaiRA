/**
 * A message drawn as on its way until the conversation holds it (`pendingMessagesOf`).
 *
 * 2026-12-29: a long thread is read from its end, and the message it opened with was looked for only in
 * the part read. The person: "the message … appears below the latest message which doesnt make any
 * sense. It also doesnt have a timestamp".
 */
import { describe, expect, it } from "vitest";
import { threadPart, type ChatThreadView, type SessionTurn } from "@jaira/shared/browser";
import { pendingMessagesOf, threadHolds, unanswered, type SentMessage } from "../src/renderer/chatThreadModel";

/** A conversation whose person speaks at the turns `said` names; the agent works between. */
function conversation(length: number, said: Record<number, string>): ChatThreadView {
  const turns: SessionTurn[] = Array.from({ length }, (_, i): SessionTurn => (said[i] !== undefined ? { role: "user", text: said[i] } : { role: "assistant", text: `work ${i}` }));
  return { taskId: "t", instanceId: "i", points: [], session: { taskId: "t", instanceId: "i", stateId: "s", sessionId: "s", seq: 1, turns } };
}

const opening: SentMessage = { text: "mock it up", from: 0 };

describe("the messages drawn as on their way", () => {
  it("is the one a conversation opened with, until its record is there", () => {
    expect(pendingMessagesOf(null, [], [opening])).toEqual(["mock it up"]);
    expect(pendingMessagesOf(conversation(20, { 0: "mock it up" }), [], [opening])).toEqual([]);
  });

  it("is not the one it opened with once the thread is read from past it", () => {
    const end = threadPart(conversation(900, { 0: "mock it up", 700: "build it" }), { last: 150 });
    expect(end.session.first).toBe(700);
    expect(end.session.turns.some((turn) => turn.text === "mock it up")).toBe(false);
    expect(pendingMessagesOf(end, [], [opening])).toEqual([]);
  });

  it("is not a later one whose reply is longer than the part read", () => {
    const end = threadPart(conversation(1500, { 0: "mock it up", 40: "build it" }), { last: 150 });
    expect(end.session.first).toBe(1350);
    expect(pendingMessagesOf(end, [], [{ text: "build it", from: 40 }])).toEqual([]);
  });

  it("is still one just sent into a long thread", () => {
    const end = threadPart(conversation(900, { 0: "mock it up", 700: "build it" }), { last: 150 });
    expect(pendingMessagesOf(end, [], [opening, { text: "and then", from: 900 }])).toEqual(["and then"]);
  });

  it("supposes nothing above the part read for one sent before any thread was read", () => {
    const end = threadPart(conversation(900, { 0: "mock it up" }), { last: 150 });
    expect(threadHolds(end, { text: "and then", from: Number.POSITIVE_INFINITY })).toBe(false);
  });

  it("says once a message that is both unsent and sent again here", () => {
    const thread = conversation(20, { 0: "mock it up" });
    expect(pendingMessagesOf(thread, ["and then"], [{ text: "and then", from: 20 }])).toEqual(["and then"]);
  });
});

it("is not on its way once a workflow answered it, which no record of a reply will say", () => {
  const sent: SentMessage = { text: "@release/notes x", from: 4, named: 1 };
  expect(unanswered([sent], ["@release/notes x"])).toEqual([sent]);
  expect(unanswered([sent], ["@release/notes x", "@release/notes x"])).toEqual([]);
  expect(unanswered([{ text: "hello", from: 4 }], ["@release/notes x"])).toHaveLength(1);
});
