/**
 * Who answers a CLI run's `ask` — a tool call or a shell line the policy will not decide alone
 * (DESIGN §10.2, decision 0007 §4).
 *
 * The app parks such a question in its inbox. The CLI has a terminal, sometimes: when stdin and
 * stdout are both one, the question is put to the person there, drawn the way the app draws it — the
 * line taken apart into the REQUESTS it is made of, each with its subject, its verdict and what
 * decided it — and answered once, for this run, or not at all. When nobody can be asked, every ask is
 * refused, and the refusal says why nobody was asked and what would let the call run: the flag that
 * asks at a terminal, and the setting or permission set line that allows it without asking. There is
 * deliberately no answer that allows everything: a built-in ask (a push, an install, a credential
 * path) is a question somebody should see, so the way past it is to write the answer down in the
 * permission set that asked.
 *
 * Both are an {@link ApprovalHub} — the app's own seam — so the request a person sees here carries the
 * same `parts`, and "for this run" remembers the same widths in the same `CommandGrants`.
 */
import type { FunctionResult, JsonValue, ResolvedValue } from "@declarative-ai/exec";
import type { WorkflowMetrics } from "@declarative-ai/hw";
import type { Approver, ExecPolicy } from "@declarative-ai/permissions";
import { policyAuditRow, type Project } from "@jaira/persistence";
import {
  ApprovalHub,
  compileRunPolicy,
  type ApprovalRequest,
  type ParkQuestion,
  type PermissionFunctionDecision,
  type PermissionFunctionsOptions,
  type RunPolicyConfig,
  Git,
  NodeExec,
  ProtectedBranches,
} from "@jaira/runtime";
import { askingParts, INLINE_PERMISSION_SET, type CommandApproval, type CommandPart, type PermissionFunctionRequest } from "@jaira/shared";

/** How a run answers an ask: at the terminal, or with a refusal. */
export type ApproveMode = "ask" | "deny";

/** Why nobody is asked — each is a different thing to change. */
export type Unasked =
  /** stdin or stdout is not a terminal (a pipe, a CI job). */
  | "no-terminal"
  /** `--non-interactive`. */
  | "non-interactive"
  /** `--approve deny`. */
  | "flag";

/** One line typed at the terminal, after `question` is shown; `undefined` at end of input or on abort. */
export type AskLine = (question: string, signal?: AbortSignal) => Promise<string | undefined>;

export type CliApprovalOptions =
  | { mode: "ask"; ask: AskLine; write: (text: string) => void; signal?: AbortSignal }
  | { mode: "deny"; unasked: Unasked; write: (text: string) => void };

export interface CliApprovals {
  /** The hub the run's approver parks on. */
  hub: ApprovalHub;
  /** Whether a person answers. */
  asks: boolean;
  /**
   * Whether nobody CHOSE the refusals — no terminal, or `--non-interactive`. `--approve deny` is a
   * standing answer somebody gave, so a run under it is not unattended in `gateCapabilities`' sense.
   */
  unattended: boolean;
  /**
   * The APPROVAL PROMPT a permission function calls (`approve_tool_call`, decision 0007 amended
   * 2026-09-22), put to the person at the terminal — in the same queue as the approvals, so one
   * question is on screen at a time — and answered allow or deny, never remembered. With nobody to
   * ask it fails, and the call it was about asks the person through the hub, which refuses it saying why.
   */
  prompt: ParkQuestion;
}

/**
 * The policy and the approver one CLI run is governed by — the SAME recipe the app's `startRun` uses
 * (`compileRunPolicy`): the built-ins, the executor's scope floor, the artifact size
 * above which a payload asks, the part answers remembered for the run, and, where the run has a task
 * to file it under, the `command_log` audit. Only who answers an ask differs: here, `approvals`.
 */
