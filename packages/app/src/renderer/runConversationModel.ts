/**
 * What a run's CONVERSATION derives beside its bands — the call a settled gate is drawn from and the
 * request rebuilt from it, a `notify` call read as the line it told you, what one conversation cost, the
 * states an armed rewind deletes said as a list, a rewind armed from an entered row, and how full a
 * conversation was after its last answer and has been in all. Nothing here draws: `RunTranscript.tsx`
 * and `RunActivity.tsx` (`packages/universal/src/components/panel`) and `run/RunConversation.tsx` do.
 */
import type { JsonValue } from "@declarative-ai/json";
import { GET_UI_SUBMIT_VALUE, uiComponentNameOf, compactionOfEvent, contextDropped, isComponentName, parseComponentConfig, readCall, type ContextReading, type InstanceNode, type OperationRecordView, type PendingInteraction, type ReadCall, type SessionRef, type SessionView } from "@jaira/shared/browser";
import type { BandNote } from "./sessionBands";
import type { ToolEntry } from "./transcript";
import { cutNameOf } from "./sessionRows";
import { surfaceKindOf } from "./stateSurfaceModel";

/**
 * An events automation's `notify` call, settled: what it told the person, and what about — the
 * notice the inbox strip showed. One line, because it asked nothing and answered nothing: the call's
 * answer is `{ text, event? }`, the event in a line (`eventSummary`). A failed `notify` is not a told line.
 */
export function toldOf(call: ReadCall): { text: string; about?: string } | undefined {
  if (call.name !== "notify" || call.error !== undefined || call.status !== "completed") return undefined;
  const result = call.result !== null && typeof call.result === "object" && !Array.isArray(call.result) ? (call.result as Record<string, JsonValue>) : {};
  const text = typeof result["text"] === "string" ? result["text"] : undefined;
  if (text === undefined) return undefined;
  return { text, ...(typeof result["event"] === "string" ? { about: result["event"] } : {}) };
}

/** The calls a state dispatched, joined to what they ran — a call whose record was pruned is dropped. */
export function callsOf(node: InstanceNode, records: Record<string, OperationRecordView>): ReadCall[] {
  return (node.calls ?? [])
    .map((call) => records[call.operationId])
    .filter((row): row is OperationRecordView => row !== undefined)
    .map(readCall);
}

/**
 * The function call a settled `asked` state made, when its record is still there.
 *
 * Settled means the operation is no longer running, or the instance was cut from under it — a
 * cancel leaves `operation.status` at `running` (nothing ever completes it), so the instance's own
 * status has to be read too; see `headerToneOf` for the same rule. `asking` is the live gate being
 * hosted right now, which is never settled however the node reads.
 *
 * `undefined` when the record has been pruned, and then the panel falls back to the call listing:
 * a gate cannot be drawn from a call nothing remembers.
 */
export function settledGateCallOf(node: InstanceNode, records: Record<string, OperationRecordView>, asking: boolean): ReadCall | undefined {
  if (asking || surfaceKindOf(node) !== "asked") return undefined;
  const operation = node.operation;
  if (operation === undefined) return undefined;
  const cut = node.status === "canceled" || node.status === "failed" || node.status === "timeout";
  if (operation.status === "running" && !cut) return undefined;
  const calls = callsOf(node, records);
  return calls.filter((call) => call.ref !== undefined || call.kind === "function").at(-1) ?? calls.at(-1);
}

/**
 * The request a settled gate is drawn from, rebuilt from its record.
 *
 * Everything `GateSurface` reads is on the call: the component is the function it called, the
 * inputs are the arguments it was called with (a component's authored surface IS its args — see
 * `withContract` in main), and the contract is parsed from those the way main parses it for a live
 * gate. What the record does not carry is which project parked it, spelled here as the empty
 * project, which `GateSurface` reads as "the focused one".
 */
export function settledGateOf(call: ReadCall, node: Pick<InstanceNode, "instanceId">, taskId: string | undefined, project: string | undefined): PendingInteraction {
  return settledGate(call.name ?? call.ref ?? "function", call.args, node.instanceId, taskId, project);
}

/**
 * A call row's question, once it is answered: what {@link settledGateOf} is to a state, for the row a
 * program's own call has in its conversation. `undefined` for a call that asked nothing, one still
 * waiting or that failed, and one whose arguments no longer read as the question they were.
 */
export function answeredGateOf(entry: ToolEntry, taskId: string | undefined, project: string | undefined): { pending: PendingInteraction; value: JsonValue } | undefined {
  const component = entry.fn ?? entry.name;
  const { args, result } = entry;
  if (!isComponentName(component) || result === undefined || entry.ok === false || args === null || typeof args !== "object" || Array.isArray(args)) return undefined;
  const pending = settledGate(component, args as Record<string, JsonValue>, entry.callId ?? "", taskId, project);
  return pending.configError === undefined ? { pending, value: result } : undefined;
}

function settledGate(component: string, args: Record<string, JsonValue>, id: string, taskId: string | undefined, project: string | undefined): PendingInteraction {
  // A UI function's question (decision 0035): the COMPONENT it drew, with the props it was given —
  // what the call's arguments name — and never `get_ui_submit_value` itself, which draws nothing.
  const asked = uiComponentNameOf(args["component"]);
  if (component === GET_UI_SUBMIT_VALUE && asked !== undefined) {
    const props = args["props"];
    return {
      requestId: `settled:${id}`,
      taskId: taskId ?? "",
      project: project ?? "",
      component: asked,
      inputs: props !== null && typeof props === "object" && !Array.isArray(props) ? (props as Record<string, JsonValue>) : {},
      ui: true,
    };
  }
  const pending: PendingInteraction = {
    requestId: `settled:${id}`,
    taskId: taskId ?? "",
    project: project ?? "",
    component,
    inputs: args,
  };
  if (isComponentName(component)) {
    try {
      pending.config = parseComponentConfig(component, args);
    } catch (e) {
      pending.configError = (e as Error).message;
    }
  }
  return pending;
}

