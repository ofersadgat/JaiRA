/**
 * The window's activity as the framework's run rows (`RunRow`, `@mist-weaver-framework/threads`), for the
 * activity bar at its foot (`ActivityStrip.tsx`, the framework's `ActivityBar`): what waits on the person,
 * what is running, and what ran before, by day. It replaces the inbox strip's project lanes.
 *
 * - **Waiting**: every question, command approval and gate, a row each, titled by the TOP-LEVEL chat or
 *   task it rolls up to (the person, 2026-11-24, of the old strip: "the message itself belongs to a nested
 *   task, but presented at top level, so you have no idea what top level thing its talking about"), with
 *   the project and the titles down to the one that asks as its place, and what it asks as what it wants.
 * - **Running**: every task or conversation whose run is going and that asks nothing, with Stop.
 * - **Before**: the tasks and conversations that ended — finished, failed, stopped — at their news.
 *
 * The events task (always listening) and the engine's processes (no run, no conversation) are not runs a
 * person started, and are left out. Pure: the strip draws it and opens what a row names through
 * {@link ActivityRows.targets}.
 */
import type { RunRow, RunState } from "@mist-weaver-framework/threads";
import { SHARED_SESSION, isConversation, parentTaskOf, type LiveTask, type PendingApproval, type PendingInteraction, type PendingQuestion, type ProjectSummary, type ProjectTask } from "@jaira/shared/browser";
import { projectName } from "./projects";

/** What pressing a row opens: the task it is about, in its project. */
export interface ActivityTarget {
  taskId: string;
  project: string;
}

export interface ActivityRows {
  rows: RunRow[];
  /** What each row opens, by its id; a row with none only shows. */
  targets: ReadonlyMap<string, ActivityTarget>;
}

export interface ActivityInputs {
  pending: readonly PendingInteraction[];
  approvals: readonly PendingApproval[];
  questions: readonly PendingQuestion[];
  /** Every task the window holds (`AppState.allTasks`): titles, parent links, how each stands. */
  tasks: readonly Pick<ProjectTask, "taskId" | "project" | "title" | "status" | "answering" | "workflow" | "startedBy" | "origin" | "parentTaskId" | "createdAt" | "updatedAt" | "newsAt" | "system" | "type">[];
  /** The projects: their names, and their live tasks (when a run started, when a gate was parked). */
  projects: ReadonlyArray<Pick<ProjectSummary, "project" | "kind" | "label"> & { live?: readonly LiveTask[] | undefined }>;
  now: number;
  /** How many runs that ended are kept, newest first. */
  history?: number;
}

/** How many ended runs the history holds by default: a few days of work, not every task ever made. */
const HISTORY = 200;

const iso = (at: number): string => new Date(at).toISOString();

