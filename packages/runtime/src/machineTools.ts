/**
 * Tools that act on another machine (decision 0037): the same tools, handed an address.
 *
 * Two halves, one per side:
 *
 *  - {@link withMachines} wraps a tool where the conversation runs. A call that names no machine is the
 *    tool's own, untouched. One that names this machine by its address has the address put to the path it
 *    is. One that names another is carried there — after the gate, which judged it here, by this
 *    conversation's rules. One that cannot be carried out is refused in words, and never tried here: a
 *    path meant for another machine is some other file on this one.
 *  - {@link runForMachine} runs a carried call on the machine it was meant for: its files, its shell, its
 *    desktop, its sandbox. Nothing there asks a person: that was done before it was sent.
 *
 * Two things the receiving machine holds whatever it is sent, as the sandbox does (decision 0036): its
 * own keys are not read, and no `.jaira` folder is written.
 */
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { TOOL_IMAGES } from "@declarative-ai/json";
import type { ExecPolicy } from "@declarative-ai/permissions";
import type { ExecServices, FunctionInputs, Tool } from "@declarative-ai/exec";
import type { JsonValue } from "@declarative-ai/json";
import {
  actsOnMachine,
  hostOfPoint,
  isAbsolutePath,
  isHere,
  machineAddress,
  machineOfCall,
  modeStrictness,
  namePoint,
  normalizePath,
  PHONE_TOOLS,
  placesOn,
  TOOL_SPEC_BY_NAME,
  type AddressedMachine,
  type AgentToolDeclaration,
  type MachineDirectory,
  type MachinePoint,
  type PermissionSetMode,
  type PlaceOptions,
} from "@jaira/shared";
import { parseDestination } from "./artifactPath";
import { callAgentOf, noteCallAgent } from "./callAgent";
import { createEditFileTool, createReadFileTool, createWriteFileTool } from "./fileTools";
import { foldersHere, noBackgroundOn } from "./linePlaces";
import { commandDecisionOf, setCommandDecision } from "./policy";
import { blockNowOf, RESOURCE_JUDGES, TOOL_LINES, type ToolLine } from "./resourceJudges";
import type { ShellSandbox } from "./sandbox";
import { createGlobTool, createGrepTool } from "./searchTools";
import { createSystemTools, type SystemToolOptions } from "./systemTools";
import type { SystemBackend } from "./system/types";
import { createShellTool, lineResourceAnswer } from "./tools";

/** A call carried to the machine it acts on. */
export interface MachineCall {
  tool: string;
  /** Its input, every address put to the path it is there. */
  input: Record<string, unknown>;
  /** The conversation it is made in: what a file read earlier is remembered by. */
  task: string;
  /** Made by an agent, and so held to reading a file before writing over it. */
  agent?: true;
  /** What the tool's line says of the rows a list would show: they are filtered where they are read. */
  line?: ToolLine;
  /** The machine as the asker knows it, which that line's rules may name. */
  as?: { id: string; name: string };
  /** The phone it is for, of those that machine holds (decision 0039). */
  phone?: string;
}

/** What a conversation reaches other machines through. */
export interface MachineLinks {
  machines: MachineDirectory;
  /** Carry a call to a machine and bring its answer back. Rejects when the machine cannot be reached. */
  run(machine: AddressedMachine, call: MachineCall, signal: AbortSignal | undefined): Promise<JsonValue>;
  task: string;
  /** Keep a picture another machine took with this conversation. */
  keep?: (name: string, bytes: Uint8Array) => { path: string; file?: string } | undefined;
}

/** Wrap every tool that acts on a machine, so that a call can name which. */
export function registerMachines(registry: { tools: Map<string, Tool> }, links: MachineLinks): void {
  for (const [name, tool] of registry.tools) if (actsOnMachine(TOOL_SPEC_BY_NAME.get(name))) registry.tools.set(name, withMachines(name, tool, links));
}