export function governRun(
  config: RunPolicyConfig,
  approvals: CliApprovals,
  where: {
    workspaceRoot?: string;
    audit?: { project: Project; taskId: string };
    /** What decides a permission set line that names a FUNCTION — asked before the person, as in the app. */
    functions?: PermissionFunctionsOptions;
  } = {},
): { policy: ExecPolicy; approve: Approver } {
  const audit = where.audit;
  // A run with no task still remembers "for this run" answers — under a key of its own.
  const taskId = audit?.taskId ?? "cli";
  // A new run opens the gate, and takes the last run's remembered answers with it.
  approvals.hub.allow(taskId);
  const policy = compileRunPolicy(config, {
    ...(where.workspaceRoot !== undefined ? { workspaceRoot: where.workspaceRoot } : {}),
    onDecision: (entry) => {
      approvals.hub.noteDecision(entry);
      if (audit !== undefined) audit.project.commands.record(policyAuditRow(audit.taskId, entry));
    },
    grants: approvals.hub.grants(taskId),
    ...(audit !== undefined ? { protectedBranches: protectedBranchesAt(audit.project) } : {}),
  });
  const functions = where.functions;
  if (functions === undefined) return { policy, approve: approvals.hub.approver({ taskId }) };
  // Every answer a function gives is audited as the app audits it: one `command_log` row per call.
  const onDecided = (decided: PermissionFunctionDecision): void => {
    functions.onDecided?.(decided);
    if (audit === undefined || decided.answer === undefined) return;
    const request = decided.request;
    audit.project.commands.record({
      taskId: audit.taskId,
      tool: request.tool,
      ...(request.line !== undefined ? { command: request.line } : {}),
      decision: decided.answer === "allow" ? "allowed" : "blocked",
      decidedBy: "function",
      reason: `'${request.function}' ${decided.answer === "allow" ? "allowed" : "denied"} ${request.part?.text ?? request.subject}`,
    });
  };
  return { policy, approve: approvals.hub.approver({ taskId, functions: { ...functions, onDecided } }) };
}

/**
 * What a project protects, for a run at the terminal. No forge is asked here, so where the setting reads
 * one this machine is signed in to, what is protected is not known, and "any unprotected branch" asks.
 */
function protectedBranchesAt(project: Project): ProtectedBranches {
  const { execEnvironment } = project.config;
  return new ProtectedBranches({
    config: () => project.config,
    git: () => new Git({ exec: new NodeExec({ execEnv: execEnvironment }), repoDir: project.paths.projectDir, execEnv: execEnvironment }),
    provider: (host) => {
      throw new Error(`${host} is not asked from the terminal`);
    },
  });
}

/** The hub a CLI run's `approve` parks on, answered at the terminal or refused with a reason. */
export function cliApprovals(options: CliApprovalOptions): CliApprovals {
  let hub: ApprovalHub;
  if (options.mode === "deny") {
    const { unasked, write } = options;
    hub = new ApprovalHub({
      onRequest: (request) => {
        const why = unattendedRefusal(request, unasked);
        write(`refused: ${describeRequest(request)} — ${why}\n`);
        hub.decide(request.requestId, "deny", "once", undefined, why);
      },
    });
    const prompt: ParkQuestion = async () => failed(`nobody can be asked — ${HOW_TO_BE_ASKED[unasked]}`);
    return { hub, asks: false, unattended: unasked !== "flag", prompt };
  }
  const { ask, write, signal } = options;
  // One question at a time: parallel states and an agent's parallel tool calls ask concurrently, and
  // one terminal can hold one question.
  let queue: Promise<void> = Promise.resolve();
  hub = new ApprovalHub({
    onRequest: (request) => {
      queue = queue.then(() => askAtTerminal(hub, request, ask, write, signal)).catch(() => {
        hub.decide(request.requestId, "deny", "once");
      });
    },
  });
  const prompt: ParkQuestion = (_component, inputs) => {
    const asked = queue.then(async (): Promise<FunctionResult<ResolvedValue, WorkflowMetrics>> => {
      if (signal?.aborted === true) return failed("the run was stopped");
      write(renderApprovalPrompt(inputs));
      const answer = (await ask("  [y] allow  [n] deny  (default: deny) › ", signal))?.trim();
      const decision = answer === "y" ? "allow" : "deny";
      write(`  ${decision === "allow" ? "allowed" : "denied"}\n`);
      return { value: { decision }, metrics: promptMetrics() };
    });
    queue = asked.then(
      () => undefined,
      () => undefined,
    );
    return asked;
  };
  return { hub, asks: true, unattended: false, prompt };
}

const promptMetrics = (): WorkflowMetrics => ({ startMs: Date.now(), durationMs: 0, costUsd: 0, costSource: "unknown" });

