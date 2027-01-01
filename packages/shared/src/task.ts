/**
 * Task model (DESIGN §4.1, §12): the human-readable half of the hybrid store.
 * A TaskMeta is what lives in `.jaira/tasks/<taskId>.json`; runtime status and
 * history live in SQLite (@jaira/persistence) and reference tasks by id only.
 */
import type { JsonValue } from "@declarative-ai/json";
import type { InputProvenance } from "./adopt";
import type { StoredConnectUndo } from "./connect";
import type { CommandDescription } from "./commandUses";
import type { ChatSettings, NamedTask, ReasoningDecl } from "./operationVocabulary";

export type TaskStatus =
  | "queued"
  | "running"
  /**
   * A stop has been ASKED FOR and the run has not settled yet.
   *
   * The interval between the decision and the end of the stream is a real state, and it used to be
   * invisible: a task jumped to `canceled` the instant somebody pressed stop, while output was
   * visibly still arriving — the panel said the run had ended and the transcript kept growing.
   *
   * It is not terminal (nothing has settled) and not startable (something still is), which is why it
   * is neither set below. What ends it is the run settling, at which point it becomes `canceled`.
   */
  | "stopping"
  | "completed"
  | "failed"
  | "canceled"
  | "interrupted"
  /**
   * Put away by a person, or by the rule that tidies finished work (`tasks.autoArchive`): kept, with
   * its history, and left off the board (the person, 2026-09-27: "the state should be archived"). Only
   * a FINISHED task is archived, and the row remembers which finish (`archived_from`), so a card can
   * say what it was and Unarchive puts it back exactly.
   */
  | "archived";