export function withMachines(name: string, tool: Tool, links: MachineLinks): Tool {
  const spec = TOOL_SPEC_BY_NAME.get(name);
  return {
    ...tool,
    ...said(name, tool, links.machines),
    run: async (input: FunctionInputs, ctx?: ExecServices) => {
      const at = machineOfCall(spec, input, links.machines);
      if (at === undefined) return tool.run(input, ctx as never);
      if ("refused" in at) return { error: at.refused } as never;
      const there = at.input as Record<string, unknown>;
      if (isHere(at.point)) {
        // The same call, in the words the tool reads: what was noted against it goes with it.
        const agent = callAgentOf(input);
        if (agent !== undefined) noteCallAgent(there, agent);
        const decision = commandDecisionOf(input);
        if (decision !== undefined) setCommandDecision(there, decision);
        return tool.run(there as FunctionInputs, ctx as never);
      }
      const { machine, device } = at.point;
      const where = namePoint(at.point);
      if (name === "shell" && there["run_in_background"] === true) return { error: noBackgroundOn(machine) } as never;
      const services = ctx as { policy?: ExecPolicy; authored?: unknown; scope?: { instanceId: string }; abortSignal?: AbortSignal } | undefined;
      const lineOf = services?.policy?.scopeOf !== undefined ? TOOL_LINES.get(services.policy.scopeOf) : undefined;
      const line = spec?.lists === true ? lineOf?.(blockNowOf(services?.policy, services?.authored, services?.scope), name) : undefined;
      try {
        const answer = await links.run(
          machine,
          {
            tool: name,
            input: there,
            task: links.task,
            ...(callAgentOf(input) !== undefined ? { agent: true as const } : {}),
            ...(line !== undefined ? { line, as: { id: machine.id, name: machine.name } } : {}),
            ...(device !== "" ? { phone: device } : {}),
          },
          services?.abortSignal,
        );
        return keptHere(answer, name, where, links) as never;
      } catch (error) {
        return { error: `${name} did not finish on ${where}: ${(error as Error).message ?? String(error)}` } as never;
      }
    },
  } as Tool;
}

/** What the agent is told of the other machines — only while there are any. */
function said(name: string, tool: Tool, machines: MachineDirectory): Partial<Tool> {
  const others = machines.all().filter((each) => each.id !== machines.self.id);
  const names = others.map((each) => each.name).join(", ");
  const phones = PHONE_TOOLS.includes(name) ? [machines.self, ...others].flatMap((machine) => (machine.phones ?? []).map((phone) => machineAddress(hostOfPoint({ machine: machine.here === true ? machine : { ...machine, id: machine.name }, device: phone.name })))) : [];
  if (others.length === 0 && phones.length === 0) return {};
  const example = others.length > 0 ? machineAddress(others[0]!.name) : phones[0]!;
  if (TOOL_SPEC_BY_NAME.get(name)?.category === "system") {
    const schema = tool.inputSchema as { properties?: Record<string, unknown> };
    return {
      inputSchema: {
        ...schema,
        properties: { ...schema.properties, machine: { type: "string", description: `Which machine, as an address such as ${example} (this one by default).${names !== "" ? ` Paired: ${names}.` : ""}${phones.length > 0 ? ` Phones: ${phones.join(", ")}.` : ""}` } },
      } as unknown as NonNullable<Tool["inputSchema"]>,
    };
  }
  if (others.length === 0) return {};
  const arg = name === "shell" ? "`cwd`" : "`path`";
  return { description: `${tool.description ?? ""} To act on another machine, give ${arg} as an address: ${example}/<path>. Paired: ${names}.` };
}

/** A picture taken on another machine or a phone, kept with this conversation as one taken here is. */
function keptHere(answer: JsonValue, tool: string, where: string, links: MachineLinks): JsonValue {
  if (answer === null || typeof answer !== "object" || Array.isArray(answer)) return answer;
  const images = (answer as Record<string, unknown>)[TOOL_IMAGES];
  if (tool !== "screenshot" || !Array.isArray(images) || links.keep === undefined) return answer;
  const first = images[0] as { data?: unknown } | undefined;
  if (typeof first?.data !== "string") return answer;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const saved = links.keep(`system/${tool}-${where.replace(/[^\w.-]+/g, "-")}-${stamp}.png`, Buffer.from(first.data, "base64"));
  return saved === undefined ? answer : ({ ...answer, path: saved.path, ...(saved.file !== undefined ? { file: saved.file } : {}) } as JsonValue);
}

