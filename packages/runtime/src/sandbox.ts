/**
 * What the shell tool runs a command through when the settings say so (decision 0036): the call's
 * permission set worked out as a policy (`sandboxPolicy.ts`), the way out for the sites it allows
 * (`sandboxProxy.ts`), and the provider that has the system hold the command to them (`mxc.ts`).
 *
 * It never lets a command run without the sandbox it was to run in: whatever is missing is said, and
 * the command is refused.
 */
import { execFile } from "node:child_process";
import { closeSync, existsSync, openSync, statSync, unlinkSync } from "node:fs";
import { extname, join } from "node:path";
import type { ExecServices, FunctionInputs, Tool } from "@declarative-ai/exec";
import { createLogger } from "@declarative-ai/log";
import { createToolGate, PermissionLedger, type Approver, type ExecPolicy, type ToolGate } from "@declarative-ai/permissions";
import { absolutize, defaultBaseDir, normalizePath, type SandboxProviderStatus, type SettledSandbox } from "@jaira/shared";
import { isWslEnv, isContainerEnv, type ExecEnv } from "./paths";
import { commandDecisionOf, noteApprovalReason, type CommandDecision } from "./policy";
import { placeJudgeOf } from "./resourceJudges";
import { Mxc, type SandboxProvider, type SandboxedCommand } from "./mxc";
import { approvedPlacesOf, hostOf, SandboxRefusal, sandboxPolicyOf, type ApprovedPlaces, type SandboxPolicy } from "./sandboxPolicy";
import { startSiteProxy, type SiteProxy } from "./sandboxProxy";
import { openToolDoor, TOOL_COMMAND, type ToolDoor } from "./sandboxTools";

const log = createLogger("jaira.runtime.sandbox");

/** Every provider there is, by its id. */
const PROVIDERS: Record<SandboxProviderStatus["id"], SandboxProvider> = { mxc: new Mxc() };

/** What each provider can do on this machine, for Settings. */
export const sandboxStatuses = (): Promise<SandboxProviderStatus[]> => Promise.all(Object.values(PROVIDERS).map((each) => each.status()));

export interface ShellSandboxOptions {
  /** The setting as it is when a command starts. */
  setting(): SettledSandbox;
  /** JaiRA's own folder; `~/.jaira` by default. */
  baseDir?: string;
  /** Replaced by tests. */
  provider?: SandboxProvider;
}

export interface SandboxCall {
  argv: readonly string[];
  cwd: string;
  root: string;
  execEnv: ExecEnv;
  /** Added to this process's environment, as `ExecOptions.env` is. */
  env?: Record<string, string> | undefined;
  /** The call's own input, which its line's decision is kept against. */
  input: unknown;
  ctx: ExecServices | undefined;
  /** JaiRA's tools as registered, none under a permission: what a script asks for with `jaira-tool`. */
  tools?: ((name: string) => Tool | undefined) | undefined;
  /** What the person has let this command touch since it was first run. */
  since?: ApprovedPlaces;
  /** Told when the command waits for a person, and when it no longer does: its time limit stands still. */
  waiting?: (waits: boolean) => void;
}

/** A command held in the sandbox, until {@link release}. */
export interface HeldCommand {
  argv: string[];
  env: Record<string, string>;
  /** The call's answer, with why it never started, or what the sandbox kept it from, said to the agent. */
  answered(answer: Record<string, unknown>): Record<string, unknown>;
  /**
   * Ask about the files the command failed for, where the set leaves them to be asked about: what was
   * allowed, to run it again with — or `undefined`, when nothing was.
   */
  askedAfter(answer: Record<string, unknown>): Promise<ApprovedPlaces | undefined>;
  release(): void;
}

/** What `HeldCommand.answered` looks for: how Windows, Node, Python, git and the proxy say no. */
const REFUSED = /access (?:to the path .* )?is denied|access denied|permission denied|EACCES|EPERM|PermissionError|UnauthorizedAccess|WinError (?:5|10013)|requested registry access is not allowed|cannot open .{0,80} service|forbidden by its access permissions|JaiRA's sandbox|CONNECT tunnel failed|unable to connect to the remote server|ENOTFOUND|could not resolve/i;

export class ShellSandbox {
  constructor(private readonly options: ShellSandboxOptions) {}

  /** Whether commands are held now. */
  get on(): boolean {
    return this.options.setting().provider !== "off";
  }