function failed(reason: string): FunctionResult<ResolvedValue, WorkflowMetrics> {
  return { error: { classification: "permanent", reason }, metrics: promptMetrics() };
}

/** What `approve_tool_call` shows at a terminal: which function asks, about which call, and where. */
export function renderApprovalPrompt(inputs: Record<string, JsonValue>): string {
  const request = (inputs["request"] ?? {}) as Partial<PermissionFunctionRequest>;
  const heading = typeof inputs["prompt"] === "string" ? inputs["prompt"] : "Allow this tool call?";
  const lines = [`\napproval · ${request.tool ?? "?"} — the function '${request.function ?? "?"}' asks you: ${heading}`];
  if (request.line !== undefined) {
    lines.push(`    $ ${request.line}`);
    if (request.part !== undefined && request.part.text !== request.line) lines.push(`    about: ${request.part.text} → ${request.subject ?? request.part.subject}`);
  } else {
    lines.push(`    ${JSON.stringify(request.input ?? {})}`);
  }
  const where = [request.state !== undefined ? `state ${request.state}` : undefined, request.cwd !== undefined ? `in ${request.cwd}` : undefined].filter((s) => s !== undefined);
  if (where.length > 0) lines.push(`    ${where.join(" · ")}`);
  return `${lines.join("\n")}\n`;
}

async function askAtTerminal(hub: ApprovalHub, request: ApprovalRequest, ask: AskLine, write: (text: string) => void, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted === true) {
    hub.decide(request.requestId, "deny", "once");
    return;
  }
  write(renderApproval(request));
  const choices = choicesFor(request);
  const prompt = `  ${choices.map((choice) => `[${choice.key}] ${choice.label}`).join("  ")}  (default: deny) › `;
  const answer = (await ask(prompt, signal))?.trim();
  const choice = choices.find((c) => c.key === answer) ?? choices.find((c) => c.key === "n")!;
  choice.apply(hub, request.requestId);
  write(`  ${choice.done}\n`);
}

interface Choice {
  key: string;
  label: string;
  /** What is said once it is taken. */
  done: string;
  apply: (hub: ApprovalHub, requestId: string) => void;
}

/**
 * The answers on offer. For a shell line: once, or "for this run" at the narrowest width of each asking
 * part (`git push`), and at its widest where that is wider (every `git` command) — the parts are
 * remembered, never the line (decision 0007 §4). A line nobody could read offers no width, so only
 * once. For any other tool: once, or for this run.
 */
