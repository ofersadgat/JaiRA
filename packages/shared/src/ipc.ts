/**
 * The typed IPC contract (DESIGN §11.2).
 *
 * One place defines every channel, its request, and its response, so main and
 * renderer are checked against the same declaration. Two directions:
 *
 *  - **invoke** (`ipcMain.handle` / `ipcRenderer.invoke`) — request/response.
 *  - **push** (`webContents.send`) — engine events and store invalidations,
 *    so the board is a subscription rather than a poll.
 *
 * This channel is also the security boundary that makes SPEC §11.4 true by
 * construction: a UI state's answer can only enter a run through the renderer,
 * and no agent process can reach this surface.
 */
import type { JsonValue } from "@declarative-ai/json";
import type { EnginesView, HubAnswer, HubRequest, SpeechView } from "@mist-weaver-framework/connections/engines";
import type { ServeProfile, SpeechEngineKind, SpeechTask } from "@declarative-ai/llm/engines";
import type { BaselineFile, Changeset } from "./changeset";
import type { TaskChangeLog } from "./changeLog";
import type { Choice, ComponentConfig } from "./components";
import type {
  AvailabilitySnapshot,
  CatalogStatusView,
  EmbeddedWeightsReport,
  ExecutorInfo,
  LocalServerDiscovery,
  ModelParametersView,
  NameTrialView,
  ProbeResult,
  SecretTarget,
  SignInOutcome,
  AgentInstallOutcome,
  AgentInstallRequest,
  InstallCommandShown,
  GitCliName,
} from "./executors";
import type { ProtectedBranchesView } from "./config";
import type { SandboxStatusView } from "./sandbox";
import type { CommandDescription, DescriptionReach } from "./commandUses";
import type { ForgeBranch, ForgeSignInOutcome, ForgeSignInPending, ForgeSignInStart, ForgeSignOutOutcome, RemoteStatusView } from "./forge";
import type { ForgeRepositoriesView, WorkspaceCheckout, WorkspaceCreateRequest, WorkspaceFinished, WorkspacePlan, WorkspacePlanRequest, WorkspaceProgress } from "./workspaces";
import type { JairaSettings } from "./settings";
import type { HiddenReport, HiddenVerdict } from "./hiddenPaths";
import type { SchemaFormat, SchemaViolation } from "./schemas";
import type { TaskFastForwardRequest, TaskFastForwardResult, TaskMoveRequest, TaskMoveResult, UserEventRequest } from "./userEvents";
import type { TaskConnectRequest, TaskConnectResult, TaskConnectUndoRequest, TaskConnectUndoResult } from "./connect";
import type { InputProvenance, InputSourcesRequest, InputSourcesResponse, TaskAdoptRequest, TaskAdoptResult, TaskOutputRef } from "./adopt";
import type { ModuleApproval } from "./refusal";
import type { SaidPicture } from "./attachedFiles";
import type { ChatAskedView, ChatNamesView, ChatPlanView, ChatSettings } from "./operationVocabulary";
import type { LimitsView, WaitingItem } from "./usage";
import type { EnvironmentView, FolderListing, CopyChoice, MachineForm, MachinesView, MachineOrderView, OutboxView, PlacementNote, PlacementView, QueuedPlacement, RunTarget, StartedTask, WorkspaceBranches, WorkspaceChanges, WorkspaceSwitchRequest, WorkspaceSwitchResult, WorkspaceSync, WorkspaceSyncAction, ConversationMoveOut } from "./machines";
import type { CliCommandStatus, EngineStatus, QuitChoice, QuitState, UpdateBusy, UpdateRestartAnswer, UpdateRestartChoice, UpdateState } from "./updates";
import type { PluginId, PluginStatus } from "./plugins";
import type { HealthItem } from "./health";
import type { SyncPage } from "./sync";
import type { CommandApproval, PartAnswer } from "./commandParts";
import type { TerminalRead, TerminalSignal, TerminalSummary } from "./terminals";
import type { ProcessListAnswer, ProcessListRequest, ProcessReadAnswer, ProcessStats, ProcessSummary, ProcessTreeNode } from "./processes";
import type { PermissionSetChoice } from "./permissionSetBuckets";
import type { PermissionSetDecl } from "./permissionSets";
import type { McpDetectedSource, McpToolsReport } from "./mcp";
import type { PermissionSetsView, PermissionSetWriteKind } from "./permissionSetSettings";
import type { OwnPermissionSet, PermissionSetScope, PermissionSetTree, PermissionSetTreeSet, PermissionStackView } from "./permissionSetTree";
import type { MachinePhones, PhoneButton, PhoneStream } from "./phones";
import type { EventsStatusView, WebhookAddress } from "./repoWatch";
import type {
  BoardView,
  ChatThreadView,
  QueuedMessageView,
  ConversationView,
  JobOutputChunk,
  JobRow,
  LogEntry,
  LogPage,
  LogQuery,
  ProjectSummary,
  ProjectTask,
  SessionRef,
  OperationRecordView,
  SessionView,
  FileNode,
  FileTree,
  HistorySize,
  PruneResult,
  LearningMeasures,
  StateSlots,
  StateView,
  ResumePlan,
  TaskDetail,
  TaskSummary,
  WorkflowBrowser,
  SetLayer,
  WorkflowLayer,
  WritableLayer,
  WritableSetLayer,
} from "./view";

// --- invoke channels ---------------------------------------------------------

/**
 * Which project a task-scoped call is about. Absent ⇒ the focused one.
 *
 * One value is reserved, and it is the only way to reach the project it names because the focus
 * never points there: {@link SHARED_SESSION} is the selected root opened as a project. It is what
 * makes a workflow living in `<root>/workflows` runnable at all — the run has to be recorded
 * somewhere, and recording it in whichever checkout happened to be open is how a shared library
 * becomes one project's clutter.
 */
export type ProjectRef = string;

/**
 * The reserved value of {@link ProjectRef} that names the BASE root opened as a project.
 *
 * An alias rather than a path, because a caller asking for it is asking for a role — "wherever this
 * machine keeps the shared library and its runs" — and must not have to know where that was put.
 * Re-exported from `paths.ts`, which is where the rest of the path vocabulary lives, but defined
 * here because the renderer sends it and `paths.ts` is Node-only.
 *
 * It holds two kinds of run and there is one database for both: runs of the workflows a person
 * authors in `~/.jaira/workflows`, and JaiRA's own — a description sync, summarization, the
 * conformance check.
 *
 * **There used to be a second alias**, `system`, for JaiRA's own runs, pinned to the default root so
 * that repointing the root could not carry a sync's bookkeeping off with a library it was not about.
 * The lifetimes are genuinely different and the split still cost more than it bought: two databases
 * inside one root, two boards, and a `system/` directory that meant "JaiRA's project" where it now
 * means "JaiRA's generated files". One root, one project.
 */
export const SHARED_SESSION = "shared";

export interface CreateTaskRequest {
  title: string;
  workflow: string;
  description?: string;
  labels?: string[];
  inputs?: Record<string, JsonValue>;
  /**
   * Inputs taken FROM A TASK (decision 0005 §2): per input name, the earlier task's output to read.
   * Resolved at creation when that task has completed — the value is checked against nothing here;
   * the run's own slot validation is the judge — and recorded `bound` with where it came from. A
   * source still on its way makes the new task HOLD for it (`dependsOn`), and the value is read when
   * the task starts.
   */
  sources?: Record<string, TaskOutputRef>;
  /**
   * How the typed `inputs` were settled. Absent ⇒ `asked`: a person filled in a form. A conversation
   * creating a task on somebody's behalf says `inferred`, per input, with how sure it was.
   */
  provenance?: Record<string, InputProvenance>;
  branch?: string;
  /** Where the task is recorded. See {@link ProjectRef}. */
  project?: ProjectRef;
  /**
   * The Chat view is starting it: the task is a CONVERSATION (decision 0021), whatever workflow it
   * runs — recorded as `startedBy: { by: "chat" }`.
   */
  conversation?: true;
}

export interface StartTaskRequest {
  taskId: string;
  /** Scripted interactive answers, keyed by function name — the headless/demo
   *  path. Absent ⇒ the renderer answers interactive states live. */
  interactions?: Record<string, JsonValue[]>;
  /** Scripted prompt rules (the `--fake` surface), for demos and tests. */
  fake?: JsonValue;
  /**
   * Which project holds the task. See {@link ProjectRef}.
   *
   * It also decides whose config and credentials govern the run — a system run resolves the shared
   * root's models and the shared root's `.env`, which is the correct pairing for a workflow that
   * belongs to the machine rather than to a checkout.
   */
  project?: ProjectRef;
  /**
   * Per-run settings for the state this run STARTS at — what the composer picked before there was a
   * conversation to pick them in.
   *
   * The first message of a conversation is the run (see `chatWorkflow.ts`), so without this the one
   * message that decides what the whole thread inherits would be the only one sent under the file's
   * settings alone, beneath a composer showing controls it did not obey.
   *
   * Applied by SYNTHESIZING the bundle: the root state's operation and environment are rewritten and
   * the result is pinned as this run's snapshot, so the record says what actually ran rather than
   * what was on disk. The authored file is never touched. Ignored — deliberately, rather than
   * applied somewhere else — when the root state has no prompt operation of its own to rewrite.
   */
  overrides?: ChatSettings;
  /**
   * Where the person asked for it to run — a machine or one workspace (decision 0013 §5). Absent:
   * anywhere. A choice with no room makes the task WAIT for that choice; it never starts elsewhere.
   */
  runOn?: RunTarget;
  /**
   * How it was placed — set by the engine that placed it, for the engine that starts it to write into
   * the task's journal. Never sent by a window.
   */
  placed?: PlacementNote;
}

/**
 * A pending per-command approval (DESIGN §10.2).
 *
 * Deliberately distinct from {@link PendingInteraction}: a workflow gate is an
 * authored UI state, while this is provider-initiated and unpredictable — policy
 * escalated a tool call. They share the inbox, not the mechanism.
 */
export interface PendingApproval {
  requestId: string;
  tool: string;
  /** The command line, when the tool takes one. */
  command?: string;
  /** Why policy escalated. */
  reason?: string;
  /**
   * A shell line as the requests it is made of (decision 0007 §4): per part its span in
   * {@link command}, the span of the words that matched, its subject, its path or url, its verdict
   * and the permission set entry that decided it. Absent for a tool that takes no command line.
   */
  parts?: CommandApproval;
  /**
   * The permission set that judged the line, and where a remembered answer could be WRITTEN — what the
   * answer menu's "add to the permission set" offers. Absent when no permission set judged the call.
   */
  permissionSet?: ApprovalPermissionSet;
  /**
   * The STACK the call was judged under, NEWEST first (decision 0023 §2.6, §4.4) — what the dialog's
   * "Add to [layer ⌄]" lists: each layer with where it lives and where a line for it can be written.
   * Absent when the call was judged by no stack (a state lowered before stacks, the built-ins alone).
   */
  layers?: ApprovalLayer[];
  /** The project's own permission functions — what a row of the card can be handed to, beside auto. */
  functions?: string[];
  /**
   * The layer "Add to" starts on (§2.8): this project's newest standing layer for the bucket, else the
   * set that asked, else the newest layer that can be written. Absent when none can.
   */
  defaultLayer?: string;
  input: Record<string, JsonValue>;
  taskId?: string;
  /** The workflow instance whose operation asked — what a run view draws the prompt under. */
  instanceId?: string;
  /**
   * The permission FUNCTION that asked, when one put the call to you (`smart`, unsure) — absent when
   * the policy asked. Its answer reaches this call alone: what a function remembers is its own.
   */
  asker?: string;
  /**
   * Found in the RECORD rather than asked by a running agent: the conversation was cut off — the app
   * closed — while it waited on this. Answering it writes the answer beside it and continues the cut
   * call (the person, 2026-10-21: "permissions and permission requests should persist across restarts").
   */
  recovered?: true;
  /**
   * The project whose database holds {@link taskId} — the session this request parked in.
   *
   * Required, not optional, because the inbox is ALREADY cross-project: `pendingApprovals()`
   * flat-maps every open session, so a strip row carrying a bare task id resolves it against
   * whichever project happens to be focused and answers "unknown task" — or worse, names a
   * different task that happens to share the rowid. See SHELL.md §2.4.
   */
  project: ProjectRef;
  at: number;
}

/** One layer an answer can be written into — see {@link ApprovalPermissionSet}. */
export interface ApprovalPermissionSetTarget {
  /** Any of the settings' six layers (decision 0023, amended 2026-11-18). */
  layer: WritableSetLayer;
  /** The file, as a person reads it: `.jaira/permission-sets/ask-first.json`, `~/.jaira/permission-sets/…`. */
  file: string;
  /**
   * Set when this layer does not hold the permission set yet: the write CREATES an override here that keeps
   * following the named lower layer's file (`$SYSTEM/permission-sets/ask-first`).
   */
  follows?: string;
  /** A nearer layer holds its own copy that does not follow this one, so a line written here is not read in this project. */
  shadowed?: true;
}

/** The permission set behind a command approval (decision 0007 §4). */
export interface ApprovalPermissionSet {
  /** `<bucket>/<name>` — `feature/implementation/writes-asking`. Absent for a map with no file. */
  id?: string;
  /** The layers a line can be written into, nearest first. Empty ⇒ {@link unwritable} says why. */
  targets: ApprovalPermissionSetTarget[];
  /** Why nothing can be written, as a sentence the menu shows. */
  unwritable?: string;
}

/** One layer of the stack an approval lists for "Add to" (decision 0023 §4.4). */
export interface ApprovalLayer {
  /** As the parts' rows name it: `ask-first`, `app/build`, `inline`, `runtime`, `tools`. */
  id: string;
  /** Where it lives — `built in`, `global`, `project`, `runtime`, `this conversation`, `this state`. */
  scope: PermissionSetScope;
  /** The files a line for this layer can be written into, nearest first. Empty ⇒ {@link unwritable} says why. */
  targets: ApprovalPermissionSetTarget[];
  unwritable?: string;
  /**
   * Writing it changes that set for EVERYONE who uses it (§2.8): a set that ships, which is written as
   * a project or shared copy every conversation and state naming it then reads. The menu says so.
   */
  everyone?: true;
}

/** How long an approval answer applies (upstream's PermissionScope). */
export type ApprovalScope = "once" | "session" | "workflow-run" | "always";

/** What a person said a command does with its files, and where to keep it. */
export interface DescribeCommandRequest {
  project?: ProjectRef;
  /** The conversation: whose word it is for `conversation`, and whose waiting calls are judged again. */
  taskId: string;
  command: string;
  description: CommandDescription | null;
  reach: DescriptionReach;
}

export interface SubmitApprovalRequest {
  requestId: string;
  /** `continue`: a row was handed to a permission function, which is asked now (see {@link answers}). */
  decision: "allow" | "deny" | "continue";
  /** Defaults to `once` — the narrowest answer. */
  scope?: ApprovalScope;
  /**
   * "For this run", for a shell line: the widths chosen for its asking PARTS — one of each part's
   * `widths` (`"git commit"`, or `"git"`). `[]` takes each part's narrowest. It is the parts that are
   * remembered, never the line, so `scope` is not also applied. Writing the entry into a permission set
   * file ("add to the permission set") is a separate act.
   */
  remember?: string[];
  /**
   * "Add to the permission set": write the asking parts, at the widths {@link remember} names, into the
   * permission set file that asked, in this layer — then answer, remembering them for the run as well (a
   * started task reads its pinned snapshot, so the file alone would not stop this run asking). A
   * write that fails refuses the submit and leaves the request parked. Any of the settings' six layers
   * (`ApprovalPermissionSetTarget.layer`).
   */
  addTo?: WritableSetLayer;
  /**
   * WHERE the answer holds (decision 0023 §3.8, §4.4): one of the asking parts' `where.widths` places
   * (`packages`, `$PROJECT`, `claude/**`, `**`). "For this run" keeps it at that place; "Add to" writes
   * it as a place on the line (`"npm run build": { "packages": "deny" }`), merged into what the line
   * says already. Absent: at the widths, everywhere — a plain line.
   */
  place?: string;
  /**
   * WHICH layer of the stack "Add to" writes into (§2.8), by its id from {@link PendingApproval.layers}
   * (`app/build`). Absent: the set that asked (`CommandApproval.permissionSet`). `addTo` is still which
   * scope's FILE of it is written — one of the settings' six layers.
   */
  layer?: string;
  /**
   * The ROWS answered one by one (decision 0023 ruling 7, §4.4): per asking part, allow or deny at its
   * own width, place and reach — every part that asks, since Continue answers the ones left with its
   * own choice. When present, `remember`, `addTo`, `place` and `layer` are not read, and `decision`
   * must be what the rows come to (`partAnswersDecision`): `allow` only when every part that asks is
   * allowed. A denied row refuses the call and the other rows' answers are still kept. Every write is
   * made before the call is answered, so a write that fails leaves the question parked.
   */
  answers?: PartAnswer[];
}

/**
 * Which stack a set-browser read is about (decision 0023 §4.1): the composer's settings as they stand
 * (`ChatSettings.permissionSet`, `layers` and the tools layer's lines), else the conversation `taskId`
 * keeps (`TaskMeta.chatSettings`). `taskId` also brings in that task's runtime layer.
 */
export interface PermissionSetTreeRequest {
  project?: ProjectRef;
  taskId?: string;
  permissionSet?: Record<string, unknown>;
}

/** Save a stack as a set FILE (§7.4): `{ "layers": [ … ], …the tools layer's own lines }`, in a writable scope. */
export interface SavePermissionStackRequest {
  project?: ProjectRef;
  /** Any of the settings' six layers (decision 0023, amended 2026-11-18). */
  layer: WritableSetLayer;
  bucket: string;
  name: string;
  /** The stack, as `ChatSettings.permissionSet` holds it — `layers` oldest first, and the tools layer's own lines. */
  permissionSet: Record<string, unknown>;
}

/** One choice a {@link PendingQuestion}'s question offers. */
export interface QuestionOption {
  label: string;
  /** What choosing this means — trade-offs, implications. */
  description?: string;
}

/** One question a running agent asked. */
export interface AgentQuestion {
  /** The complete question, e.g. "Which library should we use?" */
  question: string;
  /** Short chip label (e.g. "Library"). */
  header?: string;
  options: QuestionOption[];
  /** True ⇒ several options may be chosen; the answer is then a list of labels. */
  multiSelect?: boolean;
}

/**
 * A pending mid-run QUESTION (`AskUserQuestion`) — the third kind of inbox item.
 *
 * Distinct from {@link PendingApproval} the way that is distinct from {@link PendingInteraction}:
 * an approval authorizes a tool call, where here the call IS the question and the human's answer is
 * its payload. Routing questions through the approval channel asked the person to approve being
 * asked, and never showed them the question.
 */
export interface PendingQuestion {
  requestId: string;
  questions: AgentQuestion[];
  taskId?: string;
  /** The workflow instance whose agent asked — stamped by the engine on the request. */
  instanceId?: string;
  /** The asking `AskUserQuestion` call's own id, when the agent's transport reported it. */
  toolCallId?: string;
  /** Found in the record, not asked live — see {@link PendingApproval.recovered}. */
  recovered?: true;
  /** Where {@link taskId} is recorded. Same reason as {@link PendingApproval.project}. */
  project: ProjectRef;
  at: number;
}

/**
 * An agent's questions as the ONE shape the renderer draws (decision 0002).
 *
 * The mirror of `choicesOfConfig`: same destination, different origin. Every agent question carries
 * an "Other" field, and it is `instead` — the text the person types REPLACES the option they
 * picked, which is what the wire expects and what makes it unlike a gate's `comments`.
 *
 * `value` is the option's LABEL rather than an id, because a label is what travels back as the
 * tool's input. An agent's options are its own words, and there is no declared enum behind them.
 */
export function choicesOfQuestions(questions: readonly AgentQuestion[]): Choice[] {
  return questions.map((q) => {
    const choice: Choice = {
      question: q.question,
      options: q.options.map((o) => ({
        value: o.label,
        ...(o.description === undefined ? {} : { description: o.description }),
      })),
      freeText: { label: "Other", placeholder: "Type your own answer…", role: "instead" },
    };
    if (q.header !== undefined && q.header.length > 0) choice.header = q.header;
    if (q.multiSelect === true) choice.multiple = true;
    return choice;
  });
}

export interface SubmitQuestionRequest {
  requestId: string;
  /**
   * Question text → the chosen option label(s), or free text. A multi-select answers with a list.
   * Absent ⇒ DISMISSED: the agent is told to use its own judgment and continue.
   */
  answers?: Record<string, string | string[]>;
}

/** Answer to a pending interactive request (DESIGN §7.1). */
/**
 * A transition waiting on a gesture, as the renderer sees it.
 *
 * The hub's own request plus the project it parked in — the same shape every other pending thing in
 * this file takes, and for the same reason: a request id is only unique because one generator mints
 * them all, and the reader still has to know whose board it belongs on.
 */
export interface PendingUserEvent extends UserEventRequest {
  project: ProjectRef;
}

export interface SubmitInteractionRequest {
  requestId: string;
  value: JsonValue;
}

// The built-in that asks a UI function for an answer, and the component one names (decision 0035): hw-ui's.
export { GET_UI_SUBMIT_VALUE, uiComponentNameOf } from "@declarative-ai/hw-ui";

/** What a task's snapshot says of one UI function (decision 0035): `ui:functions`. */
export interface UiFunctionInfo {
  /** The export the component is: `default`, or its name. */
  exportName: string;
  /** JSON Schema of the props a workflow hands it. */
  props: Record<string, JsonValue>;
  /** JSON Schema of what it answers through `onSubmit`; absent when it cannot be asked. */
  answer?: Record<string, JsonValue>;
}

/** A UI function's frozen code (decision 0035): `ui:module`. */
export interface UiModuleCode {
  /** CommonJS: `exports.<exportName>` is the component. */
  code: string;
  exportName: string;
  /** The approved source's hash — what a window caches the evaluated module under. */
  hash: string;
}

/** A pending interactive request the renderer must render. */
export interface PendingInteraction {
  requestId: string;
  taskId: string;
  /**
   * The gate is another machine's, read from this machine's copy while that machine is offline
   * (decision 0013 §7): an answer given here waits in the outbox until it reconnects.
   */
  offline?: { machine: string };
  /** Answered here and waiting for {@link offline}'s machine — what was chosen, and how to take it back. */
  queued?: { outboxId: string; value: unknown };
  /** Where {@link taskId} is recorded. Same reason as {@link PendingApproval.project}. */
  project: ProjectRef;
  /**
   * The task this request is ABOUT, when that is a different task than the one that parked it.
   *
   * A changeset review runs as its own task in JaiRA's project (see `changeset:review`), but the
   * thing being reviewed is another task's worktree — and the conversation view of THAT task is
   * where §8.1 says the reviewer should live. This is the join that lets it: absent means the
   * request is about the task that parked it, which is every other component.
   */
  about?: string;
  /**
   * The project whose ANCHORS this request's file reads resolve against — what a renderer passes
   * back as `uri:read`'s `project`.
   *
   * Deliberately NOT {@link project}, which is the project the request was parked in: for a
   * changeset review those are always different. A review runs in JaiRA's own project, and the
   * files it is about live in the reviewed task's project (a worktree review) or in the layer root
   * the proposal targets (a sync review). Without the stamp the reviewer read `$WORKTREE`, `$JAIRA`
   * and `$PROJECT` against whatever happened to be FOCUSED — another project's files when one was
   * open, and `no project is open` when none was.
   *
   * Absent ⇒ {@link project}, which is right for every request parked by a run of that project's
   * own workflow. Named for `ProjectSession.subjectProject`, the map it is stamped from.
   */
  subjectProject?: string;
  /** The registered function name — `choose_option`, `review_artifact`, … */
  component: string;
  /**
   * The agent's tool call that asked, when a tool asks mid-call (`git_push`'s publish question): the
   * `toolu_…` its row in the conversation — or in a subagent's — carries, where the question is drawn
   * and where the waiting pill goes. Absent: a state's own question, drawn at its program call. Live
   * only — a gate read back after a restart has lost its call, and is drawn under the thread instead.
   */
  callId?: string;
  /** Resolved inputs, including the state's authored `config` surface. */
  inputs: Record<string, JsonValue>;
  /** The parsed component contract, normalized in main so the renderer does not
   *  re-derive it. Absent for a function that is not a built-in component. */
  config?: ComponentConfig;
  /** Set instead of `config` when the state's authored config is malformed, so the
   *  UI can show the authoring error rather than an empty dialog. */
  configError?: string;
  /**
   * {@link component} is a UI function (decision 0035) asked with `get_ui_submit_value`: the window
   * draws that component from the task's snapshot (`ui:module`) with {@link inputs} as its props and
   * an `onSubmit` that answers this request.
   */
  ui?: true;
  /**
   * Nothing is blocked on this answer right now — giving one CONTINUES the task rather than
   * unblocking it.
   *
   * A gate outlives the process that parked it (`pending_interactions`), so a question asked before
   * the app was closed is still being asked after it reopens. The engine that was waiting is not:
   * answering seeds the reply and resumes the run, which replays what it already did and picks the
   * answer up at the state it stopped in. Absent ⇒ a live park, with a run blocked on it.
   *
   * The renderer needs this only to say the true thing on the button. It is not a second way to
   * answer — both go through `interaction:submit` with a value.
   */
  resumes?: boolean;
  /**
   * A MOVE's question (decision 0005, the rulings of 2026-09-22): the host parked it in the task's
   * conversation because the move lacks inputs, and answering it takes the move. No run is blocked on it.
   */
  moves?: true;
}

