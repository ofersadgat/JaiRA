import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX, type ReactNode, type RefObject } from "react";
import { Platform, ScrollView, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance } from "react-native";
import { View } from "@tamagui/core";
import { type ConversationView, type InstanceNode, type OperationRecordView, type PendingInteraction, type ReadCall, type SessionView, type TaskDetail } from "@jaira/shared/browser";
import type { FileSurfaceContext } from "@jaira/ui/fileTypes";
import { useTaskRun } from "@jaira/ui/taskRun";
import { RowSpyContext, type RowSpy, type SpiedRow } from "./rowSpy";
import { armedRewindOf, callsOf, lastContextOf, settledGateCallOf, settledGateOf, startFailureText, toldOf, type ArmedRewind } from "@jaira/ui/runConversationModel";
import type { ComponentServices } from "@jaira/ui/changesetReviewModel";
import type { EditMessage } from "@jaira/ui/transcriptViewTypes";
import { invoke } from "@jaira/ui/store";
import { AnsweredForYou } from "./WorkRows";
import { PendingSend } from "./PendingSend";
import { paletteOfRun } from "@jaira/ui/rail";
import { bandsOf, instancesOf, mountPathOf, notesOf, piecesOf, recordAt, type BandNote, type SessionPiece } from "@jaira/ui/sessionBands";
import { sessionKey } from "@jaira/ui/sessionCache";
import { partHoldsEnd, writingOf } from "@jaira/ui/stillRunning";
import { askingInstanceOf, isAsking, runningLeafOf, surfaceKindOf } from "@jaira/ui/stateSurfaceModel";
import { askDrawnAtItsCall } from "@jaira/ui/approvalCall";
import type { ApprovalSurfaceProps } from "@jaira/ui/approvalSurfaceTypes";
import type { CallSurface } from "@jaira/ui/transcriptRows";
import { ApprovalAskContext } from "@jaira/ui/workSummaryContext";
import { ApprovalSurface } from "../floats/ApprovalSurface";
import { QuestionSurface } from "../floats/QuestionSurface";
import { entriesOf, entriesOfPart, journalFor, markAnsweredQuestions, previewOf, sidechainEntriesOf, type LiveTail, type ToolEntry, type TranscriptEntry } from "@jaira/ui/transcript";
import { addressSegment } from "@jaira/shared/browser";
import { agentLaneName } from "@jaira/ui/sessionRows";
import { subagentLineOf } from "@jaira/ui/subagentModel";
import { secondsOf } from "@jaira/ui/workSummary";
import { ChildRunLine } from "../chat/ChildRun";
import { tip } from "@mist-weaver-framework/ui";
import { useSteadyHandlers } from "@mist-weaver-framework/ui";
import { localRect } from "@mist-weaver-framework/ui";
import { PLAIN_SCROLLER, Txt, edge, scrollbarProps } from "@mist-weaver-framework/ui";
import { useLook, useTokens } from "@mist-weaver-framework/ui";
import { GateSurface } from "./Gate";
import { UiFunctionTaskContext, UiFunctionView, useUiFunctionNames } from "../ui/UiFunction";
import { Icon } from "./Icon";
import { PageScrollContext, SessionBands, baselineOf, collapsed, sheetLookOf, type CutOffer } from "./SessionBands";
import { Transcript } from "./SessionTranscript";
import { ValueView } from "./ValueView";
import { Button } from "@mist-weaver-framework/ui";
import { advanceTargetOf } from "@jaira/ui/stateSurfaceModel";
import { durationOf, useElapsed } from "@jaira/ui/runActivityModel";
import { moveQuestionConfig, parseComponentConfig, type MoveQuestionView, type PendingApproval, type PendingQuestion, type PendingUserEvent, type SettledByView } from "@jaira/shared/browser";
import { StartedTaskLine, type NestHandle } from "../chat/StartedTaskLine";
import { askingCallIdOf, CallGateContext, isProgramRun, programCallsOf, weaveProgramCalls } from "@jaira/ui/programCalls";
import { StartedTaskHostContext } from "./outcomeHost";
import { isConversation } from "@jaira/shared/browser";

/** What a run's conversation is read from — the store's fields, as `FileSurfaceContext` names them. */
export type TranscriptSource = Pick<FileSurfaceContext, "conversation" | "sessions" | "sessionHistory" | "records" | "liveTurn" | "onLoadSessions" | "shutStates" | "onToggleShutState" | "onSetShutStates" | "batches" | "userEvents"> &
  Partial<Pick<FileSurfaceContext, "moveQuestions" | "onMoveQuestion" | "onSelectTask" | "onRewind" | "onFork" | "onWalkIntoSidechain" | "onOpenWorkflow">> & {
  /** What the shell lends a gate that mounts the changeset reviewer (`panelHost.ts`' `reviewerServicesOf`). */
  gateServices?: Partial<ComponentServices> | undefined;
  /** Answer a parked transition (`WaitingOn`'s button). */
  onDeliverUserEvent?: ((requestId: string) => void) | undefined;
  /** The project the task stands in — what "Answer it yourself" is asked in. */
  project?: string | undefined;
  /** A command the running agent waits to have approved, and how to answer it. */
  approval?: PendingApproval | undefined;
  onApproval?: ApprovalSurfaceProps["onDecide"] | undefined;
  /** A question the running agent put to the person, and how to answer it. */
  question?: PendingQuestion | undefined;
  onQuestion?: ((answers: Record<string, string | string[]> | undefined) => void) | undefined;
};

/**
 * A run's conversation — the scroller and what is in it: the run's sessions as panels down the page, the
 * notes between them, and the rail beside it all. The page's rows are `pageRowsOf` (`sessionRows.ts`);
 * the pieces, notes and palette are `sessionBands.ts`' and `rail.ts`'s.
 *
 * The page is `SessionBands.tsx` (bands of one session or several, torn edges, fork marks, the notes —
 * entered, blocked, made, asked, moved — the origin seam and an armed cut); what a piece says is here:
 * the transcript (`SessionTranscript.tsx`), a state that called a function (`SilentState`), a gate asked
 * or settled (and one answered offline), the running agent's approval or question, and a parked
 * transition (`WaitingOn`). An entered row's rewind is ARMED here and asked about under the scroller
 * (`armed`, `onArm` — the host holds it, as the strip is its); its fork, and the same two verbs on the
 * message that opened each state's conversation, go straight to the host. A subagent's doorway walks
 * into its conversation (`onOpenSidechain`, else the trail's `onWalkIntoSidechain`).
 *
 *
 * Where the reader is goes out (`onHere`: the sheet at the centre of the scroller, or the live step
 * while the page follows the live edge, and every state with a row on screen) and a bookmark comes in
 * (`focus`: the row where the run entered the state, else its letterhead, scrolled to the top and lit)
 * — `track` and the focus effect below, over the rows the page files with its spy (`rowSpy.ts`) rather
 * than a query of the page, which a phone does not have. An ADOPTED task's history is the same
 * component `nested` under the line that adopted it (`AdoptedHistory`): its own run, read by its own id
 * (`taskRun.ts`), with no scroller of its own.
 *
 *   the scroller    flex 1, scrolls, follows the live edge
 *   the page        column, at least the scroller's height, --bg, padding 14 16 22
 */
