/**
 * The window's activity as the framework's run rows (`activityRowsModel.ts`), for the activity bar that
 * replaced the inbox strip. What the strip's lanes kept is kept here: an ask is filed under the top-level
 * chat or task it rolls up to (the person, 2026-11-24: "the message itself belongs to a nested task, but
 * presented at top level, so you have no idea what top level thing its talking about"), and a move's
 * question is not one.
 */
import { describe, expect, it } from "vitest";
import { activityOf } from "@mist-weaver-framework/threads";
import type { PendingApproval, PendingInteraction, PendingQuestion, ProjectTask } from "@jaira/shared/browser";
import { activityRowsOf, type ActivityInputs } from "../src/renderer/activityRowsModel";

const task = (taskId: string, project: string, title: string, more: Partial<ProjectTask> = {}): ProjectTask =>
  ({ taskId, project, title, status: "completed", workflow: "session", createdAt: "2026-12-14T10:00:00.000Z", updatedAt: Date.parse("2026-12-14T10:05:00.000Z"), ...more }) as unknown as ProjectTask;
const gate = (requestId: string, taskId: string, project: string, prompt: string, more: Partial<PendingInteraction> = {}): PendingInteraction =>
  ({ requestId, taskId, project, component: "choose_option", inputs: {}, config: { component: "choose_option", prompt, options: [] }, ...more }) as unknown as PendingInteraction;
const question = (requestId: string, taskId: string, project: string, text: string, at: number): PendingQuestion =>
  ({ requestId, taskId, project, questions: [{ question: text, header: "", options: [], multiSelect: false }], at }) as unknown as PendingQuestion;
const approval = (requestId: string, taskId: string, project: string, command: string, at: number): PendingApproval =>
  ({ requestId, taskId, project, tool: "Bash", command, input: {}, at }) as unknown as PendingApproval;

const TOPO = "C:/code/topodiff";
const NOW = Date.parse("2026-12-14T12:00:00.000Z");
const input = (more: Partial<ActivityInputs> = {}): ActivityInputs => ({
  pending: [gate("g1", "lesson-3", TOPO, "## Apply this change to instructions?\nmore")],
  approvals: [approval("a1", "fix", TOPO, "npm test", NOW - 5_000)],
  questions: [question("q1", "fix", TOPO, "Which branch?", NOW - 1_000)],
  tasks: [
    task("chat-vercel", TOPO, "Vercel build failure debugging", { startedBy: { by: "chat" } as never }),
    task("lesson-3", TOPO, "Lesson: investigate first", { status: "running", origin: { kind: "started", taskId: "chat-vercel" } as never }),
    task("fix", TOPO, "Fix the login", { status: "running", workflow: "fix-bug" }),
    task("build", TOPO, "Build the site", { status: "running", workflow: "build" }),
    task("old", TOPO, "An old failure", { status: "failed", workflow: "build", newsAt: Date.parse("2026-12-10T09:00:00.000Z") }),
    task("events", TOPO, "Events", { status: "running", system: "events" }),
  ],
  projects: [{ project: TOPO, kind: "user", label: "topodiff", live: [{ taskId: "lesson-3", kind: "waiting", since: NOW - 60_000 }, { taskId: "build", kind: "running", since: NOW - 30_000 }] }] as ActivityInputs["projects"],
  now: NOW,
  ...more,
});

describe("the activity's rows", () => {
  it("files an ask under its top-level chat, with the project and the task that asks as its place", () => {
    const { rows, targets } = activityRowsOf(input());
    const lesson = rows.find((r) => r.id === "ask:g1")!;
    expect(lesson).toMatchObject({ state: "waiting", kind: "gate", title: "Vercel build failure debugging", where: "topodiff › Lesson: investigate first", result: "Apply this change to instructions?", startedAt: new Date(NOW - 60_000).toISOString() });
    // It is opened where it is answered: the task that asks, not the chat above it.
    expect(targets.get("ask:g1")).toEqual({ taskId: "lesson-3", project: TOPO });
  });

  it("waits oldest first, and leaves a task that asks out of what runs", () => {
    const activity = activityOf(activityRowsOf(input()).rows, NOW);
    expect(activity.waiting.map((r) => r.id)).toEqual(["ask:g1", "ask:a1", "ask:q1"]);
    expect(activity.running.map((r) => r.title)).toEqual(["Build the site"]);
    expect(activity.running[0]).toMatchObject({ stoppable: true, where: "topodiff", startedAt: new Date(NOW - 30_000).toISOString() });
  });

  it("keeps what ended as the runs before, by day, and leaves the events task out", () => {
    const { rows } = activityRowsOf(input());
    const activity = activityOf(rows, NOW);
    expect(activity.recent.map((d) => [d.label, d.rows.map((r) => r.title)])).toEqual([["Today", ["Vercel build failure debugging"]]]);
    expect(activity.recent[0]!.rows[0]).toMatchObject({ kind: "conversation", state: "done", result: "finished" });
    expect(activity.older.map((d) => d.rows.map((r) => [r.title, r.state]))).toEqual([[["An old failure", "failed"]]]);
    expect(rows.some((r) => r.title === "Events")).toBe(false);
  });

  it("does not count a move's question, and names a task's place under its top-level task", () => {
    const moved = input({ pending: [gate("g1", "lesson-3", TOPO, "Apply?", { moves: true } as never)], approvals: [], questions: [] });
    const { rows } = activityRowsOf(moved);
    expect(rows.filter((r) => r.state === "waiting")).toEqual([]);
    expect(rows.find((r) => r.title === "Lesson: investigate first")).toMatchObject({ state: "running", where: "topodiff › Vercel build failure debugging" });
  });

  it("lists a task the app closed under at its gate where it waits, not among what ended", () => {
    const closed = input({ tasks: input().tasks.map((t) => (t.taskId === "lesson-3" ? { ...t, status: "interrupted" } : t)) as ProjectTask[] });
    const rows = activityRowsOf(closed).rows.filter((r) => r.title === "Lesson: investigate first" || r.id === "ask:g1");
    expect(rows.map((r) => [r.id, r.state])).toEqual([["ask:g1", "waiting"]]);
  });

  it("keeps only the newest of what ended", () => {
    const many = Array.from({ length: 5 }, (_, i) => task(`t${i}`, TOPO, `Task ${i}`, { workflow: "build", newsAt: NOW - i * 1000 }));
    const { rows, targets } = activityRowsOf(input({ tasks: many, pending: [], approvals: [], questions: [], history: 2 }));
    expect(rows.map((r) => r.title)).toEqual(["Task 0", "Task 1"]);
    expect([...targets.keys()]).toEqual([`task:${TOPO}:t0`, `task:${TOPO}:t1`]);
  });
});