export function choicesFor(request: ApprovalRequest): Choice[] {
  const once: Choice = { key: "y", label: "allow once", done: "allowed once", apply: (hub, id) => hub.decide(id, "allow", "once") };
  const deny: Choice = { key: "n", label: "deny", done: "denied", apply: (hub, id) => hub.decide(id, "deny", "once") };
  const parts = request.parts;
  if (parts === undefined) {
    if (request.command !== undefined) return [once, deny];
    return [once, { key: "r", label: `allow ${request.tool} for this run`, done: `allowed ${request.tool} for this run`, apply: (hub, id) => hub.decide(id, "allow", "workflow-run") }, deny];
  }
  const asking = askingParts(parts).filter((part) => part.widths.length > 0);
  if (asking.length === 0) return [once, deny];
  const narrow = unique(asking.map((part) => part.widths[0]!));
  const wide = unique(asking.map((part) => part.widths.at(-1)!));
  const choices: Choice[] = [
    once,
    { key: "r", label: `allow ${narrow.join(", ")} for this run`, done: `allowed ${narrow.join(", ")} for this run`, apply: (hub, id) => hub.decide(id, "allow", "once", narrow) },
  ];
  if (wide.join("\0") !== narrow.join("\0")) {
    choices.push({ key: "w", label: `allow every ${wide.join(", ")} command for this run`, done: `allowed every ${wide.join(", ")} command for this run`, apply: (hub, id) => hub.decide(id, "allow", "once", wide) });
  }
  choices.push(deny);
  return choices;
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

// --- drawing a request ---------------------------------------------------------

/** `shell: git push origin main` — the request in one line. */
export function describeRequest(request: ApprovalRequest): string {
  return request.command !== undefined ? `${request.tool}: ${request.command}` : request.tool;
}

/**
 * The approval as the terminal shows it: what asks and why, and — for a shell line — the line with
 * each part's characters numbered underneath, the words that matched its rule marked `^`, and one row
 * per part: its text, what it is a request FOR, its verdict and what decided it. The app draws the
 * same payload in colour; a terminal numbers instead.
 */
export function renderApproval(request: ApprovalRequest): string {
  const lines: string[] = [`\napproval · ${request.tool}${request.reason !== undefined && request.parts !== undefined ? ` — ${request.reason}` : ""}`];
  const parts = request.parts;
  if (parts === undefined) {
    if (request.command !== undefined) lines.push(`    $ ${request.command}`);
    else {
      const place = placeOf(request.input);
      if (place !== undefined) lines.push(`    ${place}`);
    }
    if (request.reason !== undefined) lines.push(`    why: ${request.reason}`);
    return `${lines.join("\n")}\n`;
  }
  lines.push(...lineRows(parts));
  const rows = parts.parts.map((part, index) => partColumns(part, index, depthOf(parts, part)));
  const width = (column: number): number => Math.max(...rows.map((row) => row[column]!.length));
  for (const row of rows) {
    lines.push(`    ${row.map((cell, column) => (column === row.length - 1 ? cell : cell.padEnd(width(column)))).join("  ")}`.trimEnd());
  }
  if (parts.unparsed !== undefined) lines.push(`    could not be read: ${parts.unparsed}`);
  // Judged under a stack: its layers, oldest first — each row above says which of them decided it.
  const stack = [...(parts.stack ?? [])].reverse();
  const files = stack.filter((id) => id !== "runtime" && id !== "tools");
  if (files.length > 0) lines.push(`    stack: ${files.join(" + ")}${stack.includes("runtime") ? ", then this run" : ""}`);
  else if (parts.permissionSet !== undefined) lines.push(`    permission set: ${parts.permissionSet === INLINE_PERMISSION_SET ? "the one written on the state" : parts.permissionSet}`);
  return `${lines.join("\n")}\n`;
}

/** The line, and under it which part owns each character and which characters matched its rule. */
function lineRows(approval: CommandApproval): string[] {
  const { line, parts } = approval;
  const out = [`    $ ${line}`];
  // Spans index the line character by character; a line over several rows cannot be marked that way.
  if (line.includes("\n") || parts.length === 0) return out;
  let owners = "";
  let carets = "";
  for (let at = 0; at < line.length; at++) {
    let own: number | undefined;
    parts.forEach((part, index) => {
      if (at < part.span.start || at >= part.span.end) return;
      const size = (i: number): number => parts[i]!.span.end - parts[i]!.span.start;
      // Innermost wins: `rm {}` inside its `find` is its own part in the middle.
      if (own === undefined || size(index) <= size(own)) own = index;
    });
    owners += own === undefined ? " " : labelOf(own);
    carets += own !== undefined && parts[own]!.matched.some((m) => at >= m.start && at < m.end) ? "^" : " ";
  }
  out.push(`      ${owners}`.trimEnd());
  if (carets.trim() !== "") out.push(`      ${carets}`.trimEnd());
  return out;
}

/** `1`…`9`, then `a`…: a label per part that fits one character column. */
function labelOf(index: number): string {
  return index < 9 ? String(index + 1) : String.fromCharCode(97 + ((index - 9) % 26));
}

const VERDICT: Record<CommandPart["verdict"], string> = { allowed: "allowed", function: "to a function", asks: "ASKS", denied: "DENIED" };

/** How many parts this one is judged under: `rm {}` in its `find`, what a runner runs. */
function depthOf(approval: CommandApproval, part: CommandPart): number {
  let depth = 0;
  for (let at = part.within; at !== undefined && depth < approval.parts.length; at = approval.parts[at]?.within) depth++;
  return depth;
}

function partColumns(part: CommandPart, index: number, depth: number): string[] {
  const place = part.url ?? (part.paths !== undefined && part.paths.length > 0 ? part.paths.join(", ") : undefined);
  const via = part.via !== undefined && part.via.length > 0 && part.within === undefined ? `inside ${part.via.join(" › ")}` : undefined;
  const decided = deciderOf(part);
  return [labelOf(index), `${"  ".repeat(depth)}${part.text}`, part.subject, VERDICT[part.verdict], [decided, place, via].filter((s) => s !== undefined).join(" · ")];
}

function deciderOf(part: CommandPart): string {
  const { source, entry, reason, layer, place } = part.decidedBy;
  // Which layer of the stack set the deciding line, and at which of its places (decision 0023 §2.7).
  const who = layer !== undefined ? `${layer} ` : "permission set ";
  const at = place !== undefined ? ` in ${place}` : "";
  switch (source) {
    case "permissionSet":
      return entry !== undefined ? `${who}"${entry}"${at}${reason.includes(" — ") ? ` — ${reason.slice(reason.indexOf(" — ") + 3)}` : ""}` : `permission set: ${reason}`;
    case "remembered":
      return `answered earlier this run${entry !== undefined ? ` (${entry})` : ""}`;
    case "builtin":
      return `built-in: ${reason}`;
    case "default":
      return reason;
    case "function":
      return `function ${part.decidedBy.function ?? "?"}: ${reason}`;
    default:
      return `${source}: ${reason}`;
  }
}

function placeOf(input: Record<string, unknown>): string | undefined {
  for (const key of ["path", "file_path", "url", "pattern", "query"]) {
    const value = input[key];
    if (typeof value === "string" && value !== "") return `${key}: ${value}`;
  }
  return undefined;
}

// --- refusing without asking ------------------------------------------------------

const HOW_TO_BE_ASKED: Record<Unasked, string> = {
  "no-terminal": "this jaira run has no terminal (stdin and stdout must both be one); run it at a terminal to be asked",
  "non-interactive": "--non-interactive refuses every approval; drop it at a terminal to be asked",
  flag: "--approve deny refuses every approval; pass --approve ask at a terminal to be asked",
};

/**
 * Why a call was refused without asking anybody, and what would let it run: the flag that asks, and
 * per asking part the permission set line that answers it for good. A line no permission set judges —
 * `run_command`'s, or a state's that declares no permission set — answers to the shipped
 * `base/allow-all` under `security/standard`; a state that declares a set of its own answers its questions.
 */
export function unattendedRefusal(request: ApprovalRequest, unasked: Unasked): string {
  const how = `nobody was asked: ${HOW_TO_BE_ASKED[unasked]}`;
  const allow = allowAdvice(request);
  // A line no permission set judges (`run_command`'s, a state that declares none) answers to the shipped
  // profile; no line written anywhere reaches it, so no line is advised — only where its questions come from.
  const unreached = request.parts !== undefined && request.parts.permissionSet === undefined && askingParts(request.parts).some((part) => part.decidedBy.source === "permissionSet");
  const why = unreached ? ". This line answers to no permission set of the run's, only to the shipped security/standard, which asks about it" : "";
  return allow.length > 0 ? `${how}${why}. To let it run without asking, write ${allow.join("; and ")}` : `${how}${why}.`;
}

function allowAdvice(request: ApprovalRequest): string[] {
  const parts = request.parts;
  if (parts === undefined) {
    if (request.command !== undefined) return [];
    return [`a "${request.tool}": "allow" line in the state's permission set`];
  }
  // A permission set line is advice only where a permission set judged the line. `run_command` has none in reach —
  // its line answers to the shipped `security/standard` — and neither has a state that declares no permission set.
  const permissionSet = parts.permissionSet === undefined ? undefined : parts.permissionSet === INLINE_PERMISSION_SET ? "the permission set written on the state" : `the permission set ${parts.permissionSet}`;
  const out: string[] = [];
  for (const part of askingParts(parts)) {
    const width = part.widths[0];
    const { source } = part.decidedBy;
    let advice: string | undefined;
    if (source === "parser" || width === undefined) advice = `nothing lets "${part.text}" run unasked: a line the parser cannot read always asks`;
    else if ((source === "permissionSet" || source === "builtin") && permissionSet !== undefined) advice = `a "${width}": "allow" line in ${permissionSet}`;
    else if (source === "scope") advice = `a scope that allows ${part.paths?.join(", ") ?? part.url ?? "the place"} for ${part.subject}`;
    if (advice !== undefined && !out.includes(advice)) out.push(advice);
  }
  if (parts.parts.length === 0 && parts.unparsed !== undefined) out.push("nothing lets it run unasked: a line the parser cannot read always asks");
  return out;
}