export function RunTranscript({
  detail,
  parent = detail.instances[0],
  source,
  gate,
  onGate,
  armed,
  onArm,
  onOpenSidechain,
  focus,
  onHere,
  nested = false,
  bottomInset = 0,
}: {
  detail: TaskDetail;
  /** The run being READ — the trail's tail in the middle column, the task's root in the panel. */
  parent?: InstanceNode | undefined;
  source: TranscriptSource;
  gate?: PendingInteraction;
  onGate?: (value: unknown) => void;
  /** A rewind armed from an entered row, not yet confirmed: the page fades from it. */
  armed?: ArmedRewind | null | undefined;
  /** Arm a rewind — the host's strip asks about it. Absent ⇒ no cut is offered. */
  onArm?: ((armed: ArmedRewind) => void) | undefined;
  /** Where "walk in →" on a subagent's doorway goes, for this host. The node is the piece it was in. */
  onOpenSidechain?: ((node: InstanceNode, call: string, name: string) => void) | undefined;
  /** A state to go to, asked for by the Steps index; `at` changes on every ask. */
  focus?: { instance: string; at: number } | undefined;
  /** Where the reader is, as they scroll — the state being viewed, and every state on screen. */
  onHere?: ((instance: string | undefined, onScreen?: ReadonlySet<string>) => void) | undefined;
  /**
   * Drawn INSIDE another conversation — an adopted task's history under the line that adopted it: only
   * the history, with no scroller of its own and none of the page's own business (the gate, the waits,
   * the workflow's link, the origin seam, the cut on its rows).
   */
  nested?: boolean;
  /** What the page leaves free at its end for something laid over it there (the Chat view's pills). */
  bottomInset?: number;
}): JSX.Element {
  const t = useTokens();
  const { conversation, sessions, sessionHistory, records, liveTurn, onLoadSessions, shutStates, onToggleShutState, onSetShutStates } = source;
  const bands = useMemo(() => bandsOf(piecesOf(parent, sessionHistory), { batches: source.batches }), [parent, sessionHistory, source.batches]);
  const needed = useMemo(() => instancesOf(bands), [bands]);
  const runPalette = useMemo(() => paletteOfRun(detail.instances), [detail.instances]);
  const journalNotes = useMemo(() => notesOf(conversation?.turns ?? [], parent), [conversation, parent]);
  // The agents each state's conversation started, read from its record once it is loaded: a note each
  // where its call was made, which the page draws as a lane of its own with the agent's conversation a
  // sheet on it, the sheet it was started from torn around it (the person, 2026-11-14).
  const agentsHere = useMemo(() => {
    const found: BandNote[] = [];
    const byCall = new Map<string, { entry: ToolEntry; piece: SessionPiece; view: SessionView }>();
    for (const band of bands)
      for (const segment of band.segments)
        for (const piece of segment.pieces) {
          const view = sessions[sessionKey(recordAt(piece))];
          if (view === undefined) continue;
          for (const entry of pieceEntriesOf(view, conversation?.turns, null, piece).entries) {
            if (entry.kind !== "tool" || entry.sidechain === undefined || entry.calledBy !== undefined || entry.callId === undefined || byCall.has(entry.sidechain)) continue;
            const args = (entry.args ?? {}) as Record<string, unknown>;
            const name = typeof args["description"] === "string" && args["description"].trim() !== "" ? args["description"].trim() : entry.summary || "agent";
            const kind = typeof args["subagent_type"] === "string" ? args["subagent_type"] : undefined;
            found.push({
              seq: 0,
              at: entry.at ?? piece.startedAt,
              kind: "agent",
              path: (piece.node.address ?? []).map(addressSegment).join("/"),
              text: "",
              toolCallId: entry.callId,
              agent: { call: entry.sidechain, name, ...(kind !== undefined ? { kind } : {}) },
            });
            byCall.set(entry.sidechain, { entry, piece, view });
          }
        }
    return { found, byCall };
  }, [bands, sessions, conversation]);
  const notes = useMemo(() => (agentsHere.found.length === 0 ? journalNotes : [...journalNotes, ...agentsHere.found].sort((a, b) => a.at - b.at)), [journalNotes, agentsHere]);
  /** The agents' calls, which their notes draw in place of the call's row. */
  const hostedCalls = useMemo(() => new Set(agentsHere.byCall.keys()), [agentsHere]);
  const [agentsOpen, setAgentsOpen] = useState<ReadonlySet<string>>(() => new Set());
  // Each agent's lane takes the next hue on the run's ladder (`paletteOf`), after the states'.
  const palette = useMemo(() => {
    if (agentsHere.found.length === 0) return runPalette;
    const next = new Map(runPalette);
    agentsHere.found.forEach((note, i) => {
      const hue = (18 + (runPalette.size + i) * 137.508) % 360;
      next.set(agentLaneName(note.agent!.name), `hsl(${hue.toFixed(1)} var(--rail-s) var(--rail-l))`);
    });
    return next;
  }, [runPalette, agentsHere]);
  const rootPath = useMemo(() => (parent === undefined ? "" : mountPathOf(detail.instances, parent.instanceId)), [detail, parent]);
  const askingHere = useMemo(() => (gate === undefined || onGate === undefined ? undefined : askingInstanceOf(detail.instances, true)), [gate, onGate, detail.instances]);
  const waits = useMemo(() => [...source.userEvents].filter((one) => one.taskId === detail.taskId).sort((a, b) => a.at - b.at), [source.userEvents, detail.taskId]);
  // Where a running agent's question or approval is drawn: under the leaf whose call is running — or,
  // for one found in the record after the app closed under it, the leaf whose call asked it.
  const agentHere = useMemo(() => {
    const asking = (source.question !== undefined && source.onQuestion !== undefined) || (source.approval !== undefined && source.onApproval !== undefined);
    if (!asking) return undefined;
    const recovered = source.approval?.recovered === true ? source.approval.instanceId : source.question?.recovered === true ? source.question.instanceId : undefined;
    return recovered ?? runningLeafOf(detail.instances);
  }, [source.question, source.onQuestion, source.approval, source.onApproval, detail.instances]);
  // The workflow tools' notes are drawn on the RAIL (`jaira.moved`), and "Answer it yourself" under an
  // agent's question is the gate's own rewind.
  const calls = useMemo<CallSurface>(
    () => ({
      outcomes: "rail",
      onAnswerYourself: (by: SettledByView) => void invoke("task:answerYourself", { taskId: detail.taskId, at: by.at, ...(source.project !== undefined && source.project !== "" ? { project: source.project } : {}) }).catch(() => undefined),
    }),
    [detail.taskId, source.project],
  );
  // The handlers a piece's transcript is handed, kept as one function each while calling the newest: a
  // host makes them again on every draw, and each would have drawn every piece again (`steady.ts`).
  const steady = useSteadyHandlers({ openSidechain: onOpenSidechain ?? source.onWalkIntoSidechain, onRewind: source.onRewind, onFork: source.onFork, onArm });
  const openSidechain = steady.openSidechain;
  /** How full each state's conversation was after its last turn — what its letterhead's `+30k` is worked out from. */
  const readingOf = (piece: SessionPiece) => lastContextOf(sessions[sessionKey(recordAt(piece))]);
  // The two verbs of a cut on every entered row: a rewind is armed (the host asks in its strip), a fork
  // starts at once.
  const { onRewind, onFork } = steady;
  const onCut = useMemo<CutOffer | undefined>(() => {
    const arm = steady.onArm;
    if (onRewind === undefined || onFork === undefined || arm === undefined) return undefined;
    const taskId = detail.taskId;
    return {
      rewind: (note) => arm(armedRewindOf(note, journalNotes, rootPath)),
      fork: (note) => onFork(taskId, note.seq),
    };
  }, [detail.taskId, onRewind, onFork, steady.onArm, journalNotes, rootPath]);

  // Every panel is open, so every transcript in them is needed — fetched in one round.
  useEffect(() => {
    const missing = needed.filter((one) => sessions[sessionKey(one)] === undefined);
    if (missing.length > 0) onLoadSessions(missing);
  }, [needed, sessions, onLoadSessions]);

  const follow = useLiveEdge(detail.taskId);

  // The rows a bookmark lands on, filed by the page as they mount (`rowSpy.ts`); a nested history files
  // into the page it is drawn in.
  const spied = useRef(new Map<unknown, SpiedRow>());
  const place = useCallback((el: unknown, row: SpiedRow | null, was: unknown) => {
    if (was !== null && was !== undefined) spied.current.delete(was);
    if (el !== null && row !== null) spied.current.set(el, row);
  }, []);
  const [lit, setLit] = useState<string | null>(null);
  const spy = useMemo<RowSpy>(() => ({ place, lit }), [place, lit]);
  const content = useRef<unknown>(null);
  /** Each filed row's top against the top of the scroller's viewport, and the viewport's height. */
  const measure = useCallback(async (): Promise<{ rows: { row: SpiedRow; top: number }[]; height: number; scrolled: number } | null> => {
    const scroller = follow.ref.current as (ScrollViewInstance & { getScrollableNode?: () => unknown }) | null;
    if (scroller === null) return null;
    const filed = [...spied.current.entries()];
    if (Platform.OS === "web") {
      const node = scroller.getScrollableNode?.() as HTMLElement | undefined;
      if (node === undefined) return null;
      const box = localRect(node);
      return { rows: filed.map(([el, row]) => ({ row, top: localRect(el as HTMLElement).top - box.top })), height: node.clientHeight, scrolled: node.scrollTop };
    }
    const at = follow.at.current;
    const rows = await Promise.all(
      filed.map(
        ([el, row]) =>
          new Promise<{ row: SpiedRow; top: number } | null>((done) => {
            const host = el as { measureLayout?: (to: unknown, ok: (x: number, y: number) => void, fail: () => void) => void };
            if (typeof host.measureLayout !== "function" || content.current === null) return done(null);
            host.measureLayout(content.current, (_x, y) => done({ row, top: y - at.y }), () => done(null));
          }),
      ),
    );
    return { rows: rows.filter((one): one is { row: SpiedRow; top: number } => one !== null), height: at.height, scrolled: at.y };
  }, [follow]);
  /**
   * Which state the reader is at: following the live edge, the live step — the last one; scrolled up,
   * the last row whose top has passed the middle line; nothing past it yet ⇒ the first. With it, every
   * state with a row inside the viewport.
   */
  const track = useCallback((): void => {
    if (onHere === undefined || nested) return;
    void measure().then((seen) => {
      if (seen === null) return;
      const line = seen.height / 2;
      let at: string | undefined;
      let first: string | undefined;
      let last: string | undefined;
      const onScreen = new Set<string>();
      for (const { row, top } of [...seen.rows].sort((a, b) => a.top - b.top)) {
        first ??= row.id;
        last = row.id;
        if (top <= line) at = row.id;
        if (top >= 0 && top <= seen.height) onScreen.add(row.id);
      }
      const viewed = follow.following() ? (last ?? at ?? first) : (at ?? first);
      if (viewed !== undefined) onScreen.add(viewed);
      onHere(viewed, onScreen);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onHere, nested, measure]);
  // Coalesced to a frame: a scroll fires many times per paint, and the answer only changes per paint.
  const frame = useRef<number | null>(null);
  const trackSoon = useCallback((): void => {
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      track();
    });
  }, [track]);
  // Sections arriving, folding, or the pin moving the scroller all move what is under the line.
  useEffect(trackSoon, [trackSoon, bands, sessions, liveTurn, conversation, shutStates]);
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      // Forgotten as well as cancelled: a development build mounts every effect twice (StrictMode), and
      // a frame cancelled but still remembered left `trackSoon` waiting on it for good — the index beside
      // the conversation never learned where the reader was.
      frame.current = null;
      if (!nested) onHere?.(undefined);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  // A bookmark takes the reader off the live edge — before it lands, or the next transcript to arrive
  // would pin the page back to the end.
  useLayoutEffect(() => {
    if (focus !== undefined && !nested) follow.unpin();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.instance, focus?.at]);
  /**
   * A bookmark landing: the row where the run entered the state, else its letterhead (the root has no
   * entered row), scrolled to the top of the scroller and lit for 1.2s. Retried as the page fills in —
   * the panel is often not drawn yet when the ask arrives — and `served` keeps a served ask from
   * scrolling the reader again when the next transcript lands.
   */
  const served = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (focus === undefined || nested || served.current === focus.at) return;
    const filed = [...spied.current.entries()];
    const hit = filed.find(([, row]) => row.kind === "entered" && row.id === focus.instance) ?? filed.find(([, row]) => row.kind === "instance" && row.id === focus.instance);
    if (hit === undefined) return;
    served.current = focus.at;
    const row = hit[1];
    void measure().then((seen) => {
      const top = seen?.rows.find((one) => one.row === row)?.top;
      if (seen === null || top === undefined) return;
      follow.ref.current?.scrollTo({ y: Math.max(0, seen.scrolled + top), animated: true });
    });
    // The ring is the solo sheet's (`Bare`, `SessionBands.tsx`); an entered row or a letterhead draws none.
    if (row.kind !== "instance") return;
    setLit(focus.instance);
    const clear = setTimeout(() => setLit(null), 1200);
    return () => {
      clearTimeout(clear);
      setLit(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.instance, focus?.at, bands, notes]);

  const render = (piece: SessionPiece): ReactNode => {
    if (gate !== undefined && onGate !== undefined && isAsking(piece.node, true)) {
      // Answered here for a machine that is offline: drawn as answered, with the answer waiting.
      if (gate.queued !== undefined && gate.offline !== undefined) {
        const outboxId = gate.queued.outboxId;
        return (
          <>
            <GateSurface pending={gate} onSubmit={() => undefined} settled={{ value: gate.queued.value }} plain services={source.gateServices} />
            <PendingSend machine={gate.offline.machine} onTakeBack={() => void invoke("machines:withdraw", { id: outboxId }).catch(() => undefined)} />
          </>
        );
      }
      return <GateSurface pending={gate} onSubmit={onGate} plain services={source.gateServices} />;
    }
    // The question once it is no longer being asked: the same control, as it was answered.
    const settledCall = settledGateCallOf(piece.node, records, gate !== undefined && isAsking(piece.node, true));
    if (settledCall !== undefined) return <SettledGate call={settledCall} node={piece.node} taskId={detail.taskId} project={source.project} services={source.gateServices} />;
    const silent = piece.sessionId === undefined && surfaceKindOf(piece.node) !== "conversation";
    if (silent || piece.node.operation?.status === "failed") return <SilentState node={piece.node} records={records} taskId={detail.taskId} project={source.project} />;
    const view = sessions[sessionKey(recordAt(piece))];
    if (view === undefined) return <Empty>Loading…</Empty>;
    const matches =
      liveTurn !== null &&
      (piece.sessionId !== undefined ? liveTurn.sessionId === piece.sessionId && liveTurn.seq === piece.seq : liveTurn.stateId === piece.node.stateId && piece.node.status === "running");
    const live = matches ? liveTurn : null;
    const transcript = <PieceTranscript piece={piece} view={view} turns={conversation?.turns} live={live} calls={calls} onCut={onCut} notes={notes} onOpenSidechain={openSidechain} hidden={hostedCalls} />;
    // The agent's question or the command it is waiting to run, under what it said before asking.
    if (piece.node.instanceId !== agentHere) return transcript;
    const { entries, working } = pieceEntriesOf(view, conversation?.turns, live, piece);
    const { approval, onApproval, question, onQuestion } = source;
    // The approval as the step it is: where a work summary draws the prompt in that step's row
    // (`ApprovalAskContext`), it is not drawn again here — and only there (`askDrawnAtItsCall`).
    const inTranscript = approval !== undefined && askDrawnAtItsCall(entries, approval, working);
    return (
      <>
        {approval !== undefined && onApproval !== undefined && inTranscript ? <ApprovalAskContext.Provider value={{ pending: approval, onDecide: onApproval }}>{transcript}</ApprovalAskContext.Provider> : transcript}
        {approval !== undefined && onApproval !== undefined && !inTranscript ? (
          <InlineHost>
            <ApprovalSurface key={approval.requestId} pending={approval} onDecide={onApproval} />
          </InlineHost>
        ) : null}
        {question !== undefined && onQuestion !== undefined ? (
          <InlineHost>
            <QuestionSurface key={question.requestId} pending={question} onSubmit={onQuestion} />
          </InlineHost>
        ) : null}
      </>
    );
  };

  /**
   * A move's INPUT QUESTION, where the move asked it: the question itself while it is open — answering
   * it takes the move — and, once it is not, the same question as it was answered.
   */
  const moveQuestion = (asked: MoveQuestionView): ReactNode => {
    const live = source.moveQuestions?.find((pending) => pending.requestId === asked.requestId);
    if (live !== undefined && source.onMoveQuestion !== undefined) {
      return (
        <InlineHost>
          <GateSurface key={live.requestId} pending={live} onSubmit={(value) => source.onMoveQuestion!(live.requestId, value)} />
        </InlineHost>
      );
    }
    const inputs = moveQuestionConfig(detail.title ?? "this task", asked.targetLabel ?? asked.target, asked.missing, asked.optional ?? []);
    const settled: PendingInteraction = { requestId: asked.requestId, taskId: detail.taskId, project: "", component: "choose_option", inputs, config: parseComponentConfig("choose_option", inputs) };
    return (
      <InlineHost>
        <GateSurface
          pending={settled}
          onSubmit={() => undefined}
          settled={{ value: asked.answered !== undefined ? { answers: asked.answered } : undefined }}
          {...(asked.outcome === "refused" ? { error: `The move could not be taken: ${asked.message ?? "refused"}` } : {})}
        />
      </InlineHost>
    );
  };
  /** An agent on its lane: its line where its call was made, and opened, its conversation a sheet on the lane. */
  const agent = {
    line: (note: BandNote): ReactNode => {
      const at = note.agent !== undefined ? agentsHere.byCall.get(note.agent.call) : undefined;
      if (at === undefined || note.agent === undefined) return null;
      const call = note.agent.call;
      const chainOf = (c: string): TranscriptEntry[] => sidechainEntriesOf(at.view, c, liveTurn?.sidechains?.[c], liveTurn?.sidechains);
      const running = liveTurn?.sidechains?.[call] !== undefined;
      const read = subagentLineOf(at.entry, chainOf(call), chainOf, running);
      const sub = read?.sub;
      const took = sub?.startedAt === undefined ? "" : `${secondsOf(Math.max(0, (sub.lastAt ?? sub.startedAt) - sub.startedAt))}${running ? " so far" : ""}`;
      const open = agentsOpen.has(call);
      return (
        <ChildRunLine
          verb={note.agent.kind ?? "agent"}
          name={note.agent.name}
          goTitle={`open ${note.agent.name} as the main view`}
          waits={read?.waits ?? []}
          running={(read?.waits.length ?? 0) === 0 && sub?.step !== undefined ? { step: sub.step.step, path: sub.step.path } : undefined}
          steps={sub?.steps ?? 0}
          took={took}
          open={open}
          onToggle={() =>
            setAgentsOpen((was) => {
              const next = new Set(was);
              if (!next.delete(call)) next.add(call);
              return next;
            })
          }
          {...(openSidechain !== undefined ? { onWalkIn: () => openSidechain(at.piece.node, call, note.agent!.name) } : {})}
          nest={false}
        >
          {null}
        </ChildRunLine>
      );
    },
    sheet: (note: BandNote): ReactNode => {
      const at = note.agent !== undefined ? agentsHere.byCall.get(note.agent.call) : undefined;
      if (at === undefined || note.agent === undefined || !agentsOpen.has(note.agent.call)) return null;
      const call = note.agent.call;
      const chain = sidechainEntriesOf(at.view, call, liveTurn?.sidechains?.[call], liveTurn?.sidechains);
      return (
        <View minWidth={0} marginVertical={4} backgroundColor={t.v("panel") as never} borderWidth={1} borderStyle="solid" borderColor={t.v("line") as never} borderRadius={12} overflow="hidden">
          <View flexDirection="row" alignItems="center" gap={8} paddingVertical={7} paddingHorizontal={12} minWidth={0} {...(edge(t, { bottom: 1 }, "rule") as object)}>
            <Icon name="agent" size={13} color={String(t.v("dim"))} />
            <Txt spec={{ voice: "app", scale: 10 / 12.5, color: "dim", upper: true, ls: 0.07 }}>agent</Txt>
            <Txt spec={{ voice: "app", scale: 12.5 / 12.5, weight: 600, color: "text" }} flexShrink={1} numberOfLines={1}>
              {note.agent.name}
            </Txt>
            {note.agent.kind !== undefined ? <Txt spec={{ voice: "data", scale: 11 / 12, color: "dim" }}>{note.agent.kind}</Txt> : null}
          </View>
          <Transcript
            session={at.view}
            entries={chain}
            live={liveTurn}
            working={liveTurn?.sidechains?.[call] !== undefined}
            agentRail
            {...(openSidechain !== undefined ? { onOpenSidechain: (c: string, n: string) => openSidechain(at.piece.node, c, n) } : {})}
          />
        </View>
      );
    },
  };
  /** An ADOPTED task's history, expanded where the adoption happened: the conversation simply grows. */
  const adopted = (taskId: string): ReactNode => <AdoptedHistory taskId={taskId} source={source} />;
  // A task it started or made: its own line, nested and placed as a conversation's (`StartedTaskLine`).
  const started = (taskId: string): ReactNode => <StartedTaskLine taskId={taskId} project={source.project ?? undefined} />;
  const empty = bands.length === 0 && notes.length === 0;
  // A program's run, read whole, is drawn as the Chat view draws one — its calls as rows (`ProgramRows`);
  // walked into one of its states, that state's own sheet.
  const programView = isProgramRun(detail) && !isConversation(detail) && parent !== undefined && parent.instanceId === detail.instances[0]?.instanceId;
  const programRows = programView ? <ProgramRows detail={detail} parent={parent} source={source} {...(gate !== undefined ? { gate } : {})} {...(onGate !== undefined ? { onGate } : {})} /> : null;
  if (nested) {
    // Nested, there is the page (its ground and padding) and nothing else — or, with nothing on it, the
    // sentence in its place.
    if (programRows !== null) return <View flexDirection="column" minWidth={0}>{programRows}</View>;
    // Nested there is no strip under it to say why a task that never ran failed, so it is said here.
    if (empty) return <NestedEmpty>{detail.startFailure !== undefined ? startFailureText(detail.startFailure) : "This task had not entered a child yet."}</NestedEmpty>;
    return (
      <View flexDirection="column" backgroundColor={t.v("bg") as never} paddingTop={14} paddingHorizontal={16} paddingBottom={22} minWidth={0}>
        <SessionBands
          bands={bands}
          notes={notes}
          root={rootPath}
          render={render}
          palette={palette}
          shut={shutStates}
          onToggle={onToggleShutState}
          onSetShut={onSetShutStates}
          scope={detail.taskId}
          moveQuestion={moveQuestion}
          {...(source.onSelectTask !== undefined ? { onSelectTask: source.onSelectTask } : {})}
          adopted={adopted}
          started={started}
          readingOf={readingOf}
          agent={agent}
        />
      </View>
    );
  }
  // Where a fork's mark takes the reader, off the DOM (`PageScrollContext`).
  const scrollToNode = (el: unknown): void => {
    const host = el as { measureLayout?: (to: unknown, ok: (x: number, y: number) => void, fail: () => void) => void };
    if (content.current === null) return;
    host.measureLayout?.(content.current, (_x, y) => {
      follow.unpin();
      follow.ref.current?.scrollTo({ y: Math.max(0, y), animated: true });
    }, () => undefined);
  };
  const { at: _at, following: _following, unpin: _unpin, onScroll: followScroll, ...scroller } = follow;
  return (
    <ScrollView
      {...(scrollbarProps(t) as object)}
      // `PLAIN_SCROLLER`: the scroller is no stacking context, and is painted where it stands.
      style={{ flex: 1, minHeight: 0, ...PLAIN_SCROLLER } as never}
      contentContainerStyle={{ flexGrow: 1, ...PLAIN_SCROLLER } as never}
      {...scroller}
      onScroll={(e) => {
        followScroll(e);
        trackSoon();
      }}
    >
      <View ref={content as never} flexGrow={1} flexDirection="column" backgroundColor={t.v("bg") as never} paddingTop={14} paddingHorizontal={16} paddingBottom={22 + bottomInset}>
        <PageScrollContext.Provider value={scrollToNode}>
        <RowSpyContext.Provider value={spy}>
        {programRows !== null ? (
          programRows
        ) : empty ? (
          // Why it never ran is the strip's, under the scroller (`RunComposer`).
          <Empty>{detail.startFailure !== undefined ? "This task never started." : "This run has not entered a child yet."}</Empty>
        ) : (
          <SessionBands
            bands={bands}
            notes={notes}
            root={rootPath}
            render={render}
            palette={palette}
            asking={askingHere}
            shut={shutStates}
            onToggle={onToggleShutState}
            onSetShut={onSetShutStates}
            scope={detail.taskId}
            cuts={onCut}
            {...(armed !== undefined && armed !== null ? { armed: { seq: armed.seq, at: armed.at } } : {})}
            moveQuestion={moveQuestion}
            {...(source.onSelectTask !== undefined ? { onSelectTask: source.onSelectTask } : {})}
            {...(source.onOpenWorkflow !== undefined ? { onOpenWorkflow: (piece: SessionPiece) => source.onOpenWorkflow!(piece.node.stateId, piece.node.instanceId) } : {})}
            readingOf={readingOf}
            {...(detail.origin !== undefined ? { origin: { ...detail.origin, ...(source.onSelectTask !== undefined ? { onGo: () => source.onSelectTask!(detail.origin!.taskId) } : {}) } } : {})}
            adopted={adopted}
            started={started}
            agent={agent}
          />
        )}
        </RowSpyContext.Provider>
        </PageScrollContext.Provider>
        {waits.map((request) => (
          <WaitingOn key={request.requestId} request={request} onDeliver={() => source.onDeliverUserEvent?.(request.requestId)} />
        ))}
      </View>
    </ScrollView>
  );
}

