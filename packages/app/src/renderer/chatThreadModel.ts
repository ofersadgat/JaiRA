/**
 * One conversation's STATE, as `ChatThread.tsx`'s `ChatThread` holds it — the thread read from the record,
 * the plan the composer shows, what is in flight, the draft, the armed edit, and everything derived from
 * them (the entries, the live status, the split and the seam, the cuts). No DOM here: scrolling is the
 * host's, reached through `jump`.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import type { ApprovalScope, ChatPlanView, ChatSettings, ChatThreadView, ChatUnsent, NamedRun, SessionTurn, SessionView, TaskStatus } from "@jaira/shared/browser";
import { keepDraft, useKeptDraft } from "./composerDrafts";
import { openingOf, titleOf } from "./chatWorkflow";
import type { ChatSurface, RewindOutcome } from "./chatSurface";
import type { ApprovalAnswerExtras } from "./approvalSurfaceTypes";
import { useWaiting } from "./limitsStore";
import type { NoticeAct } from "./workSummaryContext";
import { invoke, syncCache } from "./store";
import { useView, useViews } from "./useView";
import { agentTitleOf, entriesOf, journalFor, liveStatusOf, type LiveTail, type TranscriptEntry } from "./transcript";
import { contextNowOf, contextTotalOf } from "./runConversationModel";
import { conversationAnswering, isProgramConversation, openingRunAnswering, stillRunningIn } from "./childRunModel";
import { askDrawnAtItsCall } from "./approvalCall";
import { namedOf, openedByRun, programCallsOf, weaveProgramCalls, type ProgramCall } from "./programCalls";
import type { OperationRecordView, QueuedMessageView } from "@jaira/shared/browser";
import { holdsSentMessage, joinThread } from "@jaira/shared/browser";
import type { CutSide, EditMessage, MessageAt } from "./transcriptViewTypes";
import { terminals } from "./terminalStore";
import { yourCommandsNote } from "./terminalModel";

/**
 * What the box is ARMED for beyond a reply — see `EditMessage`.
 *
 * An edit sends in another message's place; a fork sends into a new conversation; a rewind sends
 * nothing at all and deletes when the banner's button is pressed. One state rather than three,
 * because they share the banner above the box and the box itself, and only one can be meant.
 * `from` is the first turn a cut would take, which is what the transcript fades from.
 *
 * A rewind that is `waiting` was told to wait for what runs to finish, and is made once nothing does;
 * one that is `busy` was answered busy by the engine although this window had not seen anything run.
 */
export type Arming =
  | { kind: "edit"; at: string; was: string }
  | { kind: "rewind"; seq: number; from: number; was: string; side: CutSide; waiting?: true; busy?: true; /** Its message is deleted, not taken back into the box. */ drop?: true }
  | { kind: "fork"; seq: number; from: number; was: string; side: CutSide };

/**
 * The key of the side the thread is ON — the branch the record chain actually walks.
 *
 * Empty because it is not a session of its own: the kept side IS this conversation, and every other
 * side is named by the id it was left behind in. See the `split` below.
 */
export const KEPT = "";

/**
 * A message this window sent, kept until the conversation holds it. `from`: the first turn it can be —
 * where the thread ended as it was sent, the turn it replaces, or 0 for the one that opened it.
 */
export interface SentMessage {
  text: string;
  from: number;
  /** How many runs here this same message had started when it was sent: one more, and it was answered ({@link unanswered}). */
  named?: number;
}

/** The turn after the last one the thread holds; with no thread, one nothing is past. */
function endOfThread(thread: ChatThreadView | null): number {
  return thread === null ? Number.POSITIVE_INFINITY : (thread.session.first ?? 0) + thread.session.turns.length;
}

/** `sent` without the last message that says `text`: one that went another way, or was never taken. */
function withoutLast(sent: readonly SentMessage[], text: string): readonly SentMessage[] {
  const at = sent.map((m) => m.text).lastIndexOf(text);
  return sent.filter((_, k) => k !== at);
}

/**
 * `sent` less the messages a workflow answered since each went (decision 0041 §7): no reply's record will hold
 * one, and the call that took it draws it. `named`: every message a run here was started by.
 */
export const unanswered = (sent: readonly SentMessage[], named: readonly string[]): readonly SentMessage[] => sent.filter((m) => saidOf(named, m.text) <= (m.named ?? 0));
const saidOf = (named: readonly string[], text: string): number => named.filter((one) => one === text).length;

/** "Holds", not "equals": the engine can add its background processes' ends to what it delivers. */
function saidIn(thread: ChatThreadView | null, text: string): boolean {
  return (thread?.session.turns ?? []).some((turn) => turn.role === "user" && holdsSentMessage(turn.text, text));
}

/**
 * Whether the conversation holds a sent message: among the turns read, or above them. A long thread is
 * read from its end (`SessionView.first`), so one that starts past where the message went has it in the
 * part not read. Looked for only among the turns read, the message a conversation opened with came back
 * under its newest reply, as still on its way, once the thread outgrew its tail (2026-12-29).
 */
export function threadHolds(thread: ChatThreadView | null, message: SentMessage): boolean {
  return (thread?.session.first ?? 0) > message.from || saidIn(thread, message.text);
}

/**
 * The messages drawn as on their way: the ones the engine says never reached the conversation and are
 * being sent again (`unsent`), then the ones this window sent that the thread does not hold yet. One
 * that is both is said once.
 */
export function pendingMessagesOf(thread: ChatThreadView | null, unsent: readonly string[], sent: readonly SentMessage[]): string[] {
  return [
    ...unsent.filter((text) => !saidIn(thread, text)),
    ...sent.filter((m) => !unsent.some((u) => holdsSentMessage(u, m.text)) && !threadHolds(thread, m)).map((m) => m.text),
  ];
}

/** What a side of a split is CALLED: the message that opens it, which is what was said differently. */
export function labelForBranch(turns: readonly SessionTurn[], fallback: string): string {
  const opening = turns.find((turn) => turn.role === "user")?.text?.trim();
  if (opening === undefined || opening === "") return fallback;
  const line = opening.split("\n").find((l) => l.trim() !== "")?.trim() ?? fallback;
  return line.length <= 40 ? line : `${line.slice(0, 37).trimEnd()}…`;
}

/**
 * What a re-read is allowed to replace a thread WITH — and it is never nothing.
 *
 * This is the rule the whole view rests on, which is why it is a named function with a test rather
 * than a `??` inside a callback. A read that fails or answers `null` is a statement about a FETCH,
 * not about the conversation: the records are on disk either way, and there is no condition under
 * which turns that were on screen a moment ago stopped having been said. So an empty answer is only
 * ever accepted as the FIRST answer — before which there is nothing to lose — and after that the
 * last good thread stands until a better one arrives.
 *
 * Every path that can answer `null` was otherwise a path that blanked the transcript: an IPC hiccup,
 * a read racing a run that had just re-entered its snapshot, a projection one refresh stale, a
 * position that momentarily resolved to nothing. None of those is a reason to show somebody an empty
 * conversation.
 *
 * Scoped by the component's `key`, which is the task: opening another conversation mounts a new
 * component with an empty thread, so this can never show one conversation's turns under another's
 * name.
 */
export function kept(was: ChatThreadView | null, next: ChatThreadView | null): ChatThreadView | null {
  return next ?? was;
}

/** The banner's name for the message a cut stands at — its first line, kept short. */
export function namedMessage(was: string): string {
  return `“${was.split("\n").find((line) => line.trim() !== "")?.trim().slice(0, 60) ?? ""}”`;
}

/** What still runs in the conversation, said — what an armed rewind would wait for or stop. */
export function runningText(running: { agent: boolean; workflow: boolean }): string | null {
  if (running.agent && running.workflow) return "The agent and a workflow it started are still running";
  if (running.agent) return "The agent is still answering";
  if (running.workflow) return "A workflow it started is still running";
  return null;
}

/** What a turn that stopped early is sent to go on: the person's next message, in the words they would type. */
const CONTINUE = "Continue.";

/** A compaction asked for with "Compact and continue": where the thread ended then, and whether its turn was seen going. */
export interface Compacting {
  taskId: string;
  from: number;
  unsent: number;
  began: boolean;
}

/**
 * Whether the compaction is over and the conversation goes on (`continue`), or came to nothing and the
 * second half goes with it (`drop`). Over is its turn seen going and then not, or its answer in the
 * thread: a compaction with nothing much to compact ends before its turn is ever seen, and one that
 * says nothing back leaves no answer to look for.
 */
