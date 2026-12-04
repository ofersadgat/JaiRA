/**
 * A project's stored gates are its own (decision 0013 §4: one database holds every workspace's).
 *
 * The bug (2026-12-04): `InteractionStore.get` read a request id from the shared table without
 * asking whose it was, and the service finds a recovered gate's project by asking each open project
 * in turn. So the FIRST project open claimed every other's gate, and answering a conversation that
 * waited in a second project resumed it in the first — "unknown task" — and the message vanished.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { testHome } from "@jaira/testing";
import { claimTask, initProject, openProject, type Project } from "../src";

let dirs: string[];
let projects: Project[];

beforeEach(() => {
  dirs = [mkdtempSync(join(tmpdir(), "jaira-gate-scope-a-")), mkdtempSync(join(tmpdir(), "jaira-gate-scope-b-"))];
  for (const dir of dirs) initProject(dir, testHome());
  projects = dirs.map((dir) => openProject(dir, { baseDir: testHome() }));
});

afterEach(() => {
  for (const project of projects) project.close();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

it("finds a gate only in the project whose task asked it", () => {
  const [first, second] = projects as [Project, Project];
  expect(first.workspace).not.toBe(second.workspace);
  claimTask(second.db, second.workspace, "t-second");
  second.interactions.open({ requestId: "req-1", taskId: "t-second", component: "input", inputs: {}, createdAt: 1 });

  expect(second.interactions.get("req-1")?.taskId).toBe("t-second");
  expect(second.interactions.forTask("t-second")).toHaveLength(1);
  expect(first.interactions.get("req-1")).toBeUndefined();
  expect(first.interactions.forTask("t-second")).toEqual([]);
  expect(first.interactions.list()).toEqual([]);
});
