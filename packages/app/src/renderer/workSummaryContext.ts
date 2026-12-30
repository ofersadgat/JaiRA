/**
 * What the work summary reads besides its entries: the three settings, the read-only judge, the
 * approval its host can answer, and a clock — the providers `WorkSummary`
 * (`packages/universal/src/components/panel/WorkSummary.tsx`) stands under.
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useClock } from "./clock";
import type { PendingApproval, WorkNotes, WorkRows } from "@jaira/shared/browser";
import type { ApprovalSurfaceProps } from "./approvalSurfaceTypes";
import type { ToolEntry, WorkEntry } from "./transcript";
import type { EventNotice } from "./eventWords";
import { isHostCall, verdictKeyOf, type ReadOnlyVerdicts } from "./workSummary";

/** The three settings, as the transcript reads them. */
export interface WorkLook {
  phases: boolean;
  rows: WorkRows;
  thinking: boolean;
  /** Rate limits and system notes — see `WorkNotes`. */
  notes: WorkNotes;
}
export const DEFAULT_WORK_LOOK: WorkLook = { phases: true, rows: 3, thinking: true, notes: "hide-groups" };
/** Provided by the shell from `appearance.conversation`; the default wherever nothing provides it. */
export const WorkLookContext = createContext<WorkLook>(DEFAULT_WORK_LOOK);

/**
 * What a notice at the conversation's end offers to do about it (`EventNotice.next`): send Continue, or
 * compact and then send it. Provided by the thread that can; elsewhere the notice stands without a button.
 */
export type NoticeAct = (next: NonNullable<EventNotice["next"]>) => { label: string; act: () => void } | undefined;
export const NoticeActContext = createContext<NoticeAct | undefined>(undefined);

/**
 * Where a phase's name learns which calls CHANGED something: the project's read-only permission set,
 * asked once per distinct call and remembered (`permissionSets:judgeReadOnly`, {@link isChange}).
 * Provided by the shell for the project it stands on, the Appearance preview's sample calls included;
 * where nothing provides it (a test's markup), a call that edits is a change and nothing else is.
 */
export interface ReadOnlyJudge {
  /** Answers, by {@link verdictKeyOf} — for the permission set as it was when they were asked. */
  known: Map<string, boolean | null>;
  asking: Set<string>;
  /** Asked, and the asking failed: not asked again until the set changes. */
  failed: Set<string>;
  /** Moves each time the set changes, so an answer asked of the old one is not kept. */
  generation: number;
  /**
   * Who to tell when answers land, with the keys they landed for — or `null` when the set changed and
   * every answer is to be read again.
   */
  heard: Set<(landed: ReadonlySet<string> | null) => void>;
  ask: (calls: Array<{ id: string; name: string; args: unknown }>) => Promise<Record<string, boolean | null>>;
}
export function readOnlyJudgeOf(ask: ReadOnlyJudge["ask"]): ReadOnlyJudge {
  return { known: new Map(), asking: new Set(), failed: new Set(), generation: 0, heard: new Set(), ask };
}
/**
 * The permission sets changed: every answer is asked again. Remembered only so the conversation does
 * not ask main about every call on every streaming update — each answer reads the set's layered files
 * from disk — and never past a change to what it answered.
 */
export function forgetReadOnly(judge: ReadOnlyJudge): void {
  judge.generation++;
  judge.known.clear();
  judge.asking.clear();
  judge.failed.clear();
  for (const hear of judge.heard) hear(null);
}
export const ReadOnlyJudgeContext = createContext<ReadOnlyJudge | undefined>(undefined);

/**
 * The approval a conversation's agent is waiting on, and how to answer it — provided by the host that
 * can answer (the chat, a run's conversation). The approval is a step of the work, `approve_tool_call`
 * called by the call that needs permission, so its prompt is drawn where that step is: in the latest
 * row the summary shows, or — when the summary shows no rows, or not that one — under the summary.
 */
export interface ApprovalAsk {
  pending: PendingApproval;
  onDecide: ApprovalSurfaceProps["onDecide"];
}
export const ApprovalAskContext = createContext<ApprovalAsk | undefined>(undefined);

/**
 * The calls in `entries` the set has given no answer for. The approval prompt and a permission check are
 * no calls a permission set holds: they are the call's own permission being decided.
 */
function unansweredOf(judge: ReadOnlyJudge, entries: readonly WorkEntry[]): Map<string, ToolEntry> {
  const out = new Map<string, ToolEntry>();
  for (const entry of entries) {
    if (entry.kind !== "tool" || isHostCall(entry)) continue;
    const key = verdictKeyOf(entry);
    if (!judge.known.has(key) && !judge.failed.has(key)) out.set(key, entry);
  }
  return out;
}

/** What the read-only set says of each call in `entries`, asking for the ones it has not been asked about; and a count that moves when an answer lands. */
export function useReadOnlyVerdicts(entries: readonly WorkEntry[]): { verdicts: ReadOnlyVerdicts | undefined; heard: number } {
  const judge = useContext(ReadOnlyJudgeContext);
  const [heard, setHeard] = useState(0);
  // The calls here with no answer yet, asked by this summary or another: an answer landing for one of
  // them draws this summary again, and nothing else does — every summary drawn was drawn again for
  // each answer any of them was given, thirty at a time as a thread drew ten blocks above (2026-12-01).
  const awaiting = useRef<ReadonlySet<string>>(new Set());
  // How many of its calls had no answer when this was drawn: one landing before the effect below
  // listens is not heard, and the summary was drawn without it.
  const drawnWithout = judge === undefined ? 0 : unansweredOf(judge, entries).size;
  useEffect(() => {
    if (judge === undefined) return;
    const hear = (landed: ReadonlySet<string> | null): void => {
      if (landed !== null && ![...awaiting.current].some((key) => landed.has(key))) return;
      setHeard((n) => n + 1);
    };
    judge.heard.add(hear);
    return () => void judge.heard.delete(hear);
  }, [judge]);
  useEffect(() => {
    if (judge === undefined) return;
    const unanswered = unansweredOf(judge, entries);
    const wanted = new Map([...unanswered].filter(([key]) => !judge.asking.has(key)));
    awaiting.current = new Set(unanswered.keys());
    if (unanswered.size < drawnWithout) setHeard((n) => n + 1);
    if (wanted.size === 0) return;
    const generation = judge.generation;
    for (const key of wanted.keys()) judge.asking.add(key);
    void judge
      .ask([...wanted].map(([id, entry]) => ({ id, name: entry.name, args: entry.args ?? null })))
      .then(
        (said) => {
          if (judge.generation !== generation) return;
          for (const [key, verdict] of Object.entries(said)) judge.known.set(key, verdict);
        },
        () => {
          if (judge.generation === generation) for (const key of wanted.keys()) judge.failed.add(key);
        },
      )
      .finally(() => {
        if (judge.generation !== generation) return;
        for (const key of wanted.keys()) judge.asking.delete(key);
        const landed = new Set(wanted.keys());
        for (const hear of judge.heard) hear(landed);
      });
    // `heard`: after the set changes, what was answered is asked again.
  }, [entries, judge, heard]);
  const verdicts = useMemo<ReadOnlyVerdicts | undefined>(() => (judge === undefined ? undefined : (entry) => judge.known.get(verdictKeyOf(entry))), [judge]);
  return { verdicts, heard };
}

/** A clock that moves once a second while something is running, and not otherwise. */
export function useNow(running: boolean): number {
  return useClock(running ? 1000 : 0);
}

