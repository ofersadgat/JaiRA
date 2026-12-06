/**
 * Where a program's calls stand in its conversation (`ChatThreadView.calls`, decision 0029).
 *
 * A program conversation is its program's record: every `input()` that took a message, every `llm()`
 * that answered one, every check between them, in the order the journal holds them. The thread a
 * window draws is the part of it the replies' records hold, and a call is placed among it by the
 * journal's order — where the call was DISPATCHED against where each reply's record was — not by
 * either's clock. A wait asks long before it is answered, and its record's times say when the answer
 * came, which put a message under the reply to it (2026-12-06).
 *
 * Pure, so the rules are tested.
 */
import type { ChatCallPlace } from "@jaira/shared";

/** One record of the thread: the turn it begins at, its call's id, and whether it opens with the person's message. */
export interface ThreadRecordAt {
  turn: number;
  recordId: string;
  opensWithMessage: boolean;
}

/** One call the program dispatched: where, whether it is an `input()`, and for one, where it asked. */
export interface DispatchedCall {
  seq: number;
  input: boolean;
  /** An `input()`'s state's first call start: a cut before the message it took (the points' own reading). */
  asked?: number;
}

/**
 * Every dispatched call's place. A record's own call is said by it. A call stands before the first
 * record dispatched after it; past the `input()` whose answer that record opens with — the last one
 * dispatched since the record before — it stands after that message, and that `input()` is said by it.
 * A call after every record has no turn: it happened since.
 */
export function callPlacesOf(records: readonly ThreadRecordAt[], calls: ReadonlyMap<string, DispatchedCall>): Record<string, ChatCallPlace> {
  // The records the journal places, in its order; a fork's shared records are its parent's, not here.
  const placed = records.flatMap((record) => {
    const at = calls.get(record.recordId);
    return at === undefined ? [] : [{ ...record, seq: at.seq }];
  });
  placed.sort((a, b) => a.seq - b.seq);
  const own = new Map(placed.map((record) => [record.recordId, record]));
  /** Per record (by index in `placed`): the `input()` that took the message it opens with. */
  const message = new Map<number, { id: string; seq: number }>();
  for (const [id, call] of calls) {
    if (!call.input) continue;
    const next = firstAfter(placed, call.seq);
    if (next < 0 || !placed[next]!.opensWithMessage) continue;
    const before = next > 0 ? placed[next - 1]!.seq : Number.NEGATIVE_INFINITY;
    if (call.seq <= before) continue;
    const was = message.get(next);
    if (was === undefined || call.seq > was.seq) message.set(next, { id, seq: call.seq });
  }
  const out: Record<string, ChatCallPlace> = {};
  for (const [id, call] of calls) {
    const cut = call.input && call.asked !== undefined ? { seq: call.asked } : {};
    const record = own.get(id);
    if (record !== undefined) {
      out[id] = { turn: record.turn, said: true };
      continue;
    }
    const next = firstAfter(placed, call.seq);
    if (next < 0) {
      out[id] = cut;
      continue;
    }
    const turn = placed[next]!.turn;
    const taken = message.get(next);
    if (taken?.id === id) out[id] = { turn, said: true, ...cut };
    else if (taken !== undefined && call.seq > taken.seq) out[id] = { turn, after: true, ...cut };
    else out[id] = { turn, ...cut };
  }
  return out;
}

/** The index of the first record dispatched after `seq`, or -1. */
function firstAfter(placed: ReadonlyArray<{ seq: number }>, seq: number): number {
  return placed.findIndex((record) => record.seq > seq);
}
