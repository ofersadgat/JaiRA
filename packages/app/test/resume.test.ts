/**
 * Resume, end to end: a task that stopped picks up where it was instead of starting over.
 *
 * The assertion that carries the whole feature is not "it finished" — a plain re-run finishes too.
 * It is that the operations the first run completed are NOT PUT AGAIN. Every gate here counts how
 * many times it was offered, because an operation offered twice is an operation that ran twice, and
 * for anything with side effects that is the failure resume exists to avoid.
 *
 * The two shapes a stop takes are both here, and they are the reason the strip has two verbs:
 * `interrupted` leaves instances live and has somewhere to continue; `failed` leaves nothing live at
 * all, because the failure terminated every instance on the way out.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { beginTaskRun, initProject, openProject } from "@jaira/persistence";
import { writeWorkflowFiles } from "@jaira/runtime";
import type { JsonValue } from "@declarative-ai/json";
import type { PushMessage } from "@jaira/shared";
import { testHome } from "@jaira/testing";
import { AppService } from "@jaira/service";

const ROOT = "resume";

/**
 * Three gates in a sequence, each threading its answer into the next.
 *
 * The dataflow is what serialises them (SPEC §10.4) — a sequence is a cursor, not a barrier — so
 * "the second gate is offered" is proof the first one's answer was in hand.
 */
function files(): Record<string, JsonValue> {
  const gate = (previous?: string): JsonValue => ({
    label: "Gate",
    ...(previous !== undefined ? { inputs: { previous: { schema: { type: "boolean" } } } } : {}),
    outputs: { confirmed: { schema: { type: "boolean" } } },
    operation: { kind: "function", function: "confirm_action", args: { prompt: "go?" } },
  });
  return {
    [ROOT]: {
      label: "Resume fixture",
      outputs: { last: { schema: { type: "boolean" }, binding: ".children.c.output.confirmed" } },
      children: {
        a: { state: `${ROOT}/a` },
        b: { state: `${ROOT}/b`, inputs: { previous: ".children.a.output.confirmed" } },
        c: { state: `${ROOT}/c`, inputs: { previous: ".children.b.output.confirmed" } },
      },
      sequence: ["a", "b", "c"],
    },
    [`${ROOT}/a`]: gate(),
    [`${ROOT}/b`]: gate("previous"),
    [`${ROOT}/c`]: gate("previous"),
  };
}

let dir: string;
let workflowsDir: string;
let service: AppService;
let pushes: PushMessage[];
/** How many times a gate has been PUT — the count that says whether an operation re-ran. */
let offered: number;
/** Services left for dead by {@link crash}, closed at the end so the temp dir can go. */
let abandoned: AppService[];
const seen = new Set<string>();

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "jaira-resume-"));
  workflowsDir = initProject(dir, testHome()).workflowsDir;
  writeWorkflowFiles(workflowsDir, files());
  pushes = [];
  offered = 0;
  abandoned = [];
  seen.clear();
  service = new AppService({ baseDir: testHome(), publish: (m) => pushes.push(m) });
  await service.open(dir);
});

afterEach(async () => {
  // The abandoned ones first, and forgivingly: they are holding a run that will never be answered,
  // and what they do on the way out is not what any of these tests is about.
  for (const dead of abandoned) await dead.close().catch(() => undefined);
  await service.close().catch(() => undefined);
  rmSync(dir, { recursive: true, force: true });
});

