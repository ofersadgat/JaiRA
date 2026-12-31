/**
 * A run asleep (`sleep`, declarative-ai SCRIPTS.md §17), end to end through the service: it counts as
 * parked, the task says until when, closing the app suspends it, and the moment it wakes at is the one it
 * first set — across a close, and across a crash, which nobody has to press Resume after.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { moduleHash } from "@declarative-ai/hw";
import { canonicalModulePath, initProject, openProject, userModules, type Project } from "@jaira/persistence";
import { sleepEnd, writeWorkflowFiles } from "@jaira/runtime";
import type { JsonValue } from "@declarative-ai/json";
import { eventually, testHome } from "@jaira/testing";
import { AppService } from "@jaira/service";
import { SUSPENDED_WAITING } from "@jaira/service/session";

const script = (length: string): string => `export const meta = { name: "Nap", description: "Sleep, then say so." };

export default async function nap() {
  const before = await llm("before", { label: "before" });
  await sleep(${JSON.stringify(length)});
  const after = await llm("after", { label: "after" });
  return { said: before + " " + after };
}
`;
const FAKE = [
  { promptIncludes: "before", output: "slept" },
  { promptIncludes: "after", output: "woke" },
];

let dir: string;
let service: AppService;
let abandoned: AppService[];

const open = async (): Promise<string[]> => {
  service = new AppService({ baseDir: testHome(), publish: () => undefined, watchWorkflows: false });
  return (await service.open(dir)).recovered;
};

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "jaira-sleep-"));
  abandoned = [];
  const { workflowsDir } = initProject(dir, testHome());
  const nap = (length: JsonValue): JsonValue => ({ label: "Nap", outputs: { woke_at: { schema: { type: "string" } } }, operation: { kind: "function", function: "sleep", args: { for: length } } });
  writeWorkflowFiles(workflowsDir, { json_nap: nap("2 days"), json_short: nap(0.05) } as Record<string, JsonValue>);
  for (const [name, length] of [["nap", "2 days"], ["catnap", "3s"]] as const) writeFileSync(join(workflowsDir, `${name}.ts`), script(length), "utf8");
  await open();
  for (const [name, length] of [["nap", "2 days"], ["catnap", "3s"]] as const) userModules()!.approvals.approve(canonicalModulePath(join(workflowsDir, `${name}.ts`)), moduleHash(script(length)));
});

afterEach(async () => {
  for (const dead of abandoned) await dead.close().catch(() => undefined);
  await service.close().catch(() => undefined);
  rmSync(dir, { recursive: true, force: true });
});

const detail = (taskId: string) => service.taskDetail(taskId);
const asleep = (taskId: string): boolean => detail(taskId).asleepUntil !== undefined;
/** Wait for a run, and say why when it ended failed instead. */
const reach = (taskId: string, ready: () => boolean, label: string): Promise<void> =>
  eventually(() => {
    if (detail(taskId).status === "failed") throw new Error(`the run failed: ${inProject((p) => p.runtime.get(taskId)?.failureJson)}`);
    return ready();
  }, label, 20_000);
