/**
 * A conversation in parts (`chat:thread` with `last`, `before`, `from`): what a window draws first, and
 * what it asks for as it is read up.
 *
 * A window draws a thread from its end, a block at a time, and loads more above as the reader scrolls
 * up (`chat/earlier.ts`); a long conversation sent whole was most of what opening it took — 14.5 MB
 * for 352 blocks, three seconds before anything drew (2026-12-01). So it is sent from its end, and each
 * part above it once, as it is read up to.
 */
import type { JsonValue } from "@declarative-ai/json";
import type { ChatThreadView, SessionTurn } from "./view";

/**
 * Which part of a conversation: its turns from `from`, or about `last` of them before `before` (the end
 * when absent) — from the message the person sent that begins them, so no stretch of work is cut in two,
 * looked for up to `last` turns further back, else cut where it falls.
 */
export interface ThreadPart {
  last?: number | undefined;
  before?: number | undefined;
  from?: number | undefined;
}

/**
 * `view`, holding only `part` of its turns. What is kept counts turns as the whole conversation does
 * (`SessionView.first`); what belongs to the turns left out — their events and native lines, outputs,
 * agents' conversations, the forks — goes with them. An event or native line at a part's first turn
 * comes before the message it begins at, so it closes the part above and goes with that: sent with the
 * part below, it stood over the message alone, then moved up into the block above when that arrived, and
 * the view lost it. Whole when the part is all of it.
 */
export function threadPart(view: ChatThreadView, part: ThreadPart): ChatThreadView {
  const session = view.session;
  const turns = session.turns;
  const base = session.first ?? 0;
  const total = base + turns.length;
  const end = Math.min(total, Math.max(base, part.before ?? total));
  let first: number;
  if (part.from !== undefined) first = Math.max(base, Math.min(end, part.from));
  else {
    const last = Math.max(1, Math.floor(part.last ?? turns.length));
    const from = Math.max(base, end - last);
    first = from;
    for (let back = 0; first > base && back < last && !isSent(turns[first - base]!); back++) first--;
    if (first > base && !isSent(turns[first - base]!)) first = from;
  }
  if (first <= base && end >= total) return view;
  const kept = turns.slice(first - base, end - base);
  const calls = callsIn(kept);
  // An event or line placed before turn `i` has index `i`; one after the last turn, the turns' count.
  const inPart = (index: number): boolean => (first === 0 ? index >= 0 : index > first) && (end === total || index <= end);
  const { sidechains, providerEvents, native, outputs, ...rest } = session;
  const chains = sidechains === undefined ? undefined : Object.fromEntries(Object.entries(sidechains).filter(([call]) => calls.has(call)));
  const events = providerEvents?.filter((one) => inPart(one.index));
  const lines = native?.filter((one) => inPart(one.index));
  const said = outputs?.filter((one) => (one.turn !== undefined ? one.turn >= first && one.turn < end : one.callId === undefined || calls.has(one.callId)));
  const forks = view.forks?.filter((fork) => fork.turn >= first && fork.turn < end);
  const { forks: _forks, ...thread } = view;
  return {
    ...thread,
    ...(forks !== undefined && forks.length > 0 ? { forks } : {}),
    session: {
      ...rest,
      turns: kept,
      first,
      ...(chains !== undefined && Object.keys(chains).length > 0 ? { sidechains: chains } : {}),
      ...(events !== undefined && events.length > 0 ? { providerEvents: events } : {}),
      ...(lines !== undefined && lines.length > 0 ? { native: lines } : {}),
      ...(said !== undefined && said.length > 0 ? { outputs: said } : {}),
    },
  };
}

/** About its last `last` turns: {@link threadPart} of its end. */
export function threadTail(view: ChatThreadView, last: number): ChatThreadView {
  return threadPart(view, { last });
}

/**
 * A thread held in parts, made one again: `end` (the part with the conversation's end) under the parts
 * `above` it, nearest first, each ending where the one below it begins. From the first that does not meet
 * the one below, the rest are left out.
 */
export function joinThread(end: ChatThreadView, above: readonly ChatThreadView[]): ChatThreadView {
  const parts: ChatThreadView[] = [];
  let next = end.session.first ?? 0;
  for (const part of above) {
    const first = part.session.first ?? 0;
    if (first >= next || first + part.session.turns.length !== next) break;
    parts.unshift(part);
    next = first;
  }
  if (parts.length === 0) return end;
  const all = [...parts, end];
  const sessions = all.map((part) => part.session);
  const chains: Record<string, SessionTurn[]> = Object.assign({}, ...sessions.map((one) => one.sidechains ?? {}));
  const events = sessions.flatMap((one) => one.providerEvents ?? []);
  const lines = sessions.flatMap((one) => one.native ?? []);
  const outputs = sessions.flatMap((one) => one.outputs ?? []);
  const forks = all.flatMap((part) => part.forks ?? []);
  const { sidechains: _chains, providerEvents: _events, native: _native, outputs: _outputs, first: _first, ...rest } = end.session;
  const { forks: _forks, ...thread } = end;
  return {
    ...thread,
    ...(forks.length > 0 ? { forks } : {}),
    session: {
      ...rest,
      turns: sessions.flatMap((one) => one.turns),
      ...(next > 0 ? { first: next } : {}),
      ...(Object.keys(chains).length > 0 ? { sidechains: chains } : {}),
      ...(events.length > 0 ? { providerEvents: events } : {}),
      ...(lines.length > 0 ? { native: lines } : {}),
      ...(outputs.length > 0 ? { outputs } : {}),
    },
  };
}

/** A message the person sent: a user turn with words, not one carrying a tool's results. */
function isSent(turn: SessionTurn): boolean {
  return turn.role === "user" && turn.text !== undefined && turn.text.length > 0;
}

/** The calls made in `turns`, by the provider's id: what their agents' conversations and outputs are keyed by. */
function callsIn(turns: readonly SessionTurn[]): Set<string> {
  const ids = new Set<string>();
  for (const turn of turns) {
    if (!Array.isArray(turn.parts)) continue;
    for (const part of turn.parts as JsonValue[]) {
      if (part === null || typeof part !== "object" || Array.isArray(part)) continue;
      const id = (part as Record<string, JsonValue>)["id"];
      if (typeof id === "string") ids.add(id);
    }
  }
  return ids;
}
