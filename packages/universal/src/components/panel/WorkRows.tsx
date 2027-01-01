import { useContext, useEffect, useMemo, useState, type JSX, type ReactNode } from "react";
import { Platform } from "react-native";
import { Text, View } from "@tamagui/core";
import type { JsonValue } from "@declarative-ai/json";
import { choicesOfQuestions, isComponentName, nativeShellDialect, processEnded, startedTaskOf, toolDisplayOf, workflowOutcomeOf, type AgentQuestion, type SettledByView, type TerminalSummary, type WorkflowOutcome } from "@jaira/shared/browser";
import { answersOfValue, type Answer } from "@jaira/ui/choicesModel";
import { hueOf, lineSegments } from "@jaira/ui/approvalModel";
import { aboutTokens, type EventNotice } from "@jaira/ui/eventWords";
import { retryingWordsOf, sizeOf, thoughtTime } from "@jaira/ui/liveStatusModel";
import { clockOf, useElapsed } from "@jaira/ui/runActivityModel";
import { thoughtLiveOf } from "@jaira/ui/stillRunning";
import { commandLinesOf, iconOf, takenApartOf, type EventEntry, type ThoughtEntry, type ToolEntry, type TranscriptEntry, type WorkEntry, type WritingEntry } from "@jaira/ui/transcript";
import { approvalAnswerOf, isApprovalCall, isHostCall, secondsOf, thoughtFigureOf } from "@jaira/ui/workSummary";
import { answeredGateOf } from "@jaira/ui/runConversationModel";
import { settledApprovalOf } from "@jaira/ui/settledApproval";
import { subagentLineOf } from "@jaira/ui/subagentModel";
import { ApprovalAskContext, NoticeActContext, useNow } from "@jaira/ui/workSummaryContext";
import { CallGateContext, CallInterruptContext, programCallInstance } from "@jaira/ui/programCalls";
import { askedOf, pictureOf, producedArtifact, publishedOf, shownInChain, shownOf, toolLineOf, type CallSurface, type RowMark, type RowTone } from "@jaira/ui/transcriptRows";
import type { ArtifactSurface } from "@jaira/ui/transcriptViewTypes";
import { useFilled } from "@jaira/ui/useView";
import { tip } from "@mist-weaver-framework/ui";
import { Press, Txt, edge, lengthToken } from "@mist-weaver-framework/ui";
import { useTokens, type Tokens } from "@mist-weaver-framework/ui";
import { colorOf } from "../Sidebar";
import { ChoiceList, ChoiceSteps, FieldFrame } from "../floats/Choices";
import { AnsweredApproval } from "../floats/ApprovalSurface";
import { GateSurface } from "./Gate";
import { Pulse } from "@mist-weaver-framework/ui";
import { ChildRunLine } from "../chat/ChildRun";
import { Button } from "@mist-weaver-framework/ui";
import { Icon } from "./Icon";
import { OutcomeHostContext, StartedTaskHostContext } from "./outcomeHost";
import { SubagentHostContext } from "./subagentHost";
import { ValueView } from "./ValueView";
import { PublishedView } from "./PublishedView";
import { ShownFilesView } from "./ShownFiles";
import { PublishedList } from "./PublishedList";
import { Media } from "./ValueReadings";
import { PlaceButtons } from "./PlaceButtons";
import { TerminalView } from "../terminal/TerminalView";
import { ProcessCard, useCallProcesses, useTerminalProcess } from "../process/ProcessCard";
import { useCallTerminals, useTerminal } from "../terminal/useTerminal";
import { terminalEntryOf } from "@jaira/ui/panelStack";
import { PLACES } from "@jaira/ui/splitModel";
import { moveEntry, useEntryPlaces, usePlacesHere } from "../../app/places";
import { usePhone } from "../../app/phone";
import { useNestHandle } from "../chat/StartedTaskLine";
import { UiFunctionTaskContext, useUiFunctionCall } from "../ui/UiFunction";

/**
 * The transcript's work rows: one line of work — a call, a thought, a call being written, a journal
 * fact — its glyph, what it was, when, whether it worked, and what opens under it. What each line says
 * is `transcriptRows.ts`'s `toolLineOf`, the glyph `transcript.ts`'s `iconOf`. How they look:
 *
 *   the column       column, margin 6 −6 10
 *   a row            radius 6
 *   a row's line     row, centred, gap 7, padding 3 6, radius 6, the body's 13/12.5 on 1.5;
 *                    can-open: hover --accent 9% over transparent
 *   the glyph        16 wide, centred, --dim (muted --tok-hint; warn --warn; bad --bad); the glyph 14
 *   the name         flex 0 1 auto, ellipsed, app 12/12.5 600 --text (muted --dim, bad --bad)
 *   the server       padding 0 5, radius 4, --panel-2, app 500 10.5/12.5 on 16, --dim
 *   the preview      flex 1, ellipsed, data 11.5/12 --dim (prose: app 12/12.5; warn/bad their hue)
 *   a note           row, centred, gap 5, app 11/12.5 --dim, tabular; live --accent
 *   the time         data 11/12 --dim, tabular
 *   the chevron      14 wide, --tok-hint, the chevron 13 (turned 180° open)
 *   the mark         14 wide, --ok (bad --bad), the glyph 13; "–" for a call that never answered;
 *                    a lock for a denied call — --bad on the call, --dim on the step that denied it
 *   the body         margin 1 0 6 28, padding-left 12, a 1px --rule on the left
 *   what is shown    margin 2 0 10 28
 *   a payload        padding 4 0 6; none recorded: app 11.5/12.5 italic --tok-hint
 *   a thought's text padding 4 0 6, app 12.5/12.5 on 1.6, italic, pre-wrap, --dim
 *   a command line   a part on its hue at 13% (padding 0 2 in a row), --text; what joins them --tok-hint
 */

/** How long a call runs before its row counts it: most answer sooner, and a figure that flashes past says nothing. */
const SHOWS_ELAPSED_AFTER_MS = 3_000;

/** Draws a subagent's conversation — the transcript's own component, handed in (it holds this file). */
export type TranscriptOf = (props: { entries: TranscriptEntry[]; working?: boolean | undefined; onOpenSidechain?: OpenSidechain | undefined; artifacts?: ArtifactSurface | undefined }) => JSX.Element;

/** Walk into a subagent's conversation: the call that spawned it, and its name. */
export type OpenSidechain = (call: string, name: string) => void;

/**
 * A command line in the colours of its parts: nested text, so it ellipses as one line. `tool` is the
 * call that ran it, when known — an agent's `PowerShell` line is taken apart as PowerShell.
 */
