/**
 * What a record holds besides its messages, split into the two lists a conversation is drawn from.
 * Each event is in one of them: both readers took every event once, and the transcript drew it twice.
 */
import type { JsonValue } from "@declarative-ai/exec";
import { describe, expect, it } from "vitest";
import { TURN_ENDED_EVENT } from "@jaira/shared";
import { endingOf, nativeOf, recordEventsOf, withdrawnOf } from "../src/recordEvents";

const said = (role: string, more: object = {}): object => ({ kind: "message", role, content: "hi", ...more });
const event = (type: string, data?: unknown, more: object = {}): object => ({ kind: "event", provider: "anthropic", event: { type, ...(data !== undefined ? { data } : {}) }, ...more });
const record = (...entries: object[]): JsonValue => ({ value: { entries } }) as unknown as JsonValue;

/** A streamed event keeps the provider's whole line; a session file's line has its type taken off. */
const RETRY = { type: "system", subtype: "api_retry", attempt: 1, uuid: "r1" };
const LIMIT = { type: "rate_limit_event", rate_limit_info: { status: "allowed" }, uuid: "l1" };
const STREAMED = { type: "system", subtype: "compact_boundary", uuid: "b1", compact_metadata: { trigger: "auto" } };
const FILED = { subtype: "compact_boundary", uuid: "b1", compactMetadata: { trigger: "auto" } };

describe("a record's events", () => {
  it("are each in exactly one of the two lists", () => {
    const value = record(
      event("system", RETRY),
      event("rate_limit_event", LIMIT),
      said("assistant"),
      event("attachment", { attachment: { type: "skill_listing" } }, { uuid: "a1" }),
      event("queue-operation", { operation: "enqueue" }),
      event("mode"),
    );
    expect(recordEventsOf(value)).toEqual([
      { index: 0, event: RETRY },
      { index: 0, event: LIMIT },
    ]);
    expect(nativeOf(value)).toEqual([
      { index: 1, line: { type: "attachment", uuid: "a1", attachment: { type: "skill_listing" } } },
      { index: 1, line: { type: "queue-operation", operation: "enqueue" } },
      { index: 1, line: { type: "mode" } },
    ]);
  });

  it("are told once when the stream and the session file both carried one, where the stream had it", () => {
    const value = record(event("system", STREAMED), said("assistant"), event("system", FILED));
    expect(recordEventsOf(value)).toEqual([{ index: 0, event: STREAMED }]);
    expect(nativeOf(value)).toBeUndefined();
  });

  it("keep a system line only the session file has, by its type", () => {
    const value = record(said("assistant"), event("system", FILED));
    expect(recordEventsOf(value)).toEqual([{ index: 1, event: { type: "system", ...FILED } }]);
    expect(nativeOf(value)).toBeUndefined();
  });

  it("are counted among the main thread's messages only", () => {
    const value = record(said("assistant", { sidechain: { id: "t1" } }), event("system", { ...RETRY, uuid: "r2" }, { sidechain: { id: "t1" } }), said("assistant"), event("system", RETRY));
    expect(recordEventsOf(value)).toEqual([{ index: 1, event: RETRY }]);
  });

  it("are nothing for a record without any", () => {
    expect(recordEventsOf(record(said("user")))).toBeUndefined();
    expect(nativeOf(undefined)).toBeUndefined();
  });
});

describe("how a record's turn ended", () => {
  const ending = (finishReason: string, ...entries: object[]): JsonValue | undefined => endingOf({ value: { finishReason, entries } } as unknown as JsonValue);

  it("is said where it stopped before its answer was done", () => {
    for (const reason of ["context-full", "length", "max-turns", "max-budget", "content-filter"]) expect(ending(reason)).toEqual({ type: TURN_ENDED_EVENT, reason });
  });

  it("is nothing for an ordinary ending, a stop somebody asked for, or a reason nobody gave", () => {
    for (const reason of ["stop", "tool-calls", "aborted", "error", "unknown"]) expect(ending(reason)).toBeUndefined();
    expect(endingOf(undefined)).toBeUndefined();
  });

  it("is said once when the provider's own refusal is among the events", () => {
    expect(ending("content-filter", event("system", { type: "system", subtype: "model_refusal_no_fallback" }))).toBeUndefined();
  });
});

it("the messages a fallback took back are known by id", () => {
  expect([...withdrawnOf(record(event("system", { type: "system", subtype: "model_refusal_fallback", retracted_message_uuids: ["a", "b"] })))]).toEqual(["a", "b"]);
  expect(withdrawnOf(record(said("assistant", { uuid: "a" }))).size).toBe(0);
});