/**
 * A prune request (SPEC §13). `apply` is the destructive form; without it the
 * response is a plan, which is what the UI shows before asking.
 */
export interface PruneRequest {
  /** Only prune tasks whose machine ended more than this many days ago. Default 0 (any age). */
  olderThanDays?: number;
  apply?: boolean;
}

// --- configuration, executors and workflow authoring -------------------------

/**
 * The configuration layers a person writes, as the settings UI addresses them — weakest first in
 * {@link CONFIG_LAYERS}. Settings names one by a path of up to three parts (a project, a machine, Just
 * you; a part left out means "all"), and each path that makes a layer is one of these:
 *
 *  - `base` — no part: Shared, `<base>/settings.json`, under every project on every machine.
 *  - `project` — a project: its committed `.jaira/settings.json`.
 *  - `machine` — a machine: that machine's own `<base>/machine-settings.json`, never synced.
 *  - `projectMachine` — a project on one machine: that workspace's `.jaira/settings.local.json`,
 *    ignored by git.
 *  - `you` — Just you: `<base>/personal-settings.json`, synced to the person's machines.
 *  - `projectYou` — the person's settings for one project: `<base>/projects/<key>/personal-settings.json`,
 *    keyed by the project's repository identity.
 *
 * The order is least to most specific, compared person first, then machine, then project — so Just
 * you is more specific than a project on a machine. A machine together with Just you makes no layer:
 * the machines are the person's own. Every write names its layer explicitly — there is no "current"
 * layer — because "did I just change this project, every project, or only what I see?" is precisely the
 * question a settings screen must never leave ambiguous.
 */
export type ConfigLayer = "base" | "project" | "machine" | "projectMachine" | "you" | "projectYou";

/** See `files:hiddenReport`. */
export interface HiddenReportRequest {
  project?: ProjectRef;
  /** A rule to preview, appended after every other. */
  extra?: string;
  /** Whose the previewed rule would be. Absent: the project's with one open, else the shared root's. */
  layer?: ConfigLayer;
}

/**
 * The layers in the order they are merged, weakest first: Shared, the project, this machine, the
 * project on this machine, you, and you in the project.
 */
export const CONFIG_LAYERS: readonly ConfigLayer[] = ["base", "project", "machine", "projectMachine", "you", "projectYou"];

/** Every layer as authored, plus what they add up to. */
export interface ConfigView {
  /** The raw document of each layer, or null when that layer has no file. */
  base: JsonValue | null;
  project: JsonValue | null;
  /**
   * What JaiRA ships — `$SYSTEM/settings.json`, the layer under every other (decision 0006). Read-only:
   * no {@link ConfigLayer} names it, and editing a value it holds writes that value into the layer being
   * edited. Here so a screen can say which values are the built-in ones.
   */
  system: JsonValue | null;
  /** `personal-settings.json` — the same schema as `settings.json`, read after the machine's and the project's. */
  you: JsonValue | null;
  /**
   * This machine's own (`machine-settings.json`), the project's on this machine (`.jaira/settings.local.json`)
   * and the person's for the project (`projects/<key>/personal-settings.json`). Absent from an engine
   * that predates them, which cannot write them either — see {@link machineFile}.
   */
  machine: JsonValue | null;
  projectMachine: JsonValue | null;
  projectYou: JsonValue | null;
  /** Every layer merged, weakest first (built in, then {@link CONFIG_LAYERS}), parsed and defaulted — what a run would actually use. */
  effective: JsonValue;
  /** Where each layer's file lives, so the UI can show the path it is editing. Empty for a layer with no file here (no project). */
  baseFile: string;
  projectFile: string;
  youFile: string;
  /** Absent from an engine that predates the machine's own layers: it would write them into the wrong file. */
  machineFile?: string;
  projectMachineFile?: string;
  projectYouFile?: string;
  /** The machine this view was read on (its id), when the engine says. */
  machineId?: string;
  /** The shared root itself, for the "where does this come from" line. */
  baseDir: string;
}

export interface WriteConfigRequest {
  layer: ConfigLayer;
  /**
   * WHICH project, for the three layers of one project — see {@link ReadWorkflowRequest.project}. For
   * the others it is which project's view the answer is read back for; {@link SHARED_SESSION} reads it
   * for none.
   */
  project?: ProjectRef;
  /** Another machine's id: the write is that machine's, forwarded to it (`Federation.route`). */
  machine?: string;
  /** The whole document for that layer. Parsed and validated before it is written. */
  config: JsonValue;
}

/** Read one workflow state file, as text, from a named layer. */
export interface ReadWorkflowRequest {
  stateId: string;
  layer: WorkflowLayer;
  /**
   * WHICH project, when {@link layer} is one of a project's — `project`, `projectMachine`, `projectYou`.
   * See {@link ProjectRef}.
   *
   * A layer is not a project: `project` says which of the roots an address is in, and the window holds
   * several projects at once (SHELL.md §2.2), so the pair is what identifies a file. Absent is only
   * valid for a layer that is no project's — Shared, this machine, Just you, what ships — each of which
   * has one root on a machine.
   */
  project?: ProjectRef;
  /** Another machine's id: its file, read there (`Federation.route`) — Settings' path naming that machine. */
  machine?: string;
  /**
   * Read a workflow SCRIPT as the state document it compiles to rather than as its code — what a
   * state's Configuration shows ({@link WorkflowSource.script}). A state file reads the same either way.
   */
  compiled?: boolean;
}

export interface WorkflowSource {
  stateId: string;
  layer: WorkflowLayer;
  /** WHICH project — see {@link ReadWorkflowRequest.project}. */
  project?: ProjectRef;
  /** Absolute path of the file, for display. */
  file: string;
  /** The file as it stands, or an empty string when it does not exist yet. */
  text: string;
  /** False when nothing is at this path yet — a write would create it. */
  exists: boolean;
  /** How this state stands against what ships — see {@link BuiltInStanding}. */
  builtIn?: BuiltInStanding;
  /**
   * Present when the state is a workflow SCRIPT (decision 0029 §2): `file` is its code, and {@link text}
   * is not the file but the state document the script compiles to for the state it is — what its
   * Configuration shows, as a reading, since a form cannot write back into code. `error` says why there
   * is no document when the script does not compile ({@link text} is then empty).
   */
  script?: { error?: string };
}

/**
 * How one state file stands against the built-in layer (decision 0006).
 *
 * Present only where the layer is involved: on a shipped file itself, and on a person's file whose
 * state id JaiRA also ships. Absent everywhere else, which is almost every file, so a surface that
 * reads it needs no second test for "is this about a built-in at all".
 */
export interface BuiltInStanding {
  /**
   * Every layer holding a file for this state id, in search order — so the first is the one that
   * loads. What decides which "Override…" an editor may still offer: a layer already listed has its
   * copy, and copying over it is refused.
   */
  layers: WorkflowLayer[];
}

/**
 * One state as a RUN had it — see `effectiveState` in `@jaira/persistence`.
 *
 * Two things a `WorkflowSource` alone cannot say, which is why this exists beside it.
 *
 * WHICH COPY. A run pins its workflow (DESIGN §5.3), so the state it executed lives in that
 * snapshot and the state on disk is whatever it has been edited into since. {@link from} says which
 * of the two came back, and a reader of a week-old failure needs that stated rather than assumed.
 *
 * WHAT WENT THROUGH IT. A binding says where a value comes from; {@link values} is what came, this
 * once. The form has always shown the first and never the second.
 */
export interface EffectiveState {
  stateId: string;
  /**
   * Whether the document below is still the one that RAN.
   *
   *  - `pinned` — the run's snapshot is the workflow as it stands, so this file is what executed.
   *  - `moved` — the workflow has changed since; this is the file as it is now, and the run's copy
   *    of it is gone. A snapshot keeps the LOWERED states, which no form can draw (see
   *    `effectiveState`), so there is no third document to offer.
   *  - `disk` — no run was named, and the question does not arise.
   */
  from: "pinned" | "moved" | "disk";
  /** The snapshot the run pinned, when there was a run. */
  snapshotHash?: string;
  /** The workflow root whose closure contains it, when one does. */
  rootId?: string;
  /**
   * The state's own document, as that copy holds it — what the editor renders.
   *
   * Absent when the bundle has no such state: renamed, or belonging to another root. That is an
   * answer, and a caller should say so rather than draw an empty form.
   */
  source?: WorkflowSource;
  /**
   * What ONE execution of it recorded. Absent when the caller named no run.
   *
   * Nothing here is derived: each field is a value the journal or the operation record already
   * holds. A published output whose binding is an expression over children is deliberately NOT
   * evaluated — that is the engine's job, and a panel guessing at it would be inventing a fact.
   */
  values?: EffectiveStateValues;
}

/** One journal event as `task:events` hands it: its place, when it was written, and the event, trimmed. */
export interface RunEventRow {
  seq: number;
  at: number;
  event: { type: string; instanceId?: string; stateId?: string; childKey?: string; parentInstanceId?: string; inputs?: Record<string, JsonValue>; value?: JsonValue; to?: string; outcome?: string };
}

/** The values behind one execution's bindings — see {@link EffectiveState.values}. */
export interface EffectiveStateValues {
  /** Which execution these are. A loop runs one state several times, and each pass had its own. */
  instanceId: string;
  /** The inputs the engine resolved on the way in, by slot name (`instance.entered`). */
  inputs?: Record<string, JsonValue>;
  /** What the operation returned, when it completed — the record's own result. */
  output?: JsonValue;
  /** Each child's recorded inputs, by the key this state mounted it under. */
  children?: Record<string, Record<string, JsonValue>>;
}

export interface WriteWorkflowRequest {
  stateId: string;
  layer: WorkflowLayer;
  /** WHICH project — see {@link ReadWorkflowRequest.project}. */
  project?: ProjectRef;
  /** Another machine's id — see {@link ReadWorkflowRequest.machine}. */
  machine?: string;
  /** The full file contents. Must parse as JSON; the workflow is re-linted after the write. */
  text: string;
  /**
   * `text` is a state's configuration as a form left it — what `ReadWorkflowRequest.compiled` read. For
   * a workflow SCRIPT it is written into the code (`scriptWithEdits`): the label, the description and
   * the inputs' defaults, and an edit to anything else is refused. A state file takes it as it is.
   */
  compiled?: boolean;
}

/**
 * Switch a state off, or back on (decision 0021) — the `disabled` field in its file in `layer`, or a
 * file there that follows the nearest one below. See `AppService.setWorkflowDisabled`.
 */
export interface SetWorkflowDisabledRequest {
  stateId: string;
  layer: WorkflowLayer;
  /** WHICH project — see {@link ReadWorkflowRequest.project}. */
  project?: ProjectRef;
  disabled: boolean;
}

/**
 * Put a state at a new id, a new layer, or both.
 *
 * One request rather than three, because rename, duplicate and "override here" are the same file
 * operation with different arguments — and writing them separately is how the containment check
 * ends up implemented three times and wrong in one of them.
 */
export interface MoveWorkflowRequest {
  stateId: string;
  layer: WorkflowLayer;
  /** WHICH project — see {@link ReadWorkflowRequest.project}. */
  project?: ProjectRef;
  /** The id it ends up at. Equal to `stateId` when only the layer changes — that is an override. */
  to: string;
  /** The layer it lands in. Equal to `layer` for a plain rename. */
  toLayer: WorkflowLayer;
  /** Leave the original in place: duplicate and override, rather than rename. */
  copy?: boolean;
  /**
   * Proceed even though other states reference this one.
   *
   * A rename changes the id every referrer names, so it breaks them. The default refuses and
   * reports who, which is the only point at which that is cheap to fix.
   */
  force?: boolean;
}

/**
 * Create a plain file or a directory anywhere under a layer root.
 *
 * Separate from {@link WriteWorkflowRequest} because it is addressed by PATH, not by state id — a
 * prompt, a skill's `prompt.md`, an empty folder. That means its own containment check: the root here
 * is the whole layer (`.jaira/`), not just `workflows/`.
 */
export interface CreateFileRequest {
  layer: WorkflowLayer;
  /** WHICH project — see {@link ReadWorkflowRequest.project}. */
  project?: ProjectRef;
  /** Relative to the layer root, forward slashes. */
  path: string;
  kind: "file" | "directory";
  /** Initial contents for a file. Ignored for a directory. */
  text?: string;
}

/**
 * Rename or move a file or a directory within a layer root.
 *
 * The path-addressed twin of {@link MoveWorkflowRequest}, for everything in the tree that is not a
 * state: a prompt, a skill directory, a folder full of states. It is not folded into that request
 * because the two address different things — a state id is not a path, and a directory has no id at
 * all — but it carries the same `force`, because renaming a directory under `workflows/` changes the
 * id of every state inside it and breaks the same referrers a state rename would.
 */
export interface RenameFileRequest {
  layer: WorkflowLayer;
  /** WHICH project — see {@link ReadWorkflowRequest.project}. */
  project?: ProjectRef;
  /** Relative to the layer root, forward slashes. */
  path: string;
  /** Where it ends up, relative to the same layer root. Directories on the way are created. */
  to: string;
  /** Proceed even though states outside the moved set name states inside it. */
  force?: boolean;
}

/**
 * Check a hand-edited document against one of the registered schemas.
 *
 * Validation is a main-process job because ajv is: `@declarative-ai/validate` is the only package in
 * the workspace carrying it, and nothing the renderer imports is allowed to pull it in. Sending the
 * text rather than the parsed value is deliberate too — the parse error and the schema errors are
 * one answer to one question ("is what I have typed acceptable yet?"), and splitting them across two
 * round-trips is how they end up disagreeing about which revision they describe.
 */
export interface ValidateSchemaRequest {
  /** A {@link SchemaEntry} id. Unknown ids are an error rather than a silent pass. */
  schemaId: string;
  text: string;
  /** The syntax `text` is written in. Absent ⇒ JSON. */
  format?: SchemaFormat;
}

export interface ValidateSchemaResult {
  schemaId: string;
  /** Set when the text does not parse in the schema's syntax (JSON, or YAML) — no schema errors are reported in that case. */
  parseError?: string;
  violations: SchemaViolation[];
}

/**
 * Check VALUES against schemas a form is drawn from — a state's input slots, a gate's fields.
 *
 * The sibling of `schema:validate`, for the other question: not "is this document a state" but "would
 * the run accept this value". So it answers with the same validator configuration the run itself
 * uses (ajv, `allErrors`, `strict: false` — `@declarative-ai/validate`'s), and a form built on it
 * cannot refuse what the run would take or take what the run would refuse. The errors come back
 * whole rather than collapsed to one string, because a form puts each one under the field it names.
 *
 * Batched, because a Run form is one check per slot: a slot's schema is its own document (a local
 * `$ref` in it points into THAT schema), so slots cannot be folded into one object schema and checked
 * as one.
 */
export interface SchemaCheckRequest {
  checks: SchemaCheckItem[];
}

export interface SchemaCheckItem {
  /** The caller's name for this check — a slot name — echoed on its result. */
  key: string;
  schema: JsonValue;
  value: JsonValue;
}

/** One complaint, exactly as ajv reports it. */
export interface SchemaCheckError {
  instancePath: string;
  schemaPath: string;
  keyword: string;
  params: Record<string, JsonValue>;
  message?: string;
}

export interface SchemaCheckResult {
  key: string;
  ok: boolean;
  errors: SchemaCheckError[];
  /** The schema itself could not be compiled — an external `$ref`, an unknown meta-schema. The run would throw on it too. */
  compileError?: string;
}

export interface SchemaCheckResponse {
  results: SchemaCheckResult[];
}

/**
 * Which schema a document already satisfies, so opening a file selects it (DESIGN §11.1).
 *
 * The picker was a menu you had to know the answer to. Every schema in it is `additionalProperties:
 * false`, so satisfying one is a real signal and not a coincidence — an arbitrary JSON file matches
 * nothing, and the answer is `null`.
 *
 * Only ever a SUGGESTION: it fills the picker when the file is first opened, and any explicit choice
 * (including "none") wins from then on. A guess that silently overrode what someone picked would be
 * worse than no guess.
 */
/** What a file is, to the detector: its text, and where it lives when it lives somewhere. */
export interface DetectSchemaRequest {
  text: string;
  /** The syntax `text` is written in. Absent ⇒ JSON. */
  format?: SchemaFormat;
  /**
   * The file's path, when the text is a file's. Its NAME is asked first — a `package.json` is one
   * because of what it is called (`SchemaEntry.files`) — and only a file no name claims is read for
   * its content.
   */
  path?: string;
}

export interface DetectSchemaResult {
  /** The best match, or null when the document satisfies none of them. */
  schemaId: string | null;
  /** Every schema the document satisfies, best first — for a caller that wants to say "or…". */
  candidates: string[];
}

/** Read any file under a layer root as text, addressed by path. */
export interface ReadFileRequest {
  layer: WorkflowLayer;
  /** WHICH project — see {@link ReadWorkflowRequest.project}. */
  project?: ProjectRef;
  /** Relative to the layer root, forward slashes. */
  path: string;
}

/**
 * A file a link in a conversation names (`[foo.ts](src/foo.ts:42)`), read where the link means it: in
 * the worktree of the task whose conversation holds it, else in the project's checkout. An absolute
 * path is read only inside one of those two; anything else is refused, so a link cannot read the
 * machine.
 */
export interface ReadLinkedFileRequest {
  project?: ProjectRef;
  /** The task whose conversation holds the link: a relative path is read in its worktree, when it has one. */
  taskId?: string;
  /** As the link spells it, forward slashes: relative to that folder, or absolute inside it. */
  path: string;
}

/** A linked file, read: `text` null when it is not text (or is too large to show). */
export interface LinkedFile {
  /** As asked for. */
  path: string;
  /** Where it was read: absolute, the platform's own spelling. */
  file: string;
  /** The folder a relative path was read in. */
  root: string;
  mime: string;
  exists: boolean;
  text: string | null;
  /** Why `text` is null, when it is not because the file is missing. */
  reason?: string;
}

/**
 * WHICH file, and which tree to read it in — the address half of a check.
 *
 * Its own type because two channels take exactly this and nothing more: the check, and the release
 * that withdraws its buffer. An address spelled twice is an address that eventually differs in one
 * of the two places.
 */
export interface CheckTarget {
  layer: WorkflowLayer;
  /** WHICH project — see {@link ReadWorkflowRequest.project}. */
  project?: ProjectRef;
  /** Relative to the layer root, forward slashes — addressed exactly as {@link ReadFileRequest}. */
  path: string;
  /**
   * Resolve `path` inside THIS task's worktree rather than in the checkout — what a review is about.
   *
   * An agent's work lives in a worktree, and a worktree is a whole tree: its own `tsconfig.json`,
   * its own `node_modules` junction, its own copy of every sibling the file imports. So a review's
   * proposed side is checked THERE, against the program it would actually be compiled in, rather
   * than against the checkout — where the same path holds the version the agent started from.
   *
   * REFUSED rather than fallen back on when the task has no worktree. A fallback would answer about
   * the checkout's copy of the file, which is a different text that would look like an answer.
   */
  taskId?: string;
}

/**
 * Type-check one file against the REAL project it lives in.
 *
 * The editor already had diagnostics: Monaco ships a TypeScript service in a web worker, and it is
 * the reason a `.ts` file in the Files view was underlined. What it could not do is read a disk. Its
 * program held exactly one file — the one on screen — so every import resolved to nothing, and the
 * squiggle it drew under `./main/service` said the module could not be found and suggested changing
 * `moduleResolution`. The file compiles. The advice was wrong. Every other semantic complaint it
 * made rested on the same empty program and was wrong for the same reason.
 *
 * So the check moves to where the project is. Main holds a real `ts.LanguageService` rooted at the
 * `tsconfig.json` that actually covers the file, with that config's `paths`, `lib`, `jsx` and the
 * checkout's `node_modules` — the same program `tsc` builds — and what comes back are the errors a
 * build would report. Nothing is sent that the renderer could have worked out for itself: syntax is
 * still Monaco's, because a parse needs no project and two parsers would draw every missing brace
 * twice.
 *
 * The BUFFER, not the file. `text` is what is on screen including unsaved edits, so the check
 * follows typing rather than trailing the last save — the rest of the program still comes off disk,
 * which is what makes a rename in another file show up here.
 */
export interface CheckFileRequest extends CheckTarget {
  /**
   * The file as the editor holds it, unsaved edits included. ABSENT means "whatever is on disk",
   * which is what a caller checking a file it is not editing wants.
   */
  text?: string;
  /**
   * Check against the tree as it was BEFORE these files changed, rather than as it stands.
   *
   * This is what makes a diff's left-hand side checkable. The right-hand side is on disk — a
   * worktree holds every changed file at its proposed content — so it is checked in the ordinary
   * way. The left-hand side is a git revision, and nothing anywhere holds a tree at that revision to
   * compile against.
   *
   * It does not need one. A base revision differs from the worktree in exactly the changed files, so
   * putting those files back is the whole difference: everything else is read off the disk it is
   * already on. Send the changeset's before-side here and the answer is the errors that were there
   * before anybody touched anything — which is what turns a red underline in a review from "the
   * agent broke this" into a question that has an answer.
   *
   * The cost is a second program, so this is worth sending only for the side that needs it.
   */
  baseline?: BaselineFile[];
}