export function ShellLine({ line, padding = 2, tool }: { line: string; padding?: number; tool?: string | undefined }): JSX.Element {
  const t = useTokens();
  const dialect = tool !== undefined ? nativeShellDialect(tool) : undefined;
  const segments = useMemo(() => lineSegments(line, takenApartOf(line, dialect).requests.map((request) => ({ span: request.span, matched: [] }))), [line, dialect]);
  return (
    <>
      {segments.map((segment, at) =>
        segment.kind === "glue" ? (
          <Text key={at} color={t.v("tok-hint") as never}>
            {segment.text}
          </Text>
        ) : (
          <Text
            key={at}
            color={t.v("text") as never}
            backgroundColor={t.mix(colorOf(t, hueOf(segment.part)), 13, "transparent") as never}
            {...((Platform.OS === "web" ? { paddingHorizontal: padding, borderRadius: 4, style: { boxDecorationBreak: "clone", WebkitBoxDecorationBreak: "clone" } } : {}) as object)}
          >
            {segment.pieces.map((piece) => piece.text).join("")}
          </Text>
        ),
      )}
    </>
  );
}

const INK: Record<RowTone, { icon: string; name: string; preview: string }> = {
  plain: { icon: "dim", name: "text", preview: "dim" },
  muted: { icon: "tok-hint", name: "dim", preview: "dim" },
  warn: { icon: "warn", name: "text", preview: "warn" },
  bad: { icon: "bad", name: "bad", preview: "bad" },
};

/** `Row`: one line of work, whatever produced it. */
export function Row({
  entry,
  name,
  called,
  server,
  preview,
  command,
  tone,
  mark,
  prose = false,
  note,
  action,
  body,
  shown,
  onPress,
  pressed,
}: {
  entry: WorkEntry;
  name?: string | undefined;
  called?: string | undefined;
  server?: string | undefined;
  preview: string;
  command?: string | undefined;
  tone: RowTone;
  mark?: RowMark | undefined;
  prose?: boolean;
  note?: ReactNode;
  /** A control of the row's own (a running call's Interrupt): beside the line, never inside its button. */
  action?: ReactNode;
  body?: ReactNode;
  shown?: ReactNode;
  /** The line's press, in place of opening its body: a `start task` row opens the task it started (`StartedTaskLine`). */
  onPress?: (() => void) | undefined;
  /** With {@link onPress}: whether what it opens is open, for the chevron. */
  pressed?: boolean | undefined;
}): JSX.Element {
  const t = useTokens();
  const [bodyOpen, setOpen] = useState(false);
  const open = onPress !== undefined ? pressed === true : bodyOpen;
  const canOpen = body !== undefined || onPress !== undefined;
  const ink = INK[tone];
  const markInk = tone === "bad" ? "bad" : "ok";
  const line = (
    <>
      <View width={16} flexShrink={0} alignItems="center" justifyContent="center">
        <Icon name={iconOf(entry)} size={14} color={String(t.v(ink.icon))} />
      </View>
      {name !== undefined ? (
        <Txt spec={{ voice: "app", scale: 12 / 12.5, weight: 600, color: ink.name }} ellip flexShrink={1} minWidth={0} {...(tip(called !== undefined && called !== name ? called : undefined) as object)}>
          {name}
        </Txt>
      ) : null}
      {server !== undefined ? (
        <View flexShrink={0} paddingHorizontal={5} borderRadius={4} backgroundColor={t.v("panel-2") as never}>
          <Txt spec={{ voice: "app", scale: 10.5 / 12.5, weight: 500, color: "dim", lineHeight: { px: 16 } }} numberOfLines={1}>
            {server}
          </Txt>
        </View>
      ) : null}
      <Txt
        spec={prose ? { voice: "app", scale: 12 / 12.5, color: ink.preview } : { voice: "data", scale: 11.5 / 12, color: ink.preview }}
        ellip
        flex={1}
        minWidth={0}
        // The whole line on a hover, each of its commands on a line of its own.
        {...(tip(command !== undefined ? commandLinesOf(command, called !== undefined ? nativeShellDialect(called) : undefined) : undefined) as object)}
      >
        {command !== undefined ? <ShellLine line={command} tool={called} /> : preview}
      </Txt>
      {note !== undefined ? note : null}
      <Txt spec={{ voice: "data", scale: 11 / 12, color: "dim", tabular: true }} flexShrink={0}>
        {clockOf(entry.at)}
      </Txt>
      <View width={14} flexShrink={0} flexDirection="row">
        {canOpen ? (
          <View transform={open ? [{ rotate: "180deg" }] : []}>
            <Icon name="chevron" size={13} color={String(t.v("tok-hint"))} />
          </View>
        ) : null}
      </View>
      <View width={14} flexShrink={0} flexDirection="row">
        {mark === "ok" ? (
          <Icon name="check" size={13} color={String(t.v(markInk))} />
        ) : mark === "bad" ? (
          <Icon name="cross" size={13} color={String(t.v("bad"))} />
        ) : mark === "denied" ? (
          <Icon name="lock" size={13} color={String(t.v(tone === "bad" ? "bad" : "dim"))} />
        ) : mark === "cut" ? (
          <Txt spec={{ voice: "app", scale: 13 / 12.5, color: markInk }} {...(tip("No result was recorded") as object)}>
            –
          </Txt>
        ) : null}
      </View>
    </>
  );
  const box = { flexDirection: "row", alignItems: "center", gap: 7, width: "100%", minWidth: 0, paddingVertical: 3, paddingHorizontal: 6, borderRadius: 6 } as const;
  return (
    <View borderRadius={6} minWidth={0}>
      <View flexDirection="row" alignItems="center" minWidth={0}>
        <View flex={1} minWidth={0}>
          {canOpen ? (
            <Press onPress={onPress ?? (() => setOpen((v) => !v))} {...({ "aria-expanded": open } as object)} {...box} box={({ hovered }) => ({ backgroundColor: hovered ? t.mix(t.v("accent"), 9, "transparent") : "transparent" })}>
              {line}
            </Press>
          ) : (
            <View {...box}>{line}</View>
          )}
        </View>
        {action !== undefined ? <View flexShrink={0}>{action}</View> : null}
      </View>
      {open && body !== undefined && onPress === undefined ? (
        <View marginTop={1} marginBottom={6} marginLeft={28} paddingLeft={12} minWidth={0} {...(edge(t, { left: 1 }, "rule") as object)}>
          {body}
        </View>
      ) : null}
      {shown !== undefined ? (
        <View marginTop={2} marginBottom={10} marginLeft={28} minWidth={0}>
          {shown}
        </View>
      ) : null}
    </View>
  );
}

