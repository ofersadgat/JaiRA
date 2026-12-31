/**
 * Delegated agent runtimes (DESIGN §8, §8.1) — the `claude-code` adapters, split
 * by *invocation mechanism* upstream: `@declarative-ai/agents-api` reaches the
 * agent through its in-process SDK, `@declarative-ai/agents-cli` through a
 * subprocess. A workflow authored against one runs against the other; what differs
 * is how the safety policy is enforced (`callback` vs `config`), which is exactly
 * what DESIGN §8.2's capability gating reads.
 *
 * JaiRA's job here is small and worth keeping small: name the runtimes, pass the
 * execution environment through (a WSL project's agent must run inside the
 * distro), and let the engine supply `ctx.workspace` / `ctx.policy` /
 * `ctx.approve`. Everything about *how* an agent is driven belongs upstream.
 */
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { runtimeFunction, type CapabilityRegistry, type RuntimeCapabilities } from "@declarative-ai/exec";
import { createClaudeCodeFunction, type AgentQuery, type ClaudeCodeFunctionOptions } from "@declarative-ai/agents-api";
import { sdkCredential, sdkQueryOnKey, type SdkCredential } from "./sdkCredential";
import {
  createCliAgentFunction,
  createCodexAgentFunction,
  CODEX_CAPS,
  stderrTail,
  type CodexSandbox,
  type ConnectMcpServer,
  type SpawnProcess,
  type StartMcpBridge,
} from "@declarative-ai/agents-cli";

// The persistent bridge, re-exported so the app and the CLI reach it through the runtime they already
// depend on rather than growing a dependency on the adapter package for one factory.
export { createMcpBridgeHost, type McpBridgeHost, type McpBridgeHostOptions, type StartMcpBridge } from "@declarative-ai/agents-cli";
import type { WorkflowMetrics } from "@declarative-ai/hw";
import { resolveInvocation, type ExecObserver } from "./exec";
import { detachedForTree, killTree } from "./killTree";
import { isWslEnv, onMachine, type ExecEnv } from "./paths";
import { primaryNativeOf, TOOL_SPEC_BY_NAME, type AgentToolDeclaration } from "@jaira/shared";
import type { NativeBackgroundListener } from "./nativeBackground";
import { CODEX_SEALED, type AgentHold } from "./agentHold";
import { type AgentFunctionRun, agentFunctionWrapper, CLAUDE_TOOLS, CODEX_TOOLS, GENERIC_CLI_TOOLS, holdAgentFunction, permissionSetViewOf } from "./agentTools";
import { mcpServersIn, mcpServersOfCall, type ResolvedMcpServer } from "./mcpServers";
import { claudeReplacements } from "./tools";
import { observeAgentRun, type AgentOutcomeObserver } from "./agentOutcome";

/** The registry names JaiRA registers its agents under. */
export const AGENT_SDK = "claude-code";
export const AGENT_CLI = "claude-cli";
/**
 * Codex (DESIGN §8.1). A separate NAME rather than a `generic-cli` entry because it
 * is a separate adapter: `generic-cli` enforces nothing and §8.2 refuses it under
 * any policy that can ask a human, where codex has a real up-front channel (its
 * sandbox) and therefore declares `policyEnforcement: "config"` — which passes.
 */
export const AGENT_CODEX = "codex-cli";

/**
 * What each agent DECLARES about its own tools, by the name it is registered and routed under
 * (decision 0007 §3). The two claude transports drive one agent, so they share one declaration.
 */
export const AGENT_TOOLS: Readonly<Record<string, AgentToolDeclaration>> = {
  [AGENT_SDK]: CLAUDE_TOOLS,
  [AGENT_CLI]: CLAUDE_TOOLS,
  [AGENT_CODEX]: CODEX_TOOLS,
};

/** An agent's declaration — a name nothing declared is a generic CLI, which declares nothing. */
export function agentToolsOf(name: string): AgentToolDeclaration {
  return Object.hasOwn(AGENT_TOOLS, name) ? AGENT_TOOLS[name]! : GENERIC_CLI_TOOLS;
}

