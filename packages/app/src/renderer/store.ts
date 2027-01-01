/**
 * Renderer store (DESIGN §11.2): the board is a *subscription*, not a poll.
 *
 * Pushes from main say what changed (`store:invalidate`, `engine:event`); this
 * store refetches the affected view. It deliberately derives nothing about engine
 * semantics — statuses, columns and active paths all arrive pre-projected, which
 * is what keeps the UI from disagreeing with the engine.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { JsonValue } from "@declarative-ai/json";
import type {
  WorkspaceCreateRequest,
  ApprovalScope,
  TaskConnectResult,
  BoardView,
  ConfigLayer,
  ConfigView,
  ConversationView,
  JobOutputChunk,
  LogEntry,
  LogPolicy,
  LogQuery,
  ProjectSummary,
  ProjectTask,
  OperationRecordView,
  SessionRef,
  SessionView,
  InputSourcesResponse,
  AvailabilitySnapshot,
  ExecutorInfo,
  JairaOperationNode,
  JairaUiState,
  ModelPin,
  FileMutationResult,
  FileNode,
  FileSource,
  FileTree,
  HistorySize,
  ChatSettings,
  InstanceNode,
  IpcChannel,
  IpcRequest,
  IpcResponse,
  IpcResponse as Response,
  JairaBridge,
  JairaSettings,
  Appearance,
  ConversationLook,
  JairaAppearanceConfig,
  ThemeMode,
  PendingApproval,
  ModuleApproval,
  StartTaskRequest,
  PendingQuestion,
  PendingUserEvent,
  PendingInteraction,
  ProbeResult,
  PushMessage,
  SecretCapabilities,
  SecretTarget,
  Changeset,
  StateView,
  SyncDirection,
  TaskDetail,
  WorkflowMutationResult,
  WorkflowSyncEdit,
  WorkflowSyncResult,
  WorkflowSyncStatus,
  EditorKind,
  EditorLook,
  TaskSummary,
  WorkflowEntry,
  WorkflowLayer,
  PartAnswer,
  WritableLayer,
  WritableSetLayer,
  WorkflowSource,
  RendererEdit,
  PathWrite,
  ConfigPath,
  EventsNotice,
  SchemaFormat,
  QueuedPlacement,
  RunTarget,
} from "@jaira/shared/browser";
import { withNoticeRead } from "./noticesModel";
import { appendInstallLog, installLogKey, startedInstallLog, startedSignInLog, type InstallLog } from "./installLog";
import type { EnginesView, HubAnswer, HubRequest, SpeechView } from "@mist-weaver-framework/connections/engines";
import type { ServeProfile, SpeechEngineKind, SpeechTask } from "@declarative-ai/llm/engines";
import { playWav } from "./speechPlayback";
import { appendJobText, withRecentFolder, withStep, type OpenFlowStart, type WorkspaceJob } from "./openProjectModel";
import { latestUnreadAt, type ArrivalPick } from "./chatArrival";
import { stillAsked, withAnswered } from "./approvalCall";
import { arrivedAt, leaveFor, restoreLayoutOf } from "./projectLayout";
import { attentionRoomOf } from "./inboxModel";
import {
  clearedAbove,
  statesPath,
  withPaths,
  CONFIG_JSON,
  defaultLogPolicy,
  isTextMime,
  resolveTheme,
  SHARED_SESSION,
  WORKFLOW_JSON,
  parseRemoteProjectKey,
  installRequestOf,
  type InstallWay,
  type GitCliName,
  type InstallTarget,
  type WritingTool,
} from "@jaira/shared/browser";
import {
  docKey,
  movedDraft,
  movedDraftsUnder,
  settled,
  withDraft,
  withoutDraftsUnder,
  type Drafts,
} from "./drafts";
import {
  addGenericExecutor,
  applyExecutorPatch,
  removeGenericExecutor,
  type ExecutorPatch,
  type ExecutorTarget,
} from "./executorConfig";
import { applyModelPatch, type ModelPatch } from "./modelsConfig";
import { isWorkflowScriptPath, unlistedOpen, withListing, type FileSelection } from "./filesModel";
import type { EditorTab } from "./stateEditorModel";
import {
  instanceAt,
  newestRunOf,
  runFieldsOf,
  runHistoryOf,
  runTargetOf,
  runTitle,
  sourceSlotsOf,
  workflowLayerOf,
  workflowMimeOf,
  type RunField,
  type RunSources,
} from "./runForm";
import { instanceOf, nodeAt, prunedTrail, sameTrail, stepOf, type TrailStep } from "./trail";
import { SELF_TEST_ROOT, SELF_TEST_STATES, selfTestScript } from "./debugWorkflow";
import { conversationStartOf, isConversation, titleOf } from "./chatWorkflow";
import { deviceIdReady, profileDeviceId, lastAddress, readAddress, writeAddress, type WindowIo } from "./windowAddress";

/** The engine as the window's address module needs it — its copy of where each window stood. */
/** Keep this device's layout with the engine (decision 0018 §9). Quiet: a cache of gestures. */
function keepLayout(ui: JairaUiState): void {
  void deviceIdReady()
    .then((device) => invoke("layout:keep", { device, ui: ui as unknown as JsonValue }))
    .catch(() => undefined);
}

/**
 * This device's layout as the engine keeps it, if it has one. A desktop window is its machine now
 * (`device:self`); a machine with no layout yet starts from the one this window's profile kept as a
 * device of its own, read marks and all, and keeps it on as the machine's.
 */
async function layoutOf(): Promise<JairaUiState | undefined> {
  try {
    const device = await deviceIdReady();
    const own = await invoke("layout:get", { device });
    const profile = profileDeviceId();
    const kept = own === null && profile !== device ? await invoke("layout:get", { device: profile }) : own;
    if (kept === null) return undefined;
    const ui = parseUiState(kept);
    if (own === null) keepLayout(ui);
    return ui;
  } catch {
    return undefined;
  }
}

const windowIo: WindowIo = { invoke: ((channel: "window:keep" | "window:last", request: never) => invoke(channel, request)) as WindowIo["invoke"] };
import { applyAppearance, typographyOf, useSystemDark } from "./appearance";
import { isProcessTaskId, parseUiState, PROCESS_WORKFLOW, surfaceOf } from "@jaira/shared/browser";
import { DEFAULT_CONFIG_LAYER } from "./settingsSections";
import { configTargetOf, layerOfPath, pathOfLayer, prunedPath, sameTarget, SHARED_PATH, viewKnowsLayer, type ConfigTarget, type SettingsPath, type SettingsPathContext } from "./settingsScope";
import { lookOf, lookWith, rendererWrites, rendererWritten, targetLayerOf } from "./appearanceLayer";
import { applyEditors } from "./editorLook";
import { publishRenderChoices } from "./renderChoice";
import { unseenTasks } from "./pillModel";
import { withIconSetting } from "./projectIconModel";
import { windowClockOf } from "./boardModel";
import { sessionKey } from "./sessionCache";
import { SyncCache, type SyncOptions } from "./syncCache";
import { alreadyFolded, foldLiveTurn, LiveDraw, liveTurnOfSnapshot, tailIsAhead } from "./liveTurnFold";
import {
  emptyUiState,
  forgetSeen,
  OPENED,
  SHUT,
  toggleShut,
  toggleUnfolded,
  unfoldedOf,
  withShut,
  withUnfolded,
  withMode,
  withOpen,
  withPane,
  withSeen,
  withSeenAll,
} from "./uiState";
import { withPinToggled } from "./modelPicker";
import { withChatZoom } from "./chatZoom";
import { noteFold } from "./shellFit";
import type { RewindOutcome } from "./chatSurface";
import { ProcessTaskRefused, isProcessTaskRefusal, refusedProcessTask } from "./processTaskModel";
import { filterTargetOf, narrows } from "./scopeModel";
import { announceSpeechChanged } from "./speechOffer";

/** A prune plan or result, as `history:prune` returns it. */
export type PruneReport = Response<"history:prune">;

declare global {
  interface Window {
    jaira?: JairaBridge;
  }
}

/** A bridge installed by the host page, which wins over `window.jaira` (decision 0015). */
let installed: JairaBridge | undefined;

/**
 * Talk to an engine over something other than Electron's preload: the One client in a browser or on a
 * phone installs its socket bridge here before the first render. Nothing else in the store changes,
 * because nothing else in it knows what carries a request.
 */
export function setBridge(api: JairaBridge, options: SyncOptions = {}): void {
  installed = api;
  cacheOptions = options;
  // Another engine: another database, another clock — nothing cached from the last one stands.
  cache = undefined;
}

/** How the cache is kept, as the host page said: the engines it follows, and a mirror on the device (a phone's). */
let cacheOptions: SyncOptions = {};

/**
 * The window's store of engine data (decision 0018, `syncCache.ts`): one per engine this window talks
 * to, made on first use.
 */
let cache: SyncCache | undefined;
export function syncCache(): SyncCache {
  return (cache ??= new SyncCache({ invoke: (channel, request) => invoke(channel, request) }, cacheOptions));
}

function bridge(): JairaBridge {
  const api = installed ?? window.jaira;
  if (!api) throw new Error("the JaiRA bridge is unavailable (preload did not run)");
  return api;
}

/**
 * Whether this is the desktop app's own window — Electron's preload, with no host bridge installed over
 * it — where the browser process hears a right-click this document lets through and forwards it as
 * `frame:contextMenu`. In a browser or on a phone nothing would, and a click let through would raise
 * the browser's own menu instead.
 */
export function browserForwardsMenus(): boolean {
  return installed === undefined && window.jaira !== undefined;
}

export async function invoke<C extends IpcChannel>(channel: C, request: IpcRequest<C>): Promise<IpcResponse<C>> {
  // A process task (decision 0032, "The view") has no workflow, run or conversation: the engine refuses
  // every channel about a task but its detail, cancel, archive and delete. Never sent, and quiet.
  const refused = refusedProcessTask(channel, request);
  if (refused !== undefined) throw new ProcessTaskRefused(channel, refused);
  return bridge().invoke(channel, request);
}

/**
 * Listen to what main pushes, from outside the store.
 *
 * Almost everything pushed is state this hook owns, so almost every push is handled below. The
 * exception is a message that is not about state at all — a right-click that happened in a frame,
 * which is an event with a place on screen and no bearing on anything stored. Routing that through
 * the store would mean holding a menu position in application state until something drew it.
 */
export function subscribe(listener: (message: PushMessage) => void): () => void {
  return bridge().subscribe(listener);
}

/** The window's own opener, while a store is mounted (`openFromOutside`). */
let outsideOpener: ((taskId: string, project: string | undefined) => void) | undefined;

/**
 * Open a task picked outside the window — a notification on a phone, tapped — as a toast's Open does on
 * the desktop (`task:open`): a conversation in the Chat room, anything else selected in Tasks.
 */
export function openFromOutside(taskId: string, project?: string): void {
  outsideOpener?.(taskId, project);
}

/** See {@link AppState.inspect}. */
export type InspectSubject = "path" | "task" | "workflow";

export interface AppState {
  /**
   * The project the shell is STANDING ON — the first crumb of the address (SHELL.md §2.2).
   *
   * Not "the open project": several are open at once, and this one is derived from where you have
   * navigated rather than from what has been loaded. It moves when you narrow the Tasks board, open
   * a file, or select a task; it moves nothing else when it moves, and opening a project no longer
   * closes the one you were on.
   *
   * It is what every project-scoped call names, which is the whole reason it exists as one field: a
   * window that could not say which project it was standing in had to let main guess, and a guess
   * reads the wrong database.
   *
   * Null is the ROOT — "all projects", a real place and not "nothing chosen". Settings edits `base`
   * there, the Tasks board lists every group, and the composer asks which project once.
   */
  at: string | null;
  tasks: TaskSummary[];
  /**
   * The SELECTED root's own tasks — runs of the workflows that live in it.
   *
   * Beside {@link tasks} rather than merged into it, because they answer different questions and
   * mixing them is the pollution separate projects exist to prevent. Held because a state in the
   * shared root runs there: its history is these, and it is readable with no checkout open at all.
   *
   * Scoped to the root by construction: repoint the root and this is a different database, so the
   * old library's runs stop being listed. That is deliberate — they were that library's.
   */
  sharedTasks: TaskSummary[];
  board: BoardView | null;
  /**
   * The board level the Tasks view is showing. `null` is the ROOT LISTING — one column per workflow
   * root — which is a different projection, not a missing level, so it gets its own value rather
   * than being spelled `undefined` and confused with "not loaded yet".
   */
  level: string | null;
  selected: string | null;
  detail: TaskDetail | null;
  pending: PendingInteraction[];
  /** Per-command approvals awaiting a decision (DESIGN §10.2) — never one of {@link answeredApprovals}. */
  approvals: PendingApproval[];
  /** The conversations, by task id, with words typed in their composer and not sent. */
  drafted: string[];
  /** Approvals answered here, or said to be, that the list of them may still hold until it is read again (`stillAsked`). */
  answeredApprovals: ReadonlySet<string>;
  /**
   * A start that stopped on the js/ts module gate, and the files it is waiting on (SPEC §7.5.5).
   *
   * Deliberately NOT folded into {@link approvals}: that inbox is per-COMMAND and mid-run, raised by
   * a tool call a model made. This is answered before anything runs at all, it is about source on
   * disk rather than a command line, and its answer is durable — approving here writes a machine-local
   * record that outlives the task. One inbox for both would have to explain that difference anyway.
   */
  moduleApproval: { request: StartTaskRequest; files: ModuleApproval[] } | null;
  /** Mid-run questions a running agent asked (`AskUserQuestion`) — answered, never approved. */
  questions: PendingQuestion[];
  /**
   * Transitions waiting on a gesture (`on_user_event`) — what makes a card draggable.
   *
   * Not an inbox: nothing here is rendered as a request. The board reads it to decide which cards can
   * be picked up and which columns will accept them, so the list's only visible effect is an
   * affordance appearing on a card somebody was already looking at.
   */
  userEvents: PendingUserEvent[];
  /** Live event lines for the selected task, newest last. */
  stream: string[];
  /** How much history is stored, for the pruning panel. */
  history: HistorySize | null;
  /** The last prune plan (dry run) or applied result — never auto-applied. */
  prune: PruneReport | null;
  error: string | null;
  /** Something done that did not happen yet: an answer waiting for a machine that is offline (decision 0013 §7). */
  notice: string | null;
  /** The tasks waiting here for a workspace with room (decision 0013 §5). */
  queue: QueuedPlacement[];
  busy: boolean;

  // --- settings, executors and workflow authoring ---------------------------

  /** User preferences. Loaded before the first paint settles, so the theme applies immediately. */
  settings: JairaSettings;
  /** Both configuration layers plus the merged result; null until first read. */
  config: ConfigView | null;
  /** Every executor this project could use, enabled or not. */
  executors: ExecutorInfo[];
  /** The most recent health check, keyed by executor name. */
  probes: Record<string, ProbeResult>;
  /**
   * What the PROVIDER routes reported, keyed by route prefix.
   *
   * A separate map from `probes` rather than one keyed namespace: an executor and a route are
   * different things that happen to be checkable, and a shared map would collide the moment someone
   * configures a generic CLI called `local`.
   */
  modelProbes: Record<string, ProbeResult>;
  /**
   * The whole availability picture as main last observed it, including WHEN.
   *
   * `probes`/`modelProbes` are this snapshot indexed for lookup; this is kept beside them for the two
   * things an index cannot carry — the time of the check, and the model that would be chosen. A screen
   * that shows a green badge without saying when it was earned is a screen that ages badly.
   */
  availability: AvailabilitySnapshot;
  /** True while a re-check is in flight, so the button can say so. */
  rechecking: boolean;
  /** Agents whose sign-in is waiting on the browser — their login cards say so and offer Cancel. */
  signingIn: string[];
  /** Agents whose install or update is running — their rows say so and offer Cancel. */
  installing: string[];
  /** The git programs (git, gh, glab) whose install or update is running — kept apart: a CLI agent may be called `git`. */
  installingGitClis: GitCliName[];
  /**
   * What each install or update pressed in this window printed, by `installLogKey` (`agent:claude-cli`,
   * `gitCli:gh`): from the press until its row's Hide. A row with one stays a row, opened, even while
   * what it installs is not there — a failed install's last words are the reason to keep looking.
   */
  installLogs: Record<string, InstallLog>;
  /** The Open dialog, while it is up (decision 0027): how it was opened. */
  opening: OpenFlowStart | null;
  /** Workspaces being made from this window, by job id: what each says as it goes, and how it ended. */
  workspaceJobs: Record<string, WorkspaceJob>;
  /** What the secret store can do here — decides which "save key to…" options are offered. */
  secrets: SecretCapabilities;
  /**
   * The schema each document has been held to, keyed by `layer:path`.
   *
   * Per file rather than global: a picker that reset on every selection would be re-chosen constantly,
   * and one that remembered a single choice would apply a state schema to the next `.json` you opened.
   * Session-scoped — this is a view preference about a file, not a fact about it, and writing it to
   * disk would mean deciding which layer it belonged to.
   */
  schemaChoice: Record<string, string>;

  /**
   * Unsaved edits, keyed by `layer:path` — see `drafts.ts`.
   *
   * Here rather than inside the editors because a draft has to outlive the component showing it:
   * clicking another file unmounts that editor and switching to Tasks unmounts the entire view, and
   * neither is a decision to discard what someone typed. An entry exists only while it DIFFERS from
   * the file, which is also what lets the tree mark the rows with something pending.
   */
  drafts: Drafts;

  /**
   * Which tab a state file's editor was left on, keyed the same way.
   *
   * Per file for the same reason the schema choice is: one remembered globally would put you on the
   * JSON tab of the next state you opened because of a raw edit made to a different one.
   */
  editorTab: Record<string, EditorTab>;

  /**
   * What a state's run form holds, keyed by STATE ID — the whole form once anything in it has changed.
   *
   * Keyed by state id rather than by `layer:path` — the two layers hold two copies of one state, but
   * a run names the id and gets whichever copy the search path resolves, so remembering the boxes
   * per file would split one form's contents across two keys that run the same thing.
   *
   * A state with no entry opens at its declared shape — required slots at a value, the rest NOT SET —
   * and the first change stores the whole form, because "not set" is a key's ABSENCE: a sparse overlay
   * could not tell a slot someone switched off from one nobody touched. Held here rather than in the
   * panel for the reason the drafts are: the inspector unmounts on the next click in the tree.
   */
  runValues: Record<string, Record<string, JsonValue>>;

  /**
   * Every workflow ROOT that can be started here, as the picker lists them.
   *
   * The New-task form used to ask for the root id as free text, which is a box you can only fill
   * from memory and which reports a typo as "unknown state" after the click. Held in the store
   * rather than fetched by the popover because the popover is unmounted whenever it is shut, and a
   * round trip on every open is a picker that appears empty and then fills in.
   *
   * The FOCUSED project's, plus the shared root's — which is what `workflow:browse` answers and what
   * the board's root listing draws its columns from. Refetched on the same `workflows` invalidation
   * the tree and the lint surface use, so a root added on disk appears in the picker.
   */
  workflows: WorkflowEntry[];

  /**
   * What a workflow DECLARES it needs, keyed by state id — the boxes its form draws.
   *
   * Read from the saved file through `workflow:read`, exactly as the Files inspector reads them from
   * the open document, so one workflow asked about in two places produces one form. Three values per
   * key and all three are distinct: absent is "never asked", `null` is "asked, and the file does not
   * parse", and an array is the answer — a state with no inputs being the empty one.
   *
   * A CACHE, and deliberately not cleared on a `workflows` invalidation: what is stale here is one
   * file's inputs, and re-reading every workflow anyone has looked at because an unrelated one was
   * saved is a round trip per keystroke of somebody else's editing. Whatever the picker or the panel
   * selects is re-read on selection, which is the moment the answer is about to be shown.
   */
  workflowForms: Record<string, RunField[] | null>;

  /**
   * "From a task…" (decision 0005 §2): for each workflow asked about, the earlier tasks' outputs that
   * fit each of its input slots — the main process's answer, since fitting is the run's own validator's
   * to say. Re-asked whenever the workflow is picked, because the tasks are what changes.
   */
  inputSources: Record<string, InputSourcesResponse>;

  /**
   * The workflow the Tasks view has SELECTED — a column, not a card.
   *
   * The Tasks board's columns are states: whole workflows at the root listing, and children of one
   * below it. Clicking a card has always described the run; clicking the place the run sits in used
   * to describe nothing at all, and the same state opened in the Files view had a whole panel — its
   * inputs, its validation, its history, a button to run it. This is that panel, reached from the
   * board.
   *
   * It OUTRANKS the selected task while it is set, and is cleared by selecting a task, because the
   * two are one column with one subject: the last thing clicked is what the panel is about.
   */
  taskWorkflow: string | null;
  /**
   * WHICH project's board that column was clicked on.
   *
   * A workflow root is listed on every board that can reach it — the shared library's roots appear
   * as columns on each open checkout — so "this workflow" is not a place by itself. The project is
   * where a run started from the panel would be recorded and which task list its history reads, and
   * getting it from the group the click came from is the only way it can be right for a root that is
   * on three boards at once.
   */
  taskWorkflowProject: string | null;
  /**
   * The state view behind {@link taskWorkflow}.
   *
   * Its own field rather than the Files view's {@link state}, which looks like a duplicate and is
   * not: that one is tied to the open FILE, and having a click on a board column rewrite it would
   * leave the Files inspector describing a state its tree is not standing on the next time it is
   * opened.
   */
  taskState: StateView | null;
  /**
   * WHICH run the workflow being described was reached from, when it was reached from a conversation.
   *
   * A workflow inspector opened off a board column describes the state in general — its inputs are
   * empty boxes waiting for a new run. Opened from a panel's gutter it is describing a conversation
   * that already happened, and the boxes should hold what that pass was called with. Null is the
   * general case, which is the one the column click has always produced.
   */
  taskWorkflowRun: string | null;
  /**
   * The process task opened in the Tasks room's main view (decision 0032, "The view", ruling 5): its
   * task view, which is its card, under the crumbs project › Process › name. Null when none is; it goes
   * with the selection, a drill, or a walk back.
   */
  processOpen: string | null;

  /**
   * Where the open description and the state files stand, and the last proposal.
   *
   * Beside the drafts rather than inside the panel showing it, for the reason every other piece of
   * this view state is: a sync is a model call that takes a while, and a result held by a component
   * would be discarded by clicking anything during the wait. `result` is cleared when another file
   * is opened — a proposal is about one document, and showing it over another would be a lie about
   * which one it read.
   */
  sync: SyncState;
  /** The Chat view: which conversation is open. */
  chat: ChatState;
  /**
   * Which tasks have a call in flight RIGHT NOW, by task id — read from the index (`TaskSummary.answering`,
   * an open record), not counted from events: a count kept from `operation.started` and its terminal event
   * was wrong for good after one missed event or a reload (decision 0018).
   */
  producing: Record<string, number>;

  /** The Debug view's self-test — see {@link DebugState}. */
  debug: DebugState;

  /**
   * The file open in the middle panel — any file, not just a state.
   *
   * One document rather than one per type, because the panel's two halves must be looking at the
   * same revision of the same thing: a viewer reading one source and an editor writing another is
   * how a preview ends up describing a file that no longer exists.
   */
  doc: FileSource | null;

  /**
   * The DIRECTORY open in the middle panel, when a directory is what was opened.
   *
   * Beside {@link doc} rather than folded into it, because a folder is not a document: it has no
   * text, no viewer and no editor, and giving it a `FileSource` with an empty body would make every
   * surface in the registry have to know it was lying. Exactly one of the two is set — opening
   * either clears the other, which is what makes "what is the panel showing" a question with one
   * answer.
   *
   * A path of `""` is the layer root itself, which is a real place you can stand: it is what the
   * chevron before the project crumb navigates to.
   */
  dir: FileSelection | null;

  // --- the shell ------------------------------------------------------------

  /** Which view the sidebar has selected. */
  view: View;
  /** Both layer roots as trees — the Files view's left panel. */
  tree: FileTree | null;
  /**
   * The state the open file defines, when it defines one.
   *
   * Kept beside {@link doc} rather than derived from it because plenty of the app still addresses
   * states by id — the board drills into one, the inspector reports drift against one — and null
   * here is the honest answer for a prompt.
   */
  stateId: string | null;
  /** Everything about that state: its board or its tasks, plus the inspector's subject. */
  state: StateView | null;
  /**
   * What the context panel is describing.
   *
   * `path` is the rule and the default: the panel describes the LAST ELEMENT OF THE ADDRESS BAR —
   * the run the path ends on, or the open file when no run is on it. It is not a third subject
   * beside "file" and "run"; it is the statement that those two are decided by the bar rather than
   * by a mode, which is what stops the two from disagreeing. Every navigation returns to it.
   *
   * `task` is the one deliberate exception, reached only by asking for it on the run's own panel.
   * A task is not a level of the address — a run belongs to one, but you cannot navigate to it —
   * so it cannot be expressed as a position, and any change to the bar drops back to `path`.
   */
  inspect: InspectSubject;
  /**
   * The state the inspector was describing before a task took it over — what Back returns to.
   *
   * Remembered rather than recomputed, because {@link stateId} moves underneath: a task's context
   * panel links to the other states it went through, and following one changes what "before" would
   * have meant. Null is a legitimate answer (a task clicked from the Tasks view came from no state),
   * and Back then simply puts the column back on the open file.
   */
  inspectFrom: string | null;
  /** The selected task's run, read out of the journal — what a leaf state shows. */
  conversation: ConversationView | null;
  /**
   * Every state the selected task went through, with the conversation each ran in.
   *
   * Distinct from `conversation`, which is a projection of the JOURNAL — states entered, tools
   * attempted, policy decisions. This is the transcript itself, which the journal never held.
   */
  sessionHistory: SessionRef[];
  /**
   * Every call the selected task made, by operation id — see `OperationCall`.
   *
   * Fetched with the history rather than per state: `run:records` is scoped to the task and a
   * conversation forty states deep would otherwise be forty round trips to answer one question. The
   * join is `InstanceNode.calls`, which the projection stamps from `operation.dispatched`.
   */
  records: Record<string, OperationRecordView>;
  /** The conversation of the state being looked at — one operation, whole. */
  session: SessionView | null;
  /**
   * Which instance the viewer is showing. As the window holds it, the instance a navigation named, if
   * one did; as it is read (`state`, `cur()`), resolved — that one, else the newest run of
   * {@link sessionAt}, else the task's most recent.
   */
  sessionInstance: string | null;
  /** The state a navigation asked the conversation to open at, when it named no instance (window-owned). */
  sessionAt: string | null;
  /** The instances whose transcripts are open beside the one being read (window-owned): {@link sessions} reads them. */
  sessionsOpen: string[];
  /**
   * Where a click asked the task's conversation to LAND: one run of one state — an event notice's
   * `notify` firing. Set by `select` when it is handed an instance, and a stamp (`at`) so the same ask
   * made twice is two asks.
   */
  landing: { taskId: string; instance: string; at: number } | null;
  /**
   * Transcripts by instance id, for the composite view — several cards can be open at once.
   *
   * Beside {@link session} rather than replacing it: that one is "the conversation being read",
   * which the leaf and the task panel both point at, while this is a CACHE of the several a run's
   * children produced. Fetched on expand rather than up front, because rendering a list of eight
   * folded headers would otherwise cost eight round trips before anyone had asked to read one.
   *
   * Keyed by RUN and instance (`sessionKey`) — see that function's note. Still cleared whenever the
   * selected task changes.
   */
  sessions: Record<string, SessionView>;
  /**
   * What the app has said about itself, NEWEST FIRST, and the process output a row opened.
   *
   * A window onto the mirror rather than the whole of it: `logs` holds the pages fetched so far,
   * `logCursor` is where the next (older) page continues from, and `undefined` there means the log
   * has been read to its beginning. Held rather than fetched per render because entries also ARRIVE
   * — the main process pushes each one, and a push is a PREPEND now that the newest is at the top.
   */
  logs: LogEntry[];
  /** Where older entries continue from, or absent when there are none. See {@link LogPage}. */
  logCursor?: string;
  /** A page is in flight — what stops the scroll handler asking for the same one four times. */
  logsLoading: boolean;
  jobOutput: { jobId: number; chunks: JobOutputChunk[] } | null;
  /**
   * JaiRA's own runs, which belong to no checkout.
   *
   * Held separately from `tasks` because they answer a different question — mixing them is the
   * pollution the system project exists to prevent — and because a window with no project open has
   * these and nothing else.
   */
  /**
   * Every project the Tasks view draws a board for, and one board apiece.
   *
   * Grouped rather than merged: a board's columns are the children of ONE workflow state, so columns
   * from two projects side by side would be columns of different things. Each group keeps its own
   * drill level, because drilling into one is not a statement about the other.
   *
   * There is no folding here any more. Groups used to have an accordion header apiece, and once the
   * address bar became the header of the section you are scrolled to, that header was the same row
   * twice — so it went, and {@link taskFocus} does what folding was for: narrowing the column to the
   * project you are reading, reversibly, from the path rather than from a twisty.
   */
  projects: ProjectSummary[];
  /**
   * Every conversation in every open project, newest first — what the ROOT's Chat list shows.
   *
   * Separate from {@link tasks}, which is one project's, because it answers a different question:
   * this is "what have I been talking to, anywhere", and its order spans databases. Each row carries
   * its own project, because a row that cannot say whose task it is cannot be opened.
   */
  allConversations: ProjectTask[];
  /**
   * Every task the window holds, in every project — what a started task's line reads to find which
   * task under it asks (`StartedTaskLine`, the parent links `parentTaskOf` follows).
   */
  allTasks: ProjectTask[];
  boards: Record<string, BoardView | null>;
  levels: Record<string, string | null>;
  /**
   * Which project the Tasks view is NARROWED to, or null for the listing of all of them.
   *
   * The first segment of the Tasks address (see `taskBarModel.ts`), and the only thing that decides how
   * many groups the column draws. Null is a real place rather than "nothing chosen" — it is the level
   * above every project, the same way the layer root is a place to stand in the Files view.
   *
   * Session-scoped on purpose, unlike {@link levels}: which board you had drilled into is where you
   * left your work, while which project you were reading is answered again by opening one.
   */
  taskFocus: string | null;
  /** Which project the selected task belongs to — a task id means nothing without it. */
  selectedProject: string | null;
  /**
   * A task opened from what awaits the person (`openAttention`), whose side panel is to show its
   * conversation: the panel takes it to its Conversation tab, unfolded, once it stands on that task, and
   * lets it go. `at` tells the same task asked for twice apart.
   */
  conversationAsk: { taskId: string; at: number } | null;
  /**
   * The answer currently being written, before it is a turn.
   *
   * A record persists once, at the end of its operation — so without this a long agent run shows an
   * empty conversation for as long as it is thinking. `text` is the fragment tail of the answer;
   * `entries` is everything else the stream carried in order — finished turns (tool calls and results
   * ride on them) and events we may not even recognise, all rendered, because an hour-long agent
   * run whose tools are invisible reads as an agent doing nothing. Cleared when the record lands,
   * because the stored turn is the same content and better.
   *
   * `sidechains` is the same accumulation for SUBAGENT turns, keyed by the tool call that spawned
   * each — entries tagged `parentToolUseId` land here and nowhere else. Kept apart from `entries`
   * because a subagent's words are not the main thread's (see `liveEntriesOf`); the doorway row
   * and the sidechain panel are what render them, while the run is still going.
   */
  liveTurn: {
    sessionId?: string;
    seq?: number;
    stateId?: string;
    /**
     * The last delta folded in, in main's per-task numbering. A `session:live` seed reports how
     * many deltas it already holds, so a push at or below this is skipped rather than applied
     * twice; absent on a tail built purely from pushes before any seed carried a number.
     */
    n?: number;
    text: string;
    thinking: string;
    /** When the tails began — what makes "still thinking, for 12 s" a number rather than a pulse. */
    textStartedAt?: number;
    thinkingStartedAt?: number;
    entries: JsonValue[];
    sidechains: Record<string, JsonValue[]>;
    /**
     * The tool call whose ARGUMENTS are still being written, when one is.
     *
     * The only trace a model producing a large argument leaves before the call exists — see
     * `WritingTool`. Without it, a minute spent writing a page is a transcript with nothing on it.
     */
    writing?: WritingTool;
  } | null;
  /**
   * The runs walked into below the open file — the tail of the Files view's address bar.
   *
   * The state-id crumbs come from the document and are fixed by which file is open; these are where
   * you went from there, and the viewer shows the LAST one. See `trail.ts` for why it is a list
   * rather than a selection, and why it is scoped to one task.
   *
   * Empty means "the state itself, before a run was chosen": a composite shows its task board and a
   * leaf asks you to pick one.
   */
  trail: TrailStep[];
  /**
   * The state view of the trail's tail, when the tail is deeper than the open file.
   *
   * Only for its DECLARED CHILDREN — a board's columns are what the state declares, so a child that
   * was never reached is still a column, and the instance tree alone cannot know about one. Null
   * when the tail is the open file's own state, which already has its view in {@link state}.
   */
  trailState: StateView | null;
  /** Which section the Settings view is showing. */
  section: SettingsSection;
  /**
   * Which configuration layer the Settings view is editing — the one {@link settingsPath} makes.
   *
   * An axis rather than a section, because it crosses every page: listing the layers as siblings of
   * the pages made the layer a place you navigated to for one and a picker you operated for another
   * — two mechanisms for one question, which is how the two ended up able to disagree. Opens on
   * Shared ({@link DEFAULT_CONFIG_LAYER}) and stays where the path puts it.
   */
  configLayer: ConfigLayer;
  /**
   * Settings' path — `Settings › [project] › [machine] › [Just you]` (`settingsScope.ts`, 2026-11-17):
   * whose settings a page edits, a part left out meaning "all". Changed only with
   * `setSettingsPath`, which keeps {@link configLayer} the layer it makes.
   */
  settingsPath: SettingsPath;
  /**
   * The configuration as Settings' path reads it: {@link config} itself (the same object) when the path
   * reads what the window does, else its own — another project's, another machine's. Null until read,
   * and when it could not be ({@link settingsProblem}).
   */
  settingsConfig: ConfigView | null;
  /** Why the path's configuration could not be read — its machine is offline, say — when it could not. */
  settingsProblem: string | null;
}