/** A row's note and its two moods: a live count (--accent, a pulse) and a settled figure. */
function Note({ live, children }: { live: boolean; children: string }): JSX.Element {
  return (
    <View flexShrink={0} flexDirection="row" alignItems="center" gap={5}>
      {live ? <Pulse /> : null}
      <Txt spec={{ voice: "app", scale: 11 / 12.5, color: live ? "accent" : "dim", tabular: true }} numberOfLines={1}>
        {children}
      </Txt>
    </View>
  );
}

/** `Payload`: a payload block, or the honest statement that the record kept none. */
function Payload({ label, value: held, hint, artifacts }: { label: string; value: JsonValue | undefined; hint?: string | undefined; artifacts?: ArtifactSurface | undefined }): JSX.Element {
  // Drawn only when the row is opened, so this is where a large value is fetched (decision 0018 §6).
  const value = useFilled(held);
  if (value === undefined) return <EmptyPayload>{`no ${label} was recorded`}</EmptyPayload>;
  return (
    <View paddingTop={4} paddingBottom={6} minWidth={0}>
      <ValueView value={value} label={label} {...(hint !== undefined ? { hint: { mime: hint } } : {})} {...served(artifacts)} />
    </View>
  );
}

/**
 * A shell call's whole line, opened: in its parts' colours as on the row, wrapping rather than cut, its
 * own line breaks kept, selectable — the row above can only show its start.
 */
function FullCommand({ line, tool }: { line: string; tool?: string | undefined }): JSX.Element {
  return (
    <View paddingTop={4} paddingBottom={6} minWidth={0}>
      <Txt
        spec={{ voice: "data", scale: 11.5 / 12, color: "text", lineHeight: { px: 19 } }}
        minWidth={0}
        {...(Platform.OS === "web" ? { style: { whiteSpace: "pre-wrap", overflowWrap: "anywhere", wordBreak: "break-word", userSelect: "text" } } : { selectable: true })}
      >
        <ShellLine line={line} tool={tool} />
      </Txt>
    </View>
  );
}

function EmptyPayload({ children }: { children: string }): JSX.Element {
  return (
    <Txt spec={{ voice: "app", scale: 11.5 / 12.5, italic: true, color: "tok-hint" }} paddingTop={4} paddingBottom={6}>
      {children}
    </Txt>
  );
}

/**
 * What lets an artifact in a payload RUN (`ArtifactSurface`), as a value view's props: the grant, and
 * where a message from it goes — the second only where the surface has a composer.
 */
function served(artifacts: ArtifactSurface | undefined): { serve?: ArtifactSurface["serve"]; onPrompt?: (text: string) => void } {
  if (artifacts === undefined) return {};
  return { serve: artifacts.serve, ...(artifacts.onPrompt !== undefined ? { onPrompt: artifacts.onPrompt } : {}) };
}

/** How long a tool call's process runs before its terminal opens under the row: a quick `git rev-parse` does not flash one. */
const PROCESS_SHOWN_AFTER_MS = 600;

/** Whether `ms` have passed since `since` (epoch ms); false while `since` is undefined. */
function useAfter(since: number | undefined, ms: number): boolean {
  const [passed, setPassed] = useState<number | undefined>(undefined);
  useEffect(() => {
    if (since === undefined) return;
    const left = since + ms - Date.now();
    if (left <= 0) {
      setPassed(since);
      return;
    }
    const timer = setTimeout(() => setPassed(since), left);
    return () => clearTimeout(timer);
  }, [since, ms]);
  return since !== undefined && (passed === since || Date.now() - since >= ms);
}

/** An approval's row opened: the prompt as it was answered, or what the record keeps of it where that says too little. */
function ApprovalBody({ entry, about, artifacts }: { entry: ToolEntry; about: ToolEntry | undefined; artifacts: ArtifactSurface | undefined }): JSX.Element {
  const args = useFilled(entry.args);
  const detail = useFilled(entry.detail);
  const input = useFilled(about?.args);
  const settled = useMemo(() => settledApprovalOf({ ...entry, ...(args !== undefined ? { args } : {}), ...(detail !== undefined ? { detail } : {}) }, input !== undefined ? { args: input } : undefined), [entry, args, detail, input]);
  if (settled === undefined) return <Payload label="arguments" value={entry.args} artifacts={artifacts} />;
  return (
    <View paddingTop={4} paddingBottom={6} minWidth={0}>
      <AnsweredApproval settled={settled} />
    </View>
  );
}

/** A question's row opened: the question as it was answered (`GateSurface`), as it stood under the row while it asked. */
function GateBody({ entry, artifacts, children }: { entry: ToolEntry; artifacts: ArtifactSurface | undefined; children: ReactNode }): JSX.Element {
  const args = useFilled(entry.args);
  const result = useFilled(entry.result);
  const task = useContext(UiFunctionTaskContext);
  const taskId = artifacts?.taskId ?? task?.taskId;
  const project = (artifacts?.taskId !== undefined ? artifacts.project : task?.project) ?? undefined;
  const gate = useMemo(() => answeredGateOf({ ...entry, ...(args !== undefined ? { args } : {}), ...(result !== undefined ? { result } : {}) }, taskId, project), [entry, args, result, taskId, project]);
  if (gate === undefined) return <>{children}</>;
  return (
    <View paddingTop={4} paddingBottom={6} minWidth={0}>
      <GateSurface pending={gate.pending} onSubmit={() => undefined} settled={{ value: gate.value }} plain />
    </View>
  );
}

