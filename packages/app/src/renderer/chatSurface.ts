/**
 * The Chat view's surface, assembled from the store — what the Chat room, its drawers and its title
 * draw from (`useChatSurface`, `packages/universal/src/components/chat/surface.ts`).
 */
import type { AppState, useApp } from "./store";
import type { CallView } from "./callRenderers";
import { askOfTask } from "./approvalCall";
import { chatProjectOf, conversationStartOf, type ConversationStart } from "./chatWorkflow";
import { parkedGateOf } from "./panelHost";
import { askedAtOf, workedAtOf } from "./ringModel";
import { liveKindsOf } from "./pillModel";
import type {
  ApprovalScope,
  ChatSettings,
  ConversationView,
  PendingApproval,
  PendingInteraction,
  PendingQuestion,
  QueuedPlacement,
  RunTarget,
  TaskDetail,
  TaskSummary,
} from "@jaira/shared/browser";
import type { ApprovalAnswerExtras } from "./approvalSurfaceTypes";
import type { LiveTail } from "./transcript";
import { filterTargetOf } from "./scopeModel";

/** What the Chat view needs from the shell. Assembled by {@link chatSurfaceOf}. */
/**
 * How a conversation's rewind ended: cut, put off because something still runs, refused (why), or —
 * cut to before its opening message — the conversation deleted, and the window on a new one.
 */
export type RewindOutcome = "done" | "busy" | "deleted" | { failure: string };