/**
 * One state file of the self-test, as the Debug view finds it on disk.
 *
 * `layer` is the answer the pane leads with: the self-test SHIPS (decision 0006), so `system` is the
 * ordinary case and anything else is a person's copy winning over it — which a run will use, and
 * which is therefore the first thing to know about a self-test that behaves oddly.
 */
export interface DebugFile {
  stateId: string;
  /** Absolute path of the copy that loads, for the "where is this" line. Empty when none was found. */
  file: string;
  /** The layer that copy is in, or `null` when no layer holds the state at all — a broken build. */
  layer: WorkflowLayer | null;
  /** The copy that loads, as text: what the pane shows under "the state files". */
  text: string;
}

/**
 * The Debug view's own state.
 *
 * Everything else it shows — the instances, the conversation, the live events — belongs to the
 * SELECTED task and is already held above, because the self-test is an ordinary task and the point
 * of running it here is that it goes through the ordinary machinery. What is genuinely this view's
 * is only this: where the files are, which run it started, and how it is being run.
 */
export interface DebugState {
  files: DebugFile[];
  /** The self-test task this window started, if any. Null until the first run. */
  taskId: string | null;
  /** True while starting — the buttons say so rather than doing it twice. */
  busy: boolean;
  /** The last failure, kept beside the pane rather than in the global toast, which scrolls away. */
  error: string | null;
}

/** The sync surface's state: the last answer, the last proposal, and whether one is in flight. */
export interface SyncState {
  status: WorkflowSyncStatus | null;
  result: WorkflowSyncResult | null;
  running: boolean;
  error: string | null;
  /**
   * What the run is doing, while it does it.
   *
   * A sync is a task in JaiRA's OWN project, so its engine events name a task this window has not
   * selected and the per-task stream drops them. Without this the panel showed one static line for
   * however long three model calls take — which is indistinguishable from a button that did nothing.
   */
  progress: string[];
}

/**
 * What is left of a sync when another file is opened.
 *
 * The proposal and the status are about ONE document, so both go. `running` does not: a sync in
 * flight is still in flight, and clearing the flag would offer a second Run while the first is
 * still going — which main refuses, so the only thing it would produce is an error.
 */
function clearedSync(sync: SyncState): SyncState {
  return sync.result === null && sync.status === null && sync.error === null
    ? sync
    : { status: null, result: null, running: sync.running, error: null, progress: sync.progress };
}

/**
 * Fold an availability snapshot into the three fields the panes read.
 *
 * The snapshot is kept whole AND indexed, rather than one or the other, because the two shapes answer
 * different questions and deriving either on every render is worse than storing both: a row needs its
 * own result by name, and the pane header needs the check's time and the model it settled on.
 */
function applyAvailability(patch: (next: Partial<AppState>) => void, availability: AvailabilitySnapshot): void {
  const index = (results: ProbeResult[]): Record<string, ProbeResult> =>
    Object.fromEntries(results.map((result) => [result.name, result]));
  patch({
    availability,
    probes: index(availability.executors),
    modelProbes: index(availability.routes),
  });
}

/**
 * The Chat view's own state.
 *
 * Small on purpose. A conversation IS a task (see `chatWorkflow.ts`), so everything about the one on
 * screen — its detail, its instance tree, its transcript, the live turn streaming into it — is
 * already held above under the ordinary selection, and duplicating any of it here would be two
 * copies to keep in step. What is genuinely this view's is which conversation it is reading. (It
 * used to hold whether the chat states had been installed; they ship now, decision 0006.)
 *
 * `taskId` is held SEPARATELY from `selected` even though opening a conversation selects it: the
 * Tasks view selects too, and a person who goes to look at a board and comes back expects to find
 * the conversation they left rather than the card they last clicked.
 */
export interface ChatState {
  /** The open conversation, or null for the empty view. */
  taskId: string | null;
  /** Which project holds it — the checkout when one is open, JaiRA's own root otherwise. */
  project: string | null;
  /** True while a conversation is being created and started — the first message is a run. */
  busy: boolean;
  /**
   * The message that OPENED the conversation, until the record holding it exists.
   *
   * The first message is the run's own prompt, and a run's record lands when its call settles — so
   * for the length of the first answer there is nothing on disk that contains what the person just
   * typed. Held here so the thread can show it anyway. Every later message is the composer's own
   * problem and does not come through the store.
   */
  opening: string | null;
  /** The last failure, beside the composer rather than in the toast that scrolls away. */
  error: string | null;
  /**
   * Where the NEXT conversation is to run, when the person chose (decision 0013 §5): a machine, one
   * workspace, or `{}` — anywhere, said on purpose. Absent, it follows the filter in the project's
   * title (`filterTargetOf`, amended 2026-11-27), and choosing another filter while the start page is
   * open lets go of a choice made here. Held here because three things show it — the bar under the
   * composer, the chip beside the title, the start page's sentence — and it rides the start
   * (`StartTaskRequest.runOn`). A conversation that exists has its own: where it waits, or where it runs.
   */
  runOn?: RunTarget;
  /**
   * What the next conversation's composer starts with, when it was carried from a waiting one taken
   * back to be edited: the model and the rest that were picked for it. The start page's own picks
   * replace it from the first change.
   */
  settings?: ChatSettings;
  /**
   * The run this conversation started that is walked into — its instance — so the run, not the
   * conversation, is the main view and the title is a breadcrumb (`start_task`, decision 0005; the
   * mockups of 2026-10-25). Absent: the conversation itself. Cleared when another conversation opens.
   */
  walkedInto?: string;
  /**
   * The subagents walked into, outermost first — each the call that started it and its name — so that
   * subagent's conversation is the main view and the title a breadcrumb, a crumb per subagent (the way a
   * run is walked into). Absent: the conversation itself. Never beside `walkedInto`. `host` on the first
   * is the instance whose conversation holds them — a run the conversation started — when it is not the
   * conversation's own.
   */
  walkedChain?: ReadonlyArray<{ call: string; name: string; host?: string }>;
  /**
   * The open conversation, when it was opened by ARRIVING at its project (`chatOnArriving`) rather than
   * picked: not marked read — by `select` or by its thread (`SeenWhileShown`) — until the person presses
   * or types in its thread, or picks it in the list (`lookAt`). Dropped when another conversation opens.
   */
  unseenHold?: string;
}

/** The rooms — the destinations the sidebar lists. */
export type View = "files" | "tasks" | "chat" | "logs" | "debug" | "gallery" | "settings";

/**
 * The Settings pages, in the sidebar's one list (2026-09-23) — see `SECTIONS` in `settingsSections.ts`,
 * which says which of them are layered. The raw `settings.json` page and the Files page are gone (the
 * Files tree's patterns are the last section of Appearance).
 */
export type SettingsSection = "appearance" | "projects" | "connections" | "machines" | "models" | "tools" | "runs" | "data" | "about";

const EMPTY: AppState = {
  at: null,
  tasks: [],
  sharedTasks: [],
  board: null,
  level: null,
  selected: null,
  detail: null,
  pending: [],
  approvals: [],
  answeredApprovals: new Set(),
  drafted: [],
  moduleApproval: null,
  questions: [],
  userEvents: [],
  stream: [],
  history: null,
  prune: null,
  error: null,
  notice: null,
  queue: [],
  busy: false,
  // The layout starts EMPTY rather than at the defaults: an absent id means "whatever this control
  // opens at", so the first paint is the default layout without this having to restate what those
  // numbers are. The look is the configuration's (`lookOf`), and is the defaults until it is read.
  settings: {
    ui: emptyUiState(),
    logging: defaultLogPolicy(),
    projects: [],
  },
  config: null,
  executors: [],
  probes: {},
  modelProbes: {},
  availability: { routes: [], executors: [], checkedAt: 0 },
  rechecking: false,
  signingIn: [],
  installing: [],
  installingGitClis: [],
  installLogs: {},
  opening: null,
  workspaceJobs: {},
  secrets: { keychain: false },
  schemaChoice: {},
  sync: { status: null, result: null, running: false, error: null, progress: [] },
  chat: { taskId: null, project: null, busy: false, opening: null, error: null },
  producing: {},
  debug: { files: [], taskId: null, busy: false, error: null },
  drafts: {},
  editorTab: {},
  runValues: {},
  workflows: [],
  workflowForms: {},
  inputSources: {},
  taskWorkflow: null,
  taskWorkflowProject: null,
  taskWorkflowRun: null,
  processOpen: null,
  taskState: null,
  doc: null,
  dir: null,
  view: "tasks",
  tree: null,
  stateId: null,
  state: null,
  inspect: "path",
  inspectFrom: null,
  conversation: null,
  sessionHistory: [],
  records: {},
  session: null,
  sessionInstance: null,
  sessionAt: null,
  sessionsOpen: [],
  landing: null,
  sessions: {},
  logs: [],
  logsLoading: false,
  jobOutput: null,
  liveTurn: null,
  projects: [],
  allConversations: [],
  allTasks: [],
  boards: {},
  levels: {},
  taskFocus: null,
  selectedProject: null,
  conversationAsk: null,
  trail: [],
  trailState: null,
  section: "connections",
  configLayer: DEFAULT_CONFIG_LAYER,
  settingsPath: SHARED_PATH,
  settingsConfig: null,
  settingsProblem: null,
};

/** Keep the live log bounded — a long run would otherwise grow without limit. */
const STREAM_LIMIT = 300;
/**
 * How many diagnostics the renderer keeps.
 *
 * A bound on the WINDOW, not on the log: the whole of it is on disk and paged in as it is scrolled
 * to, so this is the point past which scrolling back further starts costing the top of the list —
 * which is exactly the trade a reader who has scrolled that far has already chosen.
 */
const LOG_LIMIT = 5000;

/** Whether every field a patch names already holds that very value. */
function same(state: AppState, next: Partial<AppState>): boolean {
  for (const key of Object.keys(next) as Array<keyof AppState>) if (!Object.is(state[key], next[key])) return false;
  return true;
}

/** One page. Enough to fill a tall window twice over, so scrolling asks rather than stutters. */
const LOG_PAGE = 200;
/** How many lines of a sync's own narration the panel keeps. Enough for a three-state run. */
const SYNC_PROGRESS_LIMIT = 60;
/**
 * How long the layout has to stop changing before it is written to `user-settings.json`, in ms.
 *
 * Long enough that a drag is one write rather than several hundred, short enough that letting go of
 * a divider and quitting immediately still saves — which is the case the `pagehide` flush exists to
 * cover anyway. A click on a fold pays this too, and nobody can tell.
 */
const UI_WRITE_DELAY = 400;

/** One engine event as a line: what happened, and to which state. */
function engineLine(raw: unknown): string {
  const event = raw as { type?: string; stateId?: string; to?: string; outcome?: string };
  const detail = [event.stateId, event.to ?? event.outcome].filter(Boolean).join(" → ");
  return `${event.type ?? "event"}  ${detail}`;
}

/**
 * The window's state and the actions that move it.
 *
 * **One call site, and the views must not become a second** (SHELL.md §9.4): `UniversalApp` calls
 * this once and hands it down by context (`useShell`). The view components — `Board`,
 * `FileTreePanel`, `ChatListPanel`, `TaskAddressBar`, `Sidebar` — take their address as PROPS and
 * reach for nothing global, which is what keeps them instanceable. The split pane is wanted:
 * authoring a state while watching it run is a different job from navigating, and one pane cannot be
 * in two places at once. A view that called this directly would bind itself to the window and cost
 * a rewrite to unbind.
 *
 * What is still per-window is the ADDRESS this holds — {@link AppState.at}, `view`, `doc`. Splitting
 * the pane means making those per-pane; the components are already ready for it.
 */
/** The selected task's fields, as the cache holds them (decision 0018) — never patched, always read. */
type SelectedViews = Pick<AppState, "detail" | "conversation" | "sessionHistory" | "records" | "session" | "sessions" | "sessionInstance">;

const NO_HISTORY: SessionRef[] = [];
const NO_RECORDS: Record<string, OperationRecordView> = {};
const NO_SESSIONS: Record<string, SessionView> = {};
const recordsByRows = new WeakMap<object, Record<string, OperationRecordView>>();

/**
 * Read the selected task's views out of the cache, by the selection's id: a function of the cache and
 * the window's own state, so it cannot describe another task than the one selected. `previous` is
 * the last answer, whose maps are reused when nothing in them moved, so a panel keyed on them does
 * not redraw for a change elsewhere.
 */
function selectedViewsOf(store: SyncCache, raw: AppState, previous: SelectedViews | undefined): SelectedViews {
  const taskId = raw.selected;
  if (taskId === null) return { detail: null, conversation: null, sessionHistory: NO_HISTORY, records: NO_RECORDS, session: null, sessions: NO_SESSIONS, sessionInstance: raw.sessionInstance };
  const sessionHistory = store.peek("session:history", { taskId }).value ?? NO_HISTORY;
  const rows = store.peek("run:records", { taskId, lean: true }).value;
  let records = rows === undefined ? NO_RECORDS : recordsByRows.get(rows);
  if (records === undefined) {
    records = Object.fromEntries(rows!.map((row) => [row.recordId, row]));
    recordsByRows.set(rows!, records);
  }
  const sessionInstance = raw.sessionInstance ?? instanceAt(sessionHistory, raw.sessionAt);
  const session = store.peek("session:view", { taskId, ...(sessionInstance !== null ? { instanceId: sessionInstance } : {}) }).value ?? null;
  let sessions: Record<string, SessionView> = {};
  for (const id of raw.sessionsOpen) {
    const view = store.peek("session:view", { taskId, instanceId: id }).value;
    if (view !== undefined) sessions[id] = view;
  }
  const was = previous?.sessions;
  if (was !== undefined && Object.keys(was).length === Object.keys(sessions).length && Object.entries(sessions).every(([id, view]) => was[id] === view)) sessions = was;
  else if (Object.keys(sessions).length === 0) sessions = NO_SESSIONS;
  return {
    detail: store.peek("task:detail", { taskId }).value ?? null,
    conversation: store.peek("task:conversation", { taskId }).value ?? null,
    sessionHistory,
    records,
    session,
    sessions,
    sessionInstance,
  };
}

/** The index and the views about no one task, as the cache holds them (decision 0018) — read, never patched. */
type PlaceViews = Pick<AppState, "tasks" | "sharedTasks" | "allConversations" | "allTasks" | "projects" | "boards" | "board" | "queue" | "history" | "pending" | "approvals" | "questions" | "userEvents" | "drafted" | "producing">;

/** The index's answering tasks, as `producing` — the same object until the index moves. */
const producingOf = new WeakMap<readonly ProjectTask[], Record<string, number>>();
function answeringIn(all: readonly ProjectTask[]): Record<string, number> {
  let out = producingOf.get(all);
  if (out === undefined) {
    out = Object.fromEntries(all.filter((t) => t.answering === true).map((t) => [t.taskId, 1]));
    producingOf.set(all, out);
  }
  return out;
}

const NO_TASKS: ProjectTask[] = [];
const NO_PROJECTS: ProjectSummary[] = [];
const NO_HISTORY_SIZE: HistorySize = { tasks: 0, events: 0, commands: 0 };
/** The index filtered, per index and filter: the same array until the index moves. */
const filtered = new WeakMap<readonly ProjectTask[], Map<string, ProjectTask[]>>();
function filterIndex(all: readonly ProjectTask[], key: string, keep: (task: ProjectTask) => boolean): ProjectTask[] {
  let byKey = filtered.get(all);
  if (byKey === undefined) {
    byKey = new Map();
    filtered.set(all, byKey);
  }
  let out = byKey.get(key);
  if (out === undefined) {
    out = all.filter(keep);
    if (out.length === 0) out = NO_TASKS;
    byKey.set(key, out);
  }
  return out;
}

/** A conversation, as the Chat lists count one — a task the Chat view started, or a dynamic workflow's (`isConversation`). */
const listedConversation = (task: ProjectTask): boolean => isConversation(task);

/** The board a project's group shows: its roots, or the level drilled into. */
function boardRequest(project: string | null, level: string | null): readonly ["board:roots" | "board:view", unknown] {
  const at = project === null ? {} : { project };
  return level === null ? ["board:roots", at] : ["board:view", { level, ...at }];
}

/**
 * The window's lists, as functions of the cache and where it stands: every task list is the one index
 * filtered — a project's, the shared root's, the conversations — so two of them cannot disagree, and
 * none can be another project's under this one's name.
 */
function placeViewsOf(store: SyncCache, raw: AppState, previous: PlaceViews | undefined): PlaceViews {
  const all = store.tasks() as ProjectTask[];
  const projects = store.peek("project:list", undefined).value ?? NO_PROJECTS;
  const shared = projects.find((p) => p.kind === "shared")?.project;
  const peekBoard = (project: string | null, level: string | null): BoardView | null => {
    const [channel, request] = boardRequest(project, level);
    return (store.peek(channel, request as never).value as BoardView | undefined) ?? null;
  };
  let boards: Record<string, BoardView | null> = Object.fromEntries(projects.map((p) => [p.project, peekBoard(p.project, raw.levels[p.project] ?? null)]));
  const was = previous?.boards;
  if (was !== undefined && Object.keys(was).length === Object.keys(boards).length && Object.entries(boards).every(([k, v]) => was[k] === v)) boards = was;
  // A list the index's move left as it was keeps its array, so what lists it is not drawn again.
  const kept = <T,>(was: readonly T[] | undefined, next: T[]): T[] => (was !== undefined && was.length === next.length && next.every((item, i) => item === was[i]) ? (was as T[]) : next);
  const producing = answeringIn(all);
  return {
    tasks: kept(previous?.tasks, raw.at === null ? NO_TASKS : filterIndex(all, `at ${raw.at}`, (t) => t.project === raw.at)),
    sharedTasks: kept(previous?.sharedTasks, shared === undefined ? NO_TASKS : filterIndex(all, `shared ${shared}`, (t) => t.project === shared)),
    allConversations: kept(previous?.allConversations, filterIndex(all, "conversations", listedConversation)),
    allTasks: kept(previous?.allTasks, all),
    projects,
    boards,
    board: peekBoard(raw.at, raw.level),
    queue: store.peek("placement:queue", undefined).value ?? NO_QUEUE,
    history: raw.at === null ? NO_HISTORY_SIZE : (store.peek("history:size", { project: raw.at }).value ?? null),
    pending: store.peek("interaction:pending", undefined).value ?? NO_PENDING,
    approvals: kept(previous?.approvals, stillAsked(store.peek("approval:pending", undefined).value ?? NO_APPROVALS, raw.answeredApprovals)),
    questions: store.peek("question:pending", undefined).value ?? NO_QUESTIONS,
    userEvents: store.peek("userEvent:pending", undefined).value ?? NO_USER_EVENTS,
    drafted: kept(previous?.drafted, store.peek("draft:list", undefined).value ?? NO_DRAFTED),
    producing: previous !== undefined && sameFields(previous.producing, producing) ? previous.producing : producing,
  };
}
const NO_QUEUE: QueuedPlacement[] = [];

/** Whether two objects hold the same values, field by field. */
function sameFields<T extends object>(a: T, b: T): boolean {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k]);
}
const NO_PENDING: PendingInteraction[] = [];
const NO_APPROVALS: PendingApproval[] = [];
const NO_QUESTIONS: PendingQuestion[] = [];
const NO_USER_EVENTS: PendingUserEvent[] = [];
const NO_DRAFTED: string[] = [];