/** `Tool`: one tool call — a line, both its halves when asked for, and what it made, drawn unasked. */
function Tool({ entry: held, about, open, sidechainOf, onOpenSidechain, artifacts, calls, transcript }: { entry: ToolEntry; about?: ToolEntry | undefined; open: boolean; sidechainOf?: ((call: string) => TranscriptEntry[]) | undefined; onOpenSidechain?: OpenSidechain | undefined; artifacts?: ArtifactSurface | undefined; calls?: CallSurface | undefined; transcript: TranscriptOf }): JSX.Element {
  const sub = held.sidechain !== undefined && sidechainOf !== undefined ? sidechainOf(held.sidechain) : undefined;
  // A doorway is drawn for a chain that is here to unfold, or one the host can walk into.
  // The approval a conversation cut off by the app closing is still waiting on: asked, though its
  // stretch is no longer being written.
  const ask = useContext(ApprovalAskContext);
  // A host with more to say about a subagent draws it instead of the fold (`subagentHost.ts`).
  const subagentHost = useContext(SubagentHostContext);
  const startedHost = useContext(StartedTaskHostContext);
  // The nest of a task this call started, shared by the row and the task's line under it.
  const nest = useNestHandle();
  const askedHere = ask?.pending.recovered === true && held.callId === ask.pending.requestId;
  // A program's call still running carries its own Interrupt (decision 0033 §6), where the thread offers one.
  const interruptCall = useContext(CallInterruptContext);
  const programState = programCallInstance(held.callId);
  const interruptible = interruptCall !== undefined && programState !== undefined && held.ok === undefined && held.result === undefined;
  // The gate a program's call is asking, drawn under its row while it asks (`CallGateContext`).
  const callGate = useContext(CallGateContext);
  // Whatever its record says: a call the app closed under reads `canceled` or `interrupted` there, while
  // the gate it parked outlives it and answering it resumes the run (`PendingInteraction.resumes`). The
  // view asks only whether this call is the one the task's pending gate is asking (`askingInstanceOf`).
  // An agent's own call asks too: a tool that puts a question mid-call (`git_push`'s publish question,
  // `PendingInteraction.callId`) is asked under its row, as a program's call is under its.
  const asked = held.callId !== undefined ? callGate?.(held.callId) : undefined;
  // A UI function's call (decision 0035): the component it drew, or the answer it was given, drawn as it is.
  const drawn = useUiFunctionCall(held, artifacts);
  const line = toolLineOf(held, open || askedHere, sub !== undefined || onOpenSidechain !== undefined, calls);
  // A shell call JaiRA ran is a terminal (decision 0028): live under its row while it runs, a press away
  // once it has ended, and placeable as an artifact is.
  const shell = line.command !== undefined && held.sidechain === undefined && !isHostCall(held) ? line.command : undefined;
  const term = useTerminal(shell !== undefined ? artifacts?.taskId : undefined, shell !== undefined ? held.callId : undefined, artifacts?.project ?? undefined);
  const termEntry = term !== undefined ? terminalEntryOf({ taskId: term.summary.taskId, project: artifacts?.project ?? undefined, callId: term.summary.callId, command: term.summary.command, dialect: term.summary.dialect }) : undefined;
  const termLit = useEntryPlaces(termEntry?.key ?? "");
  // What the call started that its task keeps (decision 0032, "The view"): a `run_in_background` call's
  // process is its terminal's, drawn as the process card, which does not fold when the call answers but
  // when the process ends; what a foreground call left running or let escape is a one-line card each.
  const shellTask = shell !== undefined ? artifacts?.taskId : undefined;
  const termProcess = useTerminalProcess(shellTask, held.callId, artifacts?.project ?? undefined);
  const callProcesses = useCallProcesses(shellTask, held.callId, artifacts?.project ?? undefined).filter((p) => p !== termProcess && p.terminal === undefined && !processEnded(p.state));
  // Any other call's processes (`git_push`'s `git push`, a merge request tool's `gh`) are terminals too,
  // one each: the one running drawn under the row once it has run a moment, all of them in its body.
  const procs = useCallTerminals(shell === undefined && held.sidechain === undefined && !isHostCall(held) ? artifacts?.taskId : undefined, held.callId, artifacts?.project ?? undefined);
  const runningProc = [...procs].reverse().find((one) => one.endedAt === undefined);
  const procShown = useAfter(runningProc?.startedAt, PROCESS_SHOWN_AFTER_MS);
  const phone = usePhone();
  const placesHere = usePlacesHere(phone);
  // What is drawn unasked under the line — a page it produced, its output, a question, an outcome —
  // has its large values fetched; the rest wait for the row to be opened (`Payload`).
  const unasked = line.shown === "produced" || line.shown === "published" || line.shown === "output" || line.shown === "asked" || line.shown === "outcome" || line.shown === "picture";
  const args = useFilled(unasked ? held.args : undefined);
  const result = useFilled(unasked ? held.result : undefined);
  const entry: ToolEntry = unasked ? { ...held, ...(args !== undefined ? { args } : {}), ...(result !== undefined ? { result } : {}) } : held;
  const { running, unanswered, pathMime } = line;
  // A task of its own the call made: its host draws the task's line, and the row's press opens it.
  const started = startedHost === undefined ? undefined : (entry.startedTask ?? (line.shown === "outcome" ? startedTaskOf(entry.name, entry.result, artifacts?.taskId) : undefined));
  const startedLine = started !== undefined ? startedHost!(started, nest) : undefined;
  // How long a call has been going, from when it was made: its own row says it wherever it is drawn, a
  // subagent's conversation included. Not a call held for permission, which has not started; nor one whose
  // terminal or conversation under the row counts it already.
  const startedAt = running && asked === undefined && held.held !== true && term === undefined && sub === undefined && !isHostCall(held) ? held.at : undefined;
  const elapsed = useElapsed(startedAt, startedAt !== undefined, 1000);
  const retrying = running ? held.retrying : undefined;
  const going =
    retrying !== undefined ? retryingWordsOf(retrying) : elapsed !== undefined && elapsed >= SHOWS_ELAPSED_AFTER_MS ? secondsOf(elapsed) : undefined;
  const head = {
    entry,
    name: line.name,
    called: line.called,
    server: line.server,
    preview: line.preview,
    command: line.command,
    prose: line.prose,
    // Asking: it waits on the person, not failed and not done.
    tone: asked !== undefined ? ("warn" as const) : line.tone,
    mark: asked !== undefined ? ("waiting" as const) : line.mark,
    // Who stopped a refused call, in grey before the time (2026-10-24, D+E).
    ...(line.note !== undefined ? { note: <Note live={false}>{line.note}</Note> } : going !== undefined ? { note: <Note live>{going}</Note> } : {}),
    ...(interruptible ? { action: <InterruptButton onPress={() => interruptCall!(programState!)} /> } : {}),
  };
  // The approval prompt, once answered, opens to the prompt as it was answered; a permission check's line is the whole of it.
  if (isHostCall(entry)) return <Row {...head} {...(isApprovalCall(entry) && approvalAnswerOf(entry) !== undefined ? { body: <ApprovalBody entry={entry} about={about} artifacts={artifacts} /> } : {})} />;
  if (term !== undefined && termEntry !== undefined) {
    const { summary } = term;
    // The same card before and after its command becomes a process (a second in): it finds the process
    // itself, and is not drawn afresh — its reading, its earlier lines — when it does.
    const card = <TerminalView taskId={summary.taskId} project={artifacts?.project ?? undefined} callId={summary.callId} command={summary.command} dialect={summary.dialect} process={termProcess} />;
    const live = termProcess !== undefined ? !processEnded(termProcess.state) : summary.endedAt === undefined;
    const briefs =
      callProcesses.length > 0 ? (
        <View flexDirection="column" gap={6} minWidth={0}>
          {callProcesses.map((p) => (
            <ProcessCard key={p.key} process={p} project={artifacts?.project ?? undefined} fill={false} brief />
          ))}
        </View>
      ) : undefined;
    // Shown somewhere else: the row carries the same three buttons, that place lit (the person's
    // amendment to round 2, 2026-11-18), and draws no second copy.
    const elsewhere = termLit.length > 0;
    const offered = PLACES.filter((place) => place === "main" || placesHere[place] || termLit.includes(place));
    const placed = elsewhere ? <PlaceButtons offered={offered} lit={termLit} onPlace={(place) => moveEntry(place, termEntry, termLit, phone)} /> : undefined;
    const failed = !live && summary.exitCode !== 0 && summary.stopped !== true;
    const last = failed ? term.screen.lastText().trim() : "";
    return (
      <Row
        {...head}
        {...(placed !== undefined ? { note: placed } : askedBackground(held) ? { note: <BackgroundTag /> } : {})}
        {...(live && !elsewhere ? { shown: briefs !== undefined ? <View flexDirection="column" gap={6} minWidth={0}>{card}{briefs}</View> : card } : briefs !== undefined ? { shown: briefs } : {})}
        {...(failed && last.length > 0 && !elsewhere && briefs === undefined
          ? {
              shown: (
                <View flexDirection="row" alignItems="center" gap={8} minWidth={0} marginTop={-2}>
                  <Txt spec={{ voice: "data", scale: 11 / 12, weight: 600, color: "bad" }}>{summary.timedOut === true ? "timed out" : `exit ${String(summary.exitCode ?? summary.signal ?? "?")}`}</Txt>
                  <Txt spec={{ voice: "data", scale: 11 / 12, color: "dim" }}>·</Txt>
                  <Txt spec={{ voice: "data", scale: 11 / 12, color: "dim" }} ellip flex={1} minWidth={0}>
                    {last}
                  </Txt>
                </View>
              ),
            }
          : {})}
        {...(!live && !elsewhere ? { body: <View paddingTop={4} paddingBottom={6} minWidth={0}>{card}</View> } : {})}
      />
    );
  }
  const shown = ((): ReactNode => {
    if (line.shown === "sidechain") {
      const hosted = subagentHost?.(entry.sidechain!);
      const door =
        hosted !== undefined ? (
          hosted
        ) : sub !== undefined ? (
          <SubagentDoor entry={entry} entries={sub} sidechainOf={sidechainOf} running={running} transcript={transcript} onOpen={onOpenSidechain} artifacts={artifacts} />
        ) : (
          <SidechainDoor call={entry.sidechain!} name={line.chainName} entries={sub} running={running} transcript={transcript} onOpen={onOpenSidechain} artifacts={artifacts} />
        );
      // What the subagent showed the person is drawn under its line, not only inside it (2026-11-13).
      const files = sub !== undefined ? shownInChain(sub, sidechainOf) : undefined;
      return files === undefined ? (
        door
      ) : (
        <>
          {door}
          <View paddingLeft={34} paddingTop={4} paddingBottom={4} minWidth={0}>
            <ShownFilesView shown={files} artifacts={artifacts} />
          </View>
        </>
      );
    }
    if (startedLine !== undefined) return startedLine;
    if (line.shown === "outcome") {
      const outcome = workflowOutcomeOf(entry.result!);
      return outcome === undefined ? null : <OutcomeNote outcome={outcome} />;
    }
    if (line.shown === "asked") {
      const asked = askedOf(entry)!;
      return (
        <>
          <AskedQuestions key={asked.answers === undefined ? "asking" : "answered"} questions={asked.questions} answers={asked.answers} />
          {entry.settledBy !== undefined ? <AnsweredForYou by={entry.settledBy} {...(calls?.onAnswerYourself !== undefined ? { onAnswerYourself: () => calls.onAnswerYourself!(entry.settledBy!) } : {})} /> : null}
        </>
      );
    }
    if (line.shown === "published") {
      // Fetched above when the answer was a placeholder; a call that published nothing draws nothing.
      const files = shownOf(entry.result);
      if (files !== undefined) return <ShownFilesView shown={files} artifacts={artifacts} />;
      const published = publishedOf(entry.result);
      return published !== undefined ? <PublishedView key={`${published.id}@${String(published.version)}`} published={published} artifacts={artifacts} follows={published.version} /> : undefined;
    }
    if (line.shown === "publishedList") return artifacts?.taskId !== undefined ? <PublishedList taskId={artifacts.taskId} project={artifacts.project} artifacts={artifacts} /> : undefined;
    if (line.shown === "produced") return <ValueView value={producedArtifact(entry.result)} {...served(artifacts)} />;
    // A screenshot, a picture off the clipboard (decision 0019): what the agent saw, drawn as it saw it.
    // Its data is nearly always a placeholder, fetched above; until it arrives, the line says so.
    if (line.shown === "picture") {
      const src = pictureOf(entry.result);
      return src !== undefined ? <Media src={src} kind="image" /> : <EmptyPayload>fetching the picture…</EmptyPayload>;
    }
    if (line.shown === "output") return <ValueView value={entry.output!.value} label={entry.output!.name ?? "output"} {...(entry.output!.schema !== undefined ? { hint: { schema: entry.output!.schema } } : {})} />;
    return undefined;
  })();
  const procCard = (one: TerminalSummary): JSX.Element => <ProcCard key={one.callId} summary={one} project={artifacts?.project ?? undefined} />;
  const live = runningProc !== undefined && procShown ? procCard(runningProc) : undefined;
  // A shell call with no terminal of JaiRA's (Claude Code's own `Bash`) whose process the task keeps: its card, one line.
  const kept =
    callProcesses.length > 0 ? (
      <View flexDirection="column" gap={6} minWidth={0}>
        {callProcesses.map((p) => (
          <ProcessCard key={p.key} process={p} project={artifacts?.project ?? undefined} fill={false} brief />
        ))}
      </View>
    ) : undefined;
  const payloads = (
    <>
      <Payload label="arguments" value={entry.args} artifacts={artifacts} />
      {unanswered ? (
        <EmptyPayload>{running ? "still running" : "no result was recorded — the conversation went on without this call answering"}</EmptyPayload>
      ) : (
        <Payload label="result" value={entry.result} hint={pathMime} artifacts={artifacts} />
      )}
    </>
  );
  return (
    <Row
      {...head}
      {...(startedLine !== undefined ? { onPress: () => nest.press.current?.(), pressed: nest.state.mode !== "shut" } : {})}
      {...(asked !== undefined ? { shown: asked } : drawn !== undefined ? { shown: drawn } : live !== undefined ? { shown: live } : kept !== undefined ? { shown: kept } : shown !== undefined ? { shown } : {})}
      body={
        <>
          {line.command !== undefined ? <FullCommand line={line.command} tool={line.called} /> : null}
          {procs.length > 0 ? (
            <View flexDirection="column" gap={6} paddingTop={4} paddingBottom={6} minWidth={0}>
              {procs.filter((one) => one !== runningProc || live === undefined).map(procCard)}
            </View>
          ) : null}
          {isComponentName(entry.fn ?? entry.name) && !unanswered ? (
            <GateBody entry={entry} artifacts={artifacts}>
              {payloads}
            </GateBody>
          ) : (
            payloads
          )}
          {entry.detail !== undefined ? <Payload label="record" value={entry.detail} hint={pathMime} artifacts={artifacts} /> : null}
          {entry.reported !== undefined ? (
            <EmptyPayload>{`the agent reported it still running ${entry.reported.count === 1 ? "once" : `${entry.reported.count} times`}, the last ${secondsOf(entry.reported.lastMs)} in`}</EmptyPayload>
          ) : null}
        </>
      }
    />
  );
}