/**
 * A PROGRAM's run (decision 0033: a script whose calls are its states) as the Chat view draws one — the
 * person, 2026-11-24: "the task view should try to mirror the conversation view as much as possible". Its
 * calls are rows woven in the order they were made, each by the renderer the registry gives it
 * (`weaveProgramCalls`, the task view's roles): a function a tool row, an `llm()` a row with its answer,
 * a `start_task` the task it started (`StartedTaskLine`). A call asking the person has the question's
 * own control under its row (`CallGateContext`), and an agent's approval or question is drawn after.
 */
function ProgramRows({ detail, parent, source, gate, onGate }: { detail: TaskDetail; parent: InstanceNode; source: TranscriptSource; gate?: PendingInteraction; onGate?: (value: unknown) => void }): JSX.Element {
  const records = source.records;
  const entries = useMemo(() => weaveProgramCalls([], programCallsOf(parent, records), "task"), [parent, records]);
  // The row the gate is asked at: the asking state's newest call (`askingCallIdOf`).
  const askingCall = useMemo(() => (gate !== undefined ? askingCallIdOf(detail.instances) : undefined), [gate, detail.instances]);
  const gateAt = useCallback(
    (callId: string): ReactNode | undefined => (gate !== undefined && onGate !== undefined && callId === askingCall ? <GateSurface key={gate.requestId} pending={gate} onSubmit={onGate} plain services={source.gateServices} /> : undefined),
    [gate, onGate, askingCall, source.gateServices],
  );
  const project = source.project ?? undefined;
  const uiTask = useMemo(() => ({ taskId: detail.taskId, project }), [detail.taskId, project]);
  const startedAt = useCallback((taskId: string, nest: NestHandle): ReactNode => <StartedTaskLine taskId={taskId} project={project} nest={nest} />, [project]);
  const { approval, onApproval, question, onQuestion } = source;
  return (
    <CallGateContext.Provider value={gateAt}>
      <UiFunctionTaskContext.Provider value={uiTask}>
      <StartedTaskHostContext.Provider value={startedAt}>
        <Transcript session={null} entries={entries} working={detail.status === "running"} empty="This run has not made a call yet." />
        {approval !== undefined && onApproval !== undefined ? (
          <InlineHost>
            <ApprovalSurface key={approval.requestId} pending={approval} onDecide={onApproval} />
          </InlineHost>
        ) : null}
        {question !== undefined && onQuestion !== undefined ? (
          <InlineHost>
            <QuestionSurface key={question.requestId} pending={question} onSubmit={onQuestion} />
          </InlineHost>
        ) : null}
      </StartedTaskHostContext.Provider>
      </UiFunctionTaskContext.Provider>
    </CallGateContext.Provider>
  );
}