export interface ChatSurface {
  /**
   * The level of detail the thread is drawn at (decision 0033 §1): `chat` folds and hides what a
   * program did besides its replies; `task` — a program conversation read as its task — shows it.
   * Absent is `chat`.
   */
  density?: CallView;
  /**
   * Every conversation this window can show — already filtered to the chat workflows.
   *
   * A row may carry its OWN project, which is what makes the list work at the root of the address:
   * "all conversations" spans every open project, and a row that cannot say whose task it is cannot
   * be opened. Absent falls back to {@link listed}, which is the case inside one project.
   */
  conversations: Array<TaskSummary & { project?: string }>;
  /**
   * The project a row WITHOUT its own is in: where the address stands, which is where the list was
   * read from. Not {@link project}, which is the OPEN conversation's — a row in JaiRA's list opened
   * "in" mist-server because mist-server's conversation was the last one opened.
   */
  listed: string | null;
  /**
   * Whether the rows are of several projects, so each names its own: only at the root. Inside a
   * project every row is that project's, and a chip naming it on each was a column of the same word
   * (the person, 2026-11-12: "why does every chat have \"Jaira\" before the last message time?").
   */
  spans: boolean;
  /**
   * Inside a project of several workspaces, what to call a row's workspace where the list is not
   * narrowed to one (`scopeModel.ts`): `JaiRA-2`, `build-box`. Absent for a row on the project's
   * first workspace, and everywhere once the title has narrowed to one workspace.
   */
  places?: Readonly<Record<string, string>>;
  /** The open one, and the project it belongs to. */
  taskId: string | null;
  project: string | null;
  /**
   * The colour each project wears, by directory — see `hueOf`.
   *
   * Only read when a row carries its own project, which is only at the root: inside one project
   * every row is the same project and a chip on each would be a column of identical marks.
   */
  hues?: Readonly<Record<string, string>>;
  /**
   * What to CALL each project, by directory — the same name the sidebar's own row prints.
   *
   * Passed rather than derived, so one project is called one thing everywhere in the window: main
   * names them (`listProjects`), and it is the only thing that knows `~/.jaira` is called that
   * rather than `.jaira`, or that JaiRA's own project is called JaiRA. A directory that is not in
   * the map falls back to its last segment.
   */
  names?: Readonly<Record<string, string>>;
  /** True while a conversation is being created — its first message is a run, which takes a moment. */
  busy: boolean;
  /** The opening message, until the record holding it exists — see `ChatState.opening`. */
  opening: string | null;
  error: string | null;
  /** The open conversation's task detail — what says whether its run is still going. */
  detail: TaskDetail | null;
  /** The journal projection, which is where a gate, a failure or a policy escalation comes from. */
  journal: ConversationView | null;
  /** The turn streaming right now, when it belongs to the open conversation. */
  live: LiveTail | null;
  /** Whether a project is open — an agent conversation without one talks about JaiRA's own root. */
  hasProject: boolean;
  /**
   * Which conversations have a call in flight right now, by task id — see `AppState.producing`.
   *
   * Not `status`. A typed turn is not a run and moves no task status, so a conversation answering its
   * fourth message is `completed` as far as the list is concerned; this is the fact the list actually
   * wants to draw.
   */
  producing: Readonly<Record<string, number>>;
  /**
   * Which conversations have not started, by task id: `placing` while their workspaces are being asked,
   * `waiting` while none has room (decision 0013 §5). The list draws it where a row says "answering".
   */
  unplaced: Readonly<Record<string, "placing" | "waiting">>;
  /** When each conversation asked the person — its oldest open approval or question — for the ring on its row (`ringModel.ts`). */
  asked: Readonly<Record<string, number>>;
  /** The conversations with words typed in their composer and not sent: a mark on each row's ring. */
  drafted?: readonly string[] | undefined;
  /** What the engine says each live conversation is doing, itself or through a task it started (`ProjectSummary.live`). */
  liveKinds?: Readonly<Record<string, "running" | "waiting">> | undefined;
  /** When each working conversation's work counts from — the newest turn in its tree, by the engine (`workedAtOf`). */
  workedAt?: Readonly<Record<string, number>> | undefined;
  /** How far each conversation has been read — see `JairaUiState.seen`. */
  seen: Readonly<Record<string, number>>;
  /** Remember that a conversation has been read up to a moment. Monotonic; safe to call often. */
  onSeen: (taskId: string, at: number) => void;
  /** The person looked at a conversation — picked it, or pressed or typed in its thread: one held unseen since arriving (`ChatState.unseenHold`) is let go. */
  onLooked?: ((taskId: string) => void) | undefined;
  onOpen: (taskId: string | null, project?: string) => void;
  /**
   * Start one. The settings are the composer's, and reach the first message by riding its run.
   * `workflow` is what the person chose to run it as, where the room asked (decision 0021).
   */
  onNew: (message: string, overrides?: ChatSettings, workflow?: string) => Promise<string | null>;
  /** What a new conversation runs, and — where that is disabled here — what it could run instead (decision 0021). */
  start: ConversationStart;
  /**
   * The open conversation while it has not started: being placed, or waiting for a workspace with room
   * (decision 0013 §5). Its counts, what it asked last and what it waits for are what the thread draws
   * above the message that has not been sent.
   */
  queued?: QueuedPlacement | undefined;
  /** Where the next conversation is to run, when the person chose; absent is automatic. */
  runOn?: RunTarget | undefined;
  /** Choose it. For a conversation that waits, this changes what it waits for. */
  onRunOn: (target: RunTarget | undefined) => void;
  /**
   * Move a conversation that has started to another workspace or machine (decision 0013 ruling 7) —
   * the one named, so a split's pane moves the conversation it shows.
   */
  onMove: (taskId: string, project: string, target: RunTarget) => void;
  /** Change what a waiting conversation's first message runs under — the composer's chips, before the start. */
  onQueuedSettings: (overrides: ChatSettings) => void;
  /**
   * Start the waiting conversation now in this workspace, by its project key, room or none — its "Start
   * in …" (`placement:runOn`, 2026-12-03). Absent where nothing can start it.
   */
  onStartQueuedIn?: (target: string) => void;
  /** Take a waiting conversation back to the start page, with where it was sent and what it ran under. */
  onTakeBack: (taskId: string, project?: string) => Promise<void>;
  /** What the start page's composer begins with, carried from a conversation taken back. */
  startSettings?: ChatSettings | undefined;
  onRename: (taskId: string, title: string, project?: string) => void;
  onDelete: (taskIds: readonly string[], project?: string) => void;
  /** End a conversation that waits for its next message (`TaskSummary.waitsForMessage`) — "chat:end". */
  onEnd: (taskId: string, project?: string) => void;
  /** Stop the RUN — what the first message is. Later messages are turns, and `chat:cancel` stops those. */
  onCancelRun: (taskId: string, project?: string) => void;
  /**
   * Cut the conversation before a message and carry on from there ("task:rewind"). `seq` is the
   * message's journal position (`ChatEditPoint.seq`). Confirmed in the banner before it is called.
   * `stop` false stops nothing: while anything runs it answers `busy` and cuts nothing. Otherwise
   * it answers `done`, or why it could not be done — the thread draws the refusal itself.
   */
  onRewind: (taskId: string, seq: number, project?: string, stop?: boolean) => Promise<RewindOutcome>;
  /** A second conversation sharing everything before `seq`, with `message` as its next turn ("task:fork"). */
  onFork: (taskId: string, seq: number, message: string, overrides?: ChatSettings, project?: string) => Promise<string | null>;
  /**
   * Go on with one of the models being asked (decision 0040, "chat:continueWith"): `answer` is the task
   * whose answers were chosen, the conversation's own among them. It answers the task that is the
   * conversation from here — another one, when another model's was chosen — or why it could not be done.
   */
  onContinueWith?: (taskId: string, answer: string, project?: string) => Promise<ContinueOutcome>;
  /**
   * The command approval the open conversation's agent is blocked on, and the question it asked — drawn
   * inline under what it said before asking, as the task panel draws them. A conversation always
   * renders inline; before this they were drawn only when the same task was open in the Tasks view,
   * so an agent in a chat waited on a `shell` approval for an hour and a half with nothing on screen
   * to answer (the person, 2026-09-26: "i restarted the app and dont see any permission ui").
   */
  approval?: PendingApproval | undefined;
  onApproval?: (requestId: string, decision: "allow" | "deny" | "continue", scope: ApprovalScope, extras?: ApprovalAnswerExtras) => void;
  question?: PendingQuestion | undefined;
  onQuestion?: (requestId: string, answers: Record<string, string | string[]> | undefined) => void;
  /**
   * The gate a run this conversation STARTED is parked on (`start_task`, decision 0005): drawn where
   * the run asks it, nested under the line that started the run or in the run walked into.
   */
  gate?: PendingInteraction | undefined;
  onGate?: (requestId: string, value: unknown) => void;
  /** The started run walked into — see `ChatState.walkedInto` — and the way in and back out (null). */
  walkedInto?: string | undefined;
  onWalkInto: (instanceId: string | null) => void;
  /**
   * The subagents walked into — see `ChatState.walkedChain` — and the way in and back out (null). `at`:
   * the instance whose session holds the walk's first call — the conversation's thread, or the run its
   * first step's `host` names — which a pane keys the subagent's entry by (`subagentEntryOf`).
   */
  walkedChain?: ReadonlyArray<{ call: string; name: string; host?: string }> | undefined;
  onWalkIntoSubagent: (chain: ReadonlyArray<{ call: string; name: string; host?: string }> | null, at?: { instanceId: string; stateId: string }) => void;
}