export interface TaskMeta {
  id: string;
  title: string;
  description?: string;
  labels?: string[];
  /** Root state ID of the workflow this task runs, relative to `.jaira/workflows/`. */
  workflow: string;
  /** Root workflow inputs, fixed at task creation (e.g. the issue text). JSON by
   *  construction — the task file is JSON, and these are bound as the run's
   *  operation inputs. */
  inputs?: Record<string, JsonValue>;
  /**
   * How each of {@link inputs} was settled (decision 0005 §4): `bound` by wiring, `inferred` by a
   * conversation, `asked` of a person. Recorded when the value is, per input name. An entry whose
   * `from` names a task and whose input is still ABSENT is a value that task has yet to produce —
   * the task holds for it (`dependsOn`) and the value is read when it starts.
   */
  inputProvenance?: Record<string, InputProvenance>;
  /** Branch binding (DESIGN §9.2) — recorded now, acted on in phase 5. */
  branch?: string;
  parentTaskId?: string;
  /**
   * How this task came to be, when a fan-out made it (decision 0003).
   *
   * A `split` copy carries its parent's history up to the mount and stands at it; a `task` is fresh,
   * rooted at the mounted state. Either way the task exists because an element of a list did, and
   * this is what lets a list file it under — or beside — the task that had the list.
   */
  origin?: TaskProvenance;
  /**
   * The lists this task is SPLIT ON, one entry per `each: "split"` it was made from.
   *
   * Inside this task, a wire whose `each: "split"` names one of these expressions resolves to the
   * element at its index rather than the whole list — which is what keeps a feature's task from
   * fanning out over its siblings' features when its journal is loaded.
   */
  split?: SplitEntry[];
  /**
   * Tasks that must complete before this one may start — the `requires` of the element that made
   * it, mapped through its batch. A task with an unfinished dependency is HOLDING: not a status,
   * a fact derived wherever the row is read, so a dependency finishing releases it without a write.
   */
  dependsOn?: string[];
  /**
   * How to take back the connect that last made or moved this task — the card's **Undo**, kept here
   * so it survives a restart. It means only "take back what I just did": the next decision about the
   * task drops it (another connect replaces it), and it is judged against the journal whenever it is
   * read — once the task has done work of its own past where the drop landed, it is neither offered
   * nor used (`@jaira/persistence` `connectUndo.ts`).
   */
  connectUndo?: StoredConnectUndo;
  /**
   * What STARTED this task, when it was not a person's New task: the events task, ON ITS OWN (decision
   * 0010 §4, the rulings of 2026-09-25: a `start_task` asked with `top_level: true` — a task the events
   * task starts as its CHILD says so in {@link origin} instead, `kind: "started"`, and is never both);
   * or the Chat view, which makes the task a CONVERSATION (decision 0021) — see {@link isConversation}.
   */
  startedBy?: TaskStartedBy;
  /** Started by a message of its conversation that named it (decision 0041 §7): what the conversation is told of it. */
  named?: NamedTask;
  /**
   * A task JaiRA keeps for itself rather than one a person made: `events` is a project's events task
   * (decision 0010 §4), found by this marker and its workflow, and supervised — never started by hand.
   */
  system?: "events";
  /**
   * What this conversation's composer is set to — its model, thinking, permission set and tools as
   * last picked in it, sent or not — and so what its next message runs under. Kept on the task, not in
   * a window, because a conversation's permission set is the conversation's: opening it again, here or
   * on another machine, shows what it was left at (the person, 2026-10-05: "the composer should read the
   * currently set permissions / permission set from the conversation and show it in the composer").
   * Written by `chat:settings` and when a conversation starts with settings; absent ⇒ nothing picked.
   */
  chatSettings?: ChatSettings;
  /** What this conversation's person said a command does with its files (`commandUses.ts`), by command — before the project's word and their own for every project. */
  commandUses?: Record<string, CommandDescription>;
  /**
   * Answers "for this conversation" the person let go of, and when: every one (`all`), or by key
   * (`write_file @ build`). The answers themselves are read back from the conversation's record, which
   * still says they were given; one given before it was let go of is not kept again.
   */
  answersForgotten?: { all?: number; keys?: Record<string, number> };
  /**
   * The other models this conversation's messages were asked of (decision 0040), each with the copy of
   * the conversation it answered in and which messages it was asked. One with no `until` is still being
   * asked. A copy itself never has any.
   */
  asked?: readonly AskedModel[];
  /**
   * The scripted answers (`fake` rules) a run of this task was started with — a test's, a demo's — kept
   * so every later start of it, a resume after a restart included, is answered the same way and never
   * reaches a model. Absent for a task that runs on real models.
   */
  scripted?: JsonValue;
  /**
   * A SIMULATION (decision 0029 §5 step 5): a fork of a conversation made to try a change an improver
   * proposed before anybody has agreed to it — one pass, under the proposed files, in a throwaway
   * workspace, with nobody to ask. Never listed; deleted when the pass is read, and at the next open if
   * the process ended first.
   */
  simulation?: { of: string; lesson: string };
  /**
   * A run a script made as a PLAIN PROGRAM and reported here (decision 0029, ruling 12): its calls were
   * made by that process, under the keys of its own environment, and reported as it went — what it said,
   * and each tool an agent wanted, which was decided here. It cannot be resumed or run again from here:
   * its program is the process that reported it.
   */
  reported?: { file: string; pid: number; cwd: string };
  createdAt: string; // ISO 8601
}

/**
 * One other model a conversation's messages were asked of — see {@link TaskMeta.asked}. Messages are
 * counted from 0, the opening one, and count the same in the conversation and in every copy of it: a copy
 * begins as the conversation stood, and is sent each message it is sent.
 */
export interface AskedModel {
  /** The composer's choice it answers for — `AlsoModel.id`. */
  id: string;
  /** Its copy of the conversation. */
  task: string;
  /** The first message it was asked. */
  from: number;
  /** The first message it was NOT asked: one answer was chosen, or its model was taken out. */
  until?: number;
  /** The model and thinking it was last asked under; absent for one asked under the project's default. */
  model?: string;
  reasoning?: ReasoningDecl;
  /** The permission set it works under, by id, where that is not the conversation's. */
  permissions?: string;
}

/** The other models a conversation's next message is still asked of. */
export function askedNow(asked: readonly AskedModel[] | undefined): AskedModel[] {
  return (asked ?? []).filter((one) => one.until === undefined);
}

