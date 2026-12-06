/**
 * `TaskDetail.startFailure`: a task that failed before its run began (no snapshot, nothing journaled)
 * keeps its reason on its row, and the detail carries it — `runs` cannot, a run needs a snapshot.
 *
 * 2026-12-05: a "Review a conversation for lessons" whose snapshot Windows would not rename opened as an
 * empty conversation with no word of why.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { testHome } from "@jaira/testing";
import { createTask, finishTaskRun } from "../src/lifecycle";
import { initProject, openProject, type Project } from "../src/project";
import { taskDetailView } from "../src/views";

let dir: string;
let project: Project;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "jaira-start-failure-"));
  initProject(dir, testHome());
  project = openProject(dir, { baseDir: testHome() });
});

afterEach(() => {
  project.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("startFailure", () => {
  it("is the row's reason for a task that failed before it ran, and runs stays empty", () => {
    const task = createTask(project, { title: "Review a conversation for lessons", workflow: "w" });
    const reason = "could not start: EPERM: operation not permitted, rename 'a' -> 'b'";
    finishTaskRun(project, task.id, "failed", { failure: { classification: "permanent", reason } });
    const detail = taskDetailView(project, task.id);
    expect(detail.status).toBe("failed");
    expect(detail.runs).toEqual([]);
    expect(detail.instances).toEqual([]);
    expect(detail.startFailure).toBe(reason);
  });

  it("is absent for a task that has not failed", () => {
    const task = createTask(project, { title: "Queued", workflow: "w" });
    expect(taskDetailView(project, task.id).startFailure).toBeUndefined();
  });
});
