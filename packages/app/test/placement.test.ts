/**
 * Where a task runs (decision 0013 §5). The rules alone: a machine is passed over offline, without a tag
 * its workflow requires, stale, at its cap, busy, low on memory, or out of usage. Then two engines in one
 * process, each with a clone of the same repository: by default a task started here goes to the other
 * machine first and is re-made there; an order that puts this machine first keeps it here; a workflow
 * requiring a tag no machine has waits in the queue, and starts once a machine is given the tag.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { initProject } from "@jaira/persistence";
import { AppService, holdOf, hostEngine, isOwnRecord, loopbackTailnet, Placement, roomOf, serviceHandlers, whyNot, DEFAULT_THRESHOLDS, workspaceKey, type HostedEngine, type MachineCapacity } from "@jaira/service";
import { pairMachines } from "./pairMachines";
import { projectCounts } from "../src/renderer/pillModel";
import type { ProjectSummary } from "@jaira/shared";

describe("whether a machine takes a run", () => {
  const now = 1_000_000;
  const capacity = (patch: Partial<MachineCapacity> = {}): MachineCapacity => ({
    machineId: "m",
    tags: ["mac", "gpu"],
    resources: { cores: 8, cpu: 0.2, freeMemory: 8, totalMemory: 16, at: now },
    running: {},
    accounts: ["claude"],
    spent: [],
    ...patch,
  });
  const why = (c: MachineCapacity | undefined, requires: string[] = [], cap?: number): string | undefined => whyNot(c, "/src/jaira", requires, cap, DEFAULT_THRESHOLDS, now);

  it("takes it with room", () => expect(why(capacity(), ["mac"])).toBeUndefined());
  it("passes over a machine that is offline, or lacks a tag", () => {
    expect(why(undefined)).toBe("offline");
    expect(why(capacity(), ["linux"])).toBe("not linux");
  });
  it("passes over a stale reading, a full cap, a busy CPU, low memory, and spent accounts", () => {
    expect(why(capacity({ resources: { cores: 8, cpu: 0.2, freeMemory: 8, totalMemory: 16, at: now - 60_000 } }))).toBe("no recent reading");
    expect(why(capacity({ running: { "/src/jaira": 1 } }), [], 1)).toBe("1 of 1 running");
    expect(why(capacity({ resources: { cores: 8, cpu: 0.95, freeMemory: 8, totalMemory: 16, at: now } }))).toMatch(/busy/);
    expect(why(capacity({ resources: { cores: 8, cpu: 0.2, freeMemory: 1, totalMemory: 16, at: now } }))).toMatch(/low on memory/);
    expect(why(capacity({ spent: ["claude"] }))).toBe("out of usage");
  });
  it("passes over a workspace in use: a task working in it, or uncommitted changes in its checkout", () => {
    expect(why(capacity({ running: { "/src/jaira": 1 } }))).toBe("in use (1 working)");
    expect(why(capacity({ running: { "/src/other": 2 } }))).toBeUndefined();
    expect(why(capacity({ dirty: { "/src/jaira": true } }))).toBe("uncommitted changes");
    expect(why(capacity({ dirty: { "/src/other": true } }))).toBeUndefined();
  });
  it("says what holds a workspace that could be started in anyway, and nothing for one that could not (2026-12-03)", () => {
    const hold = (c: MachineCapacity | undefined, requires: string[] = [], cap?: number) => holdOf(c, "/src/jaira", requires, cap, DEFAULT_THRESHOLDS, now);
    expect(hold(capacity())).toBeUndefined();
    expect(hold(capacity({ dirty: { "/src/jaira": true } }))).toBe("changes");
    expect(hold(capacity({ running: { "/src/jaira": 1 } }))).toBe("working");
    expect(hold(capacity({ running: { "/src/jaira": 2 } }), [], 2)).toBe("full");
    expect(hold(capacity({ resources: { cores: 8, cpu: 0.95, freeMemory: 8, totalMemory: 16, at: now } }))).toBe("cpu");
    expect(hold(capacity({ resources: { cores: 8, cpu: 0.2, freeMemory: 1, totalMemory: 16, at: now } }))).toBe("memory");
    // Named by the first that holds it, as `whyNot` says it.
    expect(hold(capacity({ dirty: { "/src/jaira": true }, resources: { cores: 8, cpu: 0.95, freeMemory: 8, totalMemory: 16, at: now } }))).toBe("changes");
    // Nothing the person could start past: offline, a missing tag, a stale reading, out of usage — alone or behind changes.
    expect(hold(undefined)).toBeUndefined();
    expect(hold(capacity(), ["linux"])).toBeUndefined();
    expect(hold(capacity({ resources: { cores: 8, cpu: 0.2, freeMemory: 8, totalMemory: 16, at: now - 60_000 } }))).toBeUndefined();
    expect(hold(capacity({ spent: ["claude"], dirty: { "/src/jaira": true } }))).toBeUndefined();
  });
  it("leaves what JaiRA keeps under .jaira/ out of uncommitted changes", () => {
    expect(isOwnRecord(".jaira/system/tasks/t-1.json")).toBe(true);
    expect(isOwnRecord(".jaira/lessons/x.md")).toBe(true);
    expect(isOwnRecord("sub/.jaira/instructions.md")).toBe(true);
    expect(isOwnRecord("sub\\.jaira\\instructions.md")).toBe(true);
    expect(isOwnRecord("src/jaira/x.ts")).toBe(false);
    expect(isOwnRecord("not.jaira/x")).toBe(false);
  });
  it("measures a machine's room by the scarcer of its CPU and memory", () => {
    const t = { cpuLimit: 0.9, memoryFloor: 0.1 };
    expect(roomOf(capacity({ resources: { cores: 8, cpu: 0, freeMemory: 16, totalMemory: 16, at: now } }), t)).toBe(1);
    expect(roomOf(capacity({ resources: { cores: 8, cpu: 0.45, freeMemory: 16, totalMemory: 16, at: now } }), t)).toBeCloseTo(0.5);
    expect(roomOf(capacity({ resources: { cores: 8, cpu: 0, freeMemory: 5.2, totalMemory: 16, at: now } }), t)).toBeCloseTo(0.25);
    expect(roomOf(capacity({ resources: { cores: 8, cpu: 0.95, freeMemory: 16, totalMemory: 16, at: now } }), t)).toBe(0);
  });
  it("judges usage by the accounts the task spends, when they are known", () => {
    const both = capacity({ accounts: ["claude", "codex"], spent: ["claude"] });
    const at = (needs: string[]): string | undefined => whyNot(both, "/src/jaira", [], undefined, DEFAULT_THRESHOLDS, now, needs);
    expect(at(["codex"])).toBeUndefined();
    expect(at(["claude"])).toBe("out of usage (claude)");
    // Nothing known: out only when every account is.
    expect(at([])).toBeUndefined();
  });
});

describe("choosing among free workspaces", () => {
  const now = Date.now();
  const at = (cpu: number, running: Record<string, number> = {}, dirty: Record<string, boolean> = {}): MachineCapacity => ({
    machineId: "x",
    tags: [],
    resources: { cores: 8, cpu, freeMemory: 16, totalMemory: 16, at: now },
    running,
    accounts: [],
    spent: [],
    dirty,
  });
  const member = (project: string, machine?: string): ProjectSummary => ({ project, label: project, kind: "user", identity: "github.com/o/r", ...(machine !== undefined ? { machine: { id: machine, label: machine, state: "online" } } : {}) }) as ProjectSummary;
  const rig = (capacities: Record<string, MachineCapacity>, peers: string[]) => {
    const base = mkdtempSync(join(tmpdir(), "jaira-choose-"));
    dirs.push(base);
    const fleet = { peers: () => peers.map((id) => ({ id })), client: (id: string) => ({ invoke: async () => capacities[id] }) };
    return new Placement({ baseDir: base, fleet: fleet as never, localCapacity: () => capacities["me"]!, thresholds: () => ({ cpuLimit: 0.9, memoryFloor: 0.1 }) });
  };
  const here = [member("/a"), member("/b")];
  const mac = member("jaira-machine://mac/%2Fcode", "mac");

  it("takes the free workspace on the machine with the most room", async () => {
    const p = rig({ me: at(0.1), mac: at(0.6) }, ["mac"]);
    expect((await p.choose("id", [...here, mac], [], "me")).chosen?.project).toBe("/a");
  });
  it("lets the machines' priority order decide between machines about as busy, other machines first by default", async () => {
    const p = rig({ me: at(0.1), mac: at(0.12) }, ["mac"]);
    expect((await p.choose("id", [...here, mac], [], "me")).chosen?.project).toBe(mac.project);
    p.setMachineOrder(["me"]);
    expect(p.machineOrder("me")).toEqual(["me", "mac"]);
    expect((await p.choose("id", [...here, mac], [], "me")).chosen?.project).toBe("/a");
  });
  it("passes over a workspace in use for the next free one on its machine, and none free is no choice", async () => {
    const p = rig({ me: at(0.1, { "/a": 1 }, { "/b": false }) }, []);
    const { chosen, considered } = await p.choose("id", here, [], "me");
    expect(chosen?.project).toBe("/b");
    expect(considered.map((c) => c.why)).toEqual(["in use (1 working)", undefined]);
    const busy = rig({ me: at(0.1, { "/a": 1 }, { "/b": true }) }, []);
    expect((await busy.choose("id", here, [], "me")).chosen).toBeUndefined();
  });
  it("says what holds each workspace it passed over, when it could be started in anyway (2026-12-03)", async () => {
    const p = rig({ me: at(0.1, { "/a": 1 }, { "/a": true, "/b": true }) }, []);
    expect((await p.choose("id", here, [], "me")).considered.map((c) => [c.why, c.held])).toEqual([
      ["in use (1 working)", "working"],
      ["uncommitted changes", "changes"],
    ]);
    // Dirty and its machine busy besides: named by the first, as `whyNot` says it.
    const busy = rig({ me: at(0.95, {}, { "/b": true }) }, []);
    expect((await busy.choose("id", [member("/b")], [], "me")).considered[0]).toMatchObject({ why: "uncommitted changes", held: "changes" });
  });
});

interface Machine {
  base: string;
  service: AppService;
  hosted: HostedEngine;
  call: (channel: string, request?: unknown) => Promise<unknown>;
}

const made: Machine[] = [];
const dirs: string[] = [];

afterEach(async () => {
  for (const m of made.splice(0)) await m.hosted.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function machine(label: string): Promise<Machine> {
  const base = mkdtempSync(join(tmpdir(), `jaira-place-${label}-`));
  dirs.push(base);
  let hosted: HostedEngine | undefined;
  // Both engines run on this one computer, so a busy test run would read as both machines being busy.
  const service = new AppService({ baseDir: base, version: "0.2.0", tailnet: loopbackTailnet(), announce: false, watchWorkflows: false, placementThresholds: { cpuLimit: 2, memoryFloor: 0 }, publish: (m) => hosted?.host.broadcast(m) });
  hosted = (await hostEngine({ baseDir: base, kind: "desktop", version: "0.2.0", service, network: { port: 0 } }))!;
  service.fleet.rename(label);
  await service.fleet.signIn();
  const handlers = serviceHandlers(service) as Record<string, (request: unknown) => unknown>;
  const m: Machine = { base, service, hosted, call: async (channel, request) => handlers[channel]!(request) };
  made.push(m);
  return m;
}

/** A clone of the same repository, set up as a project with one workflow that needs `gpu`. */
async function clone(m: Machine): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "jaira-place-clone-"));
  dirs.push(dir);
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["remote", "add", "origin", "git@github.com:ofersadgat/jaira.git"], { cwd: dir });
  const paths = initProject(dir, m.base);
  mkdirSync(join(paths.workflowsDir, "t"), { recursive: true });
  writeFileSync(join(paths.workflowsDir, "t", "gpu.json"), JSON.stringify({ label: "Needs a GPU", requires: ["gpu"], operation: { prompt: "say hi", output: { said: { schema: { type: "string" } } } } }));
  await m.service.open(dir);
  return dir;
}