/** What started a task — see {@link TaskMeta.startedBy}. */
export type TaskStartedBy = TaskStartedByEvents | TaskStartedByChat;

/**
 * The Chat view started it: the task IS a conversation (decision 0021), a row in the Chat list whatever
 * workflow it runs. A conversation used to be known by its workflow's id (`chat/session`), which stopped
 * being true once a conversation could run any workflow that takes one text input.
 */
export interface TaskStartedByChat {
  by: "chat";
}

/** Where a task the events task started ON ITS OWN came from. */
export interface TaskStartedByEvents {
  by: "events";
  /** The events task that started it. */
  fromTask: string;
  /**
   * The STATE of that task that called `start_task` — the automation — and which firing of it. Absent
   * on a task started before the state was recorded (it cannot be recovered, so it is left out).
   */
  state?: StartingState;
  /** The event's name (`git.pushed`), or empty when the step was handed none. */
  event: string;
  /** What happened, in a line: "git.pushed a1b2c3d on main" — see `eventSummary`. */
  summary: string;
}

/** The state that called `start_task`, as its task's journal records it. */
export interface StartingState {
  /** Its child key under the events root — the automation's name. */
  key: string;
  /** Its path from the root (`push_main`), the conversation's spelling. */
  path: string;
  /** Its state id (`system/events/push_main`) — what opening the task AT it names. */
  stateId: string;
  /** Which entry of that key — the n-th firing of the automation, from 0. */
  occurrence: number;
  /** Which call of its operation list made the start. */
  call: number;
}

/** What a started task keeps of the event that started it — the card's line. */
export interface StartingEvent {
  /** `git.pushed`. */
  name: string;
  /** "git.pushed a1b2c3d on main" — `eventSummary`. */
  summary: string;
}

/** One list a task is split on — see {@link TaskMeta.split}. */
export interface SplitEntry {
  /** The wire's expression, verbatim — the key the engine matches a later wire against. */
  expr: string;
  /** This task's element in that list. */
  index: number;
}

/** Where a fan-out-made task came from — see {@link TaskMeta.origin}. */
export interface TaskProvenance {
  /**
   * `split`: a copy of the parent, standing at the mount. `task`: a fresh task rooted at the mounted
   * state. `adopt`: a task that ran ALONE and was taken up afterwards (decision 0005 §2) — `taskId`
   * is the parent that adopted it and `key` the child it stands for there. It keeps its own journal,
   * sessions and workspace; only where it files changes. `started`: a task the EVENTS task started
   * as its child (decision 0010 §4, the rulings of 2026-09-25) — `taskId` is the events task, `key`
   * the automation (the calling state's key), `occurrence` which firing of it, `index` which call of
   * its operation list. A fresh task in its own workspace, filed under the events task as a
   * `task` child is, and mirrored into its journal the same way. `compare`: another model's copy of a
   * conversation (decision 0040) — `taskId` is the conversation the person sees, `key` which of the
   * composer's models it answers for. It works in that conversation's workspace, and is drawn only in it.
   */
  kind: "split" | "task" | "adopt" | "started" | "compare";
  /** The task whose list made this one. */
  taskId: string;
  /** The mount key the list was on, in that task. */
  key: string;
  /** Which entry of that mount — a loop around the mount makes a new batch each pass. Default 0. */
  occurrence?: number;
  /** The element's position in the list. */
  index: number;
  /** For `started`: the event it was started because of — the card's "started by events · …" line. */
  event?: StartingEvent;
  /** For `started`: the calling state's id and path, so opening the events task lands at it. */
  state?: { stateId: string; path: string };
  /** The element's own identity, when the wire named an id field. */
  item?: string;
  /**
   * For a split: who starts this task once its dependencies are done — the host (`"when_ready"`, at
   * once when it depends on nothing) or a person (`"manual"`). Absent reads as `"when_ready"`, the
   * wire's default.
   */
  start?: "manual" | "when_ready";
  /** For an adoption: the `parentTaskId` the task had before — a re-run's predecessor — put back if it is un-adopted. */
  formerParentTaskId?: string;
}