/** A piece's entries, as its transcript draws them, and whether its record is still being written there. */
function pieceEntriesOf(view: SessionView, turns: ConversationView["turns"] | undefined, live: LiveTail | null, piece: SessionPiece): { entries: TranscriptEntry[]; working: boolean } {
  const whole = markAnsweredQuestions(entriesOf(view, journalFor(turns ?? [], piece.node.stateId), live), piece.node.answeredQuestions);
  // A record drawn in parts is in progress only in the part that reaches its end.
  return { entries: entriesOfPart(whole, piece.part), working: writingOf(undefined, view) && partHoldsEnd(whole, piece.part) };
}

/**
 * One piece's transcript: drawn again only when its session, its turns, its live tail or the cut on offer
 * moves — not whenever the conversation around it draws (a task's other views arriving, another piece's
 * live tail).
 */
const PieceTranscript = memo(function PieceTranscript({
  piece,
  view,
  turns,
  live,
  calls,
  onCut,
  notes,
  onOpenSidechain,
  hidden,
}: {
  piece: SessionPiece;
  view: SessionView;
  turns: ConversationView["turns"] | undefined;
  live: LiveTail | null;
  calls: CallSurface;
  onCut: CutOffer | undefined;
  notes: readonly BandNote[];
  onOpenSidechain: ((node: InstanceNode, call: string, name: string) => void) | undefined;
  /** Agents' calls drawn as notes of their own (their lanes): not drawn again here. */
  hidden?: ReadonlySet<string> | undefined;
}): JSX.Element {
  const { entries: all, working } = useMemo(() => pieceEntriesOf(view, turns, live, piece), [view, turns, live, piece]);
  const entries = useMemo(() => (hidden === undefined || hidden.size === 0 ? all : all.filter((entry) => entry.kind !== "tool" || entry.sidechain === undefined || !hidden.has(entry.sidechain))), [all, hidden]);
  // The message that opened this state's conversation is where its entry into the run is: a rewind or
  // a fork from it cuts at the same journal point as the rail's entered row — for a message typed into
  // the run, before that message.
  const onEdit = useMemo<EditMessage | undefined>(() => {
    const entered = onCut !== undefined ? notes.find((note) => note.kind === "entered" && note.instanceId === piece.node.instanceId) : undefined;
    const opening = entries.find((entry): entry is Extract<typeof entry, { kind: "message" }> => entry.kind === "message" && entry.role === "user")?.turn;
    return entered !== undefined && onCut !== undefined && opening !== undefined
      ? { can: () => false, edit: () => undefined, cut: (turn) => (turn === opening ? "before" : undefined), rewind: () => onCut.rewind(entered), fork: () => onCut.fork(entered) }
      : undefined;
  }, [onCut, notes, piece, entries]);
  const openHere = useCallback((call: string, name: string) => onOpenSidechain?.(piece.node, call, name), [onOpenSidechain, piece]);
  return (
    <Transcript
      session={view}
      entries={entries}
      live={live}
      working={working}
      calls={calls}
      rails
      onEdit={onEdit}
      {...(piece.sessionId !== undefined ? { scope: piece.sessionId } : {})}
      {...(onOpenSidechain !== undefined ? { onOpenSidechain: openHere } : {})}
    />
  );
});