/**
 * What each agent route calls ITS OWN tool doing a standard tool's job — `{ "claude-cli": "Read" }`.
 *
 * Only routes whose implementation is a CHOICE: claude can be served ours or keep its own, and so can
 * codex now that ours reach it over its bridge — keeping codex's own writer opens its writing sandbox.
 * A generic CLI has neither, so there is no pick to offer on its line, and neither has a tool whose own
 * must never run (`ToolSpec.appOnly`).
 */
export function nativeNamesByRoute(standard: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (TOOL_SPEC_BY_NAME.get(standard)?.appOnly === true) return out;
  for (const [route, declaration] of Object.entries(AGENT_TOOLS)) {
    const native = declaration.channel !== "none" ? primaryNativeOf(declaration, standard) : undefined;
    if (native !== undefined) out[route] = native;
  }
  return out;
}

/**
 * Spawn a CLI agent through a seam JaiRA can watch, in the project's execution
 * environment (DESIGN §4.2a, §9.1).
 *
 * Two jobs upstream's default spawn cannot do:
 *
 *  - **Track the process.** An abandoned agent keeps billing, and it was recorded
 *    nowhere; the observer is what makes an orphan findable.
 *  - **Reach into WSL.** Every other child JaiRA starts is mapped by
 *    {@link resolveInvocation}, and an agent must be too. It used to be expressed
 *    as `command: "wsl.exe"` plus `args: ["-d", distro, "--", "claude"]` on the
 *    adapter — which is WRONG, and silently: an adapter builds
 *    `[command, ...its own flags, ...args]`, so `wsl.exe` was handed the agent's
 *    flags before its own arguments and `--cd` was never passed at all. Mapping the
 *    whole argv HERE is the same thing Exec does, in the one place that sees the
 *    finished command line.
 *
 * Three details are copied deliberately from upstream's version and must not be
 * "tidied":
 *
 *  - **stderr is piped and UNCONDITIONALLY drained.** It used to be `"ignore"`d, and the reason is
 *    still true and still load-bearing: an unread pipe fills at ~64 KB and the child then blocks
 *    forever on write, so stdout stops and `exit` never settles. It is piped now because an agent
 *    that fails prints why on stderr and JaiRA was throwing that away — but the drain below runs
 *    whether or not anybody is listening, because the deadlock does not care why the pipe is unread.
 *  - **an `error` listener is attached.** A `ChildProcess` `'error'` with no
 *    listener throws and would take the host process down — and ENOENT on a missing
 *    `claude` binary is the likeliest first-run outcome.
 *  - **stdin errors are swallowed.** An agent that answers before reading its whole
 *    prompt leaves an EPIPE on the pipe, which arrives as an unhandled `'error'`.
 */
/**
 * The environment an agent starts with, made to reach it inside a WSL distro: `wsl.exe` carries the
 * Windows side's variables in only for the names `WSLENV` lists, so each one this call set or changed
 * is added (`/u`, from Windows into WSL) after what `WSLENV` lists already. Natively, as it is.
 */
export function envIntoWsl(env: NodeJS.ProcessEnv, asked: NodeJS.ProcessEnv | undefined, execEnv: ExecEnv | undefined): NodeJS.ProcessEnv {
  if (asked === undefined || execEnv === undefined || !isWslEnv(execEnv)) return env;
  const set = Object.keys(asked).filter((name) => name !== "WSLENV" && asked[name] !== undefined && asked[name] !== process.env[name]);
  if (set.length === 0) return env;
  const listed = (env["WSLENV"] ?? "").split(":").filter((entry) => entry.length > 0);
  return { ...env, WSLENV: [...listed, ...set.map((name) => `${name}/u`).filter((entry) => !listed.includes(entry))].join(":") };
}

/**
 * The variables `codex exec` reads an API key from for a single run (observed 2026-11, Codex's
 * environment-variable docs: `CODEX_API_KEY`, supported in `codex exec` only). A key config names
 * for codex is handed over as these as well as under its own name — the name is where it is FILED
 * (OPENAI_API_KEY, the suggestion), and codex reads neither that nor any other name for a run.
 */
export const CODEX_KEY_VARIABLES: readonly string[] = ["CODEX_API_KEY"];