/**
 * A process another tool call started, under its row: the card — or, while the card is placed elsewhere
 * (a split, the main view, the side panel), one line naming it with the three place buttons, that place
 * lit, and no second copy (decision 0028, ruling 2; decision 0032's view, board 4).
 */
function ProcCard({ summary, project }: { summary: TerminalSummary; project: string | undefined }): JSX.Element {
  const t = useTokens();
  const entry = useMemo(() => terminalEntryOf({ taskId: summary.taskId, project, callId: summary.callId, command: summary.command, dialect: summary.dialect }), [summary.taskId, project, summary.callId, summary.command, summary.dialect]);
  const lit = useEntryPlaces(entry.key);
  const phone = usePhone();
  const here = usePlacesHere(phone);
  if (lit.length === 0) return <TerminalView taskId={summary.taskId} project={project} callId={summary.callId} command={summary.command} dialect={summary.dialect} />;
  const offered = PLACES.filter((place) => place === "main" || here[place] || lit.includes(place));
  return (
    <View flexDirection="row" alignItems="center" gap={8} minWidth={0} paddingLeft={2}>
      <Icon name="terminal" size={13} color={String(t.v(summary.endedAt === undefined ? "accent" : "dim"))} />
      <Txt spec={{ voice: "data", scale: 11.5 / 12, weight: 600 }} ellip flexShrink={1} minWidth={0} {...(tip(summary.command) as object)}>
        {summary.command}
      </Txt>
      <View flex={1} />
      <PlaceButtons offered={offered} lit={lit} onPlace={(place) => moveEntry(place, entry, lit, phone)} />
    </View>
  );
}