/** How choosing an answer ended — see `ChatSurface.onContinueWith`. */
export type ContinueOutcome = { taskId: string } | { failure: string };

type Actions = ReturnType<typeof useApp>["actions"];

/**
 * At the ROOT: every project's conversations, newest first, each stamped with its own project — "all
 * conversations" is a place, and this is what it holds. Inside a project: that project's.
 *
 * A project that is one repository in several workspaces (`grouped`, decision 0013 §4) lists the
 * conversations of ALL of them, each stamped with its workspace: a conversation is placed on whichever
 * has room (§5), and one that went to another clone is still this project's.
 *
 * Always the ONE list, filtered by where the window stands — a function of the two, and never a second
 * list kept beside it. Inside a single project it used to be `tasks`, that project's own list, fetched
 * whenever the address moved: two reads in flight, or a move that forgot to re-read, left one project's
 * conversations drawn under another's name, and a row with no project of its own then opened in the
 * wrong one (2026-10-06). Every row here carries the project it is in.
 */
export function conversationsAt(state: Pick<AppState, "at" | "allConversations" | "projects">, grouped = true): ChatSurface["conversations"] {
  if (state.at === null) return state.allConversations;
  const here = projectsAt(state, grouped);
  return state.allConversations.filter((c) => c.project !== undefined && here.has(c.project));
}

/** The projects whose conversations are listed while standing on `at`: its workspaces when grouped, else itself. */
function projectsAt(state: Pick<AppState, "at" | "projects">, grouped: boolean): Set<string> {
  const identity = grouped ? state.projects.find((p) => p.project === state.at)?.identity : undefined;
  const group = identity !== undefined ? new Set(state.projects.filter((p) => p.kind === "user" && p.identity === identity).map((p) => p.project)) : new Set<string>();
  return group.size > 1 ? group : new Set(state.at === null ? [] : [state.at]);
}

