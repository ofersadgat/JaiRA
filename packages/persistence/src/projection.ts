/**
 * Board and task-detail projection (DESIGN §11, §12).
 *
 * The engine's `EngineEvent` journal is the only source: folding it yields the
 * instance tree, each instance's status, and the active path. That is what makes
 * DESIGN §12's guarantee real — "task status is derived from its instance tree,
 * so the board never disagrees with the engine" — instead of the UI keeping its
 * own parallel state machine.
 *
 * Two event shapes need care:
 *  - `child.superseded` carries the **parent's** instanceId plus the cleared
 *    child key (a sequence reset, SPEC §3.3). History is kept; superseded
 *    instances just stop counting as active.
 *  - `instance.blocked` carries `instanceId: -1` — an input-wiring failure means
 *    the child never became an instance, so it is recorded separately rather
 *    than as a phantom node.
 */
import type { EngineEvent } from "@declarative-ai/hw";
import type { JsonValue } from "@declarative-ai/json";
import { isChatInstance } from "@jaira/runtime";
import { occurrenceOf } from "./load";
import { resolveLabel } from "./runLabel";
import type {
  BlockedChild,
  BoardCard,
  BoardColumn,
  BoardCrumb,
  BoardView,
  Holding,
  InReview,
  InstanceAddress,
  InstanceNode,
  InstanceStatus,
  InstanceTitle,
  OperationView,
  PathStep,
  TaskHeading,
  TaskOrigin,
  TaskStartedBy,
  TaskArchived,
  TaskStatus,
} from "@jaira/shared";
import type { StoredEvent } from "./eventLog";

/** A state's board-relevant shape, supplied by whoever holds the bundle. */
export interface StateShape {
  label?: string;
  /** Declared children, in board (column) order. */
  children: Array<{ key: string; stateId: string; label?: string }>;
  /** True when this state's operation needs a human (an interactive function). */
  interactive?: boolean;
  /**
   * True when the state DECLARES a computed `title` (SPEC §5.2) — what tells an instance whose title
   * is still pending from one that will never have one. The journal cannot say it: until the
   * `value.settled` event arrives, both look like nothing.
   */
  titled?: boolean;
  /**
   * How the state's call is drawn — a script's `renderUI` config (decision 0033 §4), copied onto every
   * instance of it so a view can read it. Nothing in the engine reads it.
   */
  present?: Record<string, JsonValue>;
}

/** The workflow shape a projection reads: state id → shape. */
export type WorkflowShape = Record<string, StateShape>;

/**
 * Deferred calls that LISTEN for something to happen rather than ask a person (runtime `eventHub.ts`,
 * `HostCapabilities.listens`): their `call.waiting` does not make an instance `waiting_for_user`.
 * Named here because the journal row names the call and nothing else about it.
 */
export const LISTENING_CALLS: ReadonlySet<string> = new Set(["on_event"]);

interface MutableNode extends Omit<InstanceNode, "children"> {
  children: MutableNode[];
}

/**
 * Settle one call's view on the node. A single operation IS its one call. A call of an operation LIST
 * (hw SPEC §7.1d, the rows carry `index`) is kept at its index in `operationCalls`, and `operation`
 * stays the one view every other reader asks — this call's status, and what the list has cost so far.
 */
function settleCall(node: MutableNode, index: number | undefined, view: OperationView): void {
  if (index === undefined) {
    node.operation = view;
    return;
  }
  const calls = (node.operationCalls ??= []);
  calls[index] = view;
  const costs = calls.map((call) => call?.costUsd).filter((cost): cost is number => cost !== undefined);
  const { costUsd: _own, ...rest } = view;
  node.operation = { ...rest, ...(costs.length > 0 ? { costUsd: costs.reduce((sum, cost) => sum + cost, 0) } : {}) };
}

export interface ProjectedRun {
  /** Instance roots (normally one — the workflow root). */
  instances: InstanceNode[];
  /** Outermost-first chain of live instances. Empty once the root terminates. */
  activePath: PathStep[];
  blocked: BlockedChild[];
}

const OUTCOME_STATUS: Record<string, InstanceStatus> = {
  success: "completed",
  error: "failed",
  canceled: "canceled",
  timeout: "timeout",
  // A person's move stepped past it (decision 0005) — not a failure, and not work left to do.
  skipped: "skipped",
};