// --- the other side ----------------------------------------------------------------------------------

export interface RunForMachineOptions {
  /** JaiRA's own folder here (`~/.jaira`), whose `system` is never read. */
  baseDir: string;
  /** What holds a command here: this machine's own setting. */
  sandbox?: ShellSandbox;
  system?: SystemToolOptions;
  /** One of this machine's phones, by the name an address gives it. */
  phone?: (name: string) => SystemBackend;
  /** The machine that asked, which keeps two machines' conversations apart. */
  from: string;
  signal?: AbortSignal;
}

/** The agent that made a call elsewhere: it keeps no folder here, and is held to what it has read. */
const ELSEWHERE = { channel: "tools", natives: {} } as unknown as AgentToolDeclaration;

/** One set of System tools per asking conversation, so a click lands where ITS last picture was taken. */
const SYSTEM = new Map<string, Record<string, Tool>>();
const SYSTEM_KEPT = 32;

function systemToolsOf(key: string, make: () => Record<string, Tool>): Record<string, Tool> {
  let tools = SYSTEM.get(key);
  if (tools === undefined) {
    if (SYSTEM.size >= SYSTEM_KEPT) SYSTEM.delete(SYSTEM.keys().next().value!);
    SYSTEM.set(key, (tools = make()));
  }
  return tools;
}

/** Run a call another machine carried here. Always answers; what cannot be done is an `error`. */
export async function runForMachine(call: MachineCall, options: RunForMachineOptions): Promise<JsonValue> {
  const spec = TOOL_SPEC_BY_NAME.get(call.tool);
  if (!actsOnMachine(spec) || call.input === null || typeof call.input !== "object") return { error: `'${call.tool}' is no tool this machine runs for another` };
  const input = { ...call.input };
  const task = `${options.from}:${call.task}`;
  if (call.agent === true) noteCallAgent(input, ELSEWHERE);
  const ctx = { ...(options.signal !== undefined ? { abortSignal: options.signal } : {}), session: { id: task }, ...(call.line !== undefined ? { policy: rowPolicy(call.line, call.as, call.tool) } : {}) } as unknown as ExecServices;
  const run = (tool: Tool, given: Record<string, unknown>): Promise<JsonValue> => tool.run(given as FunctionInputs, ctx as never) as Promise<JsonValue>;

  // Whole when it is sent: anything else would be read from wherever this engine was started.
  for (const name of call.tool === "shell" ? ["cwd"] : (spec!.pathArgs ?? [])) for (const path of [input[name]].flat()) if (typeof path === "string" && path !== "" && !isAbsolutePath(path)) return { error: `'${path}' is no whole path on this machine` };

  if (call.phone !== undefined) {
    // The same tools, over one of this machine's phones.
    const { phone } = call;
    const reach = options.phone;
    if (!PHONE_TOOLS.includes(call.tool) || reach === undefined) return { error: `${call.tool} does not act on a phone` };
    return run(systemToolsOf(`${task}\n${phone}`, () => createSystemTools({ backend: reach(phone) }))[call.tool]!, input);
  }

  if (spec!.category === "system") {
    for (const name of spec!.pathArgs ?? []) for (const path of [input[name]].flat()) if (typeof path === "string") {
      const refused = refusal(path, false, options.baseDir);
      if (refused !== undefined) return { error: refused };
    }
    const tool = systemToolsOf(task, () => createSystemTools(options.system ?? {}))[call.tool];
    return tool === undefined ? { error: `this machine has no '${call.tool}'` } : run(tool, input);
  }

  if (call.tool === "shell") {
    const { cwd, run_in_background: _kept, ...line } = input;
    const at = typeof cwd === "string" && cwd !== "" ? cwd : homedir();
    // Said here: started in a folder that is not there, a program is reported missing itself (ENOENT).
    if (!existsSync(at)) return { error: `'${at}' does not exist` };
    return run(createShellTool({ cwd: at, ...(options.sandbox !== undefined ? { sandbox: options.sandbox } : {}) }), line);
  }

  const path = typeof input["path"] === "string" ? (input["path"] as string) : "";
  if (path === "") return { error: "no path given" };
  const refused = refusal(path, call.tool === "write_file" || call.tool === "edit", options.baseDir);
  if (refused !== undefined) return { error: refused };
  if (call.tool === "glob" || call.tool === "grep") {
    const { path: _root, ...rest } = input;
    return run(call.tool === "glob" ? createGlobTool({ cwd: path }) : createGrepTool({ cwd: path }), rest);
  }
  // The file's own folder is the workspace, so it is written where it was said to be and nowhere else.
  const folder = dirname(path);
  const files = { destination: parseDestination("$WORKTREE/$RELPATH"), vars: { taskId: task, worktree: folder, projectDir: folder, jairaDir: join(folder, ".jaira") }, cwd: folder } as unknown as Parameters<typeof createReadFileTool>[0];
  const tool = call.tool === "read_file" ? createReadFileTool(files) : call.tool === "write_file" ? createWriteFileTool(files) : createEditFileTool(files);
  if (call.agent === true) noteCallAgent(input, ELSEWHERE);
  const given = { ...input, path: basename(path) };
  if (call.agent === true) noteCallAgent(given, ELSEWHERE);
  const answer = await run(tool, given);
  return answer !== null && typeof answer === "object" && !Array.isArray(answer) && "path" in answer ? { ...answer, path } : answer;
}