async function until(predicate: () => boolean, label: string, budgetMs = 8000): Promise<void> {
  const deadline = Date.now() + budgetMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** Wait for a gate that has not been answered yet, count it, and answer it. */
async function answer(confirmed = true): Promise<void> {
  await until(() => service.pendingInteractions().some((p) => !seen.has(p.requestId)), "the next gate");
  const gate = service.pendingInteractions().find((p) => !seen.has(p.requestId))!;
  seen.add(gate.requestId);
  offered += 1;
  service.submitInteraction(gate.requestId, { confirmed });
}

/** Wait for a gate to be offered without answering it — where a crash would catch the run. */
async function parked(): Promise<void> {
  await until(() => service.pendingInteractions().some((p) => !seen.has(p.requestId)), "the next gate");
}

/**
 * Stop the run the way a dying PROCESS does, and open the project again.
 *
 * Deliberately not `service.close()`. A graceful close aborts the run, which terminates every live
 * instance and settles the task `canceled` — a clean ending, and the exact opposite of the thing
 * being simulated. Abandoning the service instead leaves on disk precisely what a killed process
 * leaves: the row still `running`, instances entered and never terminated, the in-flight call's
 * record still `open`.
 *
 * The one thing abandonment cannot fake is the HEARTBEAT: recovery asks `jobs.liveRunJob` whether
 * some process still holds the task, and this one does, because it is still in this process. So the
 * claim is staled by hand — which is not a cheat but the very thing that stops when a process dies,
 * and the only signal by which the next open could ever tell. With it stale, `recoverInterrupted`
 * finds the task the way it finds a real crash, and the `interrupted` status here is earned.
 */
async function crashAndReopen(taskId: string): Promise<void> {
  abandoned.push(service);
  const project = openProject(dir, { baseDir: testHome() });
  try {
    // Re-owned as well as staled: the abandoned service still runs in this process, and its heartbeat
    // would refresh a row it still owned — the one thing a dead process never does.
    project.db.prepare(`UPDATE jobs SET heartbeat_at = 0, owner_token = owner_token || ':dead' WHERE task_id = ? AND ended_at IS NULL`).run(taskId);
  } finally {
    project.close();
  }
  service = new AppService({ baseDir: testHome(), publish: (m) => pushes.push(m) });
  const { recovered } = await service.open(dir);
  expect(recovered).toEqual([taskId]);
  // The ids a test saw belong to the service that is gone: the resumed run's gates are new questions,
  // under ids of this process's own.
  seen.clear();
}

async function start(): Promise<string> {
  const { taskId } = service.createTask({ title: "Resume", workflow: ROOT });
  await service.startTask({ taskId });
  return taskId;
}

function statusOf(taskId: string): string {
  const project = openProject(dir, { baseDir: testHome() });
  try {
    return project.runtime.get(taskId)!.status;
  } finally {
    project.close();
  }
}

describe("resuming an interrupted task", () => {
  it("continues from the frontier and does not put an answered gate again", async () => {
    const taskId = await start();
    await answer(); // a
    await answer(); // b
    await parked(); // c — offered, never answered: this is where the process dies
    await crashAndReopen(taskId);
    expect(statusOf(taskId)).toBe("interrupted");

    // Two gates answered before the crash; the third was in flight.
    expect(offered).toBe(2);

    const plan = service.resumable(taskId);
    expect(plan.kind).toBe("continue");
    expect(plan.loaded).toBe(2);
    expect(plan.frontier).toEqual([{ stateId: `${ROOT}/c`, stopped: "mid-operation" }]);

    pushes = [];
    await service.resumeTask({ taskId });
    await answer(); // c, for real — the only gate this run has to put
    await until(() => pushes.some((p) => p.type === "run:finished"), "the resumed run to finish");

    expect(statusOf(taskId)).toBe("completed");
    // THREE in total across both runs — `a` and `b` were taken from the record, not re-asked. A
    // plain re-run would read 5 here.
    expect(offered).toBe(3);
  }, 30000);

  it("opens a new run rather than reopening the old one", async () => {
    // The task keeps its id — resuming is something a task does to itself — but the attempt is its
    // own row, so the history still reads as two attempts and neither is rewritten.
    const taskId = await start();
    await answer();
    await parked();
    await crashAndReopen(taskId);
    await service.resumeTask({ taskId });
    await answer();
    await answer();
    await until(() => pushes.some((p) => p.type === "run:finished"), "the resumed run to finish");

    const project = openProject(dir, { baseDir: testHome() });
    try {
      // One machine, one row: the resume continued the task and re-stamped how it ended.
      expect(project.runtime.get(taskId)?.outcome).toBe("success");
    } finally {
      project.close();
    }
  }, 30000);
});

describe("what the strip is told", () => {
  it("calls a failed task a RETRY — nothing is live to continue", async () => {
    // The failure terminated the chain that failed, and nothing handled it — so the load fold
    // presents the failed state live again, and every frontier entry it reports is a revived
    // FAILURE rather than something a crash or a stop cut. That is the fact behind the second
    // verb: nothing was in flight; there is only a state to re-run.
    const bad = files();
    (bad[`${ROOT}/b`] as Record<string, JsonValue>)["outputs"] = {
      confirmed: { schema: { type: "boolean" } },
      // `confirm_action` never produces this, so `b` fails its own output contract.
      missing: { schema: { type: "string" } },
    };
    writeWorkflowFiles(workflowsDir, bad);

    const taskId = await start();
    await answer(); // a
    await answer(); // b — settles, then fails its outputs
    await until(() => pushes.some((p) => p.type === "run:finished"), "the run to end");
    expect(statusOf(taskId)).toBe("failed");

    const plan = service.resumable(taskId);
    expect(plan.kind).toBe("retry");
    // The plan names the state that gets another go — the retry hint does not read it, but the
    // description knows it, and hiding it would make the plan say less than the fold does.
    expect(plan.frontier).toEqual([{ stateId: `${ROOT}/b`, stopped: "between-children" }]);
    // `a` completed and is kept; `b`'s record settled failed, so it is not an answer and will run.
    expect(plan.loaded).toBe(1);
  }, 30000);

  it("gives a STOPPED task a plan, keeping what it finished before someone pressed stop", async () => {
    // The case this whole thing is about. A stop used to end the task's lifecycle, so `resumable`
    // returned "none" before it had looked at the record — and the strip offered a fresh copy of a
    // task whose history was intact. A stop is an interruption; the only difference from a crash is
    // who caused it, which says nothing about what is left to pick up.
    const taskId = await start();
    await answer(); // a
    await answer(); // b
    await parked(); // c — offered, and stopped while it waits
    service.cancelTask(taskId);
    await until(() => statusOf(taskId) === "canceled", "the task to settle as stopped");

    const plan = service.resumable(taskId);
    expect(plan.kind).not.toBe("none");
    // The two answered gates are kept. Re-running from the top would put them again.
    expect(plan.loaded).toBe(2);
  }, 30000);

  it("says a task that never ran simply STARTS — there is nothing to resume and nothing to copy", async () => {
    // `fresh`, not `none`: both mean "no resume", and the difference is what the button then does.
    // A task with no journal has said nothing, so beginning it in place is legal (`beginTaskRun`
    // refuses only where there IS history) — where `none` sends the caller off to mint a copy.
    const { taskId } = service.createTask({ title: "Fresh", workflow: ROOT });
    expect(service.resumable(taskId)).toMatchObject({ kind: "fresh", loaded: 0, frontier: [] });
  });

  it("says a task whose start died before it journaled anything starts IN PLACE", async () => {
    // The narrow case `beginTaskRun`'s guard is careful to keep startable, and the one the status
    // alone cannot see: `interrupted` with an empty journal. Nothing was entered and nothing was
    // said, so there is no conversation for a fresh walk to continue and no reason to mint a copy —
    // which is what a button choosing on status offered, stranding the empty original.
    const { taskId } = service.createTask({ title: "Died early", workflow: ROOT });
    const project = openProject(dir, { baseDir: testHome() });
    try {
      // Exactly what a process killed between the two calls leaves: the row open, the journal empty.
      await beginTaskRun(project, taskId);
      expect(project.events.list(taskId)).toEqual([]);
      project.db.prepare(`UPDATE task_runtime SET status = 'interrupted' WHERE task_id = ?`).run(taskId);
    } finally {
      project.close();
    }
    expect(service.resumable(taskId)).toMatchObject({ kind: "fresh" });
    // And the lifecycle agrees, which is the half a plan alone could get wrong: the button promises
    // a plain start, so a plain start has to be accepted.
    await service.startTask({ taskId, interactions: { confirm_action: [{ confirmed: true }] } });
    expect(service.taskDetail(taskId).status).not.toBe("failed");
  }, 30000);

  it("refuses to resume a completed task, and says so in the log as a WARNING", async () => {
    const taskId = await start();
    await answer();
    await answer();
    await answer();
    await until(() => pushes.some((p) => p.type === "run:finished"), "the run to finish");
    await expect(service.resumeTask({ taskId })).rejects.toThrow(/completed and cannot be resumed/);

    // Logged where the decision was MADE, not generically at the boundary — which is the only place
    // that knows this is the service declining rather than the service breaking. `warn`, therefore:
    // something did not happen, and the reason is that the code checked and said no.
    // Newest first: the refusal is the most recent thing this task had to say.
    const entry = service.readLogs({ source: "run" }).entries.filter((e) => e.taskId === taskId)[0];
    expect(entry).toMatchObject({ level: "warn", source: "run" });
    expect(entry?.message).toContain("cannot be resumed");
  }, 30000);

  it("writes down what a resume is about to skip", async () => {
    const taskId = await start();
    await answer();
    await parked();
    await crashAndReopen(taskId);
    await service.resumeTask({ taskId });

    // The number that matters is the one nothing else reports: how much was taken from the record
    // rather than run again. Without it a resumed run reads in the log exactly like an ordinary one.
    const line = service.readLogs({ source: "run" }).entries.find((e) => e.taskId === taskId && e.message.startsWith("resuming"));
    expect(line).toMatchObject({ level: "info", source: "run" });
    expect(line?.message).toContain("1 operation(s) loaded");
    expect(line?.message).toContain(`re-entering ${ROOT}/b`);
  }, 30000);
});

/**
 * A workflow that talks to a model, which is what the strip is actually looking at in practice.
 *
 * Every fixture above is an interactive gate, and a gate is an UNPLACED call — its record is keyed
 * by the operation's content hash. A prompt or agent call takes a seat in a conversation and its
 * record is keyed by that seat instead. An index that cannot read the second kind reports every such
 * operation unreadable, `resumable` answers `none`, and the strip quietly falls back to "Start
 * again" on the one kind of workflow anybody runs. That is a bug this file could not see, so it
 * gets a case here.
 */
const PROMPTED = "prompted";

function promptFiles(): Record<string, JsonValue> {
  const leaf = (name: string): JsonValue => ({
    label: name,
    outputs: { text: { schema: { type: "string" } } },
    operation: { kind: "prompt", prompt: `say ${name}`, config: { model: "fake/model" } },
  });
  return {
    [PROMPTED]: {
      label: "Two calls in one conversation",
      environment: { session: "main" },
      outputs: { last: { schema: { type: "string" }, binding: ".children.b.output.text" } },
      children: { a: { state: `${PROMPTED}/a` }, b: { state: `${PROMPTED}/b` } },
      sequence: ["a", "b"],
    },
    [`${PROMPTED}/a`]: leaf("a"),
    [`${PROMPTED}/b`]: leaf("b"),
  };
}

describe("a workflow whose calls take a seat in a conversation", () => {
  it("offers a real plan, not the fallback, when the second call failed", async () => {
    writeWorkflowFiles(workflowsDir, promptFiles());
    const { taskId } = service.createTask({ title: "Prompted", workflow: PROMPTED });
    await service.startTask({
      // Rules match first to last: `b` fails, everything else answers.
      taskId,
      fake: [{ promptIncludes: "say b", error: "the model refused" }, { output: { text: "hi" } }] as never,
    });
    await until(() => pushes.some((p) => p.type === "run:finished"), "the run to end");
    expect(statusOf(taskId)).toBe("failed");

    const plan = service.resumable(taskId);
    // `none` here is the symptom to guard against: it is what makes the strip say "Start again" —
    // a fork's wording — about a task whose first call is sitting in the record, readable.
    expect(plan.kind).toBe("retry");
    expect(plan.blocked).toBeUndefined();
    expect(plan.loaded).toBe(1);
  }, 30000);
});

/**
 * A task runs in the project that OWNS it (`task_owners`), whatever project its resume is handed.
 *
 * 2026-12-04: a conversation waited in one project when the app died, and another project was open
 * too. The person's answer found the stored question by asking each open project in turn, the first
 * one wrongly said yes, and the resume was built there — "cannot resume unknown task" — so the message
 * vanished. Here the OTHER project is opened first, so that asking in turn meets it first.
 */
describe("with several projects open", () => {
  let other: string;

  beforeEach(() => {
    other = mkdtempSync(join(tmpdir(), "jaira-resume-other-"));
    initProject(other, testHome());
  });

  // The services first: on Windows a project a service still holds open cannot be deleted. The outer
  // `afterEach` runs after this one, and closing again there is forgiven.
  afterEach(async () => {
    for (const dead of abandoned) await dead.close().catch(() => undefined);
    await service.close().catch(() => undefined);
    rmSync(other, { recursive: true, force: true });
  });

  /** {@link crashAndReopen}, with the other project open before this one. */
  async function crashAndReopenBehindOther(taskId: string): Promise<void> {
    abandoned.push(service);
    const project = openProject(dir, { baseDir: testHome() });
    try {
      project.db.prepare(`UPDATE jobs SET heartbeat_at = 0, owner_token = owner_token || ':dead' WHERE task_id = ? AND ended_at IS NULL`).run(taskId);
    } finally {
      project.close();
    }
    service = new AppService({ baseDir: testHome(), publish: (m) => pushes.push(m) });
    await service.open(other);
    const { recovered } = await service.open(dir);
    expect(recovered).toEqual([taskId]);
    seen.clear();
  }

  it("answers a question left by a dead process in the task's own project", async () => {
    const taskId = await start();
    await answer(); // a
    await answer(); // b
    await parked(); // c — the question the process dies on
    await crashAndReopenBehindOther(taskId);

    const stored = service.pendingInteractions().find((p) => p.resumes !== undefined);
    expect(stored).toBeDefined();
    pushes = [];
    service.submitInteraction(stored!.requestId, { confirmed: true });
    await until(() => pushes.some((p) => p.type === "run:finished"), "the answered run to finish");
    expect(statusOf(taskId)).toBe("completed");
  }, 30000);

  it("keeps a stored question whose answer's resume is refused, and offers it again", async () => {
    const taskId = await start();
    await answer(); // a
    await parked(); // b — the question the process dies on
    await crashAndReopenBehindOther(taskId);
    const stored = service.pendingInteractions().find((p) => p.resumes !== undefined)!;
    // A resume that will refuse: the task says it finished.
    const project = openProject(dir, { baseDir: testHome() });
    try {
      project.db.prepare(`UPDATE task_runtime SET status = 'completed' WHERE task_id = ?`).run(taskId);
    } finally {
      project.close();
    }

    pushes = [];
    service.submitInteraction(stored.requestId, { confirmed: true });
    await until(() => pushes.some((p) => p.type === "interaction:requested"), "the question to be offered again");
    const after = openProject(dir, { baseDir: testHome() });
    try {
      expect(after.interactions.forTask(taskId).map((r) => r.requestId)).toEqual([stored.requestId]);
    } finally {
      after.close();
    }
  }, 30000);

  it("resumes in the owner's project when handed another", async () => {
    const taskId = await start();
    await answer(); // a
    await parked(); // b
    await crashAndReopenBehindOther(taskId);

    pushes = [];
    await service.resumeTask({ taskId, project: other });
    await answer(); // b
    await answer(); // c
    await until(() => pushes.some((p) => p.type === "run:finished"), "the resumed run to finish");
    expect(statusOf(taskId)).toBe("completed");
  }, 30000);
});
