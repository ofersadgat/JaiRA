/**
 * A tool call carried from one machine to another (decision 0037), over the link two engines have: each
 * its own base root, host, network listener and fleet, paired on loopback.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Tool } from "@declarative-ai/exec";
import { initProject } from "@jaira/persistence";
import { newRegistry, registerAllTools, registerMachines, registerSystemTools } from "@jaira/runtime";
import { AppService, hostEngine, loopbackTailnet, type HostedEngine } from "@jaira/service";
import type { ToolMachines } from "@jaira/service/toolMachines";
import { normalizePath } from "@jaira/shared";
import { pairMachines } from "./pairMachines";

const M = "jaira-machine://";
const made: Array<{ service: AppService; hosted: HostedEngine; base: string }> = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const m of made.splice(0)) await m.hosted.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const scratch = (name: string): string => {
  const dir = mkdtempSync(join(tmpdir(), `jaira-tm-${name}-`));
  dirs.push(dir);
  return dir;
};

async function machine(label: string) {
  const base = scratch(label);
  const service = new AppService({ baseDir: base, version: "0.2.0", tailnet: loopbackTailnet(), announce: false, watchWorkflows: false });
  const hosted = (await hostEngine({ baseDir: base, kind: "desktop", version: "0.2.0", service, network: { port: 0 } }))!;
  service.fleet.rename(label);
  await service.fleet.signIn();
  made.push({ service, hosted, base });
  return { base, service, hosted, tools: (service as unknown as { toolMachines: ToolMachines }).toolMachines };
}

function clone(): string {
  const dir = scratch("clone");
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["remote", "add", "origin", "git@github.com:ofersadgat/jaira.git"], { cwd: dir });
  return dir;
}

describe("a tool pointed at another machine", { timeout: 60_000 }, () => {
  it("runs there, stops there, and says when it cannot", async () => {
    const a = await machine("desk");
    const b = await machine("mac-mini");
    const [mine, theirs] = [clone(), clone()];
    initProject(mine, a.base);
    initProject(theirs, b.base);
    await a.service.open(mine);
    await b.service.open(theirs);
    await pairMachines(a.service.fleet, b.service.fleet);

    const machines = a.tools.directoryFor(mine, mine);
    const there = () => machines.all().find((each) => each.name === "mac-mini");
    // Its folders, its own clone of this project among them, are learned when it is first asked about.
    await expect.poll(() => there()?.folders?.$PROJECT, { timeout: 10_000 }).toBe(normalizePath(theirs));
    expect(there()!.folders!["~"]).toBeDefined();
    expect(there()!.away).toBeUndefined();

    const registry = newRegistry();
    registerAllTools(registry, { cwd: mine, files: { vars: { taskId: "t", worktree: mine, projectDir: mine, jairaDir: join(mine, ".jaira") }, cwd: mine } as never });
    registerSystemTools(registry, {});
    registerMachines(registry, { machines, task: "t", run: (to, call, signal) => a.tools.run(to, { call, project: mine, taskId: "t", turn: 0 }, signal) });
    const call = async (name: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>> =>
      (await (registry.tools.get(name) as Tool).run(input as never, { ...(signal !== undefined ? { abortSignal: signal } : {}) } as never)) as Record<string, unknown>;

    writeFileSync(join(theirs, "only-there.txt"), "from the other machine");
    expect(JSON.stringify(await call("read_file", { path: `${M}mac-mini/$PROJECT/only-there.txt` }))).toContain("from the other machine");
    expect(await call("write_file", { path: `${M}mac-mini/$PROJECT/new.txt`, content: "sent" })).not.toHaveProperty("error");
    expect(readFileSync(join(theirs, "new.txt"), "utf8")).toBe("sent");
    expect(existsSync(join(mine, "new.txt"))).toBe(false);
    const ran = await call("shell", { command: 'node -p "process.cwd()"', cwd: `${M}mac-mini/$PROJECT` });
    expect(normalizePath(JSON.stringify(ran).replace(/\\\\/g, "/")).toLowerCase()).toContain(normalizePath(theirs).toLowerCase());

    // That machine's keys are its own.
    mkdirSync(join(b.base, "system"), { recursive: true });
    writeFileSync(join(b.base, "system", "a-key"), "secret");
    expect(String((await call("read_file", { path: `${M}mac-mini/${normalizePath(b.base)}/system/a-key` }))["error"])).toMatch(/keys/);

    // Stopped here, it is stopped there.
    const abort = new AbortController();
    const marker = join(theirs, "ran-on.txt");
    const long = call("shell", { command: `node -e "setTimeout(() => require('fs').writeFileSync('ran-on.txt', 'x'), 6000)"`, cwd: `${M}mac-mini/$PROJECT` }, abort.signal);
    await new Promise((r) => setTimeout(r, 1500));
    const at = Date.now();
    abort.abort();
    await long;
    expect(Date.now() - at).toBeLessThan(4000);
    await new Promise((r) => setTimeout(r, 6000));
    expect(existsSync(marker)).toBe(false);

    // Gone, it is refused in words.
    await b.hosted.close();
    made.splice(made.findIndex((m) => m.service === b.service), 1);
    await expect.poll(() => there()?.away, { timeout: 10_000 }).toBe("mac-mini is offline");
    expect(await call("read_file", { path: `${M}mac-mini/$PROJECT/only-there.txt` })).toEqual({ error: "mac-mini is offline" });
  });
});