/** Whether a shell call asked to run in the background (`run_in_background`). */
function askedBackground(entry: ToolEntry): boolean {
  const args = entry.args as Record<string, unknown> | null | undefined;
  return args !== null && typeof args === "object" && args["run_in_background"] === true;
}

/** `background` on a shell row that ran in the background (round 2, board 1): a pill, app 11 600, --accent on its tint. */
function BackgroundTag(): JSX.Element {
  const t = useTokens();
  return (
    <View height={19} paddingHorizontal={7} borderRadius={999} justifyContent="center" flexShrink={0} backgroundColor={t.v("tint-accent") as never}>
      <Txt spec={{ voice: "app", scale: 11 / 12.5, weight: 600, color: "accent" }} numberOfLines={1}>
        background
      </Txt>
    </View>
  );
}

/** `Thought`: one block of reasoning, and how long it took. */
function Thought({ entry, narrated, open }: { entry: ThoughtEntry; narrated?: boolean | undefined; open: boolean }): JSX.Element {
  const live = thoughtLiveOf(entry, open, narrated);
  const elapsed = useElapsed(entry.startedAt, live);
  // Done: "18 s · 2.9k tokens". Still going: how long so far, and about how much.
  const took = live ? (elapsed !== undefined ? [`Thinking for ${thoughtTime(elapsed)}`, ...(entry.tokens !== undefined ? [aboutTokens(entry.tokens)] : [])].join(", ") : undefined) : thoughtFigureOf(entry);
  return (
    <Row
      entry={entry}
      name="thinking"
      preview={entry.text.replace(/\s+/g, " ").trim()}
      tone="muted"
      prose
      {...(live || took !== undefined ? { note: <Note live={live}>{took ?? "Thinking…"}</Note> } : {})}
      {...(entry.text.length > 0
        ? {
            body: (
              <Txt spec={{ voice: "app", scale: 12.5 / 12.5, italic: true, color: "dim", lineHeight: 1.6 }} whiteSpace="pre-wrap" paddingTop={4} paddingBottom={6} {...({ overflowWrap: "anywhere" } as object)}>
                {entry.text}
              </Txt>
            ),
          }
        : {})}
    />
  );
}

/** `Writing`: a call being written — this tool, this path, this much so far. */
function Writing({ entry, open }: { entry: WritingEntry; open: boolean }): JSX.Element {
  return (
    <Row
      entry={entry}
      name={toolDisplayOf(entry.name).title}
      called={entry.name}
      preview={entry.path ?? ""}
      tone="plain"
      note={open ? <Note live>{`writing${entry.chars > 0 ? ` ${sizeOf(entry.chars)}` : "…"}`}</Note> : <Note live={false}>{`stopped while being written${entry.chars > 0 ? ` (${sizeOf(entry.chars)})` : ""}`}</Note>}
    />
  );
}

/**
 * `Notice`: a line of the conversation itself — why a turn ended, a permission refused, another model
 * answering. Its title in the row's name, the explanation after it (whole when opened), and what can be
 * done about it as a button where the thread offers one (`NoticeActContext`).
 */
function Notice({ entry, notice, artifacts }: { entry: EventEntry; notice: EventNotice; artifacts?: ArtifactSurface | undefined }): JSX.Element {
  const offered = useContext(NoticeActContext);
  const next = notice.next !== undefined ? offered?.(notice.next) : undefined;
  const more = notice.more;
  return (
    <Row
      entry={entry}
      name={notice.title}
      // Beside a button there is no room for it: the title says what happened, and the opened row the rest.
      preview={next === undefined ? (more ?? "") : ""}
      tone={entry.tone}
      prose
      {...(notice.denied !== undefined ? { mark: "denied" as const } : {})}
      {...(next !== undefined ? { action: <Button kind="ghost" onPress={next.act}>{next.label}</Button> } : {})}
      {...(more !== undefined || entry.detail !== undefined
        ? {
            body: (
              <>
                {more !== undefined ? (
                  <Txt spec={{ voice: "app", scale: 12.5 / 12.5, color: "text", lineHeight: 1.6 }} whiteSpace="pre-wrap" paddingTop={4} paddingBottom={6} {...({ overflowWrap: "anywhere" } as object)}>
                    {more}
                  </Txt>
                ) : null}
                {entry.detail !== undefined ? <Payload label="detail" value={entry.detail} artifacts={artifacts} /> : null}
              </>
            ),
          }
        : {})}
    />
  );
}