/**
 * The variable `claude` takes a long-lived sign-in from — what `claude setup-token` makes, through
 * Anthropic's own flow, for the person's own subscription. Read before the sign-in file, and never
 * renewed: nothing rotates it, so no process can wipe it and no two machines spend each other's
 * renewal. JaiRA keeps one under this name (Settings → Connections → Agents) and hands it to each
 * `claude` it starts.
 */
export const CLAUDE_TOKEN_VARIABLE = "CLAUDE_CODE_OAUTH_TOKEN";

/** A key config names for an agent: what it is filed under, the variables its binary reads, and how it is looked up. */
export interface AgentKey {
  name: string;
  /** Also handed over as these — the variables the binary reads, when not the name it is filed under. */
  as?: readonly string[];
  lookup: (name: string) => string | undefined;
}

/**
 * A spawn that hands an agent the key config names for it — under its own name and as the variables
 * its binary reads — looked up at each spawn, so a key stored after the runtime was registered is
 * found. A key that is not found is left out: the probe already calls the agent not working, and a
 * run asked of an agent that is down is refused before it gets here.
 */
export function spawnWithKey(spawn: SpawnProcess, key: AgentKey | undefined): SpawnProcess {
  if (key === undefined) return spawn;
  return (argv, opts) => {
    const value = key.lookup(key.name);
    if (value === undefined || value.length === 0) return spawn(argv, opts);
    const handed = Object.fromEntries([key.name, ...(key.as ?? [])].map((name) => [name, value]));
    return spawn(argv, { ...opts, env: { ...(opts.env ?? process.env), ...handed } });
  };
}

export function agentSpawn(given: { execEnv?: ExecEnv; observer?: ExecObserver } = {}): SpawnProcess {
  // An agent runs where the machine's programs do: a workspace's container (decision 0027) holds the
  // commands JaiRA runs, not the agent — which reaches them through JaiRA's shell tool.
  const options = onMachine(given);
  return (argv, opts) => {
    const [agentCommand, ...agentArgs] = argv;
    const { file: command, argv: args, cwd, env: needs } = resolveInvocation(agentCommand!, agentArgs, {
      ...(options.execEnv !== undefined ? { execEnv: options.execEnv } : {}),
      ...(opts.cwd !== undefined ? { cwd: opts.cwd } : {}),
    });
    // The environment the adapter asked for (`SpawnOptions.env`, a whole one), as upstream's own spawn
    // reads it — this one dropped it, so nothing an adapter set for its agent ever reached it. Absent
    // stays absent: `env: undefined` is what inherits.
    const env = opts.env !== undefined || needs !== undefined ? envIntoWsl({ ...(opts.env ?? process.env), ...needs }, opts.env, options.execEnv) : undefined;
    const child = spawn(command, args, {
      ...(cwd !== undefined ? { cwd } : {}),
      ...(env !== undefined ? { env } : {}),
      // stdin is PIPED whenever the adapter may speak again, not only when it has a prompt to hand
      // over. That is what makes steering possible at all: a closed channel is why the only mid-run
      // signal this transport used to have was `kill()`.
      stdio: [opts.stdin === undefined && opts.keepInputOpen !== true ? "ignore" : "pipe", "pipe", "pipe"],
      windowsHide: true,
      // Its own process group on POSIX, so `kill` below can reach the tools the agent spawns and not
      // just the agent. See `detachedForTree` for the trade this makes with terminal signals.
      ...detachedForTree,
    });
    const lines = createInterface({ input: child.stdout!, crlfDelay: Infinity });
    const observer = options.observer;

    let token: unknown;
    try {
      token = observer?.onSpawn({
        command,
        argv: args,
        ...(child.pid !== undefined ? { pid: child.pid } : {}),
        ...(opts.cwd !== undefined ? { cwd: opts.cwd } : {}),
      });
    } catch (e) {
      token = undefined;
      report(observer, e, "spawn");
    }
    const observeExit = (code: number | null): void => {
      try {
        observer?.onExit(token, { code, signal: null });
      } catch (e) {
        // Bookkeeping must not change the agent's outcome — but it is no longer silent about it.
        report(observer, e, "exit");
      }
    };

    // THE DRAIN, and it is not optional. Attached unconditionally, before anything can await the
    // process: with `stdio[2]` piped and nobody reading, the child blocks at ~64 KB and never exits.
    // Forwarding to the observer is the point; consuming the bytes is the requirement.
    // The tail is kept as well as forwarded: the job store holds the whole stream for anyone who goes
    // looking, but the FAILURE REASON is what a reader sees first, and a CLI that died at startup
    // said why here and nowhere else (`AgentProcess.stderrTail`).
    const tail = stderrTail();
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      tail.push(chunk);
      try {
        observer?.onOutput?.(token, { stream: "stderr", chunk });
      } catch (e) {
        report(observer, e, "output");
      }
    });
    // A stream that errors is still a stream nobody may leave unhandled.
    child.stderr?.on("error", () => undefined);

    let spawnError: Error | undefined;
    child.on("error", (e: Error) => {
      spawnError = e;
      lines.close();
    });

    child.stdin?.on("error", () => {});
    if (opts.stdin !== undefined) {
      // Written either way; only the CLOSE depends on whether the caller means to say more. Closing it
      // is what ENDS a stream-json session, so an adapter that wants to interrupt must keep it open
      // and close it itself.
      if (opts.keepInputOpen === true) child.stdin?.write(opts.stdin);
      else child.stdin?.end(opts.stdin);
    }

    return {
      lines,
      ...(child.stdin !== null
        ? {
            write: (line: string): void => void child.stdin?.write(line),
            endInput: (): void => void child.stdin?.end(),
          }
        : {}),
      // The WHOLE tree, not the child. `child.kill()` here killed the Chocolatey shim and left the
      // real `claude` running against the pipe it had inherited — the run was recorded as stopped
      // while the agent went on working and billing. See `killTree`.
      kill: () => killTree(child),
      // Both halves of "why did it fail", which this seam used to answer with `-1` and `1`
      // respectively: the launch error names a binary that could not start, the tail names what a
      // binary that did start said before it died.
      launchFailure: () => spawnError,
      stderrTail: () => tail.read(),
      exit: new Promise<number>((resolve) => {
        child.on("error", () => {
          observeExit(-1);
          resolve(-1);
        });
        child.on("close", (code) => {
          const value = spawnError ? -1 : (code ?? 0);
          observeExit(value);
          resolve(value);
        });
      }),
    };
  };
}

