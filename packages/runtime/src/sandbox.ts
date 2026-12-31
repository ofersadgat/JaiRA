/**
 * What the shell tool runs a command through when the settings say so (decision 0036): the call's
 * permission set worked out as a policy (`sandboxPolicy.ts`), the way out for the sites it allows
 * (`sandboxProxy.ts`), and the provider that has the system hold the command to them (`mxc.ts`).
 *
 * It never lets a command run without the sandbox it was to run in: whatever is missing is said, and
 * the command is refused.
 */
import { execFile } from "node:child_process";
import { closeSync, openSync, statSync, unlinkSync } from "node:fs";
import { extname, join } from "node:path";
import type { ExecServices } from "@declarative-ai/exec";
import { createLogger } from "@declarative-ai/log";
import { defaultBaseDir, type SandboxProviderStatus, type SettledSandbox } from "@jaira/shared";
import { isWslEnv, isContainerEnv, type ExecEnv } from "./paths";
import { commandDecisionOf } from "./policy";
import { placeJudgeOf } from "./resourceJudges";
import { Mxc, type SandboxProvider, type SandboxedCommand } from "./mxc";
import { approvedPlacesOf, SandboxRefusal, sandboxPolicyOf, type SandboxPolicy } from "./sandboxPolicy";
import { startSiteProxy, type SiteProxy } from "./sandboxProxy";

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
}

/** A command held in the sandbox, until {@link release}. */
export interface HeldCommand {
  argv: string[];
  env: Record<string, string>;
  /** The call's answer, with why it never started, or what the sandbox kept it from, said to the agent. */
  answered(answer: Record<string, unknown>): Record<string, unknown>;
  release(): void;
}

/** What `HeldCommand.answered` looks for: how Windows, Node, Python, git and the proxy say no. */
const REFUSED = /access (?:to the path .* )?is denied|access denied|permission denied|EACCES|EPERM|PermissionError|UnauthorizedAccess|WinError (?:5|10013)|forbidden by its access permissions|JaiRA's sandbox|CONNECT tunnel failed|unable to connect to the remote server|ENOTFOUND|could not resolve/i;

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
    const approved = approvedPlacesOf(commandDecisionOf(call.input), call.cwd);
    const undo: Array<() => void> = [];
    const release = (): void => {
      for (const each of undo.splice(0)) each();
    };
    try {
      const policy = await sandboxPolicyOf({ limits: setting.limits, judge, approved, cwd: call.cwd, root: call.root, baseDir, env });
      undo.push(makeAbsent(policy));
      const refused = new Set<string>();
      let proxy: SiteProxy | undefined;
      if (!policy.sites.any && !policy.sites.none) {
        proxy = await startSiteProxy({ sites: policy.sites, localhost: policy.localhost, onRefused: (address) => refused.add(address) });
        undo.push(proxy.close);
      }
      const held: SandboxedCommand = provider.hold({ argv: proxy !== undefined ? throughProxy(call.argv, proxy.url) : call.argv, cwd: call.cwd, env, policy, ...(proxy !== undefined ? { proxy: proxy.url } : {}), privateDir: join(baseDir, "system", "sandbox") });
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
          return denied ? withNote(answer, noteOf(policy, [...refused])) : answer;
        },
      };
    } catch (error) {
      release();
      throw error;
    }
  }
}

/** Why a command was not run, as the agent reads it. */
const notRun = (why: string): string => `This command was not run: JaiRA is set to run commands in a sandbox, and ${why}`;

const withNote = (answer: Record<string, unknown>, note: string): Record<string, unknown> => ({ ...answer, note: typeof answer["note"] === "string" ? `${answer["note"]} ${note}` : note });

/** What the command could touch, for an agent that has just been told "Access is denied" by Windows. */
function noteOf(policy: SandboxPolicy, refused: readonly string[]): string {
  const some = (paths: readonly string[], none: string): string => (paths.length === 0 ? none : paths.slice(0, 6).join(", ") + (paths.length > 6 ? ` and ${paths.length - 6} more` : ""));
  const sites = policy.sites.any ? "any site" : refused.length > 0 ? `not ${some(refused, "")}` : policy.sites.none ? "no site" : "the sites the permission set allows";
  return (
    `This ran in JaiRA's sandbox, where a script may do only what the permission set allows without asking. It could write in: ${some(policy.write, "nowhere")}. Its reading was limited the same way. ` +
    `It could reach ${sites}${policy.localhost ? "" : ", and no program on this machine, its own servers included"}. For anything else use the tool (read_file, write_file, web_fetch), which can ask the person.`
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