/** What this machine does not do for another, whoever allowed it there. */
function refusal(path: string, write: boolean, baseDir: string): string | undefined {
  const fold = (text: string): string => normalizePath(text).toLowerCase().replace(/\/+$/, "");
  // Where the path really leads, a link followed; for one that does not exist yet, its nearest folder that does.
  let real = path;
  for (let at = path, rest = ""; ; ) {
    try {
      real = join(realpathSync(at), rest);
      break;
    } catch {
      if (dirname(at) === at) break;
      rest = join(basename(at), rest);
      at = dirname(at);
    }
  }
  const keys = fold(join(baseDir, "system"));
  for (const each of [fold(path), fold(real)]) {
    if (each === keys || each.startsWith(`${keys}/`)) return `'${path}' is JaiRA's own, and holds its keys`;
    if (write && each.split("/").includes(".jaira")) return `'${path}' is in a .jaira folder, which no other machine changes`;
  }
  return undefined;
}

/** The asker's line, judging the rows of a list here as it would there. */
function rowPolicy(line: ToolLine, as: MachineCall["as"], tool: string): ExecPolicy {
  const self: AddressedMachine = { id: "\u0000asker", name: "\u0000asker", here: true };
  const here: AddressedMachine = { id: as?.id ?? "machine", name: as?.name ?? "machine", folders: foldersHere() };
  const point: MachinePoint = { machine: here, device: "" };
  const options: PlaceOptions = placesOn({ machines: { self, all: () => [self, here] } }, point);
  const scopeOf = (() => undefined) as NonNullable<ExecPolicy["scopeOf"]>;
  RESOURCE_JUDGES.set(scopeOf, (_block, _tool, resources) => {
    const modes = [line.mode, ...Object.values(line.places ?? {})].filter((mode): mode is PermissionSetMode => mode !== undefined);
    return {
      verdicts: resources.map((resource) => {
        const answer = lineResourceAnswer(tool, line, line.other, resource.machine === undefined ? { ...resource, machine: [here.name] } : resource, options);
        return { mode: answer.mode === "allow" ? ("allow" as const) : answer.mode === "deny" ? ("deny" as const) : ("ask" as const), ...(answer.place !== undefined ? { place: answer.place } : {}) };
      }),
      answeredByGate: modes.length > 0 && modes.every((mode) => modeStrictness(mode) >= modeStrictness("ask")),
    };
  });
  return { baseline: {}, scopeOf } as unknown as ExecPolicy;
}