  /**
   * The command, held as the setting says — or `undefined` where the setting is off. Throws
   * {@link SandboxRefusal} where it cannot be held: it is then not to be run.
   */
  async hold(call: SandboxCall): Promise<HeldCommand | undefined> {
    const setting = this.options.setting();
    if (setting.provider === "off") return undefined;
    const provider = this.options.provider ?? PROVIDERS[setting.provider];
    if (isWslEnv(call.execEnv) || isContainerEnv(call.execEnv)) throw new SandboxRefusal(`this project's commands run in ${isWslEnv(call.execEnv) ? "WSL" : "a container"}, which the sandbox does not reach`);
    const status = await provider.status();
    if (!status.available) throw new SandboxRefusal(`it cannot be used here. ${status.why ?? ""}`.trim());

    const baseDir = this.options.baseDir ?? defaultBaseDir();
    const env = definedOf({ ...process.env, ...(await scriptRuleOf(call.argv[0])), ...(call.env ?? {}) });
    const judge = placeJudgeOf(call.ctx, call.input);
    const decision = commandDecisionOf(call.input);
    const approved = joined(approvedPlacesOf(decision, call.cwd), call.since);
    const gate = gateOf(call.ctx);
    const waits = new Waits(call.waiting);
    const undo: Array<() => void> = [];
    const release = (): void => {
      for (const each of undo.splice(0)) each();
    };
    try {
      const policy = await sandboxPolicyOf({ limits: setting.limits, judge, approved, judged: wasJudged(decision), canAsk: gate !== undefined, cwd: call.cwd, root: call.root, baseDir, env });
      undo.push(makeAbsent(policy));
      const refused = new Set<string>();
      const opened: string[] = [];
      let proxy: SiteProxy | undefined;
      if (!policy.sites.any && !policy.sites.none) {
        proxy = await startSiteProxy({ sites: policy.sites, localhost: policy.localhost, ...(gate !== undefined ? { ask: siteAsker(gate, call, waits, (url) => opened.push(url)) } : {}), onRefused: (address) => refused.add(address) });
        undo.push(proxy.close);
      }
      const privateDir = join(baseDir, "system", "sandbox");
      let door: ToolDoor | undefined;
      if (gate !== undefined && call.tools !== undefined && process.platform === "win32") {
        door = openToolDoor({ privateDir, call: toolCaller(gate, call.tools, call, waits) });
        undo.push(door.close);
      }
      // Inside what is shut, where the innermost path says.
      const within = door !== undefined ? { ...policy, read: [...policy.read, door.folder], write: [...policy.write, door.asks] } : policy;
      const held: SandboxedCommand = provider.hold({ argv: proxy !== undefined ? throughProxy(call.argv, proxy.url) : call.argv, cwd: call.cwd, env: { ...env, ...door?.env(env) }, policy: within, ...(proxy !== undefined ? { proxy: proxy.url } : {}), privateDir });
      undo.push(held.release);
      return {
        argv: held.argv,
        env: held.env,
        release,
        answered: (answer) => {
          // A background start answers with what it printed so far, both streams together.
          const stderr = String(answer["stderr"] ?? answer["output"] ?? "");
          const failed = held.failed({ exitCode: (answer["exitCode"] as number | null | undefined) ?? null, stderr });
          if (failed !== undefined) return { error: notRun(`it could not start the command: ${failed}`) };
          const denied = refused.size > 0 || REFUSED.test(stderr) || (answer["exitCode"] !== 0 && REFUSED.test(String(answer["stdout"] ?? "")));
          const said = provider.id === "mxc" ? unixNoteOf(call, policy, answer) : undefined;
          const told = said !== undefined ? withNote(answer, said) : answer;
          return denied ? withNote(told, noteOf(policy, [...refused], door !== undefined)) : told;
        },
        askedAfter: async (answer) => {
          if (gate === undefined || answer["exitCode"] === 0 || typeof answer["exitCode"] !== "number" || answer["timedOut"] === true || answer["stopped"] === true) return undefined;
          const more: ApprovedPlaces = { read: [], write: [], sites: [...opened] };
          for (const path of refusedPathsOf(`${String(answer["stderr"] ?? "")}\n${String(answer["stdout"] ?? "")}`, call.cwd)) {
            const tool = policy.asks?.(path);
            if (tool === undefined || (tool === "read_file" && !existsSync(path))) continue;
            const input = { path };
            noteApprovalReason(input, `A command was stopped by the sandbox when it tried to ${tool === "read_file" ? "read" : "change"} this: ${lineOf(call)}. If you allow it, the command runs again from the start, and may do so.`);
            if ((await gate.check({ name: tool }, input as FunctionInputs)).allow) more[tool === "read_file" ? "read" : "write"].push(path);
          }
          return more.read.length + more.write.length > 0 ? joined(more, call.since) : undefined;
        },
      };
    } catch (error) {
      release();
      throw error;
    }
  }
}