/** "a, b and c" — the deleted states, said as a list. */
export function listed(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** What one conversation has cost: the priced calls its instance made, summed; `undefined` when none was priced. */
export function costOfConversation(rows: readonly SessionRef[], instanceId: string): number | undefined {
  let total: number | undefined;
  for (const row of rows) if (String(row.instanceId) === instanceId && row.costUsd !== undefined) total = (total ?? 0) + row.costUsd;
  return total;
}

/** A rewind that is armed and not yet confirmed — what the strip asks about. See `RunConversation`. */
export interface ArmedRewind {
  seq: number;
  at: number;
  /** The state the cut is before. */
  name: string;
  /** Every state the cut deletes, the named one first. */
  doomed: string[];
}

/**
 * The rewind a reader arms from an entered row: its position and clock, the state it is before, and
 * every state entered at or after the cut, named — the sentence in the strip is what makes
 * "everything after it" a checkable claim.
 */
export function armedRewindOf(note: BandNote, notes: readonly BandNote[], root: string): ArmedRewind {
  return {
    seq: note.seq,
    at: note.at,
    name: cutNameOf(note, root),
    doomed: notes.filter((one) => one.kind === "entered" && one.at >= note.at).map((one) => cutNameOf(one, root)),
  };
}

/** How full a conversation was after its last answer: the reading on the newest turn that has one. */
export function lastContextOf(view: SessionView | null | undefined): ContextReading | undefined {
  return [...(view?.turns ?? [])].reverse().find((turn) => turn.context !== undefined)?.context;
}

/**
 * How full a conversation is NOW, for the composer's meter: the last answer's reading, unless a
 * compaction has happened since it — in the turn still being answered (`live`: the raw entries of the
 * live tail), or after the last reading on record (`total.held`, which a compaction after the last
 * reading sets: a `/compact` has no answer to carry a reading of its own). Then the figure the
 * compaction said it left, on the same window, without the breakdown, which described the context
 * before it. The meter used to keep the pre-compaction figure until the next turn ended — for an
 * auto-compaction an hour into a long turn, that was the rest of the hour (the person, 2026-11-22).
 */
export function contextNowOf(
  reading: ContextReading | undefined,
  total: ContextTotal | undefined,
  live: readonly JsonValue[] | undefined,
): ContextReading | undefined {
  if (reading === undefined) return undefined;
  const used = liveCompactedTo(live) ?? total?.held ?? reading.used;
  if (used === reading.used) return reading;
  return {
    used,
    window: reading.window,
    model: reading.model,
    ...(reading.autoCompactAt !== undefined ? { autoCompactAt: reading.autoCompactAt } : {}),
    at: reading.at,
  };
}

/** What the newest compaction in a live tail's entries left the context at, when one said so. */
function liveCompactedTo(entries: readonly JsonValue[] | undefined): number | undefined {
  for (let i = (entries?.length ?? 0) - 1; i >= 0; i -= 1) {
    const rec = entries![i] as { kind?: unknown; event?: unknown; parentToolUseId?: unknown } | null;
    // A subagent's compaction is of its own conversation, not this one.
    if (rec?.kind !== "event" || rec.parentToolUseId !== undefined) continue;
    const event = (rec.event ?? {}) as { type?: unknown; payload?: unknown };
    const said = compactionOfEvent(event.type === "provider_event" ? event.payload : event);
    if (said !== undefined) return said.after;
  }
  return undefined;
}

/** What a conversation has carried in all: what it holds now, and what its compactions took out of it. */
export interface ContextTotal {
  held: number;
  compacted: number;
  compactions: number;
}

/**
 * The context as a whole conversation, walked the way the transcript draws it. A compaction counts what
 * the agent said it dropped, and a reading far below the one before with no compaction said counts the
 * drop (`contextDropped`), which is all an agent that reports none gives. What is held is the newest
 * thing known: a compaction since the last reading says more than that reading does.
 */
export function contextTotalOf(view: SessionView | null | undefined): ContextTotal | undefined {
  const events = view?.providerEvents ?? [];
  const seen = new Set<string>();
  let next = 0;
  let held: number | undefined;
  let compacted = 0;
  let compactions = 0;
  let said = false;
  const reportedUpTo = (turn: number): void => {
    for (; next < events.length && events[next]!.index <= turn; next++) {
      const boundary = compactionOfEvent(events[next]!.event);
      if (boundary === undefined) continue;
      if (boundary.id !== undefined) {
        if (seen.has(boundary.id)) continue;
        seen.add(boundary.id);
      }
      compactions += 1;
      said = true;
      if (boundary.before !== undefined && boundary.after !== undefined) {
        compacted += Math.max(0, boundary.before - boundary.after);
        held = boundary.after;
      }
    }
  };
  for (const [i, turn] of (view?.turns ?? []).entries()) {
    reportedUpTo(i);
    if (turn.context === undefined) continue;
    if (held !== undefined && !said && contextDropped(held, turn.context.used)) {
      compacted += held - turn.context.used;
      compactions += 1;
    }
    held = turn.context.used;
    said = false;
  }
  reportedUpTo(Number.POSITIVE_INFINITY);
  return held === undefined ? undefined : { held, compacted, compactions };
}

/**
 * What a task that failed before it ran says (`TaskDetail.startFailure`): `could not start: EPERM…`, as
 * `failUnstartedChild` words it, reads `This task could not start: EPERM…`.
 */
export function startFailureText(reason: string): string {
  return `This task could not start: ${reason.replace(/^could not start:\s*/i, "")}`;
}