export function afterCompacting(asked: Compacting, now: { taskId: string; busy: boolean; end: number; lastRole?: string | undefined; unsent: number; failed: boolean; waiting: boolean }): "wait" | "continue" | "drop" {
  if (now.taskId !== asked.taskId || now.failed || now.waiting || now.unsent > asked.unsent) return "drop";
  if (now.busy) return "wait";
  return asked.began || (now.end > asked.from && now.lastRole === "assistant") ? "continue" : "wait";
}

/**
 * What the banner over the box says while something is armed — see {@link Arming}. `running` is what
 * still runs, said by {@link runningText}: a rewind armed over it asks whether to wait or to stop.
 */
export function armingText(arming: Arming, running: string | null = null, worktree = false): string {
  if (arming.kind === "edit") return `Replacing ${namedMessage(arming.was)} — everything after it is left behind.`;
  if (arming.kind === "fork")
    return arming.side === "start"
      ? `Forking before ${namedMessage(arming.was)} — your next message starts a new conversation that shares nothing with this one. This one is not changed.`
      : `Forking ${arming.side === "before" ? "before" : "after"} ${namedMessage(arming.was)} — your next message starts a new conversation from there. This one is not changed.`;
  const where = arming.side === "after" ? `to ${namedMessage(arming.was)}` : `to before ${namedMessage(arming.was)}`;
  if (arming.waiting === true) return `Rewinding ${where} once nothing is running here${running !== null ? ` — ${running.charAt(0).toLowerCase()}${running.slice(1)}` : ""}.`;
  const what =
    arming.side === "start"
      ? // The message it opened with: nothing is left, so the conversation goes and a new one takes the words.
        `Rewind ${where} — the whole conversation is deleted${worktree ? ", with its worktree" : ""}, and the message goes back in the box of a new one. This cannot be undone.`
      : arming.side === "before"
        ? `Rewind ${where} — it and everything after it are deleted, and it goes back in the box. This cannot be undone.`
        : `Rewind ${where} — everything after it is deleted. This cannot be undone.`;
  return running !== null ? `${what} ${running}: wait for it to finish, or stop it now.` : what;
}

/** What the empty box says: a reply, what an armed edit or fork will send, or — stranded — that it starts a new conversation. */
export function replyPlaceholder(arming: Arming | null, stranded = false): string {
  if (stranded && arming === null) return "This conversation cannot be continued — a message here starts a new one in this project…";
  return arming?.kind === "edit" ? "Say this instead…" : arming?.kind === "fork" ? "Start the new conversation with…" : "Reply…";
}

/**
 * Whether a conversation can take no message and never will: there is no thread to send into, it is
 * not waiting to be placed, and either it could not be read or its task has ended (or is ending) —
 * not `queued` or `running`, which are a conversation still on its way to a thread. Unknown status
 * (the detail not read yet) is not stranded: that is a conversation still loading.
 */
export function strandedFor(at: { hasThread: boolean; notStarted: boolean; unreadable: boolean; status: TaskStatus | undefined }): boolean {
  if (at.hasThread || at.notStarted) return false;
  if (at.unreadable) return true;
  return at.status !== undefined && at.status !== "queued" && at.status !== "running";
}

/**
 * Why a conversation's run failed before it said anything: its task failed with no thread, and the
 * reason is the run's own failure (`startRun` records it as it gives back what the start took). What the
 * placement summary's start phase says, or — never placed — the conversation's error. `undefined` for
 * a conversation that has a thread (its failures are its turns'), or whose task did not fail.
 *
 * 2026-12-03: a start that threw ("several projects are open, so this call must name one") left the
 * conversation reading "Launching the agent in JaiRA", and the reason only in the log and the debug pane.
 */
export function startFailureOf(at: { hasThread: boolean; status: TaskStatus | undefined; runs?: readonly { failure?: unknown }[] | undefined; startFailure?: string | undefined }): string | undefined {
  if (at.hasThread || at.status !== "failed") return undefined;
  const failure = at.runs?.at(-1)?.failure;
  const reason = failure !== null && typeof failure === "object" && !Array.isArray(failure) ? (failure as { reason?: unknown }).reason : undefined;
  if (typeof reason === "string" && reason.trim() !== "") return reason;
  // A run that never began (its snapshot could not be made) has no run to carry its reason: the row's.
  return at.startFailure ?? "its run failed before it said anything, and left no reason";
}

/**
 * What the conversation says of a failed naming (`TaskDetail.titleFailed`): the words, and the agent whose
 * Sign in again it offers while that agent is still down (`ChatError`'s route).
 */
export function titleErrorOf(failed: { reason: string; agent?: string; signIn?: true } | undefined): { text: string; route?: string } | null {
  if (failed === undefined) return null;
  // The reason already says how to fix a refused sign-in ("run 'claude auth login'…"); the route adds the button.
  return {
    text: `This conversation could not be named: ${failed.reason}`,
    ...(failed.agent !== undefined ? { route: failed.agent } : {}),
  };
}

/**
 * Everything one conversation holds and derives — what `ChatThread` draws.
 * `jump` is the host's "scroll to the live edge", called when a message is sent.
 */
const NO_QUEUE: QueuedMessageView[] = [];