const joined = (a: ApprovedPlaces, b: ApprovedPlaces | undefined): ApprovedPlaces => ({ read: [...a.read, ...(b?.read ?? [])], write: [...a.write, ...(b?.write ?? [])], sites: [...a.sites, ...(b?.sites ?? [])] });

/** The line as the person is told of it. */
const lineOf = (call: SandboxCall): string => {
  const said = (call.input as { command?: unknown } | undefined)?.command;
  const line = typeof said === "string" ? said : (call.argv.at(-1) ?? "");
  return `\`${line.length > 200 ? `${line.slice(0, 200)}…` : line}\``;
};

/** Whether the line was let through by more than its set: a function it was put to, or the person, now or earlier in this task. */
function wasJudged(decision: CommandDecision | undefined): boolean {
  if (decision === undefined) return false;
  return decision.action !== "allow" || decision.parts.parts.some(({ decidedBy }) => decidedBy.source === "function" || decidedBy.source === "remembered" || decidedBy.layer === "runtime");
}

/** What a command waits for a person for, or for a tool of JaiRA's: while there is anything, its time limit stands still. */
class Waits {
  private now = 0;
  constructor(private readonly told: ((waits: boolean) => void) | undefined) {}
  async during<T>(wait: () => Promise<T>): Promise<T> {
    if (this.now++ === 0) this.told?.(true);
    try {
      return await wait();
    } finally {
      if (--this.now === 0) this.told?.(false);
    }
  }
}

/**
 * The gate this call was decided at, to ask about more. A function a state calls (`run_command`) is handed
 * none, and gets one over the same policy and the same person.
 */
function gateOf(ctx: ExecServices | undefined): ToolGate | undefined {
  const { gate, policy, approve } = (ctx ?? {}) as { gate?: ToolGate; policy?: ExecPolicy; approve?: Approver };
  if (gate !== undefined || policy === undefined || approve === undefined) return gate;
  return createToolGate({
    ledger: new PermissionLedger({ baseline: policy.baseline ?? {} }),
    sessionId: "run_command",
    approve,
    ...(policy.smart !== undefined ? { smart: policy.smart } : {}),
    ...(policy.profiles !== undefined ? { profiles: policy.profiles } : {}),
    ...(policy.scopeOf !== undefined ? { scopeOf: policy.scopeOf } : {}),
    ...(policy.refusal !== undefined ? { refusal: policy.refusal } : {}),
  });
}

/** Runs a tool a script asked for as the agent's own call to it would have been: judged by the same gate, then run. */
const toolCaller =
  (gate: ToolGate, tools: (name: string) => Tool | undefined, call: SandboxCall, waits: Waits) =>
  (name: string, input: Record<string, unknown>): Promise<unknown> =>
    waits.during(async () => {
      const tool = tools(name);
      if (tool === undefined) throw new Error(`JaiRA has no tool '${name}' here`);
      noteApprovalReason(input, `A running command asks for this: ${lineOf(call)}.`);
      const decided = await gate.check({ name, readOnly: tool.readOnly === true }, input as FunctionInputs);
      if (!decided.allow) throw new Error(decided.reason ?? `${name} was not allowed`);
      return tool.run(input as never, call.ctx as never);
    });

/** The sites refused under one gate — one turn of an agent — which are not asked about again in it. */
const REFUSED_SITES = new WeakMap<ToolGate, Set<string>>();