/**
 * An adopted task's own history, drawn inside the conversation of the task that adopted it (decision
 * 0005). The adopted task keeps its journal and records, so its history is read from it — its tree,
 * turns, sessions, records and live tail, by ITS id (`taskRun.ts`) — and drawn by the same conversation,
 * nested: no scroller, no composer, under the line. A task a conversation STARTED is drawn the same way
 * under the line its `start_task` left (`StartedTaskLine`, decision 0003's nest).
 */
export function AdoptedHistory({ taskId, source }: { taskId: string; source: TranscriptSource }): JSX.Element {
  // `useTaskRun` lays the run over a surface context; the transcript's source is the part of one it reads.
  const { detail, failed, context } = useTaskRun(taskId, source.project, source as unknown as FileSurfaceContext);
  if (failed !== null) return <NestedEmpty>{"Could not read what this task did: "}{failed}</NestedEmpty>;
  if (detail === null) return <NestedEmpty>Loading…</NestedEmpty>;
  const own: TranscriptSource = {
    ...source,
    conversation: context.conversation,
    sessions: context.sessions,
    sessionHistory: context.sessionHistory,
    records: context.records,
    liveTurn: context.liveTurn,
    onLoadSessions: context.onLoadSessions,
    project: context.project,
    // The host's gate, waits and running agent are about ITS task.
    userEvents: [],
    approval: undefined,
    onApproval: undefined,
    question: undefined,
    onQuestion: undefined,
  };
  // A rewind armed in here has no strip to ask it in.
  return <RunTranscript nested detail={detail} parent={detail.instances[0]} source={own} onArm={() => undefined} />;
}