/**
 * Fold a run's events into an instance forest.
 *
 * `shape` is optional and only sharpens status: an instance whose interactive
 * operation has started but not finished is `waiting_for_user` rather than a
 * generic `running`, which is what the board badge needs.
 */
/** The resolved inputs off an entry event, as plain JSON. Absent when the run recorded none. */
function inputsOf(event: Extract<EngineEvent, { type: "instance.entered" }>): Record<string, JsonValue> | undefined {
  const raw = event.inputs as Record<string, unknown> | undefined;
  if (raw === undefined) return undefined;
  const out: Record<string, JsonValue> = {};
  // A `ResolvedValue` wraps the value the engine settled on; anything not JSON-shaped (a stream, a
  // symbol) is dropped rather than stringified, because a card showing `[object Object]` is worse
  // than a card showing one input fewer.
  for (const [name, value] of Object.entries(raw)) {
    const unwrapped = value !== null && typeof value === "object" && "value" in value
      ? (value as { value: unknown }).value
      : value;
    if (unwrapped === undefined || typeof unwrapped === "function" || typeof unwrapped === "symbol") continue;
    out[name] = unwrapped as JsonValue;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** This run's name, resolved from the state's `label` against its own inputs — see `resolveLabel`. */
function runLabelOf(
  event: Extract<EngineEvent, { type: "instance.entered" }>,
  shape?: WorkflowShape,
): string | undefined {
  const declared = shape?.[event.stateId]?.label;
  return resolveLabel(declared, inputsOf(event) ?? {}).label;
}

/**
 * A settled field's value as display text. A `title` is typed a string, so anything else is a value
 * the engine should have refused; it is shown as JSON rather than dropped, because a card that says
 * something odd is easier to trace than one that silently says its label.
 */
function settledText(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const unwrapped = typeof value === "object" && !Array.isArray(value) && "value" in value ? (value as { value: unknown }).value : value;
  if (typeof unwrapped === "string") return unwrapped;
  if (unwrapped === undefined || unwrapped === null) return undefined;
  return JSON.stringify(unwrapped);
}

/** A `value.settled` event for `title`, as the instance node carries it — see {@link InstanceTitle}. */
export function titleOf(event: Extract<EngineEvent, { type: "value.settled" }>): InstanceTitle {
  const text = settledText(event.value);
  return {
    outcome: event.outcome,
    ...(text !== undefined ? { text } : {}),
    ...(event.fallback === true ? { fallback: true } : {}),
    ...(event.error !== undefined ? { error: event.error } : {}),
  };
}

export function projectRun(events: readonly EngineEvent[], shape?: WorkflowShape, atMs?: readonly number[]): ProjectedRun {
  const byId = new Map<string, MutableNode>();
  const roots: MutableNode[] = [];
  const blocked: BlockedChild[] = [];
  /** parent instanceId → child keys cleared by a sequence reset. */
  const supersededKeys = new Map<string, Set<string>>();
  /** instanceId → the deferred calls it is waiting on right now (`call.waiting`/`call.settled`). */
  const waitingCalls = new Map<string, Set<string>>();

  events.forEach((event, i) => {
    const at = atMs?.[i] ?? 0;
    switch (event.type) {
      case "instance.entered": {
        // A RE-STATED entry — the live spine of a continuation in a journal written before hw
        // stopped re-stating it, or a revived failure re-entering (Identity and Resume §04) — merges
        // into the instance it continues rather than growing a twin: the id is durable, the
        // structure is already known, and the entry means the machine is IN this instance again.
        const existing = byId.get(event.instanceId);
        if (existing !== undefined) {
          existing.status = "running";
          delete existing.endedAt;
          break;
        }
        const node: MutableNode = {
          instanceId: event.instanceId,
          stateId: event.stateId,
          ...(event.childKey !== undefined ? { childKey: event.childKey } : {}),
          ...(event.element !== undefined ? { element: event.element } : {}),
          ...(event.parentInstanceId !== undefined ? { parentInstanceId: event.parentInstanceId } : {}),
          status: "running",
          index: 0,
          superseded: false,
          startedAt: at,
          // What this run was CALLED WITH, and what to call it. Both come off the entry event, which
          // has carried the resolved inputs since the journal existed and projected them nowhere.
          // They are what tells four runs of one child apart: the state id, the child key and the
          // state's own name are identical across all of them.
          ...(inputsOf(event) !== undefined ? { inputs: inputsOf(event)! } : {}),
          ...(runLabelOf(event, shape) !== undefined ? { label: runLabelOf(event, shape)! } : {}),
          ...(shape?.[event.stateId]?.present !== undefined ? { present: shape[event.stateId]!.present! } : {}),
          children: [],
        };
        byId.set(node.instanceId, node);
        const parent = event.parentInstanceId !== undefined ? byId.get(event.parentInstanceId) : undefined;
        if (parent) {
          // A re-entered child key (loop iteration) supersedes the previous
          // instance under that key even without an explicit reset event.
          //
          // Not so for the elements of a fan-out (WORKFLOWS.md §6.2), which sit BESIDE each other:
          // the batch's first element is the entry and supersedes what came before under the key,
          // and every later element joins it rather than replacing it.
          if (node.childKey !== undefined && !(node.element !== undefined && node.element > 0)) {
            for (const sibling of parent.children) {
              if (sibling.childKey === node.childKey && sibling.instanceId !== node.instanceId) {
                sibling.superseded = true;
              }
            }
          }
          parent.children.push(node);
        } else {
          roots.push(node);
        }
        break;
      }
      case "operation.started": {
        const node = byId.get(event.instanceId);
        if (!node) break;
        const interactive = event.op === "function" && shape?.[event.stateId]?.interactive === true;
        settleCall(node, event.index, { kind: event.op, status: "running" });
        if (interactive) node.status = "waiting_for_user";
        // Known NOT to ask anyone: the shape is there and says so. Without a shape nothing is claimed.
        else if (event.op === "function" && shape?.[event.stateId] !== undefined) node.plainCall = true;
        break;
      }
      /**
       * The call itself, kept so a reader can find out what it RAN — see {@link OperationCall}.
       *
       * Separate from `operation.started` above and not folded into it, because the two are not the
       * same event and a state can have either without the other. `started` announces the state's
       * own operation and carries no id; `dispatched` carries the id and fires for every call the
       * state makes, including the ones an output expression makes on its own. A state whose three
       * outputs each call a function emits three of these and no `started` at all — which is exactly
       * the state that used to draw as "this ran nothing".
       *
       * Appended in journal order and DEDUPED by id: a resumed run re-issues a cut call under the
       * same scoped id, so the same dispatch can arrive twice, and two rows for one call would show
       * the reader the same function twice with the same answer.
       */
      case "operation.dispatched": {
        const node = byId.get(event.instanceId);
        if (!node) break;
        const calls = (node.calls ??= []);
        if (!calls.some((call) => call.operationId === event.operationId)) {
          calls.push({ operationId: event.operationId, kind: event.op, ...(event.site !== undefined ? { site: event.site } : {}) });
        }
        break;
      }
      // What a script said about a call its code made: its label, its phase, how it is drawn (decision 0033 §4).
      case "script.call.settled": {
        const node = byId.get(event.instanceId);
        if (!node) break;
        const said = {
          ...(event.label !== undefined ? { label: event.label } : {}),
          ...(event.phase !== undefined ? { phase: event.phase } : {}),
          ...(event.present !== undefined ? { present: event.present } : {}),
        };
        if (Object.keys(said).length > 0) (node.scriptCalls ??= {})[event.site] = said;
        break;
      }
      case "operation.completed": {
        const node = byId.get(event.instanceId);
        if (!node) break;
        const op: OperationView = { kind: event.op, status: "completed" };
        const cost = event.metrics?.costUsd;
        if (typeof cost === "number") op.costUsd = cost;
        settleCall(node, event.index, op);
        if (node.status === "waiting_for_user") node.status = "running";
        break;
      }
      case "operation.failed": {
        const node = byId.get(event.instanceId);
        if (!node) break;
        settleCall(node, event.index, {
          kind: event.op,
          status: "failed",
          reason: event.failure.reason,
          ...(event.failure.classification !== undefined ? { classification: event.failure.classification } : {}),
          // A failed call of a LIST still spent money, and the list's cost is summed over its calls.
          ...(event.index !== undefined && typeof event.metrics?.costUsd === "number" ? { costUsd: event.metrics.costUsd } : {}),
        });
        if (node.status === "waiting_for_user") node.status = "running";
        break;
      }
      /**
       * A transition is waiting on a person (`on_user_event`), so the instance is paused rather than
       * running — the same badge an interactive OPERATION gets, for the same reason. It reads as
       * running otherwise, and a board cannot show what it cannot tell apart: a task offering a drag
       * looks exactly like one whose agent is thinking.
       */
      case "call.waiting": {
        const node = byId.get(event.instanceId);
        if (!node) break;
        // A rule LISTENING for something to happen (`on_event`) waits on the world, not on a person:
        // the instance stays `running` — an events task at rest is listening, not waiting for you.
        if (LISTENING_CALLS.has(event.call)) break;
        waitingCalls.set(event.instanceId, (waitingCalls.get(event.instanceId) ?? new Set()).add(event.operationId));
        if (node.status === "running") node.status = "waiting_for_user";
        break;
      }
      case "call.settled": {
        const node = byId.get(event.instanceId);
        if (!node) break;
        const waits = waitingCalls.get(event.instanceId);
        waits?.delete(event.operationId);
        // Counted, not flagged: a guard can be waiting on two calls, and the first to answer does not
        // end the wait.
        if (node.status === "waiting_for_user" && (waits === undefined || waits.size === 0)) node.status = "running";
        break;
      }
      /**
       * A computed field settled (SPEC §5.3). Two are the board's business: the `title` a card is
       * named by, and a computed `label`, which stands in for the declared one the shape could not
       * carry (a bound label is absent from the loaded state until an instance evaluates it).
       *
       * The LATEST event wins. A field settles once per instance, but a retry that revived a failed
       * instance evaluates an absent field afresh, and the second answer is the one that stands.
       */
      case "value.settled": {
        const node = byId.get(event.instanceId);
        if (!node) break;
        if (event.field === "title") node.title = titleOf(event);
        else if (event.field === "label") {
          const text = settledText(event.value);
          if (text !== undefined) node.label = text;
        }
        break;
      }
      case "transition.taken": {
        const node = byId.get(event.instanceId);
        if (node) node.index = event.index;
        // A DIRECTED transition (`by`) on an instance that had ended REOPENS it, and the path above
        // it: a finished task that took a person's move is somewhere again, and says so until the
        // reopened instances journal their new ends.
        if (node && event.by !== undefined) {
          for (let up: MutableNode | undefined = node; up !== undefined; up = up.parentInstanceId === undefined ? undefined : byId.get(up.parentInstanceId)) {
            if (isLive(up)) break;
            up.status = "running";
            delete up.endedAt;
          }
        }
        // A chat child's next message REOPENS it, and it alone (`chatTurn.ts`: each turn ends the
        // instance, the next one reopens it). Its first message enters it running; without this every
        // message after read as ended while it ran, and a run page found no running call to draw that
        // turn's approval under. The run it hangs from stays as it ended: a turn is not the run.
        else if (node && isChatInstance(node.instanceId) && !isLive(node)) {
          node.status = "running";
          delete node.endedAt;
        }
        break;
      }
      case "child.superseded": {
        let keys = supersededKeys.get(event.instanceId);
        if (!keys) {
          keys = new Set();
          supersededKeys.set(event.instanceId, keys);
        }
        keys.add(event.childKey);
        const parent = byId.get(event.instanceId);
        if (parent) {
          for (const child of parent.children) {
            if (child.childKey === event.childKey) child.superseded = true;
          }
        }
        break;
      }
      case "instance.blocked": {
        // instanceId is the -1 sentinel: no instance exists to attach this to.
        blocked.push({ stateId: event.stateId, reason: event.reason });
        break;
      }
      case "instance.terminated": {
        const node = byId.get(event.instanceId);
        if (!node) break;
        node.status = OUTCOME_STATUS[event.outcome] ?? "failed";
        node.endedAt = at;
        if (event.failure !== undefined && node.operation !== undefined) {
          node.operation = { ...node.operation, status: "failed", reason: event.failure.reason };
          // The call of a list that was still running is the one the failure ended.
          const calls = node.operationCalls ?? [];
          for (let i = calls.length - 1; i >= 0; i--) {
            if (calls[i]?.status !== "running") continue;
            calls[i] = { ...calls[i]!, status: "failed", reason: event.failure.reason };
            break;
          }
        }
        break;
      }
    }
  });

  return { instances: stampAddresses(roots), activePath: activePathOf(roots), blocked };
}

/**
 * Every node's ADDRESS, stamped as the tree is handed out — see `InstanceNode.address`.
 *
 * Here rather than in the renderer because the walk is already happening and because the address has
 * to be the SAME one `replay.ts` keys its answers on: a run's recorded fork point is compared
 * against these, and two walks that counted occurrences even slightly differently would disagree
 * about which iteration of a loop a panel belongs to, silently.
 *
 * The counting rule is `addressesOf`': occurrence counts entries under one key in this parent, over
 * ALL siblings including superseded ones, because a loop's second iteration is occurrence 1 whether
 * or not the first was cleared.
 */
function stampAddresses(roots: readonly InstanceNode[], prefix: InstanceAddress = []): InstanceNode[] {
  const seen = new Map<string, number>();
  return roots.map((node) => {
    let address = prefix;
    if (node.childKey !== undefined) {
      const occurrence = occurrenceOf(seen, node.childKey, node.element);
      address = [...prefix, { childKey: node.childKey, occurrence, ...(node.element !== undefined ? { element: node.element } : {}) }];
    }
    return { ...node, address, children: stampAddresses(node.children, address) };
  });
}

/**
 * Whether an instance still counts as somewhere the run IS — the BOARD's question: running, or
 * parked on a person or a dependency, and not superseded.
 *
 * A resume asks a different question and answers it with its own rule (`buildTaskLoad`'s revival
 * rule in load.ts): there, a child that ended unhandled and without success — nothing advanced past
 * it — is presented live so it re-enters, where the board draws the same child as failed. The two
 * disagree on purpose: the board says what happened, the resume says what to do next. Exported for
 * the callers that want the board's answer (a connect's legality check).
 */
export function isLive(node: MutableNode | InstanceNode): boolean {
  return !node.superseded && (node.status === "running" || node.status === "waiting_for_user" || node.status === "blocked");
}

/** The outermost-first chain of live instances: root → deepest running child. */
export function activePathOf(roots: readonly InstanceNode[]): PathStep[] {
  const path: PathStep[] = [];
  let level: readonly InstanceNode[] = roots;
  for (;;) {
    // The most recently entered live instance wins — a loop's later iteration.
    const node = [...level].reverse().find(isLive);
    if (!node) return path;
    path.push({
      instanceId: node.instanceId,
      stateId: node.stateId,
      ...(node.childKey !== undefined ? { childKey: node.childKey } : {}),
    });
    level = node.children;
  }
}

/**
 * The chain a run came to REST on: outermost-first, deepest last, live or not.
 *
 * {@link activePathOf} answers "where is this task now" and is empty the moment a run ends, which is
 * the right answer to that question and the wrong one for a board — a finished task is still a task
 * that went somewhere, and a board that only knows about live paths has nowhere to put it. So the
 * same walk, without the liveness test: the last non-superseded instance at each level, which for a
 * running task IS the active path and for a finished one is where it stopped.
 *
 * Superseded instances are skipped here as they are there. A loop's earlier iteration was replaced
 * by a later one, and the run does not rest on it.
 */
export function restingPathOf(roots: readonly InstanceNode[]): PathStep[] {
  const path: PathStep[] = [];
  let level: readonly InstanceNode[] = roots;
  for (;;) {
    const node = [...level].reverse().find((n) => !n.superseded);
    if (node === undefined) return path;
    path.push({
      instanceId: node.instanceId,
      stateId: node.stateId,
      ...(node.childKey !== undefined ? { childKey: node.childKey } : {}),
    });
    level = node.children;
  }
}

/**
 * Where a board should place this run: where it is, or where it stopped.
 *
 * One rule for both, so a card does not move to a different column at the moment its run ends.
 */
export function boardPathOf(run: ProjectedRun): PathStep[] {
  return run.activePath.length > 0 ? run.activePath : restingPathOf(run.instances);
}

/**
 * The name a task displays — see {@link TaskHeading} and SPEC §5.2.
 *
 * Walks the board path ({@link boardPathOf}, so a finished task keeps the name it had while running)
 * from the INNERMOST instance outward and stops at the first one that declares a title: its state is
 * `titled` in the shape, or — the same fact from the journal's side — a title has settled on it. The
 * nearest declarer wins over any ancestor's, settled or not: a child that names itself is what the
 * task is about right now, and falling through to a parent's title while the child's is still
 * settling would show one name and then swap it for another.
 *
 * While the title is PENDING the declaring state's label stands in, flagged so a renderer can draw
 * it as a placeholder. Pending needs the instance to still be live: a run that ended before its title
 * settled is not waiting for one, and drawing it as though it were would be a promise nobody keeps.
 * A binding that failed with no `failureValue` also leaves the label, with the error beside it.
 *
 * Undefined when nothing on the path declares a title, which is the caller's cue to keep the task's
 * own name.
 */
export function headingOf(run: ProjectedRun, shape?: WorkflowShape): TaskHeading | undefined {
  const path = boardPathOf(run);
  if (path.length === 0) return undefined;
  const byId = new Map(flattenInstances(run.instances).map((node) => [node.instanceId, node]));
  for (let i = path.length - 1; i >= 0; i--) {
    const step = path[i]!;
    const node = byId.get(step.instanceId);
    if (node === undefined) continue;
    const title = node.title;
    if (title === undefined && shape?.[node.stateId]?.titled !== true) continue;
    const at = { instanceId: node.instanceId, stateId: node.stateId };
    if (title?.text !== undefined) {
      return {
        text: title.text,
        ...(title.fallback === true ? { fallback: true } : {}),
        ...(title.error !== undefined ? { error: title.error } : {}),
        ...at,
      };
    }
    const label = node.label ?? shape?.[node.stateId]?.label ?? node.stateId.split("/").pop() ?? node.stateId;
    return {
      text: label,
      ...(title === undefined && isLive(node) ? { pending: true } : {}),
      ...(title?.error !== undefined ? { error: title.error } : {}),
      ...at,
    };
  }
  return undefined;
}

/**
 * The child a level's instance rests on: its last non-superseded child, live or not.
 *
 * The same reading {@link restingPathOf} takes one level down, asked of ONE instance — the level a
 * board is drawing — rather than walked from the roots, so a card can be filed under the column its
 * run stopped in when the live path ends above it. Undefined for an instance that entered no child.
 */
export function restingChildOf(roots: readonly InstanceNode[], instanceId: string): InstanceNode | undefined {
  const node = flattenInstances(roots).find((n) => n.instanceId === instanceId);
  return node === undefined ? undefined : [...node.children].reverse().find((n) => !n.superseded);
}

/** Flatten a forest depth-first (roots first) — handy for tests and list views. */
export function flattenInstances(nodes: readonly InstanceNode[]): InstanceNode[] {
  const out: InstanceNode[] = [];
  const walk = (list: readonly InstanceNode[]): void => {
    for (const n of list) {
      out.push(n);
      walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

/** Convert stored rows to the `(events, times)` pair `projectRun` folds. */
export function eventsOf(rows: readonly StoredEvent[]): { events: EngineEvent[]; atMs: number[] } {
  return { events: rows.map((r) => r.event), atMs: rows.map((r) => r.createdAt) };
}

// --- Board -------------------------------------------------------------------

/** One task's projected run plus the metadata a card needs. */
export interface TaskProjection {
  taskId: string;
  title: string;
  status: TaskStatus;
  workflow: string;
  labels?: string[];
  /** Set when archived: the card carries it, and the board decides whether to show it. */
  archived?: TaskArchived;
  updatedAt: number;
  /** When its row last had news (`TaskSummary.newsAt`). */
  newsAt?: number;
  /** The newest clock among the tasks under it (`TaskSummary.childAt`). */
  childAt?: number;
  /** When it was made, as a time (`BoardCard.createdAt`). */
  createdAt?: number;
  run: ProjectedRun;
  /** How a fan-out made this task, when one did (decision 0003) — what files a mount task in its parent's column. */
  origin?: TaskOrigin;
  /** What started it, when the events task did (decision 0010 §4). */
  startedBy?: TaskStartedBy;
  /** The dependencies still unfinished — non-empty means the task is holding. */
  waitingFor?: Holding[];
  /** A merge request the task is waiting on (decision 0004). */
  inReview?: InReview;
  /** A connect can still be taken back (`TaskSummary.undoable`). */
  undoable?: true;
}

const TERMINAL: ReadonlySet<TaskStatus> = new Set(["completed", "failed", "canceled", "archived"]);

/**
 * `levelIndex` is where this board's level sits on the task's active path. The
 * card is placed in the column at `levelIndex + 1`, so a drill-down is only
 * meaningful when the path continues *below* that column — hence `+ 2`.
 */
function cardOf(
  task: TaskProjection,
  path: PathStep[],
  levelIndex: number,
  activeStatus?: InstanceStatus,
  shape?: WorkflowShape,
): BoardCard {
  const deepest = path[path.length - 1];
  // Only for a run that is OVER. A live run has terminated instances behind it — every child it has
  // finished with — and reporting the newest of those as a completion date would put a date on a
  // card that is still moving.
  const ended = TERMINAL.has(task.status) ? endedAtOf(task.run) : undefined;
  const heading = headingOf(task.run, shape);
  return {
    ...(ended !== undefined ? { endedAt: ended } : {}),
    taskId: task.taskId,
    title: task.title,
    status: task.status,
    ...(task.archived !== undefined ? { archived: task.archived } : {}),
    workflow: task.workflow,
    ...(activeStatus !== undefined ? { activeStatus } : {}),
    ...(deepest !== undefined ? { activeStateId: deepest.stateId } : {}),
    activePath: path,
    hasSubBoard: path.length > levelIndex + 2,
    ...(task.labels !== undefined ? { labels: task.labels } : {}),
    ...(heading !== undefined ? { heading } : {}),
    ...(task.origin !== undefined ? { origin: task.origin } : {}),
    ...(task.origin?.kind === "adopt" ? { under: task.origin.taskId } : {}),
    ...(task.startedBy !== undefined ? { startedBy: task.startedBy } : {}),
    ...(task.waitingFor !== undefined && task.waitingFor.length > 0 ? { waitingFor: task.waitingFor } : {}),
    ...(task.inReview !== undefined ? { inReview: task.inReview } : {}),
    ...(task.undoable === true ? { undoable: true as const } : {}),
    updatedAt: task.updatedAt,
    ...(task.newsAt !== undefined ? { newsAt: task.newsAt } : {}),
    ...(task.childAt !== undefined ? { childAt: task.childAt } : {}),
    ...(task.createdAt !== undefined ? { createdAt: task.createdAt } : {}),
  };
}

/**
 * When a run ended: the last of its instances to terminate.
 *
 * The MAX rather than the root's own `endedAt`, because a root that was cancelled or that failed on
 * the way out is not guaranteed to be the last thing recorded, and "when was this over" should not
 * depend on which node happened to be written last. Undefined while anything is still open, which is
 * exactly the case where a card has no completion to report.
 */
export function endedAtOf(run: ProjectedRun): number | undefined {
  let ended: number | undefined;
  for (const node of flattenInstances(run.instances)) {
    if (node.endedAt !== undefined && (ended === undefined || node.endedAt > ended)) ended = node.endedAt;
  }
  return ended;
}

/** Status of the deepest live instance — what a card's badge shows. */
function activeStatusOf(run: ProjectedRun): InstanceStatus | undefined {
  const deepest = run.activePath[run.activePath.length - 1];
  if (deepest === undefined) return undefined;
  return flattenInstances(run.instances).find((n) => n.instanceId === deepest.instanceId)?.status;
}

/**
 * Project one board level: columns are the level state's declared children (in
 * declaration/sequence order), and each task is placed in the column its path
 * enters at that level.
 *
 * PATH, not active path — see {@link boardPathOf}. A finished task used to have
 * no active path and so no column, and every one of them piled into a tray at
 * the bottom of the board labelled with what it was not. It went somewhere; the
 * board says where, and the card's own status says that it is done.
 *
 * A task whose path reaches the level but no further sits in `atLevel` (the
 * level's own operation is running). One that never reached the level at all is
 * not on this board and is left off it.
 */
export function projectBoard(
  shape: WorkflowShape,
  level: string,
  tasks: readonly TaskProjection[],
  options?: { breadcrumb?: BoardCrumb[] },
): BoardView {
  const levelShape = shape[level];
  const columns: BoardColumn[] = (levelShape?.children ?? []).map((child) => ({
    key: child.key,
    stateId: child.stateId,
    ...(child.label ?? shape[child.stateId]?.label ? { label: child.label ?? shape[child.stateId]?.label } : {}),
    cards: [],
  }));
  const byKey = new Map(columns.map((c) => [c.key, c]));
  const atLevel: BoardCard[] = [];
  const finished: BoardCard[] = [];
  const byTaskId = new Map(tasks.map((task) => [task.taskId, task]));

  for (const task of tasks) {
    const path = boardPathOf(task.run);
    // Where does this path sit relative to `level`?
    const at = path.findIndex((step) => step.stateId === level);
    const card = cardOf(task, path, Math.max(at, 0), activeStatusOf(task.run), shape);

    /**
     * A task a MOUNT made (decision 0003, `each: "task"`) is an element of its parent's fan-out, and
     * its place on a board is the column of that mount — in the board of the state that mounted it.
     * Its own path begins at the mounted state, which is below this level and never names it, so
     * without this it would be on no board at all. Filed where its parent stands: the parent is one
     * of these tasks, its path passes through this level, and the mount is one of these columns.
     */
    // An ADOPTED task (decision 0005 §2) files the same way: it stands for the child that mounts its state.
    // So does a task the events task STARTED as its child (decision 0010 §4): in the automation's column.
    const made = (task.origin?.kind === "task" || task.origin?.kind === "adopt" || task.origin?.kind === "started") && task.origin.key !== undefined ? task.origin : undefined;
    const parent = made !== undefined ? byTaskId.get(made.taskId) : undefined;
    const column = made?.key !== undefined ? byKey.get(made.key) : undefined;
    if (made !== undefined && parent !== undefined && column !== undefined && boardPathOf(parent.run).some((step) => step.stateId === level)) {
      column.cards.push(card);
      if (TERMINAL.has(task.status)) finished.push(card);
      continue;
    }

    if (path.length === 0) {
      // Never run. It will BEGIN at its workflow root, so it is at this level exactly when this
      // level IS that root — the honest answer for a queued task, and the one that keeps it on the
      // board it is about to move through rather than in a tray of what the columns would not take.
      if (task.workflow === level) atLevel.push(card);
    } else if (at >= 0) {
      const next = path[at + 1];
      const column = next?.childKey !== undefined ? byKey.get(next.childKey) : undefined;
      if (column) column.cards.push(card);
      else {
        /**
         * The path stops AT the level while a child under it has already run: the level is live and
         * nothing beneath it is. That is a run parked BETWEEN children — a transition waiting on a
         * person after one child finished, or a child that failed on its way out with the parent
         * still deciding — and the card belongs in the column it came to rest in, with the lane
         * inside that column saying it is paused. Filed at the level instead, a task waiting to be
         * dragged out of `product` sat in a tray under the board while every column stayed empty,
         * which is the one arrangement that cannot be dragged from.
         *
         * The level's own operation running before any child has entered still lands here, because
         * there is no resting child yet — which is what `atLevel` is for.
         */
        const rest = restingChildOf(task.run.instances, path[at]!.instanceId);
        const resting = rest?.childKey !== undefined ? byKey.get(rest.childKey) : undefined;
        if (resting) resting.cards.push(card);
        else atLevel.push(card);
      }
    }

    /**
     * The census: runs that ENDED and that went through this level.
     *
     * Not a bucket — a card here is usually in a column too — and not the same question as where the
     * run came to rest, which is why it is asked of the whole instance tree rather than of the path.
     * A run that passed through `goals` on its way to `critique` rests in `critique` and has still
     * been to `goals`, and "what has run here" is exactly what `StateView.tasksRecent` asks.
     */
    if (TERMINAL.has(task.status) && flattenInstances(task.run.instances).some((n) => n.stateId === level)) {
      finished.push(card);
    }
  }

  return {
    level,
    ...(levelShape?.label !== undefined ? { label: levelShape.label } : {}),
    breadcrumb: options?.breadcrumb ?? [{ stateId: level, ...(levelShape?.label !== undefined ? { label: levelShape.label } : {}) }],
    columns,
    atLevel,
    finished,
  };
}

/**
 * The breadcrumb from the workflow root down to `level`, inclusive.
 *
 * Each step carries the name the BOARD would draw for it, resolved the same way a column's is: the
 * parent's declared override, then the state's own label. Without that the path spelled a state by
 * its file name while the column you clicked to get there spelled it by its title — see
 * {@link BoardCrumb}.
 */
export function breadcrumbOf(shape: WorkflowShape, rootId: string, level: string): BoardCrumb[] {
  const crumbOf = (stateId: string, declared?: string): BoardCrumb => {
    const label = declared ?? shape[stateId]?.label;
    return { stateId, ...(label !== undefined ? { label } : {}) };
  };
  const seen = new Set<string>();
  const walk = (id: string, trail: BoardCrumb[], declared?: string): BoardCrumb[] | undefined => {
    const here = [...trail, crumbOf(id, declared)];
    if (id === level) return here;
    if (seen.has(id)) return undefined;
    seen.add(id);
    for (const child of shape[id]?.children ?? []) {
      const hit = walk(child.stateId, here, child.label);
      if (hit) return hit;
    }
    return undefined;
  };
  // A level the walk cannot reach still gets a crumb: the path names where the board says it is.
  return walk(rootId, []) ?? [crumbOf(level)];
}