export interface AgentRuntimeOptions {
  /** Where the agent runs. A WSL project drives the CLI adapters inside the distro. */
  execEnv?: ExecEnv;
  /** Records the agent subprocess as a job, so an abandoned one is findable. */
  observer?: ExecObserver;
  /**
   * Replace the agent-query seam — the whole reason this is testable without an
   * SDK, a `claude` binary, or a network: a fake query drives the same adapter.
   */
  query?: AgentQuery;
  /** Which adapters to register. Default: all three. */
  adapters?: Array<"sdk" | "cli" | "codex">;
  /** Extra options forwarded to the SDK adapter (tool injection, native renames). */
  sdk?: Omit<ClaudeCodeFunctionOptions, "query">;
  /**
   * The key the SDK adapter runs on, asked per call (`sdkCredential`). Absent ⇒ read from this
   * process's environment alone. Ignored under a supplied {@link AgentRuntimeOptions.query}, which
   * replaces the transport the key is for.
   */
  sdkCredential?: () => SdkCredential;
  /** Path to the CLI binary (default: `claude` on PATH). */
  cliCommand?: string;
  /**
   * Replace the process seam the CLI adapters spawn through.
   *
   * The counterpart of {@link AgentRuntimeOptions.query} one level down: a fake query replaces the
   * whole transport, where a fake spawn keeps the real argv-building and stream-parsing and only
   * stands in for the binary — which is the half worth testing for a CLI agent.
   */
  spawn?: SpawnProcess;
  /**
   * How a CLI agent's permission and tool bridge is stood up — a `createMcpBridgeHost().start` in
   * production, so every run registers on ONE listener on a worker thread instead of binding its
   * own on the main loop. Absent ⇒ upstream's per-run in-process bridge, which is fine for a process
   * whose loop is idle and was measured losing the CLI's handshake race in one that is not.
   */
  startBridge?: StartMcpBridge;
  /** How codex's bridge connects to a configured MCP server it proxies — upstream's MCP SDK client
   *  when absent; a probe stands in for the server with it. */
  connectMcpServer?: ConnectMcpServer;
  /** Path to the codex binary (default: `codex` on PATH). */
  codexCommand?: string;
  /**
   * The key codex runs on (`agents.codex.credential`) and how to look it up — handed to each codex
   * process ({@link spawnWithKey}). Absent ⇒ codex runs on its own sign-in, or whatever its environment holds.
   */
  codexKey?: AgentKey;
  /** The long-lived sign-in `claude-cli` runs on ({@link CLAUDE_TOKEN_VARIABLE}), when one is kept. */
  claudeCliKey?: AgentKey;
  /** Hears every agent call's outcome — how a refused sign-in reaches the settings screen. */
  onOutcome?: AgentOutcomeObserver;
  /**
   * The sandbox a codex run gets when the state names no permission mode
   * (default `workspace-write`).
   *
   * Worth setting to `read-only` for a project whose codex states only review:
   * it is codex's ONLY up-front enforcement channel, so it is what the honest
   * `policyEnforcement: "config"` rests on.
   */
  codexSandbox?: CodexSandbox;
  /**
   * The configured MCP servers that are on, their secrets looked up — the same servers an agent's
   * prompt route is handed (`AgentRouteOptions.mcpServers`), per call and under the call's permission
   * set, whether the agent is claude or codex: a function call is handed them as the route is.
   */
  mcpServers?: Record<string, ResolvedMcpServer>;
  /**
   * Told each time a claude agent's own shell is allowed a `run_in_background` start (decision 0032,
   * ruling 6). Hand the same run's agents an {@link observer} that records their processes, so what
   * the call started can be found under them (`AgentProcesses`).
   */
  onNativeBackground?: NativeBackgroundListener;
  /** While the sandbox is on, no agent runs code of its own (`agentHold.ts`). */
  hold?: AgentHold;
}