export function useChatThread(surface: ChatSurface, jump: MutableRefObject<() => void>) {
  const taskId = surface.taskId!;
  const project = surface.project ?? undefined;
  /**
   * The thread, from the window's store (decision 0018): held while this conversation is open, read
   * again whenever its records move — held still while one of its turns streams, which the live tail is
   * drawing, and read as the turn ends. The last good answer stands until a better one ({@link kept}).
   */
  const streaming = surface.live !== null;
  /**
   * The thread in parts (`chat:thread`'s `last`, `before`, `from`; `threadPart`): its end, and each
   * part above it the transcript asked for as it was read up (`earlier` below) — each sent once. The end
   * is read again as the conversation moves; should it come to start below the parts held (enough came
   * after it), it is asked for from where they end instead. Another conversation starts again.
   */
  const [parts, setParts] = useState<{ taskId: string; above: readonly number[]; from: number | null }>({ taskId, above: [], from: null });
  const own = parts.taskId === taskId ? parts : { taskId, above: [] as readonly number[], from: null };
  const threadRequest = useMemo(() => (own.from === null ? { taskId, last: THREAD_TAIL } : { taskId, from: own.from }), [taskId, own.from]);
  const aboveRequests = useMemo(() => own.above.map((before) => ({ taskId, before, last: THREAD_PART })), [taskId, own.above]);
  const held = useView("chat:thread", threadRequest, streaming);
  const aboveHeld = useViews("chat:thread", aboveRequests, streaming);
  const joined = useMemo(() => {
    const end = held.value;
    if (end === undefined || end === null) return end;
    const above: ChatThreadView[] = [];
    for (const part of aboveHeld) {
      if (part.value === undefined || part.value === null) break;
      above.push(part.value);
    }
    return joinThread(end, above);
  }, [held.value, aboveHeld]);
  const endFirst = held.value?.session.first;
  useEffect(() => {
    const top = own.above[0];
    if (own.from === null && top !== undefined && endFirst !== undefined && endFirst > top) setParts({ ...own, from: top });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endFirst, own.above, own.from]);
  const lastThread = useRef<ChatThreadView | null>(null);
  const thread = kept(lastThread.current, joined ?? null);
  lastThread.current = thread;
  /**
   * Not read yet: what else is known (the journal, the opening message) is a few lines the thread would
   * replace when it lands, so nothing is drawn until it does — a conversation comes in once, from the
   * bottom, not as one line and then another conversation (the person, 2026-12-01: "you should prevent
   * layout shift"). While a turn streams the live tail is drawn: the thread is held still meanwhile.
   */
  const reading = !streaming && thread === null && held.value === undefined && held.error === undefined;
  const [plan, setPlan] = useState<ChatPlanView | null | undefined>(undefined);
  /**
   * What the composer says: the conversation's own settings (`TaskMeta.chatSettings`), as last picked
   * in it — here, in another window, on another machine — and each change kept on it again
   * (`changeOverrides`). Read off the detail, which is this conversation's whenever there is one; an
   * answer that lands while a change of this window's is still being kept is older than it, and waits.
   */
  const ownSettings = surface.detail === null ? undefined : (surface.detail.chatSettings ?? {});
  const ownKey = ownSettings === undefined ? null : JSON.stringify(ownSettings);
  const [overrides, setOverrides] = useState<ChatSettings>(ownSettings ?? {});
  const keeping = useRef(0);
  useEffect(() => {
    if (ownSettings !== undefined && keeping.current === 0) setOverrides(ownSettings);
    // On what the settings SAY, not on the object a re-read hands back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownKey]);
  /**
   * How many messages are in flight, and what they said.
   *
   * A COUNT and a LIST rather than a boolean and a slot, because a conversation takes more than one
   * message at a time: a reply sent mid-turn joins the turn in flight (`ChatLiveState.steerable`) or
   * queues behind it, so two can be outstanding at once. With one slot the second overwrote the
   * first, and with a boolean the composer went idle the moment either of them landed.
   */
  const [sending, setSending] = useState(0);
  /** The task this conversation went on as, where a message's @ chose one of those being asked. */
  const [wentOn, setWentOn] = useState<string | null>(null);
  const [sent, setSent] = useState<readonly SentMessage[]>([]);
  /** The messages that started a workflow here, each as often as it did. */
  const namedRef = useRef<readonly string[]>([]);
  const [error, setError] = useState<string | null>(null);
  /**
   * Why the thread could not be read, while it cannot. Said rather than swallowed: a conversation
   * that failed to load used to draw exactly like one with nothing in it, which is how a misdirected
   * read ("unknown task … in <another project>") looked like a conversation whose data was gone.
   */
  const unreadable = held.error !== undefined ? `This conversation could not be read: ${held.error}` : null;
  // Kept per conversation, so leaving it and coming back finds what was being typed.
  const [draft, setDraft] = useKeptDraft(`chat:${taskId}`);
  /** Which message is being replaced, when one is — see `chat:send`'s `branchAt`. */
  const [arming, setArming] = useState<Arming | null>(null);
  /** The agent title a rename has already been asked for — see the effect that adopts it. */
  const asked = useRef<string | null>(null);

  /**
   * The conversation while it has NOT STARTED — it is being placed, or waits for a workspace with room
   * (decision 0013 §5). There is no run and no record, so what the composer's chips say is asked of the
   * state (`chat:startPlan`) under what was picked for the start it waits for; changing a chip changes
   * that start (`placement:change`), and nothing is sent.
   */
  const queued = surface.queued;
  const queuedSettings = useMemo(() => queued?.settings ?? {}, [JSON.stringify(queued?.settings ?? {})]);
  const [startPlan, setStartPlan] = useState<ChatPlanView | null>(null);
  const notStarted = queued !== undefined;
  /**
   * A conversation nothing can be said to: no thread to send into, and none coming — it could not be
   * read, or it ended without ever running (2026-11-26: one interrupted before its run began). Its box
   * starts a new conversation in this project instead ({@link strandedFor}), so its chips say what that
   * start would run, asked the same way.
   */
  const stranded = strandedFor({ hasThread: thread !== null, notStarted, unreadable: unreadable !== null, status: surface.detail?.status });
  useEffect(() => {
    if (!notStarted && !stranded) return;
    let live = true;
    // The workflow the waiting conversation was made to run, or — not read yet — the one the settings
    // name; stranded, the one a new conversation runs (`newConversation`), under the box's picks.
    const stateId = notStarted ? surface.detail?.workflow : undefined;
    void invoke("chat:startPlan", { ...(stateId !== undefined ? { stateId } : {}), overrides: notStarted ? queuedSettings : overrides, ...(project !== undefined ? { project } : {}) })
      .then((next) => live && setStartPlan(next))
      .catch(() => live && setStartPlan(null));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notStarted, stranded, queuedSettings, stranded ? overrides : null, project]);
  /**
   * The message it will open with: what was just typed here, or what the task was made with — the one
   * text input a conversation's workflow takes, whatever it is called (decision 0021).
   */
  const openingMessage = surface.opening ?? openingOf(surface.detail?.inputs);
  /** Take the waiting message back to the start page to be said again: its words go with it. */
  const takeBack = (): void => {
    if (openingMessage !== null) keepDraft(`chat:new:${project ?? ""}`, openingMessage);
    void surface.onTakeBack(taskId, project);
  };

  /**
   * The tail that was streaming, held until the record that supersedes it has arrived.
   *
   * A turn's words reach the screen twice: as fragments while it runs, then as the record once it
   * lands. The handover was a gap — main drops the live turn on the settle event, the thread is
   * re-read over IPC, and between those two the answer is on the screen in neither form. On a turn
   * that was STOPPED it is not a flicker at all: the stored copy is a hair behind what was streamed,
   * so a person who pressed stop watched the last thing they read disappear.
   *
   * Cleared in the same update as the thread it was waiting for, never on its own — two separate
   * updates would put the turn on screen twice for a frame, which is the same bug wearing the other
   * face.
   */
  const [glow, setGlow] = useState<{ tail: LiveTail; against: ChatThreadView | undefined } | null>(null);
  useEffect(() => {
    if (surface.live !== null) setGlow({ tail: surface.live, against: held.value ?? undefined });
    // Captured as the tail last stood, against the thread it was on top of.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [surface.live]);
  // Shown until the thread it was on top of has been read again — the same render the new thread
  // arrives in, so the turn is never on screen twice and never in neither form.
  const afterglow = glow !== null && glow.against === (held.value ?? undefined) ? glow.tail : null;
  /** Read again now — after this window sent something, before the change log says the record moved. */
  const read = useCallback(() => void syncCache().refresh("chat:thread", threadRequest), [threadRequest]);
  /**
   * More of the thread above what it holds (`SessionView.first`), asked by the transcript as it is read
   * up to its top; `undefined` when it holds the whole of it. What it held stands until more lands.
   */
  const heldFirst = thread?.session.first ?? 0;
  const earlier = useMemo(
    () =>
      heldFirst > 0
        ? () =>
            setParts((was) => {
              const mine = was.taskId === taskId ? was : { taskId, above: [] as readonly number[], from: null };
              // Asked once: a part on its way is not asked again.
              return mine.above.includes(heldFirst) ? was : { ...mine, above: [...mine.above, heldFirst] };
            })
        : undefined,
    [heldFirst, taskId],
  );

  // The plan is re-asked whenever the settings change or a message lands, because it reports what
  // WOULD run — and after a turn that includes which model actually answered the last one.
  useEffect(() => {
    const instanceId = thread?.instanceId;
    if (instanceId === undefined) return;
    let live = true;
    void invoke("chat:plan", { taskId, instanceId, overrides, ...(project !== undefined ? { project } : {}) })
      .then((next) => live && setPlan(next))
      .catch(() => live && setPlan(null));
    return () => {
      live = false;
    };
  }, [taskId, project, overrides, thread]);

  /**
   * Take the agent's own name for this conversation, once it has one.
   *
   * A conversation is born named after its first line, which is the best guess available before
   * anybody has answered and a poor one afterwards — "look at the failing test" names half the list.
   * An agent that writes a title into its session file (`ai-title`) has it land in the record, and
   * this is where it becomes the name in the sidebar. Claude Code writes none in a headless run, which
   * is how JaiRA runs it, so the ENGINE names a conversation itself while its first turn runs
   * (`titleConversation`, `conversationTitle.ts`); whichever lands first wins, by the rule below.
   *
   * Only while the conversation is still carrying the name it was born with. A title somebody typed
   * is a decision, and an agent that renamed it back on the next turn would be overruling them once
   * per message. Checked by RECOMPUTING the birth name from the opening message rather than by
   * storing a flag: the same rule, and nothing extra to keep in sync.
   *
   * The ref is only to keep a rename from being asked for twice while the first is in flight — the
   * guard above closes for good the moment the new title lands.
   */
  const title = surface.conversations.find((task) => task.taskId === taskId)?.title;
  useEffect(() => {
    const agent = agentTitleOf(thread?.session);
    if (agent === undefined || title === undefined || agent === title || asked.current === agent) return;
    // The thread's first message, when it holds the start; else what the conversation opened with.
    const opened = ((thread?.session.first ?? 0) === 0 ? thread?.session.turns.find((turn) => turn.role === "user")?.text : openingMessage) ?? "";
    if (title !== titleOf(opened)) return;
    asked.current = agent;
    surface.onRename(taskId, agent, project);
    // On the thread and the current name, not on `surface` — the shell rebuilds that object every
    // render, and re-walking the record's native lines on each one to reach the same answer is work
    // nobody asked for. Every input this reads that can CHANGE is in the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread, title, taskId, project, openingMessage]);

  /**
   * Send what the box holds — true when it was taken (the box empties), false when nothing took it (the
   * box keeps it). Never dropped: a send that went nowhere used to empty the box all the same, and the
   * words were gone (2026-11-26).
   */
  const send = (message: string, run?: NamedRun): boolean => {
    const instanceId = thread?.instanceId;
    // What the box was asked for, of the workflow the message starts, goes with it and is kept nowhere.
    const under: ChatSettings = run === undefined ? overrides : { ...overrides, run };
    if (instanceId === undefined) {
      // Nothing here to say it to. A conversation that will never run — it ended without a run, or
      // cannot be read — hands the message to a new conversation in this project, the start page's
      // send; one still being read or started keeps it in the box until it can take it.
      if (!stranded) return false;
      setError(null);
      setSending((n) => n + 1);
      void surface
        .onNew(message, under)
        .then((started) => {
          if (started === null) setDraft(message);
        })
        .finally(() => setSending((n) => Math.max(0, n - 1)));
      return true;
    }
    const armed = arming;
    setArming(null);
    setError(null);
    if (armed?.kind === "fork") {
      // The message starts the NEW conversation — see "task:fork" — and the shell opens it, so this
      // thread has nothing to show for it and nothing pending to keep. Before the message it opened
      // with there is nothing to share: that is simply a new conversation, under these settings.
      setSending((n) => n + 1);
      const started = armed.side === "start" ? surface.onNew(message, under) : surface.onFork(taskId, armed.seq, message, under, project);
      void started.finally(() => setSending((n) => Math.max(0, n - 1)));
      return true;
    }
    // The person's own commands since the last message go with this one (decision 0028, ruling 8) —
    // in its text, so what the agent is told is what the person sees sent.
    const yours = armed?.kind === "edit" ? [] : terminals.takeYours(taskId);
    if (yours.length > 0) message = `${message}\n\n${yourCommandsNote(yours)}`;
    deliver(instanceId, message, armed?.kind === "edit" ? armed.at : undefined, undefined, under);
    return true;
  };
  /**
   * A message on its way to the conversation — typed, or one it did not take, sent again
   * ({@link resendUnsent}) — in another message's place where `at` names one. `refused`: the engine
   * would not take it at all, which is said under the box.
   */
  const deliver = (instanceId: string, message: string, at: string | undefined, refused?: () => void, under: ChatSettings = overrides): void => {
    setSending((n) => n + 1);
    // In another message's place it lands there; else after everything the thread holds.
    const replaces = at === undefined ? undefined : thread?.points.find((point) => point.at === at)?.turn;
    setSent((was) => [...was, { text: message, from: replaces ?? endOfThread(thread), named: saidOf(namedRef.current, message) }]);
    // Sending re-pins. Typing into the box is the clearest possible statement that the live edge is
    // where you are, whatever you had scrolled up to read while composing.
    jump.current();
    void invoke("chat:send", {
      taskId,
      instanceId,
      message,
      overrides: under,
      ...(project !== undefined ? { project } : {}),
      ...(at !== undefined ? { branchAt: at } : {}),
    })
      .then((result) => {
        // WAITING for the allowance: held until the reset (drawn from the waiting list below, not as
        // a pending turn), or refused for it — then the refusal's own line, with "Try again at …",
        // says so instead of an error.
        // One of several was named and goes on: the conversation from here is that one's task.
        if (result.goesOn !== undefined) {
          setSent((was) => withoutLast(was, message));
          setWentOn(result.goesOn);
          return;
        }
        // Queued for the next `input()`: drawn from the queue now, not as a pending turn.
        if (result.queued !== undefined) {
          setSent((was) => withoutLast(was, message));
          void syncCache().refresh("chat:queue", queueRequest);
        }
        if (result.waiting !== undefined) {
          if (result.waiting.state === "waiting") setSent((was) => withoutLast(was, message));
          setError(null);
          return;
        }
        setError(result.failure ?? null);
      })
      .catch((e: unknown) => {
        // Never taken: not a message on its way any more.
        setSent((was) => withoutLast(was, message));
        refused?.();
        setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        setSending((n) => Math.max(0, n - 1));
        // Re-read through the same reader as everything else — including its rule about never
        // answering with less than there was — and let the RECORD decide when the message stops
        // being pending (see the effect below). Dropping it here was right while a send lasted the
        // whole turn and wrong the moment one could join a turn in flight: a steered send returns
        // immediately, long before the turn it joined has written anything down, so the message
        // would blink off the screen and come back a minute later.
        read();
      });
  };

  /**
   * A message stops being pending when the conversation holds it — whoever put it there.
   *
   * The comparison is against the thread rather than against the send that produced it, because the
   * two no longer coincide: a steered message is part of somebody else's turn, and a stopped one is
   * recovered from its record's request. Both land in the same place, and this is that place. Held
   * above the part the window has read counts as held ({@link threadHolds}).
   */
  useEffect(() => {
    if (thread === null || thread.session.turns.length === 0) return;
    setSent((was) => {
      const left = was.filter((m) => !threadHolds(thread, m));
      return left.length === was.length ? was : left;
    });
  }, [thread]);

  const running = surface.detail?.status === "running";
  /**
   * Whether the conversation is speaking right now — the run, or a chat turn. Only the opening message
   * moves the task's status; every message after it is a turn that moves nothing but the journal, so
   * `running` alone drew every later turn as already finished while its call was still going: no
   * rows, no pulse, a running call reading "no result was recorded". The sidebar's spinner has always
   * asked both (`answering` in the list); what is drawn live asks the same.
   *
   * Not while only a run the conversation STARTED holds the task (`start_task`, decision 0005): that
   * run is the conversation's child, so the task reads `running` — and holds a record open — for as
   * long as it works or waits on someone, and the conversation would say "Working" over an idle thread
   * and take no message. The child's state is said by its own line and its pills (`childRunModel.ts`).
   */
  const runAnswering = openingRunAnswering(surface.detail?.instances, running);
  const answering = conversationAnswering(surface.detail?.instances, running, surface.producing[taskId] ?? 0);
  /** This conversation's messages waiting for the allowance — held, or refused and set to try again. */
  const waitingHere = useWaiting().filter((item) => item.kind === "message" && item.taskId === taskId);
  /** How much the conversation has carried in all: that, and what its compactions took out of it. */
  const contextTotal = useMemo(() => contextTotalOf(thread?.session), [thread]);
  /** How full the conversation is: the reading on its last answer, or what a compaction since it left. */
  const liveEntries = (surface.live ?? afterglow)?.entries;
  const lastContext = useMemo(
    () => contextNowOf([...(thread?.session.turns ?? [])].reverse().find((turn) => turn.context !== undefined)?.context, contextTotal, liveEntries),
    [thread, contextTotal, liveEntries],
  );
  /** Compact now — the agent's own `/compact`, which only a claude agent takes. */
  const model = plan?.effective.model ?? "";
  const onCompact = /^claude-(cli|code)\//.test(model) ? (focus?: string) => send(focus !== undefined ? `/compact ${focus}` : "/compact") : undefined;

  /**
   * What a turn that stopped early offers at its end (`EventNotice.next`): Continue, said as the person's
   * next message; and where the conversation is full, the agent's compaction first, with Continue sent
   * once that is over. Stop puts the second half off: it ended what was asked for.
   */
  const [compacting, setCompacting] = useState<Compacting | null>(null);
  useEffect(() => {
    if (compacting === null) return;
    if (answering && !compacting.began && compacting.taskId === taskId) return setCompacting({ ...compacting, began: true });
    const next = afterCompacting(compacting, {
      taskId,
      busy: answering || sending > 0,
      end: endOfThread(thread),
      lastRole: thread?.session.turns.at(-1)?.role,
      unsent: thread?.unsent?.length ?? 0,
      failed: error !== null,
      waiting: waitingHere.length > 0,
    });
    if (next === "wait") return;
    setCompacting(null);
    if (next === "continue") send(CONTINUE);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compacting, answering, sending, thread, error, waitingHere.length, taskId]);
  const noticeAct: NoticeAct = (next) => {
    // Not over an armed edit or cut, which the next message sent would carry out.
    if (answering || sending > 0 || compacting !== null || arming !== null || ended) return undefined;
    if (next === "continue") return { label: "Continue", act: () => void send(CONTINUE) };
    if (onCompact === undefined) return undefined;
    return {
      label: "Compact and continue",
      act: () => {
        setCompacting({ taskId, from: endOfThread(thread), unsent: thread?.unsent?.length ?? 0, began: false });
        onCompact();
      },
    };
  };

  /**
   * Stop whatever is actually going, which is two different things.
   *
   * The FIRST message of a conversation is a run — that is what makes a conversation a task — so
   * while the task is running the thing to abort is the run, and `chat:cancel` has nothing
   * registered to reach. Every message after it is a chat turn, which is not a run and which
   * `task:cancel` in turn knows nothing about. One button, and it has to pick.
   */
  const stop = (): void => {
    // The conversation's own run — never the run it started, which a turn answering beside it is not.
    // A PROGRAM's reply is a call of its run, and stopping it must not end the program: `chat:cancel`
    // ends just the reply (decision 0029 §2).
    setCompacting(null);
    if (runAnswering && !isProgramConversation(surface.detail?.instances)) {
      surface.onCancelRun(taskId, project);
      return;
    }
    void invoke("chat:cancel", { taskId, ...(project !== undefined ? { project } : {}) }).catch(() => undefined);
  };

  /**
   * ENDED: the person ended it (`TaskDetail.ended` — its `input()` answered `null`), so it wraps up and
   * takes no more messages; the box is disabled. Said at once on the press, before the detail is read
   * again with the end in it.
   */
  const [endedHere, setEndedHere] = useState<string | null>(null);
  const ended = surface.detail?.ended === true || endedHere === taskId;
  /**
   * End it — the empty box's Stop, while it waits for the next message (`TaskSummary.waitsForMessage`).
   * Absent while it cannot be ended: answering (Stop stops the turn then), or ended already. Enter on
   * an empty box sends nothing and ends nothing.
   */
  const waitsForMessage = surface.conversations.find((task) => task.taskId === taskId)?.waitsForMessage === true;
  const end =
    waitsForMessage && !ended
      ? (): void => {
          setEndedHere(taskId);
          surface.onEnd(taskId, project);
        }
      : undefined;

  /**
   * What lets an artifact in this conversation RUN, and where a message from one lands.
   *
   * Built here because this is the first place that has all three things a grant needs: the task the
   * artifact belongs to, the project whose map holds it, and a composer for the bridge to write into.
   *
   * `onPrompt` FILLS the box rather than sending. A page a model wrote posting straight into the run
   * that produced it is a different kind of thing from rendering, and the difference is a person
   * reading the words first — so this ends at `setDraft`, and Enter is still somebody's decision.
   */
  const artifacts = useMemo(
    () => ({
      serve: (path: string) => invoke("artifact:serve", { taskId, path, ...(project !== undefined ? { project } : {}) }),
      onPrompt: (text: string) => setDraft(text),
      taskId,
      project,
    }),
    [taskId, project],
  );

  /**
   * The thread, woven with the journal and whatever is streaming right now.
   *
   * Built even with NO thread, which is the case that matters most: the opening message is a run,
   * and its record does not exist until the call settles — so for the length of the first answer the
   * live tail is the only thing there is to show. Passing a null session here is exactly what
   * `entriesOf` takes it for.
   */
  /**
   * A PROGRAM's calls besides its replies (decision 0033 §1): what it checked, what it started, read
   * off its states and their records — woven among the thread's messages as chat draws them.
   */
  const program = surface.detail?.program === true || isProgramConversation(surface.detail?.instances);
  const recordsRequest = useMemo(() => ({ taskId, lean: true, ...(surface.project !== null ? { project: surface.project } : {}) }), [taskId, surface.project]);
  const recordsHeld = useView("run:records", program ? recordsRequest : null);
  const records = useMemo<Record<string, OperationRecordView>>(() => Object.fromEntries((recordsHeld.value ?? []).map((row) => [row.recordId, row])), [recordsHeld.value]);
  const programCalls = useMemo(() => (program ? programCallsOf(surface.detail?.instances[0], records) : []), [program, surface.detail?.instances, records]);
  namedRef.current = useMemo(() => programCalls.flatMap((call) => namedOf(call) ?? []), [programCalls]);
  /**
   * The messages the conversation did not take (`ChatThreadView.unsent`), drawn under the thread as
   * not sent — each with Send again, Edit and Delete, as a queued message is drawn ({@link unsentShownOf}).
   * `resent`: the ones a Send again is on its way for, which are messages being sent, not unsent ones.
   */
  const [resent, setResent] = useState<readonly string[]>([]);
  const waitingSaid = waitingHere.map((item) => item.message ?? "").join("\u0000");
  const unsentHere = useMemo(
    () => unsentShownOf(thread?.unsent, answering || sending > 0, resent, waitingSaid === "" ? [] : waitingSaid.split("\u0000")),
    [thread, answering, sending, resent, waitingSaid],
  );
  const threadEntries = useMemo(() => {
    /**
     * The messages that have been sent and are not in the record yet, shown as the turns they are
     * about to be.
     *
     * A record lands when its call settles, so between pressing Enter and the answer arriving there
     * is nothing on disk holding what was typed — and a chat that swallows your message for thirty
     * seconds while an agent thinks is a chat you send twice. Dropped the moment the record contains
     * one, which is a comparison against the thread rather than a timer. Handed to `entriesOf` rather
     * than appended after it, so they land above the answer they provoked instead of under it.
     */
    // The opening message of a run this window did not start (a conversation that waited, and was
    // started by the engine when room opened) is the task's own input, until the record holds it.
    // One a workflow answered is drawn with the run it started (`openedByRun`).
    const opening = openedByRun(programCalls) !== undefined ? null : (surface.opening ?? (thread === null && surface.detail?.status === "running" ? openingMessage : null));
    const going = unanswered(sent, namedRef.current);
    const outstanding = opening === null ? going : [{ text: opening, from: 0 }, ...going];
    // The messages that never reached the conversation and are on their way to it again, said where
    // they were sent. One not on its way is drawn under the thread as not sent (`unsentHere`), and one
    // the conversation holds is its own turn. One sent here and failing is the same message, said once.
    const unsent = (thread?.unsent ?? []).filter((u) => u.turn === undefined && !unsentHere.includes(u)).map((u) => u.message);
    const pending = pendingMessagesOf(thread, unsent, outstanding);
    return entriesOf(
      thread?.session ?? null,
      journalFor(surface.journal?.turns ?? [], thread?.session.stateId),
      // The tail that is arriving, or the one that just stopped arriving and has not been replaced
      // by its record yet — see `afterglow`.
      surface.live ?? afterglow,
      pending,
    );
  }, [thread, surface.journal, surface.live, afterglow, surface.opening, surface.detail?.status, openingMessage, sent, unsentHere, programCalls]);
  /** "Every step" — the task view's offer of the program at the level of its calls (decision 0033 §1). */
  const [everyStep, setEveryStep] = useState(false);
  /**
   * A program's calls, where each stands in the conversation (`ChatThreadView.calls`): the program's
   * record is the conversation, and the thread the part of it the replies' records hold, so the two are
   * one sequence — a call the thread says is that message, and one above the part held is drawn when
   * that part is. Placed by the journal's order, never by clocks: a wait answered ten minutes after it
   * asked was drawn under the reply to it, a copy with no place to rewind to (2026-12-06). An engine
   * that places none leaves them woven by time, from about where the thread held begins.
   */
  const callPlaces = thread?.calls;
  const heldCalls = useMemo(() => {
    if (callPlaces !== undefined) return programCalls;
    const since = heldFirst > 0 ? thread?.session.turns.find((turn) => turn.at !== undefined)?.at : undefined;
    return since === undefined ? programCalls : programCalls.filter((call) => (call.endedAt ?? call.at) >= since - CALL_BEFORE_TURN_MS);
  }, [programCalls, heldFirst, thread, callPlaces]);
  const entries = useMemo(
    () =>
      withoutUnsentTurns(
        weaveProgramCalls(
          threadEntries,
          heldCalls,
          surface.density ?? "chat",
          undefined,
          surface.density === "task" && everyStep,
          callPlaces !== undefined ? { of: callPlaces, first: heldFirst } : undefined,
        ),
        unsentHere,
      ),
    [threadEntries, heldCalls, surface.density, everyStep, callPlaces, heldFirst, unsentHere],
  );

  /**
   * The messages QUEUED for the program's next `input()` (decision 0033 §9): sent while a reply was being
   * written, shown at once under the thread, each with Edit, Delete — and Send now, while the reply in
   * flight can take a message.
   */
  const queueRequest = useMemo(() => ({ taskId, ...(surface.project !== null ? { project: surface.project } : {}) }), [taskId, surface.project]);
  const queueHeld = useView("chat:queue", program ? queueRequest : null);
  const queuedMessages: QueuedMessageView[] = queueHeld.value?.items ?? NO_QUEUE;
  const steerable = queueHeld.value?.steerable === true;
  /**
   * The queued messages a Send now is on its way for — drawn so, and not pressed again meanwhile — and
   * those it could not join, with the line that says so. A press used to say nothing either way: one
   * that could not land put the message back looking as it was, so it read as a press that never came.
   */
  const [queueActs, setQueueActs] = useState<Readonly<Record<string, "sending" | "waits">>>({});
  const markQueued = (id: string, state: "sending" | "waits" | undefined): void =>
    setQueueActs((was) => {
      if (was[id] === state) return was;
      const { [id]: _gone, ...rest } = was;
      return state === undefined ? rest : { ...rest, [id]: state };
    });
  const actOnQueued = (id: string, action: "drop" | "sendNow"): void => {
    const item = queuedMessages.find((one) => one.id === id);
    if (action === "sendNow") {
      if (queueActs[id] === "sending") return;
      markQueued(id, "sending");
    }
    void invoke("chat:queueAct", { id, action })
      .then((result) => {
        // Joined to the reply being written: drawn as sent until the reply's record holds it, as a message
        // sent straight in is — out of the queue, it would otherwise vanish for as long as the reply runs.
        // The stream's own copy of it, once it comes, is the one drawn (`entriesOf`).
        if (result.steered === true && item !== undefined) setSent((was) => [...was, { text: item.text, from: endOfThread(thread) }]);
        if (action === "sendNow") markQueued(id, result.waits === true ? "waits" : undefined);
        return syncCache().refresh("chat:queue", queueRequest);
      })
      .catch((e: unknown) => {
        if (action === "sendNow") markQueued(id, undefined);
        setError(e instanceof Error ? e.message : String(e));
      });
  };
  /** Back into the box to be changed, and out of the queue. */
  const editQueued = (item: QueuedMessageView): void => {
    setDraft(item.text);
    actOnQueued(item.id, "drop");
  };

  /**
   * What an interrupt can reach (decision 0033 §6–§7): the program's calls in flight — a wait for the
   * person is not one. One is interrupted at once; more than one asks which (`choosing`).
   */
  const runningCalls = useMemo(() => programCalls.filter((call) => call.fn !== "input" && call.endedAt === undefined && call.status !== "completed" && call.status !== "failed"), [programCalls]);
  const [choosing, setChoosing] = useState<{ reason?: string } | null>(null);
  /** Interrupt one call — or, with `null`, every call the conversation has going — for `reason`: the queued message it makes way for. */
  const interrupt = (target: ProgramCall | null, reason?: string): void => {
    setChoosing(null);
    if (target === null) {
      void invoke("chat:cancel", { taskId, ...(project !== undefined ? { project } : {}) }).catch(() => undefined);
      return;
    }
    void invoke("task:interrupt", { taskId, target: target.instanceId, ...(reason !== undefined ? { reason } : {}), ...(project !== undefined ? { project } : {}) }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  /** Stop: the one call in flight, or the question which, when a program has several going. */
  const stopOrChoose = (): void => {
    if (program && runningCalls.length > 1) setChoosing({});
    else stop();
  };
  /**
   * Interrupt for the message queued to go next: the reason, and what the program takes at the `input()`
   * it comes to. Pressed on the queued message itself: over the box, it was a button by itself, about
   * whatever the box held (2026-12-29, the person: "the interrupt box wasnt attached to the message").
   */
  const interruptFor = (item: QueuedMessageView): void => {
    if (runningCalls.length > 1) setChoosing({ reason: item.text });
    else interrupt(runningCalls[0] ?? null, item.text);
  };

  /** The last message the conversation did not take, and why — said over the box while it is drawn as not sent. */
  const unsent = unsentHere.at(-1);

  /**
   * What the model is doing right now — read off exactly what is being rendered.
   *
   * `answering` is the journal's word rather than "the tail is not empty", because a tail outlives
   * the run that made it by a beat (see `afterglow`), and a bar that read the leftovers would keep
   * announcing a finished turn until the record landed.
   */
  const status = useMemo(() => liveStatusOf(entries, surface.live ?? afterglow, answering), [entries, surface.live, afterglow, answering]);

  /**
   * The approval, as the step it is: when the conversation holds its call (`approve_tool_call`, made by
   * the call that needs permission), the work summary draws its prompt in the step's own row. Drawn
   * under the page only when the conversation does not hold it — an ask from before the record had
   * anywhere to put it. Keyed on the request, so a second one starts with nothing lit.
   */
  const askValue = useMemo(
    () =>
      surface.approval !== undefined && surface.onApproval !== undefined
        ? {
            pending: surface.approval,
            onDecide: (decision: "allow" | "deny" | "continue", scope: ApprovalScope, extras?: ApprovalAnswerExtras) => surface.onApproval!(surface.approval!.requestId, decision, scope, extras),
          }
        : undefined,
    [surface.approval, surface.onApproval],
  );
  // Drawn at its call only where a summary really draws it; otherwise under the page (`askDrawnAtItsCall`).
  const approvalInThread = surface.approval !== undefined && askDrawnAtItsCall(entries, surface.approval, answering);

  /** Turn index → the position a replacement is sent at. Built once per thread, read per message. */
  const points = useMemo(() => new Map((thread?.points ?? []).map((p) => [p.turn, p.at] as const)), [thread]);
  /**
   * The CUTS the thread offers, by the turn each begins at — the messages whose turn the journal
   * names (see `ChatEditPoint.seq`), in order. A message is cut BEFORE itself; a reply is cut
   * AFTER, which is the same point as before the next message.
   */
  const cuts = useMemo(
    () =>
      (thread?.points ?? [])
        .filter((p): p is typeof p & { seq: number } => p.seq !== undefined)
        .map((p) => ({ turn: p.turn, seq: p.seq }))
        .sort((a, b) => a.turn - b.turn),
    [thread],
  );
  const cutAt = useCallback((turn: number): MessageCut | undefined => cutOfTurn(thread, turn), [thread]);
  /**
   * Where this conversation was FORKED FROM, drawn as a seam between the shared part and its own.
   *
   * The boundary is a journal position; the first message whose turn begins past it is the first
   * this conversation said for itself. Absent for the ordinary conversation, and set aside while an
   * edit's split is showing — two seams in one thread is a case nobody has had.
   */
  const origin = thread?.origin;
  const seam = useMemo(() => {
    if (thread === null || origin === undefined) return null;
    const firstOwn = cuts.find((c) => c.seq > origin.boundary)?.turn;
    const cut = firstOwn === undefined ? -1 : entries.findIndex((entry) => entry.kind === "message" && entry.turn !== undefined && entry.turn >= firstOwn);
    return cut < 0 ? { shared: entries, own: [] } : { shared: entries.slice(0, cut), own: entries.slice(cut) };
  }, [thread, origin, cuts, entries]);

  /**
   * The thread, cut at each place it divided, with the sides of each division beside it.
   *
   * ONE fork is handled — the newest, which is the one a reader is looking at. A conversation edited
   * three times has three, nested inside each other on the branch that was kept, and drawing them
   * all means a tab row inside a tab row inside a tab row for a case nobody has yet had. The newest
   * seam is the one that just moved, and it is the one the person is asking about.
   *
   * Split by TURN index, which every message entry carries: the entries are a weave — journal facts,
   * native lines, live fragments — so their order says nothing about conversation position, and only
   * the ones the record supplied can be placed. Everything before the first entry at or past the
   * seam is shared; the rest is the kept side.
   */
  const split = useMemo(() => {
    const fork = (thread?.forks ?? []).at(-1);
    if (fork === undefined || thread === null) return null;
    const cut = entries.findIndex((entry) => entry.kind === "message" && entry.turn !== undefined && entry.turn >= fork.turn);
    if (cut < 0) return null;
    const keptSide = entries.slice(cut);
    return {
      shared: entries.slice(0, cut),
      /**
       * OLDEST FIRST, which is what makes "2 of 2" a true sentence.
       *
       * `forks` reports the sides left behind in the order they were created — the parent's own tail
       * first, then any sibling that branched from the same position — and the side the path is on
       * is the newest of them, because it is the edit that was just made. So the kept one goes last,
       * and the mark's count reads as the attempt number it is.
       */
      branches: [
        ...fork.left.map((branch) => ({
          key: branch.sessionId,
          label: labelForBranch(branch.turns, "what was replaced"),
          // Rendered through the SAME viewer as the thread it sits beside, over a session that
          // carries this branch's turns. A second renderer for "the other side" would be a second
          // answer to what a conversation looks like.
          entries: entriesOf({ ...wholeOf(thread.session), turns: [...branch.turns] }, [], null),
        })),
        { key: KEPT, label: labelForBranch(thread.session.turns.slice(Math.max(0, fork.turn - (thread.session.first ?? 0))), "this conversation"), entries: keptSide },
      ],
    };
  }, [entries, thread]);
  /** Which side of the newest split is being read. The kept one until somebody says otherwise. */
  const [branch, setBranch] = useState(KEPT);
  // The fallback is the KEPT side by name rather than the first entry: the sides are in the order
  // they happened now, so `branches[0]` is the oldest thing the conversation said and landing there
  // by accident would mean opening a chat on a branch nobody is having.
  const shown = split?.branches.find((b) => b.key === branch) ?? split?.branches.find((b) => b.key === KEPT);
  /** Replacing, cutting and forking: the same offer on either transcript, so it is stated once. */
  /**
   * Where a pressed message is (`placeOfMessage`): read off the thread held, and — when that does not
   * say (a message taken since it was read, a part not loaded) — off the engine's thread as it is now.
   * One it still cannot place is said, under the box: the buttons are on every message the person sent,
   * and this is where one of them finds out it has nowhere to go.
   */
  const placed = (at: MessageAt, need: "branchAt" | "cut", then: (found: MessagePlace) => void): void => {
    setError(null);
    const found = placeOfMessage(thread, at);
    if (found[need] !== undefined) return then(found);
    void invoke("chat:thread", { taskId, last: 1, ...(project !== undefined ? { project } : {}) })
      .then((now) => {
        const again = placeOfMessage(now, at);
        if (again[need] !== undefined) then(again);
        else setError(need === "branchAt" ? NOT_EDITABLE : NOT_CUTTABLE);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  const placedRef = useRef(placed);
  placedRef.current = placed;
  const edit = useMemo<EditMessage>(
    () => ({
      can: (turn: number) => points.has(turn),
      everySent: true,
      edit: (at, text) =>
        placedRef.current(at, "branchAt", (found) => {
          setArming({ kind: "edit", at: found.branchAt!, was: text });
          setDraft(text);
        }),
      cut: (turn: number) => cutAt(turn)?.side,
      /**
       * ARMS a deletion: the transcript fades what would go and the banner asks, and nothing happens
       * until the banner's button is pressed. The box is left as it is until then; see
       * {@link confirmRewind} for what it holds after.
       */
      rewind: (at, text) =>
        placedRef.current(at, "cut", ({ cut }) => setArming({ kind: "rewind", seq: cut!.seq, from: cut!.from, was: text, side: cut!.side })),
      /** Arms the box: the next message starts a new conversation that shares everything before the cut. */
      fork: (at, text) =>
        placedRef.current(at, "cut", ({ cut }) => {
          setArming({ kind: "fork", seq: cut!.seq, from: cut!.from, was: text, side: cut!.side });
          setDraft("");
        }),
    }),
    [points, cutAt],
  );
  /**
   * "Send again" on a message the conversation did not take: as it was, in its own place where the
   * conversation holds it at an edit point — the wait that took it is answered again, as an edit of it
   * would be — and as a message typed again otherwise.
   */
  const resendUnsent = (one: ChatUnsent): void => {
    const instanceId = thread?.instanceId;
    if (instanceId === undefined || resent.includes(one.id)) return;
    setArming(null);
    setError(null);
    setResent((was) => [...was, one.id]);
    const at = one.turn !== undefined ? placeOfMessage(thread, { turn: one.turn }).branchAt : undefined;
    deliver(instanceId, one.message, at, () => setResent((was) => was.filter((id) => id !== one.id)));
  };
  /** Back into the box to be changed: in its own place where it has one (an edit), else as the next message. */
  const editUnsent = (one: ChatUnsent): void => {
    const at = one.turn !== undefined ? placeOfMessage(thread, { turn: one.turn }).branchAt : undefined;
    setError(null);
    if (at !== undefined) setArming({ kind: "edit", at, was: one.message });
    setDraft(one.message);
  };
  /**
   * "Delete" on one the conversation holds: ARMS the rewind that takes it out (the banner asks, as for
   * any message) — before the message the conversation opened with, that is the conversation itself.
   * `undefined` where there is no cut to make: one the conversation never held is only its failed call.
   */
  const deleteUnsentOf = (one: ChatUnsent): (() => void) | undefined => {
    const cut = one.turn !== undefined ? cutOfTurn(thread, one.turn) : undefined;
    if (cut === undefined || cut.side === "after") return undefined;
    return () => {
      setError(null);
      setArming({ kind: "rewind", seq: cut.seq, from: cut.from, was: one.message, side: cut.side, drop: true });
    };
  };
  /** What the transcript fades: everything from the cut an armed rewind would take. */
  const doomedFrom = arming?.kind === "rewind" ? arming.from : undefined;
  /** What still runs here, as far as this window has heard — what the banner offers to wait for or stop. */
  const stillRunning = stillRunningIn(surface.detail?.instances, running, surface.producing[taskId] ?? 0);
  const runningNow = stillRunning.agent || stillRunning.workflow;
  /**
   * What a rewind's answer leaves. A cut BEFORE a message deletes the person's own words with it, so
   * they come back into the box to be sent again, changed or not; a cut after a reply deletes only
   * what came after it, and the box keeps what it held. A refusal is said under the box, and nothing
   * moves. `busy` — the engine saw something run that this window had not yet — arms it again, now
   * offering to wait or to stop.
   */
  const rewound = (armed: Extract<Arming, { kind: "rewind" }>, outcome: RewindOutcome): void => {
    if (outcome === "busy") {
      setArming((now) => (now === null || now === armed ? { ...armed, busy: true } : now));
      return;
    }
    if (outcome === "deleted") {
      // Cut before the message it opened with: the conversation is gone and the window is on the start
      // page, whose box takes the words — as a conversation taken back does (`takeBack`) — unless the
      // message was deleted, not taken back.
      if (armed.drop !== true) keepDraft(`chat:new:${project ?? ""}`, armed.was);
      return;
    }
    if (outcome !== "done") setError(outcome.failure);
    else if (armed.side === "before" && armed.drop !== true) setDraft(armed.was);
    setArming((now) => (now === armed ? null : now));
    read();
  };
  /**
   * The banner's buttons. `now` (nothing seen running) and `stop` cut at once — `now` is answered
   * busy rather than stopping anything, so a turn that began after the banner was drawn is not cut off
   * by a press that never saw it; `wait` holds the rewind until nothing runs, and the effect below
   * makes it then.
   */
  const confirmRewind = (how: "now" | "stop" | "wait"): void => {
    if (arming?.kind !== "rewind") return;
    const armed = arming;
    setError(null);
    if (how === "wait") {
      setArming({ ...armed, waiting: true });
      return;
    }
    setArming(null);
    void surface.onRewind(taskId, armed.seq, project, how === "stop").then((outcome) => rewound(armed, outcome));
  };
  /**
   * The rewind that waits, made once nothing runs. Asked of the engine without stopping anything, so
   * a window a beat behind is answered `busy` and asks again a second later; one ask at a time.
   * Cancel ends the wait; leaving the conversation ends it too, since it is held here.
   */
  const waitingFor = arming?.kind === "rewind" && arming.waiting === true ? arming : null;
  const asking = useRef(false);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (waitingFor === null || runningNow || asking.current) return;
    asking.current = true;
    void surface.onRewind(taskId, waitingFor.seq, project, false).then((outcome) => {
      asking.current = false;
      if (outcome === "busy") setTimeout(() => setAgain((n) => n + 1), 1000);
      else rewound(waitingFor, outcome);
    });
    // On what it waits for and whether anything runs; `surface` is rebuilt every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waitingFor, runningNow, again, taskId, project]);
  /** The banner's Cancel: nothing armed, and the box emptied of what an edit or a fork put there. */
  const disarm = (): void => {
    if (arming?.kind !== "rewind") setDraft("");
    setArming(null);
  };

  /**
   * Whether the run is still getting going: it has somewhere to run and has said nothing — no record,
   * nothing streaming. What the placement summary's second phase is in progress for.
   */
  // A program whose first step is a call has begun too, though no agent has said a word.
  const calling = status?.kind === "running" || status?.kind === "asleep";
  const starting = running && thread === null && surface.live === null && afterglow === null && !calling;
  /** Why the run failed before it said anything ({@link startFailureOf}). */
  const startFailure = startFailureOf({ hasThread: thread !== null, status: surface.detail?.status, runs: surface.detail?.runs, startFailure: surface.detail?.startFailure });
  // Placed, the placement summary says it at the launch it stopped; never placed, it is the error.
  const startError = startFailure !== undefined && surface.detail?.placed === undefined ? `This conversation could not start: ${startFailure}` : null;

  /**
   * The composer's chips changed: kept on the conversation, so it opens with them again and its next
   * message is sent with them, and a new permission set also reaches whatever it is answering with now,
   * which decides its next call under it (`chat:settings`).
   */
  const changeOverrides = (next: ChatSettings): void => {
    setOverrides(next);
    keeping.current++;
    void invoke("chat:settings", { taskId, overrides: next, ...(project !== undefined ? { project } : {}) })
      .catch(() => undefined)
      .finally(() => {
        keeping.current--;
      });
  };

  /**
   * Interrupt one call by its state, from its own row: ONE function for the life of the conversation,
   * which calls this render's `interrupt`. It reaches every tool row through `CallInterruptContext`, so a
   * new one per render drew every row again on every keystroke in the box and every word streamed in —
   * 16,000 components a keystroke in a conversation of 29 mock-ups (2026-11-22).
   */
  const interruptLatest = useRef<(instanceId: string) => void>(() => undefined);
  interruptLatest.current = (instanceId) => interrupt(runningCalls.find((call) => call.instanceId === instanceId) ?? ({ instanceId } as ProgramCall));
  const interruptCall = useCallback((instanceId: string) => interruptLatest.current(instanceId), []);

  return {
    taskId,
    project,
    /** Whether it is a program's conversation (decision 0029), and its calls' records: which model answered what. */
    program,
    records,
    wentOn,
    reading,
    earlier,
    queued,
    queuedSettings,
    startPlan,
    openingMessage,
    takeBack,
    starting,
    startFailure,
    /** Naming it failed ({@link titleErrorOf}): said over the box, beside any error of its own. */
    titleError: titleErrorOf(surface.detail?.titleFailed),
    thread,
    plan,
    overrides,
    setOverrides: changeOverrides,
    sending,
    error: error ?? unreadable ?? unsentErrorOf(unsent, answering) ?? startError,
    /** The route the failing message went to — where the error offers a sign-in while that route is down. */
    errorRoute: routeOfModel(unsent?.model ?? plan?.effective.model),
    draft,
    setDraft,
    arming,
    /** What still runs, said — null when nothing does (and nothing was answered busy). */
    runningSaid: runningText(stillRunning) ?? (arming?.kind === "rewind" && arming.busy === true ? "Something is still running here" : null),
    /** Whether it runs in a worktree of its own — which a rewind to before its opening message deletes with it. */
    hasWorktree: surface.detail?.worktreePath !== undefined,
    disarm,
    confirmRewind,
    send,
    stranded,
    ended,
    end,
    stop: stopOrChoose,
    runningCalls,
    choosing,
    interrupt,
    interruptFor,
    cancelChoosing: () => setChoosing(null),
    /** Interrupt one call by its state, from its own row (one function throughout: see above). */
    interruptCall,
    answering,
    waitingHere,
    lastContext,
    contextTotal,
    onCompact,
    noticeAct,
    artifacts,
    entries,
    /** Whether "Every step" can be offered — a program read as its task — and whether it is on. */
    stepsOffered: program && surface.density === "task",
    everyStep,
    setEveryStep,
    queuedMessages,
    steerable,
    actOnQueued,
    queueActs,
    editQueued,
    /** The messages drawn as not sent, and their verbs. */
    unsentHere,
    resendUnsent,
    editUnsent,
    deleteUnsentOf,
    status,
    askValue,
    approvalInThread,
    origin,
    seam,
    split,
    shown,
    setBranch,
    edit,
    doomedFrom,
    afterglow,
  };
}

export type ChatThreadModel = ReturnType<typeof useChatThread>;

/** What is said under a message that never reached its conversation. */
export function unsentText(reason: string): string {
  return `Not sent — ${reason}`;
}

/**
 * What the conversation says of its last message that never reached it ({@link unsentText}) — and
 * nothing while a reply is being made: the message is being answered after all, sent again by the
 * person or by the engine once the sign-in that refused it worked (`signedInAgain`), and a reply that
 * fails too says so itself. Before, "Not sent — … sign in again" stood over a reply being written.
 */
export function unsentErrorOf(unsent: { reason: string } | undefined, answering: boolean): string | null {
  return unsent === undefined || answering ? null : unsentText(unsent.reason);
}

const NO_UNSENT: readonly ChatUnsent[] = [];

/**
 * Of the messages a conversation did not take, the ones drawn under the thread as NOT SENT. None while
 * a reply is being made or a message is on its way (`busy`): the conversation is taking a message
 * after all, and what fails then says so when it has. Not one a Send again is on its way for
 * (`resent`, by id), and not one the allowance holds (`waiting`, by its words): that one has its own
 * line, with when it is tried again.
 */
export function unsentShownOf(unsent: readonly ChatUnsent[] | undefined, busy: boolean, resent: readonly string[], waiting: readonly string[]): readonly ChatUnsent[] {
  if (unsent === undefined || busy) return NO_UNSENT;
  const shown = unsent.filter((one) => !resent.includes(one.id) && !waiting.includes(one.message));
  return shown.length === 0 ? NO_UNSENT : shown.length === unsent.length ? unsent : shown;
}

/**
 * The thread's entries without the turns drawn under it as not sent (`ChatUnsent.turn`): such a
 * message is said once, by its dashed bubble, and not above it as a message the conversation took.
 */
export function withoutUnsentTurns(entries: TranscriptEntry[], unsent: readonly ChatUnsent[]): TranscriptEntry[] {
  const held = new Set(unsent.flatMap((one) => (one.turn !== undefined ? [one.turn] : [])));
  if (held.size === 0) return entries;
  return entries.filter((entry) => !(entry.kind === "message" && entry.role === "user" && entry.turn !== undefined && held.has(entry.turn)));
}

/** Who answers a model id: the half before its first slash, or `undefined` when it names no route. */
function routeOfModel(model: string | undefined): string | undefined {
  const cut = model?.indexOf("/") ?? -1;
  return model !== undefined && cut > 0 ? model.slice(0, cut) : undefined;
}

/** The turns of a conversation's end asked for first: about thirty of its blocks, ten drawn at a time. */
const THREAD_TAIL = 150;
/** The turns of each part above it, asked as the reader comes up to the top of what is held. */
const THREAD_PART = 300;
/** How long before its turn arrives a message's `input()` call may have ended. */
const CALL_BEFORE_TURN_MS = 60_000;

/** A session counted from its start: a branch's turns are its own, wherever the thread they left began. */
function wholeOf(session: SessionView): SessionView {
  const { first: _first, ...whole } = session;
  return whole;
}

/** A cut a message is the point of: the journal position, the turn the deletion begins at, and which side of the message. */
export interface MessageCut {
  seq: number;
  from: number;
  side: CutSide;
}

/**
 * The cut `turn`'s message is the point of in `view` — see `EditMessage.cut`. A message that begins a
 * turn the journal names is cut BEFORE itself; a reply AFTER, at the next one named; the message the
 * conversation opened with before itself too, which leaves nothing (`ChatThreadView.opening`).
 */
export function cutOfTurn(view: ChatThreadView | null, turn: number): MessageCut | undefined {
  if (view === null) return undefined;
  const opened = view.opening;
  if (opened !== undefined && opened.turn === turn) return { seq: opened.seq, from: opened.turn, side: "start" };
  let next: MessageCut | undefined;
  for (const point of view.points) {
    if (point.seq === undefined) continue;
    if (point.turn === turn) return { seq: point.seq, from: point.turn, side: "before" };
    if (point.turn > turn && (next === undefined || point.turn < next.from)) next = { seq: point.seq, from: point.turn, side: "after" };
  }
  return next;
}

/** Where a pressed message is: the position a replacement is sent at (`chat:send`'s `branchAt`), and its cut. */
export interface MessagePlace {
  branchAt?: string;
  cut?: MessageCut;
}

/**
 * Where the message a press was on is in `view`: by its turn, or — one drawn from the program's own
 * record — by the call that took it (`ChatThreadView.calls`): the turn that call is said by, else, its
 * reply not recorded yet, the cut before it the journal already names (`ChatCallPlace.seq`), which
 * nothing can be sent in place of yet. Empty where `view` places it nowhere.
 */
export function placeOfMessage(view: ChatThreadView | null, at: MessageAt): MessagePlace {
  if (view === null) return {};
  const call = at.call !== undefined ? view.calls?.[at.call] : undefined;
  const turn = at.turn ?? (call?.said === true ? call.turn : undefined);
  const branchAt = turn !== undefined ? view.points.find((point) => point.turn === turn)?.at : undefined;
  const end = (view.session.first ?? 0) + view.session.turns.length;
  const cut = turn !== undefined ? cutOfTurn(view, turn) : call?.seq !== undefined ? { seq: call.seq, from: call.turn ?? end, side: "before" as const } : undefined;
  return { ...(branchAt !== undefined ? { branchAt } : {}), ...(cut !== undefined ? { cut } : {}) };
}

/** Said when an Edit finds nothing to send in the message's place. */
const NOT_EDITABLE = "This message can't be edited yet: the conversation has no place that begins with it. Its reply may not be recorded yet, or it joined a reply that was already being written.";
/** Said when a Rewind or a Fork finds no point to cut at. */
const NOT_CUTTABLE = "This message can't be rewound to or forked from yet: the conversation has no recorded point before it.";
