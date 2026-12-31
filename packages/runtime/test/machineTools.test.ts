/**
 * Tools handed an address of another machine (decision 0037): judged by this conversation's rules, about
 * that machine; carried there and run; and refused in words where nothing could carry them.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ExecServices, Tool } from "@declarative-ai/exec";
import { TOOL_IMAGES } from "@declarative-ai/json";
import { newRegistry } from "../src/wiring";
import type { Approver, PermissionRequest } from "@declarative-ai/permissions";
import { lowerPermissionSet, normalizePath, parsePermissionSet, type AddressedMachine, type MachineDirectory } from "@jaira/shared";
import { CLAUDE_TOOLS, servicesUnder } from "../src/agentTools";
import { noteCallAgent } from "../src/callAgent";
import { registerMachines, runForMachine, type MachineCall } from "../src/machineTools";
import { commandDecisionOf, compilePolicy } from "../src/policy";
import type { SystemBackend } from "../src/system/types";
import { gateTools, registerAllTools } from "../src/tools";

const M = "jaira-machine://";
let dir: string;
let work: string;
let box: string;
beforeEach(() => {
  dir = normalizePath(mkdtempSync(join(tmpdir(), "jaira-machines-")));
  work = `${dir}/work`;
  box = `${dir}/box`;
  for (const each of [`${work}/src`, `${box}/notes`, `${box}/.jaira/system`]) mkdirSync(each, { recursive: true });
  writeFileSync(`${work}/src/a.txt`, "here");
  writeFileSync(`${box}/notes/a.txt`, "there");
  writeFileSync(`${box}/.jaira/system/key`, "secret");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const PNG = new Uint8Array([7, 7, 7]);
const programs = ["Safari", "Bank"];
const backend = {
  os: "windows",
  screenshot: () => Promise.resolve({ png: PNG, width: 2, height: 2, region: { x: 0, y: 0, width: 2, height: 2 } }),
  windows: () => Promise.resolve(programs.map((app, at) => ({ window_id: at + 1, title: app, app, pid: at + 50, focused: at === 0, minimized: false, bounds: { x: 0, y: 0, width: 2, height: 2 } }))),
  processes: () => Promise.resolve(programs.map((name, at) => ({ pid: at + 50, name, parent_pid: 1 }))),
  readClipboard: () => Promise.resolve({ text: "their clipboard" }),
} as unknown as SystemBackend;

/** Two machines: this one, working in `work`, and `box`, which is another folder of this disk. */
function setUp(rules: Record<string, unknown>, extra: { away?: string; answer?: "allow" | "deny"; scopes?: Array<{ path: string; default: "allow" }> } = {}) {
  const self: AddressedMachine = { id: "id-desk", name: "desk", here: true, folders: { "~": `${dir}/me`, $PROJECT: work } };
  const other: AddressedMachine = { id: "id-box", name: "Box", os: "windows", folders: { "~": box }, ...(extra.away !== undefined ? { away: extra.away } : {}) };
  const machines: MachineDirectory = { self, all: () => [self, other, { id: "id-mac", name: "Mac", os: "macos", folders: { "~": "/Users/me" } }] };
  const asked: PermissionRequest[] = [];
  const carried: MachineCall[] = [];
  const kept: string[] = [];
  const set = parsePermissionSet(rules);
  expect(set.issues).toEqual([]);
  const policy = compilePolicy({}, { workspaceRoot: work, machines, ...(extra.scopes !== undefined ? { scopes: extra.scopes as never } : {}) });
  const registry = newRegistry();
  registerAllTools(registry, { cwd: work, files: { vars: { taskId: "t", worktree: work, projectDir: work, jairaDir: `${work}/.jaira` }, cwd: work } as never });
  registerMachines(registry, {
    machines,
    task: "t1",
    keep: (name) => (kept.push(name), { path: name }),
    run: (_machine, call, signal) => {
      // Over the wire and back.
      carried.push(JSON.parse(JSON.stringify(call)) as MachineCall);
      return runForMachine(JSON.parse(JSON.stringify(call)) as MachineCall, { baseDir: `${box}/.jaira`, from: "id-desk", system: { backend, enginePid: 1 }, ...(signal !== undefined ? { signal } : {}) });
    },
  });
  const approve: Approver = (request) => {
    // As the approval hub does: a shell line its parts allow asks nobody.
    if (commandDecisionOf(request.input)?.action === "allow") return { decision: "allow", scope: "once" };
    asked.push(request);
    return { decision: extra.answer ?? "deny", scope: "once" };
  };
  const { tools, gate } = gateTools({ registry, names: [...registry.tools.keys()], sessionId: "s1", approve, policy, permissionSet: set.permissionSet, workspaceRoot: work });
  const authored = lowerPermissionSet(set.permissionSet).permissions;
  const ctx = { policy, authored, gate, session: { id: "s1" } } as unknown as ExecServices;
  const call = async (name: string, input: Record<string, unknown>, agent = false): Promise<Record<string, unknown>> => {
    if (agent) noteCallAgent(input, CLAUDE_TOOLS);
    return (await (tools[name] as Tool).run(input as never, ctx as never)) as Record<string, unknown>;
  };
  return { call, asked, carried, kept, tools, gate, policy, authored };
}
const allowed = { "**": "allow" } as const;