const FAKE = [{ output: { said: "hi" } }];

async function pair(a: Machine, b: Machine): Promise<void> {
  await pairMachines(a.service.fleet, b.service.fleet);
  await expect.poll(() => a.service.fleet.view().machines[0]?.state, { timeout: 5000 }).toBe("online");
  await expect.poll(() => b.service.fleet.view().machines[0]?.state, { timeout: 5000 }).toBe("online");
  await expect.poll(async () => ((await a.call("project:list")) as ProjectSummary[]).filter((p) => p.identity !== undefined).length, { timeout: 8000 }).toBe(2);
}

describe("placing a task", () => {
  it("goes to the other machine first by default, re-made there and gone from here", async () => {
    const a = await machine("desk");
    const b = await machine("mac-mini");
    const here = await clone(a);
    const there = await clone(b);
    await pair(a, b);
    b.service.fleet.setTags(["gpu"]);
    a.service.fleet.setTags(["gpu"]);
    const task = a.service.createTask({ title: "say hi", workflow: "t/gpu", project: here });
    const answer = (await a.call("task:start", { taskId: task.taskId, project: here, fake: FAKE })) as { taskId: string; placedOn?: string };
    expect(answer.placedOn).toBe("mac-mini");
    expect(b.service.listTasks(there).map((t) => t.taskId)).toContain(answer.taskId);
    expect(a.service.listTasks(here).map((t) => t.taskId)).not.toContain(task.taskId);
  });

  it("stays here when the project's order puts this machine first", async () => {
    const a = await machine("desk");
    const b = await machine("mac-mini");
    const here = await clone(a);
    await clone(b);
    await pair(a, b);
    await a.call("placement:setRules", { project: here, order: [workspaceKey(a.service.fleet.identity().id, here)], caps: {} });
    const task = a.service.createTask({ title: "say hi", workflow: "t/gpu", project: here });
    a.service.fleet.setTags(["gpu"]);
    const answer = (await a.call("task:start", { taskId: task.taskId, project: here, fake: FAKE })) as { taskId: string; placedOn?: string };
    expect(answer).toEqual({ taskId: task.taskId });
  });

  it("waits when no machine has the tag its workflow requires, and starts once one does", async () => {
    const a = await machine("desk");
    const b = await machine("mac-mini");
    const here = await clone(a);
    await clone(b);
    await pair(a, b);
    const task = a.service.createTask({ title: "needs a gpu", workflow: "t/gpu", project: here });
    const answer = await a.call("task:start", { taskId: task.taskId, project: here, fake: FAKE });
    expect(answer).toEqual({ taskId: task.taskId, queued: true });
    expect(await a.call("placement:queue")).toEqual([expect.objectContaining({ taskId: task.taskId, requires: ["gpu"] })]);
    // Waiting for a workspace, it is on its project's ring as blocked (2026-12-06), though its row is
    // `queued`: held, beside the running ones `waiting` counts.
    const project = ((await a.call("project:list")) as ProjectSummary[]).find((p) => p.project === here)!;
    expect(project.live).toEqual([{ taskId: task.taskId, kind: "waiting", since: expect.any(Number) }]);
    expect(project).toMatchObject({ waiting: 0, held: 1 });
    expect(projectCounts(project)).toEqual({ waiting: 1 });

    a.service.fleet.setTags(["gpu"]);
    await a.service.tryQueue();
    expect(await a.call("placement:queue")).toEqual([]);
    expect(a.service.listTasks(here).find((t) => t.taskId === task.taskId)?.status).not.toBe("queued");
  });
});