const TERMINAL: ReadonlySet<TaskStatus> = new Set(["completed", "failed", "canceled", "archived"]);

/** What can be archived: a task that finished, whichever way. */
const ARCHIVABLE: ReadonlySet<TaskStatus> = new Set(["completed", "failed", "canceled"]);

export function isArchivableStatus(status: TaskStatus): boolean {
  return ARCHIVABLE.has(status);
}

export function isTerminalStatus(status: TaskStatus): boolean {
  return TERMINAL.has(status);
}

/**
 * Statuses from which a (re-)run may begin.
 *
 * `canceled` is in the set, and that is the whole of what makes a stopped run resumable. A stop is
 * an INTERRUPTION — the difference between it and a crash is who caused it, which is not a fact about
 * whether there is anything left to pick up. Excluding it meant `resumable()` returned "no plan"
 * before it had looked, so a task whose record held eleven finished operations was offered a fresh
 * copy of itself.
 *
 * Pause and cancel differ in what they RELEASE — a paused run keeps its process and its worktree, a
 * canceled one gives them up — and not in whether they can be continued. Neither is the end of a
 * task's life; deleting is.
 */
export function isStartableStatus(status: TaskStatus): boolean {
  return status === "queued" || status === "interrupted" || status === "failed" || status === "canceled";
}

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

export function newTaskId(random: () => number = Math.random): string {
  let suffix = "";
  for (let i = 0; i < 10; i++) {
    suffix += ID_ALPHABET[Math.floor(random() * ID_ALPHABET.length)];
  }
  return `t-${suffix}`;
}

export function isTaskId(value: string): boolean {
  return /^t-[a-z0-9]{10}$/.test(value);
}

export function parseTaskMeta(raw: unknown, expectedId?: string): TaskMeta {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("task metadata must be a JSON object");
  }
  const meta = raw as Partial<TaskMeta>;
  if (typeof meta.id !== "string" || meta.id.length === 0) throw new Error("task metadata missing 'id'");
  if (expectedId !== undefined && meta.id !== expectedId) {
    throw new Error(`task metadata id '${meta.id}' does not match file name '${expectedId}'`);
  }
  if (typeof meta.title !== "string" || meta.title.length === 0) throw new Error("task metadata missing 'title'");
  if (typeof meta.workflow !== "string" || meta.workflow.length === 0) {
    throw new Error("task metadata missing 'workflow' (root state id)");
  }
  if (typeof meta.createdAt !== "string") throw new Error("task metadata missing 'createdAt'");
  return meta as TaskMeta;
}

/**
 * What the Chat view STARTS (decisions 0005 §3, 0006): a person began a conversation, and it may work
 * in the project, start a workflow, or only talk — the project's tools and the workflow tools, under
 * `ask-first`.
 */
export const CHAT_SESSION = "session";

/**
 * What a conversation was opened with: the one text input its workflow takes (decision 0021) — `message`
 * for `session`, whatever another workflow calls it. `null` when the inputs hold no single text.
 */
export function openingOf(inputs: Readonly<Record<string, JsonValue>> | undefined): string | null {
  const texts = Object.values(inputs ?? {}).filter((value): value is string => typeof value === "string");
  return texts.length === 1 ? texts[0]! : null;
}

/**
 * A conversation's BIRTH name, from the words it opened with.
 *
 * The same rule every chat client uses, and for the same reason: a list of conversations all called
 * "Conversation" is a list you have to open to read. The first line beats the first N characters —
 * a pasted stack trace names itself by its first line, and cutting mid-word through paragraph two
 * names it by nothing.
 *
 * In shared because both ends ask it: the Chat view names a new conversation with it, and the engine
 * recomputes it to tell a conversation still carrying the name it was born with — one it may give a
 * better name (`titleConversation`) — from one a person renamed.
 */