/** `Work`: one entry of work, dispatched by kind. All four land on the same {@link Row}. */
export function Work({
  entry,
  about,
  open,
  sidechainOf,
  onOpenSidechain,
  artifacts,
  narrated,
  calls,
  transcript,
}: {
  entry: WorkEntry;
  /** For an approval's row: the call it was about, when that is another row. */
  about?: ToolEntry | undefined;
  open: boolean;
  sidechainOf?: ((call: string) => TranscriptEntry[]) | undefined;
  onOpenSidechain?: OpenSidechain | undefined;
  /** How an artifact in a payload runs, and where its messages go. */
  artifacts?: ArtifactSurface | undefined;
  narrated?: boolean | undefined;
  calls?: CallSurface | undefined;
  transcript: TranscriptOf;
}): JSX.Element {
  if (entry.kind === "tool") return <Tool entry={entry} about={about} open={open} sidechainOf={sidechainOf} onOpenSidechain={onOpenSidechain} artifacts={artifacts} calls={calls} transcript={transcript} />;
  if (entry.kind === "thought") return <Thought entry={entry} open={open} narrated={narrated} />;
  if (entry.kind === "writing") return <Writing entry={entry} open={open} />;
  if (entry.notice !== undefined) return <Notice entry={entry} notice={entry.notice} artifacts={artifacts} />;
  return (
    <Row
      entry={entry}
      preview={entry.text}
      tone={entry.tone === "plain" ? "muted" : entry.tone}
      prose
      {...(entry.detail !== undefined ? { body: <Payload label="detail" value={entry.detail} artifacts={artifacts} /> } : {})}
    />
  );
}

/** The column rows stand in, pulled out by their own padding. */
export function WorkColumn({ children, ...box }: { children: ReactNode } & Record<string, unknown>): JSX.Element {
  return (
    <View flexDirection="column" minWidth={0} marginTop={6} marginHorizontal={-6} marginBottom={10} {...box}>
      {children}
    </View>
  );
}

/**
 * `SubagentDoor`: a subagent under the call that started it, drawn the way a run a conversation started
 * is (`ChildRunLine`, the person 2026-11-12: "the same way as viewing a nested workflow") wherever no host
 * draws more (`SubagentHostContext`): go in (the host's `onOpen`: the trail, the panel's stack), what it
 * is doing, "N steps · time ⌄", and its conversation opened in place. Read from its entries alone
 * (`subagentLineOf`).
 */
function SubagentDoor({ entry, entries, sidechainOf, running, transcript: Inner, onOpen, artifacts }: { entry: ToolEntry; entries: TranscriptEntry[]; sidechainOf?: ((call: string) => TranscriptEntry[]) | undefined; running: boolean; transcript: TranscriptOf; onOpen?: OpenSidechain | undefined; artifacts?: ArtifactSurface | undefined }): JSX.Element {
  const [open, setOpen] = useState(false);
  const now = useNow(running);
  const read = subagentLineOf(entry, entries, sidechainOf, running);
  if (read === undefined) return <></>;
  const { sub, waits } = read;
  const took = sub.startedAt === undefined ? "" : `${secondsOf(Math.max(0, (sub.running ? now : (sub.lastAt ?? sub.startedAt)) - sub.startedAt))}${sub.running ? " so far" : ""}`;
  return (
    <ChildRunLine
      verb={sub.kind ?? "agent"}
      name={sub.name}
      goTitle={`open ${sub.name}'s conversation`}
      waits={waits}
      running={waits.length === 0 && sub.step !== undefined ? { step: sub.step.step, path: sub.step.path } : undefined}
      steps={sub.steps}
      took={took}
      open={open}
      onToggle={() => setOpen((was) => !was)}
      {...(onOpen !== undefined ? { onWalkIn: () => onOpen(entry.sidechain!, sub.name) } : {})}
    >
      {open ? <Inner entries={entries} working={running} onOpenSidechain={onOpen} artifacts={artifacts} /> : null}
    </ChildRunLine>
  );
}

/**
 * `SidechainDoor`: a subagent's conversation under the call that spawned it — a line naming it that
 * unfolds it here (the same transcript, one step further in). Walking into it is the host's: `onOpen`,
 * handed on to the conversation inside, whose own doorways walk further in.
 *
 *   the door             margin 2 0 6, padding 2 0 2 12 (open: 6 above)
 *   its head             row, centred, gap 8, app 11/12.5, upper, 0.04em, --dim; 4 under while open
 *   the fold             inline row, centred, gap 4, hovered --text; the chevron turned −90° shut
 *   "walk in →"          pushed right, padding 0 2, --accent
 */
function SidechainDoor({ call, name, entries, running, transcript: Inner, onOpen, artifacts }: { call: string; name: string; entries: TranscriptEntry[] | undefined; running: boolean; transcript: TranscriptOf; onOpen?: OpenSidechain | undefined; artifacts?: ArtifactSurface | undefined }): JSX.Element {
  const t = useTokens();
  const [open, setOpen] = useState(false);
  const messages = entries?.filter((entry) => entry.kind === "message").length ?? 0;
  const words = { voice: "app" as const, scale: 11 / 12.5, color: "dim", upper: true, ls: 0.04 };
  return (
    <View minWidth={0} marginTop={2} marginBottom={6} paddingTop={open ? 6 : 2} paddingBottom={2} paddingLeft={12}>
      <View flexDirection="row" alignItems="center" gap={8} marginBottom={open ? 4 : 0} minWidth={0}>
        {entries !== undefined ? (
          <Press onPress={() => setOpen((was) => !was)} {...({ "aria-expanded": open } as object)} flexDirection="row" alignItems="center" gap={4} flexShrink={1} minWidth={0}>
            {({ hovered }) => (
              <>
                <View width={14} flexShrink={0} transform={open ? [] : [{ rotate: "-90deg" }]}>
                  <Icon name="chevron" size={13} color={String(t.v("tok-hint"))} />
                </View>
                <Txt spec={{ ...words, color: hovered ? "text" : "dim" }} numberOfLines={1}>
                  {`Subagent conversation · ${messages === 1 ? "1 message" : `${messages} messages`}${running ? " · working" : ""}`}
                </Txt>
              </>
            )}
          </Press>
        ) : (
          <Txt spec={words}>Subagent conversation</Txt>
        )}
        {onOpen !== undefined ? (
          <Press onPress={() => onOpen(call, name)} marginLeft="auto" flexShrink={0} paddingHorizontal={2}>
            <Txt spec={{ ...words, color: "accent" }} numberOfLines={1}>
              walk in →
            </Txt>
          </Press>
        ) : null}
      </View>
      {open && entries !== undefined ? <Inner entries={entries} working={running} onOpenSidechain={onOpen} artifacts={artifacts} /> : null}
    </View>
  );
}