/**
 * The quiet sentence inside an adoption's nest: it takes the note's size (11.5/12.5) and a paragraph's
 * margins of it (1em), --dim, 8 above and below.
 */
function NestedEmpty({ children }: { children: ReactNode }): JSX.Element {
  const t = useTokens();
  return (
    <Txt spec={{ voice: "app", scale: 11.5 / 12.5, color: "dim" }} paddingVertical={8} marginVertical={t.scaled("size-app", 11.5 / 12.5) as number}>
      {children}
    </Txt>
  );
}

/**
 * Follow the live edge: pinned to the end until the reader scrolls away from it, and pinned again when
 * `reset` changes (a different run is a different conversation). Spread on the `ScrollView`.
 */
export function useLiveEdge(reset: unknown): {
  ref: RefObject<ScrollViewInstance | null>;
  onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
  scrollEventThrottle: number;
  onContentSizeChange: () => void;
  onLayout: (e: { nativeEvent: { layout: { height: number } } }) => void;
  /** Where the scroller stands and how tall its viewport is, as its events last said. */
  at: RefObject<{ y: number; height: number }>;
  /** Whether it is pinned to the live edge. */
  following: () => boolean;
  /** Let go of the edge — a bookmark is about to take the reader elsewhere. */
  unpin: () => void;
} {
  const ref = useRef<ScrollViewInstance | null>(null);
  const following = useRef(true);
  const lastY = useRef(0);
  const lastSize = useRef(0);
  const at = useRef({ y: 0, height: 0 });
  useEffect(() => {
    following.current = true;
  }, [reset]);
  // One object for the scroller's life: what reads it (the Steps spy) keeps its callbacks stable.
  return useMemo(
    () => ({
      ref,
      // Only a move UP lets go of the edge, and only one the reader made: content arriving does not move
      // the offset and the pin's own scroll goes down. A new size is reported after the scroll it causes,
      // so a scroll that comes WITH a change of the content's height — the browser keeping what is on
      // screen in place while a transcript above it settles (scroll anchoring) — is the page moving, not
      // the reader, and the size change re-pins it.
      onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
        const y = contentOffset.y;
        if (y + layoutMeasurement.height >= contentSize.height - 4) following.current = true;
        else if (y < lastY.current - 1 && Math.abs(contentSize.height - lastSize.current) < 1) following.current = false;
        lastY.current = y;
        lastSize.current = contentSize.height;
        at.current = { y, height: layoutMeasurement.height };
      },
      scrollEventThrottle: 32,
      onContentSizeChange: () => {
        if (following.current) toEnd(ref.current);
      },
      onLayout: (e: { nativeEvent: { layout: { height: number } } }) => {
        at.current = { ...at.current, height: e.nativeEvent.layout.height };
        if (following.current) toEnd(ref.current);
      },
      at,
      following: () => following.current,
      unpin: () => {
        following.current = false;
      },
    }),
    [],
  );
}