/**
 * Register the delegated agent runtimes on a capability registry.
 *
 * A state reaches one with `operation: { kind: "function", function: "claude-code",
 * config: { … } }`; its `prompt` input is the instruction, and the authored
 * `config` is the runtime surface.
 */
export function registerAgentRuntimes(
  registry: CapabilityRegistry<WorkflowMetrics>,
  options: AgentRuntimeOptions = {},
): CapabilityRegistry<WorkflowMetrics> {
  const adapters = options.adapters ?? ["sdk", "cli", "codex"];
  // Injecting a tool without DISPLACING the agent's own is a second set of tools the model ignores.
  // Observed on a live run: with `read_file` injected and `Read` still available, the agent reached
  // for `Read` every time — its system prompt steers it there. So a declared tool of ours takes the
  // built-in's place, which is what makes "JaiRA's implementation" mean anything at all; the tools
  // NOT declared are untouched, and that is how "the agent's own" stays expressible.
  const sdkOptions: Omit<ClaudeCodeFunctionOptions, "query"> = {
    replacesNative: claudeReplacements(),
    ...options.sdk,
  };
  // And the other half of decision 0007 §3: a function call is held to its state's permission set exactly as
  // the same agent's prompt route is. Claude by the route's own wrapper, around the executor its
  // function entry builds per call (`wrapExecutor`) — the deny list, the translated gate, and an ask
  // rule for a built-in an entry keeps with `implementation: "native"`. Codex by its sandbox and the
  // tools served over its bridge, and a generic CLI (`registerGenericAgents`) by refusing what it
  // cannot hold — see `holdAgentFunction`.
  const held = <F extends (inputs: never, ctx: never) => unknown>(run: F, declaration: AgentToolDeclaration, label: string, sealed?: F): F =>
    holdAgentFunction(declaration, run as never, label, { hold: options.hold, sealed: sealed as unknown as AgentFunctionRun | undefined }) as unknown as F;
  // The servers each call is handed, read off the call — upstream's function entry passes them to the
  // executor it builds per call, exactly as a route's executor takes them. Codex's are started by its
  // bridge in this process, so a WSL project's stdio servers are handed over as the distro runs them.
  const claudeServers = mcpServersOfCall(options.mcpServers ?? {}, permissionSetViewOf);
  const codexServers = mcpServersOfCall(mcpServersIn(options.mcpServers ?? {}, options.execEnv), permissionSetViewOf);
  const claudeWrapper = (label: string) => ({
    wrapExecutor: agentFunctionWrapper(CLAUDE_TOOLS, label, options.onNativeBackground, options.hold),
    ...(claudeServers !== undefined ? { mcpServers: claudeServers } : {}),
  });

  if (adapters.includes("sdk")) {
    const sdk = createClaudeCodeFunction({
      ...sdkOptions,
      ...claudeWrapper(AGENT_SDK),
      query: options.query ?? sdkQueryOnKey(options.sdkCredential ?? (() => sdkCredential(undefined, undefined))),
    });
    registry.functions.set(AGENT_SDK, runtimeFunction(observeAgentRun(AGENT_SDK, sdk.run as never, options.onOutcome), sdk.capabilities) as never);
  }

  // Both CLI adapters get JaiRA's spawn: it is what maps the argv into the project's
  // execution environment (a WSL project runs its agent in the distro) and what
  // records the process as a job. Supplied ALWAYS, not just when an observer is
  // wired — upstream's default cannot reach WSL, and a silently-native agent in a
  // WSL project is the kind of wrong that looks like it works until paths differ.
  const spawn =
    options.spawn ??
    agentSpawn({
      ...(options.execEnv !== undefined ? { execEnv: options.execEnv } : {}),
      ...(options.observer !== undefined ? { observer: options.observer } : {}),
    });

  if (adapters.includes("cli")) {
    const cli =
      options.query !== undefined
        ? // A supplied query replaces the subprocess entirely, so the CLI adapter
          // becomes the SDK adapter with a different name — which is what makes the
          // registration path testable without a `claude` binary.
          createClaudeCodeFunction({ ...sdkOptions, ...claudeWrapper(AGENT_CLI), query: options.query })
        : createCliAgentFunction({
            ...options.sdk,
            ...claudeWrapper(AGENT_CLI),
            ...(options.cliCommand !== undefined ? { command: options.cliCommand } : {}),
            ...(options.startBridge !== undefined ? { startBridge: options.startBridge } : {}),
            spawn: spawnWithKey(spawn, options.claudeCliKey),
          });
    registry.functions.set(
      AGENT_CLI,
      runtimeFunction(observeAgentRun(AGENT_CLI, cli.run as never, options.onOutcome, options.cliCommand), cli.capabilities) as never,
    );
  }

  if (adapters.includes("codex")) {
    // Registered whether or not the binary is present, exactly as `claude-cli` is: a
    // state that names it fails with codex's own "could not be started", which says
    // more than "unregistered function" would.
    const codexOf = (args: readonly string[]) =>
      options.query !== undefined
        ? createClaudeCodeFunction({
            ...sdkOptions,
            capabilities: CODEX_CAPS,
            approvalCallback: false,
            query: options.query,
            ...(codexServers !== undefined ? { mcpServers: codexServers } : {}),
          })
        : createCodexAgentFunction({
            ...options.sdk,
            ...(args.length > 0 ? { args: [...args] } : {}),
            ...(options.codexCommand !== undefined ? { command: options.codexCommand } : {}),
            ...(options.codexSandbox !== undefined ? { sandbox: options.codexSandbox } : {}),
            ...(options.startBridge !== undefined ? { startBridge: options.startBridge } : {}),
            ...(options.connectMcpServer !== undefined ? { connectMcpServer: options.connectMcpServer } : {}),
            ...(codexServers !== undefined ? { mcpServers: codexServers } : {}),
            spawn: spawnWithKey(spawn, options.codexKey),
          });
    const codex = codexOf([]);
    registry.functions.set(
      AGENT_CODEX,
      // Held by its one channel: where the permission set leaves the writing switch off, the call's
      // `permissionMode` is `plan`, which this adapter runs as `--sandbox read-only`.
      runtimeFunction(
        observeAgentRun(AGENT_CODEX, held(codex.run as never, CODEX_TOOLS, AGENT_CODEX, codexOf(CODEX_SEALED).run as never), options.onOutcome, options.codexCommand),
        codex.capabilities,
      ) as never,
    );
  }

  return registry;
}