const start = async (workflow: string): Promise<string> => {
  const { taskId } = service.createTask({ title: "Nap", workflow });
  await service.startTask({ taskId, fake: FAKE });
  return taskId;
};
const inProject = <T>(read: (project: Project) => T): T => {
  const project = openProject(dir, { baseDir: testHome() });
  try {
    return read(project);
  } finally {
    project.close();
  }
};
const wakesAt = (taskId: string): number => inProject((p) => p.events.list(taskId).map((row) => row.event as { type: string; site?: string; value?: unknown }).find((e) => e.type === "script.call.settled" && /^sleep#\d+$/.test(e.site ?? ""))!.value as number);

/** The process dies: the service is left as it is, and its run's owner looks gone — see resume.test.ts. */
async function crash(taskId: string): Promise<void> {
  abandoned.push(service);
  inProject((p) => p.db.prepare(`UPDATE jobs SET heartbeat_at = 0, owner_token = owner_token || ':dead' WHERE task_id = ? AND ended_at IS NULL`).run(taskId));
  expect(await open()).toEqual([taskId]);
}

describe("a run asleep", () => {
  it("says until when, and is paused rather than working — it is waiting on nobody", async () => {
    const before = Date.now();
    const taskId = await start("nap");
    await reach(taskId, () => asleep(taskId), "the run to fall asleep");
    expect(detail(taskId).status).toBe("running");
    expect(detail(taskId).asleepUntil! - before).toBeGreaterThanOrEqual(2 * 86_400_000);
    expect(service.activeWork()).toEqual({ runs: 0, turns: 0 });
    expect(service.runningWork()).toMatchObject([{ taskId, waiting: "event" }]);
    expect(service.pendingInteractions()).toEqual([]);
    await service.cancelTask(taskId);
    await eventually(() => detail(taskId).status === "canceled", "Stop to end it");
    expect(asleep(taskId)).toBe(false);
  });

  it("is suspended by a close and taken up again by the next open, to wake at the moment it first set", async () => {
    const taskId = await start("nap");
    await reach(taskId, () => asleep(taskId), "the run to fall asleep");
    const until = detail(taskId).asleepUntil!;
    await service.close();
    expect(inProject((p) => JSON.parse(p.runtime.get(taskId)!.failureJson!))).toMatchObject({ reason: SUSPENDED_WAITING });
    await open();
    await reach(taskId, () => asleep(taskId), "the resumed run to be asleep again");
    expect(detail(taskId).asleepUntil).toBe(until);
    expect(wakesAt(taskId)).toBe(until);
  });

  it("is taken up again after a crash, unasked, and wakes at once when its moment passed meanwhile", async () => {
    const taskId = await start("catnap");
    await reach(taskId, () => asleep(taskId), "the run to fall asleep");
    await crash(taskId);
    await eventually(() => detail(taskId).status === "running" || detail(taskId).status === "completed", "the crashed run to be resumed", 20_000);
    expect(inProject((p) => p.runtime.get(taskId)!.status)).not.toBe("interrupted");
  });

  it("leaves a crashed run that was doing anything else for the person to resume", async () => {
    const { taskId } = service.createTask({ title: "Ask", workflow: "json_nap" });
    await service.startTask({ taskId });
    await reach(taskId, () => asleep(taskId), "the state to fall asleep");
    // The same run, as if the call it was in had been an agent's.
    inProject((p) => p.db.prepare(`UPDATE operation_records SET request_json = json_set(request_json, '$.functionRef', 'something_else') WHERE task_id = ?`).run(taskId));
    await crash(taskId);
    await new Promise((r) => setTimeout(r, 300));
    expect(detail(taskId).status).toBe("interrupted");
  });
});

describe("a state whose operation is sleep", () => {
  it("sleeps by the clock of when the state began, and goes on", async () => {
    const taskId = await start("json_short");
    await reach(taskId, () => detail(taskId).status !== "running", "the short sleep to end");
    expect(detail(taskId)).toMatchObject({ status: "completed" });
  });

  it("keeps its moment across a close: a length counts from when the state first began", async () => {
    const taskId = await start("json_nap");
    await reach(taskId, () => asleep(taskId), "the state to fall asleep");
    const until = detail(taskId).asleepUntil!;
    await service.close();
    await new Promise((r) => setTimeout(r, 50));
    await open();
    await reach(taskId, () => asleep(taskId), "the state to be asleep again");
    expect(detail(taskId).asleepUntil).toBe(until);
  });

  it("takes a length or a moment, one of them, and says what is wrong with anything else", () => {
    expect(sleepEnd({ for: "1h" } as never, 1000)).toEqual({ until: 3_601_000 });
    expect(sleepEnd({ until: "2027-01-01T00:00:00Z" } as never, 0)).toEqual({ until: Date.UTC(2027, 0, 1) });
    expect(sleepEnd({} as never, 0)).toMatchObject({ error: expect.stringContaining("one of them") });
    expect(sleepEnd({ for: "1h", until: 5 } as never, 0)).toMatchObject({ error: expect.stringContaining("one of them") });
    expect(sleepEnd({ for: "a while" } as never, 0)).toMatchObject({ error: expect.stringContaining('"a while" is not a length of time') });
    expect(sleepEnd({ until: "soon" } as never, 0)).toMatchObject({ error: expect.stringContaining('"soon" is not a moment') });
  });
});