/**
 * `AskedQuestions`: the agent's question as the person saw it, with what they answered — the same
 * chooser the dialog drew, inert.
 */
function AskedQuestions({ questions, answers }: { questions: AgentQuestion[]; answers: Record<string, JsonValue> | undefined }): JSX.Element {
  const choices = useMemo(() => choicesOfQuestions(questions), [questions]);
  const [state, setState] = useState<Record<string, Answer>>(() => answersOfValue(choices, answers === undefined ? undefined : { answers }));
  return (
    // One question stands 6 under its row: the chooser's own 14 above, less 10, on the shown row's 2.
    // Several questions start at their step line, 0 above; the stepper spaces itself (`asked`).
    // Not in a gate's frame: a field's label is bare, 0 above and --text.
    <FieldFrame.Provider value={false}>
    <View testID="asked" minWidth={0} marginTop={choices.length > 1 ? 0 : -10}>
      {choices.length > 1 ? (
        <ChoiceSteps choices={choices} answers={state} onAnswer={(question, next) => setState((prev) => ({ ...prev, [question]: next }))} onSubmit={() => undefined} readOnly asked />
      ) : (
        <ChoiceList choices={choices} answers={state} onAnswer={(question, next) => setState((prev) => ({ ...prev, [question]: next }))} readOnly />
      )}
    </View>
    </FieldFrame.Provider>
  );
}

/**
 * `AnsweredForYou`: a question the control conversation answered — who, how sure, and the way back.
 *
 *   the line          row, centred, gap 8, 8 above, padding 8 10, radius --control-radius, app 12.5/12.5;
 *                     --accent 8% into --panel, 1px --accent 32% into --line; the glyph 14 --accent;
 *                     who answered 700; the confidence data at app 11/12.5, --dim
 */
export function AnsweredForYou({ by, onAnswerYourself }: { by: SettledByView; onAnswerYourself?: (() => void) | undefined }): JSX.Element {
  const t = useTokens();
  const words = { voice: "app" as const, scale: 1, color: "text" };
  return (
    <View
      testID="answered-for-you"
      flexDirection="row"
      alignItems="center"
      gap={8}
      marginTop={8}
      paddingVertical={8}
      paddingHorizontal={10}
      borderRadius={lengthToken(t, "control-radius", 7) as never}
      borderWidth={1}
      borderStyle="solid"
      borderColor={t.mix(t.v("accent"), 32, t.v("line")) as never}
      backgroundColor={t.mix(t.v("accent"), 8, t.v("panel")) as never}
    >
      <Icon name="think" size={14} color={String(t.v("accent"))} />
      <Txt spec={words} flexShrink={1}>
        Answered for you by <Txt spec={{ ...words, weight: 700 }}>the conversation</Txt>{" "}
        <Txt spec={{ voice: "data", scale: 11 / 12.5, color: "dim" }} fontSize={t.scaled("size-app", 11 / 12.5)}>
          · confidence {by.confidence.toFixed(2)}
        </Txt>
      </Txt>
      <View flex={1} />
      {onAnswerYourself !== undefined ? (
        <Button kind="quiet" onPress={onAnswerYourself}>
          Answer it yourself
        </Button>
      ) : null}
    </View>
  );
}

/**
 * `OutcomeNote`: what a `move` or a `start` DID — the note the rail draws, under the call.
 *
 *   the note          row, baseline, gap 8, padding 4, app 11.5/12.5, --dim; the glyph 1em, centred;
 *                     the name 600 --text; the state ellipsed, at most 30%, in the note's own face
 */
export function OutcomeNote({ outcome }: { outcome: WorkflowOutcome }): JSX.Element {
  const t = useTokens();
  // A host with more to say about the run this call started draws it instead (`outcomeHost.ts`).
  const hosted = useContext(OutcomeHostContext)?.(outcome);
  if (hosted !== undefined) return <>{hosted}</>;
  const { verb, standsAt: where, workflow, adoptedAs, held, through } = outcome;
  const size = Number(t.scaled("size-app", 11.5 / 12.5)) || 11.5;
  const words = { voice: "app" as const, scale: 11.5 / 12.5, color: "dim" };
  const b = { ...words, weight: 600, color: "text" };
  const state = (text: string): JSX.Element => (
    <Txt spec={words} ellip flexShrink={0} maxWidth="30%" {...(tip(text) as object)}>
      {text}
    </Txt>
  );
  return (
    <View role="note" flexDirection="row" alignItems="baseline" gap={8} padding={4} minWidth={0}>
      <Icon name="workflow" size={size} color={String(t.v("dim"))} box={{ alignSelf: "center" }} />
      <Txt spec={words} flexShrink={0}>
        {verb}
      </Txt>
      {verb === "fast-forwarding to" ? (
        <>
          <Txt spec={words} minWidth={0} flexShrink={1} {...({ overflowWrap: "anywhere" } as object)}>
            <Txt spec={b}>{where.split("/").pop()}</Txt>
            {through !== undefined && through.length > 0 ? ` · through ${through.join(", ")}` : null}
          </Txt>
          {workflow !== undefined ? state(workflow) : null}
        </>
      ) : (
        <>
          {adoptedAs !== undefined && workflow !== undefined ? (
            <Txt spec={words} minWidth={0} flexShrink={1} {...({ overflowWrap: "anywhere" } as object)}>
              <Txt spec={b}>{workflow}</Txt> as {adoptedAs} · standing at
            </Txt>
          ) : held === true ? (
            <Txt spec={words} minWidth={0} flexShrink={1}>
              one task per element, held · standing at
            </Txt>
          ) : null}
          {state(where)}
        </>
      )}
    </View>
  );
}

export type { Tokens };

/** A running program call's own Interrupt, on its row (decision 0033 §6): app 11/12.5 --bad, hovered on --bad 12%. */
function InterruptButton({ onPress }: { onPress: () => void }): JSX.Element {
  const t = useTokens();
  return (
    <Press onPress={onPress} title="Interrupt this call — the program may catch it and go on" paddingVertical={1} paddingHorizontal={6} borderRadius={5} box={({ hovered }) => ({ backgroundColor: hovered ? t.mix(t.v("bad"), 12, "transparent") : "transparent" })}>
      <Txt spec={{ voice: "app", scale: 11 / 12.5, color: "bad", lineHeight: 1 }}>Interrupt</Txt>
    </Press>
  );
}