// --- Capability gating (DESIGN §8.2) -----------------------------------------

export interface GateIssue {
  stateId: string;
  functionRef: string;
  message: string;
}

export interface GateOptions {
  /** True when the project's policy can escalate a call to a human. */
  policyNeedsApproval?: boolean;
  /** True when no UI can answer an approval (a headless run). */
  unattended?: boolean;
}

function capabilitiesOf(
  registry: CapabilityRegistry<WorkflowMetrics>,
  name: string,
): RuntimeCapabilities | undefined {
  const entry = registry.functions.get(name);
  if (!entry || entry.kind !== "runtime") return undefined;
  return entry.capabilities as RuntimeCapabilities;
}

/**
 * The function a state's operation dispatches to, from either state shape.
 *
 * The authored form spells it `function` and the loaded form `functionRef`, and
 * callers naturally reach for `bundle.source` (it is what a snapshot stores).
 * Reading only `functionRef` made this whole gate a silent no-op against authored
 * states — a check that never fires is worse than no check, because it reads as
 * one that passed.
 */
function functionRefOf(op: GatedCall): string | undefined {
  if (op.kind !== "function") return undefined;
  if (typeof op.functionRef === "string") return op.functionRef;
  return typeof op.function === "string" ? op.function : undefined;
}

/** One call as either state shape spells it. */
type GatedCall = { kind?: string; functionRef?: unknown; function?: unknown };