describe("files on another machine", () => {
  it("reads and writes there, and leaves the same path here alone", async () => {
    const { call, asked } = setUp({ read_file: "allow", write_file: "allow", edit: "allow", glob: "allow", grep: "allow" });
    expect(JSON.stringify(await call("read_file", { path: `${M}box/~/notes/a.txt` }))).toContain("there");
    expect(JSON.stringify(await call("read_file", { path: "src/a.txt" }))).toContain("here");
    expect(JSON.stringify(await call("read_file", { path: `${M}localhost/$PROJECT/src/a.txt` }))).toContain("here");
    expect(await call("write_file", { path: `${M}box/${box}/notes/b.txt`, content: "new" })).not.toHaveProperty("error");
    expect(readFileSync(`${box}/notes/b.txt`, "utf8")).toBe("new");
    expect(JSON.stringify(await call("glob", { pattern: "**/*.txt", path: `${M}box/~/notes` }))).toMatch(/a\.txt.*b\.txt|b\.txt.*a\.txt/s);
    expect(JSON.stringify(await call("grep", { pattern: "there", path: `${M}box/~/notes` }))).toContain("a.txt");
    expect(existsSync(`${work}/notes`)).toBe(false);
    expect(asked).toEqual([]);
  });

  it("asks by the rules here, about that machine, before anything is carried", async () => {
    const { call, asked, carried } = setUp({ read_file: { "**": "allow", "~/notes": "ask", [`${M}box/~/private`]: "deny" } });
    expect(JSON.stringify(await call("read_file", { path: `${M}box/~/notes/a.txt` }))).not.toContain("there");
    expect(asked).toHaveLength(1);
    expect(JSON.stringify(await call("read_file", { path: `${M}box/~/private/x` }))).toMatch(/denied|refuse|deny/i);
    expect(JSON.stringify(await call("read_file", { path: `${M}box/~/notes/../private/x` }))).toMatch(/denied|refuse|deny/i);
    expect(asked).toHaveLength(1);
    expect(carried).toEqual([]);
  });

  it("holds an agent to reading a file there before writing over it", async () => {
    const { call } = setUp({ read_file: "allow", write_file: "allow" });
    expect(await call("write_file", { path: `${M}box/~/notes/a.txt`, content: "x" }, true)).toHaveProperty("error");
    expect(readFileSync(`${box}/notes/a.txt`, "utf8")).toBe("there");
    await call("read_file", { path: `${M}box/~/notes/a.txt` }, true);
    expect(await call("write_file", { path: `${M}box/~/notes/a.txt`, content: "x" }, true)).not.toHaveProperty("error");
    expect(readFileSync(`${box}/notes/a.txt`, "utf8")).toBe("x");
  });

  it("never reads that machine's keys or writes its settings, whatever is allowed here", async () => {
    const { call } = setUp({ read_file: "allow", write_file: "allow" });
    expect(String((await call("read_file", { path: `${M}box/~/.jaira/system/key` }))["error"])).toMatch(/keys/);
    expect(String((await call("write_file", { path: `${M}box/~/.jaira/config.json`, content: "{}" }))["error"])).toMatch(/\.jaira/);
  });

  it("refuses an address nothing can reach, and asks nobody", async () => {
    const { call, asked, carried } = setUp({ read_file: "ask", write_file: "ask", shell: "ask", other: "ask" });
    for (const path of [`${M}moon/x`, "file:///etc/passwd", `${M}iphone.mac/x`, `${M}box`]) expect(JSON.stringify(await call("read_file", { path })), path).toMatch(/moon|file:|on a phone|no path/);
    expect(asked).toEqual([]);
    expect(carried).toEqual([]);
    const away = setUp({ read_file: "ask" }, { away: "Box is offline" });
    expect(JSON.stringify(await away.call("read_file", { path: `${M}box/~/x` }))).toContain("Box is offline");
    expect(away.asked).toEqual([]);
  });

  it("is refused under an executor kept to folders here", async () => {
    const { call, carried } = setUp({ read_file: "allow" }, { scopes: [{ path: `${"/"}**`, default: "allow" }] });
    expect(JSON.stringify(await call("read_file", { path: `${M}box/~/notes/a.txt` }))).toMatch(/kept to folders on this machine/);
    expect(carried).toEqual([]);
  });

  it("an agent's own tool is told which tool can", async () => {
    const { gate } = setUp({ read_file: "allow" });
    const own = servicesUnder({ gate } as never, CLAUDE_TOOLS, []).gate!;
    const answer = await own.check({ name: "Read" }, { file_path: `${M}box/~/notes/a.txt` } as never);
    expect(answer.allow).toBe(false);
    expect((answer as { reason?: string }).reason).toMatch(/JaiRA's 'read_file'/);
    expect((await own.check({ name: "Read" }, { file_path: `${work}/src/a.txt` } as never)).allow).toBe(true);
  });
});

describe("a folder nobody can say the place of", () => {
  it("is refused before anyone is asked, and never sent", async () => {
    // No copy of this project is open on Box, so `$PROJECT` is nowhere there.
    const { call, asked, carried } = setUp({ write_file: "ask", shell: "ask", other: "ask" }, { answer: "allow" });
    expect(JSON.stringify(await call("write_file", { path: `${M}box/$PROJECT/a.txt`, content: "x" }))).toMatch(/Box has no one folder of this project open/);
    expect(JSON.stringify(await call("shell", { command: "echo x", cwd: `${M}box/$PROJECT` }))).toMatch(/Box has no one folder of this project open/);
    expect(JSON.stringify(await call("read_file", { path: `${M}box/$ELSEWHERE/a.txt` }))).toMatch(/\$ELSEWHERE is no folder JaiRA knows on Box/);
    expect(asked).toEqual([]);
    expect(carried).toEqual([]);
  });

  it("is refused by the machine it was sent to as well, with any path that is not whole", async () => {
    const run = (tool: string, input: Record<string, unknown>) => runForMachine({ tool, input, task: "t" }, { baseDir: `${box}/.jaira`, from: "id-desk" });
    for (const [tool, input] of [["write_file", { path: "$PROJECT/a.txt", content: "x" }], ["read_file", { path: "package.json" }], ["shell", { command: "echo x", cwd: "$PROJECT" }]] as const) expect(JSON.stringify(await run(tool, input))).toMatch(/is no whole path on this machine/);
  });
});

describe("a shell on another machine", () => {
  it("runs where the address says", async () => {
    const { call } = setUp({ shell: "allow", script: "allow", unparsed: "allow", other: "allow" });
    const answer = await call("shell", { command: "node -p \"process.cwd()\"", cwd: `${M}box/~/notes` });
    expect(normalizePath(String(answer["stdout"] ?? answer["output"] ?? JSON.stringify(answer))).toLowerCase()).toContain(`${box}/notes`.toLowerCase());
  }, 30_000);

  it("says so of a folder that is not there", async () => {
    const { call } = setUp({ shell: "allow", script: "allow", unparsed: "allow", other: "allow" });
    expect(JSON.stringify(await call("shell", { command: "echo x", cwd: `${M}box/~/nowhere` }))).toContain("nowhere' does not exist");
  });

  it("runs on this machine by its address inside the workspace, as a full path does", async () => {
    const { call, carried } = setUp({ shell: "allow", script: "allow", unparsed: "allow", other: "allow" });
    const at = async (cwd: string) => call("shell", { command: "node -p \"process.cwd()\"", cwd });
    expect(normalizePath(String((await at(`${M}localhost/$PROJECT/src`))["stdout"])).trim().toLowerCase()).toBe(`${work}/src`.toLowerCase());
    expect(JSON.stringify(await at(`${M}localhost/${box}`))).toMatch(/must be a folder in the workspace/);
    expect(carried).toEqual([]);
  }, 30_000);

  it("reads the line in that machine's language, by the rules about it", () => {
    const { policy, authored } = setUp({ cat: { [`${M}mac/~/notes`]: "allow", "**": "ask" }, read_file: { [`${M}mac/~/notes`]: "allow", "**": "ask" }, shell: "ask" });
    const judge = (input: Record<string, unknown>) => {
      policy.scopeOf!({ name: "shell" }, input as never, authored as never);
      const decision = commandDecisionOf(input)!;
      return [decision.action, decision] as const;
    };
    expect(judge({ command: "cat a.md", cwd: `${M}mac/~/notes` })[0]).toBe("allow");
    expect(judge({ command: "cat ../secret", cwd: `${M}mac/~/notes` })[0]).toBe("require_approval");
    expect(judge({ command: "cat a.md", cwd: "src" })[0]).toBe("require_approval");
    const [, decision] = judge({ command: "cat ../secret", cwd: `${M}mac/~/notes` });
    expect(JSON.stringify(decision!.parts.parts)).toContain(`${M}id-mac`);
  });

  it("an answer about one exact line is about it on that machine", () => {
    const { policy, authored } = setUp({ shell: "ask" });
    const place = (cwd?: string): string => {
      const input: Record<string, unknown> = { command: 'eval "$X"', ...(cwd !== undefined ? { cwd } : {}) };
      policy.scopeOf!({ name: "shell" }, input as never, authored as never);
      return commandDecisionOf(input)!.parts.parts.flatMap((part) => part.where?.widths ?? []).find((width) => width.width === "line")?.place ?? "none";
    };
    expect(place(`${M}mac`)).toContain("id-mac");
    expect(place(`${M}mac`)).not.toBe(place());
  });

  it("keeps nothing running there", async () => {
    const { call, carried } = setUp({ shell: "allow", script: "allow", other: "allow" });
    expect(JSON.stringify(await call("shell", { command: "node -e 1", cwd: `${M}box/~`, run_in_background: true }))).toMatch(/cannot be kept running on Box/);
    expect(carried).toEqual([]);
  });
});

describe("the desktop of another machine", () => {
  it("offers `machine` on a System tool, and names what is paired", () => {
    const { tools } = setUp({ screenshot: "allow" });
    const said = (tools["screenshot"]!.inputSchema as { properties: Record<string, { description: string }> }).properties["machine"]!.description;
    expect(said).toContain("Box, Mac");
    expect(tools["read_file"]!.description).toContain(`${M}Box/<path>`);
  });

  it("takes a picture there and keeps it with this conversation", async () => {
    const { call, kept } = setUp({ screenshot: { [`${M}box`]: "allow", "**": "deny" } });
    const answer = await call("screenshot", { machine: `${M}box` });
    expect((answer[TOOL_IMAGES as never] as Array<{ data: string }>)[0]!.data).toBe(Buffer.from(PNG).toString("base64"));
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatch(/^system\/screenshot-Box-/);
    expect(JSON.stringify(await call("screenshot", {}))).toMatch(/denied|deny|refuse/i);
  });

  it("allows this machine only, as the person wrote it", async () => {
    const { call, carried } = setUp({ screenshot: { [`${M}localhost`]: "allow", "**": "deny" } });
    expect(JSON.stringify(await call("screenshot", { machine: "box" }))).toMatch(/denied|deny|refuse/i);
    expect(carried).toEqual([]);
  });

  it("leaves out of a list there what the rules here refuse", async () => {
    const { call, carried } = setUp({ list_windows: { [`${M}box/Bank`]: "deny", "**": "allow" } });
    const answer = JSON.stringify(await call("list_windows", { machine: "box" }));
    expect(answer).toContain("Safari");
    expect(answer).not.toContain('"Bank"');
    expect(answer).toContain("left_out");
    expect(carried[0]!.line).toBeDefined();
  });

  it("reads its clipboard by the rule about it", async () => {
    expect(JSON.stringify(await setUp({ read_clipboard: "allow" }).call("read_clipboard", { machine: "box" }))).toContain("their clipboard");
    expect(JSON.stringify(await setUp({ read_clipboard: { [`${M}box`]: "deny", "**": "allow" } }).call("read_clipboard", { machine: "box" }))).not.toContain("their clipboard");
  });
});