/**
 * Everything the Chat view needs, assembled like every other pane's context.
 *
 * The project is DERIVED rather than remembered: conversations belong to the open checkout, and to
 * JaiRA's own root when there is none (`runTargetOf`'s rule for base-layer workflows). Deriving it
 * means closing a project cannot leave the list pointed at a database this window is no longer
 * reading — the list simply becomes the other one. It is never `null`: a chat call NAMES its project,
 * because main resolves an unnamed one only while exactly one user project is open (`chatProjectOf`).
 */
export function chatSurfaceOf(
  state: AppState,
  actions: Actions,
  parts: {
    conversations: ChatSurface["conversations"];
    spans: boolean;
    places?: Readonly<Record<string, string>>;
    hues: Readonly<Record<string, string>>;
    names: Readonly<Record<string, string>>;
  },
): ChatSurface {
  const queued = state.chat.taskId === null ? undefined : state.queue.find((q) => q.taskId === state.chat.taskId);
  return {
    conversations: parts.conversations,
    hues: parts.hues,
    names: parts.names,
    listed: state.at,
    spans: parts.spans,
    ...(parts.places !== undefined ? { places: parts.places } : {}),
    taskId: state.chat.taskId,
    project: chatProjectOf(state.chat.project, state.at),
    busy: state.chat.busy,
    opening: state.chat.opening,
    error: state.chat.error,
    // The detail, journal and live tail are the SELECTED task's — opening a conversation selects it,
    // so these are about the thread on screen. Guarded on that rather than assumed: a selection made
    // in the Tasks view would otherwise lend this panel another task's transcript.
    detail: state.selected === state.chat.taskId ? state.detail : null,
    journal: state.selected === state.chat.taskId ? state.conversation : null,
    live: state.selected === state.chat.taskId ? state.liveTurn : null,
    hasProject: state.at !== null,
    producing: state.producing,
    unplaced: Object.fromEntries(state.queue.map((q) => [q.taskId, q.phase])),
    asked: askedAtOf([...state.approvals, ...state.questions], state.projects),
    drafted: state.drafted,
    liveKinds: Object.fromEntries(liveKindsOf(state.projects)),
    workedAt: workedAtOf(state.projects),
    seen: state.settings.ui.seen,
    onSeen: actions.markSeen,
    onLooked: actions.lookAt,
    onOpen: actions.openConversation,
    onNew: actions.newConversation,
    start: conversationStartOf(state.config?.effective, state.workflows),
    queued,
    // Before it starts: the person's pick, else the set the project's filter shows (amended 2026-11-27).
    runOn: queued !== undefined ? queued.target : (state.chat.runOn ?? filterTargetOf({ projects: state.projects, at: state.at, ui: state.settings.ui })),
    // Automatic, picked in the bar, is anywhere said on purpose (`{}`): not the filter again.
    onRunOn: (target) => (queued !== undefined ? void actions.changeQueued(queued.taskId, queued.project, { runOn: target ?? null }) : actions.setRunOn(target ?? {})),
    onMove: (taskId, project, target) => void actions.relocateConversation(taskId, project, target),
    onQueuedSettings: (overrides) => {
      if (queued !== undefined) void actions.changeQueued(queued.taskId, queued.project, { overrides });
    },
    onStartQueuedIn: (target) => {
      if (queued !== undefined) void actions.runQueuedOn(queued.taskId, queued.project, target);
    },
    onTakeBack: actions.takeBackQueued,
    startSettings: state.chat.settings,
    onRename: actions.renameTask,
    onDelete: actions.deleteTasks,
    onEnd: actions.endConversation,
    onCancelRun: actions.cancelTask,
    onRewind: actions.rewindConversation,
    onFork: actions.forkConversation,
    onContinueWith: actions.continueWith,
    approval: askOfTask(state.approvals, state.chat.taskId),
    onApproval: actions.decideApproval,
    question: state.chat.taskId === null ? undefined : state.questions.find((q) => q.taskId === state.chat.taskId),
    onQuestion: actions.answerQuestion,
    gate: state.chat.taskId === null ? undefined : parkedGateOf(state.pending, state.chat.taskId),
    onGate: (requestId, value) => void actions.answer(requestId, value),
    walkedInto: state.chat.walkedInto,
    onWalkInto: actions.walkIntoChildRun,
    walkedChain: state.chat.walkedChain,
    onWalkIntoSubagent: actions.walkIntoSubagent,
  };
}