/** A state's operation in either shape — one call, or a list of them (hw SPEC §7.1d). */
type GatedState = { operation?: GatedCall | readonly GatedCall[] };

/** Every call a state makes, so a list is gated call by call. */
function callsOfState(def: GatedState): readonly GatedCall[] {
  const op = def.operation;
  if (op === undefined) return [];
  return Array.isArray(op) ? (op as readonly GatedCall[]) : [op as GatedCall];
}

/**
 * Cross-check each state's chosen runtime against what it actually supports
 * (DESIGN §8.2): "violations block the task with a clear error rather than
 * degrading silently".
 *
 * The check that matters: a policy which can require approval is meaningless
 * against an adapter that enforces nothing, so that combination is refused rather
 * than quietly running unguarded.
 */
export function gateCapabilities(
  registry: CapabilityRegistry<WorkflowMetrics>,
  states: Record<string, GatedState>,
  options: GateOptions = {},
): GateIssue[] {
  const issues: GateIssue[] = [];
  for (const [stateId, def] of Object.entries(states)) for (const call of callsOfState(def)) {
    const functionRef = functionRefOf(call);
    if (functionRef === undefined) continue;
    const caps = capabilitiesOf(registry, functionRef);
    if (caps === undefined) continue; // a host function or an unregistered ref — not this check's business

    if (options.policyNeedsApproval === true && caps.policyEnforcement === "none") {
      issues.push({
        stateId,
        functionRef,
        message: `'${functionRef}' enforces no policy (policyEnforcement: "none"), but this project's policy can require approval — refusing rather than running it unguarded`,
      });
    }
    if (options.unattended === true && caps.policyEnforcement === "callback" && options.policyNeedsApproval === true) {
      issues.push({
        stateId,
        functionRef,
        message: `'${functionRef}' will escalate tool calls to a human, but this run has no interactive surface to answer them`,
      });
    }
  }
  return issues;
}

/** Report an observer's own failure, never rethrowing — the agent's outcome is not its business. */
function report(observer: ExecObserver | undefined, error: unknown, phase: "spawn" | "exit" | "output"): void {
  try {
    observer?.onError?.(error instanceof Error ? error : new Error(String(error)), phase);
  } catch {
    // An error channel that throws has nowhere left to go.
  }
}