/**
 * To the live edge. On web past it: the browser clamps to the true (fractional) end, where
 * `scrollToEnd` works it out from whole-pixel heights and stops a fraction short.
 */
function toEnd(view: ScrollViewInstance | null): void {
  if (view === null) return;
  if (Platform.OS === "web") view.scrollTo({ y: 1e9, animated: false });
  else view.scrollToEnd({ animated: false });
}

/**
 * `WaitingOn`: a transition parked on a gesture (`on_user_event`), drawn where the run stopped — a sheet
 * with a dashed --warn edge and no fill, its letterhead the amber title block ("waiting on you", where
 * it would go, for how long), the sentence, and the button that delivers the move.
 *
 *   the sheet              dashed, --warn 34% into --line, no ground, no shadow
 *   the button's row       row, centred, gap 10, wrapping, 11 above; the words after it app 12/12.5 --dim
 */
function WaitingOn({ request, onDeliver }: { request: PendingUserEvent; onDeliver: () => void }): JSX.Element {
  const t = useTokens();
  const look = useLook();
  const to = advanceTargetOf(request);
  const waited = useElapsed(request.at, true) ?? 0;
  const sheet = sheetLookOf(t, look);
  const size = Number(t.scaled("size-data", 11 / 12)) || 11;
  const body = { voice: "app" as const, scale: 13 / 12.5 };
  const mono = { voice: "data" as const, scale: 1 };
  return (
    <View flexDirection="column" minWidth={0}>
      <View flexDirection="column" minWidth={0} borderWidth={sheet.width} borderStyle="dashed" borderColor={(look.palette === "contrast" ? t.v("rule") : t.mix(t.v("warn"), 34, t.v("line"))) as never} borderRadius={sheet.radius} overflow="hidden">
        <View flexDirection="column" alignItems="stretch" paddingTop={13} paddingHorizontal={15} paddingBottom={15} minWidth={0}>
          <View flexDirection="row" alignItems="baseline" gap={9} marginTop={-13} marginHorizontal={-15} marginBottom={13} paddingVertical={9} paddingHorizontal={15} backgroundColor={t.mix(t.v("warn"), 14, t.v("panel")) as never} {...(edge(t, { bottom: 1 }, t.mix(t.v("warn"), 30, t.v("line")), "dashed") as object)}>
            <Icon name="clock" size={size} color={String(t.v("warn"))} box={{ alignSelf: "center" }} />
            <Txt spec={{ voice: "data", scale: 10 / 12, weight: 600, ls: 0.09, upper: true, color: "warn" }} flexShrink={0}>
              waiting on you
            </Txt>
            <Txt spec={{ voice: "data", scale: 1, weight: 600, color: "warn" }} flexShrink={0}>
              {to !== undefined ? `→ ${to}` : request.event}
            </Txt>
            <Txt spec={{ voice: "data", scale: 11 / 12, color: "warn", tabular: true }} flexShrink={0} marginLeft="auto" paddingLeft={10} opacity={0.85}>
              {durationOf(waited)}
            </Txt>
          </View>
          <Txt spec={body}>
            {to !== undefined ? (
              <>
                Move this task to <Txt spec={mono}>{to}</Txt> to carry on. Nothing downstream runs until you do.
              </>
            ) : (
              <>
                This run is waiting for <Txt spec={mono}>{request.event}</Txt>.
              </>
            )}
          </Txt>
          {to !== undefined ? (
            <View flexDirection="row" alignItems="center" gap={10} flexWrap="wrap" marginTop={11}>
              <Button kind="primary" onPress={onDeliver}>
                {`Advance to ${to}`}
              </Button>
              <Txt spec={{ voice: "app", scale: 12 / 12.5, color: "dim" }}>— or drag the card there on the board</Txt>
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}

// `collapsed` is `SessionBands.tsx`'s; exported from here too.
export { collapsed };

/** A quiet sentence where there is nothing to draw. */
export function Empty({ children }: { children: ReactNode }): JSX.Element {
  return (
    <Txt spec={{ voice: "app", scale: 13 / 12.5, color: "dim" }} paddingVertical={8}>
      {children}
    </Txt>
  );
}

/**
 * `SettledGate`: a settled gate in its state's panel — the control as answered, who answered it when the
 * control conversation did, and the record behind a toggle (12 above, its button 6 over the record).
 */
function SettledGate({ call, node, taskId, project, services }: { call: ReadCall; node: InstanceNode; taskId: string; project: string | undefined; services?: Partial<ComponentServices> | undefined }): JSX.Element {
  const [record, setRecord] = useState(false);
  const pending = useMemo(() => settledGateOf(call, node, taskId, project), [call, node, taskId, project]);
  const answered = call.error === undefined && call.result !== undefined;
  return (
    <>
      <GateSurface key={answered ? "answered" : "open"} pending={pending} onSubmit={() => undefined} settled={answered ? { value: call.result } : { value: undefined }} plain services={services} />
      {answered && node.settledBy !== undefined ? (
        <AnsweredForYou
          by={node.settledBy}
          onAnswerYourself={() => void invoke("task:answerYourself", { taskId, at: node.settledBy!.at, ...(project !== undefined && project !== "" ? { project } : {}) }).catch(() => undefined)}
        />
      ) : null}
      <View marginTop={12} minWidth={0}>
        <View alignItems="flex-start" marginBottom={6}>
          <Button kind="quiet" onPress={() => setRecord((v) => !v)}>
            {record ? "Hide the record" : "Show the record"}
          </Button>
        </View>
        {record ? <CallBlock call={call} /> : null}
      </View>
    </>
  );
}

/**
 * `SilentState`: a state with nothing to read — what it called, or what went wrong, or its inputs.
 *
 *   a call's head      row, centred, gap 7, 8 under; the Σ 13, --dim
 *   its name           the data size (12/12) in the app face, 600, --text; its status data 10/12,
 *                      0.08em, upper, --warn
 *   the slots          column, gap 4, 10 under (in a call)
 *   a slot's name      data 11/12, --dim, 2 under; its value data 12/12, --text, ellipsed
 */
function SilentState({ node, records, taskId, project }: { node: InstanceNode; records: Record<string, OperationRecordView>; taskId: string; project: string | undefined }): JSX.Element {
  const t = useTokens();
  const failure = node.operation?.status === "failed" ? node.operation.reason : undefined;
  const calls = useMemo(() => callsOf(node, records), [node, records]);
  // A call to one of the task's UI functions (decision 0035) DREW something: it is that component, with
  // the props it was called with, rather than a listing of them.
  const uiFunctions = useUiFunctionNames(taskId, project);
  // A call after a call: 14 above, 12 inside, a --line over; a told line and a call 10 apart.
  const listed = calls.map((call, i) => {
    const told = toldOf(call) !== undefined;
    const before = i === 0 ? undefined : toldOf(calls[i - 1]!) !== undefined || told ? "told" : "call";
    return (
      <View key={i} minWidth={0} {...(before === "call" ? { marginTop: 14, paddingTop: 12, ...edge(t, { top: 1 }) } : before === "told" ? { marginTop: 10 } : {})}>
        {call.kind === "function" && call.name !== undefined && call.error === undefined && uiFunctions.has(call.name) ? (
          <UiFunctionView taskId={taskId} project={project} name={call.name} props={call.args} />
        ) : (
          <CallBlock call={call} />
        )}
      </View>
    );
  });
  if (failure !== undefined) {
    return (
      <>
        {/* The failure: the reason in the data voice, --bad, in a line of the body's font. */}
        <Txt spec={{ voice: "app", scale: 13 / 12.5 }} {...({ overflowWrap: "anywhere" } as object)}>
          <Txt spec={{ voice: "data", scale: 1, color: "bad", lineHeight: 13 / 12.5 * 1.5 * 12.5 / 12 }}>{collapsed(failure)}</Txt>
        </Txt>
        {listed}
      </>
    );
  }
  if (calls.length > 0) return <>{listed}</>;
  const slots = Object.entries(node.inputs ?? {});
  if (slots.length === 0) return <Empty>Nothing was bound to this run.</Empty>;
  return <Slots slots={slots} gap={10} provenance={node.inputProvenance} />;
}

function CallBlock({ call }: { call: ReadCall }): JSX.Element {
  const t = useTokens();
  const told = toldOf(call);
  if (told !== undefined) return <ToldLine told={told} />;
  const args = Object.entries(call.args);
  return (
    <View minWidth={0}>
      <View flexDirection="row" alignItems="center" gap={7} minWidth={0} marginBottom={8}>
        <Icon name="sigma" size={13} color={String(t.v("dim"))} />
        {/* The call's name: the size is the data voice's, the face the app's. */}
        <Txt spec={{ voice: "app", scale: 1, weight: 600, color: "text" }} fontSize={t.scaled("size-data", 1)} lineHeight={t.replayed ? `${Number(t.scaled("size-data", 1.5))}px` : undefined} minWidth={0} flexShrink={1} {...(tip(call.ref ?? call.name) as object)}>
          {call.name ?? call.kind ?? "call"}
        </Txt>
        {call.status !== "completed" ? (
          <Txt spec={{ voice: "data", scale: 10 / 12, ls: 0.08, upper: true, color: "warn" }} flexShrink={0}>
            {call.status}
          </Txt>
        ) : null}
      </View>
      {args.length > 0 ? <Slots slots={args} gap={4} marginBottom={10} /> : null}
      {call.error !== undefined ? <ValueView value={call.error} label="error" /> : call.result !== undefined ? <ValueView value={call.result} label="returned" /> : null}
    </View>
  );
}

/**
 * `ToldLine`: an events automation's `notify`, settled — what it told you, and what about.
 *
 *   the line        row, wrapping, baseline, gap 2 6; the bell at 0.95em, "told you:" --dim, the text,
 *                   and what it was about (the `data-faint` register: data 0.84, --tok-hint)
 */
function ToldLine({ told }: { told: { text: string; about?: string } }): JSX.Element {
  const body = { voice: "app" as const, scale: 13 / 12.5 };
  return (
    <View flexDirection="row" flexWrap="wrap" alignItems="baseline" rowGap={2} columnGap={6} minWidth={0}>
      <Txt spec={{ ...body, scale: (13 / 12.5) * 0.95 }} flexShrink={0} aria-hidden>
        🔔
      </Txt>
      <Txt spec={{ ...body, color: "dim" }} flexShrink={0}>
        told you:
      </Txt>
      <Txt spec={body} minWidth={0} {...({ overflowWrap: "anywhere" } as object)}>
        {told.text}
      </Txt>
      {told.about !== undefined ? (
        <Txt register="data-faint" minWidth={0} {...({ overflowWrap: "anywhere" } as object)}>
          · {told.about}
        </Txt>
      ) : null}
    </View>
  );
}

/**
 * A slot's name stands in a line of the body's font (`slotLineOf`), so the line it stands in is taller
 * than it: its top sits where the two baselines meet, and the line ends at whichever bottom is lower.
 * Worked out as Blink does it — each font's ascent and descent rounded to whole pixels (DM Sans
 * 0.992 / 0.31, JetBrains Mono 1.02 / 0.3), the leading split around them.
 */
/**
 * How a value was settled (decision 0005 §4) — bound by wiring, inferred, or asked. A pill 6 after the
 * name: data 600 at 10/12.5 on a 1.6 line, padding 0 6, 1px --line (inferred --accent, asked --warn,
 * each 40 / 45% into --line).
 */
function Provenance({ via }: { via: string }): JSX.Element {
  const t = useTokens();
  const hue = via === "inferred" ? { ink: "accent", edge: t.mix(t.v("accent"), 40, t.v("line")) } : via === "asked" ? { ink: "warn", edge: t.mix(t.v("warn"), 45, t.v("line")) } : { ink: "dim", edge: t.v("line") };
  return (
    <View flexShrink={0} marginLeft={6} paddingHorizontal={6} borderWidth={1} borderStyle="solid" borderRadius={999} borderColor={hue.edge as never}>
      <Txt spec={{ voice: "data", scale: (10 / 12.5) * (12.5 / 12), weight: 600, color: hue.ink, lineHeight: 1.6 }} fontSize={t.scaled("size-app", 10 / 12.5)}>
        {via}
      </Txt>
    </View>
  );
}

function slotLineOf(t: ReturnType<typeof useTokens>): { top: number; height: number } {
  const body = Number(t.scaled("size-app", 13 / 12.5)) || 13;
  const name = Number(t.scaled("size-data", 11 / 12)) || 11;
  const top = baselineOf(body, 0.992, 0.31) - baselineOf(name, 1.02, 0.3);
  return { top, height: Math.max(top + name * 1.5 + 2, body * 1.5) - Math.min(0, top) };
}

function Slots({ slots, gap, marginBottom = 0, provenance }: { slots: [string, unknown][]; gap: number; marginBottom?: number; provenance?: InstanceNode["inputProvenance"] | undefined }): JSX.Element {
  const t = useTokens();
  const line = slotLineOf(t);
  return (
    <View flexDirection="column" gap={gap} minWidth={0} marginBottom={marginBottom}>
      {slots.map(([name, value]) => (
        <View key={name} minWidth={0}>
          <View height={line.height} flexDirection="row" alignItems="flex-start">
            <Txt spec={{ voice: "data", scale: 11 / 12, color: "dim" }} marginTop={line.top}>
              {name}
            </Txt>
            {provenance?.[name] !== undefined ? <Provenance via={provenance[name]!.via} /> : null}
          </View>
          <Txt spec={{ voice: "data", scale: 1, color: "text" }} ellip minWidth={0} {...(tip(previewOf(value as never)) as object)}>
            {previewOf(value as never)}
          </Txt>
        </View>
      ))}
    </View>
  );
}

/** A question or an approval hosted in the conversation — a 2px --accent rule over it, 12 above, 8 in. */
export function InlineHost({ children }: { children: ReactNode }): JSX.Element {
  const t = useTokens();
  return (
    <View marginTop={12} paddingTop={8} minWidth={0} {...(edge(t, { top: 2 }, "accent") as object)}>
      {children}
    </View>
  );
}