/** A task's `createdAt` (ISO, or a clock in ms as text) as ms; `fallback` when it says nothing. */
function msOf(at: string | number | undefined, fallback: number): number {
  if (typeof at === "number") return Number.isFinite(at) && at > 0 ? at : fallback;
  if (at === undefined || at === "") return fallback;
  const parsed = /^\d+$/.test(at) ? Number(at) : Date.parse(at);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** The gate's prompt when it has one (its first line of words), else its function in words. */
function gateText(p: PendingInteraction): string {
  const prompt = p.config?.prompt ?? (typeof p.inputs?.prompt === "string" ? p.inputs.prompt : undefined);
  const line = typeof prompt === "string" ? prompt.split("\n").map((l) => l.replace(/^[#>*\s-]+/, "").trim()).find((l) => l.length > 0) : undefined;
  return line ?? p.component.replace(/[_-]+/g, " ").trim();
}

/** How an ended task stands, as a run row says it, and in words. */
const ENDED: Partial<Record<ProjectTask["status"], { state: RunState; said: string }>> = {
  completed: { state: "done", said: "finished" },
  failed: { state: "failed", said: "failed" },
  canceled: { state: "stopped", said: "stopped" },
  interrupted: { state: "stopped", said: "interrupted" },
};

export function activityRowsOf(input: ActivityInputs): ActivityRows {
  const byId = new Map(input.tasks.map((t) => [t.taskId, t] as const));
  const shared = input.projects.find((p) => p.kind === "shared");
  const placeOf = (project: string): string =>
    project === SHARED_SESSION ? (shared?.label ?? "Shared") : (input.projects.find((p) => p.project === project)?.label ?? projectName(project));
  const liveWait = new Map<string, number>();
  const running = new Map<string, number>();
  for (const p of input.projects) {
    for (const t of p.live ?? []) {
      const into = t.kind === "waiting" ? liveWait : running;
      into.set(t.taskId, Math.min(into.get(t.taskId) ?? Infinity, t.since));
    }
  }
  /** The top-level task over `taskId`, and the titles from under it down to `taskId` — cycle-safe. */
  const rootOf = (taskId: string): { root: string; path: string[] } => {
    const chain = [taskId];
    const seen = new Set(chain);
    let at = byId.get(taskId);
    while (at !== undefined) {
      const parent = parentTaskOf(at);
      if (parent === undefined || seen.has(parent) || !byId.has(parent)) break;
      chain.push(parent);
      seen.add(parent);
      at = byId.get(parent);
    }
    return { root: chain[chain.length - 1]!, path: chain.slice(0, -1).reverse().map((id) => byId.get(id)?.title ?? id) };
  };

  const rows: RunRow[] = [];
  const targets = new Map<string, ActivityTarget>();
  const asking = new Set<string>();
  const ask = (kind: "question" | "approval" | "gate", requestId: string, taskId: string | undefined, project: string, text: string, since: number, waitingOn: string): void => {
    const found = taskId !== undefined ? rootOf(taskId) : undefined;
    const root = found !== undefined ? byId.get(found.root) : undefined;
    const id = `ask:${requestId}`;
    if (taskId !== undefined) asking.add(taskId);
    rows.push({
      id,
      kind,
      title: root?.title ?? (taskId !== undefined ? (byId.get(taskId)?.title ?? taskId) : text),
      where: [placeOf(root?.project ?? project), ...(found?.path ?? [])].join(" › "),
      state: "waiting",
      startedAt: iso(since),
      result: text,
      waitingOn,
      ...(taskId !== undefined ? { open: { kind: "run", id: taskId } as const } : {}),
    });
    if (taskId !== undefined) targets.set(id, { taskId, project });
  };
  // In the order an agent is blocked on them: its question, its command, then a workflow's gate.
  for (const q of input.questions) ask("question", q.requestId, q.taskId, q.project, q.questions[0]?.question ?? "the agent has a question", q.at, q.questions.length > 1 ? `your answers to ${q.questions.length} questions` : "your answer");
  for (const a of input.approvals) ask("approval", a.requestId, a.taskId, a.project, a.command ?? a.tool, a.at, "your approval");
  for (const p of input.pending) {
    if (p.moves === true) continue;
    ask("gate", p.requestId, p.taskId, p.project, gateText(p), liveWait.get(p.taskId) ?? byId.get(p.taskId)?.updatedAt ?? input.now, "you");
  }

  const ended: RunRow[] = [];
  for (const task of input.tasks) {
    if (task.system === "events" || task.type === "process") continue;
    const found = rootOf(task.taskId);
    // A task under another is placed under its top-level chat or task, and the ones between.
    const above = found.root === task.taskId ? [] : [byId.get(found.root)?.title ?? found.root, ...found.path.slice(0, -1)];
    const where = [placeOf(task.project), ...above].join(" › ");
    const kind = isConversation(task) ? "conversation" : "task";
    const startedAt = msOf(task.createdAt, task.updatedAt);
    const id = `task:${task.project}:${task.taskId}`;
    const going = task.status === "running" || task.status === "stopping" || task.answering === true;
    if (going) {
      if (asking.has(task.taskId)) continue;
      rows.push({
        id,
        kind,
        title: task.title,
        where,
        state: "running",
        startedAt: iso(running.get(task.taskId) ?? (task.answering === true ? task.updatedAt : startedAt)),
        ...(task.status === "stopping" ? { result: "stopping" } : {}),
        open: { kind: "run", id: task.taskId },
        stoppable: task.status !== "stopping",
      });
      targets.set(id, { taskId: task.taskId, project: task.project });
      continue;
    }
    const end = ENDED[task.status];
    // A task that asks is listed where it waits, even one the app closed under (`interrupted`, its gate kept).
    if (end === undefined || asking.has(task.taskId)) continue;
    ended.push({ id, kind, title: task.title, where, state: end.state, startedAt: iso(startedAt), endedAt: iso(task.newsAt ?? task.updatedAt), result: end.said, open: { kind: "run", id: task.taskId } });
    targets.set(id, { taskId: task.taskId, project: task.project });
  }
  ended.sort((a, b) => Date.parse(b.endedAt!) - Date.parse(a.endedAt!));
  for (const row of ended.slice(input.history ?? HISTORY)) targets.delete(row.id);
  rows.push(...ended.slice(0, input.history ?? HISTORY));
  return { rows, targets };
}