export function openingTitleOf(message: string): string {
  const line = message.trim().split("\n").find((l) => l.trim() !== "")?.trim() ?? "";
  if (line === "") return "New conversation";
  return line.length <= 60 ? line : `${line.slice(0, 57).trimEnd()}…`;
}

/** Where a dynamic workflow's root state is minted (`persistence/documents.ts`): the work a move connected, as children. */
export const DYNAMIC_WORKFLOW_PREFIX = "dynamic/";

/**
 * True for a task the Chat view owns — one the Chat view STARTED, whatever workflow it runs (decision
 * 0021). A dynamic workflow is not one (since 2026-11-19): it records how work was moved, and holds no
 * conversation of its own. Nor is another model's copy of a conversation (decision 0040): it is read
 * inside the one it answers beside, and listed nowhere.
 */
export function isConversation(task: { workflow: string; startedBy?: TaskStartedBy | undefined; origin?: { kind?: string | undefined } | undefined }): boolean {
  return startedFromChat(task) && task.origin?.kind !== "compare";
}

/**
 * True for a task the Chat view started, another model's copy of one included: what is said in it is
 * the person's, though it may be no conversation of its own ({@link isConversation}).
 */
export function startedFromChat(task: { startedBy?: TaskStartedBy | undefined }): boolean {
  return task.startedBy?.by === "chat";
}

/** What {@link parentTaskOf} and {@link drawnInsideParent} read of a task: how it was made, and what it was made for. */
export interface ChildLink {
  origin?: { kind?: string | undefined; taskId: string } | undefined;
  parentTaskId?: string | undefined;
}

/**
 * The task this one is a CHILD of, or `undefined`: the parent a fan-out element, an adoption or a
 * started task names (`origin.kind` `task`, `adopt`, `started` — a conversation's `start_task` is the
 * last), or, for a task with no origin, the task it was spawned for (`parentTaskId`: a sync's review
 * round). A FORK or a split copy is not a child: its `parentTaskId` names the task it was cut from.
 *
 * What a parent's state is rolled up over (the person, 2026-11-23: "a parent task should not count as
 * stopped when it has a non terminal child. the parent task should be in the waiting state which lets
 * me know that it has something that needs to be done").
 */
export function parentTaskOf(task: ChildLink): string | undefined {
  const kind = task.origin?.kind;
  if (kind === "task" || kind === "adopt" || kind === "started" || kind === "compare") return task.origin!.taskId;
  if (task.origin !== undefined) return undefined;
  return task.parentTaskId;
}

/**
 * A child that is drawn only INSIDE its parent — a mount's element, on the board of the state that
 * mounted it; a task a conversation or the events task started, in that one's transcript or column;
 * another model's copy of a conversation (decision 0040), beside that conversation's own answers —
 * never as a row of its own in a project's task list (`rootsBoard`). Its state is its parent's to show:
 * counted on its own as well, it lit the Tasks tab for a row the list could not draw.
 */
export function drawnInsideParent(task: ChildLink, present: (taskId: string) => boolean): boolean {
  const kind = task.origin?.kind;
  return kind === "task" || ((kind === "started" || kind === "compare") && present(task.origin!.taskId));
}

/**
 * Each task's ancestors, nearest first, through {@link parentTaskOf} — the tasks a child's ask or open
 * work rolls up into. Only ancestors among `tasks` are named; a cycle (corrupt records) stops the walk.
 */
export function ancestorsOf<T extends ChildLink & { taskId: string }>(tasks: readonly T[]): Map<string, string[]> {
  const byId = new Map(tasks.map((t) => [t.taskId, t] as const));
  const out = new Map<string, string[]>();
  for (const task of tasks) {
    const chain: string[] = [];
    const seen = new Set([task.taskId]);
    let at = parentTaskOf(task);
    while (at !== undefined && byId.has(at) && !seen.has(at)) {
      chain.push(at);
      seen.add(at);
      at = parentTaskOf(byId.get(at)!);
    }
    if (chain.length > 0) out.set(task.taskId, chain);
  }
  return out;
}