/** Where a diagnostic is, in the 1-based line/column an editor counts in. */
export interface FileSpan {
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

/** One thing the compiler has to say about a file. */
export interface FileDiagnostic extends FileSpan {
  /** TypeScript's own severity. `error` is what fails a build. */
  severity: "error" | "warning" | "info";
  /** The TS error number — `2792` and the like, so a reader can look one up. */
  code: number;
  /** Flattened to one string, newline-separated: a chain reads as the paragraph it is. */
  message: string;
  /**
   * Set when the diagnostic is anchored in ANOTHER file — the "…is declared here" half of a chain.
   * Absolute, so the renderer can show where without resolving anything.
   */
  file?: string;
  /** The related spans TypeScript attached, if any — kept so a message that points somewhere can. */
  related?: (FileSpan & { file: string; message: string })[];
}

/**
 * Where a symbol is defined — what "Go to Definition" needs and could not have.
 *
 * Same cause as the wrong squiggles, one step further on. Monaco ships a definition provider backed
 * by its own in-browser TypeScript service, whose program is the single file on screen; a symbol
 * that comes from an import therefore resolves to nothing, and the menu item did nothing at all.
 * Anything defined in the same file worked, which is what made it read as broken rather than absent.
 *
 * Answered by the same `ts.LanguageService` that answers {@link CheckFileRequest} — the one with the
 * project's `paths`, its `node_modules` and its `@types` — so a definition is wherever a build would
 * say it is, including in another package of a monorepo or in a `.d.ts` that shipped with a
 * dependency.
 */
export interface DefineFileRequest extends CheckFileRequest {
  /** Where the caret is. 1-based, the way an editor counts and the way a diagnostic reports. */
  line: number;
  column: number;
}

/**
 * One place a symbol is defined.
 *
 * TypeScript answers with a LIST rather than a place, and the list is genuinely plural: an
 * overloaded function, a merged interface, a type and a value sharing a name. The renderer takes one
 * or offers the choice; nothing here decides for it.
 */
export interface FileLocation extends FileSpan {
  /** Absolute path of the file the definition is in — a NAME, and what a model URI is built from. */
  file: string;
  /**
   * How the Files view would address it, so the window can open it.
   *
   * Absent when the definition is outside the tree the request was rooted at — a dependency resolved
   * through a junction, a file in another checkout. The renderer then knows it cannot go there,
   * which is a better answer than navigating somewhere plausible and wrong.
   */
  at?: { layer: WorkflowLayer; project?: ProjectRef; path: string };
  /** What is defined, for a menu that has to offer several — `answer`, `AppService`. */
  name?: string;
}

export interface FileDefinitions {
  /** Empty when nothing is under the caret, or when what is there resolves nowhere. */
  definitions: FileLocation[];
  /** False for the same reasons {@link FileCheck.checked} is, and with the same meaning. */
  checked: boolean;
}

/**
 * Everywhere a symbol is used — "Find All References".
 *
 * The same question as {@link DefineFileRequest} asked in the other direction, and it needs the same
 * program for the same reason: a name is referenced from files that import it, and a service that
 * has read only the file on screen cannot know any of them.
 */
export interface FileReferences {
  references: FileLocation[];
  checked: boolean;
  /**
   * Set when the answer was cut short — see {@link REFERENCE_FILE_LIMIT}.
   *
   * A search that spans more files than the limit returns the files it did reach rather than a
   * partial one silently dressed as complete. Saying so is the difference between "used in eleven
   * places" and "used in at least eleven places".
   */
  truncated?: boolean;
}

/**
 * How many distinct FILES a reference search will answer for.
 *
 * A bound rather than a taste. Every file in the answer needs a text model in the renderer before
 * the references widget can preview it (Monaco can only resolve a model that already exists), so
 * the size of the answer is the size of a read, and a search for something like `invoke` across a
 * monorepo would be hundreds of them. Sixty file groups is already more than anyone reads in a
 * peek widget, and it is stated rather than silent — see {@link FileReferences.truncated}.
 */
export const REFERENCE_FILE_LIMIT = 60;

/**
 * What the compiler says a symbol IS — the hover.
 *
 * Monaco's own hover comes from its in-browser program, so over an imported name it said `any`, or
 * nothing at all. Which is worse than absent: a type is the one thing a hover exists to tell you,
 * and `any` is a specific and wrong answer.
 */
/**
 * The text of a file the PROGRAM holds — what a peek previews.
 *
 * Not a second `file:read`, and the difference is the whole reason it exists. `file:read` is
 * addressed by layer and path and is contained to a tree root, which is right for a file the person
 * opened and wrong for the answer to a question they did not ask: a definition can resolve outside
 * the tree entirely. In this repository most of them do — `@declarative-ai/*` resolves through a
 * workspace junction into a sibling checkout — so a peek that could only preview files under the
 * project root could not preview the imports the project is mostly made of.
 *
 * What bounds it instead is the PROGRAM. The answer is served only when the compiler already holds a
 * source file at that path, which is the set of files it resolved while answering — so a renderer
 * cannot name a path and be given it. It is also free: the text is in memory, put there by the
 * resolution that produced the definition in the first place, so this reads no disk at all.
 */
export interface SourceFileRequest extends CheckTarget {
  /** Absolute path, exactly as a {@link FileLocation} reported it. */
  file: string;
  /** The tree the question was asked in — see {@link CheckFileRequest.baseline}. */
  baseline?: BaselineFile[];
}

export interface FileHover {
  checked: boolean;
  /** Absent when there is nothing under the caret worth describing. */
  info?: FileSpan & {
    /** The signature as TypeScript prints it — `const answer: 42`, `function f(a: string): void`. */
    signature: string;
    /** The doc comment, flattened, when the symbol has one. */
    documentation?: string;
  };
}

/**
 * What a check came back with.
 *
 * `checked: false` is a real answer and not a failure: it means no TypeScript project claims this
 * file, so nobody knows anything about its types. The renderer draws NOTHING in that case, which is
 * the honest rendering of not knowing — and is why Monaco's own semantic validation is off
 * everywhere rather than left on as a fallback that would be guessing.
 */
export interface FileCheck {
  checked: boolean;
  /** Why not, when `checked` is false — for a surface that wants to say so rather than stay blank. */
  reason?: string;
  /** The `tsconfig.json` the answer came from, absolute. Absent when `checked` is false. */
  config?: string;
  /** True when this answer is about the BASELINE — see {@link CheckFileRequest.baseline}. */
  baseline?: boolean;
  diagnostics: FileDiagnostic[];
}

/**
 * One file, as the Files view's two surfaces receive it.
 *
 * The path-addressed generalisation of {@link WorkflowSource}, and it carries the same fields for
 * the same reasons — plus the `mime`, which is what the surface registry resolves on, and the
 * `stateId` when the file happens to define one. A state file arrives through here like everything
 * else: the panel should not have two ways of holding an open document, because that is how the
 * viewer and the editor end up looking at different revisions of it.
 */
export interface FileSource {
  layer: WorkflowLayer;
  /** WHICH project — see {@link ReadWorkflowRequest.project}. */
  project?: ProjectRef;
  /** Relative to the layer root, forward slashes. */
  path: string;
  /** Absolute path of the file, for display. */
  file: string;
  /** The MIME type, from `mimeOfPath`. */
  mime: string;
  /** The file as it stands, or an empty string when it does not exist yet. */
  text: string;
  /** False when nothing is at this path yet — a write would create it. */
  exists: boolean;
  /** The state this file defines, when it is under `workflows/` and named like one. */
  stateId?: string;
  /**
   * How that state — or, for a file JaiRA ships that is not a state, that path — stands against what
   * ships. See {@link BuiltInStanding}.
   */
  builtIn?: BuiltInStanding;
}

/**
 * Write any file under a layer root, addressed by path.
 *
 * Deliberately does NOT parse what it is given. `workflow:write` exists precisely because a state
 * file must be checked before it lands, and folding the two together would either impose JSON on a
 * markdown prompt or drop the check that keeps the workflow browser loadable. Two channels, two
 * contracts — the renderer picks by what it has open.
 */
export interface WriteFileRequest {
  layer: WorkflowLayer;
  /** WHICH project — see {@link ReadWorkflowRequest.project}. */
  project?: ProjectRef;
  /** Relative to the layer root, forward slashes. */
  path: string;
  /** The full file contents. Directories on the way are created. */
  text: string;
}

/**
 * Keep a map as a NEW permission set in a bucket — the composer's `+` (decision 0007 §5).
 *
 * Checked before it lands, which is why this is not a bare `file:write`: the map must parse as a
 * permission set with no error, the name must be one a reference can carry, and an id the chosen layer
 * already holds is refused rather than replaced — `+` adds, and replacing a permission set other states
 * name is a different act with a different surface. The write itself is `file:write`'s, so the
 * read-only `system` layer is refused by the same sentence it is everywhere else.
 */
export interface SavePermissionSetRequest {
  /** The bucket path, `/`-separated — `chat`, `feature/implementation`. */
  bucket: string;
  /** The file's name, without an extension. */
  name: string;
  /** "in this project" or "for all projects". `system` is refused. */
  layer: WorkflowLayer;
  /** WHICH project — see {@link ReadWorkflowRequest.project}. */
  project?: ProjectRef;
  /** The map to keep: subject → mode. */
  permissionSet: PermissionSetDecl;
}

/**
 * Save a permission set from Settings → Permission sets (decision 0007 §6): the WHOLE map, into one layer.
 *
 * What the write is depends on what the layer holds, and the answer says which it was
 * ({@link WritePermissionSetResult.kind}): an edit in place, format kept; an override that keeps following
 * the nearest lower layer's file, holding only the lines that differ; or — when a line the lower
 * layer holds was taken out, which an override has no way to say — the whole map, no longer
 * following. The built-in layer is refused.
 *
 * It is also the whole of copy-on-edit: the first change to a set a layer only SEES (what ships, or
 * the shared one seen from a project) sends the map as shown with that one change, and the override
 * that lands is the layer's copy — made and changed in one write, so there is never a copy on disk
 * that the change did not reach.
 */
export interface WritePermissionSetRequest {
  /** `<bucket>/<name>`. */
  id: string;
  /** Any layer a set can be in but what ships — the settings' six (`SetLayer`). */
  layer: SetLayer;
  /** WHICH project — see {@link ReadWorkflowRequest.project}. */
  project?: ProjectRef;
  /** Another machine's id, for that machine's own layers with no project named: forwarded there (`Federation.route`). */
  machine?: string;
  permissionSet: PermissionSetDecl;
}

/** The permission set the work summary judges a change by: a call it does not let through is one (`workSummary.ts`). */
export const READ_ONLY_PERMISSION_SET = "read-only";

/** Judge tool calls against the project's {@link READ_ONLY_PERMISSION_SET}, read through every layer. */
export interface JudgeReadOnlyRequest {
  /** WHICH project — see {@link ReadWorkflowRequest.project}. */
  project?: ProjectRef;
  /** Each call as it was recorded: the name the agent called and its input. `id` is the caller's, returned as the key. */
  calls: Array<{ id: string; name: string; args: unknown }>;
}

export interface WritePermissionSetResult {
  /** The file written, as a person reads it. */
  file: string;
  kind: PermissionSetWriteKind;
}

/** "Put back the built-in" (or "Reset to shared"): delete a layer's copy, so the layer below answers again. */
export interface ResetPermissionSetRequest {
  id: string;
  layer: SetLayer;
  project?: ProjectRef;
  /** Another machine's id — see {@link WritePermissionSetRequest.machine}. */
  machine?: string;
}

/** Delete a file or a directory under a layer root. A directory takes everything in it. */
export interface DeleteFileRequest {
  layer: WorkflowLayer;
  /** WHICH project — see {@link ReadWorkflowRequest.project}. */
  project?: ProjectRef;
  /** Relative to the layer root, forward slashes. */
  path: string;
  /** Proceed even though states outside the deleted set reference states inside it. */
  force?: boolean;
}

/**
 * What a refused path-addressed rename or delete was protecting.
 *
 * The twin of {@link WorkflowMutationResult}, keyed by path rather than by state id. `referencedBy`
 * counts only referrers OUTSIDE the affected set: a directory whose states point at each other is
 * internally consistent after the move, and naming those would refuse every rename of a workflow
 * folder for a breakage that does not happen.
 */
export interface FileMutationResult {
  path: string;
  layer: WorkflowLayer;
  /** WHICH project — see {@link ReadWorkflowRequest.project}. */
  project?: ProjectRef;
  /** False when the operation was refused because {@link referencedBy} is non-empty. */
  applied: boolean;
  referencedBy: string[];
  /** The state ids the path covered, so the UI can tell whether what it had selected is still there. */
  states: string[];
}

/** What a refused move or delete was protecting, so the UI can name it and offer to go ahead. */
export interface WorkflowMutationResult {
  stateId: string;
  layer: WorkflowLayer;
  /** WHICH project — see {@link ReadWorkflowRequest.project}. */
  project?: ProjectRef;
  /** False when the operation was refused because {@link referencedBy} is non-empty. */
  applied: boolean;
  /** States that declare this one as a child. Empty when nothing points at it. */
  referencedBy: string[];
}

// --- keeping the description and the state files in step -----------------------

/**
 * Which of the two accounts a sync REWRITES.
 *
 * `document` rewrites `workflows/workflow.md` from the workflows; `states` proposes state files from
 * the document. Named after the target rather than the source because that is what the button does
 * and what ends up with unsaved changes in it — "sync from the workflows" and "sync the document"
 * are the same operation, and only one of those phrasings says where the edit lands.
 */
export type SyncDirection = "document" | "states";

/** One state file that differs from the last agreed sync. */
export interface SyncStateChange {
  /** Relative to the layer's `workflows/` directory. */
  path: string;
  change: "added" | "edited" | "removed";
}

/**
 * Which side has moved since the two were last agreed.
 *
 * Both flags can be true, and that case is deliberately not resolved here: when the document and the
 * workflows have both changed, there is no mechanical answer to which one is now right, and picking
 * one would silently overwrite somebody's work. {@link suggested} is null there, and the UI asks.
 */
export interface WorkflowSyncStatus {
  layer: WorkflowLayer;
  /** WHICH project — see {@link ReadWorkflowRequest.project}. */
  project?: ProjectRef;
  /** The description, relative to the layer root. */
  path: string;
  exists: boolean;
  /** False when the two have never been synced — there is no baseline, so nothing has "changed". */
  synced: boolean;
  /** When the last sync was accepted. */
  at?: number;
  /** Which way the last sync went, for the "last synced" line. */
  lastDirection?: SyncDirection;
  documentChanged: boolean;
  statesChanged: boolean;
  changedStates: SyncStateChange[];
  /** The direction the drift implies. Null when neither side moved, or when both did. */
  suggested: SyncDirection | null;
  /** Why a sync cannot run right now — no project, no workflows, a state file that will not parse. */
  blocked?: string;
  /** A proposal produced in this session and not yet saved everywhere it applies. */
  pending?: SyncDirection;
  /**
   * Subtrees this description does NOT cover, because a nearer one does.
   *
   * Present so the panel can say what it is not counting. Without it, editing a state that belongs
   * to a child description leaves this document reporting "in step" — true, and completely
   * misleading, because the answer "that belongs to `feature/plan.md`" appears nowhere.
   */
  delegated?: SyncDelegation[];
}

/** One subtree another description owns. */
export interface SyncDelegation {
  /** The owning description, relative to the layer root — what the panel names and links to. */
  document: string;
  /** The state it takes over at. */
  root: string;
  /** How many states sit under it. */
  states: number;
}

export interface WorkflowSyncRequest {
  layer: WorkflowLayer;
  /** WHICH project — see {@link ReadWorkflowRequest.project}. */
  project?: ProjectRef;
  path: string;
  direction: SyncDirection;
  /**
   * The description as the EDITOR has it, unsaved edits included.
   *
   * Absent ⇒ read from disk. Passed in the ordinary case, because a sync run against the saved file
   * while the author is looking at a changed one would answer a question nobody asked.
   */
  text?: string;
  /**
   * Open the changeset review as soon as a states sync produces a proposal.
   *
   * The review runs as its own task and parks on the gate, so the diff UI arrives as a pending
   * interaction the moment the sync lands — surviving a renderer that reloaded or navigated away
   * during a run that can take an hour. The report and the drafts still return as before; this is
   * the difference between "the proposal exists somewhere" and the reviewer being on screen.
   */
  review?: boolean;
  /** Scripted gate answers for the auto-opened review (tests/demos) — see {@link ReviewSyncRequest}. */
  interactions?: Record<string, JsonValue[]>;
  /** Scripted prompt rules (the `--fake` surface), for demos and tests. */
  fake?: JsonValue;
}

/**
 * One proposed file, whole — a state file under `workflows/`, or a prompt file under `prompts/`
 * (the sync is told to keep reusable prompt text there, in category subfolders, rather than
 * inlining it in state files).
 *
 * Whole rather than a patch: the file is what gets written, a partial edit would have to be applied
 * by something that understood the document, and a draft is text. `applicable` is false for a
 * proposal that cannot be handed over as-is — see {@link WorkflowSyncEdit.blocked}.
 */
export interface WorkflowSyncEdit {
  /** The state id, when the file is a state file — derived from the path. Absent for a prompt file. */
  stateId?: string;
  layer: WorkflowLayer;
  /** WHICH project — see {@link ReadWorkflowRequest.project}. */
  project?: ProjectRef;
  /** Relative to the layer root — where the draft is keyed and where a save would land. */
  path: string;
  action: "create" | "update";
  /** The complete file. */
  text: string;
  /** Why this state has to change, in the words of the check that found it. */
  reason: string;
  /** The requirement ids this edit answers. */
  requirements: string[];
  /** False when it is reported but not offered as a draft. */
  applicable: boolean;
  /** Why not — "this state is authored as YAML and the proposal is JSON". */
  blocked?: string;
}

/**
 * The report a sync run produces, plus what it proposes.
 *
 * The findings are the same ones `jaira workflow check` prints — structurally the runtime's
 * `ConformanceReport`, restated here because the wire contract cannot import the runtime. A sync is
 * a check that then acts, and showing the check is what makes the proposal reviewable rather than
 * something that appeared in the editor for reasons of its own.
 */
export interface WorkflowSyncReport {
  verdict: "conforms" | "gaps" | "diverges";
  requirements: Array<{ id: string; requirement: string; category: string; quote: string }>;
  findings: Array<{
    id: string;
    requirement: string;
    status: "satisfied" | "partial" | "missing" | "contradicted";
    states: string[];
    detail: string;
  }>;
  extras: Array<{ states: string[]; detail: string }>;
}

export interface WorkflowSyncResult extends WorkflowSyncReport {
  /**
   * The sync run's own task, in JaiRA's project. Hand it back as
   * {@link ReviewSyncRequest.parentTaskId} when opening a review of this result, so the review run
   * is recorded as originating from this sync.
   */
  taskId: string;
  direction: SyncDirection;
  /** The workflow roots the run judged, so the report can say what it read. */
  workflows: string[];
  /** The rewritten description. Present for `direction: "document"`. */
  document?: { text: string; changes: Array<{ summary: string; requirements: string[] }> };
  /** The proposed files — states and prompts. Present for `direction: "states"`. */
  edits?: WorkflowSyncEdit[];
  /**
   * The same proposals as ONE changeset (CHANGESETS.md §1) — the applicable edits lowered against
   * the tree as it stands, `source` pinned by content hash. This is what makes a sync's proposal
   * reviewable by the same mechanism that reviews an agent's worktree, instead of a bespoke panel.
   * Present for `direction: "states"` when anything is applicable.
   */
  changeset?: Changeset;
  /** The auto-opened review's task, when the request asked for one and there was a changeset to review. */
  reviewTaskId?: string;
  /** Anything the run wants said that is not an edit — a gap it could not close on its own. */
  notes: string[];
  costUsd?: number;
}

/**
 * Read one addressable value (CHANGESETS.md §8.5): `file:` under an anchor, a `git:` blob in the
 * project's own repository, or a `db://` value a recorded operation returned. One generalised read
 * channel — and anchor-guarded the way artifact destinations already are, because a
 * renderer-reachable channel that resolves arbitrary `file:` URIs is a sandbox escape.
 */
export interface ReadUriRequest {
  /**
   * `$PROJECT/…`, `$JAIRA/…`, `$WORKTREE/…` (needs `taskId`), `file:…`, `git:<sha>:<path>`, `db://…`,
   * `artifact://<taskId>/<logicalPath>`.
   *
   * The artifact form is the `uri` a produced artifact carries, so the value a tool returned is
   * directly readable rather than something a caller has to take apart and reassemble.
   */
  uri: string;
  project?: ProjectRef;
  /** Resolves `$WORKTREE` and scopes a `db://` session id to the task that wrote it. */
  taskId?: string;
}

export interface UriContent {
  uri: string;
  mime: string;
  text: string;
  /** Set when a `file:` URI carried a content hash and the tree no longer matches it (§3.2 drift). */
  drifted?: boolean;
}

/**
 * Hand one artifact to a FRAME — the only way a page a model wrote gets to run its own scripts.
 *
 * The renderer cannot show an interactive artifact by putting its markup in a `srcdoc` iframe: a
 * `srcdoc` document inherits the embedder's CSP, and this app's is `script-src 'self'`, so every
 * inline script in it is refused. (Measured, not assumed.) It has to be loaded from a URL whose own
 * response carries a policy permitting inline script — which means a real scheme and a real handler.
 *
 * The grant is EXPLICIT and one artifact at a time. This mints a single-use address for content the
 * renderer has already named, and the handler serves nothing it was not handed: no path parsing, no
 * traversal to worry about, and no ambient authority to read the artifact map by URL. A protocol that
 * resolved `<taskId>/<path>` on its own would be a second, unauthenticated door into project data.
 */
/**
 * One artifact a task produced, as a LIST reads it.
 *
 * Metadata only. The content is fetched per artifact through `uri:read` — a conversation that wrote
 * forty documents would otherwise send all of them to draw a list of forty names, and the list is
 * what somebody looks at first and usually all they need.
 */
export interface ArtifactSummary {
  /** The logical path, as the producer addressed it — the name this is known by everywhere. */
  path: string;
  mediaType: string;
  bytes: number;
  /** Whether it may run when shown. See {@link ServedArtifact.interactive}. */
  interactive: boolean;
  createdAt: number;
  /** Which state and output slot produced it, when it came from one rather than from a tool call. */
  stateId?: string;
  slot?: string;
}

/**
 * The scheme an interactive artifact is loaded from.
 *
 * Named here because three places must agree on it and none of them may guess: the main process
 * registers and handles it, the renderer's CSP has to name it in `frame-src` (without which the frame
 * falls through to `default-src 'none'` and is refused outright), and the URL the grant returns is
 * built from it.
 */
export const ARTIFACT_SCHEME = "jaira-artifact";

export interface ServeArtifactRequest {
  /** The task whose artifact map holds it. */
  taskId: string;
  /**
   * The logical path, as the producer addressed it — or, with {@link artifact}, the file of a published
   * artifact the frame opens on (a page's own name, a canvas's `project/Main.dc.html`).
   */
  path: string;
  project?: ProjectRef;
  /** Overrides the recorded media type; the record's own is used when absent. */
  mediaType?: string;
  /**
   * A PUBLISHED artifact (decision 0020): the grant is the whole artifact at one version, and the frame
   * may load any of its files by relative URL — an artboard's `./support.js`, a sibling it `dc-import`s,
   * the `/_blob/` assets it names.
   */
  artifact?: string;
  /** Which version; its latest when absent. */
  version?: number;
}

/** One published artifact of a task, at its latest version (decision 0020) — a row of the artifact list. */
export interface PublishedArtifact {
  taskId: string;
  /** The artifact's id (`a-…`). */
  id: string;
  /** What the model calls it: `artifact://<task>/@<id>`. */
  url: string;
  version: number;
  kind: "page" | "markdown" | "canvas" | "file";
  type?: string;
  title?: string;
  icon?: string;
  /** The file it opens on. */
  entry: string;
  /** Who made the latest version. */
  author: "model" | "person";
  createdAt: number;
  /** When it was first published. */
  firstAt: number;
}

/** One version of a published artifact: who made it, when, and which files it changed. */
export interface PublishedVersion {
  version: number;
  author: "model" | "person";
  createdAt: number;
  /** The files this version changed; `null` marks one it removed. */
  changed: Record<string, "changed" | "removed">;
  title?: string;
}

/**
 * A comment on a published artifact (decision 0024): a pin on one of a canvas's artboards, at a place on
 * it (`x`, `y`: the artboard's own pixels) and over the element there as it was at `version`.
 *
 * `toClaude`: written as a request — sent into the task's conversation (`sentAt` once it went), where
 * Claude takes it as the person's own message. Otherwise a note for people, which Claude never reads.
 */
export interface ArtifactComment {
  id: string;
  taskId: string;
  artifact: string;
  /** The artboard: its file under `project/` (`Checkout.dc.html`). */
  file: string;
  x: number;
  y: number;
  /** The element under the pin, by its template id at `version`, its tag and its own text. */
  element?: { id: number; tag: string; text?: string };
  version: number;
  text: string;
  toClaude: boolean;
  sentAt?: number;
  resolvedAt?: number;
  createdAt: number;
}

/** A new comment — see {@link ArtifactComment}. */
export interface AddCommentRequest {
  taskId: string;
  artifact: string;
  file: string;
  x: number;
  y: number;
  element?: { id: number; tag: string; text?: string };
  version: number;
  text: string;
  toClaude: boolean;
  project?: ProjectRef;
}

/**
 * A person's save in the canvas editor (decision 0020 §5): the files it changed, as of the version the
 * editor opened. Refused when the artifact moved past `base` in one of those files, so a save never
 * silently undoes what the model published meanwhile.
 */
export interface SaveArtifactRequest {
  taskId: string;
  artifact: string;
  base: number;
  changes: Record<string, string | null>;
  project?: ProjectRef;
}

export interface ServedArtifact {
  /** The address to point a frame at. Meaningless to anything but this window. */
  url: string;
  mediaType: string;
  bytes: number;
  /**
   * Whether the producer asked for this to be able to RUN.
   *
   * Carried back so the renderer cannot decide it: an artifact is scriptable because the tool that
   * made it said so and the record kept it, never because of how it is being viewed today.
   */
  interactive: boolean;
}

/**
 * Review a task's worktree edits as a changeset (CHANGESETS.md) — produce the diff against a base,
 * run the built-in review workflow over it, and let the ordinary interaction flow present the gate.
 * The response returns as soon as the run starts; the reviewer arrives as a pending interaction.
 */
export interface ReviewChangesRequest {
  /** The task whose worktree is reviewed. It must have one. */
  taskId: string;
  /** The revision the diff is taken against. Default HEAD — the agent's uncommitted work. */
  base?: string;
  /** Run the LOOPING review (comments go to a model for revision) instead of the single round. */
  loop?: boolean;
  project?: ProjectRef;
  /** Scripted gate answers (tests/demos) — same shape as {@link StartTaskRequest.interactions}. */
  interactions?: Record<string, JsonValue[]>;
  /** Scripted prompt rules for the loop's respond state (tests/demos). */
  fake?: JsonValue;
}

/**
 * What a task changed, read from its own record of calls and grouped as the tool menu groups tools —
 * what the side panel's Changes tab draws (`changeLog.ts`; the rulings of 2026-09-26). Its subtasks'
 * changes are in it, attributed; nothing is read from the disk.
 */
export interface TaskChangesRequest {
  taskId: string;
  project?: ProjectRef;
}

export interface ReviewChangesResult {
  /** The review run's own task, in JaiRA's project — where the round is recorded (§4.4, §5.3). */
  reviewTaskId: string;
  /** How many changes the produced changeset carries. */
  changes: number;
}

/**
 * Review a SYNC's proposals through the same gate (CHANGESETS.md's "one mechanism, one UI"): the
 * changeset a `workflow:sync` returned, walked through the LOOPING reviewer — a `comment` decision
 * sends the changeset back to a model that revises it against the description, and the revision
 * returns to the gate — with merged decisions applied into the layer root, and the sync baseline
 * moved when the final round merged everything.
 */
export interface ReviewSyncRequest {
  layer: WorkflowLayer;
  /** WHICH project — see {@link ReadWorkflowRequest.project}. */
  project?: ProjectRef;
  /** The description the sync ran for — what the baseline is keyed by. */
  path: string;
  /** The changeset the sync produced ({@link WorkflowSyncResult.changeset}). */
  changeset: Changeset;
  /**
   * The sync task the changeset came from ({@link WorkflowSyncResult.taskId}). Recorded on the
   * review task, which is what lets the root listing file the review under the sync workflow it
   * originated from instead of listing `changeset/review-loop` as a workflow of its own.
   */
  parentTaskId?: string;
  /** Scripted gate answers (tests/demos). */
  interactions?: Record<string, JsonValue[]>;
  fake?: JsonValue;
}

/** Store a credential. The value goes to the main process and is never read back out. */
export interface SetSecretRequest {
  name: string;
  /** An empty value REMOVES the secret from the target, which is how a key is revoked. */
  value: string;
  target: SecretTarget;
  /** WHICH project, for a project-scoped target — see {@link ReadWorkflowRequest.project}. */
  project?: ProjectRef;
}

/** What the secret store can actually do here — the keychain needs Electron and an OS that has one. */
export interface SecretCapabilities {
  keychain: boolean;
  /** Why the keychain is unavailable, when it is. */
  keychainReason?: string;
}

/**
 * Request/response map for invoke channels. Keys are channel names; each entry
 * declares its argument and result.
 */
export interface IpcContract {
  /** `remember: false`: open it without adding it to the projects a window re-opens (a `jaira` command's). */
  "project:open": { request: { dir: string; remember?: boolean; /** On a paired machine (decision 0013 §8). */ machine?: string }; response: { dir: string; recovered: string[] } };
  /**
   * A folder with no git remote taken into a project the person has (Add a workspace, the person,
   * 2026-11-21: "ask the user what to do"). `git`: it is given the project's remote as `origin` —
   * `git init` first when it is no repository — so git says what it is. `plain`: this machine keeps
   * that the folder is a workspace of `identity`, without git. Opened afterwards like any folder.
   */
  "project:join": { request: { dir: string; identity: string; how: "git" | "plain"; machine?: string }; response: { identity: string; remote?: string } };
  /**
   * Create `.jaira/` in a directory and open it — `jaira init`, reachable from the app.
   *
   * Separate from `project:open` rather than a flag on it, because the two differ in what they may
   * do to a directory somebody picked in a file dialog. Opening reads; this one writes a layout into
   * a folder chosen a moment ago, and a channel whose name says so is one a reviewer can find.
   * Idempotent, and it keeps an existing `settings.json`.
   */
  "project:init": { request: { dir: string; machine?: string }; response: { dir: string; recovered: string[] } };
  /**
   * Ask the OS for a directory. Null when the dialog was dismissed.
   *
   * A picker and nothing else: it neither opens nor initializes what it returns, so the renderer
   * stays the one deciding which of those happens and can report the failure with the path in hand.
   */
  "project:choose": { request: { mode: "open" | "init" } | void; response: { dir: string } | null };
  /**
   * What a directory IS, before anything is done to it: does it exist, does it hold a `.jaira/`, is
   * it already open here.
   *
   * The read behind the offer to set a folder up. Opening a directory that is not a project yet is
   * an ordinary thing to do — it is how every project starts — and answering it with the error
   * `project:open` throws made the app's own "Open project…" produce a red toast for it. Asked
   * first, the renderer can offer `project:init` instead of reporting a failure.
   */
  "project:inspect": { request: { dir: string; machine?: string }; response: { dir: string; exists: boolean; project: boolean; open: boolean } };
  "project:current": { request: void; response: { dir: string } | null };
  /**
   * Take a workspace out of the app (the project menu's Delete): its session is closed as a quit closes
   * it — a run under way is set down and picked up when the folder is opened again — and it is
   * forgotten, so the next start does not open it. Its folder and its history stay on disk. Another
   * machine's workspace is closed and forgotten there.
   */
  "project:close": { request: { project: string }; response: { closed: boolean } };
  /** What JaiRA shows of the open workspaces (Settings → Projects): what it hides, and whether only folders with `.jaira/`. */
  "project:view": { request: void; response: { hidden: string[]; onlyWithFile: boolean } };
  /**
   * Hide a project (`projectViewKey`) or a workspace (`workspaceViewKey`) in JaiRA, or show it again. Only
   * JaiRA's rail: it stays open, its work goes on, and topodiff and Inklings still show it.
   */
  "project:hide": { request: { key: string; hidden: boolean }; response: void };
  /** Show only the workspaces with a `.jaira/`, or every one. */
  "project:filter": { request: { onlyWithFile: boolean }; response: void };
  /**
   * One project's tasks. Absent `project` ⇒ the focused one, and no project open is an ERROR.
   *
   * `project` is how the Files view reads a shared workflow's runs: those are recorded in the
   * selected root's own project ({@link SHARED_SESSION}), which is a different database from the
   * checkout's and is readable with no checkout open at all.
   */
  "task:list": { request: { project?: ProjectRef } | void; response: TaskSummary[] };
  /**
   * Every task in EVERY open project, each stamped with the project holding it.
   *
   * The root of the address is a real place — "all projects" — and this is what it reads. Distinct
   * from calling `task:list` once per project because the answer is one list in one order, which is
   * what a recency-sorted conversation list needs; per-project calls would have to be merged by a
   * caller that then owns the ordering.
   *
   * `workflows` narrows it to tasks created from those workflow roots. The Chat view passes its two
   * (see `chatWorkflow.ts`), which keeps "what counts as a conversation" in the one module that
   * documents it and keeps this channel from shipping a whole board's worth of rows to draw a list
   * of threads.
   */
  "task:all": { request: { workflows?: string[] } | void; response: ProjectTask[] };
  /**
   * What changed at or after `since` (decision 0018): the summaries of the tasks that changed, the ones
   * deleted, and the change log's entries — or everything (`whole`) for a cursor of 0 or one older than
   * the horizon. The same page `sync:changed` pushes.
   */
  "sync:since": { request: { since: number }; response: SyncPage };
  /**
   * A composer's unsent words, kept by the engine that owns its conversation (decision 0018 §9): read
   * when the composer opens, written as it is typed. `taskId` routes it to that engine; `""` forgets it.
   */
  "draft:get": { request: { key: string; taskId?: string; project?: string }; response: { text: string; at: number } | null };
  "draft:put": { request: { key: string; taskId?: string; text: string; project?: string }; response: void };
  /** The conversations, by task id, whose composer holds words not sent — on every machine: the mark on a conversation's row. */
  "draft:list": { request: void; response: string[] };
  /**
   * Where a window stands, kept for its device (decision 0018 §9): written as it moves; read by a window
   * opening with nothing of its own, which stands where the device's most recently used one did.
   */
  "window:keep": { request: { device: string; window: string; state: JsonValue }; response: void };
  "window:last": { request: { device: string }; response: JsonValue | null };
  /** A device's layout (decision 0018 §9): its panes, folds and read marks, kept per device. */
  "layout:get": { request: { device: string }; response: JsonValue | null };
  "layout:keep": { request: { device: string; ui: JsonValue }; response: void };
  /** The string a `$lazy` placeholder stands for, by its hash (decision 0018 §6). */
  "lazy:value": { request: { hash: string }; response: string };
  "task:detail": { request: { taskId: string; project?: string }; response: TaskDetail };
  "task:create": { request: CreateTaskRequest; response: TaskSummary };
  /**
   * Start a task. In a project with several workspaces it is PLACED first (decision 0013 §5): the answer
   * says where it went — `project` and `placedOn` when it went to another workspace, as a new task
   * there — or that it waits in the queue for one to free up.
   */
  "task:start": { request: StartTaskRequest; response: StartedTask };
  "task:cancel": { request: { taskId: string; project?: ProjectRef }; response: { taskId: string } };
  /**
   * Run a task again. A startable task (queued / interrupted / failed) simply starts; a finished one
   * (completed / canceled) cannot re-enter its own lifecycle, so it is duplicated — same title,
   * workflow, inputs and branch, a fresh id — and the COPY starts. The response names the task that
   * actually ran, which is why it can differ from the one asked about.
   */
  "task:rerun": { request: StartTaskRequest; response: { taskId: string } };
  /**
   * Pick a stopped task up where it left off, instead of starting it over.
   *
   * The same task, the same pinned snapshot, and a new run — what differs is that every operation an
   * earlier run already completed is TAKEN from the record rather than dispatched, so the engine
   * walks back to where the task stopped without spending anything and without repeating a single
   * thing that had side effects. The first real call is at the frontier.
   *
   * Refused for a task that is not startable, and refused when the record cannot be read in full:
   * an operation with no answer is one the engine would run again, and saying so beats doing it.
   */
  "task:resume": { request: StartTaskRequest; response: { taskId: string } };
  /** What resuming would do — see {@link ResumePlan}. Cheap enough to ask whenever the panel draws. */
  "task:resumable": { request: { taskId: string; project?: ProjectRef }; response: ResumePlan };
  /**
   * Delete everything past a point in a task's journal, then carry on from there.
   *
   * `at` is a journal seq the view was handed: a chat message's turn (`ChatEditPoint.seq`), a
   * state's entry or a transition (`ConversationTurn.seq`). Every instance entered before the point
   * keeps everything it did; everything entered at or after it goes, with its conversations, and the
   * task resumes through the ordinary load — a parent whose child was cut advances again, a state
   * whose answer was cut asks again. What runs in this process — the run, a turn in flight — is
   * stopped first and waited out; a run another process drives is refused. With `stop: false` nothing
   * is stopped: while anything runs the answer is `busy`, and nothing is cut.
   */
  "task:rewind": {
    request: { taskId: string; at: number; project?: ProjectRef; stop?: boolean; interactions?: Record<string, JsonValue[]>; fake?: JsonValue };
    /**
     * `deleted`: the cut left nothing of a CONVERSATION — it was before the run's own entry, so before
     * the message it opened with (`ChatThreadView.opening`) — and the conversation was deleted rather
     * than run again in place; what it opened with is the caller's to say again.
     */
    response: { taskId: string; busy?: true; deleted?: true };
  };
  /**
   * A second task that shares everything up to a point — a COPY of what a rewind at `at` would
   * keep, linked to this one by `parentTaskId`, with fresh ids throughout. The original is not
   * touched.
   *
   * With `message`, the fork is a chat fork: the copy stands as its parent does and the message is
   * sent into it as the next turn. Without one, it is a run fork: the copy resumes at once, and the
   * machine picks up at the cut. Answers the new task's id either way.
   */
  "task:fork": {
    request: {
      taskId: string;
      at: number;
      message?: string;
      overrides?: ChatSettings;
      project?: ProjectRef;
      interactions?: Record<string, JsonValue[]>;
      fake?: JsonValue;
    };
    response: { taskId: string };
  };
  /**
   * Delete a task outright — its runs, its journal, its worktree, its file. Refused while it is
   * running (here or in another process); everything else may go, and none of it comes back.
   */
  /** Put finished tasks away: off the board, kept with their history. Answers the ones that were. */
  "task:archive": { request: { taskIds: string[]; project?: ProjectRef }; response: { changed: string[] } };
  /** Archived tasks back on the board, finished as they were. */
  "task:unarchive": { request: { taskIds: string[]; project?: ProjectRef }; response: { changed: string[] } };
  "task:delete": { request: { taskId: string; project?: ProjectRef }; response: { taskId: string } };
  /**
   * One board level. `level` is any state id — not only one on the newest task's workflow — so the
   * Files view can open the board of whatever the tree has selected.
   */
  "board:view": { request: { level?: string; project?: string }; response: BoardView };
  /**
   * The top of the board: one column per workflow root, project and shared together. This is the
   * root listing of the file-explorer metaphor, and the only level whose columns have no run order.
   */
  "board:roots": { request: { project?: string } | void; response: BoardView };
  /** Every file under both roots, as a tree — the Files view's left panel. */
  /**
   * The tree for ONE place — see {@link FileTree}.
   *
   * `project` is where the shell is standing (`AppState.at`), because main has no notion of a
   * focused project: `sessionOf()` answers only when exactly one is open, and deliberately, so a
   * call that had to name a project could never have one guessed for it. The tree is the one
   * surface where "where am I" is the whole question, so it is asked.
   */
  "files:tree": { request: { project?: ProjectRef } | void; response: FileTree };
  /**
   * What ONE folder of a project holds, a level deep — the entries the tree left out of an
   * {@link FileNode.unlisted} folder, asked for when it is opened. Its folders come back unlisted in
   * turn, so nothing below the one opened is walked. Hidden paths stay hidden.
   */
  "files:list": { request: { project?: ProjectRef; path: string }; response: FileNode[] };
  /**
   * What each hidden-path rule does to the tree here — the Files tree section's rule list.
   *
   * ONE walk of the root (the project's checkout, or the shared root with no project), every hidden
   * top-most path attributed to the rule that decided it. `extra` is a rule being typed, appended
   * after every other and reported on its own (`HiddenReport.extra`) — the add line's live preview;
   * `layer` says whose it would be. Capped by time and entries; `capped` says the counts are
   * "at least".
   */
  "files:hiddenReport": { request: HiddenReportRequest; response: HiddenReport };
  /** Why one path is or is not in the tree — the rule, its layer, and the folder that matched. */
  "files:whyHidden": { request: { project?: ProjectRef; path: string }; response: HiddenVerdict };
  /** Everything the Files view shows about one state: its board or its tasks, plus the inspector. */
  "state:view": { request: { stateId: string; project?: ProjectRef }; response: StateView };
  /**
   * The slots a set of states declare — what the authoring form needs to open a child's wiring table
   * already showing what must be filled, and to complete a binding against what can be read.
   *
   * A batch rather than one call per child: a state's children are edited together, and N round
   * trips would make the table appear a row at a time. An id that names no state is simply absent
   * from the response, which is how a half-typed reference is reported.
   */
  "state:slots": { request: { stateIds: string[]; project?: ProjectRef }; response: Record<string, StateSlots> };
  /**
   * One state as the loader resolved it — what a panel describing a RUN shows.
   *
   * `taskId` decides which copy: with one, the state is read out of that task's pinned snapshot,
   * which is what the run actually executed; without one, out of the files on disk now. See
   * {@link EffectiveState.from}, which reports which of the two came back.
   *
   * `instanceId` names WHICH execution the values are from, since a loop runs one state several
   * times. Without it the newest execution of that state in the run is used, which is what somebody
   * clicking through from a conversation is looking at.
   */
  "state:effective": {
    request: { stateId: string; taskId?: string; instanceId?: string; project?: ProjectRef };
    response: EffectiveState;
  };
  /** A task's run, read back out of the journal as turns. */
  "task:conversation": { request: { taskId: string; project?: string }; response: ConversationView };
  /**
   * The BASE root's runs — a person's shared workflows, and JaiRA's own syncs (DESIGN §3.1).
   *
   * A separate channel rather than a flag on `task:list` because it takes no project: a window with
   * no project open still has these, which is the whole point of them having a home. Empty, never an
   * error, when the root cannot be opened.
   */
  "task:system": { request: void; response: TaskSummary[] };
  /** Every project this window can draw a board for — the user's, and JaiRA's own. */
  "project:list": { request: void; response: ProjectSummary[] };
  /**
   * A workspace's icon as an `<img>`'s `src` (a `data:` URI), or `null` when it has none. `version` is
   * the one its summary carries (`ProjectSummary.icon`): it makes one picture one view, kept and never
   * read again, and a changed icon another. Answered where the workspace is (`Federation.route`).
   */
  "project:icon": { request: { project: string; version: string }; response: { src: string } | null };
  /** Every state a task went through, with the conversation each ran in (§11.3). */
  "session:history": { request: { taskId: string; project?: string }; response: SessionRef[] };
  /**
   * Every call a run made — see {@link OperationRecordView}.
   *
   * Scoped to one run rather than one instance, because a record is not attributed to an instance in
   * the store and does not need to be: a resolved binding finds its own by CONTENT id. So the reader
   * takes the run's records once and looks them up by hash, which is one round trip for a whole
   * conversation instead of one per state.
   */
  /**
   * A task's journal, event by event: what the state graph folds into a run drawn on it (the framework's
   * `stateGraph/live.ts`). Each event keeps only the fields that fold reads, its long strings cut short.
   */
  "task:events": { request: { taskId: string; project?: string }; response: RunEventRow[] };
  "run:records": {
    /**
     * `lean`: a model call's record as a conversation draws it ({@link leanRecordOf}) — its prompt and
     * its answer, not the history it was sent with or the transcript it answered in. A conversation of a
     * few hundred turns was 49 MB whole, and opened behind it (2026-12-01).
     */
    request: { taskId: string; project?: string; lean?: boolean };
    response: OperationRecordView[];
  };
  /** One state instance's conversation, whole — see {@link SessionView}. */
  "session:view": {
    request: { taskId: string; instanceId?: string; project?: string };
    response: SessionView;
  };
  /**
   * The task's LIVE turn so far — everything `session:turn` has streamed for the call in flight,
   * re-readable. The record lands only when the operation settles, so while a run works the stream
   * is the only holder of its conversation; without this, a viewer that navigated away and back
   * found the accumulated tail gone and the stored view empty. `null` ⇒ nothing is streaming.
   */
  "session:live": {
    request: { taskId: string; project?: string };
    response: LiveTurnSnapshot | null;
  };
  /**
   * The settings a hand-typed message WOULD run under, before one is sent.
   *
   * Separate from sending because the composer renders the moment a run is selected, and a control
   * that only learned its value by sending would be one nobody could trust before committing to it.
   *
   * `null` is "there is no conversation here", and it is an ANSWER rather than a failure: a
   * composite orchestrates and says nothing, which is the ordinary shape of half the states in a
   * workflow. It is the channel's job to say so plainly — main used to throw, so every selected
   * composite wrote a stack trace to the log for a condition the composer then rendered as a
   * perfectly calm disabled box.
   */
  "chat:plan": {
    request: { taskId: string; instanceId: string; project?: string; overrides?: ChatSettings };
    response: ChatPlanView | null;
  };
  /**
   * The same question one screen earlier: what would a conversation started from this state run
   * under, before there is a conversation to ask about.
   *
   * Not `chat:plan` with a missing task, because the two read different things — that one reads a
   * run's pinned snapshot and the record of what has already answered, this one reads the state file
   * as it is on disk. Never `null`: a state nobody has installed yet is a plan with nothing inherited
   * rather than a refusal, since the Chat view writes its states on the first send.
   */
  "chat:startPlan": {
    /** `stateId` absent ⇒ the workflow a new conversation runs by the settings (`conversations.workflow`, decision 0021). */
    request: { stateId?: string; project?: string; overrides?: ChatSettings };
    response: ChatPlanView;
  };
  /** The names a message here may start with, after an @ (decision 0041 §6). */
  "chat:names": { request: { project?: ProjectRef; machine?: string; signatures?: boolean }; response: ChatNamesView };
  /**
   * What the @s a message starts with would do, before it is sent: in a conversation (`taskId`), or to one
   * started from this state. `null` where it starts with none.
   */
  "chat:asked": {
    request: { message: string; overrides?: ChatSettings; project?: string; taskId?: string; instanceId?: string; stateId?: string };
    response: ChatAskedView | null;
  };
  /**
   * Keep a picture a person attaches (its bytes, base64): the message names the file, and never holds it.
   * Refused when it is no picture, or too large.
   */
  "picture:keep": { request: { name: string; data: string; project?: string }; response: SaidPicture };
  /** A picture a conversation names, for a window to draw: one this project keeps, and no other file. */
  "picture:read": { request: { path: string; project?: string }; response: { data: string; mediaType: string } };
  /**
   * Send one message into a conversation: the answer to its program's `input()` (decision 0029 §2) —
   * delivered there, steered into the reply in flight, or held for the next `input()`, in the order
   * messages were sent. Resolves once the message is DELIVERED, not once it is answered: the reply is a
   * call of the run, journaled and streamed as one. A conversation that is not a program takes no more
   * messages, and is refused.
   */
  "chat:send": {
    request: {
      taskId: string;
      instanceId: string;
      message: string;
      project?: string;
      overrides?: ChatSettings;
      /**
       * Send this message INSTEAD of the one at this position, rather than after everything.
       *
       * What "edit and send again" means down here, and the value is an opaque handle from
       * `chat:thread`'s `points` — the renderer never builds or parses one. The conversation is
       * rewound to the `input()` that took that message, and this one is its answer: what came before
       * it stays, and what came after it goes, as a rewind's does.
       */
      branchAt?: string;
      /**
       * Join the reply in flight NOW — "Send now" (decision 0033 §9). Without it, a message sent while a
       * call runs is queued for the program's next `input()`.
       */
      now?: boolean;
    };
    response: {
      instanceId: string;
      index: number;
      sessionRef?: string;
      failure?: string;
      steered?: boolean;
      /** One of the models being asked was named and goes on alone: the conversation from here, where that is another task. */
      goesOn?: string;
      /** Held for the program's next `input()`, shown until it is taken (decision 0033 §9). */
      queued?: QueuedMessageView;
      /**
       * The message is WAITING rather than answered: the account had no allowance left, so it was held
       * until the reset (`state: "waiting"`), or the provider refused it for that reason
       * (`state: "refused"`, tried again at the reset while `retry` is on). See `waiting:list`.
       */
      waiting?: WaitingItem;
    };
  };
  /**
   * Stop the reply this conversation is making, if it is making one — the call, never the program,
   * which goes on to wait for the next message (`task:cancel` stops the program). Ended early where the
   * transport can, else canceled: the message stays, and what the model had said by then is what the
   * transcript keeps. `canceled: false` when nothing was in flight.
   */
  "chat:cancel": { request: { taskId: string; project?: string }; response: { canceled: boolean } };
  /**
   * Go on with ONE of the models a conversation is being asked of (decision 0040): `with` is the task it
   * answered in — the conversation itself, or one of its copies (`TaskMeta.asked`). The others are stopped
   * and kept, to read; the next message goes to this one alone. Answers with the task that is the
   * conversation from here: the copy, when a copy was chosen, which takes the conversation's name and
   * place in the lists.
   */
  "chat:continueWith": { request: { taskId: string; with: string; project?: string }; response: { taskId: string } };
  /**
   * The messages queued for a program conversation's next `input()` (decision 0033 §9), oldest first,
   * and whether its running reply can take one now — which is when "Send now" is offered.
   */
  "chat:queue": { request: { taskId: string; project?: string }; response: { items: QueuedMessageView[]; steerable: boolean } };
  /**
   * Interrupt what a target reaches in one task (decision 0033 §6): the call a state is making, by the
   * state's instance id, or every call registered under an `interruptSignal()` id. Each fails as
   * interrupted, with `reason` when one is given — a failure the program may catch. How many it reached.
   */
  "task:interrupt": { request: { taskId: string; target: string; reason?: string; project?: string }; response: { interrupted: number } };
  /** Delete a queued message, or send it now — steered into the running reply, which must be able to take it. */
  /**
   * `steered`: Send now joined the reply. `waits`: it could not (the reply ended as it was pressed) and
   * is still queued, where it was. Neither: it answered the wait the program was at.
   */
  "chat:queueAct": { request: { id: string; action: "drop" | "sendNow" }; response: { items: QueuedMessageView[]; steered?: boolean; waits?: boolean } };
  /**
   * End a conversation that is a program (decision 0029 §2): its `input()` returns `null`, and the
   * program does what it does at its end — `session` reviews the conversation for lessons (§6). Writing
   * in it again takes it up from there. `ended: false` for one that is not a program, or already ended.
   */
  "chat:end": { request: { taskId: string; project?: string }; response: { ended: boolean } };
  /** The phones this machine and the paired ones hold (decision 0039). Looked for at each ask. */
  "phone:list": { request: void; response: MachinePhones[] };
  /** Start or stop an emulator, or press one of a phone's own buttons. `machine` absent: this one. */
  "phone:act": { request: { machine?: string; phone: string; act: PhoneButton | "start" | "stop" }; response: null };
  /** Watch a phone: where its picture comes from and the touches go. `look`: the picture alone. */
  "phone:watch": { request: { machine?: string; phone: string; look?: boolean }; response: PhoneStream };
  /**
   * A task's terminals (decision 0028): every command its agents ran through JaiRA's `shell`, and
   * every one the person ran in its workspace, that the engine still keeps — oldest first. This
   * engine's memory: empty after it restarts. `terminal:state` and `terminal:output` keep it current.
   */
  "terminal:list": { request: { taskId: string; project?: string }; response: TerminalSummary[] };
  /** One terminal whole, its kept output included; null when the engine no longer has it. */
  "terminal:read": { request: { taskId: string; callId: string; project?: string }; response: TerminalRead | null };
  /**
   * Type into a running command: `text` is written to its stdin as given (a line carries its own
   * newline). Restarts the command's time limit. `sent: false` when it has ended or is not kept.
   */
  "terminal:input": { request: { taskId: string; callId: string; text: string; project?: string }; response: { sent: boolean } };
  /** Interrupt (Ctrl-C) or stop a running command's whole process tree. */
  "terminal:signal": { request: { taskId: string; callId: string; signal: TerminalSignal; project?: string }; response: { sent: boolean } };
  /**
   * Run a command line in the conversation's workspace as the person (decision 0028, ruling 8): no
   * permission set is asked. It is a terminal like any other, `by: "you"`, and the person's next
   * message carries it to the agent.
   */
  "terminal:run": { request: { taskId: string; command: string; project?: string }; response: TerminalSummary };
  /**
   * The processes of a scope (decision 0032, "The view"): one task's, a project's, every project's, or
   * the machine's placed as the process tools place them (`jaira`, `user`, `group` with `group`,
   * `system`, `all`). Live ones first, then the newest. This engine's memory: `process:state`,
   * `process:stats` and `process:gone` keep it current. A machine scope this machine cannot place is
   * refused, saying why.
   */
  "process:list": { request: ProcessListRequest; response: ProcessListAnswer };
  /** The same scope as a tree: each process and what it started, an escaped one under the program that started it. */
  "process:tree": { request: ProcessListRequest; response: ProcessTreeNode[] };
  /** One process, by its key or its process task's id; null when the engine no longer keeps it. */
  "process:get": { request: { key?: string; taskId?: string; project?: string }; response: ProcessSummary | null };
  /**
   * What a process printed from `since` (default: what is kept): its terminal's output for one JaiRA
   * spawned, else followed from the first read where it writes to a file or a Windows console. Reading
   * here never moves the agent's place (`read_process`).
   */
  "process:read": { request: { key: string; since?: number; project?: string }; response: ProcessReadAnswer };
  /**
   * Stop a process and what it started (`stop`), or send it Ctrl-C (`interrupt`). The person's: no
   * permission set is asked. Refused for JaiRA's own and the operating system's, saying why
   * (`stopped: false`, `why`).
   */
  "process:stop": { request: { key: string; signal?: TerminalSignal; project?: string }; response: { stopped: boolean; why?: string } };
  /** Watch a machine process (from a machine scope): a process task of origin `watched`, with no parent, until unwatched or it is gone. */
  "process:watch": { request: { pid: number; project?: string }; response: ProcessSummary };
  "process:unwatch": { request: { key: string; project?: string }; response: { unwatched: boolean } };
  /**
   * "Tell Claude when it prints…": arm a one-shot regular expression (its source, and `flags` such as
   * `i`) on a task's process. When a line it prints matches, the task is sent a message on the person's
   * behalf naming the process, the line and a few around it; then it is disarmed. Refused for a
   * process with no task, one that has ended, and one whose output cannot be read.
   */
  "process:tellWhen": { request: { key: string; pattern: string; flags?: string; project?: string }; response: ProcessSummary };
  "process:tellCancel": { request: { key: string; project?: string }; response: ProcessSummary | null };
  /**
   * A window started (`true`) or stopped (`false`) showing processes' CPU, memory and ports. While at
   * least one does, the engine samples the running ones every couple of seconds; with none, slowly.
   */
  "process:sampling": { request: { watching: boolean }; response: void };
  /**
   * The composer's settings changed: they are the conversation's now (`TaskMeta.chatSettings`), what
   * its composer opens with next time, and what its next message is sent with.
   *
   * While the conversation answers, the PERMISSION SET also applies from the next call of the turn or
   * run in flight, not from the next message. Only it moves — the model and the effort are the call's,
   * already made — and a turn has the tools it started with, so a set that allows one the turn began
   * without offers it from the next message. `changed` is how many calls in flight took it: `0` when
   * the conversation is not answering, which is not an error.
   */
  "chat:settings": { request: { taskId: string; project?: string; overrides: ChatSettings }; response: { changed: number } };
  /**
   * A task's conversation, whole — every turn of the chain, forks walked (see {@link ChatThreadView}).
   *
   * `null` for a task that holds no conversation to read: one that has never run, or whose states
   * only orchestrate. The Chat view's own tasks always have one after their first message.
   */
  /**
   * A part of the conversation ({@link threadPart}), the session saying where it starts
   * (`SessionView.first`): `last`, about its last `last` turns from the message that begins them; with
   * `before`, about `last` before that turn — the part above one held; `from`, every turn from that one.
   * Whole with none. A conversation of a few hundred turns was 14.5 MB whole, and a window draws its last
   * ten blocks (2026-12-01).
   */
  "chat:thread": { request: { taskId: string; project?: string; last?: number; before?: number; from?: number }; response: ChatThreadView | null };
  /**
   * Rename a task. The title is metadata — nothing about the run depends on it — so this is a write
   * to the task file and an invalidation, and it is refused for nothing.
   */
  "task:rename": { request: { taskId: string; title: string; project?: ProjectRef }; response: TaskSummary };
  /**
   * A page of what the app has said about itself — newest first, oldest continued through the page's
   * own `cursor` (see {@link LogPage}).
   *
   * Read from the NDJSON mirror rather than from memory, which is what makes the answer span every
   * launch on disk instead of the one you are in.
   */
  "log:list": { request: LogQuery | void; response: LogPage };
  /** The child processes a run started. */
  "job:list": { request: { project?: string; taskId?: string } | void; response: JobRow[] };
  /**
   * What one of them printed — POLLED, never pushed: a chatty child would flood the channel with
   * output nobody is looking at, and a fetch cannot flood.
   *
   * Whole each time, with no cursor. The capture keeps a head and a tail and REWRITES both on every
   * flush, so row ids change as a process runs — an `afterId` over them would re-deliver everything
   * and call it new. Two rows per stream is a cheap thing to re-read.
   */
  "job:output": {
    request: { project?: string; jobId: number; stream?: "stdout" | "stderr"; limit?: number };
    response: JobOutputChunk[];
  };
  "interaction:pending": { request: void; response: PendingInteraction[] };
  "interaction:submit": { request: SubmitInteractionRequest; response: { requestId: string } };
  /**
   * The UI functions a task's snapshot froze (decision 0035), by the name its workflow calls them:
   * what each takes and, for one that can be asked, what it answers. Empty for a task that has none.
   */
  "ui:functions": { request: { taskId: string; project?: string }; response: Record<string, UiFunctionInfo> };
  /**
   * One UI function's code as the task's snapshot froze it: CommonJS whose `require` is the window's
   * (`react`, `react/jsx-runtime`, `react-native`). `null` when the task froze no function of that name.
   */
  "ui:module": { request: { taskId: string; name: string; project?: string }; response: UiModuleCode | null };
  /**
   * The js/ts module files a task's start refused over, from the last attempt (SPEC §7.5.5).
   *
   * A separate READ rather than data on the rejection, because an Electron IPC rejection carries a
   * message and nothing else — every own property of the error is dropped in serialization. So
   * `task:start` fails with the human-readable message it always did, the service keeps the list,
   * and a renderer that wants to ASK comes back for it.
   */
  "functions:pending": { request: { taskId: string; project?: string }; response: ModuleApproval[] };
  /**
   * Approve module files by path, then rebuild the process's symbol index.
   *
   * The rebuild is not optional and not the caller's to remember: the index was built gated on an
   * approval that did not exist, so without it the retried start fails exactly as the first did.
   */
  "functions:approve": { request: { files: string[]; project?: string }; response: { approved: number } };
  "approval:pending": { request: void; response: PendingApproval[] };
  "approval:submit": { request: SubmitApprovalRequest; response: { requestId: string } };
  "question:pending": { request: void; response: PendingQuestion[] };
  "question:submit": { request: SubmitQuestionRequest; response: { requestId: string } };
  /**
   * Transitions waiting on a gesture (`on_user_event`) — read by the board to decide which cards can
   * be picked up and which columns will take them.
   *
   * A LIST rather than a request-and-answer pair like the three channels above it, because nothing is
   * shown when one arrives: the wait changes what the board AFFORDS, and a person answers it by doing
   * the ordinary thing the affordance now allows.
   */
  "userEvent:pending": { request: void; response: PendingUserEvent[] };
  /** The gesture happened — the card was dropped where this wait was offering. */
  "userEvent:deliver": { request: { requestId: string }; response: { requestId: string; delivered: boolean } };
  /**
   * `task_move`, published (decision 0005): a person moved this task to a state. Answers the
   * transition waiting on exactly that when one is; otherwise hands the running task a directed
   * transition (held until its running state ends, unless `skip`), or reopens a task that is not
   * running to take it. Refused — rejected with the reason — when the move cannot be made.
   */
  "task:move": { request: TaskMoveRequest; response: TaskMoveResult };
  /**
   * FAST-FORWARD (decision 0005 §4): run the task's machine to a state ahead of where it stands, with
   * its controlling conversation answering what comes up — each answer marked and a rewind point,
   * never an approval — and Skip showing. What `task:connect` hands a forward move; exposed on its
   * own for a caller that already knows the move. Rejected with the reason when it cannot be run.
   */
  "task:fastForward": { request: TaskFastForwardRequest; response: TaskFastForwardResult };
  /**
   * SKIP, from the fast-forward strip: interrupt what is running and enter the target directly,
   * recording what was stepped over `skipped`. The jump is journaled before anything is aborted.
   */
  "task:skip": { request: { taskId: string; project?: ProjectRef }; response: TaskMoveResult };
  /**
   * "Answer it yourself": take back an answer the conversation gave — stop a fast-forward still
   * running, then rewind to the `jaira.answered` row (`at`), so the state asks the person again.
   */
  "task:answerYourself": { request: { taskId: string; at: number; project?: ProjectRef }; response: { taskId: string } };
  /**
   * ADOPT (decision 0005 §2): a task that ran alone becomes the child of a NEW task in a workflow
   * that mounts its state — mirror rows in the parent's journal, nothing copied. With `dryRun` it
   * changes nothing and answers with the same shape, so a hover can say what a drop will do. A
   * refusal is an ANSWER (`ok: false`), not a rejection: schema misfit, a hole, a missing input.
   */
  "task:adopt": { request: TaskAdoptRequest; response: TaskAdoptResult };
  /**
   * CONNECT (decision 0005 §1): send a task to a state, finding or making the workflow that relates
   * the two — a move within its workflow, an adoption into a real one, or a modification of its
   * frozen copy. With `dryRun` it changes nothing and answers the same shape, which is what a board
   * asks once per column while a card hovers. A refusal is an ANSWER (`ok: false`): the inputs that
   * do not bind with their schemas, the workflows to choose between, a forward move that needs `skip`.
   */
  "task:connect": { request: TaskConnectRequest; response: TaskConnectResult };
  /** Take a connect back, with the token it handed out: un-adopt, or rewind to before the move. */
  "task:connectUndo": { request: TaskConnectUndoRequest; response: TaskConnectUndoResult };
  /** "From a task…": the earlier tasks' outputs that fit each slot's schema. */
  "task:inputSources": { request: InputSourcesRequest; response: InputSourcesResponse };
  /** A task's merge requests, for the gate's remote strip (decision 0004). Reads nothing from the forge. */
  "remote:status": { request: { taskId: string; project?: ProjectRef }; response: RemoteStatusView[] };
  /** "Check now": read the forge for this task's awaited requests, then answer as `remote:status` does. */
  "remote:check": { request: { taskId: string; project?: ProjectRef }; response: RemoteStatusView[] };
  /**
   * Reply on a forge thread from the reviewer, while the gate is open — "replying here posts there".
   * Posted as the connection's token owner; optionally resolves the thread. Answers as `remote:check`
   * does, after re-reading, so the reply comes back as the forge's own copy of it.
   */
  "remote:reply": { request: { taskId: string; key: string; thread: string; body: string; resolve?: boolean; project?: ProjectRef }; response: RemoteStatusView[] };
  "workflow:browse": { request: { project?: ProjectRef } | void; response: WorkflowBrowser };
  "workflow:read": { request: ReadWorkflowRequest; response: WorkflowSource };
  "workflow:write": { request: WriteWorkflowRequest; response: WorkflowSource };
  /** Switch a state off or back on, in one layer (decision 0021). Answers with the file after — `exists: false` when Enable removed it. */
  "workflow:setDisabled": { request: SetWorkflowDisabledRequest; response: WorkflowSource };
  /** Rename, duplicate, or copy a state into the other layer. */
  "workflow:move": { request: MoveWorkflowRequest; response: WorkflowMutationResult };
  /** Which of the description and the state files has moved since they were last in step. */
  "workflow:syncStatus": {
    request: { layer: WorkflowLayer; path: string; text?: string; project?: ProjectRef };
    response: WorkflowSyncStatus;
  };
  /**
   * Run the sync. Nothing is written: the result is a proposal the renderer holds as drafts, which
   * is what makes a model's rewrite of someone's document something they read before it lands.
   */
  "workflow:sync": { request: WorkflowSyncRequest; response: WorkflowSyncResult };
  /** Abort a sync in flight. A model call is long enough that a UI without this is a UI that hangs. */
  "workflow:syncCancel": { request: void; response: { canceled: boolean } };
  /**
   * Health-check the configured provider routes WITHOUT calling one.
   *
   * A route has no `--version` to run, so this reports exactly what can be observed for nothing:
   * whether the named credential resolves and where from, whether a local server ANSWERS its ready
   * URL, whether the weights a route names exist on disk and have a loader installed. `not-checked`
   * where nothing could be observed — reporting an unverifiable route as healthy is the failure this
   * surface exists to prevent, and a check must never spend money.
   */
  "model:probe": { request: void; response: ProbeResult[] };
  /**
   * Ask the well-known local servers — Ollama, LM Studio, llama.cpp's server, vLLM, Jan — for their
   * models, all at once with a short deadline each, and say which one the `local` route uses.
   *
   * On demand only (the page opening, Re-check): nothing polls. `baseURL` is the URL to compare with
   * in place of the configured one — the field as typed, before it is saved.
   */
  "model:probeLocal": { request: { baseURL?: string } | void; response: LocalServerDiscovery };
  /**
   * Stat each `embedded` weights file, and say whether the loader package resolves — the embedded
   * route's startup check, one row per model. `weights` checks entries as typed, before they are
   * saved; absent, the configured ones are checked.
   */
  "model:checkWeights": { request: { weights?: Record<string, { modelPath: string }> } | void; response: EmbeddedWeightsReport };
  /**
   * Where other tools on this machine keep MCP servers — Claude Code, the project's `.mcp.json`,
   * Claude Desktop, Cursor, VS Code — and whether a known local server answers on its port. READ only:
   * nothing a source lists is started (Settings → Connections → MCP servers, "Add").
   */
  "mcp:detect": { request: void; response: McpDetectedSource[] };
  /**
   * Each configured server's state and tools. This STARTS the servers the person added — never a
   * detected one — so it is cached in main: asked again when the servers' configuration changed, or
   * when `recheck` says so (the section's Re-check).
   */
  "mcp:tools": { request: { recheck?: boolean } | void; response: McpToolsReport };
  /**
   * What can answer a prompt here, as last observed — routes, executors, and the chosen default.
   *
   * The CACHED snapshot. The checks behind it run by themselves at startup, at project open and after
   * every configuration write, so a screen that shows availability reads it rather than asking for
   * it: the app should already know, and a user should not have to press anything to find out.
   */
  "availability:read": { request: void; response: AvailabilitySnapshot };
  /**
   * Sign an agent in with its own login command (`claude auth login`, `codex login`), which opens the
   * browser. Answers when the command exits — minutes, when someone takes their time — and a fresh
   * availability check follows it, so the logins list redraws from what the agent now reports.
   */
  "executor:signIn": { request: { name: string }; response: SignInOutcome };
  /** Give up on a sign-in still waiting on the browser: its command is killed. */
  "executor:cancelSignIn": { request: { name: string }; response: void };
  /** Sign an agent out (`claude auth logout`, `codex logout`) — machine-wide, the agent's terminal included. */
  "executor:signOut": { request: { name: string }; response: SignInOutcome };
  /**
   * Make claude a long-lived sign-in with its own `claude setup-token` (the browser, as Sign in) and keep
   * the token in the keychain, where every claude JaiRA starts is handed it. Never renewed, so nothing
   * wipes it. Cancelled with `executor:cancelSignIn`; a fresh availability check follows.
   */
  "executor:setUpToken": { request: { name: string }; response: SignInOutcome };
  /** Keep a long-lived token made with `claude setup-token` in a terminal; an empty one removes it. */
  "executor:saveToken": { request: { name: string; token: string }; response: SignInOutcome };
  /**
   * Install an agent JaiRA knows how to install (claude, codex, gemini, agy, muse, opencode) the way named — one of its probe's
   * `install.install` — or by the path of keys `choice` names through its probe's `install.choices`,
   * each step in turn (Node.js, then npm's install of the agent); with neither, update it the way it was
   * installed (its probe's `install.update`; a broken install is reinstalled). Main decides each command
   * from what is on the machine when that step starts; the request never carries one. Answers when the
   * last installer exits — a download, so a minute or more — with where the binary is now, and a fresh
   * availability check follows it.
   */
  "executor:install": { request: { name: string } & AgentInstallRequest; response: AgentInstallOutcome };
  /** Give up on an install or update still running: the installer is killed. */
  "executor:cancelInstall": { request: { name: string }; response: void };
  /**
   * Install one of the git programs (git, gh, glab) the way named — one of its check's
   * `install.install` — or, with no way named, update it the way it was installed. As `executor:install`:
   * main decides the command from what is on the machine, answers when the installer exits, and a fresh
   * availability check follows. Apple's Command Line Tools install in a window of their own, so that way
   * answers once git is there (or on Cancel).
   */
  "gitCli:install": { request: { name: GitCliName } & AgentInstallRequest; response: AgentInstallOutcome };
  /** Give up on a git program's install still running: the installer is killed, or the wait for Apple's ends. */
  "gitCli:cancelInstall": { request: { name: GitCliName }; response: void };
  /**
   * Settings → Connections → Engines, and Models → Library: llama.cpp's `llama-server`s on this machine (JaiRA's own
   * installs in `<base>/system/engines`, Unsloth Studio's, the PATH's), the prebuilt builds that run
   * here, and the GGUFs in Hugging Face's cache — looked at with the framework's
   * `@mist-weaver-framework/connections/engines` and drawn from settings-ui's `enginesModel` and `library`. `refresh`
   * reads the releases again even within the hour they are kept. Never refused: what could not be asked
   * is said in the view. This machine's.
   */
  "localEngines:look": { request: { refresh?: boolean } | void; response: EnginesView };
  /**
   * Install one of the builds the last look offered (`EngineInstallView.build`), into JaiRA's engines
   * folder. What it says as it goes is `install:output` of target `{ kind: "engine", name: build }`;
   * answers when it is installed (or failed, or was cancelled), with the machine looked at again.
   */
  "localEngines:install": { request: { build: string }; response: LocalEngineOutcome };
  /** Give up on a build's install still running: its download stops and what it left is removed. */
  "localEngines:cancelInstall": { request: { build: string }; response: void };
  /**
   * Serve local models with this engine (`EngineRowView.key`) from now on; a model the `local` route
   * serves from here is served with it, written into `layer` as `localEngines:serve` writes.
   */
  "localEngines:use": { request: { engine: string; layer: ConfigLayer; project?: ProjectRef }; response: EnginesView };
  /** Remove a build JaiRA installed (`store:<id>` keys only): another program's engine is that program's. */
  "localEngines:remove": { request: { engine: string }; response: EnginesView };
  /**
   * Serve a model found here (`EngineModelView.path`) on the `local` route — `models.routes.local` set to
   * a loopback URL and a `serve` block the router starts on the first `local/…` call — in `layer` (and
   * `project`, as `config:write`); its port kept when the route already serves one, else one nothing
   * holds. `null` stops: a route with a `serve` block is unset, one set by its URL alone is left. A
   * server started for what is no longer served stops (`@declarative-ai/llm`'s `ServedRouters`).
   */
  "localEngines:serve": { request: { model: string | null; layer: ConfigLayer; project?: ProjectRef }; response: EnginesView };
  /**
   * A model's launch options (`EngineModelView.options`' Apply, settings-ui's `engine-options`): `profile`
   * remembered for the model found here (`EngineModelView.path`) in JaiRA's engines store — the
   * framework's `rememberProfile`; `{}` forgets it, back to the defaults — and the machine looked at
   * again, so the view's `options.profile` and `options.command` say it. When the `local` route (in
   * `project`'s settings) serves that model, it is written again in `layer` as `localEngines:serve`
   * writes it, with the profile (`serve.profile`, and its flags in `serve.args`): the server started for
   * the old one stops, and the next `local/…` call starts it with the new options.
   */
  "localEngines:options": { request: { model: string; profile: ServeProfile; layer: ConfigLayer; project?: ProjectRef }; response: EnginesView };
  /**
   * The Library's Hugging Face part (settings-ui's `onHub`): a search, or a repo's quants
   * with their size, whether each fits this machine (the machine of the last `localEngines:look`) and
   * what the cache already holds of it — the framework's `answerHub`. Never refused: a failure is a
   * `hub-error` answer, in a sentence. This machine's.
   */
  "localEngines:hub": { request: HubRequest; response: HubAnswer };
  /**
   * Download a quant (`HubQuantView.download`, `EngineModelView.rest`) into the folder new models go in
   * (`models.folders.install`, else Hugging Face's cache), or `into`, one of the view's `folders` that is
   * `installable`: the framework's `downloadModel`, resumable, checked, over several connections. What it says as it goes is
   * `install:output` of target `{ kind: "model", name: <its download subject> }` (`model:<repo>:<quant>`,
   * `downloadSubjectOf`); answers when it is whole (or failed, or was cancelled), with the machine looked
   * at again. One at a time per quant.
   */
  "localEngines:download": { request: { repo: string; revision: string; quant: string; into?: string }; response: LocalModelDownloadOutcome };
  /** Give up on a download still running (by its subject, `model:<repo>:<quant>`): what it fetched stays, for the next to resume. */
  "localEngines:cancelDownload": { request: { subject: string }; response: void };
  /**
   * Delete a model found here (`EngineModelView.path`) from Hugging Face's cache, and the blobs nothing
   * else uses — the framework's `removeModel`. Refused, in its sentence, for the one the `local` route
   * serves (in `project`'s settings, else the focused one's), one not among those found, or one outside
   * a Hugging Face cache folder. Answers with the machine looked at again.
   */
  "localEngines:removeModel": { request: { model: string; project?: ProjectRef }; response: EnginesView };
  /**
   * Settings → Connections → Engines, and Models → Library, for speech: whisper.cpp's `whisper-server` and
   * audio.cpp's `audiocpp_server` on this machine (JaiRA's own installs in `<base>/system/engines/speech`,
   * Unsloth Studio's, the PATH's), the builds that run here, the curated speech models with what of each
   * Hugging Face's cache holds, and what serves dictation and reading aloud (`models.speech` in
   * `project`'s settings, else the focused one's) — the framework's `lookAtSpeech` and `speechViewOf`,
   * drawn from the same models. `refresh` reads the releases again even within the hour they
   * are kept. Never refused: what could not be asked is said in the view. This machine's.
   */
  "speech:look": { request: { refresh?: boolean; project?: ProjectRef } | void; response: SpeechView };
  /**
   * Install one of the speech builds the last look offered (`SpeechInstallView.build`) into JaiRA's
   * speech store, the framework's `installSpeechEngine`. What it says as it goes is `install:output` of
   * target `{ kind: "speech", name: "speech-engine:<kind>" }`; answers when it is installed (or failed,
   * or was cancelled), with the speech part looked at again. One at a time per kind.
   */
  "speech:install": { request: { build: string }; response: SpeechJobOutcome };
  /** Give up on a kind's speech install still running (settings-ui's `speech-cancel-install`). */
  "speech:cancelInstall": { request: { kind: SpeechEngineKind }; response: void };
  /**
   * Serve a kind with this speech engine (`SpeechEngineRowView.key`) from now on; a speech route of its
   * kind is written again with it, in `layer` (and `project`), as `speech:use` writes it.
   */
  "speech:useEngine": { request: { engine: string; layer: ConfigLayer; project?: ProjectRef }; response: SpeechView };
  /** Remove a speech engine JaiRA installed (`store:<id>` keys only), refused while a speech route serves with it. */
  "speech:removeEngine": { request: { engine: string; project?: ProjectRef }; response: SpeechView };
  /**
   * Download a catalog speech model (`SpeechModelView.entry`), into a folder as `localEngines:download`, the framework's
   * `downloadSpeechModelJob`. What it says as it goes is `install:output` of target `{ kind: "speech",
   * name: "speech-model:<entry>" }`; answers when it is whole (or failed, or was cancelled), with the
   * speech part looked at again. One at a time per model.
   */
  "speech:download": { request: { entry: string; into?: string }; response: SpeechJobOutcome };
  /** Give up on a speech model's download still running (by its entry): what it fetched stays, for the next to resume. */
  "speech:cancelDownload": { request: { entry: string }; response: void };
  /** Delete a speech model (by its entry) from Hugging Face's cache, whole or in part; refused, in the framework's sentence, while a route of `project`'s settings serves it. */
  "speech:removeModel": { request: { model: string; project?: ProjectRef }; response: SpeechView };
  /**
   * Put a model found here (its path) on dictation (`transcribe`) or reading aloud (`speak`), served with the
   * engine in use for its kind: the model under its name in `models.speech`, an alias of it, and the last line of
   * the family, written into `layer` (and `project`) as `config:write` writes; `voice` (reading aloud) is one of
   * the model's, and is the alias's. With `alias`, only an alias of that name is made. `null` takes the family out
   * of the layer: nothing does it then.
   */
  "speech:use": { request: { task: SpeechTask; model: string | null; voice?: string; alias?: string; layer: ConfigLayer; project?: ProjectRef }; response: SpeechView };
  /**
   * Dictation: a WAV (16-bit PCM, any rate, mono or stereo; base64) turned into text by what the family
   * `transcribe` comes to (`project`'s settings, else the focused one's), its server started on the
   * first call and stopped after a few idle minutes. Refused when there is no such family. This machine's.
   */
  "speech:transcribe": { request: { wav: string; language?: string; project?: ProjectRef }; response: { text: string; language?: string } };
  /**
   * Which of dictation and reading aloud has a family in `project`'s settings (else the focused one's):
   * what the composer may offer. Reads the settings alone — no release is looked up, no server started.
   */
  "speech:offer": { request: { project?: ProjectRef } | void; response: { transcribe: boolean; speak: boolean } };
  /** Reading aloud: `text` read by `model` (a name, or `speech/<name>`), else by what the family `speak` comes to, in `voice` (else the alias's, else the model's own), as a WAV (base64). This machine's. */
  "speech:speak": { request: { text: string; voice?: string; model?: string; project?: ProjectRef }; response: { wav: string } };
  /**
   * Sign in to a forge connection through the browser (RFC 8628's device flow), beside pasting a token.
   *
   * Answers as soon as the forge hands out a code — with the code, the page to type it on (already
   * opened in the browser) and when it dies — and keeps polling in main. How it ends arrives as the
   * `forge:signInFinished` push; on success the token is stored where a pasted one would be (the
   * connection's `credential`, keychain first), marked as OAuth, and availability is re-checked, so the
   * connection's check names the account. A second start while one waits answers with the one waiting.
   * No OAuth app for the connection (its `oauthClientId`, or JaiRA's own on a public host) is an `ok: false` answer.
   */
  "forge:signIn": { request: { connection: string }; response: ForgeSignInStart };
  /** Give up on a forge sign-in still waiting; it ends as `canceled`. Nothing waiting is not an error. */
  "forge:cancelSignIn": { request: { connection: string }; response: void };
  /**
   * Open the page where the connection's GitHub App is installed, or its repositories chosen
   * (`ForgeCheck.githubApp`), and re-check the connection every few seconds until the install covers
   * every repository — so the row and Settings' board clear on their own once it is made there. `url`,
   * a page of the connection's host to open instead (a repository's owner, `forge-repo:` items).
   */
  "forge:installApp": { request: { connection: string; url?: string }; response: void };
  /** The forge sign-ins waiting on the person now — for a page opened while one is under way. */
  "forge:signIns": { request: void; response: ForgeSignInPending[] };
  /**
   * Disconnect a forge connection: remove its token from where the chain finds it (and its OAuth
   * mark and refresh token), then re-check. A token that comes from somewhere JaiRA does not write —
   * a shell variable, a committed `.env` — is an `ok: false` answer naming where it is.
   */
  "forge:signOut": { request: { connection: string }; response: ForgeSignOutOutcome };
  /**
   * Re-observe everything now — for a server that has since been started, or a key just installed.
   *
   * `recheck` is a PERSON asking (the Re-check button), which also clears the sign-in refusals runs
   * observed: pressing it is how someone says they signed an agent in again, which no check can see.
   */
  "availability:refresh": { request: { recheck?: boolean } | void; response: AvailabilitySnapshot };
  /**
   * What a model field runs as here and what it takes for reasoning (decision 0009): a preset resolves
   * to the model it would pick on this machine, a bare id to its route. `project` picks whose config.
   */
  /** What a message to these names would come to, with nothing sent (decision 0041). */
  "names:resolve": { request: { message: string; project?: ProjectRef; machine?: string }; response: NameTrialView };
  "model:parameters": { request: { model: string; project?: string }; response: ModelParametersView };
  /** The Catalog section: every source this machine could ask, and how its last asking went. */
  "catalog:status": { request: void; response: CatalogStatusView };
  /** Ask every source again now, whatever their age — the Catalog section's Refresh. Answers once done. */
  "catalog:refresh": { request: void; response: CatalogStatusView };
  /**
   * What the limits board knows about every account's allowance, and which account each route spends
   * (usage-readings contract). Machine-wide, like availability. Changes arrive as `limits:changed`.
   */
  "limits:read": { request: void; response: LimitsView };
  /** Ask an account for its windows now — what a person pressing Refresh wants. Answers when the refresh lands. */
  "limits:refresh": { request: { account: string }; response: LimitsView };
  /**
   * A meter came on screen, or went away. While at least one watches, the board refreshes a reading
   * that is too old by itself (rule 2); with nobody watching, nothing is fetched.
   */
  "limits:watch": { request: { watching: boolean }; response: void };
  /** The messages and runs waiting for an account's allowance, optionally for one task. */
  "waiting:list": { request: { project?: string; taskId?: string } | void; response: WaitingItem[] };
  /**
   * Act on one: `sendNow` (Send now anyway — try it straight away, spent or not), `drop` (delete it;
   * a waiting message's only cancel), `retry` (the "Try again at …" box, on or off).
   */
  "waiting:act": { request: { id: string; action: "sendNow" | "drop" | "retry"; retry?: boolean }; response: WaitingItem[] };
  /** Check a document against a registered schema — see {@link ValidateSchemaRequest}. */
  "schema:validate": { request: ValidateSchemaRequest; response: ValidateSchemaResult };
  /** Check values against the schemas a form is drawn from — see {@link SchemaCheckRequest}. */
  "schema:check": { request: SchemaCheckRequest; response: SchemaCheckResponse };
  /** Which registered schema a document already satisfies — see {@link DetectSchemaResult}. */
  "schema:detect": { request: DetectSchemaRequest; response: DetectSchemaResult };
  /** Read any file under a layer root as text. Refuses types that are not text. */
  "file:read": { request: ReadFileRequest; response: FileSource };
  /** A file a link in a conversation names, in the task's folder — see {@link ReadLinkedFileRequest}. */
  "file:readLinked": { request: ReadLinkedFileRequest; response: LinkedFile };
  /** Type-check one file against its real project — see {@link CheckFileRequest}. */
  "file:check": { request: CheckFileRequest; response: FileCheck };
  /** Where the symbol under the caret is defined — see {@link DefineFileRequest}. */
  "file:definition": { request: DefineFileRequest; response: FileDefinitions };
  /** Everywhere the symbol under the caret is used — see {@link FileReferences}. */
  "file:references": { request: DefineFileRequest; response: FileReferences };
  /** What the symbol under the caret IS — see {@link FileHover}. */
  "file:hover": { request: DefineFileRequest; response: FileHover };
  /** The text of a file the program resolved — see {@link SourceFileRequest}. */
  "file:source": { request: SourceFileRequest; response: { text?: string } };
  /**
   * Stop holding a file's unsaved buffer — the editor closed it.
   *
   * The checker keeps what is on screen so diagnostics follow typing, and a buffer nobody withdrew
   * would go on shadowing the file on disk for the whole session. That matters beyond the file
   * itself: a half-typed edit abandoned without saving would keep producing errors in every OTHER
   * file that imports it.
   */
  "file:release": { request: CheckTarget; response: void };
  /** Read one addressable value — see {@link ReadUriRequest}. Refused rather than guessed at. */
  "uri:read": { request: ReadUriRequest; response: UriContent };
  "artifact:serve": { request: ServeArtifactRequest; response: ServedArtifact };
  /**
   * Who this machine's git would attribute a commit to — what a review note is signed with.
   *
   * Answered from the project's repository so a per-repo `user.name` wins, falling back through
   * git's own precedence to the global one. Both fields are optional: an unset name is ordinary,
   * and the renderer shows a placeholder rather than refusing to let you comment.
   */
  "git:identity": { request: { project?: ProjectRef }; response: { name?: string; email?: string } };
  /** Everything one task produced, oldest first — what the artifacts panel lists. */
  "artifact:list": { request: { taskId: string; project?: ProjectRef }; response: ArtifactSummary[] };
  /** A task's published artifacts, each at its latest version, in the order they were first published (decision 0020). */
  "artifact:published": { request: { taskId: string; project?: ProjectRef }; response: PublishedArtifact[] };
  /** Every version of one published artifact, oldest first. */
  "artifact:versions": { request: { taskId: string; artifact: string; project?: ProjectRef }; response: PublishedVersion[] };
  /** What a published artifact holds at a version (its latest when absent): every file, by path. */
  "artifact:files": {
    request: { taskId: string; artifact: string; version?: number; project?: ProjectRef };
    /** `capabilities`: what that version declared (`{ downloads: {} }`), which the frame is granted. */
    response: { version: number; files: Record<string, string>; capabilities?: Record<string, unknown> };
  };
  /** A person's save in the canvas editor — a new version marked theirs. */
  "artifact:save": { request: SaveArtifactRequest; response: { version: number } | { refused: string; files: string[] } };
  /** The comments on one published artifact, oldest first (decision 0024). */
  "artifact:comments": { request: { taskId: string; artifact: string; project?: ProjectRef }; response: ArtifactComment[] };
  /**
   * A new comment. Sent to Claude (`toClaude`), it goes into the task's conversation as the person's
   * message, naming the artboard and the element; `failure` says why it could not, the comment kept.
   */
  "artifact:comment": { request: AddCommentRequest; response: { comment: ArtifactComment; failure?: string } };
  /** Resolve a comment, or open it again (`resolved: false`); or take it away (`removed`). */
  "artifact:settleComment": { request: { taskId: string; id: string; resolved?: boolean; removed?: boolean; project?: ProjectRef }; response: void };
  /**
   * Project files whose path matches a query — what an `@` in the composer completes against.
   *
   * The PROJECT's files, not `.jaira/`'s: `files:tree` answers the other question and is what the
   * Files view browses. A conversation about a checkout is about its source, so this walks the
   * working tree, skipping the directories nobody means (`.git`, `node_modules`, build output) and
   * stopping at a bounded number of results — a mention picker is a way of finding a path you
   * already have in mind, not a search engine.
   */
  "file:find": {
    request: { query: string; project?: ProjectRef; limit?: number };
    response: { paths: string[]; truncated: boolean };
  };
  /** Review a task's worktree edits as a changeset — see {@link ReviewChangesRequest}. */
  "changeset:review": { request: ReviewChangesRequest; response: ReviewChangesResult };
  /** What a task changed, grouped — see {@link TaskChangesRequest}. */
  "task:changes": { request: TaskChangesRequest; response: TaskChangeLog };
  /** Review a sync's proposed files through the same gate — see {@link ReviewSyncRequest}. */
  "changeset:reviewSync": { request: ReviewSyncRequest; response: ReviewChangesResult };
  /** Write any file under a layer root. Unparsed — see {@link WriteFileRequest}. */
  "file:write": { request: WriteFileRequest; response: FileSource };
  /** Keep a map as a new permission set file in a bucket — see {@link SavePermissionSetRequest}. */
  "permissionSet:save": { request: SavePermissionSetRequest; response: PermissionSetChoice };
  /**
   * Every permission set, layer by layer, and which states name each — what Settings → Permission sets draws.
   *
   * `usedBy: false` leaves out the "used by" scan, which reads every state file under every layer:
   * the state editor's Tools field wants the permission sets and nothing else, and pays for a directory
   * walk of the permission sets alone.
   */
  "permissionSets:read": { request: { project?: ProjectRef; machine?: string; usedBy?: boolean }; response: PermissionSetsView };
  /** Save a whole permission set into a layer — see {@link WritePermissionSetRequest}. */
  "permissionSets:write": { request: WritePermissionSetRequest; response: WritePermissionSetResult };
  /** Delete a layer's override of a permission set — see {@link ResetPermissionSetRequest}. */
  "permissionSets:reset": { request: ResetPermissionSetRequest; response: { file: string } };
  /** Whether each call is one the project's read-only set lets through, by id; `null` where no set holds it — see {@link JudgeReadOnlyRequest}. */
  "permissionSets:judgeReadOnly": { request: JudgeReadOnlyRequest; response: Record<string, boolean | null> };
  /**
   * Every permission set FILE as the set browser draws it (decision 0023 §4.1): scopes → buckets → sets,
   * each with its icon and whether it is in the stack named — `permissionSet` (a composer's settings), or
   * the conversation `taskId` keeps — with the runtime scope when a task is named.
   */
  "permissionSets:tree": { request: PermissionSetTreeRequest; response: PermissionSetTree };
  /** One set file's OWN lines — what a segment's popover draws under its crumbs (ruling 10). */
  "permissionSets:own": { request: { project?: ProjectRef; reference: string }; response: OwnPermissionSet };
  /** A stack COMPOSED, every line with the layer that decided it and each place with its own (§7.4 "Everything"). */
  "permissionSets:stack": { request: PermissionSetTreeRequest; response: PermissionStackView };
  /** Save a stack as a set file — its `layers` and its tools layer's own lines (§7.4 "save this stack as a set"). */
  "permissionSets:saveStack": { request: SavePermissionStackRequest; response: PermissionSetTreeSet };
  /**
   * Let go of this task's answers "for this run" — the runtime layer (§4.1, the `runtime` segment):
   * those `keys` name (`width`, or `width @ place`, as {@link PermissionStackView.runtime} lists them),
   * or every one when `keys` is absent (`clear`). Answers what is kept after.
   */
  "permissionSets:forgetRuntime": { request: { project?: ProjectRef; taskId: string; keys?: string[] }; response: Record<string, string> };
  /**
   * What Settings → Tools → Events shows (decision 0010 §2): the project's git remotes from its own
   * `.git/config` — or the shared root's, with no project named — each with its connection and how
   * the repository watcher stands with it, and what has arrived per event. Read-only; asks no forge.
   */
  "events:status": { request: { project?: ProjectRef; machine?: string }; response: EventsStatusView };
  /** Where one of a project's webhooks is reached (decision 0038); `renew` gives it a new address, ending the old one. */
  "events:webhook": { request: { project?: ProjectRef; machine?: string; hook: string; renew?: boolean }; response: WebhookAddress };
  /**
   * The notices the events tasks posted in this process, oldest first — the backlog a window reads
   * once before following `notice:posted`. Machine-wide: every open project's, and Shared's.
   */
  "notices:list": { request: void; response: EventsNotice[] };
  /** The agent using the mouse and keyboard now (decision 0019, ruling 6), if one is — then follow `desktop:driving`. */
  "desktop:driving": { request: void; response: DesktopDriving | null };
  /** The band's Stop: end the input call, and keep that task off the mouse and keyboard until the person next writes to it. */
  "desktop:stop": { request: void; response: void };
  /** Create a plain file or a directory under a layer root, addressed by path. */
  "file:create": { request: CreateFileRequest; response: { file: string } };
  /** Rename or move a file or directory within a layer root. Refuses when it would break referrers. */
  "file:rename": { request: RenameFileRequest; response: FileMutationResult };
  /** Delete a file or directory under a layer root. Refuses when it would break referrers. */
  "file:delete": { request: DeleteFileRequest; response: FileMutationResult };
  /** Delete a state file. Refuses while other states reference it, unless `force`. */
  "workflow:delete": {
    request: { stateId: string; layer: WorkflowLayer; force?: boolean; project?: ProjectRef; machine?: string };
    response: WorkflowMutationResult;
  };
  /**
   * Show a file in the OS file manager.
   *
   * Here rather than in the renderer because opening a file manager is Electron's `shell`, and the
   * renderer has no Node integration — which is the property that makes the IPC boundary a security
   * boundary rather than a convention.
   */
  "shell:reveal": { request: { file: string }; response: { file: string } };
  /**
   * Save bytes the RENDERER already holds, through the OS save dialog.
   *
   * Base64 rather than a string, because the things worth downloading are not all text — a
   * rasterised SVG is a PNG — and a channel that took text would need a second one the first time
   * somebody asked to save an image. `file` is null when the dialog was dismissed, which is an
   * outcome and not a failure: a cancelled save must not raise where a caller would report it.
   */
  "shell:saveFile": { request: SaveFileRequest; response: { file: string | null } };
  /** An artboard saved as PNG or PDF (decision 0020 §5) — the desktop's: it needs a window to draw it in. */
  "shell:exportArtboard": { request: ExportArtboardRequest; response: { file: string | null } };
  /**
   * Save whatever is at a URL, letting Chromium fetch it.
   *
   * The case {@link SaveFileRequest} cannot cover: an image inside a sandboxed artifact frame, whose
   * bytes the renderer cannot read — an opaque-origin document is exactly what it must not be able
   * to reach into. The browser already has them, so it does the fetching and the saving both.
   */
  "shell:download": { request: { url: string }; response: { started: boolean } };
  /**
   * Copy the image under a point to the clipboard, in window coordinates.
   *
   * By POSITION rather than by URL, which looks indirect and is the only thing that works: this has
   * to serve images inside artifact frames too, and it is Chromium that knows what is under a point
   * in a frame it is compositing. It also gets the decoding for free — a copied image has to reach
   * the clipboard as a bitmap, and every format the page could display is already decoded.
   */
  "shell:copyImageAt": { request: { x: number; y: number }; response: { copied: boolean } };
  /**
   * The four edit verbs, performed by the BROWSER on whatever has focus.
   *
   * `paste` is why this is a channel at all: `document.execCommand("paste")` is refused in web
   * content, and reading the clipboard from script asks a permission for a gesture the person just
   * made explicitly. Doing all four the same way is then simply consistent — Chromium already knows
   * what is focused, including when what is focused is inside an artifact frame, and matching its
   * own behaviour is the point of offering these at all.
   */
  "shell:edit": { request: { verb: "cut" | "copy" | "paste" | "selectAll" }; response: { verb: string } };
  /**
   * Act on the misspelled word a right-click landed on: put one of Chromium's suggestions in its place
   * (`replace`), or teach the spellchecker the word so it stops being marked (`learn`).
   *
   * The browser's, for the same reason as `shell:edit`: the replacement is an editing command on the
   * focused field — undoable, and heard by the field as typing — and the dictionary is the session's.
   */
  "shell:spelling": { request: { verb: "replace" | "learn"; word: string }; response: { done: boolean } };
  "history:size": { request: { project?: ProjectRef } | void; response: HistorySize };
  "history:prune": { request: PruneRequest; response: PruneResult & { remaining: HistorySize } };
  /**
   * What a project's learning measures (decision 0029, "Revisit when"): its lessons and the Shared
   * layer's — recurrence, applied and turned down — corrections per conversation, lessons more than one
   * project learned, and how often running work found a place to take a newer version. `revisit` names
   * the decision's conditions the numbers show.
   */
  "learning:measures": { request: { project?: string }; response: LearningMeasures };
  /**
   * The window's own state — panes, folds, read marks, the log policy, the open projects. Readable with
   * no project open. How the app LOOKS is not here: it is the `appearance` block of the layered
   * configuration (`config:read`), whose personal layer is `personal-settings.json`.
   */
  "settings:read": { request: void; response: JairaSettings };
  "settings:write": { request: Partial<JairaSettings>; response: JairaSettings };
  /**
   * `project` as {@link WriteConfigRequest.project} ({@link SHARED_SESSION}: no project); `machine` reads
   * another machine's layers, there.
   */
  "config:read": { request: { project?: ProjectRef; machine?: string } | void; response: ConfigView };
  "config:write": { request: WriteConfigRequest; response: ConfigView };
  "executor:list": { request: void; response: ExecutorInfo[] };
  /** Health-check executors. Without `name`, every one of them. */
  "executor:probe": { request: { name?: string } | void; response: ProbeResult[] };
  "secret:capabilities": { request: void; response: SecretCapabilities };
  "secret:set": { request: SetSecretRequest; response: { name: string; target: SecretTarget } };
  /**
   * The build's third-party notice manifest (`dist/client/third-party-licenses.json`), parsed but
   * NOT checked: the Licenses page decodes it (`decodeThirdPartyLicenseManifest`) and shows what a
   * refusal says. Refused when the client was built without it.
   */
  "licenses:read": { request: void; response: unknown };
  /** The app's own updates (decision 0011 §4): where the updater stands. */
  "update:state": { request: void; response: UpdateState };
  /** Read the feed now, rather than at the next hourly check. */
  "update:check": { request: void; response: UpdateState };
  /** Download the available update. A platform that installs by hand (`manual`) downloads nothing. */
  "update:download": { request: void; response: UpdateState };
  /**
   * The Update button: downloads the available update if it is not yet, then restarts to install it
   * the way `when` says. `wait` (the default, the button itself) restarts once no run is working and
   * no chat turn is being answered — at once when nothing is — and `cancel` stops waiting; `pause`
   * suspends the runs, which resume after the restart; `later` ("Not now") leaves it to the next quit;
   * `now` restarts only when nothing is going, and otherwise answers `busy`. Any quit installs a
   * downloaded update. A run waiting on a person counts as paused, not going.
   */
  "update:install": { request: { when?: UpdateRestartChoice } | void; response: UpdateRestartAnswer };
  /** Hide the notice for this version; a newer one shows it again. */
  "update:dismiss": { request: { version: string }; response: UpdateState };
  /**
   * What is going now — runs working and chat turns being answered — which is what the Update menu
   * offers its choices by ("Wait + update" with work going, "Update now" with none). Asked when the
   * menu opens; `busy` in the state is only kept while an update is waiting.
   */
  "update:busy": { request: void; response: UpdateBusy };
  /** Where a quit attempt stands (`quit:changed` carries each change) — for a window that was reloaded. */
  "quit:state": { request: void; response: QuitState };
  /**
   * The person's answer to the quit dialog, or to the waiting strip: `wait` quits once nothing is
   * working, `now` quits as any quit does, `cancel` stays.
   */
  "quit:answer": { request: { choice: QuitChoice }; response: QuitState };
  /** The window drew the quit dialog; without this soon after asking, main asks with the OS's own box. */
  "quit:shown": { request: void; response: void };
  /** The downloadable plugins (decision 0011 §6), as this machine sees them. Empty when the build ships no manifest. */
  "plugin:list": { request: void; response: PluginStatus[] };
  /**
   * Download this build's version of a plugin (and its base, for a variant). Answers when it ends;
   * progress and a failure arrive in `plugin:changed` and in the plugin's `progress`/`error`.
   */
  "plugin:install": { request: { id: PluginId }; response: PluginStatus[] };
  /** Remove a plugin (a base takes its variants with it), and every package nothing else uses. */
  "plugin:remove": { request: { id: PluginId }; response: PluginStatus[] };
  /** Settings' warnings and errors (`./health`), errors first. */
  "health:list": { request: void; response: HealthItem[] };
  /** Hide one until its condition clears. */
  "health:dismiss": { request: { id: string }; response: HealthItem[] };
  /** Dismiss everything shown (the card's "Dismiss all"). */
  "health:dismissAll": { request: void; response: HealthItem[] };
  /** Whether the `jaira` command is on this machine's PATH (decision 0011 §7). */
  "cli:status": { request: void; response: CliCommandStatus };
  /** Put it there where the app can (macOS asks for an administrator's password). */
  "cli:install": { request: void; response: CliCommandStatus };
  /** Where this window's engine runs (decision 0012 §5). */
  "engine:status": { request: void; response: EngineStatus };
  /**
   * The device a desktop window is, for what the engine keeps per device (decision 0018 §9: its layout,
   * its read marks, where its windows stood): this MACHINE — its id in `<base>/system/machine.json` —
   * so every JaiRA on it shares one, the installed app, a build run from source and a second window
   * alike. Each had its own before, kept in its Chromium profile's `localStorage`, and a conversation
   * read in one was unread in the others. A home of its own (`--home`, `JAIRA_HOME`, a test's) is
   * another machine.json, so another device. A window's own; a browser or a phone names itself.
   */
  "device:self": { request: void; response: string };
  /**
   * This machine and the ones it is paired with (decision 0013 §1–§3). `machine` asks a paired machine
   * for its own view, there (Settings → Machines with that machine in the path); rename, tags and what
   * it is take it too, and change that machine.
   */
  "machines:view": { request: { machine?: string } | void; response: MachinesView };
  "machines:rename": { request: { label: string; machine?: string }; response: MachinesView };
  "machines:tags": { request: { tags: string[]; machine?: string }; response: MachinesView };
  /**
   * Where a machine's new workspaces go (`MachineView.projectsFolder`): a folder of the person's, or
   * absent to go back to the guess. `machine` sets a paired machine's, there.
   */
  "machines:projectsFolder": { request: { folder?: string; machine?: string }; response: MachinesView };
  /**
   * The Tailscale sign-in (decision 0022 §3): sign in (and so be reachable), sign out keeping the
   * registration, or remove this machine from the tailnet — which opens its admin console page and
   * waits for Tailscale to drop it — or stop waiting.
   */
  "machines:signIn": { request: void; response: MachinesView };
  "machines:signOut": { request: void; response: MachinesView };
  "machines:remove": { request: void; response: MachinesView };
  "machines:removeCancel": { request: void; response: MachinesView };
  /** Ask every device on the tailnet again whether JaiRA runs there. */
  "machines:refresh": { request: void; response: MachinesView };
  /** What of the other machines' tasks to keep a copy of here (decision 0013 §6). */
  "machines:copy": { request: CopyChoice; response: MachinesView };
  /**
   * Keep this machine's settings in step with the other machines, or stop (decision 0026): the Shared
   * and Just you settings, the keys in JaiRA's keychain, the forge sign-ins and the agents' sign-ins.
   * Turned on, it asks every machine online for what it holds newer at once.
   */
  "machines:syncSettings": { request: { on: boolean }; response: MachinesView };
  /** How much the copies take, and where: what the Machines page's On disk row says. */
  "machines:copies": { request: undefined; response: { bytes: number; machines: number; dir: string } };
  /**
   * Pair with a device on the tailnet (decision 0022 §5): ask it to show a code, then send the code the
   * person typed; or give up. `device` is the tailnet device's id.
   */
  "machines:pairAsk": { request: { device: string }; response: MachinesView };
  "machines:pair": { request: { device: string; code: string }; response: MachinesView };
  "machines:pairCancel": { request: void; response: MachinesView };
  /**
   * Allow auto pair, or stop (decision 0022, amended 2026-11-25): machines on the tailnet signed in to
   * Tailscale as the same account pair with this one with no code.
   */
  "machines:autoPair": { request: { on: boolean }; response: MachinesView };
  /**
   * Pair a phone (decision 0013, amended 2026-10-04): show a one-time code, and announce this machine to
   * phones on the local network while it shows; or stop showing it.
   */
  "machines:pairCode": { request: void; response: MachinesView };
  "machines:pairCodeCancel": { request: void; response: MachinesView };
  /** Refuse the code another machine or a phone asked this one to show. */
  "machines:refuse": { request: void; response: MachinesView };
  /** Unpair a machine or a phone, here and across the group. */
  "machines:forget": { request: { id: string }; response: MachinesView };
  /** A project's workspaces in the order tasks are placed, each with its cap and why it would be passed over now. */
  "placement:view": { request: { project: string }; response: PlacementView };
  "placement:setRules": { request: { project: string; order: string[]; caps: Record<string, number> }; response: PlacementView };
  /** The machines in placement's priority order (Settings → Machines). */
  "placement:machineOrder": { request: void; response: MachineOrderView };
  /** Set the machines' priority order: ids, most preferred first; ones left out follow by default. */
  "placement:setMachineOrder": { request: { order: string[] }; response: MachineOrderView };
  /**
   * The folders in one folder, on this machine or — with `machine` — on a paired one (decision 0013 §8):
   * what the folder picker shows when a project is opened or made on another machine.
   */
  "files:browse": { request: { dir?: string; machine?: string }; response: FolderListing };
  /** The repositories every signed-in forge connection can reach, for Open's project list. */
  "forge:repositories": { request: { search?: string; machine?: string }; response: ForgeRepositoriesView };
  /** A forge repository's branches. */
  /**
   * Say what a command does with its files (`commandUses.ts`) — `null` takes back what was said there.
   * It allows nothing: calls waiting on the person are judged again by it, and redrawn.
   */
  "permissions:describeCommand": { request: DescribeCommandRequest; response: void };
  /** What the project protects now, and what each source said — Settings' protected branches. */
  "permissions:protectedBranches": { request: { project?: ProjectRef }; response: ProtectedBranchesView };
  /** Which sandboxes can hold a command on the machine asked (decision 0036), and why one cannot. */
  "sandbox:status": { request: { machine?: string }; response: SandboxStatusView };
  "forge:branches": { request: { host: string; project: string; machine?: string }; response: ForgeBranch[] };
  /** A workspace's branches, what is uncommitted in it, and who else is at work there (the composer's branch menu). */
  "workspace:branches": { request: { project: string; asking?: string }; response: WorkspaceBranches };
  /** Switch a workspace's branch. Uncommitted changes and no `dirty` answer: `needs: "dirty"`, nothing moved. */
  "workspace:switchBranch": { request: WorkspaceSwitchRequest; response: WorkspaceSwitchResult };
  /** A workspace's branch against its upstream — the commits a push would send and a pull would bring (the composer's sync menu). `fetch`: ask the remote first. */
  "workspace:sync": { request: { project: string; fetch?: boolean }; response: WorkspaceSync };
  /** Push the workspace's branch, or pull its upstream into it; answers with where it stands after. Git's refusal is the error. */
  "workspace:syncRun": { request: { project: string; action: WorkspaceSyncAction }; response: WorkspaceSync };
  /** A workspace's uncommitted changes, file by file with their lines (the composer's changes menu). */
  "workspace:changes": { request: { project: string }; response: WorkspaceChanges };
  /** Commit everything uncommitted in a workspace as `message`; answers with what is left. */
  "workspace:commit": { request: { project: string; message: string }; response: WorkspaceChanges };
  /** Put a workspace's uncommitted changes, new files too, on git's stash; answers with what is left. */
  "workspace:stash": { request: { project: string }; response: WorkspaceChanges };
  /** A folder's git state on the machine that holds it — what copying it would bring. */
  "workspace:inspect": { request: { dir: string; machine?: string }; response: WorkspaceCheckout };
  /** Where a new workspace would go and what its setup would take there, before anything happens. */
  "workspace:plan": { request: WorkspacePlanRequest; response: WorkspacePlan };
  /** Make a workspace on a machine: clone or copy, open, bring, set up. Answers at once; pushes `workspace:progress`, then `workspace:finished`. */
  "workspace:create": { request: WorkspaceCreateRequest; response: { jobId: string } };
  /** Stop making a workspace: what runs is stopped, and what was made stays. */
  "workspace:cancel": { request: { jobId: string; machine?: string }; response: void };
  /** Answers waiting for machines that are offline (decision 0013 §7). */
  "machines:outbox": { request: void; response: OutboxView[] };
  /** Take an answer back before it is delivered: its request is waiting again. */
  "machines:withdraw": { request: { id: string }; response: OutboxView[] };
  /** The tasks waiting for a workspace, on this machine. */
  "placement:queue": { request: void; response: QueuedPlacement[] };
  /** Send a queued task to a workspace by hand, before it starts; `target` absent puts it back to waiting. */
  "placement:runOn": { request: { taskId: string; project: string; target: string }; response: { taskId: string; project: string } };
  /**
   * Move a started conversation to another workspace of its project, here or on another machine
   * (decision 0013 ruling 7): it keeps its id and history, and is answered where it lands.
   */
  "task:relocate": { request: { taskId: string; project: string; target: RunTarget; fake?: JsonValue }; response: { taskId: string; project: string } };
  /** A move's leaving end, between machines: the conversation set down and exported. */
  "task:moveOut": { request: { taskId: string; project: string }; response: ConversationMoveOut };
  /** A move's arriving end: the conversation taken in as this workspace's own. */
  "task:moveIn": { request: ConversationMoveOut & { project: string; fake?: JsonValue }; response: { taskId: string; project: string } };
  /** A move's leaving end, once it has arrived: let go. */
  "task:moveDone": { request: { taskId: string; project: string }; response: { taskId: string } };
  /** A move's leaving end, when it could not arrive: picked up again where it was. */
  "task:moveBack": { request: { taskId: string; project: string }; response: { taskId: string } };
  /**
   * Change what a waiting task waits FOR, before it starts: where it may run (`runOn`; `null` is
   * anywhere) and what its first message runs under (`overrides`). It is asked for again at once.
   */
  "placement:change": { request: { taskId: string; project: string; runOn?: RunTarget | null; overrides?: ChatSettings }; response: QueuedPlacement[] };
  /**
   * Where a project's conversations can run: every machine with a workspace of it, how busy each is,
   * and what each workspace's checkout says of itself (branch, unpushed commits, lines changed, merge
   * request). `workspace` names any one of them — and is not `project`, so the request is answered
   * here, as this machine sees the fleet, whichever machine that workspace is on.
   */
  "environment:view": { request: { workspace: string }; response: EnvironmentView };
  /** Say what this machine is: a desktop, a laptop, a mini or a server. */
  "machines:form": { request: { form: MachineForm; machine?: string }; response: MachinesView };
}

export type IpcChannel = keyof IpcContract;
export type IpcRequest<C extends IpcChannel> = IpcContract[C]["request"];
export type IpcResponse<C extends IpcChannel> = IpcContract[C]["response"];

/**
 * Every channel the bridge will carry, as a runtime list.
 *
 * A second statement of the contract, and it has to be: the preload whitelist and the handler
 * registration both need VALUES, and a type is not one. What it must never be is a second statement
 * that can disagree — `readonly IpcChannel[]` accepted any subset, so adding a channel to the
 * contract and forgetting it here compiled cleanly and failed in front of a person, twice over: the
 * handler was never registered in main, and the preload refused the call as "not part of the IPC
 * contract". Which it was.
 *
 * So the list is checked BOTH WAYS. `satisfies` refuses a name the contract does not declare, and
 * the assertion under it refuses a declared name this list omits — by failing to compile with the
 * missing channel written into the error.
 */
export const IPC_CHANNELS = [
  "project:open",
  "project:join",
  "project:init",
  "project:choose",
  "project:inspect",
  "project:current",
  "project:close",
  "project:view",
  "project:hide",
  "project:filter",
  "task:list",
  "task:all",
  "sync:since",
  "lazy:value",
  "draft:get",
  "draft:put",
  "draft:list",
  "window:keep",
  "window:last",
  "layout:get",
  "layout:keep",
  "task:detail",
  "task:create",
  "task:start",
  "task:cancel",
  "task:rerun",
  "task:resume",
  "task:resumable",
  "task:rewind",
  "task:fork",
  "task:archive",
  "task:unarchive",
  "task:delete",
  "task:rename",
  "board:view",
  "board:roots",
  "files:tree",
  "files:list",
  "files:hiddenReport",
  "files:whyHidden",
  "state:view",
  "state:slots",
  "state:effective",
  "task:conversation",
  "task:system",
  "project:list",
  "project:icon",
  "session:history",
  "run:records",
  "task:events",
  "session:view",
  "session:live",
  "chat:plan",
  "chat:startPlan",
  "chat:names",
  "chat:asked",
  "picture:keep",
  "picture:read",
  "chat:send",
  "chat:cancel",
  "chat:continueWith",
  "chat:queue",
  "chat:queueAct",
  "task:interrupt",
  "chat:end",
  "phone:list",
  "phone:act",
  "phone:watch",
  "terminal:list",
  "terminal:read",
  "terminal:input",
  "terminal:signal",
  "terminal:run",
  "process:list",
  "process:tree",
  "process:get",
  "process:read",
  "process:stop",
  "process:watch",
  "process:unwatch",
  "process:tellWhen",
  "process:tellCancel",
  "process:sampling",
  "chat:settings",
  "chat:thread",
  "log:list",
  "job:list",
  "job:output",
  "interaction:pending",
  "interaction:submit",
  "ui:functions",
  "ui:module",
  "functions:pending",
  "functions:approve",
  "approval:pending",
  "approval:submit",
  "question:pending",
  "question:submit",
  "userEvent:pending",
  "userEvent:deliver",
  "task:move",
  "task:fastForward",
  "task:skip",
  "task:answerYourself",
  "task:adopt",
  "task:connect",
  "task:connectUndo",
  "task:inputSources",
  "remote:status",
  "remote:check",
  "remote:reply",
  "workflow:browse",
  "workflow:read",
  "workflow:write",
  "workflow:setDisabled",
  "workflow:move",
  "workflow:delete",
  "workflow:syncStatus",
  "workflow:sync",
  "workflow:syncCancel",
  "schema:validate",
  "schema:check",
  "schema:detect",
  "file:read",
  "file:readLinked",
  "file:check",
  "file:definition",
  "file:references",
  "file:hover",
  "file:source",
  "file:release",
  "uri:read",
  "artifact:serve",
  "artifact:list",
  "artifact:published",
  "artifact:versions",
  "artifact:files",
  "artifact:save",
  "artifact:comments",
  "artifact:comment",
  "artifact:settleComment",
  "git:identity",
  "file:find",
  "changeset:review",
  "task:changes",
  "changeset:reviewSync",
  "file:write",
  "permissionSet:save",
  "permissionSets:read",
  "permissionSets:write",
  "permissionSets:reset",
  "permissionSets:judgeReadOnly",
  "permissionSets:tree",
  "permissionSets:own",
  "permissionSets:stack",
  "permissionSets:saveStack",
  "permissionSets:forgetRuntime",
  "events:status",
  "events:webhook",
  "notices:list",
  "desktop:driving",
  "desktop:stop",
  "file:create",
  "file:rename",
  "file:delete",
  "shell:reveal",
  "shell:saveFile",
  "shell:exportArtboard",
  "shell:download",
  "shell:copyImageAt",
  "shell:edit",
  "shell:spelling",
  "history:size",
  "history:prune",
  "learning:measures",
  "settings:read",
  "settings:write",
  "config:read",
  "config:write",
  "executor:list",
  "executor:probe",
  "model:probe",
  "model:probeLocal",
  "mcp:detect",
  "mcp:tools",
  "model:checkWeights",
  "availability:read",
  "executor:signIn",
  "executor:cancelSignIn",
  "executor:signOut",
  "executor:setUpToken",
  "executor:saveToken",
  "executor:install",
  "executor:cancelInstall",
  "gitCli:install",
  "gitCli:cancelInstall",
  "localEngines:look",
  "localEngines:install",
  "localEngines:cancelInstall",
  "localEngines:use",
  "localEngines:remove",
  "localEngines:serve",
  "localEngines:options",
  "localEngines:hub",
  "localEngines:download",
  "localEngines:cancelDownload",
  "localEngines:removeModel",
  "speech:look",
  "speech:install",
  "speech:cancelInstall",
  "speech:useEngine",
  "speech:removeEngine",
  "speech:download",
  "speech:cancelDownload",
  "speech:removeModel",
  "speech:use",
  "speech:transcribe",
  "speech:offer",
  "speech:speak",
  "forge:signIn",
  "forge:cancelSignIn",
  "forge:installApp",
  "forge:signIns",
  "forge:signOut",
  "availability:refresh",
  "model:parameters",
  "names:resolve",
  "catalog:status",
  "catalog:refresh",
  "limits:read",
  "limits:refresh",
  "limits:watch",
  "waiting:list",
  "waiting:act",
  "secret:capabilities",
  "secret:set",
  "licenses:read",
  "update:state",
  "update:check",
  "update:download",
  "update:install",
  "update:dismiss",
  "update:busy",
  "quit:state",
  "quit:answer",
  "quit:shown",
  "plugin:list",
  "plugin:install",
  "plugin:remove",
  "health:list",
  "health:dismiss",
  "health:dismissAll",
  "cli:status",
  "cli:install",
  "engine:status",
  "device:self",
  "machines:view",
  "machines:rename",
  "machines:tags",
  "machines:signIn",
  "machines:signOut",
  "machines:remove",
  "machines:removeCancel",
  "machines:refresh",
  "machines:copy",
  "machines:syncSettings",
  "machines:copies",
  "machines:pairAsk",
  "machines:pair",
  "machines:pairCancel",
  "machines:autoPair",
  "machines:pairCode",
  "machines:pairCodeCancel",
  "machines:refuse",
  "machines:forget",
  "placement:view",
  "files:browse",
  "forge:repositories",
  "permissions:describeCommand",
  "permissions:protectedBranches",
  "sandbox:status",
  "forge:branches",
  "workspace:branches",
  "workspace:switchBranch",
  "workspace:sync",
  "workspace:syncRun",
  "workspace:changes",
  "workspace:commit",
  "workspace:stash",
  "workspace:inspect",
  "workspace:plan",
  "workspace:create",
  "workspace:cancel",
  "machines:outbox",
  "machines:withdraw",
  "placement:setRules",
  "placement:machineOrder",
  "placement:setMachineOrder",
  "placement:queue",
  "placement:runOn",
  "placement:change",
  "task:relocate",
  "task:moveOut",
  "task:moveIn",
  "task:moveDone",
  "task:moveBack",
  "environment:view",
  "machines:form",
  "machines:projectsFolder",
] as const satisfies readonly IpcChannel[];

/**
 * The other direction: a channel in the contract that nobody listed.
 *
 * Resolves to `never` when the list is complete, and to the missing channel's own literal type when
 * it is not — so the compiler reports `Type 'true' is not assignable to type '"task:resume"'`, which
 * names the omission rather than merely announcing one.
 */
type UnlistedChannel = Exclude<IpcChannel, (typeof IPC_CHANNELS)[number]>;
const _everyChannelIsListed: UnlistedChannel extends never ? true : UnlistedChannel = true;
void _everyChannelIsListed;

/**
 * The live turn main is holding for a task — the same accumulation a from-the-start watcher builds
 * out of `session:turn` pushes, re-readable by a viewer that arrived late (or left and came back).
 * One per task, replaced when a different position starts speaking, cleared when the record lands —
 * exactly the renderer's own `liveTurn` semantics, held where navigation cannot lose it.
 */
export interface LiveTurnSnapshot {
  sessionId?: string;
  seq?: number;
  stateId?: string;
  /** The agent's own session id, sniffed off the stream's envelopes — stamped onto the open record
   *  row so an interrupted call stays resumable/resyncable. */
  providerSessionId?: string;
  /** When the current answer tail started (host clock). Absent ⇒ no text streaming. */
  textStartedAt?: number;
  /** When the current thinking tail started. Present with an empty answer tail = "still thinking". */
  thinkingStartedAt?: number;
  /** How many deltas are folded in — pushes carrying `n` at or below this are already here. */
  n: number;
  /** The answer's text tail. */
  text: string;
  /** The reasoning tail. */
  thinking: string;
  /** Every entry so far, in order — the same shapes `session:turn.entry` carries, and the same
   *  shapes the record's `entries` will hold. One word for one thing, stream to store. */
  entries: JsonValue[];
  /** Subagent turns streaming by, keyed by the spawning call id. */
  sidechains: Record<string, JsonValue[]>;
  /** The tool call whose ARGUMENTS are still being written, when one is — see {@link WritingTool}. */
  writing?: WritingTool;
}

/**
 * A tool call whose ARGUMENTS are still arriving — the gap between "the model started a call" and
 * "the call exists".
 *
 * That gap is normally imperceptible and occasionally enormous. A tool call reaches the stream as a
 * whole `message` entry, assembled; until it does, the only trace is `input_json_delta` bookkeeping,
 * which every layer discarded. For `bash({command: "ls"})` there is nothing to miss. For
 * `show_artifact` writing a fifteen-kilobyte page there is close to a minute in which the model is
 * producing the entire point of the turn and the transcript has no row for it, no text tail, and
 * nothing thinking — a conversation that looks stopped while the work is being done.
 *
 * So the bookkeeping is kept, in the smallest form that answers "what is it making, and is it still
 * making it": a name, a count, and the first bytes of the arguments — enough for the path, which in
 * every tool that writes anything is the argument the model emits first.
 */
export interface WritingTool {
  /** The tool's name, off the block that opened it. */
  name: string;
  /** The content block it is being written at — how a delta is matched to the call it belongs to. */
  index?: number;
  /** How many characters of arguments have arrived. The size of the thing being made, near enough. */
  chars: number;
  /** The first {@link WRITING_HEAD_MAX} characters of the argument JSON, for the path in it. */
  head: string;
}

/** How much of the argument JSON is worth keeping. A path is in the first line of it or nowhere. */
export const WRITING_HEAD_MAX = 512;

/**
 * The provider's own stream line inside an entry, when the entry is one.
 *
 * Both spellings, for the same reason {@link startsThinking} takes both: a live passthrough nests
 * the line under `provider_event`, a pinned event IS the line.
 */
function streamEventOf(entry: JsonValue): Record<string, unknown> | undefined {
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return undefined;
  const rec = entry as { kind?: unknown; event?: unknown };
  if (rec.kind !== "event" || rec.event === null || typeof rec.event !== "object") return undefined;
  const envelope = rec.event as { type?: unknown; payload?: unknown };
  const line = (envelope.type === "provider_event" ? envelope.payload : envelope) as { type?: unknown; event?: unknown };
  if (line === null || typeof line !== "object" || line.type !== "stream_event") return undefined;
  const event = line.event;
  return event !== null && typeof event === "object" && !Array.isArray(event) ? (event as Record<string, unknown>) : undefined;
}

/**
 * Is this entry pure delta bookkeeping — a fragment whose content arrives again, assembled, on the
 * finished turn?
 *
 * Asked so it can be kept OUT of the live entry list. Nothing renders it (`eventEntry` drops every
 * `stream_event`) and nothing persists it (`partialRecordValue` keeps only messages), but the list
 * is capped, and a tool call streaming a large argument produces hundreds of these — enough to push
 * the conversation itself out of a bounded buffer while it is still being read. The one thing these
 * events actually say is folded first, by {@link startsThinking} and {@link foldWriting}; after that
 * they are noise with a quota.
 */
export function isStreamBookkeeping(entry: JsonValue): boolean {
  return streamEventOf(entry) !== undefined;
}

/**
 * Fold one stream entry into "which call is being written right now", or leave it alone.
 *
 * Lives here, beside {@link startsThinking}, for the identical reason: BOTH accumulations ask it —
 * main's `LiveTurnLog` and the renderer's `session:turn` reducer — and either can be the one holding
 * the tail on screen, so they must agree to the character.
 *
 * The block INDEX is what pairs a delta with its call. A turn can open several blocks, and matching
 * on "the last start we saw" attributes one call's arguments to another the moment two interleave.
 * An event with no index is still folded rather than dropped — a transport that omits it is reporting
 * a stream with one block in it, and refusing the fragment there would show nothing at all.
 */
export function foldWriting(writing: WritingTool | undefined, entry: JsonValue): WritingTool | undefined {
  const event = streamEventOf(entry);
  if (event === undefined) return writing;
  const index = typeof event["index"] === "number" ? (event["index"] as number) : undefined;
  const mine = writing !== undefined && (index === undefined || writing.index === undefined || index === writing.index);
  if (event["type"] === "content_block_start") {
    const block = event["content_block"] as { type?: unknown; name?: unknown } | undefined;
    // A text or thinking block opening ENDS any write in progress on this index: the model has moved
    // on, and a stop we never saw would otherwise leave the row up for the rest of the turn.
    if (block === null || typeof block !== "object" || block.type !== "tool_use") return mine ? undefined : writing;
    return {
      name: typeof block.name === "string" ? block.name : "",
      ...(index !== undefined ? { index } : {}),
      chars: 0,
      head: "",
    };
  }
  if (!mine) return writing;
  if (event["type"] === "content_block_stop") return undefined;
  if (event["type"] === "content_block_delta") {
    const delta = event["delta"] as { type?: unknown; partial_json?: unknown } | undefined;
    if (delta === null || typeof delta !== "object" || delta.type !== "input_json_delta") return writing;
    const fragment = typeof delta.partial_json === "string" ? delta.partial_json : "";
    return {
      ...writing!,
      chars: writing!.chars + fragment.length,
      head: writing!.head.length >= WRITING_HEAD_MAX ? writing!.head : (writing!.head + fragment).slice(0, WRITING_HEAD_MAX),
    };
  }
  return writing;
}

/**
 * The path a half-written argument list is about to name, when it has got that far.
 *
 * A regex over an incomplete JSON string rather than a parse, because there is nothing parseable
 * yet — that is the whole situation. It reads what has actually arrived and answers nothing until
 * the value is closed, so a path is never shown half-typed and never shown wrong.
 *
 * `path` is `show_artifact`'s and `write_file`'s spelling; `file_path` is what the agent's own
 * native writers use. Both are asked for because the row is about what is being MADE, and which tool
 * is making it is not the reader's problem.
 */
export function writingPath(head: string): string | undefined {
  const match = /"(?:file_)?path"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(head);
  if (match?.[1] === undefined) return undefined;
  try {
    return JSON.parse(`"${match[1]}"`) as string;
  } catch {
    return match[1];
  }
}

/**
 * Does this stream entry say the model STARTED REASONING?
 *
 * Asked because a thinking block does not always carry text. When the provider withholds the
 * reasoning it streams the block anyway: `content_block_start` for a `thinking` block, then deltas
 * whose `thinking` is `""` and whose only payload is the `signature`. Every layer that timed the
 * tails keyed off thinking TEXT — the transports drop an empty fragment, the folds start the clock
 * on a non-empty one — so a withheld think set no clock, published no tail, and drew no row. A
 * model reasoning for four minutes was an empty conversation, indistinguishable from a hung run,
 * which is exactly how it got reported. The bookkeeping is the only notice that arrives, so the
 * bookkeeping is the signal.
 *
 * Lives here, beside {@link LiveTurnSnapshot}, because it is a fact about the wire shape rather
 * than about either end: BOTH folds ask it — main's `LiveTurnLog` and the renderer's `session:turn`
 * reducer — and either can be the one holding the tail on screen, so they must agree.
 */
export function startsThinking(entry: JsonValue): boolean {
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return false;
  const rec = entry as { kind?: unknown; event?: unknown };
  if (rec.kind !== "event" || rec.event === null || typeof rec.event !== "object") return false;
  // A passthrough nests the provider's line under `provider_event`; a pinned event IS the line.
  const envelope = rec.event as { type?: unknown; payload?: unknown };
  const line = (envelope.type === "provider_event" ? envelope.payload : envelope) as { type?: unknown; event?: unknown };
  if (line === null || typeof line !== "object" || line.type !== "stream_event") return false;
  const event = line.event as { type?: unknown; content_block?: { type?: unknown }; delta?: { type?: unknown } };
  if (event === null || typeof event !== "object") return false;
  // The block OPENING is the exact moment thinking began, and it is the signal that survives the
  // transport: upstream normalizes a recognized `text_delta`/`thinking_delta` into a partial (and
  // then drops the empty ones), while everything it has no name for — `content_block_start`,
  // `signature_delta` — is forwarded whole. So the opening is what actually arrives here, and the
  // signature delta is the fallback for a start that was coalesced or dropped (`events_dropped` is
  // a real outcome). `thinking_delta` is listed for a transport that forwards raw events.
  if (event.type === "content_block_start") return event.content_block?.type === "thinking";
  if (event.type === "content_block_delta") {
    return event.delta?.type === "thinking_delta" || event.delta?.type === "signature_delta";
  }
  return false;
}

// --- push channels -----------------------------------------------------------

/**
 * Main → renderer pushes. `engine:event` streams the run record live;
 * `store:invalidate` tells the renderer which views to refetch, which keeps the
 * board consistent without the renderer re-deriving engine semantics.
 */
export type PushMessage =
  | { type: "engine:event"; taskId: string; seq: number; at: number; event: JsonValue; project?: string }
  /**
   * What changed since `prev` (decision 0018 §5): pushed whenever the change log moves. A reader whose
   * cursor is older than `prev` missed a page, and asks `sync:since` from its cursor instead. `source`
   * is which engine sent it, set by a bridge over several (a phone's, `fleetBridge.ts`): each has its
   * own clock. An engine never sets it.
   */
  | { type: "sync:changed"; prev: number; page: SyncPage; source?: string }
  /**
   * `workflows` fires when a watched workflows directory changes on disk (§11.1's re-lint) — the
   * project's and the shared base root's alike, since a base edit changes what this project runs.
   * `config` fires when either configuration layer is rewritten. `availability` fires when the
   * automatic health checks land — at startup, at project open, and after a configuration write —
   * which is what lets a settings screen show what actually works without having asked for it.
   */
  | {
      type: "store:invalidate";
      scope: "tasks" | "board" | "task" | "workflows" | "config" | "availability";
      taskId?: string;
      /**
       * The project directory this concerns, when it concerns one.
       *
       * A window showing project A must IGNORE an invalidate about B, and the case that forced it is
       * JaiRA's own project: a sync runs there and invalidates ITS task list, so a window with no user
       * project open went and asked for tasks it has none of and was told "no project is open".
       *
       * Absent ⇒ machine-wide, which is what `config` and `availability` are.
       */
      project?: string;
    }
  | { type: "interaction:requested"; pending: PendingInteraction }
  | { type: "interaction:resolved"; requestId: string }
  | { type: "userEvent:requested"; request: UserEventRequest }
  | { type: "userEvent:resolved"; requestId: string }
  | { type: "approval:requested"; pending: PendingApproval }
  | { type: "approval:resolved"; requestId: string; decision: "allow" | "deny" }
  | { type: "question:requested"; pending: PendingQuestion }
  | { type: "question:resolved"; requestId: string }
  | {
      type: "run:finished";
      taskId: string;
      status: "completed" | "failed" | "canceled";
      /** Whose run it was — see `store:invalidate`. */
      project?: string;
    }
  /** One line of what the app did — the Logs panel's live feed (§11.4). */
  | { type: "log:entry"; entry: LogEntry }
  /**
   * A partial answer, as a state is writing it.
   *
   * The transcript is persisted once, when the operation's record closes — correct, because a
   * half-written answer is not a turn, and the reason a long agent run used to show nothing at all
   * while it worked. This is the gap: deltas as they arrive, keyed by the conversation POSITION so a
   * viewer can tell whether they belong to the state it is showing.
   */
  | {
      type: "session:turn";
      taskId: string;
      sessionId?: string;
      seq?: number;
      stateId?: string;
      /** A fragment of the answer's text. Exactly one of `text` / `thinking` / `entry` is present. */
      text?: string;
      /** A fragment of the model's reasoning as it thinks — shown live, never part of the answer. */
      thinking?: string;
      /**
       * A whole conversation ENTRY that is not answer text, in stream order with the fragments:
       * `{kind:"message", role, content}` for a finished turn (tool calls and results ride on the
       * content), `{kind:"event", event}` for anything else the executor emitted, verbatim. The
       * viewer renders every one, understood or not — the stream IS the conversation while the
       * record is still open.
       */
      entry?: JsonValue;
      /**
       * This delta's position in main's live-turn log — {@link LiveTurnSnapshot.n} is the count
       * already folded into a snapshot, so a viewer that just seeded from one skips every push with
       * `n` at or below it instead of applying the same fragment twice.
       */
      n?: number;
    }
  /** A right-click inside a sandboxed artifact frame — see {@link FrameContextMenu}. */
  | { type: "frame:contextMenu"; menu: FrameContextMenu }
  /**
   * A forge sign-in `forge:signIn` started has ended — signed in, refused, expired or canceled. On
   * success it is sent AFTER the token is stored and the availability pass that checks it has landed,
   * so a page that re-reads availability on hearing it sees the account.
   */
  | { type: "forge:signInFinished"; outcome: ForgeSignInOutcome }
  /** The limits board changed — a reading arrived, a refresh started or ended. Machine-wide. */
  | { type: "limits:changed"; view: LimitsView }
  /** The waiting messages and runs changed — one was added, sent, dropped or rescheduled. Machine-wide. */
  | { type: "waiting:changed"; items: WaitingItem[] }
  | { type: "queued:changed"; items: QueuedMessageView[]; taskId: string }
  /**
   * The tasks being placed or waiting for a workspace changed — one began, asked again, was sent
   * somewhere or started. The whole list, as `placement:queue` answers it. This machine's.
   *
   * `moved`: the waiting tasks that just started on ANOTHER workspace, where each was re-made under a
   * new id — what a window showing one follows it by.
   */
  | { type: "placement:changed"; queue: QueuedPlacement[]; moved?: Array<{ taskId: string; project: string; to: { taskId: string; project: string } }> }
  /**
   * What a workspace's checkout says of itself changed — its branch, what is unpushed, the lines
   * changed, its merge request. Only for a workspace somebody has asked about (`environment:view`).
   */
  | { type: "environment:changed"; project: string }
  /** The updater moved (decision 0011 §4). */
  | { type: "update:changed"; state: UpdateState }
  /** A quit attempt moved: the dialog up, waiting for work to finish, or nothing. Sent to the window only. */
  | { type: "quit:changed"; state: QuitState }
  /** A plugin download moved, ended or failed, or a plugin was removed. */
  | { type: "plugin:changed"; plugins: PluginStatus[] }
  /** This window's engine moved: it became a client, or took the engine over when its host went. */
  | { type: "engine:changed"; status: EngineStatus }
  /**
   * A page to open in the person's browser — a sign-in's — from an engine with no screen of its own
   * (`jaira serve`), for the window that is using it to open where the person is (decision 0013 §8).
   */
  | { type: "open:external"; url: string }
  /**
   * The person picked a task outside the window — a toast, its Open — and the window is brought
   * forward on it: a conversation in the Chat room, anything else selected in Tasks. Main to its own
   * window alone; never on the engine's pipe.
   */
  | { type: "task:open"; taskId: string; project?: string }
  /**
   * Something in a conversation whose latest message came from THIS device — sent to that device alone
   * (`deviceAttention.ts`), for its app to show as a notification while it is not in front. `taskId` is
   * the conversation; `requestId` the ask, which a later `resolved` takes back.
   */
  | {
      type: "attention:device";
      kind: "asking" | "replied" | "failed" | "resolved";
      taskId: string;
      project?: string;
      title: string;
      body: string;
      requestId?: string;
    }
  /** The fleet changed: a machine came or went, paired or was forgotten, or this one was renamed or published. */
  | { type: "machines:changed"; view: MachinesView }
  /** Settings' warnings and errors changed; the whole board. */
  | { type: "health:changed"; items: HealthItem[] }
  /** An events task posted a notice (decision 0010 §4, `notify`). Also written to the log. */
  | { type: "notice:posted"; notice: EventsNotice }
  /** An agent began or ended using the mouse and keyboard (decision 0019, ruling 6); `null` when none is. */
  | { type: "desktop:driving"; driving: DesktopDriving | null }
  /**
   * What an install or update running here printed since the last of these: an agent's
   * (`executor:install`) or a git program's (`gitCli:install`): the installer's stdout and stderr,
   * raw — escapes and carriage returns kept — a tenth of a second's worth at a time. One with `command`
   * says a command starts (`brew install gh`, of several steps which one), its `text` empty: what
   * follows is that command's. Settings → Connections draws each as a terminal under the row. This
   * machine's.
   */
  | { type: "install:output"; target: InstallTarget; text: string; command?: InstallCommandShown }
  | ({ type: "workspace:progress" } & WorkspaceProgress)
  | ({ type: "workspace:finished" } & WorkspaceFinished)
  /**
   * What a terminal printed since the last of these (decision 0028): raw, from character `from` of its
   * whole output — gathered for 80 ms and sent together. A window holding fewer characters than
   * `from` missed some and reads the terminal again (`terminal:read`).
   */
  | { type: "terminal:output"; taskId: string; project?: string; callId: string; from: number; text: string }
  /**
   * A terminal started, was typed into, or ended: its facts as they now stand. `project` is the
   * engine's key for it, rewritten when another machine's push is relayed (`Federation.relay`);
   * `terminal.project` is not, so a window addresses the terminal by the conversation it is in.
   */
  | { type: "terminal:state"; project?: string; terminal: TerminalSummary }
  /**
   * A process started, changed state, or changed what it shows besides its load (decision 0032): its
   * facts as they now stand. Gathered for a moment, one per process.
   */
  | { type: "process:state"; project?: string; process: ProcessSummary }
  /** A sample's readings: CPU, memory, ports and the load trace of each running process that moved. */
  | { type: "process:stats"; stats: ProcessStats[] }
  /** The engine let a process go (its task was deleted, archived or moved; it was unwatched; a command ended). */
  | { type: "process:gone"; project?: string; key: string; processTaskId?: string }

/**
 * Whose install an `install:output` is: an agent, by its executor's name, a git program, a llama.cpp
 * build (`localEngines:install`), by its build id, a model's download (`localEngines:download`), by
 * its download subject (`model:<repo>:<quant>`), or a speech engine's install or a speech model's
 * download (`speech:install`, `speech:download`), by its subject (`speech-engine:<kind>`,
 * `speech-model:<entry>`).
 */
export interface InstallTarget {
  kind: "agent" | "gitCli" | "engine" | "model" | "speech";
  name: string;
}

/** How a build's install (`localEngines:install`) ended, and the machine looked at again after it. */
export type LocalEngineOutcome = ({ ok: true; server: string } | { ok: false; reason: string }) & { view?: EnginesView };

/** How a model's download (`localEngines:download`) ended — the model's path, or why not — and the machine looked at again after it. */
export type LocalModelDownloadOutcome = ({ ok: true; model: string } | { ok: false; reason: string }) & { view?: EnginesView };

/** How a speech engine's install or a speech model's download (`speech:install`, `speech:download`) ended, and the speech part looked at again after it. */
export type SpeechJobOutcome = ({ ok: true } | { ok: false; reason: string }) & { view?: SpeechView };

/** An agent using the mouse and keyboard: which task, and since when (epoch ms). What the app's band names. */
export interface DesktopDriving {
  project: string;
  taskId: string;
  since: number;
}

/**
 * A notice an events task's `notify` step posted: something an automation wanted a person to know,
 * asking nothing of them. Kept in memory for the process (`AppService.notices`, `notices:list`) and
 * written to the log; the durable record of it is the `notify` call in the events task's journal,
 * which its conversation draws.
 *
 * Drawn at the inbox strip's right end, outside the "Awaiting you" count (`noticesModel.ts`).
 */
export interface EventsNotice {
  /**
   * Which notice: the events task, the calling instance (the automation's firing) and which call of
   * its list — `<task>/<instance>/<call>` — so the same call is the same notice however often it is
   * read. `<task>@<at>` for a call no engine dispatched.
   */
  id: string;
  /** The project it was posted in, as the service names it — `"shared"` for Shared's events task. */
  project: string;
  /** The events task that posted it. */
  taskId: string;
  text: string;
  /** Epoch ms. */
  at: number;
  /** The event's name, when the step was handed one. */
  event?: string;
  /** What happened, in a line — `eventSummary`. */
  summary?: string;
  /** Which happening: a short sha or a request's `!42` — `eventRef`. */
  ref?: string;
  /** The automation's firing that called `notify` — where its conversation opens. */
  instanceId?: string;
  /** That firing's state (`system/events/<automation>`). */
  stateId?: string;
  /** The automation: the firing's child key under the events root. */
  key?: string;
  /** Which call of the automation's list it was: 0 for the first. */
  call?: number;
}

/** What {@link IpcContract}'s `shell:saveFile` is handed. */
/**
 * An artboard of a design canvas as a picture or a document (decision 0020 §5): the window loads
 * `url` — a granted artboard — at its own size, out of sight, captures it (PNG) or prints it (PDF, one
 * page the artboard's size), and saves it where the person chooses.
 */
export interface ExportArtboardRequest {
  url: string;
  width: number;
  height: number;
  format: "png" | "pdf";
  /** The name to propose, without its extension. */
  name: string;
}

export interface SaveFileRequest {
  /** The name to propose in the dialog. The extension is what picks the filter, so keep it. */
  name: string;
  /** The bytes, base64. */
  data: string;
}

/**
 * A right-click that happened somewhere this window's own document cannot see.
 *
 * Artifacts render in sandboxed frames with an opaque origin, so a `contextmenu` listener in the
 * renderer never hears about one — which is the sandbox working, not a gap to close. The browser
 * process does hear about it, and forwards what it saw; the renderer draws the SAME menu it draws
 * for its own document, so right-clicking a picture in a mockup behaves like right-clicking a
 * picture anywhere else instead of summoning a second menu system in OS chrome.
 *
 * Everything here is a fact Chromium already had. Nothing in it is trusted as a capability: the
 * actions the menu offers are the same ones it offers elsewhere, and each is checked where it runs.
 */
export interface FrameContextMenu {
  /** Where, in the window's web area — the same space as a DOM event's `clientX`/`clientY`. */
  x: number;
  y: number;
  /** What is selected in the frame, empty when nothing is. */
  selectionText: string;
  /** The link under the cursor, empty when there is none. */
  linkURL: string;
  /** The source of the media under the cursor — an image's `src`. Empty when there is none. */
  srcURL: string;
  /** What kind of media is under the cursor, `none` for ordinary content. */
  mediaType: "none" | "image" | "audio" | "video" | "canvas" | "file" | "plugin";
  /** Whether the thing under the cursor is a field that can be typed into. */
  isEditable: boolean;
  /** What the edit verbs would actually do here — Chromium's own answer, not a guess. */
  editFlags: { canCut: boolean; canCopy: boolean; canPaste: boolean; canSelectAll: boolean };
  /**
   * The misspelled word under the cursor, empty when there is none — and Chromium's suggestions for
   * it, which can be empty even when there is one.
   *
   * Only the browser process knows these: the spellchecker's verdicts are not in the DOM. That is why
   * a right-click in one of the window's OWN fields is let through to Chromium as well, and comes back
   * by this route.
   */
  misspelledWord: string;
  dictionarySuggestions: string[];
  /**
   * Whether the click was in the window's own document rather than an artifact's frame — the one
   * case the renderer let through on purpose (a field, so its spelling is heard) and can match to the
   * element it saw.
   */
  mainFrame: boolean;
}

export const PUSH_CHANNEL = "jaira:push";

/**
 * What an engine answers a channel it has no handler for (`engineHost`): a window or desktop newer than
 * the engine it reached. Matched by its words, so an engine from before this was shared is recognised too.
 */
export function missingChannelMessage(channel: string): string {
  return `this engine does not answer '${channel}'`;
}

/** Whether a failure is an engine's {@link missingChannelMessage}: lasting until another engine is reached, not a fault. */
export function isMissingChannel(message: string | undefined): boolean {
  return message !== undefined && /\bthis engine does not answer '[^']+'/.test(message);
}

/** The API the preload script exposes on `window.jaira`. */
export interface JairaBridge {
  invoke<C extends IpcChannel>(channel: C, request: IpcRequest<C>): Promise<IpcResponse<C>>;
  /** Subscribe to pushes; returns an unsubscribe function. */
  subscribe(listener: (message: PushMessage) => void): () => void;
}