export function useApp() {
  const [state, setState] = useState<AppState>(EMPTY);
  /**
   * The state as callbacks need to read it: what is true NOW, not what was last painted.
   *
   * Declared before {@link patch} because that is what writes it. The render-time assignment below
   * stays as the backstop that re-syncs after a functional update.
   */
  const ref = useRef(state);
  /**
   * Apply a partial update, and keep {@link ref} in step with it IMMEDIATELY.
   *
   * The ref used to be assigned during render and nowhere else, so `ref.current` meant "the state as
   * of the last paint" — while every reader of it in this file is a callback asking "what is true
   * now". Between a `patch` and the render it schedules those are different answers, and the gap is
   * not theoretical: a caller that set `at` and then refreshed in the same tick read the
   * value from before it set it, decided no project was open, and wrote an empty list that nothing
   * retried because nothing had failed.
   *
   * Assigning here closes the gap for every reader at once, which is better than each of them
   * learning to thread the new value through by hand. The render-time assignment stays as the
   * backstop: it is what re-syncs the ref after a functional update computed from the real state.
   */
  const patch = useCallback((next: Partial<AppState>) => {
    // Nothing moved: no new state, so nothing draws. The app draws whole on every new state
    // (`UniversalApp`), and pollers and pushes that write back what is already here (two a second
    // at rest, 2026-12-01) drew it again each time.
    if (same(ref.current, next)) return;
    ref.current = { ...ref.current, ...next };
    setState((s) => (same(s, next) ? s : { ...s, ...next }));
  }, []);
  /**
   * Update the Debug slice from its LATEST value rather than from {@link ref}.
   *
   * `patch({ debug: { ...ref.current.debug, … } })` is the shape the rest of this file uses for a
   * nested slice, and it is safe only when nothing else touched the slice since the last render.
   * A self-test run patches it four times across three awaits — install, re-read the files, start,
   * settle — so it is exactly the case where that assumption fails, and the visible symptom would
   * be the file list reverting to what it said before the install.
   */
  const liveDraw = useMemo(() => new LiveDraw((liveTurn) => patch({ liveTurn })), [patch]);
  const patchDebug = useCallback((next: Partial<DebugState>) => {
    ref.current = { ...ref.current, debug: { ...ref.current.debug, ...next } };
    setState((s) => ({ ...s, debug: { ...s.debug, ...next } }));
  }, []);
  // The backstop: after a render the ref is the state, whatever the incremental writes above did.
  ref.current = state;

  /**
   * The engine's data, from the cache (decision 0018): the selected task's fields are read from it by
   * the selection's id, never patched — so no late answer, missed refresh or guessed project can put
   * one task's data under another. Every reader in this file reads them through {@link cur}.
   */
  const store = syncCache();
  const viewsMemo = useRef<{ raw: AppState; version: number; views: SelectedViews & PlaceViews } | null>(null);
  /**
   * The views, the same object until one of them moves: a read starting or ending, or answering what it
   * answered before, is no change to draw — the cache's `version` moves for each, and the window drew
   * everything again for each (2026-11-06: ~1,600 components per change on the phone).
   */
  const selectedViews = useCallback(
    (raw: AppState): SelectedViews & PlaceViews => {
      const memo = viewsMemo.current;
      if (memo !== null && memo.raw === raw && memo.version === store.version) return memo.views;
      let views: SelectedViews & PlaceViews = { ...selectedViewsOf(store, raw, memo?.views), ...placeViewsOf(store, raw, memo?.views) };
      if (memo !== null && sameFields(memo.views, views)) views = memo.views;
      viewsMemo.current = { raw, version: store.version, views };
      return views;
    },
    [store],
  );
  // Drawn again when the views move; what is drawn is read for `state` below.
  useSyncExternalStore(
    useCallback((listener: () => void) => store.subscribe(listener), [store]),
    () => selectedViews(ref.current),
    () => selectedViews(ref.current),
  );
  /** What is true now, the cache's views of the selected task included. */
  const cur = useCallback((): AppState => ({ ...ref.current, ...selectedViews(ref.current) }), [selectedViews]);

  /**
   * What the window holds of the selected task, told to the cache: those views are read, and read
   * again whenever the change log says the task moved. While one of its turns streams, its transcripts
   * are held still — the live tail is drawing that turn — and read again as it ends.
   */
  const shownInstance = selectedViews(state).sessionInstance;
  // Which run's transcript is shown is known once the task's runs are: held before then, the newest
  // run's was read under the task alone, and again under its own id as soon as they arrived.
  const runsKnown = shownInstance !== null || (state.selected !== null && store.peek("session:history", { taskId: state.selected }).value !== undefined);
  const streaming = state.liveTurn !== null;
  useEffect(() => {
    const taskId = state.selected;
    if (taskId === null) return void store.hold("selected", []);
    // A process task (decision 0032) has its detail — the process — and nothing else to hold.
    if (isProcessTaskId(taskId)) return void store.hold("selected", [["task:detail", { taskId }]]);
    const transcripts: Array<readonly [IpcChannel, unknown]> = [
      ...(runsKnown ? [["session:view", { taskId, ...(shownInstance !== null ? { instanceId: shownInstance } : {}) }] as const] : []),
      ...state.sessionsOpen.map((instanceId) => ["session:view", { taskId, instanceId }] as const),
    ];
    const always: Array<readonly [IpcChannel, unknown]> = [
      ["task:detail", { taskId }],
      ["task:conversation", { taskId }],
      ["session:history", { taskId }],
      // Lean (`leanRecordOf`): what a window draws of a run's calls, not each model call's history and
      // transcript — 48 MB against half a megabyte for a long conversation (2026-12-01).
      ["run:records", { taskId, lean: true }],
    ];
    if (streaming) store.hold("selected", always, transcripts);
    else store.hold("selected", [...always, ...transcripts]);
  }, [store, state.selected, shownInstance, runsKnown, state.sessionsOpen, streaming]);

  /**
   * What the window holds of the place it stands, told to the cache: the project summaries, the queue,
   * everything waiting on the person, the history's size and the board here — and every project's board
   * while the Tasks view shows them all.
   */
  const shownProjects = selectedViews(state).projects;
  useEffect(() => {
    const held: Array<readonly [IpcChannel, unknown]> = [
      ["project:list", undefined],
      ["placement:queue", undefined],
      ["interaction:pending", undefined],
      ["approval:pending", undefined],
      ["question:pending", undefined],
      ["userEvent:pending", undefined],
      ["draft:list", undefined],
      boardRequest(state.at, state.level),
    ];
    if (state.at !== null) held.push(["history:size", { project: state.at }]);
    if (state.view === "tasks") for (const p of shownProjects) held.push(boardRequest(p.project, state.levels[p.project] ?? null));
    store.hold("place", held);
  }, [store, state.at, state.level, state.view, state.levels, shownProjects]);

  // A project closed while the board was narrowed to it: the narrowing goes with it.
  useEffect(() => {
    const focus = ref.current.taskFocus;
    if (focus !== null && shownProjects.length > 0 && !shownProjects.some((p) => p.project === focus)) patch({ taskFocus: null });
  }, [shownProjects, patch]);

  /**
   * The walk is checked against the tree it walks, whenever the tree moves. A retry restarts instance
   * ids, so a trail held across one would offer crumbs into a run that no longer exists. A sidechain
   * step is also checked against its host's session where one is held.
   */
  const shownDetail = selectedViews(state).detail;
  useEffect(() => {
    if (shownDetail === null) return;
    const trail = prunedTrail(ref.current.trail, shownDetail.instances, (instanceId) => cur().sessions[instanceId]);
    if (!sameTrail(trail, ref.current.trail)) patch({ trail });
  }, [shownDetail, cur, patch]);

  /**
   * The cache's own reconciliation (decision 0018 §5): loaded whole at start, then asked from its
   * cursor whenever the window comes back to the front and once a minute — what keeps it right with
   * no push arriving at all.
   */
  useEffect(() => {
    void store.start();
    const reconcile = (): void => void store.reconcile();
    const visible = (): void => {
      if (typeof document === "undefined" || document.visibilityState === "visible") reconcile();
    };
    const sweep = setInterval(reconcile, 60_000);
    globalThis.addEventListener?.("focus", reconcile);
    globalThis.document?.addEventListener?.("visibilitychange", visible);
    return () => {
      clearInterval(sweep);
      globalThis.removeEventListener?.("focus", reconcile);
      globalThis.document?.removeEventListener?.("visibilitychange", visible);
    };
  }, [store]);

  const fail = useCallback((e: unknown) => patch(isProcessTaskRefusal(e) ? { busy: false } : { error: (e as Error).message, busy: false }), [patch]);
  /** An answer another machine will get when it is back: said, so it is not taken for lost. */
  const waited = useCallback(
    (answer: unknown) => {
      const queued = answer as { queued?: boolean; machine?: string } | null;
      if (queued?.queued === true) patch({ notice: `Waiting for ${queued.machine ?? "that machine"}, which is offline: it is delivered when ${queued.machine ?? "it"} reconnects.` });
    },
    [patch],
  );

  /**
   * The pending write of the remembered layout, and whether one has been read yet.
   *
   * Both are refs rather than state because neither is drawn. `hydrated` is the one that matters:
   * after the first successful read the RENDERER owns the layout, and a later `settings:read` — one
   * happens on every project open — must not overwrite a divider dragged a moment ago with what the
   * file said before the drag.
   */
  const uiWrite = useRef<ReturnType<typeof setTimeout> | null>(null);
  const uiHydrated = useRef(false);

  /**
   * A settings document from main, with THIS window's layout kept.
   *
   * Every write to `user-settings.json` answers with the whole file, and the layout inside it is up to
   * {@link UI_WRITE_DELAY} out of date — a divider dragged and the theme flipped a moment later
   * would answer with the width from before the drag and snap the pane back. Same rule as
   * {@link refreshSettings}: the file seeds the layout once, and the window owns it after that.
   */
  const keepingUi = useCallback((settings: JairaSettings): JairaSettings => {
    return { ...settings, ui: ref.current.settings.ui };
  }, []);

  /** Push the layout to disk now, cancelling any write that was waiting to happen. */
  const flushUi = useCallback(() => {
    if (uiWrite.current === null) return;
    clearTimeout(uiWrite.current);
    uiWrite.current = null;
    // Quiet on failure, and deliberately so: this is a cache of gestures. A layout that cannot be kept
    // is not worth a toast over a window whose layout is already correct.
    keepLayout(ref.current.settings.ui);
  }, []);

  /**
   * Apply a layout change locally, and write it to disk once the gesture stops.
   *
   * The local patch is not debounced — it is what the pane is drawn from, so a dragged divider has
   * to follow the pointer. The FILE write is, because a drag is sixty of these a second and each one
   * is a `writeFileSync` in main. The value written is read from the ref at the moment of the write
   * rather than captured here, so the trailing call always stores where the drag ended.
   */
  const setUi = useCallback(
    (ui: JairaUiState) => {
      patch({ settings: { ...ref.current.settings, ui } });
      if (uiWrite.current !== null) clearTimeout(uiWrite.current);
      uiWrite.current = setTimeout(() => {
        uiWrite.current = null;
        keepLayout(ref.current.settings.ui);
      }, UI_WRITE_DELAY);
    },
    [patch],
  );

  /**
   * Stop showing tasks that were just deleted — by a delete, or by a rewind that left nothing of a
   * conversation. Without it the panel would describe a record the next fetch cannot find.
   */
  const forgetDeleted = useCallback(
    (taskIds: readonly string[]) => {
      // A deleted conversation stops being the open one, or the Chat view would keep asking for
      // a transcript nothing can answer with.
      if (ref.current.chat.taskId !== null && taskIds.includes(ref.current.chat.taskId)) {
        patch({ chat: { ...ref.current.chat, taskId: null, error: null } });
      }
      // …and stops being remembered as read. This is the only moment the map can be pruned
      // safely — see `forgetSeen` on why the other direction is not available.
      setUi(forgetSeen(ref.current.settings.ui, taskIds));
      if (ref.current.selected !== null && taskIds.includes(ref.current.selected)) {
        patch({
          selected: null,
          stream: [],
          sessionsOpen: [],
          sessionInstance: null,
          trail: [],
          trailState: null,
          inspect: "path",
        });
      }
    },
    [patch, setUi],
  );

  /**
   * Do not lose the last gesture to the window closing.
   *
   * A layout change made inside {@link UI_WRITE_DELAY} of a quit is exactly the one someone would
   * notice missing — you drag a pane and close the app because you are done. `pagehide` fires on the
   * way out and is the last point at which the renderer can still reach main.
   */
  useEffect(() => {
    // React Native has a `window` without events (decision 0015); unmounting still flushes there.
    const events = typeof window.addEventListener === "function";
    if (events) window.addEventListener("pagehide", flushUi);
    return () => {
      if (events) window.removeEventListener("pagehide", flushUi);
      flushUi();
    };
  }, [flushUi]);

  /**
   * The focused project's tasks.
   *
   * ASKED FOR unconditionally, and a refusal read as "none". The guard this replaces tested
   * `ref.current.at`, and `ref.current` is assigned during RENDER — so every caller that
   * patched `at` and then refreshed in the same tick (opening a project does exactly that)
   * read the value from before the patch, concluded there was no project, and wrote `tasks: []`.
   * Nothing retried it, because nothing had failed. It went unseen for as long as it did because
   * `state.tasks` had no reader until the Files inspector grew a run history — every other surface
   * reads the per-project boards from `project:list`.
   *
   * Main throws "no project is open" here deliberately, so that an empty answer cannot hide a real
   * mistake. That is still true of main; it is just not something to raise a toast about in a window
   * where having no project open is a perfectly ordinary state.
   */
  const refreshTasks = useCallback(async () => {
    // Every task list is the index filtered (decision 0018): bring the index up to date.
    await store.reconcile();
  }, [store]);

  /**
   * JaiRA's own runs — a separate read, because they live in a separate project.
   *
   * NOT guarded on a user project the way {@link refreshTasks} is, and that is the point: the shared
   * root is browsable and now runnable with nothing open, so its history has to be readable in the
   * same mode. Main answers with an empty list rather than an error when JaiRA's project could not
   * be opened, so a failure here is a real one.
   */
  const refreshSharedTasks = useCallback(async () => {
    await store.reconcile();
  }, [store]);

  /**
   * Fetch one board level. `null` is the root listing, which is a different channel — the roots have
   * no parent state to be the children of, so there is nothing for `board:view` to project.
   *
   * Called with no argument it re-fetches whatever level is current, which is what a push
   * invalidation wants.
   */
  const refreshBoard = useCallback(
    async (level?: string | null) => {
      // The level is the window's choice; the board at it is the cache's.
      if (level !== undefined && level !== ref.current.level) patch({ level });
      const [channel, request] = boardRequest(ref.current.at, ref.current.level);
      await store.refresh(channel, request as never);
    },
    [liveDraw, patch, store],
  );

  /**
   * The Files tree. Refetched on the same `workflows` invalidation the lint surface uses.
   *
   * Quiet on failure, like the config read: the overwhelmingly common cause is no project being
   * open, and the panel already renders its own empty state for that. An error toast on switching
   * views would be noise reporting a condition the user can see.
   */
  /**
   * The project half of a layer-scoped address.
   *
   * A `base` address has one root and it is the shared one, so it names no project. A `project`
   * address is in whichever project the shell is standing on — `project` is a LAYER, not a project,
   * and with several open the pair is what identifies a file (SHELL.md §2.2).
   *
   * Empty at the root, where there is no project layer to be in. Main then answers only if there is
   * nothing to choose between, and reports rather than guessing if there is.
   */
  const inLayer = useCallback(
    (layer: WorkflowLayer, project?: string): { project?: string } => {
      // A layer that is no project's names one root on a machine; a project's three need which project.
      if (layer === "base" || layer === "you" || layer === "machine" || layer === "system") return {};
      const at = project ?? ref.current.at;
      return at === null || at === undefined ? {} : { project: at };
    },
    [],
  );

  const refreshTree = useCallback(async () => {
    try {
      // WHERE THE SHELL IS STANDING, because that is what the tree draws now: one project's own
      // folder, or `~/.jaira` when that is the row you are on. Read off the ref rather than taken as
      // an argument so every existing caller — a save, a create, a push telling us the disk moved —
      // keeps asking about the right place without knowing there is a place to ask about.
      const at = ref.current.at;
      patch({ tree: await invoke("files:tree", at === null ? {} : { project: at }) });
    } catch {
      patch({ tree: null });
    }
  }, [patch]);

  /**
   * An unlisted folder (`FileNode.unlisted`: git ignores it) is listed when someone looks into it —
   * opened in the tree, or stood in by the Files view — a level at a time, and afresh after every
   * read of the tree, which brings it back unlisted. Nothing of it is kept but the tree on screen.
   * A folder that cannot be listed (an engine from before `files:list`) shows as empty.
   */
  const listing = useRef(new Set<string>());
  const openFolders = useMemo(() => unfoldedOf(state.settings.ui, OPENED.folders), [state.settings.ui]);
  useEffect(() => {
    for (const folder of unlistedOpen(state.tree, openFolders, state.dir)) {
      const key = `${folder.project ?? folder.layer}:${folder.path}`;
      if (listing.current.has(key)) continue;
      listing.current.add(key);
      void invoke("files:list", { ...(folder.project !== undefined ? { project: folder.project } : {}), path: folder.path })
        .catch(() => [])
        .then((children) => {
          const tree = ref.current.tree;
          if (tree !== null) patch({ tree: withListing(tree, folder, children) });
        })
        .finally(() => listing.current.delete(key));
    }
  }, [state.tree, openFolders, state.dir, patch]);

  /**
   * Every workflow root that can be started here — what the New-task picker offers.
   *
   * Scoped to the FOCUSED project, which is the one a new task would be created in. `workflow:browse`
   * answers with the shared root's workflows beside it, exactly as the board's root listing does, so
   * the picker and the columns list the same set of things.
   *
   * Quiet on failure, like the tree beside it: with no project open the honest answer is the shared
   * root's alone, and an error toast on a read nobody asked for is noise about a state the screen
   * already shows.
   *
   * At the ROOT it asks for the shared root BY NAME. It asked with no project, which main answers
   * with the one open project when there is exactly one — a guess the store otherwise never lets it
   * make — and refuses when there are two: "several projects are open, so this call must name one",
   * logged each time the root was drawn with two checkouts open (2026-09-26).
   */
  const refreshWorkflows = useCallback(async () => {
    try {
      const browser = await invoke("workflow:browse", { project: ref.current.at ?? SHARED_SESSION });
      patch({ workflows: browser.workflows });
    } catch {
      patch({ workflows: [] });
    }
  }, [patch]);

  /**
   * One workflow's declared inputs, read from the file on disk.
   *
   * The same reading the Files inspector does of the OPEN document, made available to the two places
   * that have a state id and no file open: the New-task picker, and a column clicked on the board.
   * Through `workflow:read` rather than `file:read` because a state id is all either of them has —
   * and the layer comes from the browse listing, so a project file that shadows a shared one is read
   * as the project's, which is the copy that would actually run.
   *
   * The MIME is derived from the file's own name; see {@link workflowMimeOf}. Nothing is patched
   * while the read is in flight, so a form already showing one workflow's boxes keeps them until the
   * next answer lands rather than blanking between the two.
   */
  const refreshWorkflowForm = useCallback(
    async (stateId: string | null) => {
      if (stateId === null) return;
      /**
       * WHICH layer holds this state's file — asked of the listing first, and of the disk after.
       *
       * The listing's answer is {@link workflowLayerOf}'s, and it is a guess for anything below a
       * root. `exists` is what settles it: a read that found nothing is re-asked of the other layer
       * rather than reported as a parse failure — which is what a missing file used to become here,
       * since it reads back as empty text and empty text is a state with no inputs in it.
       */
      const guess = workflowLayerOf(ref.current.workflows, stateId);
      const read = (layer: WorkflowLayer): Promise<WorkflowSource> =>
        invoke("workflow:read", { stateId, layer, ...inLayer(layer) });
      try {
        let source = await read(guess);
        if (!source.exists) {
          // Its own catch: the other layer may not be reachable at all — `project` with no project
          // open is an error, not an empty file — and a failed second look must leave the first
          // answer standing rather than turning it into "this does not parse".
          // In search order, so the first hit is the copy that would run — the built-in layer last
          // (decision 0006), which is where a shipped child of a shipped root is found.
          for (const layer of (["project", "base", "system"] as const).filter((one) => one !== guess)) {
            try {
              const elsewhere = await read(layer);
              if (!elsewhere.exists) continue;
              source = elsewhere;
              break;
            } catch {
              /* a layer that cannot be asked — `project` with nothing open — is not where it is */
            }
          }
        }
        const fields = runFieldsOf(source.text, workflowMimeOf(source.file));
        patch({ workflowForms: { ...ref.current.workflowForms, [stateId]: fields } });
        // What earlier tasks produced that fits these slots. Its own catch: a form with no sources
        // on offer is still a form, and a failed ask must not turn the fields above into `null`.
        const slots = sourceSlotsOf(fields ?? []);
        if (slots.length > 0) {
          try {
            const offered = await invoke("task:inputSources", { slots });
            patch({ inputSources: { ...ref.current.inputSources, [stateId]: offered } });
          } catch {
            /* nothing offered */
          }
        }
      } catch {
        // Unreadable is unparseable as far as a form is concerned: there are no boxes either way, and
        // the one thing the caller must not do is offer a Create button over a state it cannot read.
        patch({ workflowForms: { ...ref.current.workflowForms, [stateId]: null } });
      }
    },
    [patch, inLayer],
  );

  /**
   * The selected state's view.
   *
   * Silent on failure rather than raising a toast: the tree can point at a state whose file the user
   * is mid-edit, and a parse error there is already reported against the file itself.
   */
  const refreshState = useCallback(
    async (stateId: string | null): Promise<StateView | null> => {
      if (stateId === null) {
        patch({ state: null });
        return null;
      }
      try {
        const view = await invoke("state:view", { stateId, ...(ref.current.at !== null ? { project: ref.current.at } : {}) });
        patch({ state: view });
        return view;
      } catch {
        patch({ state: null });
        return null;
      }
    },
    [patch],
  );

  /**
   * The same read, for the state the TASKS view has selected.
   *
   * A second field rather than a second caller of {@link refreshState}, because the two subjects move
   * independently: the Files inspector describes the state the tree is standing on, and clicking a
   * column on the board must not rewrite it. Same channel, same silence on failure.
   */
  const refreshTaskState = useCallback(
    async (stateId: string | null) => {
      if (stateId === null) return patch({ taskState: null });
      try {
        patch({
          taskState: await invoke("state:view", { stateId, ...(ref.current.at !== null ? { project: ref.current.at } : {}) }),
        });
      } catch {
        patch({ taskState: null });
      }
    },
    [patch],
  );

  /**
   * Read the open file, by path.
   *
   * Loaded alongside its state view rather than behind an "Edit" button: both halves of the panel
   * are on screen at once, so the source has to arrive with the selection.
   *
   * One channel for every file type, including states. `workflow:read` still exists and is still
   * what `openWorkflow` uses when all it has is an id, but the panel holds one document and it comes
   * from here — two ways of loading the same file is how the viewer and the editor end up a revision
   * apart.
   */
  const refreshDoc = useCallback(
    async (layer: WorkflowLayer | null, path: string | null, project?: string) => {
      if (layer === null || path === null) return patch({ doc: null });
      try {
        // The NODE's project where the caller had one — a file identifies itself (`FileNode.project`)
        // — and the shell's otherwise, which is where a state id resolved from an address lands.
        const doc = await invoke("file:read", { layer, path, ...inLayer(layer, project) });
        // A draft the file has caught up with is no longer an edit — see `settled`. Dropped here,
        // where the document is re-read, rather than at the save site: the same thing is true of a
        // file changed under us, and there is one place that learns about both.
        patch({ doc, drafts: settled(ref.current.drafts, docKey(layer, path), doc.text) });
      } catch {
        patch({ doc: null });
      }
    },
    [patch, inLayer],
  );

  /**
   * Where a state id lives, as a `(layer, path)` pair.
   *
   * Answered from the tree rather than by deriving `workflows/${id}.json`, because a state may be
   * authored as YAML. Falls back to that derivation, which is the path `workflow:write` would create.
   *
   * `layer` is passed in when the caller already knows which of the two copies it means — a
   * right-clicked tree row does. Without it, the layer is whichever one the search path resolves to,
   * which is what a board column drilling into a child id is asking for.
   */
  const locateState = useCallback(
    async (stateId: string, layer?: WorkflowLayer): Promise<{ layer: WorkflowLayer; path: string } | null> => {
      let at: WorkflowLayer;
      if (layer !== undefined) {
        at = layer;
      } else {
        try {
          at = (await invoke("state:view", { stateId, ...(ref.current.at !== null ? { project: ref.current.at } : {}) })).layer;
        } catch {
          return null;
        }
      }
      const find = (nodes: FileNode[]): FileNode | null => {
        for (const node of nodes) {
          if (node.stateId === stateId && node.layer === at) return node;
          const hit = node.children ? find(node.children) : null;
          if (hit) return hit;
        }
        return null;
      };
      // Every root: another layer's files are drawn inside a workspace's tree, not in roots of their own.
      const node = (ref.current.tree?.roots ?? []).reduce<FileNode | null>((hit, root) => hit ?? find(root.nodes), null);
      return { layer: at, path: node?.path ?? `workflows/${stateId}.json` };
    },
    [],
  );

  /**
   * Put the selection somewhere that still exists after a path-addressed rename or delete.
   *
   * A directory operation can take the state the middle panel is showing with it — renaming
   * `workflows/feature/` changes the id of everything under it — and a selection left pointing at an
   * id that no longer names anything shows an empty panel with no explanation of what happened.
   */
  const afterFileChange = useCallback(
    async (result: FileMutationResult, moved?: { layer: WorkflowLayer; path: string; to?: string }) => {
      // The drafts for whatever the operation touched, which for a directory is everything inside
      // it. A rename carries them to the new path; a delete is the end of them.
      if (moved !== undefined) {
        patch({
          drafts:
            moved.to === undefined
              ? withoutDraftsUnder(ref.current.drafts, moved.layer, moved.path)
              : movedDraftsUnder(ref.current.drafts, moved.layer, moved.path, moved.to),
        });
      }
      await refreshTree();
      const open = ref.current.stateId;
      if (open !== null && result.states.includes(open)) {
        return patch({ stateId: null, state: null, doc: null, dir: null, inspect: "path" });
      }
      await refreshState(open);
    },
    [patch, refreshTree, refreshState],
  );

  /**
   * The selected task's conversation.
   *
   * Falls back to {@link AppState.selectedProject} like {@link refreshDetail} and
   * {@link refreshSession} do, and for the same reason: `undefined` does not mean "wherever the task
   * is", it means "the FOCUSED project", which with no checkout open is none at all. The selection
   * carries its project because a task id is a rowid in one database; the reads about it have to name
   * that database every time, not only on the click that made the selection.
   *
   * Missing it here alone was invisible until a push arrived: `select` passes the project explicitly,
   * so the panel filled correctly, and then the first `task`/`run:finished` invalidate re-read the
   * conversation with no scope and main answered `no project is open`. The panel blanked mid-read and
   * the log grew an error per engine event, while the detail and history beside it — the two that do
   * fall back — carried on reading the right project.
   */
  const refreshConversation = useCallback(
    async (taskId: string | null, _project?: string) => {
      // Read again now, after something this window did; the change log keeps it current otherwise.
      if (taskId !== null) await store.refresh("task:conversation", { taskId });
    },
    [store],
  );

  /**
   * The transcript half: which states ran, and the conversation of the one being looked at.
   *
   * Fetched together because they are one question asked twice — a history row is chosen by clicking
   * it, and the default choice is the state the task is at now. Quiet on failure like every other
   * panel-side read: a task with no conversation is an empty viewer, not an error toast.
   */
  /** The backfill. Every entry after this arrives on the push, so this runs once per panel open. */
  /**
   * The groups, and a board for each.
   *
   * Never throws for want of a project: JaiRA's own is always there, which is what a window with
   * nothing open still has to show.
   */
  const refreshProjects = useCallback(async () => {
    // Read again now, after something this window did; the change log keeps them current otherwise.
    await Promise.all([
      store.refresh("project:list", undefined),
      store.refresh("placement:queue", undefined),
      ...cur().projects.map((p) => {
        const [channel, request] = boardRequest(p.project, ref.current.levels[p.project] ?? null);
        return store.refresh(channel, request as never);
      }),
    ]);
  }, [store]);

  /**
   * The conversations of every open project, for the root's Chat list.
   *
   * Narrowed to the chat workflows at the CHANNEL, not after: `chatWorkflow.ts` is the one module
   * that says what a conversation is, and passing its two states keeps main from having to know —
   * while keeping a board's worth of rows off the wire to draw a list of threads.
   */
  const refreshAllConversations = useCallback(async () => {
    await store.reconcile();
  }, [store]);

  /**
   * The newest page, from whatever the filters currently say.
   *
   * Replaces rather than merges: a filter change is a different question, and a list that kept the
   * answers to the previous one would be a list nobody could trust. The cursor comes back with the
   * page, so "is there more" is the reader's answer rather than this side's guess.
   */
  const refreshLogs = useCallback(
    async (query: LogQuery = {}) => {
      patch({ logsLoading: true });
      try {
        const page = await invoke("log:list", { ...query, limit: LOG_PAGE });
        patch({ logs: page.entries, logCursor: page.cursor, logsLoading: false });
      } catch {
        patch({ logs: [], logCursor: undefined, logsLoading: false });
      }
    },
    [patch],
  );

  /**
   * The next page BACKWARDS — what the panel asks for as it is scrolled towards the past.
   *
   * Guarded on `logsLoading` and on there being a cursor at all, because a scroll handler fires many
   * times for one gesture and each of those would otherwise be a separate read of the same bytes.
   * The scan is bounded on the far side, so an empty page with a cursor is a legitimate answer —
   * "nothing matched in the budget, ask again" — and appending nothing is the correct response.
   */
  const loadOlderLogs = useCallback(
    async (query: LogQuery = {}) => {
      const { logCursor, logsLoading } = ref.current;
      if (logCursor === undefined || logsLoading) return;
      patch({ logsLoading: true });
      try {
        const page = await invoke("log:list", { ...query, before: logCursor, limit: LOG_PAGE });
        patch({ logs: [...ref.current.logs, ...page.entries], logCursor: page.cursor, logsLoading: false });
      } catch {
        // The page that could not be read is not a reason to lose the ones that could. The cursor is
        // left where it was, so the next scroll tries again rather than declaring the log finished.
        patch({ logsLoading: false });
      }
    },
    [patch],
  );

  /**
   * The transcript panel: every state the task went through, and the one being read.
   *
   * `atState` is what makes the panel answer the question the click asked. A task's LATEST instance
   * is the deepest state it reached, so selecting a task from the panel of `feature/plan/goals` used
   * to open `critique`'s conversation — the right task, the wrong state, and no indication that the
   * two had come apart. Given a state, the newest instance OF THAT STATE is shown instead; a loop
   * runs one state several times, so newest rather than first.
   *
   * A miss falls back to the latest instance rather than to nothing: a task that has not reached
   * this state yet still has a conversation worth reading, and an empty panel would be a worse
   * answer than a labelled one — the header names the state either way.
   */
  const refreshSession = useCallback(
    async (
      taskId: string | null,
      instanceId: string | null = null,
      _project?: string,
      atState?: string | null,
      // Which instance was resolved, so a NAVIGATION can start the trail at it.
    ): Promise<string | null> => {
      if (taskId === null) {
        patch({ sessionInstance: null, sessionAt: null });
        return null;
      }
      // The window's choice — which run to read — is the window's; what each run said is the cache's.
      patch({ sessionInstance: instanceId, sessionAt: atState ?? null });
      await store.refresh("session:history", { taskId });
      const history = store.peek("session:history", { taskId }).value ?? [];
      const wanted = instanceId ?? instanceAt(history, atState ?? null);
      void store.refresh("run:records", { taskId, lean: true });
      void store.refresh("session:view", { taskId, ...(wanted !== null ? { instanceId: wanted } : {}) });
      // The live tail is re-seeded from MAIN, not wiped: while a call is in flight the tail IS the
      // conversation, and main keeps the same accumulation (`session:live`); `null` there means
      // nothing is streaming. A tail already AHEAD of the snapshot stays (`tailIsAhead`).
      let live: Awaited<ReturnType<typeof invoke<"session:live">>> = null;
      try {
        live = await invoke("session:live", { taskId });
      } catch {
        live = null;
      }
      if (ref.current.selected === taskId && !tailIsAhead(liveDraw.latest(ref.current.liveTurn), live)) {
        liveDraw.drop();
        patch({ liveTurn: liveTurnOfSnapshot(live) });
      }
      return wanted;
    },
    [patch, store],
  );

  /**
   * The declared children of whatever the trail is standing on.
   *
   * Fetched only when the tail is DEEPER than the open file: a board's columns are what a state
   * declares, and a child that was never reached is a column the instance tree cannot know about.
   * At the base the open file's own view already answers it, and asking again would be a round trip
   * for a value we are holding.
   */
  const refreshTrailState = useCallback(
    async (stateId: string | null) => {
      if (stateId === null || stateId === ref.current.stateId) return patch({ trailState: null });
      try {
        patch({ trailState: await invoke("state:view", { stateId, ...(ref.current.at !== null ? { project: ref.current.at } : {}) }) });
      } catch {
        // A state that will not load leaves the board to the instance tree, which is the honest
        // fallback: the columns that ran, without the ones that did not.
        patch({ trailState: null });
      }
    },
    [patch],
  );

  /**
   * Put the trail on ONE run — the base of a walk.
   *
   * Every navigation that chooses a run lands here: selecting a task, opening a state on its newest
   * run, following a link from the task panel. It REPLACES rather than appends, because arriving at
   * a run from outside is not a step deeper into the walk you were on — and an instance id from
   * another task names nothing here.
   */
  const seedTrail = useCallback(
    (detail: TaskDetail | null, stateId: string | null) => {
      // A LATE answer for a file that is no longer open. Every caller resolves the run over a round
      // trip, so clicking a second file before the first one's detail lands would otherwise put that
      // file's run on this file's path — the one thing an address bar must never do.
      if (stateId !== null && stateId !== ref.current.stateId) return;
      // From the INSTANCE TREE, not the session history. A composite orchestrates and says nothing,
      // so it has no conversation and no session row — which is why seeding from the history left
      // exactly the states with children showing no run on the path at all.
      const node = stateId === null ? undefined : instanceOf(detail?.instances ?? [], stateId);
      if (node === undefined) return patch({ trail: [], trailState: null });
      patch({ trail: [stepOf(node)], trailState: null });
    },
    [patch],
  );

  /**
   * Open a state's most recent run, so looking at a state shows what it DID.
   *
   * Selecting a state used to load its board, its file and its lint results and leave the transcript
   * beside them saying "select a task" — which made the one panel that answers "what did this
   * actually say" the one panel you had to go and ask for. A state that has run has a newest run,
   * and that is the answer to the question the click asked.
   *
   * Three rules keep it from fighting the person using it:
   *
   *  - It runs on NAVIGATION only (clicking a file, drilling a column, following a link), never on
   *    the refresh that every journaled event triggers — otherwise each engine event would yank the
   *    selection back to the newest run mid-read.
   *  - The transcript opens at THIS state's instance, not the deepest one the task reached.
   *  - `inspect` is untouched. This is not a click on a task, so it must not take the column away
   *    from the state whose file is open — see {@link AppState.inspectFrom}.
   */
  /**
   * Which project holds the runs of whatever the Files view has open.
   *
   * The same layer rule the Run button follows ({@link runTargetOf}), applied to READS. Every
   * task-scoped channel — detail, conversation, session history — resolves the focused project when
   * told nothing, and with no checkout open that is not a project at all: main throws `no project is
   * open` for a task that exists perfectly well in the shared one. Selecting a task and asking about
   * it have to name the same database, or looking at a shared run is a handful of errors in the log
   * and three empty panels.
   *
   * Falls back to the focused project when nothing is open in the Files view, which is what the
   * Tasks view wants.
   */
  const owningProject = useCallback((): string | undefined => {
    const layer = ref.current.doc?.layer ?? ref.current.state?.layer;
    const focused = ref.current.at ?? undefined;
    return layer === undefined ? focused : (runTargetOf(layer, ref.current.at).project ?? focused);
  }, []);

  /**
   * When a task was last touched, from whichever of this window's lists happens to hold its row.
   *
   * Three, because the three answer for different populations and a window has any of them at any
   * moment: the open project's tasks, every project's conversations, and the per-project summaries'
   * `ended` rows — which is the only one that knows about a stopped task in a project the Tasks view
   * has not been opened on.
   *
   * `null` for a task none of them has, which is not a fault: a run reached from the Files inspector
   * may belong to a project no list has been fetched for, and a watermark that cannot be dated is
   * one there is no honest value to move.
   */
  /**
   * WHICH project's database holds a task — recovered from whatever this window already knows.
   *
   * A task id is a rowid in ONE store, and every read about it names that store. What names it is
   * `selectedProject`, which is set from whatever could be worked out at the moment of the click:
   * `project ?? selectedProject ?? owningProject()`. The middle term is the trap. It is the project
   * of the PREVIOUS selection, so a click that names none does not fall through to "unknown" — it
   * inherits, confidently and silently, wherever the reader happened to be standing before.
   *
   * Observed: reading the shared root as a project and then opening a checkout's task from a surface
   * that passes no project. `selectedProject` was still `"shared"`, every read about the task went
   * to the base root, and main answered `unknown task 't-…' in ~/.jaira` — once per invalidate, for
   * as long as the task stayed selected. The panel empties and nothing on screen says why: the
   * refreshers swallow the refusal, which is right for a selection that HAS gone stale and wrong for
   * this one, where the task is fine and the window is simply looking in the wrong database.
   *
   * So it asks the lists instead of guessing, and a task's project is a FACT in four of them: the
   * cross-project conversation list stamps every row, and the three inbox lists each stamp the
   * project their request parked in — "required, not optional, because the inbox is ALREADY
   * cross-project". The per-project summaries answer for anything that has stopped. A task none of
   * them holds returns null, which is honest: this recovers what is known and invents nothing.
   *
   * ⚠️ It outranks `selectedProject` at the one call site that uses it, and that is the point rather
   * than an aggressive default. The previous selection is a guess about the next one; a row that
   * says which database it came out of is the answer.
   */
  const projectOfTask = useCallback((taskId: string): string | undefined => {
    const stamped =
      cur().allConversations.find((t) => t.taskId === taskId)?.project ??
      cur().pending.find((p) => p.taskId === taskId)?.project ??
      cur().approvals.find((a) => a.taskId === taskId)?.project ??
      cur().questions.find((q) => q.taskId === taskId)?.project;
    if (stamped !== undefined && stamped !== "") return stamped;
    for (const project of cur().projects) {
      if (project.ended.some((t) => t.taskId === taskId)) return project.project;
    }
    return undefined;
  }, []);

  /** How far a task has gone by every list the window holds it in (`windowClockOf`): what opening it marks read. */
  const taskClock = useCallback((taskId: string): number | null => {
    const clock = windowClockOf(taskId, cur());
    return clock > 0 ? clock : null;
  }, []);

  /**
   * What the Chat room opens on arriving at `at`: its newest unread conversation (`latestUnreadAt`) —
   * only while the window stands in the Chat room, where another room's arrival leaves the chat to a
   * new conversation as before.
   */
  const arrivalPick = useCallback((at: string | null): ArrivalPick | undefined => {
    const now = ref.current;
    if (now.view !== "chat") return undefined;
    return latestUnreadAt(now, at, now.settings.ui.seen ?? {}, now.settings.ui.groupWorkspaces !== false);
  }, []);

  /**
   * The window goes from where it stands to `at`, with the layout it had there (`projectLayout.ts`;
   * the person, 2026-12-06: "switching projects should switch to the layout that that project had
   * before"): the one left is kept, and `at`'s room, conversation and selection are put back in the same
   * patch that moves the address — `extra` rides it — then the shell's panes and side panel. A project
   * never left arrives as it always did (`chatOnArriving`).
   */
  const arriveAt = useCallback((at: string | null, extra: Partial<AppState> = {}): void => {
    const back = leaveFor(ref.current, at);
    const arrived = arrivedAt(ref.current, back, back === undefined ? arrivalPick(at) : undefined);
    patch({ ...extra, at, view: arrived.view, chat: arrived.chat });
    restoreLayoutOf(at);
    // Opened, so its thread is fetched as any opened conversation's is — held unseen (`select` skips it).
    if (arrived.select !== undefined) actionsRef.current.select(arrived.select.taskId, arrived.select.project);
  }, [arrivalPick, patch]);

  const refreshDetail = useCallback(
    // The detail is RETURNED, because it is what a navigation seeds the address bar from: the run a
    // path stands on is an instance, and the instance tree is the only record that has one for a state
    // which ran no model call. Read again now; the change log keeps it current otherwise, and the
    // trail is checked against it whenever it moves (the effect beside the holds).
    async (taskId: string | null, _project?: string): Promise<TaskDetail | null> => {
      if (!taskId) {
        patch({ trail: [], trailState: null });
        return null;
      }
      await store.refresh("task:detail", { taskId });
      return store.peek("task:detail", { taskId }).value ?? null;
    },
    [patch, store],
  );

  const focusStateRun = useCallback(
    (view: StateView | null) => {
      // Both task lists, every time a state is opened. The run history reads one of them — which one
      // depends on the file's layer — and they are otherwise only refetched when a push says so.
      // A push that was missed, dropped by the other-project guard, or never sent because the run
      // failed before it emitted anything then leaves the history describing a moment that has
      // passed, with nothing to make it look again. One round trip per navigation buys the property
      // that looking at a state always reads a list fetched after you looked.
      void refreshTasks();
      void refreshSharedTasks();
      if (view === null) {
        patch({ selected: null, sessionInstance: null, sessionAt: null, sessionsOpen: [], trail: [], trailState: null });
        return;
      }
      const newest = newestRunOf(view);
      if (newest === null) {
        patch({ selected: null, sessionInstance: null, sessionAt: null, sessionsOpen: [], trail: [], trailState: null });
        return;
      }
      // The project the STATE's runs live in, not the focused one — see `owningProject`. `view` is
      // authoritative about the layer here, and it is the value the reads below have to agree with.
      // …and the task's OWN project as the last resort, for a layer that resolved to nothing and a
      // window with no checkout focused — see `projectOfTask`. Last, because `view.layer` is
      // authoritative here and a recovered answer must never overrule a stated one.
      const at =
        runTargetOf(view.layer, ref.current.at).project ?? ref.current.at ?? projectOfTask(newest.taskId) ?? undefined;
      patch({ selected: newest.taskId, selectedProject: at ?? null, stream: [], sessionsOpen: [], trail: [], trailState: null });
      void refreshConversation(newest.taskId, at);
      void refreshSession(newest.taskId, null, at, view.stateId);
      // The trail starts at the run that was opened: the panel is showing it, so the address bar has
      // to say so — a path whose last element is not what is on screen is not an address. The detail
      // is fetched HERE rather than only on a click, because that instance tree is both what the
      // board draws and what the path stands on, and without it the two disagreed on open: the bar
      // said no run, the panel showed one.
      void refreshDetail(newest.taskId, at).then((detail) => seedTrail(detail, view.stateId));
    },
    [patch, projectOfTask, refreshConversation, refreshDetail, refreshSession, refreshTasks, refreshSharedTasks, seedTrail],
  );

  /**
   * One child's transcript, cached by instance id — what a run card opens.
   *
   * Quiet and idempotent: it fires from a click on a folded header, several may be in flight at
   * once, and a state that ran no model call answers with `empty` rather than an error. Re-fetching
   * one already held would flicker a card someone is reading, so a hit is a no-op.
   */
  const loadSession = useCallback(
    async (instanceId: string) => {
      if (ref.current.selected === null || ref.current.sessionsOpen.includes(instanceId)) return;
      // Opened, by id: the cache reads it and keeps it (`sessions` is read from it).
      patch({ sessionsOpen: [...ref.current.sessionsOpen, instanceId] });
    },
    [patch],
  );

  /**
   * Several transcripts, in one round and one patch.
   *
   * The conversation panel needs every session under the run it is drawing, because it opens all of
   * them — see `RunConversation`. Done one at a time that is N round trips AND N patches, and the
   * patches are the expensive half: each one re-renders a conversation that is still filling in, so
   * the panel visibly assembles itself a state at a time.
   *
   * Failures are DROPPED rather than cached, exactly as the single fetch drops them — a missing entry
   * is a card that says "loading" and will be asked for again, where a cached failure would be
   * permanent for the life of the selection. The `taskId` is re-read after the awaits because a
   * selection can change while eight requests are in flight, and writing those answers into the new
   * selection would file one task's words under another's instance ids.
   */
  const loadSessions = useCallback(
    async (at: ReadonlyArray<{ instanceId: string }>) => {
      if (ref.current.selected === null) return;
      const wanted = at.map((one) => sessionKey(one)).filter((id) => !ref.current.sessionsOpen.includes(id));
      if (wanted.length === 0) return;
      patch({ sessionsOpen: [...ref.current.sessionsOpen, ...new Set(wanted)] });
    },
    [patch],
  );

  const refreshPending = useCallback(async () => {
    await store.refresh("interaction:pending", undefined);
  }, [store]);

  const refreshApprovals = useCallback(async () => {
    await store.refresh("approval:pending", undefined);
  }, [store]);

  const refreshQuestions = useCallback(async () => {
    await store.refresh("question:pending", undefined);
  }, [store]);

  const refreshUserEvents = useCallback(async () => {
    await store.refresh("userEvent:pending", undefined);
  }, [store]);

  const refreshHistory = useCallback(async () => {
    if (ref.current.at !== null) await store.refresh("history:size", { project: ref.current.at });
  }, [store]);

  /**
   * Settings, config, executors and secret capabilities.
   *
   * None of the four needs a project. Settings belong to the person, so the theme applies on an
   * empty window; the other three are answered from the SHARED root when nothing is open —
   * `readConfig` never touches a project, `effectiveConfig` falls back to the base document, and
   * secret capabilities are the machine's keychain. They used to sit behind the no-project return in
   * {@link refreshAll}, which left `config` null and made both settings layers — including Shared,
   * which is always editable — render "open a project to edit its configuration".
   */
  const refreshSettings = useCallback(async () => {
    try {
      const settings = await invoke("settings:read", undefined);
      // The LAYOUT is taken once and owned here afterwards. This runs again on every project open, and
      // by then the window has a layout the engine may be up to {@link UI_WRITE_DELAY} behind — so
      // re-reading it would occasionally snap a divider back to where it was before the drag that
      // opened the project. It is the DEVICE's (decision 0018 §9): kept by the engine per device, and
      // a device with none yet starts from the machine's, in the settings file, which it keeps on.
      if (uiHydrated.current) return patch({ settings: keepingUi(settings) });
      const own = await layoutOf();
      patch({ settings: own !== undefined ? { ...settings, ui: own } : settings });
      if (own === undefined) keepLayout(settings.ui);
      uiHydrated.current = true;
    } catch (e) {
      fail(e);
    }
  }, [patch, fail, keepingUi]);

  /** What Settings' path is read against: the window's projects, as it groups them. */
  const pathContext = useCallback(
    (): SettingsPathContext => ({ projects: cur().projects, grouped: ref.current.settings.ui.groupWorkspaces !== false, machines: [] }),
    [cur],
  );

  /** Where Settings' path reads and writes (`configTargetOf`); undefined when it names nothing that exists. */
  const settingsTarget = useCallback((): ConfigTarget | undefined => configTargetOf(ref.current.settingsPath, pathContext(), ref.current.at), [pathContext]);

  const refreshConfig = useCallback(async () => {
    const windowTarget = inLayer("project");
    const target = settingsTarget();
    const shared = sameTarget(windowTarget, target);
    try {
      const [config, executors, secrets] = await Promise.all([
        invoke("config:read", { ...windowTarget }),
        invoke("executor:list", undefined),
        invoke("secret:capabilities", undefined),
      ]);
      patch({ config, executors, secrets, ...(shared ? { settingsConfig: config, settingsProblem: null } : {}) });
    } catch {
      // Nothing here needs a project, so a failure is a real one — but the panes render their own
      // emptiness and an error banner over a settings screen helps nobody.
    }
    if (shared) return;
    // Another project's, or another machine's: read as the path names it — forwarded there by the engine.
    if (target === undefined) return patch({ settingsConfig: null, settingsProblem: "Nothing to show: that project has no workspace on that machine." });
    // An answer for a path moved on from since it was asked is dropped: the newer read lands instead.
    const still = (): boolean => sameTarget(target, settingsTarget());
    try {
      const view = await invoke("config:read", { ...target });
      if (still()) patch({ settingsConfig: view, settingsProblem: null });
    } catch (e) {
      if (still()) patch({ settingsConfig: null, settingsProblem: e instanceof Error ? e.message : String(e) });
    }
  }, [patch, settingsTarget]);

  /**
   * Read the availability snapshot main already computed.
   *
   * A READ, not a check: the checks run on main's own schedule (startup, project open, config write)
   * and this only collects the answer. That is the whole difference from the button this replaced —
   * opening Settings should not be the thing that finally goes and looks.
   */
  const refreshAvailability = useCallback(async () => {
    try {
      const availability = await invoke("availability:read", undefined);
      applyAvailability(patch, availability);
    } catch {
      // Availability is a health report. Failing to fetch one must not blank the screen it annotates.
    }
  }, [patch]);

  /**
   * Which copy of each self-test state LOADS, and from which layer.
   *
   * The files ship in the built-in layer (decision 0006), so nothing is installed and nothing can be
   * missing short of a broken build. What is worth reporting is an OVERRIDE: the self-test runs in
   * the shared root's own project, whose search path is `~/.jaira` and then what ships, so a copy in
   * `~/.jaira` is the one a run uses. Asked in
   * that order, first hit wins, the same rule reference resolution follows.
   */
  const refreshDebugFiles = useCallback(async () => {
    const files = await Promise.all(
      SELF_TEST_STATES.map(async (stateId): Promise<DebugFile> => {
        for (const layer of ["base", "system"] as const) {
          try {
            const source = await invoke("workflow:read", { stateId, layer });
            if (!source.exists) continue;
            return { stateId, file: source.file, layer, text: source.text };
          } catch {
            // An unreadable layer is an absent one as far as "which copy loads" goes.
          }
        }
        return { stateId, file: "", layer: null, text: "" };
      }),
    );
    patchDebug({ files });
  }, [patchDebug]);

  const refreshAll = useCallback(async () => {
    const current = await invoke("project:current", undefined).catch(() => null);
    const at = current?.dir ?? null;
    // A project opened or made new is arrived at here: its Chat view is a new conversation in it.
    if (at !== ref.current.at) arriveAt(at);
    else patch({ at });
    // A project Settings' path names that the window no longer has is taken out of the path: the pages
    // must not go on saying they edit a document there is no way to reach. Only once the window lists
    // projects at all — before its first list, every project would look closed.
    const context = pathContext();
    const pruned = context.projects.length > 0 ? prunedPath(ref.current.settingsPath, context) : ref.current.settingsPath;
    if (pruned !== ref.current.settingsPath) patch({ settingsPath: pruned, configLayer: layerOfPath(pruned) });
    // Before the early return: preferences are the person's, and the shared root is the machine's.
    // Both mean something with no project open, and the Files view and Settings are reachable on an
    // empty window — which is where someone goes to set the shared layer up in the first place.
    // Before the early return: JaiRA's own runs belong to no checkout, so they are exactly what a
    // window with nothing open should still be able to see.
    //
    // What the cache holds — the projects, the boards, what waits on the person, the history's size — is
    // not asked for here: the window holds those views (`place`, `selected`), and a view held is read. A
    // read asked for here as well read each again behind the first, and the boards a third time (2026-11-06:
    // `board:roots` 17 times for 6 boards as a window opened, each drawn as it came). The index is brought
    // up to date once, from the cursor. `at` is set above, so this one pass reads the project's layer too.
    await Promise.all([refreshSettings(), refreshTree(), refreshConfig(), refreshAvailability(), refreshTasks(), refreshWorkflows()]);
    if (!current) return;
    await Promise.all([refreshDetail(ref.current.selected), refreshState(ref.current.stateId)]);
  }, [
    patch,
    refreshTasks,
    refreshSharedTasks,
    refreshAllConversations,
    refreshBoard,
    refreshPending,
    refreshApprovals,
    refreshQuestions,
    refreshHistory,
    refreshSettings,
    refreshConfig,
    refreshAvailability,
    refreshTree,
    refreshWorkflows,
    refreshDetail,
    refreshState,
  ]);

  /**
   * Apply the theme to the document element.
   *
   * Written as a data attribute rather than a class because that is what the stylesheet's
   * `:root[data-theme="dark"]` block selects on, and because it is trivially inspectable in
   * devtools when a colour looks wrong.
   */
  // `system` is resolved here, against the OS, and re-resolved when the OS changes its mind.
  //
  // Every piece of the look below is the EFFECTIVE `appearance` block of the address the window is
  // standing on (`lookOf`): a project may state a look of its own, and the person's own layer is
  // over every one. Before the first read it is the defaults.
  const systemDark = useSystemDark();
  const look = useMemo(() => lookOf(state.config), [state.config]);
  // No document on native (decision 0015): there the look is read from `appearance` below instead.
  const hasDocument = typeof document !== "undefined";
  useEffect(() => {
    if (hasDocument) document.documentElement.dataset["theme"] = resolveTheme(look.mode, systemDark);
  }, [look.mode, systemDark, hasDocument]);

  /**
   * Apply the typography preferences to the same element (SHELL.md §6).
   *
   * Beside the theme because it is the same gesture — a display preference written onto `:root`,
   * where it beats the stylesheet's own values without a specificity fight and without a second copy
   * of the palette. Everything downstream is already a multiple of the two bases, so this is four
   * property writes and the whole window moves coherently.
   */
  useEffect(() => {
    if (hasDocument) applyAppearance(document.documentElement, look);
  }, [look, hasDocument]);

  /**
   * Publish how each editor looks, on the same terms — see `editorLook.ts`.
   *
   * Beside the typography rather than inside it because the two travel differently: a font size is a
   * custom property and nothing else, and these are typed values that live editors are TOLD about.
   * Same gesture from here, though — one settings field, one effect, and every editor already on
   * screen follows a switch as it is flipped instead of at the next time a file is opened.
   */
  useEffect(() => {
    if (hasDocument) applyEditors(document.documentElement, look.editors);
  }, [look.editors, hasDocument]);

  /**
   * The look as plain facts, for a host with no root element to read it from — the native universal
   * tree (decision 0015), whose tokens replay `styles.css` for a palette and a scheme it has to be told.
   */
  const appearance = useMemo(() => {
    const surface = surfaceOf(look);
    const overrides = Object.fromEntries(Object.entries(typographyOf(look)).filter((e): e is [string, string] => e[1] !== null).map(([k, v]) => [k.slice(2), v]));
    return {
      palette: look.palette,
      scheme: resolveTheme(look.mode, systemDark),
      wash: surface.statusWash,
      buckets: surface.buckets === "line" ? ("line" as const) : ("box" as const),
      lanes: surface.laneColors,
      overrides,
    };
  }, [look, systemDark]);

  /**
   * Publish the renderer choices for the components that cannot be handed them.
   *
   * The Files panel gets this same field on its context — an explicit prop, because there is one
   * panel. A value view is dozens of components deep inside a transcript, so it reads the published
   * copy instead; see `renderChoice.ts` on why that is a delivery route rather than a second source.
   */
  useEffect(() => {
    publishRenderChoices(look.renderers);
  }, [look.renderers]);

  /**
   * Where the window stands, written as it moves and read back once at start — see `windowAddress.ts`.
   * Not written until the read-back has run, or the empty state a reload starts in would overwrite
   * the place it is about to return to.
   */
  const addressRestored = useRef(false);
  useEffect(() => {
    if (!addressRestored.current) return;
    writeAddress({ at: state.at, view: state.view, selected: state.selected, conversation: state.chat.taskId }, windowIo);
  }, [state.at, state.view, state.selected, state.chat.taskId]);
  // Coming to the front is being used: this window is now the device's most recently used one.
  useEffect(() => {
    const used = (): void => {
      if (addressRestored.current) writeAddress({ at: ref.current.at, view: ref.current.view, selected: ref.current.selected, conversation: ref.current.chat.taskId }, windowIo);
    };
    globalThis.addEventListener?.("focus", used);
    return () => globalThis.removeEventListener?.("focus", used);
  }, []);

  // Initial load + push subscription.
  useEffect(() => {
    void refreshAll().then(async () => {
      // A reload returns where it stood; a window opening with nothing of its own, where the device's
      // most recently used window did (decision 0018 §9). The project only while it is still open on
      // this side; the task and the conversation by id alone, which is all the engine needs to find them.
      const kept = readAddress() ?? (await lastAddress(windowIo));
      // Written from here on, and once now: a window that never moves would otherwise never say where
      // it stands, and its first reload would have nothing to come back to.
      const write = (): void => writeAddress({ at: ref.current.at, view: ref.current.view, selected: ref.current.selected, conversation: ref.current.chat.taskId }, windowIo);
      addressRestored.current = true;
      if (kept === null) return write();
      const actions = actionsRef.current;
      if (kept.at !== ref.current.at && (kept.at === null || cur().projects.some((p) => p.project === kept.at))) actions.standOn(kept.at);
      actions.setView(kept.view);
      // One selection: the Chat view draws the selected task as its thread, so it opens the
      // conversation, and every other view selects what it had selected.
      if (kept.view === "chat" && kept.conversation !== null) actions.openConversation(kept.conversation);
      else if (kept.selected !== null) actions.select(kept.selected);
    });
    // A task picked outside the window: as what awaits the person opens (`openAttention`).
    const openPicked = (taskId: string, project: string | undefined): void => actionsRef.current.openAttention(taskId, project);
    outsideOpener = openPicked;
    const unsubscribe = bridge().subscribe((message: PushMessage) => {
      // The cache first (decision 0018): a page is applied, a missed one reconciled. An invalidate is a
      // hint that something moved — after a reconnect, every scope — so the cache asks from its cursor.
      store.push(message);
      if (message.type === "store:invalidate") void store.reconcile();
      // An INVALIDATE about a project this window is not showing.
      //
      // Narrow on purpose. JaiRA's own project forced it — a sync runs there and invalidates ITS task
      // list, and a window with no user project open then asked for tasks it has none of, which throws
      // by design. But it applies to INVALIDATES only: an `engine:event` or a `log:entry` from that
      // same run is exactly what the person who pressed the button is waiting to see, and dropping
      // those made a running sync indistinguishable from a button that did nothing.
      // The lists, the boards and what waits on the person are the cache's — it has just been told to
      // reconcile. What is left is what the change log does not carry: the files on disk (a state's
      // view, the tree, the workflows), the configuration and what works on this machine.
      const about = (message as { project?: string }).project;
      if (message.type === "store:invalidate" && about !== undefined && about !== ref.current.at) return;
      switch (message.type) {
        case "task:open":
          // Picked in a toast.
          openPicked(message.taskId, message.project);
          break;
        case "approval:resolved":
          patch({ answeredApprovals: withAnswered(ref.current.answeredApprovals, message.requestId, true) });
          break;
        case "approval:requested":
          patch({ answeredApprovals: withAnswered(ref.current.answeredApprovals, message.pending.requestId, false) });
          break;
        case "store:invalidate":
          if (message.scope === "tasks" || message.scope === "board") {
            void refreshState(ref.current.stateId);
            void refreshTaskState(ref.current.taskWorkflow);
          }
          if (message.scope === "workflows") {
            store.filesChanged();
            void refreshTree();
            void refreshState(ref.current.stateId);
            void refreshWorkflows();
            void refreshTaskState(ref.current.taskWorkflow);
          }
          if (message.scope === "config") void refreshConfig();
          if (message.scope === "availability") void refreshAvailability();
          break;
        case "engine:event": {
          const line = engineLine(message.event);
          // A sync's events name a task nobody selected — it runs in JaiRA's own project. While one is
          // in flight, anything not about the selected task is that sync narrating itself.
          if (message.taskId !== ref.current.selected) {
            if (ref.current.sync.running) {
              patch({ sync: { ...ref.current.sync, progress: [...ref.current.sync.progress, line].slice(-SYNC_PROGRESS_LIMIT) } });
            }
            return;
          }
          // A call settled: its record has landed, so the live tail ends — the transcripts held still while
          // it streamed are held live again by the hold effect, and read.
          const ev = message.event as { type?: string; instanceId?: string };
          if ((ev.type === "operation.completed" || ev.type === "operation.failed") && typeof ev.instanceId === "string") {
            liveDraw.drop();
            patch({ liveTurn: null });
          }
          // The run's shape and narration — the instance tree, the session history, the conversation — are
          // the cache's: every entry and record the run writes reaches it through the change log.
          setState((s) => ({ ...s, stream: [...s.stream, line].slice(-STREAM_LIMIT) }));
          break;
        }
        // What waits on the person is the cache's: an ask and its settling each reach the change log.
        case "placement:changed": {
          // What is being placed or waits, whole (decision 0013 §5): the waiting conversation's own
          // figures move with it, and nothing else is re-read.
          // The queue is the cache's (it hears the change through the log); the moves are news to act on.
          // A waiting task that started on ANOTHER workspace was re-made there under a new id: the
          // thread, and the selection, follow it.
          for (const went of message.moved ?? []) {
            if (ref.current.chat.taskId === went.taskId) {
              patch({ chat: { ...ref.current.chat, taskId: went.to.taskId, project: went.to.project } });
              actionsRef.current.select(went.to.taskId, went.to.project);
            } else if (ref.current.selected === went.taskId) {
              actionsRef.current.select(went.to.taskId, went.to.project);
            }
          }
          break;
        }
        case "run:finished": {
          void refreshState(ref.current.stateId);
          // Every cached transcript of the finished run was fetched while it could still grow. The
          // panel refetches what it is showing; the live tail's record has landed with it.
          if (message.taskId === ref.current.selected) {
            liveDraw.drop();
            patch({ liveTurn: null });
          }
          break;
        }
        case "session:turn": {
          // Somebody ELSE's turn. There is one tail here and it belongs to what is on screen, so a
          // delta from another task is dropped rather than folded in: a background sync, a run in
          // another project, or a conversation in another window would otherwise write its answer
          // into the transcript being read. `n` is per task, so a stray one also breaks the merge
          // protocol — the skip rule compares counts that were never counting the same thing.
          if (message.taskId !== ref.current.selected) break;
          // Already folded in — the tail was seeded from a `session:live` snapshot that had seen
          // this delta. Applying it again would show the fragment twice.
          const live = liveDraw.latest(ref.current.liveTurn);
          if (alreadyFolded(live, message)) break;
          // The fold itself is shared with a made task's nested conversation (`liveTurnFold.ts`),
          // which holds a tail of its own for its task and must fold identically.
          liveDraw.hold(foldLiveTurn(live, message));
          break;
        }
        case "workspace:progress": {
          // Only a job this window started: another window's has no row here.
          const job = ref.current.workspaceJobs[message.jobId];
          if (job === undefined) break;
          let next: WorkspaceJob = { ...job, phase: message.phase };
          if (message.step !== undefined) next = withStep(next, message.step);
          if (message.text !== undefined) next = appendJobText(next, message.text);
          patch({ workspaceJobs: { ...ref.current.workspaceJobs, [message.jobId]: next } });
          break;
        }
        case "workspace:finished": {
          const job = ref.current.workspaceJobs[message.jobId];
          if (job === undefined) break;
          patch({ workspaceJobs: { ...ref.current.workspaceJobs, [message.jobId]: { ...job, finished: message } } });
          // The new workspace is a project now: the lists and the groups follow.
          if (message.dir !== undefined) void refreshAll();
          break;
        }
        case "install:output": {
          // Only an install this window started and is still showing: one another window started has
          // no row here waiting for it, and would never be told it ended.
          const key = installLogKey(message.target);
          const log = ref.current.installLogs[key];
          if (log === undefined || !log.running) break;
          patch({ installLogs: { ...ref.current.installLogs, [key]: appendInstallLog(log, message.text, message.command) } });
          break;
        }
        case "log:entry": {
          // Only for the Logs room on screen, its one reader: opened, it reads the newest page itself
          // (`setView`). Kept here while it was not, every line drew the whole app again — two a second
          // from an engine refusing a channel took the Windows debug build to a full core (2026-12-01).
          if (ref.current.view !== "logs") break;
          // PREPENDED rather than re-fetched: entries arrive one at a time, and the newest is at the
          // top. Capped from the far end — the pages a reader scrolled back to are the ones they are
          // least likely to want kept, and the mirror still holds them.
          const logs = [message.entry, ...ref.current.logs];
          patch({ logs: logs.length > LOG_LIMIT ? logs.slice(0, LOG_LIMIT) : logs });
          break;
        }
      }
    });
    return () => {
      unsubscribe();
      if (outsideOpener === openPicked) outsideOpener = undefined;
    };
  }, [
    refreshAll,
    refreshTasks,
    refreshSharedTasks,
    refreshAllConversations,
    refreshBoard,
    refreshProjects,
    refreshDetail,
    refreshPending,
    refreshApprovals,
    refreshQuestions,
    refreshHistory,
    refreshConfig,
    refreshTree,
    refreshWorkflows,
    refreshState,
    refreshTaskState,
    refreshConversation,
    refreshSession,
  ]);

  const actions = useMemo(
    () => ({
      /**
       * Select a task, in the project it belongs to, from wherever it was clicked.
       *
       * Three things travel with the click, and each one was a bug without it:
       *
       *  - **`project`** — a task id is a rowid in ONE database, and both views now show JaiRA's own
       *    runs beside the checkout's. Reading a system task out of the user's project answers
       *    "unknown task".
       *  - **the inspector swaps onto the task**, which is the contextual-inspector rule: what you
       *    clicked is what the right-hand column describes. {@link AppState.inspectFrom} remembers
       *    what it was showing, so the panel has somewhere to go back to.
       *  - **`atState`** — the state whose panel the click came from, so the transcript opens at
       *    THIS state's instance rather than at the deepest one the task reached. See
       *    {@link refreshSession}.
       *  - **`atInstance`** — one RUN of that state, when the click knows which: an event notice
       *    opens the events task at the automation's firing that posted it, not the newest firing.
       */
      select: (taskId: string | null, project?: string, atState?: string | null, atInstance?: string | null) => {
        // Named, then the task's OWN project where a list knows it, then whatever the last selection
        // resolved to, then the owner of the open file — NOT the focused project, which with no
        // checkout open is none and makes every read that follows throw. See `projectOfTask` for why
        // a stamped row outranks the previous selection, and `owningProject` for the last step.
        const at =
          project ?? (taskId === null ? undefined : projectOfTask(taskId)) ?? ref.current.selectedProject ?? owningProject();
        // OPENING IS LOOKING (SHELL.md §4.3). A status pill counts what has stopped since you last
        // looked, so the gesture that clears it is the one that answers it — going and reading the
        // thing. Clicking the pills stays as the way to dismiss a row you are not going to open.
        //
        // Marked to the row's OWN clock rather than to now, for the reason `markProjectSeen` is: a
        // turn landing in the same millisecond as the click is news, and `Date.now()` swallows it.
        // Not one opened by arriving at its project, which is not read until it is looked at (`unseenHold`).
        if (taskId !== null && ref.current.chat.unseenHold !== taskId) {
          const clock = taskClock(taskId);
          if (clock !== null) {
            const next = withSeen(ref.current.settings.ui, taskId, clock);
            if (next !== ref.current.settings.ui) setUi(next);
          }
        }
        const from = atState ?? ref.current.stateId;
        patch({
          selected: taskId,
          selectedProject: taskId === null ? null : (at ?? null),
          // One column, one subject: a card clicked takes the panel back off whatever workflow was
          // being described. See {@link AppState.taskWorkflow}.
          taskWorkflow: null,
          taskWorkflowProject: null,
          taskWorkflowRun: null,
          stream: [],
          sessionsOpen: [],
          landing: taskId !== null && atInstance !== undefined && atInstance !== null ? { taskId, instance: atInstance, at: Date.now() } : null,
          // A trail names one task's instances (see `trail.ts`), so arriving at another task starts
          // a new one rather than extending this.
          trail: [],
          trailState: null,
          // Back to following the bar. A task card in a state's board IS a run of that state, and the
          // panel describes wherever the path now ends — see {@link AppState.inspect}.
          inspect: "path",
          // Only on the way IN. Clicking a second task while already on one must not overwrite the
          // state we came from with the task we are leaving — that is what turns Back into a loop.
          ...(taskId !== null && ref.current.inspect === "path" ? { inspectFrom: ref.current.stateId } : {}),
          // An opened process task stays open while it is the one selected (decision 0032, ruling 5).
          processOpen: taskId !== null && ref.current.processOpen === taskId ? taskId : null,
          // Another task selected: what `openAttention` asked the panel to show about the last is let go.
          ...(ref.current.conversationAsk !== null && ref.current.conversationAsk.taskId !== taskId ? { conversationAsk: null } : {}),
        });
        // A process task has a detail (its process) and nothing else to read: no run, no conversation.
        if (taskId !== null && isProcessTaskId(taskId)) {
          void refreshDetail(taskId, at);
          return;
        }
        void refreshDetail(taskId, at).then((detail) => seedTrail(detail, from));
        void refreshConversation(taskId, at);
        void refreshSession(taskId, atInstance ?? null, at, from);
      },

      /**
       * Walk into a run: append it to the path, and show it.
       *
       * The whole of "the view is the last element" — everything else here is bookkeeping to make
       * that true. The transcript moves to this instance (so a leaf tail shows what it said), the
       * declared children of its state are fetched (so a composite tail has columns for what never
       * ran), and the inspector follows, because the context bar describes where you are standing.
       */
      walkInto: (node: InstanceNode) => actionsRef.current.walkTo(ref.current.trail.length, node),

      /**
       * Put a run at one level of the path, replacing everything from there down.
       *
       * Both moves are this. Walking IN appends at the end; picking a sibling out of a chevron's menu
       * replaces at that level, because a sibling is not a step deeper and the levels below it
       * described a descent through the run you just left.
       */
      walkTo: (index: number, node: InstanceNode) => {
        patch({ trail: [...ref.current.trail.slice(0, index), stepOf(node)], inspect: "path" });
        void refreshSession(ref.current.selected, node.instanceId, ref.current.selectedProject ?? undefined);
        void refreshTrailState(node.stateId);
      },

      /**
       * Walk into a SUBAGENT CONVERSATION — a doorway row, appended to the path as a step.
       *
       * The step names the HOST instance (the run whose session holds the chain) plus the call id
       * that keys it; see `TrailStep.sidechain`. The host is a piece of whatever panel the doorway
       * was clicked in, which may be deeper than the trail's tail — that is fine, because the step
       * carries its own host rather than assuming the tail. No `trailState`: a sidechain declares
       * no children, so there is no board to fetch columns for.
       */
      walkIntoSidechain: (node: InstanceNode, call: string, name: string) => {
        patch({
          trail: [...ref.current.trail, { instanceId: node.instanceId, stateId: node.stateId, sidechain: call, name }],
          trailState: null,
          inspect: "path",
        });
      },

      /**
       * Walk back out to a crumb. `-1` is the file itself — the state, before any run was chosen.
       *
       * Truncating to the file CLEARS the selection rather than keeping it: with no run in the path
       * the view is the state's own board, and a highlighted task in it would be claiming a run is
       * open when the bar says none is.
       */
      walkBackTo: (index: number) => {
        if (index < 0) {
          // The detail goes with the selection. Left behind, the board would keep drawing that run's
          // executions — the previous level of the walk — under a path that says no run is open.
          patch({
            trail: [],
            trailState: null,
            selected: null,
            sessionInstance: null,
            sessionsOpen: [],
            inspect: "path",
            processOpen: null,
          });
          return;
        }
        const trail = ref.current.trail.slice(0, index + 1);
        const step = trail.at(-1);
        if (step === undefined) return;
        patch({ trail, inspect: "path" });
        void refreshSession(ref.current.selected, step.instanceId, ref.current.selectedProject ?? undefined);
        void refreshTrailState(step.stateId);
      },

      /**
       * Narrow the Tasks view to one project, or back to the listing of all of them.
       *
       * See {@link AppState.taskFocus}. Nothing is fetched — every group's board is already loaded,
       * because the listing draws them all.
       */
      focusProject: (project: string | null) => {
        // It moves `at`, so it is standing somewhere else, and everything read FOR a place is read
        // again — `standOn`, which refreshes the picker's roots and the tree this did, and the
        // project's own lists this did not: its task list stayed the last project's, so the Chat list
        // drew that project's conversations under this one's name.
        if (project !== ref.current.at) return actionsRef.current.standOn(project);
        patch({ taskFocus: project });
      },

      /**
       * Put the address on a project — what clicking a project row in the sidebar does.
       *
       * Null is the ROOT, which is a real place and not "nothing chosen": the Tasks board lists
       * every group there, Settings edits `base`, and no project is expanded because there is no
       * project for the views to be views OF.
       *
       * It moves the Tasks narrowing with it, because the two are one address (SHELL.md §2.2) and a
       * board still filtered to the project you have just left is a column describing somewhere
       * else. Nothing is CLOSED by this: standing somewhere else is not closing where you were, and
       * that is the whole difference between an address and a mode.
       */
      standOn: (project: string | null) => {
        if (project === ref.current.at) return;
        arriveAt(project, { taskFocus: project, trail: [], trailState: null });
        // Told to the engine, which is where a reloaded window asks where it stands (`project:current`,
        // the project THIS connection opened last). Without it the address moved only here: a window
        // that crashed while standing on JaiRA came back on mist-server, the last project it had
        // OPENED. Re-opening one already open is a no-op there; only this machine's own checkouts.
        const standing = project === null ? undefined : cur().projects.find((p) => p.project === project);
        if (standing?.kind === "user" && parseRemoteProjectKey(project!) === undefined) void invoke("project:open", { dir: project! }).catch(() => undefined);
        void refreshTree();
        void refreshWorkflows();
        void refreshConfig();
        void refreshTasks();
        void refreshHistory();
        // The ROOT's conversation list spans every project, so moving to the root is arriving at a
        // list this window may never have fetched. It was filled once at startup — before main had
        // finished reopening the projects it is a list OF — and then only by task invalidates, so a
        // window that had simply not been told anything since it opened showed an empty root.
        void refreshAllConversations();
      },

      /**
       * Drill into one project's board. `null` returns that group to its workflow roots.
       *
       * Also NARROWS to that project, because a drill is a statement about where you want to be: the
       * levels below a workflow root only exist inside one project, so an address that grew them
       * while the column was still listing every group would be a path describing one of the things
       * on screen and not the others.
       *
       * And it drops the WALK. A run on the path was reached through the level you are leaving, so
       * once that level changes the run is no longer below it — kept, the column went on showing that
       * run while the crumbs said you had gone somewhere else, which is what made clicking the
       * project crumb look like a button that did nothing.
       */
      drillProject: (project: string, level: string | null) => {
        patch({
          levels: { ...ref.current.levels, [project]: level },
          taskFocus: project,
          trail: [],
          trailState: null,
          processOpen: null,
        });
        void refreshProjects();
      },

      /**
       * Walk into a task from the Tasks board: put ITS RUN at this level on the address.
       *
       * The other half of the drill. Double-clicking a COLUMN goes to that state and shows every
       * task inside it, and double-clicking a CARD used to do the same thing — which answered a
       * question about one run by opening the board of the state it happened to be in. This is the
       * question the click actually asked: `.jaira › hello_world › #3`, and the middle column
       * redraws as that run rather than as its neighbours.
       *
       * `level` is the state the walk begins at — the board's own level, or the card's workflow at
       * the root listing, which is the same rule the Files view uses when it seeds a trail from an
       * open state's board. The board is drilled to it first, so the address has a state segment for
       * the run to hang off; without that step a card opened from the root listing would read
       * `.jaira › #3` and name no workflow at all.
       *
       * A task that never entered `level` gets no trail. It has no run there to walk into, and a
       * crumb standing on an instance that does not exist is worse than one crumb fewer.
       */
      openTask: (taskId: string, project: string, level: string) => {
        // A process task (decision 0032, ruling 5): its task view is its card, in the `Process` workflow
        // — the board drilled to it for the crumbs, and nothing read but its detail.
        if (isProcessTaskId(taskId)) {
          if (ref.current.levels[project] !== PROCESS_WORKFLOW) {
            patch({ levels: { ...ref.current.levels, [project]: PROCESS_WORKFLOW } });
            void refreshProjects();
          }
          patch({
            selected: taskId,
            selectedProject: project,
            taskFocus: project,
            taskWorkflow: null,
            taskWorkflowProject: null,
            taskWorkflowRun: null,
            stream: [],
            sessionsOpen: [],
            trail: [],
            trailState: null,
            inspect: "path",
            processOpen: taskId,
          });
          void refreshDetail(taskId, project);
          return;
        }
        if (ref.current.levels[project] !== level) {
          patch({ levels: { ...ref.current.levels, [project]: level } });
          void refreshProjects();
        }
        patch({
          selected: taskId,
          selectedProject: project,
          taskFocus: project,
          // A run walked into is the subject now — see {@link AppState.taskWorkflow}.
          taskWorkflow: null,
          taskWorkflowProject: null,
          taskWorkflowRun: null,
          stream: [],
          sessionsOpen: [],
          trail: [],
          trailState: null,
          inspect: "path",
          processOpen: null,
        });
        void refreshDetail(taskId, project).then((detail) => {
          // A LATE answer for a card that is no longer the one on the path — clicking a second task
          // while the first one's detail is still in flight. Same guard `seedTrail` carries, against
          // the same round trip.
          if (ref.current.selected !== taskId) return;
          const node = instanceOf(detail?.instances ?? [], level);
          if (node === undefined) return;
          patch({ trail: [stepOf(node)] });
          void refreshTrailState(node.stateId);
        });
        void refreshConversation(taskId, project);
        void refreshSession(taskId, null, project, level);
      },

      /** Fetch one child run's transcript, for a card that has just been opened. */
      loadSession: (instanceId: string) => void loadSession(instanceId),

      /** Fetch every transcript a session-panelled conversation is about to draw. */
      loadSessions: (at: ReadonlyArray<{ instanceId: string }>) => void loadSessions(at),

      /** Look at another state's conversation — clicking a row of the task's history. */
      showSession: (instanceId: string | null) => {
        void refreshSession(ref.current.selected, instanceId);
      },

      /**
       * Read what one process printed.
       *
       * POLLED on open rather than streamed: a chatty agent pushing every chunk would flood the
       * channel with output nobody is looking at, and a fetch cannot flood.
       */
      openJobOutput: async (jobId: number) => {
        try {
          patch({ jobOutput: { jobId, chunks: await invoke("job:output", { jobId }) } });
        } catch (e) {
          fail(e);
        }
      },
      closeJobOutput: () => patch({ jobOutput: null }),
      /**
       * Ask the log a different question — a level, a source, a substring.
       *
       * The filters live in the PANEL and the reading happens in main, so they travel with the
       * request rather than being applied to what arrived: a search that only sifted the page in
       * hand would be a search of the last five minutes wearing the clothes of a search of the log.
       */
      searchLogs: (query: LogQuery) => void refreshLogs(query),
      /** The next page towards the past — what scrolling to the end of the list asks for. */
      loadOlderLogs: (query: LogQuery) => void loadOlderLogs(query),
      /**
       * Put the inspector back where it was before a task took it over.
       *
       * The Back arrow, and what clicking the panel header does. It RESTORES rather than merely
       * switching: following a task's link to another state moves {@link AppState.stateId}, so
       * "show the state again" and "go back" stopped being the same place the moment the task panel
       * gained links. `inspectFrom` is the place; when it is still the open file, this is the cheap
       * switch it always was.
       */
      inspectState: () => {
        const back = ref.current.inspectFrom;
        patch({ inspect: "path", inspectFrom: null });
        // Which now means "describe the end of the address again" — the file when no run is on it,
        // and the run when one is. Restoring the state that was open is the other half, and it is
        // still needed because a task's links can move it out from under you.
        if (back === null || back === ref.current.stateId) return;
        actionsRef.current.selectState(back);
      },
      /**
       * Describe the TASK a run belongs to, rather than the run.
       *
       * The third subject of the context panel, and the only one with no click of its own: a run is
       * reached by walking into it and a file by opening it, but the task around them is something
       * you ask for — which is why this is a link on the run's panel rather than a mode.
       */
      inspectTask: () => patch({ inspect: "task" }),
      /**
       * Walk into a level in the Tasks view. `null` returns to the root listing.
       *
       * The breadcrumb is clickable before a project is open, so this needs the same guard
       * {@link setView} does.
       */
      drillTo: (level: string | null) => {
        if (ref.current.at === null) return;
        void refreshBoard(level);
      },
      dismissError: () => patch({ error: null }),
      dismissNotice: () => patch({ notice: null }),
      /**
       * Open — or make — a project on another machine (decision 0013 §8). A folder that is not a project
       * yet is set up there when opened, as the OS dialog's "Open" asks here.
       */
      /** Open the Open dialog (decision 0027): a project from `+ Open`, or another workspace of one. */
      openProjectDialog: (start: OpenFlowStart) => patch({ opening: start }),
      closeOpenDialog: () => patch({ opening: null }),
      /**
       * Make a workspace on a machine — cloned or copied, opened, brought, set up — and follow it here.
       * Answers with the job's id; its progress arrives as pushes.
       */
      createWorkspace: async (request: WorkspaceCreateRequest, label: string): Promise<string | undefined> => {
        try {
          const { jobId } = await invoke("workspace:create", request);
          const job: WorkspaceJob = { jobId, machine: request.machine ?? "", label, phase: "fetch", steps: [], text: "", request };
          patch({ workspaceJobs: { ...ref.current.workspaceJobs, [jobId]: job } });
          return jobId;
        } catch (e) {
          fail(e);
          return undefined;
        }
      },
      cancelWorkspace: (jobId: string) => {
        const job = ref.current.workspaceJobs[jobId];
        void invoke("workspace:cancel", { jobId, ...(job?.request.machine !== undefined ? { machine: job.request.machine } : {}) }).catch(() => undefined);
      },
      dismissWorkspaceJob: (jobId: string) => {
        const { [jobId]: _gone, ...rest } = ref.current.workspaceJobs;
        patch({ workspaceJobs: rest });
      },
      openOnMachine: async (machine: string, dir: string, mode: "open" | "init") => {
        patch({ busy: true, error: null });
        try {
          // A folder is opened as it is (2026-12-29): `.jaira/` is made when JaiRA first writes there. A
          // machine running an older JaiRA still refuses one without it, and is asked to set it up instead.
          if (mode === "init") await invoke("project:init", { dir, machine });
          else await invoke("project:open", { dir, machine }).catch((e: unknown) => (/not a JaiRA project/.test(String((e as Error)?.message ?? e)) ? invoke("project:init", { dir, machine }) : Promise.reject(e)));
          patch({ busy: false });
          await refreshAll();
        } catch (e) {
          fail(e);
        }
      },
      /**
       * Take a project out of the app (the project menu's Delete): each of its workspaces closed and
       * forgotten on the machine that holds it, its folders left on disk. A window standing in it goes
       * to the root. Each workspace is its own request: one on a machine that is offline is said, and
       * the rest still go.
       */
      removeProject: async (workspaces: readonly string[]) => {
        const was = ref.current.at;
        const to = was !== null && workspaces.includes(was) ? null : was;
        if (to !== was) actionsRef.current.standOn(to);
        const done = await Promise.allSettled(workspaces.map((project) => invoke("project:close", { project })));
        const failed = done.flatMap((d) => (d.status === "rejected" ? [d.reason as unknown] : []));
        await refreshAll();
        // `refreshAll` sets the address to the engine's last-opened project: put it back where it goes.
        actionsRef.current.standOn(to);
        if (failed.length > 0) fail(failed[0]);
      },
      /**
       * Draw a project as its letters, or as its icon again (its menu): `project.icon` of the person's
       * own settings for the project, which follow them to their other machines — `false` for letters,
       * and nothing said for the icon the engine finds.
       */
      setProjectIcon: async (project: string, shown: boolean) => {
        try {
          const read = await invoke("config:read", { project });
          await invoke("config:write", { layer: "projectYou", project, config: withIconSetting(read.projectYou, shown ? undefined : false) as never });
          await refreshConfig();
        } catch (e) {
          fail(e);
        }
      },
      /** Send a task waiting for a workspace to one, by hand (decision 0013 §5, ruled "4a"). */
      runQueuedOn: async (taskId: string, project: string, target: string) => {
        try {
          await invoke("placement:runOn", { taskId, project, target });
        } catch (e) {
          fail(e);
        }
      },
      /** Clones of one repository as one project, or each workspace on its own (decision 0013 §4). */
      setGroupWorkspaces: (on: boolean) => {
        const { groupWorkspaces: _was, ...rest } = ref.current.settings.ui;
        setUi(on ? rest : { ...rest, groupWorkspaces: false });
      },
      /** The sidebar's projects in the order they were dragged into (`ui.projectOrder`, `movedProjectOrder`). */
      /** Hide a project or a workspace in JaiRA's rail, or show it again (`project:hide`): it stays open, and other apps still show it. */
      hideProject: async (key: string, hidden: boolean) => {
        try {
          await invoke("project:hide", { key, hidden });
          // A view is no change the change log carries: read the list again now.
          await refreshProjects();
        } catch (e) {
          fail(e);
        }
      },
      /** Show only the workspaces with a `.jaira/`, or every one. */
      setProjectFilter: async (onlyWithFile: boolean) => {
        try {
          await invoke("project:filter", { onlyWithFile });
          await refreshProjects();
        } catch (e) {
          fail(e);
        }
      },
      /** JaiRA's view of the open workspaces, as Settings → Projects lists it. */
      readProjectView: () => invoke("project:view", undefined),
      setProjectOrder: (order: readonly string[]) => {
        setUi({ ...ref.current.settings.ui, projectOrder: [...order] });
      },

      /**
       * Which workflow the New-task form is filling in, and the boxes that go with it.
       *
       * Two steps rather than one because the second is a round trip: picking a root is instant, and
       * its declared inputs arrive a moment later into {@link AppState.workflowForms}, where the form
       * reads them. Nothing is cleared in between — see {@link refreshWorkflowForm} — so switching
       * between two workflows does not flash an empty form.
       *
       * The picked root is not held here. It is the form's own state: a popover that is closed has no
       * workflow picked, and remembering one across an open would be answering a question that was
       * asked and abandoned.
       */
      pickWorkflow: (stateId: string) => void refreshWorkflowForm(stateId),

      /**
       * Describe a WORKFLOW in the Tasks panel — the board's answer to clicking a file in the tree.
       *
       * A board column is a state, and until this the only thing on the Tasks view a click could
       * describe was a card. So the panel had nothing to say about the place every card in front of
       * you was sitting in, while the same state opened in the Files view had its inputs, its
       * validation, its dependants and a button to run it.
       *
       * The task selection is CLEARED, not kept: one column, one subject, and the last thing clicked
       * is what it is about. `select` does the same in the other direction.
       */
      selectWorkflow: (stateId: string | null, project?: string) => {
        patch({
          taskWorkflow: stateId,
          taskWorkflowProject: stateId === null ? null : (project ?? ref.current.at),
          // A column names a state and nothing narrower, so whatever run the panel was last scoped
          // to is not this one — see {@link AppState.taskWorkflowRun}.
          taskWorkflowRun: null,
          // Letting go of the workflow subject is going back to the rule — the panel describes the
          // end of the address again. Only from `workflow`: a click that lands on a column while the
          // panel is describing a task must not quietly change what Back means there.
          ...(stateId === null && ref.current.inspect === "workflow" ? { inspect: "path" as const } : {}),
          ...(stateId === null ? { taskState: null } : { selected: null, selectedProject: null, stream: [] }),
        });
        if (stateId === null) return;
        void refreshTaskState(stateId);
        void refreshWorkflowForm(stateId);
      },

      /**
       * Describe the workflow ONE conversation was opened by — the link in a session panel's gutter.
       *
       * Two things separate it from {@link selectWorkflow}, and both come from where it is clicked.
       *
       * The task stays selected. A column click is somebody leaving a card behind; this is somebody
       * reading a run and asking what the state behind it says, and dropping the selection would
       * take away both the conversation they were reading and the way back to it.
       *
       * The panel is scoped to the RUN: `taskWorkflowRun` is what fills the inspector's run form
       * with the inputs this pass was actually called with, and the run history beside it marks this
       * task because `selected` is still pointing at it.
       */
      inspectWorkflow: (stateId: string, instanceId: string, project?: string) => {
        patch({
          inspect: "workflow",
          taskWorkflow: stateId,
          taskWorkflowProject: project ?? ref.current.selectedProject ?? ref.current.at,
          taskWorkflowRun: instanceId,
        });
        void refreshTaskState(stateId);
        void refreshWorkflowForm(stateId);
      },

      /**
       * Create a task, from the workflow picked and the boxes its inputs produced.
       *
       * No title is asked for, and that is the point of the form's shape: a title typed before the
       * work exists is a name for something nobody has seen yet, and the one anybody actually wants
       * — `feature/plan #3` — is derivable. Generated exactly as the Files view's Run button
       * generates it ({@link runTitle}), from the runs this workflow has already had here, so a task
       * made from either surface reads the same on the board. Renaming one is a row's own menu item.
       *
       * In the FOCUSED project, which is the only project the button is offered in and the one whose
       * board the new card appears on.
       */
      createTask: async (workflow: string, inputs: Record<string, JsonValue>, sources: RunSources = {}) => {
        patch({ busy: true, error: null });
        try {
          const summary = await invoke("task:create", {
            title: runTitle(workflow, runHistoryOf(workflow, cur().tasks, null).startedHere.length),
            workflow,
            ...(Object.keys(inputs).length > 0 ? { inputs } : {}),
            // Slots taken FROM A TASK (decision 0005 §2): read by the main process, now or when the
            // source completes — the new task holds for it until then.
            ...(Object.keys(sources).length > 0 ? { sources } : {}),
          });
          // Selected before anything else lands, for the reason `runState` does it: the panels that
          // follow a task have to be pointed at it to show its beginning rather than its middle.
          patch({ busy: false, selected: summary.taskId, taskWorkflow: null, taskWorkflowProject: null, taskWorkflowRun: null });
          await Promise.all([refreshTasks(), refreshBoard(), refreshProjects(), refreshDetail(summary.taskId)]);
        } catch (e) {
          fail(e);
        }
      },
      /**
       * Start (or re-start) a task, in the project that holds it.
       *
       * `project` is not optional decoration once JaiRA's own runs are reachable from the Files
       * inspector: a shared workflow's task is a row in the system project's database, and starting
       * it against the focused one answers "unknown task".
       */
      startTask: async (taskId: string, fake?: unknown, project?: string) => {
        patch({ busy: true, error: null, stream: [] });
        try {
          await actionsRef.current.startTaskAsking({
            taskId,
            ...(fake !== undefined ? { fake: fake as never } : {}),
            ...(project !== undefined ? { project } : {}),
          });
          patch({ busy: false });
        } catch (e) {
          fail(e);
        }
      },
      cancelTask: async (taskId: string, project?: string) => {
        try {
          await invoke("task:cancel", { taskId, ...(project !== undefined ? { project } : {}) });
        } catch (e) {
          fail(e);
        }
      },
      /**
       * End a conversation that is a program (decision 0029 §2): its `input()` returns `null`, and it
       * does what it does at its end — `session` is reviewed for lessons. See "chat:end".
       */
      endConversation: async (taskId: string, project?: string) => {
        try {
          await invoke("chat:end", { taskId, ...(project !== undefined ? { project } : {}) });
          await refreshTasks();
        } catch (e) {
          fail(e);
        }
      },
      /**
       * Run a task again. The response's task id is the one that actually started — a finished
       * task reruns as a fresh copy (see "task:rerun") — so the selection follows it: the card the
       * user is now watching is the run that is happening, not the record it was made from.
       */
      rerunTask: async (taskId: string, project?: string) => {
        patch({ busy: true, error: null, stream: [] });
        try {
          const started = await invoke("task:rerun", { taskId, ...(project !== undefined ? { project } : {}) });
          patch({ busy: false, selected: started.taskId, selectedProject: project ?? ref.current.selectedProject });
          await Promise.all([refreshTasks(), refreshBoard(), refreshDetail(started.taskId, project)]);
        } catch (e) {
          fail(e);
        }
      },
      /**
       * Pick a stopped task up where it left off.
       *
       * Unlike `rerunTask` the task id never changes: resuming is something a task does to itself,
       * and the copy-a-finished-task rule has no counterpart here — a completed or canceled run is
       * refused outright rather than duplicated, because there is nothing to continue.
       */
      resumeTask: async (taskId: string, project?: string) => {
        patch({ busy: true, error: null, stream: [] });
        try {
          await invoke("task:resume", { taskId, ...(project !== undefined ? { project } : {}) });
          patch({ busy: false });
          await Promise.all([refreshTasks(), refreshBoard(), refreshDetail(taskId, project)]);
        } catch (e) {
          fail(e);
        }
      },
      /**
       * Delete everything past a point and carry on from there — see "task:rewind".
       *
       * The same task, so the selection stays; what changes is everything the detail and the
       * conversation were drawing past the point, which the refresh below replaces.
       */
      rewindTask: async (taskId: string, seq: number, project?: string) => {
        patch({ busy: true, error: null, stream: [] });
        try {
          await invoke("task:rewind", { taskId, at: seq, ...(project !== undefined ? { project } : {}) });
          patch({ busy: false });
          await Promise.all([refreshTasks(), refreshBoard(), refreshDetail(taskId, project)]);
        } catch (e) {
          fail(e);
        }
      },
      /**
       * A second task sharing everything before a point — see "task:fork". The copy is what is
       * running now, so the selection follows it, exactly as a re-run's does.
       */
      forkTask: async (taskId: string, seq: number, project?: string) => {
        patch({ busy: true, error: null, stream: [] });
        try {
          const started = await invoke("task:fork", { taskId, at: seq, ...(project !== undefined ? { project } : {}) });
          patch({ busy: false, selected: started.taskId, selectedProject: project ?? ref.current.selectedProject });
          await Promise.all([refreshTasks(), refreshBoard(), refreshDetail(started.taskId, project)]);
        } catch (e) {
          fail(e);
        }
      },
      /**
       * The Chat view's fork: a second conversation sharing everything before a message, with the
       * message typed into it as its first own turn. Opened as the conversation being read, the way
       * a new conversation is.
       */
      forkConversation: async (taskId: string, seq: number, message: string, overrides: ChatSettings = {}, project?: string): Promise<string | null> => {
        const text = message.trim();
        if (text === "") return null;
        patch({ chat: { ...ref.current.chat, busy: true, error: null } });
        try {
          const forked = await invoke("task:fork", {
            taskId,
            at: seq,
            message: text,
            overrides,
            ...(project !== undefined ? { project } : {}),
          });
          patch({ chat: { ...ref.current.chat, taskId: forked.taskId, project: project ?? ref.current.chat.project, busy: false, opening: null } });
          actionsRef.current.select(forked.taskId, project);
          await Promise.all([project === SHARED_SESSION ? refreshSharedTasks() : refreshTasks(), refreshBoard()]);
          return forked.taskId;
        } catch (e) {
          patch({ chat: { ...ref.current.chat, busy: false, error: e instanceof Error ? e.message : String(e) } });
          return null;
        }
      },
      /**
       * One of several models' answers chosen (decision 0040). Choosing another model's makes ITS copy the
       * conversation: the lists are read again before it is answered, so whoever shows the conversation
       * can open what it is now. A refusal is answered, as a rewind's is.
       */
      continueWith: async (taskId: string, answer: string, project?: string): Promise<{ taskId: string } | { failure: string }> => {
        try {
          const chosen = await invoke("chat:continueWith", { taskId, with: answer, ...(project !== undefined ? { project } : {}) });
          await Promise.all([project === SHARED_SESSION ? refreshSharedTasks() : refreshTasks(), refreshBoard()]);
          return chosen;
        } catch (e) {
          return { failure: e instanceof Error ? e.message : String(e) };
        }
      },
      /**
       * The Chat view's rewind: the conversation is cut before a message and stays the one being read.
       * A refusal is ANSWERED rather than kept on `chat.error`, which only the start page draws — the
       * thread says it under its own box. `stop` false is the rewind somebody waits for: `busy` while
       * anything still runs, and nothing cut.
       */
      rewindConversation: async (taskId: string, seq: number, project?: string, stop?: boolean): Promise<RewindOutcome> => {
        // What its composer was set to, read before a cut that may delete it — see `deleted` below.
        const settings = ref.current.detail?.taskId === taskId ? ref.current.detail.chatSettings : undefined;
        patch({ chat: { ...ref.current.chat, busy: true, error: null } });
        try {
          const answer = await invoke("task:rewind", { taskId, at: seq, ...(stop === false ? { stop } : {}), ...(project !== undefined ? { project } : {}) });
          patch({ chat: { ...ref.current.chat, busy: false } });
          if (answer.busy === true) return "busy";
          if (answer.deleted === true) {
            // Cut to before its opening message: it is gone, and the start page opens under what it ran
            // with, as a conversation taken back does (`takeBackQueued`). Its words are the caller's.
            const { settings: _had, ...chat } = ref.current.chat;
            patch({ chat: { ...chat, ...(settings !== undefined && Object.keys(settings).length > 0 ? { settings } : {}) } });
            forgetDeleted([taskId]);
            await Promise.all([project === SHARED_SESSION ? refreshSharedTasks() : refreshTasks(), refreshBoard()]);
            return "deleted";
          }
          await Promise.all([project === SHARED_SESSION ? refreshSharedTasks() : refreshTasks(), refreshBoard(), refreshDetail(taskId, project)]);
          return "done";
        } catch (e) {
          patch({ chat: { ...ref.current.chat, busy: false } });
          return { failure: e instanceof Error ? e.message : String(e) };
        }
      },
      /**
       * Delete tasks for good. The confirmation happened in the UI; by here the only job left is
       * to not keep showing what no longer exists — a deleted task that is also the selection would
       * otherwise leave the panel describing a record the next fetch cannot find.
       *
       * A LIST rather than one id, because the board's multi-select deletes a set in one gesture and
       * a refresh per member would redraw the board once per deletion. Sequential on purpose: each
       * delete may remove a git worktree, and racing several `git worktree remove` against one
       * repository is a lock contest git sometimes loses.
       */
      /**
       * Put finished tasks away, or bring archived ones back (the person, 2026-09-27). A task that
       * cannot be — not finished, or not archived — is skipped by the engine, not refused.
       */
      archiveTasks: async (taskIds: readonly string[], project: string | undefined, undo = false) => {
        try {
          waited(await invoke(undo ? "task:unarchive" : "task:archive", { taskIds: [...taskIds], ...(project !== undefined ? { project } : {}) }));
        } catch (e) {
          fail(e);
        }
      },
      deleteTasks: async (taskIds: readonly string[], project?: string) => {
        patch({ busy: true, error: null });
        try {
          for (const taskId of taskIds) {
            await invoke("task:delete", { taskId, ...(project !== undefined ? { project } : {}) });
          }
          forgetDeleted(taskIds);
          patch({ busy: false });
          await Promise.all([refreshTasks(), refreshBoard()]);
        } catch (e) {
          fail(e);
        }
      },
      /** The set-menu's Re-run: each member in turn, with one refresh at the end. */
      rerunTasks: async (taskIds: readonly string[], project?: string) => {
        patch({ busy: true, error: null, stream: [] });
        try {
          for (const taskId of taskIds) {
            await invoke("task:rerun", { taskId, ...(project !== undefined ? { project } : {}) });
          }
          patch({ busy: false });
          await Promise.all([refreshTasks(), refreshBoard()]);
        } catch (e) {
          fail(e);
        }
      },
      /** The set-menu's Cancel. Like the single cancel, the pushes carry the redraw. */
      cancelTasks: async (taskIds: readonly string[], project?: string) => {
        try {
          for (const taskId of taskIds) {
            await invoke("task:cancel", { taskId, ...(project !== undefined ? { project } : {}) });
          }
        } catch (e) {
          fail(e);
        }
      },
      // --- conversations ---------------------------------------------------------
      //
      // A conversation is a task whose workflow is one of the built-in chat states, so these three
      // verbs are the whole of what the Chat view needs the store for: which one is open, making a
      // new one, and naming it. Sending a message is not here — it is `chat:send`, addressed to an
      // instance the panel is already holding, and routing it through the store would put a channel
      // call between the composer and the thread it belongs to for no gain.

      /**
       * Open a conversation — the Chat view's selection.
       *
       * Selects the task as well, because everything the thread renders (the detail, the instance
       * tree, the transcript, the live tail) is fetched by the ordinary selection and re-fetched by
       * the ordinary invalidations. What this adds is a selection the Chat view REMEMBERS: the Tasks
       * view selects too, and coming back to a conversation you left should not find whichever card
       * was clicked in between.
       */
      /**
       * Open what awaits the person — the inbox strip's rows, a notice, a notification tapped — where it
       * belongs (`attentionRoomOf`): a conversation in the Chat room; a task selected in Tasks, its side
       * panel on the task's conversation (`conversationAsk`).
       */
      openAttention: (taskId: string, project?: string, atState?: string | null, atInstance?: string | null) => {
        const actions = actionsRef.current;
        if (attentionRoomOf(ref.current, taskId) === "chat") {
          actions.setView("chat");
          actions.openConversation(taskId, ref.current.allConversations.find((c) => c.taskId === taskId)?.project ?? project);
          return;
        }
        actions.setView("tasks");
        actions.select(taskId, project, atState ?? null, atInstance ?? null);
        patch({ conversationAsk: { taskId, at: Date.now() } });
      },
      /** The side panel has shown what `openAttention` asked for. */
      clearConversationAsk: () => patch({ conversationAsk: null }),

      openConversation: (taskId: string | null, project?: string) => {
        // Unnamed — a reload restoring it by id — its own project where a list knows it, so the
        // thread's header and composer say where it is rather than where the window stands.
        const at = project ?? (taskId === null ? undefined : projectOfTask(taskId));
        const { walkedInto: was, walkedChain: wasChain, unseenHold: hold, ...chat } = ref.current.chat;
        const same = taskId === chat.taskId;
        // The same one opened again (a pane the room follows) keeps its hold; picking it in the list is
        // a look, and lets it go first (`lookAt`).
        patch({ chat: { ...chat, taskId, project: at ?? null, opening: null, error: null, ...(was !== undefined && same ? { walkedInto: was } : {}), ...(wasChain !== undefined && same ? { walkedChain: wasChain } : {}), ...(hold !== undefined && same ? { unseenHold: hold } : {}) } });
        actionsRef.current.select(taskId, at);
      },

      /**
       * Start a conversation: create the task, and send the first message by running it.
       *
       * The first message is the RUN — the state's prompt is `{{.inputs.message}}` — which is what
       * makes a conversation an ordinary task with an ordinary journal rather than a special case
       * threaded through the engine. Every message after this one goes through `chat:send`.
       *
       * Where it runs is where the work is: the open checkout when there is one, so an agent
       * conversation reads and writes the project you are looking at. With nothing open it goes to
       * JaiRA's own root — the same routing every base-layer workflow uses (`runTargetOf`), and the
       * reason a conversation can be had on an empty window at all.
       */
      newConversation: async (message: string, overrides: ChatSettings = {}, workflow?: string): Promise<string | null> => {
        const text = message.trim();
        if (text === "") return null;
        // What it runs (decision 0021): the person's pick where the room asked, else what the settings
        // name — and the one text input of that workflow is what the message fills.
        const start = conversationStartOf(ref.current.config?.effective, ref.current.workflows);
        const runs = workflow ?? start.workflow;
        const input = workflow !== undefined ? start.choices.find((c) => c.stateId === workflow)?.input : start.input;
        if (input === undefined) {
          patch({ chat: { ...ref.current.chat, error: `'${runs}' cannot be a conversation: it does not take one text input` } });
          return null;
        }
        // Where it was sent, taken with the message: the next conversation follows the filter again.
        const { runOn: picked, settings: _carried, ...chat } = ref.current.chat;
        patch({ chat: { ...chat, busy: true, opening: text, error: null } });
        // NAMED, both when there is a checkout to name and when there is not. `undefined` meant "the
        // focused project", which main resolves only while exactly one user project is open — so
        // creating a conversation with a second checkout open failed with "several projects are
        // open, so this call must name one". The address is the answer, and at the root it is the
        // shared one (`runTargetOf`'s rule for base-layer workflows).
        const project = ref.current.at ?? SHARED_SESSION;
        // Where it may run: the person's pick, else the set the filter shows (decision 0013 §5, amended
        // 2026-11-27). Sent even when it narrows nothing, so the start does not narrow it again.
        const runOn = picked ?? filterTargetOf({ projects: ref.current.projects, at: ref.current.at, ui: ref.current.settings.ui }) ?? {};
        try {
          // Nothing is installed first (decision 0006): `session` ships in the built-in layer, the
          // last of every project's search path, so it resolves on an empty window, under a
          // repointed shared root and under a read-only one alike. A copy of it in `~/.jaira` or in
          // the project still wins, which is what an override is.
          const summary = await invoke("task:create", {
            title: titleOf(text),
            workflow: runs,
            inputs: { [input]: text },
            project,
            // A conversation because the Chat view started it, whatever it runs (decision 0021).
            conversation: true,
          });
          // Selected BEFORE it starts, so the thread is pointed at the run when its first delta
          // arrives — selecting afterwards means watching the opening in the past tense.
          patch({ chat: { ...ref.current.chat, taskId: summary.taskId, project, busy: false } });
          actionsRef.current.select(summary.taskId, project);
          await Promise.all([project === SHARED_SESSION ? refreshSharedTasks() : refreshTasks(), refreshBoard()]);
          // The composer's picks ride the START, because for a conversation the first message IS the
          // run — see `StartTaskRequest.overrides`. Every later message carries them on `chat:send`
          // instead, which is the same settings reaching the same call by the route that call takes.
          // Said in the thread itself — where it is being placed, that it waits, where it went — so
          // the notice every other start posts is left out.
          const started = await actionsRef.current.startTaskAsking(
            {
              taskId: summary.taskId,
              ...(Object.keys(overrides).length > 0 ? { overrides } : {}),
              runOn,
              project,
            },
            false,
          );
          // A conversation is a task, and is placed like one (decision 0013 §5, ruling 16): where it went
          // to another workspace, the thread follows it there.
          if (started?.project !== undefined && started.project !== project) {
            patch({ chat: { ...ref.current.chat, taskId: started.taskId, project: started.project } });
            actionsRef.current.select(started.taskId, started.project);
            return started.taskId;
          }
          return summary.taskId;
        } catch (e) {
          patch({ chat: { ...ref.current.chat, busy: false, error: (e as Error).message } });
          return null;
        }
      },

      /** Walk into a run the open conversation started, or (null) back out to the conversation. */
      walkIntoChildRun: (instanceId: string | null) => {
        const { walkedInto: _was, walkedChain: _chain, ...chat } = ref.current.chat;
        patch({ chat: { ...chat, ...(instanceId !== null ? { walkedInto: instanceId } : {}) } });
      },

      /** Walk into a subagent of the open conversation — the chain of them down to it — or (null) back out. */
      walkIntoSubagent: (chain: ReadonlyArray<{ call: string; name: string; host?: string }> | null) => {
        const { walkedInto: _was, walkedChain: _chain, ...chat } = ref.current.chat;
        patch({ chat: { ...chat, ...(chain !== null && chain.length > 0 ? { walkedChain: chain } : {}) } });
      },

      /**
       * Choose where the next conversation runs: a machine, one workspace, `{}` for anywhere, or — with
       * nothing — what the filter in the project's title shows.
       */
      setRunOn: (target: RunTarget | undefined) => {
        const { runOn: _was, ...chat } = ref.current.chat;
        patch({ chat: { ...chat, ...(target !== undefined ? { runOn: narrows(target) ? target : {} } : {}) } });
      },

      /**
       * Take a WAITING conversation back to be said again: it has not started, so it is deleted, and the
       * start page opens with where it was sent and what it was to run under. (Its words are the
       * caller's to keep — the composer's draft.)
       */
      takeBackQueued: async (taskId: string, project?: string) => {
        const item = cur().queue.find((q) => q.taskId === taskId);
        const { runOn: _was, settings: _had, ...chat } = ref.current.chat;
        patch({ chat: { ...chat, ...(item?.target !== undefined ? { runOn: item.target } : {}), ...(item?.settings !== undefined ? { settings: item.settings } : {}) } });
        await actionsRef.current.deleteTasks([taskId], project);
      },

      /**
       * Change what a WAITING conversation waits for (`placement:change`): where it may run, or what its
       * first message runs under. Nothing has started, so nothing is undone; it is asked for again at once.
       */
      changeQueued: async (taskId: string, project: string, change: { runOn?: RunTarget | null; overrides?: ChatSettings }) => {
        try {
          await invoke("placement:change", { taskId, project, ...change });
          await store.refresh("placement:queue", undefined);
        } catch (e) {
          patch({ chat: { ...ref.current.chat, error: (e as Error).message } });
        }
      },

      /**
       * Move a STARTED conversation to another workspace of its project, here or on another machine
       * (`task:relocate`, decision 0013 ruling 7). The window follows it there on the `placement:changed`
       * the engine sends; a refusal (it is answering now) is said where the composer says errors.
       */
      relocateConversation: async (taskId: string, project: string, target: RunTarget) => {
        try {
          const moved = await invoke("task:relocate", { taskId, project, target });
          if (ref.current.chat.taskId === taskId) patch({ chat: { ...ref.current.chat, project: moved.project, error: null } });
          await store.refresh("placement:queue", undefined);
        } catch (e) {
          patch({ chat: { ...ref.current.chat, error: (e as Error).message } });
        }
      },

      /** Name a conversation — or any task. The title is metadata; nothing about the run depends on it. */
      renameTask: async (taskId: string, title: string, project?: string) => {
        try {
          await invoke("task:rename", { taskId, title, ...(project !== undefined ? { project } : {}) });
          await Promise.all([
            project === SHARED_SESSION ? refreshSharedTasks() : refreshTasks(),
            refreshBoard(),
            refreshDetail(taskId, project),
          ]);
        } catch (e) {
          fail(e);
        }
      },

      /**
       * Review a task's worktree edits (CHANGESETS.md). The call returns as soon as the review run
       * starts; the reviewer itself arrives as a pending interaction and pops through the ordinary
       * gate flow — nothing here waits on a human.
       */
      reviewChanges: async (taskId: string, project?: string) => {
        try {
          await invoke("changeset:review", { taskId, ...(project !== undefined ? { project } : {}) });
        } catch (e) {
          fail(e);
        }
      },
      /** The sync's proposals through the same gate — see `SyncSurface.reviewChangeset`. */
      reviewSyncChangeset: async (layer: WorkflowLayer, path: string, changeset: Changeset, parentTaskId?: string) => {
        try {
          await invoke("changeset:reviewSync", {
            layer,
            path,
            changeset,
            ...(parentTaskId !== undefined ? { parentTaskId } : {}),
          });
        } catch (e) {
          fail(e);
        }
      },
      /**
       * The gesture happened — a card was dropped on a column a waiting transition was offering it
       * (`on_user_event`, WORKFLOWS.md §7.4).
       *
       * No optimistic move of the card. What a drop does is answer a rule, and where the run goes
       * next is the workflow's decision, not the board's — so the card moves when the run says it
       * moved, which arrives on the ordinary board refresh.
       */
      deliverUserEvent: async (requestId: string) => {
        try {
          await invoke("userEvent:deliver", { requestId });
        } catch (e) {
          fail(e);
        }
      },
      /**
       * `task_move`, published (decision 0005): this card was dropped on that column. What the
       * board's drop sends — main answers the transition waiting on exactly this move when one is,
       * and otherwise moves the task itself. No optimistic move, for the reason above: where the
       * task stands is the run's to say, and a refusal arrives as one.
       */
      moveTask: async (project: string | undefined, taskId: string, toState: string) => {
        try {
          await invoke("task:move", { taskId, toState, ...(project !== undefined ? { project } : {}) });
        } catch (e) {
          fail(e);
        }
      },
      /**
       * What a drop of this card on that column WOULD do (decision 0005 §1) — `task:connect`'s dry
       * run. Changes nothing, and touches no state here: the board keeps the answer for the length of
       * one drag, asks once per column, and draws it as the column's light and its preview — the move
       * table's answer included: an illegal column says why, an ASK column says what the drop will ask,
       * and a target lacking inputs says they will be asked in the task's conversation.
       */
      connectPreview: (project: string | undefined, taskId: string, target: string): Promise<TaskConnectResult> =>
        invoke("task:connect", { taskId, target, dryRun: true, ...(project !== undefined ? { project } : {}) }),
      /**
       * THE MOVE (decision 0005): a drop on a column no rule had offered, or a next-transition chip
       * (`path` — the exact mount). The drop is the commit, except where the move table ASKS first,
       * and then only once the board's confirmation said yes (`confirmed`). What it did arrives on the
       * ordinary refresh, and the token that takes it back is kept for the card.
       *
       * `start: false`: a task the move MAKES is left standing where it was put, for the person to
       * start — a move an engine has to take starts one regardless.
       *
       * A move whose target lacks inputs is not refused and does not open another conversation: the
       * host parks a question in the task's OWN conversation, and the task is selected so the person
       * is looking at it. Answering it takes the move.
       */
      connectTask: async (project: string | undefined, taskId: string, target: string, extra: { path?: string[]; confirmed?: boolean; conversation?: string } = {}) => {
        try {
          const result = await invoke("task:connect", {
            taskId,
            target,
            start: false,
            ...(extra.path !== undefined ? { path: extra.path } : {}),
            ...(extra.confirmed === true ? { confirmed: true } : {}),
            ...(extra.conversation !== undefined ? { conversation: extra.conversation } : {}),
            ...(project !== undefined ? { project } : {}),
          });
          // The token that takes it back is kept on the card's task in main; the board's refresh says
          // whether the card carries Undo, for as long as the drop is still the last thing it did.
          if (!result.ok) patch({ error: result.refusal.message });
          else if (result.asked !== undefined) actionsRef.current.select(result.asked.taskId, project);
        } catch (e) {
          fail(e);
        }
      },
      /**
       * **Undo** on the card a drop made or moved: un-adopt, or rewind to before the move. Main uses the
       * token the card's task keeps, and refuses it — saying why — once the task has moved on.
       */
      undoConnect: async (taskId: string, project?: string) => {
        try {
          await invoke("task:connectUndo", { taskId, ...(project !== undefined ? { project } : {}) });
        } catch (e) {
          fail(e);
        }
      },
      /**
       * Answer a per-command approval. `scope` is why a user is not asked the same
       * question on every tool call (DESIGN §10.2).
       */
      decideApproval: async (
        requestId: string,
        decision: "allow" | "deny" | "continue",
        scope: ApprovalScope = "once",
        /** Each asking row's own answer (decision 0023 ruling 7). */
        extras: { answers?: PartAnswer[] } = {},
      ) => {
        // Gone with the press; back if the answer could not be sent.
        patch({ answeredApprovals: withAnswered(ref.current.answeredApprovals, requestId, true) });
        try {
          waited(
            await invoke("approval:submit", {
              requestId,
              decision,
              scope,
              ...(extras.answers !== undefined ? { answers: extras.answers } : {}),
            }),
          );
        } catch (e) {
          patch({ answeredApprovals: withAnswered(ref.current.answeredApprovals, requestId, false) });
          fail(e);
        }
      },
      /**
       * Answer a running agent's question — or dismiss it (`answers` absent), which tells the agent
       * to use its own judgment and continue.
       */
      answerQuestion: async (requestId: string, answers?: Record<string, string | string[]>) => {
        try {
          waited(await invoke("question:submit", { requestId, ...(answers !== undefined ? { answers } : {}) }));
        } catch (e) {
          fail(e);
        }
      },
      answer: async (requestId: string, value: unknown) => {
        try {
          waited(await invoke("interaction:submit", { requestId, value: value as never }));
        } catch (e) {
          fail(e);
        }
      },
      /**
       * Preview a prune (SPEC §13). Always a dry run: the panel shows what would
       * go before the user confirms, because deleted history does not come back.
       */
      planPrune: async (olderThanDays: number) => {
        try {
          patch({ prune: await invoke("history:prune", { olderThanDays }) });
        } catch (e) {
          fail(e);
        }
      },
      applyPrune: async (olderThanDays: number) => {
        patch({ busy: true, error: null });
        try {
          const result = await invoke("history:prune", { olderThanDays, apply: true });
          patch({ prune: result, busy: false });
        } catch (e) {
          fail(e);
        }
      },
      dismissPrune: () => patch({ prune: null }),
      openProject: async (dir: string) => {
        patch({ busy: true, error: null });
        try {
          // A folder is a project by being opened (the person, 2026-12-29: "if the project/workspace is
          // defined but no jaira folder exists, jaira should create it when it needs to do a write"), so
          // nothing is asked first. An already-open project is opened again anyway: main answers with the
          // session it has.
          await invoke("project:open", { dir });
          patch({ busy: false, selected: null });
          await refreshAll();
        } catch (e) {
          fail(e);
        }
      },
      /**
       * Pick a directory, then open or set up whatever was picked.
       *
       * "New project…" (`init`) writes a whole layout there; "Open" opens the folder as it is.
       */
      chooseProject: async (mode: "open" | "init") => {
        patch({ busy: true, error: null });
        try {
          const picked = await invoke("project:choose", { mode });
          if (picked === null) {
            patch({ busy: false });
            return;
          }
          await invoke(mode === "init" ? "project:init" : "project:open", { dir: picked.dir });
          patch({ busy: false, selected: null });
          await refreshAll();
        } catch (e) {
          fail(e);
        }
      },

      // --- appearance -------------------------------------------------------

      /**
       * Write paths of the `appearance` block into ONE layer — the one every look setter below goes
       * through (`appearanceLayer.ts`).
       *
       * The effective look moves FIRST and the layer is written after: a switch that waited for the
       * round trip would read as a switch that had not registered. `layer` absent is a change made
       * outside Settings (the sidebar's theme switch, an editor's wrap toggle), which lands where the
       * window will show it — see `targetLayerOf`.
       *
       * Every path it states is taken out of the stronger layers — even one the layer already said the
       * same about, which a comparison of the layer's document before and after cannot see (`written`
       * in `clearedAbove`). `written` narrows that to what was picked, for a block written whole.
       */
      writeLook: async (writes: readonly PathWrite[], layer?: ConfigLayer, written: readonly ConfigPath[] = writes.map(([path]) => path)) => {
        // A layer named is a Settings page's, at Settings' path; none is a change made outside Settings,
        // in what the window reads.
        const where = layer === undefined ? "window" : "settings";
        const current = where === "settings" ? ref.current.settingsConfig : ref.current.config;
        if (current === null || writes.length === 0) return;
        const into = layer ?? targetLayerOf(current, writes[0]![0]);
        const doc = withPaths(current[into], writes);
        // Worked out BEFORE the window moves: the stronger layers are read from what they said.
        const above = clearedAbove(current, into, doc, written);
        const effective = { ...(current.effective as Record<string, unknown>), appearance: lookWith(lookOf(current), writes) } as unknown as JsonValue;
        const moved = Object.fromEntries(above.map((write) => [write.layer, write.doc as JsonValue]));
        const next = { ...current, ...moved, [into]: doc as JsonValue, effective };
        // The window moves only when the view written is the one it paints with.
        const same = ref.current.settingsConfig === ref.current.config;
        patch(same ? { config: next, settingsConfig: next } : where === "settings" ? { settingsConfig: next } : { config: next });
        await actions.saveConfigFile(into, doc, above, where);
      },

      /** Switch the mode — light, dark or the system's. See {@link writeLook} for where it lands. */
      setTheme: async (theme: ThemeMode, layer?: ConfigLayer) => {
        await actions.writeLook([["appearance.mode", theme]], layer);
      },

      // --- the remembered layout (see `uiState.ts`) ---------------------------

      /**
       * Resize a pane.
       *
       * Every splitter in the app calls this instead of a `useState` setter, which is the whole
       * change: a width used to be undone by closing the window, and two of them by switching views.
       * The write to disk is deferred — see {@link setUi} — so a drag stays a drag.
       */
      setPane: (id: string, size: number) => setUi(withPane(ref.current.settings.ui, id, size)),

      /** Draw a conversation larger or smaller (`chatZoom.ts`), wherever it stands. */
      setChatZoom: (taskId: string, zoom: number) => {
        const ui = withChatZoom(ref.current.settings.ui, taskId, zoom);
        if (ui !== ref.current.settings.ui) setUi(ui);
      },

      /** Open or close a disclosure — the Files editor half, the field reference, "Show effective". */
      // A column opened is one the person wants: kept open in a narrow window (`shellFit.ts`).
      setFold: (id: string, open: boolean) => {
        noteFold(id, open);
        setUi(withOpen(ref.current.settings.ui, id, open));
      },

      /** Put a control with more than two positions into one of them — see `uiState`'s `modes`. */
      setMode: (id: string, mode: string) => setUi(withMode(ref.current.settings.ui, id, mode)),

      /**
       * Fold one branch of a collapsible tree, or unfold it.
       *
       * The row key is the tree's own — `layer:path` for the Files tree — and it is stored rather
       * than interpreted here, because which rows exist is the tree's business and a folded key that
       * no longer matches anything is harmless.
       */
      toggleShut: (id: string, key: string) => setUi(toggleShut(ref.current.settings.ui, id, key)),
      /** The same for a tree that defaults SHUT — see `unfolded` in the settings. */
      toggleUnfolded: (id: string, key: string) => setUi(toggleUnfolded(ref.current.settings.ui, id, key)),
      /** Open several at once — and see `withUnfolded` for why a loop over the one above loses. */
      unfold: (id: string, keys: readonly string[]) => setUi(withUnfolded(ref.current.settings.ui, id, keys, true)),
      /** Several at once — see `withShut` for why this is not a loop over the one above. */
      setShut: (id: string, keys: readonly string[], shut: boolean) =>
        setUi(withShut(ref.current.settings.ui, id, keys, shut)),

      /**
       * Remember that a conversation has been read as far as a given moment.
       *
       * Called from a render effect while a conversation is open, so it is called OFTEN — several
       * times a second while an answer is streaming. The guard is what makes that fine: `withSeen`
       * is monotonic and returns the state it was given when the mark would not move, so the common
       * call does nothing at all rather than patching an identical object and re-rendering the
       * window that asked.
       */
      markSeen: (taskId: string, at: number) => {
        const next = withSeen(ref.current.settings.ui, taskId, at);
        if (next !== ref.current.settings.ui) setUi(next);
      },

      /**
       * The person looked at a conversation: pressed or typed in its thread, or picked it in the list.
       * One opened by arriving at its project (`ChatState.unseenHold`) is let go and marked read as far
       * as it has gone; any other is already marked by opening it, and this does nothing.
       */
      lookAt: (taskId: string) => {
        if (ref.current.chat.unseenHold !== taskId) return;
        const { unseenHold: _hold, ...chat } = ref.current.chat;
        patch({ chat });
        const clock = taskClock(taskId);
        if (clock !== null) {
          const next = withSeen(ref.current.settings.ui, taskId, clock);
          if (next !== ref.current.settings.ui) setUi(next);
        }
      },

      /**
       * Mark a whole project's stopped tasks read — what clicking its pills does (SHELL.md §4.3).
       *
       * The status pills clear and the active ones stay, because they are not about having looked:
       * a run still working is still working. Marks move to each task's OWN clock rather than to
       * `Date.now()`, so a turn that lands in the same millisecond as the click is not swallowed.
       */
      markProjectSeen: (project: string) => {
        const summary = cur().projects.find((p) => p.project === project);
        if (summary === undefined) return;
        const next = withSeenAll(ref.current.settings.ui, unseenTasks(summary, ref.current.settings.ui.seen));
        if (next !== ref.current.settings.ui) setUi(next);
      },

      /**
       * Mark a NAMED set of rows read — what a view row's pills clear.
       *
       * `markProjectSeen` clears a whole project because that is what a project row counts. A view
       * row counts one of the two things inside it (SHELL.md §4.3), so it has to name its own share
       * rather than take the project's: clearing Chat's `✓2` must not also clear the three finished
       * runs on Tasks, or the pills would be answering a question nobody asked.
       */
      markSeenAll: (marks: readonly { taskId: string; at: number }[]) => {
        const next = withSeenAll(ref.current.settings.ui, marks);
        if (next !== ref.current.settings.ui) setUi(next);
      },

      /**
       * Mark rows unread again — a chat row's menu. Forgetting how far a row was read is what makes it
       * unread (`isUnread`: nothing read is older than its last word); the next time it is opened and
       * read, `markSeen` records it again.
       */
      markUnread: (taskIds: readonly string[]) => {
        const next = forgetSeen(ref.current.settings.ui, taskIds);
        if (next !== ref.current.settings.ui) setUi(next);
      },

      /**
       * An event notice read — dismissed with ×, or opened. Per viewer, in the ui state, so a reload
       * or another window does not bring it back; `backlog` is what main still holds, which bounds
       * the marks kept (`withNoticeRead`).
       */
      readNotice: (notice: Pick<EventsNotice, "id" | "at">, backlog: readonly Pick<EventsNotice, "id">[]) => {
        const next = withNoticeRead(ref.current.settings.ui, notice, backlog);
        if (next !== ref.current.settings.ui) setUi(next);
      },
      /** A folder chosen in the Open dialog or the folder chooser: a `recent` place under its machine. */
      rememberFolder: (machine: string, dir: string) => {
        const ui = ref.current.settings.ui;
        if (ui.recentFolders?.[machine]?.[0] === dir) return;
        setUi({ ...ui, recentFolders: withRecentFolder(ui.recentFolders, machine, dir) });
      },
      /**
       * A folder with no git remote taken into a project (`project:join`), then opened where it is.
       * `git` gives it the project's remote; `plain` keeps it as the project's without git.
       */
      joinAndOpen: async (machine: string, dir: string, identity: string, how: "git" | "plain") => {
        patch({ busy: true, error: null });
        try {
          await invoke("project:join", { dir, identity, how, machine });
        } catch (e) {
          fail(e);
          return;
        }
        await actionsRef.current.openOnMachine(machine, dir, "open");
      },

      // --- the shell --------------------------------------------------------

      /**
       * Switch view, refetching what that view reads.
       *
       * The Files tree is fetched whether or not a project is open — the shared root is
       * machine-global, so there is always something to show. Both refreshers swallow their own
       * failures, which is what stopped switching views from raising "no project is open" as a
       * toast; guarding the call instead would have hidden the shared root as well.
       */
      setView: (view: View) => {
        patch({ view, error: null });
        if (view === "settings") void refreshConfig();
        if (view === "files") void refreshTree();
        // The per-project boards are held while this view is on screen; one a change touched while it was
        // not is marked stale by the cache and read as it is held again (`SyncCache.apply`).
        // Backfilled once on open; everything after arrives on the push.
        // Same for arriving at Chat by any other door: the list it draws is fetched by nothing else.
        if (view === "chat") void refreshAllConversations();
        if (view === "logs") void refreshLogs();
        // What the pane leads with is which copy of each self-test state loads, so it has to be true
        // when the pane appears rather than after the first click.
        if (view === "debug") void refreshDebugFiles();
      },
      setSection: (section: SettingsSection) => {
        patch({ section });
        // Read what main already knows. It does NOT trigger a check: the checks ran at startup and
        // after the last write, so opening this section shows an answer immediately rather than a row
        // of "not checked" that fills in a second later — which is what the old on-open probe did.
        if (section === "connections" || section === "models") void refreshAvailability();
      },
      /**
       * Settings' path (`settingsScope.ts`): whose settings the pages edit. The layer it makes goes with
       * it, and the path's own configuration is read — another project's, or another machine's, there.
       */
      setSettingsPath: (path: SettingsPath) => {
        const before = settingsTarget();
        patch({ settingsPath: path, configLayer: layerOfPath(path), settingsProblem: null });
        // A path read somewhere else drops the view it was reading at once: a page must not write the
        // new layer from the old place's documents while the new one is on its way.
        const after = settingsTarget();
        if (!sameTarget(before, after)) patch({ settingsConfig: sameTarget(after, inLayer("project")) ? ref.current.config : null });
        void refreshConfig();
      },
      /**
       * A door that names a layer rather than a path — a project's ⚙ opens "This project": the path
       * that layer makes, with the project the shell stands on. Refused when there is nothing to write:
       * a project layer with no project to name.
       */
      setConfigLayer: (configLayer: ConfigLayer) => {
        const path = pathOfLayer(configLayer, ref.current.settingsPath, ref.current.at);
        if (layerOfPath(path) !== configLayer) return;
        actionsRef.current.setSettingsPath(path);
      },

      /**
       * Open a file in the Files tree.
       *
       * The node carries everything the panel needs to decide what to render — its layer, its path,
       * its MIME type, and its state id when it has one — so selection is one call whatever was
       * clicked. Opening a different file drops whatever task the inspector was describing, because
       * that task has nothing to do with the new file.
       */
      selectFile: (node: FileNode) => {
        patch({ stateId: node.stateId ?? null, inspect: "path", doc: null, dir: null, sync: clearedSync(ref.current.sync) });
        // A workflow SCRIPT opens as its code, and no run of it: the Files view shows the code, not a
        // board, so a run opened on the path would only put that run's panel beside it — a chat's
        // conversation and steps, for `session.ts` (the person, 2026-11-24). The side panel shows the
        // state itself instead (`panelEntryOf`).
        const script = node.stateId !== undefined && isWorkflowScriptPath(node.path);
        void refreshState(node.stateId ?? null).then((view) => focusStateRun(script ? null : view));
        if (isTextMime(node.mime)) return void refreshDoc(node.layer, node.path, node.project);
        // A PNG or the database: `file:read` would refuse it, and a refusal here would leave the
        // panel empty with nothing to explain it. Open it as a document with no contents instead —
        // the panel then says which type it cannot edit, which is the answer to why it is blank.
        patch({
          doc: { layer: node.layer, path: node.path, file: node.path, mime: node.mime, text: "", exists: true },
        });
      },

      /**
       * Select a state by id — what walking into a board column does.
       *
       * A column knows a child's id but not which file supplied it, so the pair has to be looked up
       * before the document can be read. Drilling and selecting stay one action: the tree highlights
       * the file this resolves to, so it always says where you are.
       *
       * `run: false` opens the FILE and no run of it — what ⇤ from the side panel asks for (the panel
       * rulings, 2026-09-24): the configuration was the point, and a run opened on the path would put
       * its conversation in the main view instead.
       */
      selectState: (stateId: string | null, options?: { run?: boolean }) => {
        patch({ stateId, inspect: "path", doc: null, dir: null, sync: clearedSync(ref.current.sync) });
        void refreshState(stateId).then((view) => focusStateRun(options?.run === false ? null : view));
        if (stateId === null) return void refreshDoc(null, null);
        void locateState(stateId).then((at) => refreshDoc(at?.layer ?? null, at?.path ?? null));
      },

      /**
       * Open one state a task ran, showing THAT run's conversation in it.
       *
       * The move the task panel's list of states is for: "this is the state that failed" and "take me
       * to it" are one thought, and they were two clicks in different places — the row read the
       * transcript, a separate arrow opened the file, and neither did the other.
       *
       * Deliberately NOT {@link selectState}, which would pick the state's newest run and could
       * therefore land you in a different task's conversation than the one you were reading. The
       * instance is passed through, so the transcript that opens is this task's pass through this
       * state — the exact record the row named.
       *
       * `inspect` stays on the task. You are walking a run's states; taking the column away from the
       * list you are walking would end the walk after one step. The Back arrow still goes where the
       * context came from.
       */
      openStateAt: (stateId: string, instanceId: string) => {
        // `inspect` goes back to the path like every other move that changes the bar. This one used
        // to hold the column on the task so its list of states could be walked; it cannot any more,
        // because the rule is that the panel describes where the address ends. The list is one click
        // away on the run's own panel.
        patch({ stateId, doc: null, dir: null, inspect: "path", sync: clearedSync(ref.current.sync) });
        void refreshState(stateId);
        void locateState(stateId).then((at) => refreshDoc(at?.layer ?? null, at?.path ?? null));
        void refreshSession(ref.current.selected, instanceId, ref.current.selectedProject ?? owningProject());
        // The path lands on the run that was clicked, not on the state's newest — the row named one
        // pass through it, and that is the one about to be on screen.
        const node = nodeAt(cur().detail?.instances ?? [], instanceId);
        patch(node === undefined ? { trail: [], trailState: null } : { trail: [stepOf(node)], trailState: null });
      },

      /**
       * Open a DIRECTORY: show what is in it, as a file explorer does.
       *
       * The other half of an address bar. A path whose segments you can click is only navigable if
       * the segments themselves are places — and every segment but the last one is a folder, so
       * without this the bar could only ever go to the file it already had open.
       *
       * `""` is the layer root. Everything a file open would set is cleared, because a folder is not
       * a state and not a document: leaving `stateId` behind would leave the inspector describing a
       * state you have navigated away from, and the trail with it.
       */
      openDir: (layer: WorkflowLayer, path: string) => {
        patch({
          dir: { layer, path },
          doc: null,
          stateId: null,
          state: null,
          inspect: "path",
          trail: [],
          trailState: null,
          sync: clearedSync(ref.current.sync),
        });
      },

      /**
       * Open a file by its path, for callers that have one and no tree node.
       *
       * `selectState` cannot serve this: it resolves an id through `state:view`, which fails for a
       * state that does not exist yet — and a state file a sync has just PROPOSED is exactly that.
       * Opening by path shows the file as "not created yet" with the proposal in its editor, which
       * is the correct picture of what saving would do.
       */
      openPath: (layer: WorkflowLayer, path: string) => {
        patch({ inspect: "path", doc: null, dir: null, sync: clearedSync(ref.current.sync) });
        // One read, not two: the document that arrives is what says whether this path defines a
        // state, and asking twice is how the panel and the inspector end up a revision apart.
        void refreshDoc(layer, path).then(() => {
          const stateId = ref.current.doc?.stateId ?? null;
          patch({ stateId });
          return refreshState(stateId).then((view) => focusStateRun(view));
        });
      },

      // --- the description and the workflows --------------------------------

      /**
       * Which of the description and the state files has moved since they were last in step.
       *
       * Quiet on failure like the other panel-side reads: this fires when a file is opened, and a
       * project that is not open yet is not something to raise a toast about. A null status is a
       * "checking…" line rather than an error.
       */
      syncStatus: async (layer: WorkflowLayer, path: string) => {
        try {
          patch({ sync: { ...ref.current.sync, status: await invoke("workflow:syncStatus", { layer, path, ...inLayer(layer) }) } });
        } catch {
          patch({ sync: { ...ref.current.sync, status: null } });
        }
      },

      /**
       * Run a sync, and turn what it proposes into unsaved drafts.
       *
       * The two halves of the promise this feature makes are both here. The document sent is the
       * DRAFT — what the editor is showing, not what the file says — so a sync answers about the
       * description in front of you. And what comes back is written to `drafts`, never to disk: the
       * rewritten description lands in the editor below the panel, proposed state files land against
       * their own rows in the tree, and every one of them is saved, or not, by the person reading it.
       *
       * A proposal identical to the file on disk is recorded as no draft at all — `drafts` holds
       * differences (see `drafts.ts`), and an entry equal to the file would mark a row as edited
       * when nothing about it would change.
       */
      runSync: async (direction: SyncDirection) => {
        const doc = ref.current.doc;
        if (doc === null) return;
        const key = docKey(doc.layer, doc.path);
        const text = ref.current.drafts[key] ?? doc.text;
        patch({ sync: { ...ref.current.sync, running: true, error: null, progress: [] } });
        try {
          const result = await invoke("workflow:sync", {
            layer: doc.layer,
            path: doc.path,
            direction,
            text,
            // A states sync opens its review itself: the diff UI arrives as a pending interaction
            // from main, so it reaches the user even if this await never resolves for them — a
            // reloaded window, an hour-long run, a different view on screen.
            ...(direction === "states" ? { review: true } : {}),
          });
          let drafts = ref.current.drafts;
          if (result.document !== undefined) {
            drafts = withDraft(drafts, key, result.document.text === doc.text ? null : result.document.text);
          }
          for (const edit of result.edits ?? []) {
            if (edit.applicable) drafts = withDraft(drafts, docKey(edit.layer, edit.path), edit.text);
          }
          // The narration goes with the run it narrated: the result is here now, and a finished run's
          // step-by-step is noise beside it.
          patch({ drafts, sync: { status: ref.current.sync.status, result, running: false, error: null, progress: [] } });
          // The status moves with the proposal: a sync that found nothing to do has just recorded
          // that the two agree, and the panel should say so without being reopened.
          await actionsRef.current.syncStatus(doc.layer, doc.path);
        } catch (e) {
          patch({ sync: { ...ref.current.sync, running: false, error: (e as Error).message } });
        }
      },

      /** Abort a sync in flight. The proposal it would have produced is simply never delivered. */
      cancelSync: async () => {
        try {
          await invoke("workflow:syncCancel", undefined);
        } catch (e) {
          fail(e);
        }
      },

      /** Open the file one proposed edit would change, so a listed edit is one click from readable. */
      openSyncEdit: (edit: WorkflowSyncEdit) => actionsRef.current.openPath(edit.layer, edit.path),

      // --- configuration ----------------------------------------------------

      /**
       * A settings page's change to one layer — the person's rule (2026-09-25): written to the layer
       * the page is editing, and taken out of every STRONGER layer that states the same setting, so
       * what was picked is what shows (`clearedAbove`). Main validates each write before it lands,
       * so a rejected save leaves the file untouched and the message names the offending field.
       *
       * Read from and written to where Settings' path says (`settingsTarget`): another project's
       * layers, another machine's — forwarded there by the engine.
       */
      saveConfig: async (layer: ConfigLayer, config: unknown, written?: readonly ConfigPath[]) => {
        const view = ref.current.settingsConfig;
        await actionsRef.current.saveConfigFile(layer, config, view === null ? [] : clearedAbove(view, layer, config, written), "settings");
      },

      /**
       * Replace one configuration layer's document as it is — the Files view's `settings.json` editor,
       * where a person writes one file and nothing else should move — then any `also` writes.
       *
       * `where` says whose: the window's (the project the shell stands on, as the Files view edits it),
       * or Settings' path's.
       */
      saveConfigFile: async (
        layer: ConfigLayer,
        config: unknown,
        also: ReadonlyArray<{ layer: ConfigLayer; doc: unknown }> = [],
        where: "window" | "settings" = "window",
      ) => {
        patch({ busy: true, error: null });
        try {
          // The project named whatever the layer: it is where a project write lands, and for the
          // others it is which project's view the answer is read back for.
          const target: ConfigTarget | undefined = where === "settings" ? settingsTarget() : inLayer("project");
          if (target === undefined) throw new Error("Settings' path names a project that has no workspace on that machine, so there is nothing to write");
          // An engine that predates a machine's own layers would write them into Just you's file.
          const view = where === "settings" ? ref.current.settingsConfig : ref.current.config;
          const refused = [layer, ...also.map((write) => write.layer)].find((l) => !viewKnowsLayer(view, l));
          if (refused !== undefined && view !== null) throw new Error("That machine runs an older JaiRA, which keeps no settings for one machine or one project there: update it to change them from here");
          let next = await invoke("config:write", { layer, config: config as never, ...target });
          for (const write of also) next = await invoke("config:write", { layer: write.layer, config: write.doc as never, ...target });
          patch({ ...(where === "settings" ? { settingsConfig: next } : { config: next }), busy: false });
          await refreshConfig();
          // `settings.json` is the one editor that does not save through `saveDoc` — it writes a
          // parsed document so main can validate it — so its draft has to be released here. Only
          // when the open file IS that layer's config: the Settings pane calls this too, and it has
          // no business clearing an edit to whatever the Files view happens to have open.
          const open = ref.current.doc;
          if (open !== null && open.mime === CONFIG_JSON && open.layer === layer) {
            patch({ drafts: withDraft(ref.current.drafts, docKey(open.layer, open.path), null) });
          }
        } catch (e) {
          fail(e);
        }
      },

      /**
       * Write a machine's own settings — About's update track and how the engine is hosted, which are
       * the machine's whatever else Settings' path names: into that machine's layer (Just you on an
       * engine that predates it), taken out of every stronger layer, and out of Just you, where they
       * were kept before the machine had a layer of its own (decision 0026). `machine` names a paired
       * machine (the path's), whose own are written there — the engine forwards the request; absent,
       * this one's.
       */
      saveMachineConfig: async (writes: readonly PathWrite[], machine?: string) => {
        patch({ busy: true, error: null });
        try {
          const target = { project: SHARED_SESSION, ...(machine !== undefined ? { machine } : {}) };
          const view = await invoke("config:read", target);
          const layer: ConfigLayer = viewKnowsLayer(view, "machine") ? "machine" : "you";
          const doc = withPaths(view[layer], writes);
          const stated = writes.filter(([, value]) => value !== undefined).map(([path]) => path);
          const also = clearedAbove(view, layer, doc, stated);
          if (layer === "machine") {
            const gone = writes.filter(([path]) => statesPath(view.you, path)).map(([path]) => [path, undefined] as const);
            if (gone.length > 0) {
              const you = also.find((write) => write.layer === "you");
              const from = you?.doc ?? view.you;
              const cleaned = withPaths(from, gone);
              if (you !== undefined) you.doc = cleaned;
              else also.push({ layer: "you", doc: cleaned });
            }
          }
          await invoke("config:write", { layer, config: doc as never, ...target });
          for (const write of also) await invoke("config:write", { layer: write.layer, config: write.doc as never, ...target });
          patch({ busy: false });
          await refreshConfig();
        } catch (e) {
          fail(e);
        }
      },

      /** What a message would come to where Settings' path says, with nothing sent (decision 0041). */
      tryNames: (message: string) => invoke("names:resolve", { message, ...settingsTarget() }),
      /** The names there, for a page that sets them: with what each workflow takes and gives. */
      settingsNames: () => invoke("chat:names", { signatures: true, ...settingsTarget() }),

      /**
       * Write `config.models` into a named layer — the routes, the aliases, the families.
       *
       * The same layering rule the executor form follows, for the same reason: patched into that
       * layer's own document, never the merged one, so saving in a project cannot silently copy the
       * shared root's settings out of it.
       */
      saveModels: async (fields: ModelPatch, layer: ConfigLayer) => {
        const current = ref.current.settingsConfig;
        if (!current) return;
        const doc = applyModelPatch(current[layer], fields);
        // The write itself makes main re-check and push, so nothing is probed from here: a probe
        // fired beside the write would race it and report the configuration that was just replaced.
        await actions.saveConfig(layer, doc);
      },

      /**
       * Write a layer's WHOLE document for the Files tree section — what the tree leaves out — and
       * re-read the tree. The section builds the document itself (`filesTreeModel.ts`: a layer's
       * `files.hidden` is what it ADDS, and it is never written `[]`).
       */
      saveTreeLayer: async (layer: ConfigLayer, doc: JsonValue) => {
        await actions.saveConfig(layer, doc);
        // Main draws the tree from this, and `saveConfig` invalidates configuration alone — so
        // without this the pattern you just added does nothing visible until something else happens
        // to re-read the tree.
        await refreshTree();
      },

      /**
       * Re-observe everything now.
       *
       * The one action behind both "Re-check" buttons, because there is one question — what can
       * answer a prompt here? — and answering half of it was how the Models screen came to show a
       * route as fine while the executor that would actually have run was missing.
       *
       * It exists for the cases a startup check cannot cover: a local server started since, a key
       * just installed outside the app. Nothing depends on it being pressed.
       */
      /** Read what main last observed again — after something main re-checked on its own. */
      readAvailability: () => void refreshAvailability(),

      recheckAvailability: async () => {
        if (ref.current.rechecking) return;
        patch({ rechecking: true, error: null });
        try {
          applyAvailability(patch, await invoke("availability:refresh", { recheck: true }));
        } catch (e) {
          fail(e);
        } finally {
          patch({ rechecking: false });
        }
      },

      /**
       * Sign an agent in with its own login command, which opens the browser; the card waits until
       * the command exits. Main has re-checked by the time it answers, so the snapshot read here is
       * the one that saw the new login.
       */
      signIn: async (name: string) => {
        if (ref.current.signingIn.includes(name)) return;
        // What the login prints is shown under the row, as an install's is: its link, its code.
        const key = installLogKey({ kind: "agent", name });
        patch({ signingIn: [...ref.current.signingIn, name], installLogs: { ...ref.current.installLogs, [key]: startedSignInLog() }, error: null });
        let ended: InstallLog["outcome"];
        try {
          const outcome = await invoke("executor:signIn", { name });
          ended = outcome.ok ? { ok: true } : { ok: false, reason: outcome.reason };
          // A cancel is the person's own doing, and says nothing they need told.
          if (!outcome.ok && !/cancelled$/.test(outcome.reason)) patch({ error: outcome.reason });
          applyAvailability(patch, await invoke("availability:read", undefined));
        } catch (e) {
          ended = { ok: false, reason: e instanceof Error ? e.message : String(e) };
          fail(e);
        } finally {
          const log = ref.current.installLogs[key];
          patch({
            signingIn: ref.current.signingIn.filter((waiting) => waiting !== name),
            ...(log !== undefined ? { installLogs: { ...ref.current.installLogs, [key]: { ...log, running: false, outcome: ended } } } : {}),
          });
        }
      },
      cancelSignIn: async (name: string) => {
        try {
          await invoke("executor:cancelSignIn", { name });
        } catch (e) {
          fail(e);
        }
      },
      /** Sign an agent out — the card already asked, since it is machine-wide. */
      signOut: async (name: string) => {
        patch({ busy: true, error: null });
        try {
          const outcome = await invoke("executor:signOut", { name });
          if (!outcome.ok) patch({ error: outcome.reason });
          applyAvailability(patch, await invoke("availability:read", undefined));
        } catch (e) {
          fail(e);
        } finally {
          patch({ busy: false });
        }
      },
      /**
       * Make claude a long-lived token with its own `claude setup-token`: the browser, as Sign in, and the
       * card waits as it does (Cancel is Sign in's). Main keeps the token and has re-checked by the time
       * it answers.
       */
      setUpToken: async (name: string) => {
        if (ref.current.signingIn.includes(name)) return;
        patch({ signingIn: [...ref.current.signingIn, name], error: null });
        try {
          const outcome = await invoke("executor:setUpToken", { name });
          if (!outcome.ok && !/cancelled$/.test(outcome.reason)) patch({ error: outcome.reason });
          applyAvailability(patch, await invoke("availability:read", undefined));
        } catch (e) {
          fail(e);
        } finally {
          patch({ signingIn: ref.current.signingIn.filter((waiting) => waiting !== name) });
        }
      },
      /** Keep a token made with `claude setup-token` in a terminal. Whether it was kept, so the entry can close. */
      saveToken: async (name: string, token: string): Promise<boolean> => {
        patch({ busy: true, error: null });
        try {
          const outcome = await invoke("executor:saveToken", { name, token });
          if (!outcome.ok) patch({ error: outcome.reason });
          applyAvailability(patch, await invoke("availability:read", undefined));
          return outcome.ok;
        } catch (e) {
          fail(e);
          return false;
        } finally {
          patch({ busy: false });
        }
      },

      /**
       * Install an agent the way named — or by a path through its install menu, step by step — or (none
       * named) update it the way it was installed; the row waits until the last installer exits. Main
       * has re-checked by the time it answers. An install that lands where this app's PATH does not
       * reach would leave the bare command failing, so the agent is pointed at the binary — in the
       * person's own layer, since a path is this machine's.
       */
      installAgent: async (name: string, way?: InstallWay) => {
        if (ref.current.installing.includes(name)) return;
        const key = installLogKey({ kind: "agent", name });
        // The log starts empty: the service's first push is the command it runs.
        patch({ installing: [...ref.current.installing, name], installLogs: { ...ref.current.installLogs, [key]: startedInstallLog(way) }, error: null });
        let outcome: InstallLog["outcome"];
        try {
          const answered = await invoke("executor:install", { name, ...installRequestOf(way) });
          // Why it failed is said in the log, under the row — a cancel too, as the person's own doing.
          outcome = answered.ok ? { ok: true } : { ok: false, reason: answered.reason };
          if (answered.ok && answered.onPath === false && answered.path !== undefined) await actionsRef.current.useAgentCommand(name, answered.path);
          applyAvailability(patch, await invoke("availability:read", undefined));
        } catch (e) {
          outcome = { ok: false, reason: e instanceof Error ? e.message : String(e) };
          fail(e);
        } finally {
          const log = ref.current.installLogs[key];
          patch({
            installing: ref.current.installing.filter((running) => running !== name),
            ...(log !== undefined ? { installLogs: { ...ref.current.installLogs, [key]: { ...log, running: false, outcome } } } : {}),
          });
        }
      },
      cancelInstall: async (name: string) => {
        try {
          await invoke("executor:cancelInstall", { name });
        } catch (e) {
          fail(e);
        }
      },
      /**
       * Install git, gh or glab the way named, or (none named) update it the way it was installed. As
       * an agent's: the row waits until the installer exits — for Apple's Command Line Tools, until git
       * is there — and main has re-checked by the time it answers.
       */
      installGitCli: async (name: GitCliName, way?: InstallWay) => {
        if (ref.current.installingGitClis.includes(name)) return;
        const key = installLogKey({ kind: "gitCli", name });
        patch({ installingGitClis: [...ref.current.installingGitClis, name], installLogs: { ...ref.current.installLogs, [key]: startedInstallLog(way) }, error: null });
        let outcome: InstallLog["outcome"];
        try {
          const answered = await invoke("gitCli:install", { name, ...installRequestOf(way) });
          outcome = answered.ok ? { ok: true } : { ok: false, reason: answered.reason };
          applyAvailability(patch, await invoke("availability:read", undefined));
        } catch (e) {
          outcome = { ok: false, reason: e instanceof Error ? e.message : String(e) };
          fail(e);
        } finally {
          const log = ref.current.installLogs[key];
          patch({
            installingGitClis: ref.current.installingGitClis.filter((running) => running !== name),
            ...(log !== undefined ? { installLogs: { ...ref.current.installLogs, [key]: { ...log, running: false, outcome } } } : {}),
          });
        }
      },
      /** Put away what an install printed: its row goes back to where its check puts it. Not while it runs. */
      hideInstallLog: (target: InstallTarget) => {
        const key = installLogKey(target);
        const log = ref.current.installLogs[key];
        if (log === undefined || log.running) return;
        const { [key]: _hidden, ...rest } = ref.current.installLogs;
        patch({ installLogs: rest });
      },
      cancelGitCliInstall: async (name: GitCliName) => {
        try {
          await invoke("gitCli:cancelInstall", { name });
        } catch (e) {
          fail(e);
        }
      },
      /**
       * Install a llama.cpp build (Settings → Connections → Local engines) into JaiRA's engines folder: its
       * log is the build's (`engine:<build>`), kept as an agent's is, until Hide. Answers with the
       * machine looked at again once the install ends, for the page to draw.
       */
      installEngine: async (build: string): Promise<EnginesView | undefined> => {
        const key = installLogKey({ kind: "engine", name: build });
        if (ref.current.installLogs[key]?.running === true) return undefined;
        // An install, never an update: no way is named, and the head says "installing…".
        patch({ installLogs: { ...ref.current.installLogs, [key]: { ...startedInstallLog(undefined), update: false } }, error: null });
        let outcome: InstallLog["outcome"];
        let view: EnginesView | undefined;
        try {
          const answered = await invoke("localEngines:install", { build });
          outcome = answered.ok ? { ok: true } : { ok: false, reason: answered.reason };
          view = answered.view;
        } catch (e) {
          outcome = { ok: false, reason: e instanceof Error ? e.message : String(e) };
          fail(e);
        } finally {
          const log = ref.current.installLogs[key];
          if (log !== undefined) patch({ installLogs: { ...ref.current.installLogs, [key]: { ...log, running: false, outcome } } });
        }
        return view;
      },
      cancelEngineInstall: async (build: string) => {
        try {
          await invoke("localEngines:cancelInstall", { build });
        } catch (e) {
          fail(e);
        }
      },
      /**
       * A question from the Local engines part's Hugging Face browser (a search, a repo's quants), asked of
       * this machine's engine. Its failures are the answer's `hub-error`; one that could not be asked at
       * all rejects, which the part says the same way.
       */
      askHub: (request: HubRequest): Promise<HubAnswer> => invoke("localEngines:hub", request),
      /**
       * Download a quant into Hugging Face's cache (Local engines' "Get a model", or a model's "Download the
       * rest"): its log is the download's, under `subject` (the page's `model:<repo>:<quant>`), kept until
       * Hide as an install's is. Answers with the machine looked at again once it ends.
       */
      downloadModel: async (request: { repo: string; revision: string; quant: string; into?: string }, subject: string): Promise<EnginesView | undefined> => {
        const key = installLogKey({ kind: "model", name: subject });
        if (ref.current.installLogs[key]?.running === true) return undefined;
        patch({ installLogs: { ...ref.current.installLogs, [key]: { ...startedInstallLog(undefined), update: false } }, error: null });
        let outcome: InstallLog["outcome"];
        let view: EnginesView | undefined;
        try {
          const answered = await invoke("localEngines:download", request);
          outcome = answered.ok ? { ok: true } : { ok: false, reason: answered.reason };
          view = answered.view;
        } catch (e) {
          outcome = { ok: false, reason: e instanceof Error ? e.message : String(e) };
          fail(e);
        } finally {
          const log = ref.current.installLogs[key];
          if (log !== undefined) patch({ installLogs: { ...ref.current.installLogs, [key]: { ...log, running: false, outcome } } });
        }
        return view;
      },
      cancelModelDownload: async (subject: string) => {
        try {
          await invoke("localEngines:cancelDownload", { subject });
        } catch (e) {
          fail(e);
        }
      },
      /**
       * Use, remove or serve on the page's Local engines, or remove a model from Hugging Face's cache: each
       * answers with the page's view as it now stands. A serve (and a use, which serves again what is
       * served with the engine now in use) is a settings write in `layer`, the one Settings is editing —
       * this machine's engines, so refused while Settings' path names another machine. A model's removal
       * is refused for the one the `local` route serves in the project Settings is on (on this machine).
       * A model's launch options (`options`; `{}` is back to the defaults) are remembered in this machine's
       * engines store, and the `local` route serving that model is written again with them in `layer`.
       */
      engineAct: async (
        act: { type: "use"; engine: string } | { type: "remove"; engine: string } | { type: "serve"; model: string | null } | { type: "remove-model"; model: string } | { type: "options"; model: string; profile: ServeProfile },
        layer: ConfigLayer,
      ): Promise<EnginesView | undefined> => {
        patch({ busy: true, error: null });
        try {
          const target = settingsTarget();
          const writes = act.type === "use" || act.type === "serve" || act.type === "options";
          if (writes && target?.machine !== undefined) throw new Error("Local engines are this machine's: serve a model from Settings on the machine it is on");
          const project = target?.project !== undefined && target.machine === undefined ? { project: target.project } : {};
          const view =
            act.type === "remove"
              ? await invoke("localEngines:remove", { engine: act.engine })
              : act.type === "remove-model"
                ? await invoke("localEngines:removeModel", { model: act.model, ...project })
                : act.type === "options"
                  ? await invoke("localEngines:options", { model: act.model, profile: act.profile, layer, ...project })
                  : act.type === "use"
                    ? await invoke("localEngines:use", { engine: act.engine, layer, ...project })
                    : await invoke("localEngines:serve", { model: act.model, layer, ...project });
          patch({ busy: false });
          if (writes) await refreshConfig();
          return view;
        } catch (e) {
          fail(e);
          return undefined;
        }
      },
      /**
       * A speech engine's install or a speech model's download (Local engines' Speech part), as an install
       * job under its subject (`speech-engine:<kind>`, `speech-model:<entry>`): its log is kept until Hide
       * as an install's is. Answers with the speech part looked at again once it ends.
       */
      speechJob: async (act: { type: "install"; build: string; subject: string } | { type: "download"; entry: string; into?: string; subject: string }): Promise<SpeechView | undefined> => {
        const key = installLogKey({ kind: "speech", name: act.subject });
        if (ref.current.installLogs[key]?.running === true) return undefined;
        patch({ installLogs: { ...ref.current.installLogs, [key]: { ...startedInstallLog(undefined), update: false } }, error: null });
        let outcome: InstallLog["outcome"];
        let view: SpeechView | undefined;
        try {
          const answered = act.type === "install" ? await invoke("speech:install", { build: act.build }) : await invoke("speech:download", { entry: act.entry, ...(act.into !== undefined ? { into: act.into } : {}) });
          outcome = answered.ok ? { ok: true } : { ok: false, reason: answered.reason };
          view = answered.view;
        } catch (e) {
          outcome = { ok: false, reason: e instanceof Error ? e.message : String(e) };
          fail(e);
        } finally {
          const log = ref.current.installLogs[key];
          if (log !== undefined) patch({ installLogs: { ...ref.current.installLogs, [key]: { ...log, running: false, outcome } } });
        }
        return view;
      },
      /** Give up on a speech install (by its kind) or a speech model's download (by its entry) still running. */
      cancelSpeechJob: async (act: { type: "install"; kind: SpeechEngineKind } | { type: "download"; entry: string }) => {
        try {
          if (act.type === "install") await invoke("speech:cancelInstall", { kind: act.kind });
          else await invoke("speech:cancelDownload", { entry: act.entry });
        } catch (e) {
          fail(e);
        }
      },
      /**
       * Use or remove a speech engine, remove a speech model, put a model on dictation or reading aloud
       * (`null` stops it), or make an alias of one: each answers with the speech part as it now stands.
       * A use is a settings write (`models`) in `layer`, the one Settings is editing — this
       * machine's speech, so refused while Settings' path names another machine.
       */
      speechAct: async (
        act: { type: "use-engine"; engine: string } | { type: "remove-engine"; engine: string } | { type: "remove-model"; model: string } | { type: "use"; task: SpeechTask; model: string | null; voice?: string; alias?: string },
        layer: ConfigLayer,
      ): Promise<SpeechView | undefined> => {
        patch({ busy: true, error: null });
        try {
          const target = settingsTarget();
          const writes = act.type === "use-engine" || act.type === "use";
          if (writes && target?.machine !== undefined) throw new Error("Speech is this machine's: choose what serves it from Settings on the machine it is on");
          const project = target?.project !== undefined && target.machine === undefined ? { project: target.project } : {};
          const view =
            act.type === "use-engine"
              ? await invoke("speech:useEngine", { engine: act.engine, layer, ...project })
              : act.type === "remove-engine"
                ? await invoke("speech:removeEngine", { engine: act.engine, ...project })
                : act.type === "remove-model"
                  ? await invoke("speech:removeModel", { model: act.model, ...project })
                  : await invoke("speech:use", { task: act.task, model: act.model, ...(act.voice !== undefined ? { voice: act.voice } : {}), ...(act.alias !== undefined ? { alias: act.alias } : {}), layer, ...project });
          patch({ busy: false });
          if (writes || act.type === "remove-model") await refreshConfig();
          // The composer asks again whether it may offer dictation (`speechOffer.ts`).
          if (writes) announceSpeechChanged();
          return view;
        } catch (e) {
          fail(e);
          return undefined;
        }
      },
      /**
       * Read a line aloud with `model`, else with what reads aloud (the library's "Hear it"), and play it here,
       * resolving once it has been played. Rejects — the row says why — when nothing reads aloud, the
       * engine failed, or this window cannot play sound.
       */
      trySpeak: async (text: string, voice: string | undefined, model?: string): Promise<void> => {
        const target = settingsTarget();
        const project = target?.project !== undefined && target.machine === undefined ? { project: target.project } : {};
        const { wav } = await invoke("speech:speak", { text, ...(voice !== undefined ? { voice } : {}), ...(model !== undefined ? { model } : {}), ...project });
        await playWav(wav);
      },
      /** Run an agent from this path — installed where the PATH does not reach. The person's own layer: the path is this machine's. */
      useAgentCommand: async (name: string, path: string) => {
        const executor = ref.current.executors.find((candidate) => candidate.name === name);
        if (executor === undefined) return;
        await actionsRef.current.setExecutorConfig({ name, kind: executor.kind }, { command: path }, "you");
      },

      // --- executors --------------------------------------------------------

      /**
       * Write one executor's settings into a named layer.
       *
       * Patched into that layer's raw document rather than the merged one, or saving would copy
       * every inherited base value into the project and freeze it there. A field patched to
       * `undefined` is removed, which is how a project stops overriding the shared root.
       */
      setExecutorConfig: async (executor: ExecutorTarget, fields: ExecutorPatch, layer: ConfigLayer) => {
        const current = ref.current.settingsConfig;
        if (!current) return;
        const doc = applyExecutorPatch(current[layer], executor, fields);
        // The write may have changed the binary or the credential, so what was known about this
        // executor's health no longer describes the executor that is now configured. Main re-checks
        // on every config write and pushes the result, so this does not ask for one itself — a probe
        // fired here would race the write and report the executor that was just replaced.
        await actionsRef.current.saveConfig(layer, doc);
      },

      /**
       * Write one named executor DEFINITION into a layer (`config.executors.<name>`).
       *
       * `undefined` removes it. Patched into the layer's own document like every other write here,
       * so saving in a project cannot copy the shared root's definitions out of it.
       */
      saveDefinition: async (
        name: string,
        definition: JairaOperationNode | undefined,
        layer: ConfigLayer,
      ) => {
        const current = ref.current.settingsConfig;
        if (!current) return;
        const doc = structuredClone(
          (current[layer]) ?? {},
        ) as Record<string, unknown>;
        const executors = { ...((doc["executors"] ?? {}) as Record<string, unknown>) };
        if (definition === undefined) delete executors[name];
        else executors[name] = definition;
        // An emptied block is deleted rather than left as `{}`: this layer defines no executors now,
        // and the document should say so — an empty object reads as a deliberate, if inert, override.
        if (Object.keys(executors).length === 0) delete doc["executors"];
        else doc["executors"] = executors;
        await actionsRef.current.saveConfig(layer, doc as ConfigView["effective"]);
      },

      /** Turn an executor on or off — the one field every executor shares. */
      setExecutorEnabled: async (name: string, enabled: boolean, layer: ConfigLayer) => {
        const executor = ref.current.executors.find((e) => e.name === name);
        if (executor === undefined) return;
        await actionsRef.current.setExecutorConfig(executor, { enabled }, layer);
      },

      /** Declare a new non-Claude CLI executor in a layer (DESIGN §8.1's `generic-cli`). */
      addExecutor: async (spec: { name: string; command: string }, layer: ConfigLayer) => {
        const current = ref.current.settingsConfig;
        if (!current) return;
        try {
          const doc = addGenericExecutor(current[layer], spec);
          await actionsRef.current.saveConfig(layer, doc);
        } catch (e) {
          fail(e);
        }
      },

      /** Delete a configured CLI executor from a layer. Built-ins are turned off, never removed. */
      removeExecutor: async (name: string, layer: ConfigLayer) => {
        const current = ref.current.settingsConfig;
        if (!current) return;
        const doc = removeGenericExecutor(current[layer], name);
        await actionsRef.current.saveConfig(layer, doc);
      },

      /**
       * Store an executor's credential: the NAME into config, the VALUE into the secret store.
       *
       * One action rather than two calls from the pane, because the two halves are one intention and
       * doing them separately gets the order wrong in a way that shows: naming a secret the config
       * did not mention re-probes, and a probe between the two steps reports the key as missing when
       * it is merely a moment from being written.
       *
       * The value goes straight to main and is never held in renderer state; an empty one CLEARS the
       * secret, which is how a key is revoked.
       */
      saveCredential: async (request: {
        executor: ExecutorTarget & { credential?: string | undefined };
        name: string;
        value: string;
        target: SecretTarget;
        layer: ConfigLayer;
      }) => {
        const { executor, name, value, target, layer } = request;
        patch({ busy: true, error: null });
        try {
          await invoke("secret:set", { name, value, target });
          patch({ busy: false });
          if (name !== executor.credential) {
            // A stored key nothing points at would never be looked up, so naming it in the layer
            // being edited is part of saving it — not a second thing to remember.
            await actionsRef.current.setExecutorConfig(executor, { credential: name }, layer);
          } else {
            // The name was already in config, so nothing was written and no re-check was pushed —
            // but the VALUE behind it changed, which is exactly what the last check was reporting on.
            await actionsRef.current.recheckAvailability();
          }
        } catch (e) {
          fail(e);
        }
      },

      /**
       * Store a forge connection's token (decision 0004 §1) — {@link saveCredential}'s sibling.
       *
       * The value goes straight to main and is never held in renderer state; an empty one CLEARS it.
       * A connection that names no token yet gets the name written into the layer being edited, for
       * the reason an executor does: a stored secret nothing points at is never looked up.
       */
      saveForgeToken: async (request: {
        connection: string;
        named?: string;
        name: string;
        value: string;
        target: SecretTarget;
        layer: ConfigLayer;
      }) => {
        const { connection, named, name, value, target, layer } = request;
        patch({ busy: true, error: null });
        try {
          await invoke("secret:set", { name, value, target });
          patch({ busy: false });
          if (name !== named) {
            const view = ref.current.settingsConfig;
            const doc = structuredClone(((view?.[layer]) ?? {}) as Record<string, unknown>);
            const integrations = (doc["integrations"] ??= {}) as Record<string, unknown>;
            const forges = (integrations["forges"] ??= {}) as Record<string, unknown>;
            forges[connection] = { ...((forges[connection] ?? {}) as object), credential: name };
            // Writing config re-checks on its own, with the new name in hand.
            await actionsRef.current.saveConfig(layer, doc);
          } else {
            // The name was already in config, so nothing was written and no re-check was pushed —
            // but the VALUE behind it changed, which is exactly what the last check was reporting on.
            await actionsRef.current.recheckAvailability();
          }
        } catch (e) {
          fail(e);
        }
      },

      // --- workflow authoring -----------------------------------------------

      /**
       * Select a state and load its file — what opening one from a menu does.
       *
       * Takes the layer explicitly, unlike {@link selectState}: the caller right-clicked one of the
       * two copies, and resolving the id again would be free to pick the other one.
       */
      openWorkflow: async (stateId: string, layer: WorkflowLayer) => {
        patch({ busy: true, error: null, view: "files", stateId, inspect: "path" });
        try {
          const at = await locateState(stateId, layer);
          await refreshDoc(layer, at?.path ?? `workflows/${stateId}.json`);
          patch({ busy: false });
          await refreshState(stateId);
        } catch (e) {
          fail(e);
        }
      },

      /**
       * Create a state, writing the file immediately.
       *
       * Not "open an editor over a file that does not exist yet": a state you have named and then
       * cannot see in the tree is a state you will name again. The document starts empty and the
       * lint surface says what it still needs, which is the same thing it would say after a Save.
       */
      createWorkflow: async (stateId: string, layer: WorkflowLayer, project?: string) => {
        patch({ busy: true, error: null, view: "files" });
        try {
          // WHICH project, when the tree holds several: the row the create was started from names
          // it, and the standing one is only the fallback. Without it, a `+` pressed in another
          // checkout's branch wrote into the project the shell happened to be on.
          await invoke("workflow:write", { stateId, layer, text: "{}", ...inLayer(layer, project) });
          patch({ busy: false, stateId, inspect: "path" });
          await Promise.all([
            refreshTree(),
            refreshState(stateId),
            refreshDoc(layer, `workflows/${stateId}.json`),
          ]);
        } catch (e) {
          fail(e);
        }
      },

      /** Create a plain file or a directory under a layer root. */
      createFile: async (layer: WorkflowLayer, path: string, kind: "file" | "directory", text?: string, project?: string) => {
        patch({ busy: true, error: null });
        try {
          // Same as {@link createWorkflow}: the row that was clicked names the project, not the shell.
          await invoke("file:create", { layer, path, kind, ...(text !== undefined ? { text } : {}), ...inLayer(layer, project) });
          patch({ busy: false });
          await refreshTree();
        } catch (e) {
          fail(e);
        }
      },

      /**
       * Rename, duplicate, or copy a state into the other layer.
       *
       * Returns the result rather than swallowing it: a refusal carries the states that reference
       * this one, and the caller is the only thing that can decide whether to ask and retry.
       */
      moveWorkflow: async ({
        draft,
        ...request
      }: {
        stateId: string;
        layer: WorkflowLayer;
        to: string;
        toLayer: WorkflowLayer;
        copy?: boolean;
        force?: boolean;
        /**
         * An unsaved edit for the COPY, read once the copy exists — what editing a built-in hands
         * over (copy-on-edit, the panel rulings of 2026-09-24). A function, so keystrokes made while
         * the copy is being written are in it too.
         */
        draft?: (() => string) | undefined;
      }): Promise<WorkflowMutationResult | null> => {
        patch({ busy: true, error: null });
        try {
          // Where the file is NOW, asked before the move so there is still something to find. A
          // rename leaves nothing at the old path, and a draft stranded there would reappear under
          // whatever is created with that name next.
          const from = request.copy === true ? null : await locateState(request.stateId, request.layer);
          const result = await invoke("workflow:move", { ...request, ...inLayer(request.layer) });
          patch({ busy: false });
          if (result.applied) {
            // Follow the file: after a rename the old id names nothing, and leaving the tree
            // pointed at it would show "select a state" for something that just moved.
            await refreshTree();
            const at = await locateState(result.stateId, result.layer);
            if (draft !== undefined && at !== null) patch({ drafts: { ...ref.current.drafts, [docKey(at.layer, at.path)]: draft() } });
            // The draft follows it too. Renaming a state is usually part of the same piece of work
            // as editing it, so this is one action, not a reason to lose the other half of it.
            if (from !== null) {
              const to = at === null ? null : docKey(at.layer, at.path);
              patch({ drafts: movedDraft(ref.current.drafts, docKey(from.layer, from.path), to) });
            }
            if (ref.current.stateId === request.stateId || request.copy === true) {
              patch({ stateId: result.stateId, inspect: "path" });
              await Promise.all([refreshState(result.stateId), refreshDoc(at?.layer ?? null, at?.path ?? null)]);
            } else {
              await refreshState(ref.current.stateId);
            }
          }
          return result;
        } catch (e) {
          fail(e);
          return null;
        }
      },

      /**
       * Switch a state off or back on in one layer (decision 0021) — `AppService.setWorkflowDisabled`.
       * The open document is read again, so its Configuration form and JSON say what was written.
       */
      setWorkflowDisabled: async (stateId: string, layer: WritableLayer, disabled: boolean, project?: string) => {
        patch({ error: null });
        try {
          await invoke("workflow:setDisabled", { stateId, layer, disabled, ...inLayer(layer, project) });
          await Promise.all([refreshTree(), refreshWorkflows(), refreshState(ref.current.stateId)]);
          const doc = ref.current.doc;
          if (doc !== null && doc.stateId === stateId) await refreshDoc(doc.layer, doc.path, doc.project);
        } catch (e) {
          fail(e);
        }
      },

      /** Delete a state file. Refused while anything references it, unless `force`. */
      deleteWorkflow: async (
        stateId: string,
        layer: WorkflowLayer,
        force?: boolean,
      ): Promise<WorkflowMutationResult | null> => {
        patch({ busy: true, error: null });
        try {
          const at = await locateState(stateId, layer);
          const result = await invoke("workflow:delete", { stateId, layer, ...(force === true ? { force } : {}), ...inLayer(layer) });
          patch({ busy: false });
          if (result.applied) {
            const wasOpen = ref.current.stateId === stateId;
            if (at !== null) patch({ drafts: withoutDraftsUnder(ref.current.drafts, at.layer, at.path) });
            await refreshTree();
            if (wasOpen) {
              patch({ stateId: null, state: null, inspect: "path", doc: null });
            } else {
              await refreshState(ref.current.stateId);
            }
          }
          return result;
        } catch (e) {
          fail(e);
          return null;
        }
      },

      /**
       * Rename or move a file or directory, addressed by path.
       *
       * Returns the result for the same reason {@link moveWorkflow} does: a refusal names the
       * states that would break, and only the caller can decide whether to ask and retry.
       */
      renameFile: async (
        layer: WorkflowLayer,
        path: string,
        to: string,
        force?: boolean,
      ): Promise<FileMutationResult | null> => {
        patch({ busy: true, error: null });
        try {
          const result = await invoke("file:rename", { layer, path, to, ...(force === true ? { force } : {}), ...inLayer(layer) });
          patch({ busy: false });
          if (result.applied) await afterFileChange(result, { layer, path, to });
          return result;
        } catch (e) {
          fail(e);
          return null;
        }
      },

      /** Delete a file or directory. A directory takes every state inside it. */
      deleteFile: async (layer: WorkflowLayer, path: string, force?: boolean): Promise<FileMutationResult | null> => {
        patch({ busy: true, error: null });
        try {
          const result = await invoke("file:delete", { layer, path, ...(force === true ? { force } : {}), ...inLayer(layer) });
          patch({ busy: false });
          if (result.applied) await afterFileChange(result, { layer, path });
          return result;
        } catch (e) {
          fail(e);
          return null;
        }
      },

      /**
       * Check a draft against a schema.
       *
       * Returns null on failure rather than raising a toast: the editor is being typed into, and an
       * error banner over every transiently-bad state would be its own kind of noise. The status
       * chip going quiet is the report.
       */
      validateSchema: async (schemaId: string, text: string, format?: SchemaFormat) => {
        try {
          return await invoke("schema:validate", { schemaId, text, ...(format !== undefined ? { format } : {}) });
        } catch {
          return null;
        }
      },

      /**
       * What a set of states declare as inputs, for the children table's wiring rows.
       *
       * Null on failure, and quietly, for the same reason `validateSchema` is: this is asked while a
       * child's `state` field is being TYPED, so most calls name something that does not exist yet.
       * A toast per keystroke would report the author's own typing back at them.
       */
      stateSlots: async (stateIds: string[]) => {
        if (stateIds.length === 0) return {};
        try {
          return await invoke("state:slots", { stateIds, ...inLayer("project") });
        } catch {
          return null;
        }
      },

      /**
       * Turn word wrap on or off in the JSON editor.
       *
       * It lands in `appearance.editors.json.wrap`, which is where the Appearance pane's own wrap
       * switch reads from — so the toggle above the editor and the one in settings are the same
       * setting rather than two that disagree the moment either is used. Made outside Settings, so it
       * lands in the layer the window will show it from (see {@link writeLook}).
       */
      setWrapJson: (wrap: boolean) => {
        void actions.setEditorLook("json", { wrap });
      },

      /**
       * Change how one editing surface looks — see {@link EditorLook}. One path per knob, so a layer
       * states the knobs it changes and inherits the rest.
       */
      setEditorLook: async (kind: EditorKind, patchTo: Partial<EditorLook>, layer?: ConfigLayer) => {
        const writes = Object.entries(patchTo).map(([knob, value]): PathWrite => [`appearance.editors.${kind}.${knob}`, value]);
        await actions.writeLook(writes, layer);
      },

      /**
       * Say something about how a file type is drawn — see `fileTypes.ts`.
       *
       * A PATCH rather than a value, because one key now holds four separate statements: the reading,
       * the editor, what the menu offers, and the palette each view is painted in. A caller changing
       * the reading must not have to restate the other three, and one that did would silently undo
       * whatever it had not thought about.
       *
       * `null` in a field, and `null` for the whole patch, both mean UNSAID rather than "store the
       * default's id" — the same rule the typography follows. A key that ends up saying nothing is
       * deleted rather than left behind as an empty object, so what is not chosen stays unwritten and
       * the app's own default keeps reaching everybody who never expressed an opinion, including when
       * that default changes.
       */
      setRenderer: async (edits: readonly RendererEdit[], layer?: ConfigLayer) => {
        const current = layer === undefined ? ref.current.config : ref.current.settingsConfig;
        if (current === null) return;
        const into = layer ?? targetLayerOf(current, "appearance.renderers");
        await actions.writeLook(rendererWrites(current[into], edits), into, rendererWritten(edits));
      },

      /**
       * Change the typography and the palette (SHELL.md §6) — one path per field, so a layer states
       * what it changes. Written to the layer the Settings page is on when it names one.
       */
      setAppearance: async (patchTo: Partial<Appearance>, layer?: ConfigLayer) => {
        await actions.writeLook(
          Object.entries(patchTo).map(([field, value]): PathWrite => [`appearance.${field}`, value]),
          layer,
        );
      },

      /** How a conversation is drawn — the Conversation section of Appearance. */
      setConversation: async (patchTo: Partial<ConversationLook>, layer?: ConfigLayer) => {
        await actions.writeLook(
          Object.entries(patchTo).map(([field, value]): PathWrite => [`appearance.conversation.${field}`, value]),
          layer,
        );
      },

      /**
       * Pin a model in the model picker, or unpin it. Read again before it is written: the pins are the
       * engine's, so a phone may have changed them since this window read them.
       */
      toggleModelPin: async (pin: ModelPin) => {
        patch({ settings: { ...ref.current.settings, modelPins: withPinToggled(ref.current.settings.modelPins ?? [], pin) } });
        const pinned = (ref.current.settings.modelPins ?? []).some((p) => p.model === pin.model);
        try {
          const kept = (await invoke("settings:read", undefined)).modelPins ?? [];
          const modelPins = kept.some((p) => p.model === pin.model) === pinned ? kept : withPinToggled(kept, pin);
          patch({ settings: keepingUi(await invoke("settings:write", { modelPins })) });
        } catch (e) {
          fail(e);
        }
      },

      /**
       * What the app keeps in its log — the Configure panel in the Logs page.
       *
       * Patched locally first like every other preference, so a control moves on the click. Written
       * WHOLE, because `writeSettings` merges one level deep and a partial policy would be a policy
       * with no rules; main re-installs it on the write, so the next entry is already gated by it.
       */
      setLogPolicy: async (logging: LogPolicy) => {
        patch({ settings: { ...ref.current.settings, logging } });
        try {
          patch({ settings: keepingUi(await invoke("settings:write", { logging })) });
        } catch (e) {
          fail(e);
        }
      },

      // --- the Debug view's self-test (DESIGN §11.3) --------------------------

      /** Re-read which copy of each self-test state loads — what the pane's status rows report. */
      debugRefresh: () => {
        void refreshDebugFiles();
      },

      /**
       * Run the self-test, in JaiRA's own project.
       *
       * It always belonged there and said otherwise. The self-test is a fact about the INSTALLATION
       * — its states ship with the app (decision 0006), and used to be written to the shared root
       * for the same reason — and yet the run was recorded in the focused project, which put JaiRA's
       * own runs on the user's board and, with no project open, refused with "Open a project first".
       * That refusal was the wrong half of the contradiction to resolve: an empty window is exactly
       * where someone reaches for a self-test, because it is what you press when nothing else is
       * working yet.
       *
       * Same rule as everything else that lives in the shared root — see `runTargetOf`.
       *
       * `scripted` swaps the LLM for the canned replies in `selfTestScript()`. It is the FIRST thing
       * to try when a live run fails: everything but the provider is identical, so a scripted run
       * that passes and a live one that does not is a provider problem, and a scripted run that
       * fails is a JaiRA problem. That distinction is the whole reason this pane exists.
       *
       * `fresh` makes a new task instead of adding a run to the last one. Both are useful and they
       * are different questions — "does it work now" versus "what changed since the last run" — so
       * the pane offers both rather than guessing.
       */
      debugRun: async (options: { scripted?: boolean; fresh?: boolean } = {}) => {
        patchDebug({ busy: true, error: null });
        try {
          // Nothing to install: the states ship. Re-read which copies load, so the rows above the
          // button are true of the run that is about to start.
          await refreshDebugFiles();

          const reuse = options.fresh === true ? null : ref.current.debug.taskId;
          const taskId =
            reuse ??
            (
              await invoke("task:create", {
                title: options.scripted === true ? "Self-test (scripted)" : "Self-test (live)",
                workflow: SELF_TEST_ROOT,
                labels: ["debug"],
                project: SHARED_SESSION,
              })
            ).taskId;

          // Selected before it is started, so every panel this view borrows — the instance tree, the
          // conversation, the live event stream — is already pointed at the run when its first event
          // arrives. Selecting afterwards means watching the beginning in the past tense.
          patchDebug({ taskId });
          patch({ selected: taskId, selectedProject: SHARED_SESSION, stream: [], inspect: "path" });
          await Promise.all([
            refreshSharedTasks(),
            refreshBoard(),
            refreshDetail(taskId, SHARED_SESSION),
            refreshConversation(taskId, SHARED_SESSION),
          ]);

          await actionsRef.current.startTaskAsking({
            taskId,
            project: SHARED_SESSION,
            ...(options.scripted === true ? { fake: selfTestScript() } : {}),
          });
          patchDebug({ busy: false });
        } catch (e) {
          patchDebug({ busy: false, error: (e as Error).message });
        }
      },

      /** Stop a self-test that is running — the same cancel the task panel offers. */
      debugCancel: async () => {
        const taskId = ref.current.debug.taskId;
        if (taskId === null) return;
        try {
          await invoke("task:cancel", { taskId, project: SHARED_SESSION });
        } catch (e) {
          patchDebug({ busy: false, error: (e as Error).message });
        }
      },

      /** Clear the pane's own error line. */
      debugDismissError: () => patchDebug({ error: null }),

      /**
       * Remember which schema a document is being held to.
       *
       * `null` is recorded as `""` rather than by deleting the entry, because ABSENT and NONE are
       * now different answers: absent means nobody has decided yet, and that is what lets a file be
       * detected when it opens. Deleting the key would make "plain JSON, I chose that" indis-
       * tinguishable from "not looked at", and the detector would overrule the choice on every
       * re-render.
       */
      setSchemaChoice: (key: string, schemaId: string | null) =>
        patch({ schemaChoice: { ...ref.current.schemaChoice, [key]: schemaId ?? "" } }),

      /**
       * Hold — or forget — one file's unsaved text.
       *
       * `null` is "there is no draft", which is what both Revert and typing the file back to what it
       * says mean. The map holds differences only, so this is also what un-marks the row in the tree.
       */
      setDraft: (key: string, text: string | null) => patch({ drafts: withDraft(ref.current.drafts, key, text) }),

      /**
       * Read one state's file WITHOUT opening it.
       *
       * What the graph's side panel shows about a child: the box draws a mount, and the thing an
       * author wants to see when they click it is the state that mount runs — its slots, its
       * operation, its own children — which lives in another file entirely. Opening that file is the
       * other gesture (double-click); this one leaves the address exactly where it is.
       *
       * `null` for anything that cannot be resolved, because a panel that cannot find a state has
       * something to say ("nothing here defines it") and an exception has not.
       */
      readState: async (stateId: string): Promise<WorkflowSource | null> => {
        const at = await locateState(stateId);
        if (at === null) return null;
        try {
          // `compiled`: a workflow script is shown as the state it compiles to — its configuration, not its code.
          return await invoke("workflow:read", { stateId, layer: at.layer, compiled: true, ...inLayer(at.layer) });
        } catch {
          return null;
        }
      },

      /**
       * Read any file in either layer, as text, without opening it.
       *
       * What a LINKED property's preview shows: a reference moves the substance of a field into
       * another file, and the form would otherwise show a path where six lines of prompt used to be.
       * `null` for anything unreadable, because a preview is never worth an error — the linter is
       * what reports a reference that resolves to nothing.
       */
      readFile: async (layer: WorkflowLayer, path: string): Promise<string | null> => {
        try {
          return (await invoke("file:read", { layer, path, ...inLayer(layer) })).text;
        } catch {
          return null;
        }
      },

      /**
       * Save a state that is not the open file — the panel's editor, and only it.
       *
       * Through `workflow:write` like every other state write, so the same parse and the same re-lint
       * happen: a file edited in a side panel is not a lesser file. The tree and the open state are
       * refreshed afterwards because this may well have been the state the middle column is showing
       * a board of.
       */
      saveState: async (source: WorkflowSource, text: string) => {
        patch({ busy: true, error: null });
        try {
          await invoke("workflow:write", {
            stateId: source.stateId,
            layer: source.layer,
            text,
            // A script's configuration is written into its code (`WriteWorkflowRequest.compiled`).
            ...(source.script !== undefined ? { compiled: true } : {}),
            ...inLayer(source.layer),
          });
          patch({ busy: false });
          await Promise.all([refreshTree(), refreshState(ref.current.stateId)]);
        } catch (e) {
          fail(e);
        }
      },

      /**
       * Copy-on-edit from the side panel (the person, 2026-11-24): copy a built-in state into the layer
       * the first change's question chose, with the change written into the copy. Saved rather than
       * left as a draft, because the panel holds no draft that would follow the copy. A script's change
       * goes into its code (`WriteWorkflowRequest.compiled`); one its code cannot take is refused, and
       * the copy is left as it shipped.
       */
      copyStateTo: async (source: WorkflowSource, toLayer: WritableLayer, text: string): Promise<boolean> => {
        patch({ busy: true, error: null });
        try {
          const moved = await invoke("workflow:move", { stateId: source.stateId, layer: source.layer, to: source.stateId, toLayer, copy: true, ...inLayer(source.layer) });
          if (!moved.applied) {
            patch({ busy: false });
            return false;
          }
          await invoke("workflow:write", {
            stateId: source.stateId,
            layer: toLayer,
            text,
            ...(source.script !== undefined ? { compiled: true } : {}),
            ...inLayer(toLayer),
          });
          patch({ busy: false });
          await Promise.all([refreshTree(), refreshState(ref.current.stateId)]);
          return true;
        } catch (e) {
          fail(e);
          await refreshTree();
          return false;
        }
      },

      /** Remember which tab a state file's editor is on, so returning to the file returns to it. */
      setEditorTab: (key: string, tab: EditorTab) =>
        patch({ editorTab: { ...ref.current.editorTab, [key]: tab } }),

      /** Hold a state's run form, whole. See {@link AppState.runValues} on why it is not a per-box overlay. */
      setRunValues: (stateId: string, values: Record<string, JsonValue>) =>
        patch({ runValues: { ...ref.current.runValues, [stateId]: values } }),

      /**
       * Start a run of the open state, from the Files view's inspector.
       *
       * Create then start, as one act — the two calls are an implementation detail of `task:create`
       * returning before anything executes, not a decision anyone wants to make twice.
       *
       * The new task is SELECTED before it is started, for the reason the self-test does the same:
       * the panels that follow a run — the leaf conversation, the event stream, the task inspector —
       * have to be pointed at it before its first event arrives, or the beginning is only readable
       * afterwards, in the journal.
       *
       * `inspect` deliberately stays on the state. The run was started from the state's own panel and
       * its history row is right there; flipping the column to the task inspector would take away the
       * form the moment it was used, which is precisely wrong when the next thing anyone does is run
       * it again with one input changed.
       */
      runState: async (stateId: string, title: string, inputs: Record<string, JsonValue>, project?: string) => {
        patch({ busy: true, error: null, stream: [] });
        try {
          const at = project ?? ref.current.at ?? undefined;
          const summary = await invoke("task:create", {
            title,
            workflow: stateId,
            ...(Object.keys(inputs).length > 0 ? { inputs } : {}),
            ...(project !== undefined ? { project } : {}),
          });
          patch({ busy: false, selected: summary.taskId, selectedProject: at ?? null });
          await Promise.all([
            // Whichever list the run landed in. A shared workflow's run is in JaiRA's own project and
            // would not appear in the checkout's — which is the list the history section reads for a
            // base-layer file.
            project === undefined ? refreshTasks() : refreshSharedTasks(),
            refreshBoard(),
            // So the run appears in the history section it was started from, now rather than at the
            // first push.
            refreshState(stateId),
            refreshDetail(summary.taskId, at),
            refreshConversation(summary.taskId, at),
          ]);
          await actionsRef.current.startTaskAsking({ taskId: summary.taskId, ...(project !== undefined ? { project } : {}) });
        } catch (e) {
          fail(e);
        }
      },

      /**
       * Start a task, and ASK rather than only reporting when the js/ts module gate stops it.
       *
       * Every `task:start` in this store goes through here. The gate refuses before the workflow is
       * validated, snapshotted or frozen, so nothing has happened when the question is raised and a
       * second attempt after the answer is an ordinary first start rather than a resume.
       *
       * The pending list is FETCHED rather than read off the rejection: an Electron IPC error carries
       * its message and nothing else, so the service keeps the list and `functions:pending` hands it
       * back. When it comes back empty the failure was something else, and the error stands as it is.
       */
      startTaskAsking: async (asked: StartTaskRequest, say = true): Promise<{ taskId: string; project?: string } | undefined> => {
        // A task started here may run only in the set the filter in its project's title shows (decision
        // 0013 §5, amended 2026-11-27: "Tasks placement should follow the same rules as conversation
        // placement"), unless the caller said where. Kept on the request, so a retry asks for the same.
        const filtered = asked.runOn === undefined ? filterTargetOf({ projects: ref.current.projects, at: ref.current.at, ui: ref.current.settings.ui }, asked.project ?? ref.current.at) : undefined;
        const request: StartTaskRequest = filtered !== undefined ? { ...asked, runOn: filtered } : asked;
        try {
          const started = await invoke("task:start", request);
          // Placed (decision 0013 §5): said where it went, or that it waits — unless the caller says it
          // itself (a conversation does, in its thread).
          if (!say) return started;
          if (started.queued === true) patch({ notice: "No workspace has room for this task now: it waits, and starts as soon as one frees up." });
          else if (started.placedOn !== undefined) patch({ notice: `Runs on ${started.placedOn}.` });
          return started;
        } catch (e) {
          // The WHOLE request is kept, not just the task id: a retry that dropped `fake` or
          // `overrides` would start a different run than the one the person asked for.
          const files = await invoke("functions:pending", {
            taskId: request.taskId,
            ...(request.project !== undefined ? { project: request.project } : {}),
          }).catch(() => [] as ModuleApproval[]);
          if (files.length === 0) throw e;
          patch({ moduleApproval: { request, files }, busy: false });
          return undefined;
        }
      },

      /** Dismiss the module-approval prompt without approving. Nothing has run, so there is nothing to undo. */
      dismissModuleApproval: () => patch({ moduleApproval: null }),

      /**
       * Approve the files this task stopped on, then start it again.
       *
       * The approval is written by the MAIN process, which re-reads and re-hashes each file beside
       * the write — a file that changed between the prompt and this click must not be approved as
       * what was shown. The retry then goes back through {@link startTaskAsking}, so a second
       * unapproved file behind the first raises a second prompt rather than a bare failure.
       */
      approveModulesAndStart: async () => {
        const stopped = ref.current.moduleApproval;
        if (stopped === null) return;
        patch({ moduleApproval: null, busy: true });
        try {
          await invoke("functions:approve", {
            files: stopped.files.map((f) => f.file),
            ...(stopped.request.project !== undefined ? { project: stopped.request.project } : {}),
          });
          await actionsRef.current.startTaskAsking(stopped.request);
          patch({ busy: false });
        } catch (e) {
          fail(e);
        }
      },

      /**
       * Which schema a document already satisfies, for the picker's initial value.
       *
       * Quiet on failure like the other editor-side calls: this runs as a file opens, and the answer
       * is a suggestion. Failing to guess is not something to interrupt anyone about.
       */
      detectSchema: async (text: string, path?: string, format?: SchemaFormat) => {
        try {
          return await invoke("schema:detect", {
            text,
            ...(path !== undefined ? { path } : {}),
            ...(format !== undefined ? { format } : {}),
          });
        } catch {
          return null;
        }
      },

      /** Show a file in the OS file manager. */
      revealFile: async (file: string) => {
        try {
          await invoke("shell:reveal", { file });
        } catch (e) {
          fail(e);
        }
      },

      /**
       * Save the open file, by whichever channel its type requires.
       *
       * The surface that called this does not choose — see `FileSurfaceProps.onSave`. A state file
       * goes through `workflow:write`, which parses it and re-lints the browser; everything else
       * goes through `file:write`, which does not, because a half-written markdown prompt must be
       * saveable and a half-written state file must not break every workflow in the layer.
       */
      /**
       * COPY-ON-EDIT for a shipped file that is not a state (the person's ruling, 2026-09-24): the
       * first change to a prompt, a permission set or the README copies the file, unchanged, into
       * Shared at the same path, and opens the copy — carrying the edit across as its unsaved draft.
       * The draft is read when the copy exists, so every keystroke made meanwhile is in it.
       *
       * Refused when Shared already has a file there: that copy is the one that is read, and writing
       * the built-in over it would throw it away. It is opened instead, and the edit stays where it
       * was typed.
       */
      editBuiltInFile: async (path: string, original: string) => {
        patch({ busy: true, error: null });
        try {
          const shared = await invoke("file:read", { layer: "base", path });
          if (shared.exists) {
            patch({ busy: false, error: `Shared already has its own ${path} — that copy is the one in use, so it is opened instead.` });
          } else {
            await invoke("file:write", { layer: "base", path, text: original });
            patch({ busy: false });
            await refreshTree();
            patch({ drafts: movedDraft(ref.current.drafts, docKey("system", path), docKey("base", path)) });
          }
          actionsRef.current.openPath("base", path);
        } catch (e) {
          fail(e);
        }
      },

      saveDoc: async (text: string) => {
        const doc = ref.current.doc;
        if (doc === null) return;
        patch({ busy: true, error: null });
        try {
          if (doc.stateId !== undefined && doc.mime === WORKFLOW_JSON) {
            await invoke("workflow:write", { stateId: doc.stateId, layer: doc.layer, text, ...inLayer(doc.layer, doc.project) });
          } else {
            await invoke("file:write", { layer: doc.layer, path: doc.path, text, ...inLayer(doc.layer, doc.project) });
          }
          patch({ busy: false });
          await Promise.all([
            refreshTree(),
            refreshState(doc.stateId ?? null),
            refreshDoc(doc.layer, doc.path),
          ]);
          // After the re-read, not before it: the draft is what the editor is showing, and clearing
          // it while the old contents were still in `doc` would flash the pre-save text on screen.
          // `refreshDoc` usually drops it already — this covers a write that came back normalised,
          // where the file no longer matches the draft byte for byte but the save did happen.
          patch({ drafts: withDraft(ref.current.drafts, docKey(doc.layer, doc.path), null) });
        } catch (e) {
          fail(e);
        }
      },
    }),
    [
      patch,
      patchDebug,
      setUi,
      keepingUi,
      fail,
      forgetDeleted,
      refreshAll,
      refreshTasks,
      refreshBoard,
      refreshDetail,
      refreshConfig,
      refreshTree,
      refreshState,
      refreshDoc,
      loadSession,
      loadSessions,
      locateState,
      owningProject,
      projectOfTask,
      taskClock,
      refreshConversation,
      refreshSession,
      refreshSharedTasks,
      refreshAllConversations,
      focusStateRun,
      refreshDebugFiles,
      afterFileChange,
      refreshTrailState,
      seedTrail,
      refreshWorkflowForm,
      refreshWorkflows,
      refreshTaskState,
    ],
  );

  // Actions that call sibling actions read them through here, so the memo above does not have to
  // depend on itself.
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  const views = selectedViews(state);
  const shown = useMemo(() => ({ ...state, ...views }), [state, views]);
  return { state: shown, actions, appearance };
}