/** Asks about each site once for a command, however many connections it opens to it. */
function siteAsker(gate: ToolGate, call: SandboxCall, waits: Waits, onAllowed: (url: string) => void): (url: string) => Promise<boolean> {
  const asked = new Map<string, Promise<boolean>>();
  const refused = REFUSED_SITES.get(gate) ?? new Set<string>();
  REFUSED_SITES.set(gate, refused);
  const ask = async (url: string, host: string): Promise<boolean> => {
    const input = { url };
    noteApprovalReason(input, `A running command is waiting to reach ${host}: ${lineOf(call)}.`);
    const { allow } = await waits.during(() => gate.check({ name: "web_fetch" }, input as FunctionInputs));
    if (allow) onAllowed(url);
    else refused.add(host);
    return allow;
  };
  return (url) => {
    const host = hostOf(url) ?? url;
    if (refused.has(host)) return Promise.resolve(false);
    let answer = asked.get(host);
    if (answer === undefined) asked.set(host, (answer = ask(url, host)));
    return answer;
  };
}

/** How Node, Python, PowerShell, git and the Unix programs name the file they were refused. */
const NAMED = [/(?:EPERM|EACCES)[^'\n]*'([^'\n]+)'/g, /PermissionError: \[[^\]]+\][^'\n]*'([^'\n]+)'/g, /Access to the path '([^'\n]+)' is denied/g, /(?:open|create|write|unlink|access)(?: file)? '([^'\n]+)'[^\n]*: Permission denied/gi, /^(?:[\w.-]+: )?([^\s:'"][^:'"\n]*|[a-z]:[^:'"\n]+): Permission denied/gim];
/** Past this many files, a command wants a wider set and not a row of questions. */
const ASKED_AT_ONCE = 5;

/** The files a command's output says it was refused. */
export function refusedPathsOf(output: string, cwd: string): string[] {
  const out = new Map<string, string>();
  // PowerShell breaks its errors at the width of a window nobody sees.
  for (const text of [output, output.replace(/\r?\n/g, "")]) {
    for (const pattern of text === output ? NAMED : NAMED.slice(2, 3)) {
      for (const [, said] of text.matchAll(pattern)) {
        const path = normalizePath(join(absolutize(said!.trim().replace(/\\\\/g, "\\"), cwd)));
        out.set(path.toLowerCase(), path);
      }
    }
  }
  return [...out.values()].slice(0, ASKED_AT_ONCE);
}

/** Why a command was not run, as the agent reads it. */
const notRun = (why: string): string => `This command was not run: JaiRA is set to run commands in a sandbox, and ${why}`;

const withNote = (answer: Record<string, unknown>, note: string): Record<string, unknown> => ({ ...answer, note: typeof answer["note"] === "string" ? `${answer["note"]} ${note}` : note });

/** What a program that could not load a library ends with: every program of Git Bash's, in MXC. */
const NOT_LOADED = /-1073741502|3221225794|0xC0000142/i;
const HOOKED = /\bgit(?:\.exe)?\b[^;|&\n]*\s(commit|merge|push|rebase|pull|am|cherry-pick|revert)\b(?![^;|&\n]*--no-verify)/;

/**
 * Git Bash cannot start in MXC (its runtime needs objects a container may not make), and says nothing: a hook
 * git runs in it fails, and git with it, without a word. So it is said here.
 */
function unixNoteOf(call: SandboxCall, policy: SandboxPolicy, answer: Record<string, unknown>): string | undefined {
  const line = String((call.input as { command?: unknown } | undefined)?.command ?? "");
  const hooks = policy.hooks ?? [];
  if (hooks.length > 0 && HOOKED.test(line)) {
    return `This repository has git hooks (${hooks.join(", ")}), which git runs in Git Bash, and Git Bash cannot start in JaiRA's sandbox: git then stops, and says nothing. Check whether it did what you asked. Do not pass --no-verify unless the person says so: ask them to run it themselves, or to turn the sandbox off for this project.`;
  }
  if (NOT_LOADED.test(`${String(answer["exitCode"])} ${String(answer["stdout"] ?? "")} ${String(answer["stderr"] ?? "")}`)) {
    return "Git Bash and the programs that come with it (bash, sh, grep, sed) cannot start in JaiRA's sandbox. Use PowerShell, Node or Python instead.";
  }
  return undefined;
}

/** What the command could touch, for an agent that has just been told "Access is denied" by Windows. */
function noteOf(policy: SandboxPolicy, refused: readonly string[], door: boolean): string {
  const some = (paths: readonly string[], none: string): string => (paths.length === 0 ? none : paths.slice(0, 6).join(", ") + (paths.length > 6 ? ` and ${paths.length - 6} more` : ""));
  const sites = policy.sites.any ? "any site" : refused.length > 0 ? `not ${some(refused, "")}` : policy.sites.none ? "no site" : "the sites the permission set allows";
  return (
    `This ran in JaiRA's sandbox, where a script may do only what the permission set allows without asking. It could write in: ${some(policy.write, "nowhere")}. Its reading was limited the same way. ` +
    `It could reach ${sites}${policy.localhost ? "" : ", and no program on this machine, its own servers included"}. What the permission set asks about, the person has been asked about where that could be told, and did not allow. For anything else use the tool (read_file, write_file, web_fetch), which can ask them.${door ? ` A script can ask for JaiRA's tools itself, under the same permissions, and is the only way it can end another program, or change a service or the registry: \`${TOOL_COMMAND} stop_process pid=4242\`, \`${TOOL_COMMAND} read_file path=C:/x.txt\` (the tool's name, then its input; the answer is JSON).` : ""}`
  );
}

/** Asked once of each PowerShell there is. */
const SCRIPT_RULES = new Map<string, Promise<Record<string, string>>>();

/**
 * The person's own rule for which scripts PowerShell runs (`Get-ExecutionPolicy`), handed to it: it keeps it in
 * the registry, which it cannot read in the sandbox, and then runs no script at all — `npm`, which is
 * `npm.ps1`, among them. The same rule as outside, never a wider one.
 */
function scriptRuleOf(program: string | undefined): Promise<Record<string, string>> {
  if (program === undefined || !/(^|[\\/])(powershell|pwsh)(\.exe)?$/i.test(program) || process.env["PSExecutionPolicyPreference"] !== undefined) return Promise.resolve({});
  let rule = SCRIPT_RULES.get(program);
  if (rule === undefined) {
    rule = new Promise((resolve) => {
      execFile(program, ["-NoProfile", "-NonInteractive", "-Command", "Get-ExecutionPolicy"], { windowsHide: true, timeout: 20_000 }, (error, stdout) => {
        const said = stdout.trim();
        // Not answered: PowerShell goes by what it can read, and is asked again next time.
        if (error !== null || !/^[A-Za-z]+$/.test(said)) SCRIPT_RULES.delete(program);
        resolve(error === null && /^[A-Za-z]+$/.test(said) ? { PSExecutionPolicyPreference: said } : {});
      });
    });
    SCRIPT_RULES.set(program, rule);
  }
  return rule;
}

/** PowerShell 5 takes its proxy from Windows, not from the environment, so it is told in its own words. */
function throughProxy(argv: readonly string[], url: string): string[] {
  const at = argv.findIndex((each) => each.toLowerCase() === "-command");
  if (!/^powershell(\.exe)?$/i.test(argv[0] ?? "") || at < 0 || at !== argv.length - 2) return [...argv];
  return [...argv.slice(0, -1), `[Net.WebRequest]::DefaultWebProxy=[Net.WebProxy]::new('${url}');${argv.at(-1)}`];
}

/**
 * The files the line was approved to write, outside what its set allows, that are not there yet: made
 * empty and granted, since Windows grants only what exists. Taken away again if the command left them
 * empty. A path with no extension may be a folder the line makes, and is left to it — and so refused.
 */
function makeAbsent(policy: SandboxPolicy): () => void {
  const made: string[] = [];
  for (const path of policy.absent.filter((each) => extname(each) !== "")) {
    try {
      closeSync(openSync(path, "wx"));
      made.push(path);
      policy.write.push(path);
    } catch {
      // Its folder does not exist, or is not the person's to write in: the command will be told so.
    }
  }
  return () => {
    for (const path of made) {
      try {
        if (statSync(path).size === 0) unlinkSync(path);
      } catch {
        // The command took it away itself.
      }
    }
  };
}

const definedOf = (env: NodeJS.ProcessEnv): Record<string, string> => Object.fromEntries(Object.entries(env).filter((each): each is [string, string] => each[1] !== undefined));

/** Why a command could not be held, logged and in words for the agent. Whatever the fault was, it is not run. */
export function sandboxRefusalOf(error: unknown): string {
  const why = error instanceof SandboxRefusal ? error.message : `it could not be set up: ${error instanceof Error ? error.message : String(error)}`;
  log.warn("a command was not run: the sandbox could not hold it", { why });
  return notRun(why);
}
