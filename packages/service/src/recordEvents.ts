/**
 * What a record holds besides its messages, in the two lists a conversation is drawn from
 * (`SessionView.providerEvents` and `SessionView.native`).
 *
 * Each event entry is in exactly ONE of them. Both readers used to take every event entry, so the
 * transcript drew each twice: once as what it says, and once as a bare `system` or `provider event`
 * (228,176 rows for 115,888 events over the person's 908 records, 2026-12-29).
 */
import type { JsonValue } from "@declarative-ai/exec";
import { TURN_ENDED_EVENT } from "@jaira/shared";

interface EventEntry {
  type: string;
  data?: JsonValue;
  uuid?: string;
  timestamp?: string;
}

/** Each of the main chain's event entries, with how many of its messages came before it. */
function* eventsOf(value: JsonValue | undefined): Generator<{ index: number; event: EventEntry }> {
  const entries = (value as { value?: { entries?: unknown } } | undefined)?.value?.entries;
  if (!Array.isArray(entries)) return;
  let index = 0;
  for (const raw of entries) {
    const entry = raw as { kind?: unknown; sidechain?: unknown; event?: { type?: unknown; data?: JsonValue }; uuid?: unknown; timestamp?: unknown } | null;
    if (entry === null || typeof entry !== "object") continue;
    // A subagent's rows belong to its own chain, not to the main thread's count.
    if (entry.sidechain !== undefined) continue;
    if (entry.kind === "message") index += 1;
    else if (entry.kind === "event" && typeof entry.event?.type === "string") {
      yield {
        index,
        event: {
          type: entry.event.type,
          ...(entry.event.data !== undefined ? { data: entry.event.data } : {}),
          ...(typeof entry.uuid === "string" ? { uuid: entry.uuid } : {}),
          ...(typeof entry.timestamp === "string" ? { timestamp: entry.timestamp } : {}),
        },
      };
    }
  }
}

/** The finish reasons that mean a turn stopped before its answer was done. Any other adds nothing. */
const STOPPED_EARLY: ReadonlySet<string> = new Set(["context-full", "length", "max-turns", "max-budget", "content-filter"]);

/**
 * The event that says why a record's turn stopped early (`TURN_ENDED_EVENT`), from the finish reason its
 * call settled with — nothing, for a turn that ended as turns do.
 */
export function endingOf(value: JsonValue | undefined): JsonValue | undefined {
  const reason = (value as { value?: { finishReason?: unknown } } | undefined)?.value?.finishReason;
  if (typeof reason !== "string" || !STOPPED_EARLY.has(reason)) return undefined;
  // The refusal's own line, with the provider's explanation, is already among the record's events.
  if (reason === "content-filter") for (const { event } of eventsOf(value)) if (fieldsOf(event)?.["subtype"] === "model_refusal_no_fallback") return undefined;
  return { type: TURN_ENDED_EVENT, reason };
}

/** The messages the provider took back (`model_refusal_fallback`), by the ids their entries carry. */
export function withdrawnOf(value: JsonValue | undefined): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const { event } of eventsOf(value)) {
    const gone = fieldsOf(event)?.["retracted_message_uuids"];
    if (Array.isArray(gone)) for (const id of gone) if (typeof id === "string") ids.add(id);
  }
  return ids;
}

/** An event's fields, when it has any. */
function fieldsOf(event: EventEntry): Record<string, JsonValue> | undefined {
  const { data } = event;
  return data !== null && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, JsonValue>) : undefined;
}

/**
 * Whether an event is the provider's rather than a line of the agent's session file.
 *
 * A streamed event keeps the provider's whole line as its data, `type` included; a session file's line
 * has its `type` taken off the data at capture (`nativeCapture.ts`), which is what tells them apart. A
 * `system` line of the file is the exception: it is the same vocabulary as the stream's (a compaction
 * is said in both), so it is read with them.
 */
function isProviderEvent(event: EventEntry): boolean {
  return event.type === "system" || typeof fieldsOf(event)?.["type"] === "string";
}

/**
 * The record's provider events, each pinned to how many of the record's turns preceded it.
 *
 * The pin is COMPUTED rather than stored: the events are entries, sitting where they happened, so the
 * index is just how many message entries came before. An event the stream and the session file both
 * carried is told once, where the stream had it: they give it the same `uuid`.
 */
export function recordEventsOf(value: JsonValue | undefined): Array<{ index: number; event: JsonValue }> | undefined {
  const out: Array<{ index: number; event: JsonValue }> = [];
  const told = new Set<string>();
  for (const { index, event } of eventsOf(value)) {
    if (event.data === undefined || !isProviderEvent(event)) continue;
    const fields = fieldsOf(event);
    const uuid = fields?.["uuid"] ?? event.uuid;
    if (typeof uuid === "string") {
      if (told.has(uuid)) continue;
      told.add(uuid);
    }
    out.push({ index, event: fields === undefined ? event.data : ({ type: event.type, ...(event.uuid !== undefined ? { uuid: event.uuid } : {}), ...fields } as JsonValue) });
  }
  return out.length > 0 ? out : undefined;
}

/**
 * The agent's captured session facts, as the transcript reads them: the lines of its session file that
 * are not messages and that the stream never carried (its context injections, its queue, its own name
 * for the conversation), in order. `index` counts the main chain's messages before each.
 */
export function nativeOf(value: JsonValue | undefined): Array<{ index: number; line: JsonValue }> | undefined {
  const out: Array<{ index: number; line: JsonValue }> = [];
  for (const { index, event } of eventsOf(value)) {
    if (event.data !== undefined && isProviderEvent(event)) continue;
    // Rebuilt in the shape the reader knows: the event's own type at the top, its fields beside it.
    const { type, uuid, timestamp } = event;
    out.push({ index, line: { type, ...(uuid !== undefined ? { uuid } : {}), ...(timestamp !== undefined ? { timestamp } : {}), ...fieldsOf(event) } as JsonValue });
  }
  return out.length > 0 ? out : undefined;
}
