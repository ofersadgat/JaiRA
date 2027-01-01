/**
 * The `generic-cli` agent runtime (DESIGN §14 phase 7, §8.1, §16).
 *
 * A coding agent that is not Claude Code — opencode, gemini, or anything else that takes an instruction
 * and writes to the workspace — driven by an argv template over the `AgentQuery` seam. How such a binary
 * is run, and what it refuses, is `@declarative-ai/agents-cli`'s (`createGenericCliQuery`, shared with
 * every app over declarative-ai): it is **policy-weak, and says so** (`GENERIC_CLI_CAPS`,
 * `policyEnforcement: "none"`), unless its registration turns its own tools off and points it at the
 * tool bridge (`mcp.builtinsOff`, `GENERIC_BRIDGED_CAPS`).
 *
 * What is JaiRA's:
 *  - where it runs: JaiRA's own agent spawn ({@link agentSpawn}), so a WSL project runs it inside the
 *    distro (DESIGN §9.1), its paths and variables made to reach it there, and its process recorded as
 *    a job like every other agent's;
 *  - the tools every state is granted, left out for a binary that cannot be served them;
 *  - registering each configured CLI as a function, held to the state's permission set
 *    ({@link registerGenericAgents}).
 */
import { runtimeFunction, type CapabilityRegistry } from "@declarative-ai/exec";
import { createClaudeCodeFunction, type AgentQuery } from "@declarative-ai/agents-api";
import {
  bridgesOnly,
  createGenericCliQuery as createSharedGenericCliQuery,
  genericCliCapsOf,
  unbridged,
  type SpawnProcess,
  type StartMcpBridge,
} from "@declarative-ai/agents-cli";
import { emptyWorkflowMetrics, type WorkflowMetrics } from "@declarative-ai/hw";
import { ALWAYS_GRANTED_TOOLS, type AgentToolDeclaration, type JairaGenericCliAgent } from "@jaira/shared";
import { agentSpawn } from "./agents";
import type { ExecObserver } from "./exec";
import { isWslEnv, onMachine, pathFor, type ExecEnv } from "./paths";
import type { AgentHold } from "./agentHold";
import { GENERIC_BRIDGED_TOOLS, GENERIC_CLI_TOOLS, holdAgentFunction, permissionSetViewOf, type AgentFunctionRun } from "./agentTools";

// How a generic binary is run, what it can be held to, and the words of its refusals: agents-cli's.
export {
  GENERIC_BRIDGED_CAPS,
  GENERIC_CLI_CAPS,
  MODEL_PLACEHOLDER,
  PROMPT_PLACEHOLDER,
  bridgesOnly,
  genericCliCapsOf,
  genericCliRefusal,
  unbridged,
} from "@declarative-ai/agents-cli";

/** The default registry name a single configured generic CLI is registered under. */
export const AGENT_GENERIC_CLI = "generic-cli";

/** The bridge config file's name when the registration names none. */
export const MCP_CONFIG_FILE = "jaira-mcp.json";

/** What a generic CLI declares about its tools: nothing, or — its own off — only what crosses the bridge. */
export function genericCliToolsOf(spec: JairaGenericCliAgent): AgentToolDeclaration {
  return bridgesOnly(spec) ? GENERIC_BRIDGED_TOOLS : GENERIC_CLI_TOOLS;
}

export interface GenericCliQueryOptions {
  /** Where to run (a WSL project runs its agent in the distro). */
  execEnv?: ExecEnv;
  /** The process seam. Tests inject a fake; production uses JaiRA's own agent spawn ({@link agentSpawn}). */
  spawn?: SpawnProcess;
  /** Records the agent's process as a job, as every agent's is. */
  observer?: ExecObserver;
  /** Cap a runaway agent. Absent ⇒ no limit. */
  timeoutMs?: number;
  /**
   * Look a named secret up — the chain the probe reads (keychain, the `.env` files, the environment).
   * Asked as each run starts, so a key stored after the agent was registered is found. Absent, a key
   * config names is left to the environment the binary inherits, as it always was.
   */
  secret?: (name: string) => string | undefined;
  /** The bridge seam, for a registration with `mcp`: the host's persistent bridge, or upstream's per-run one when absent. */
  startBridge?: StartMcpBridge;
  /** The environment the added variables are laid over. Default `process.env`. */
  baseEnv?: NodeJS.ProcessEnv;
}

/**
 * Build an `AgentQuery` that drives a generic CLI — agents-cli's, run where JaiRA runs its agents: the
 * machine's (a workspace's container holds only the commands JaiRA runs, decision 0027), inside the WSL
 * distro for a WSL project, with the task's folder and the bridge's config file as the distro sees them.
 */
export function createGenericCliQuery(spec: JairaGenericCliAgent, given: GenericCliQueryOptions = {}): AgentQuery {
  const options = onMachine(given);
  const execEnv = options.execEnv;
  const registration = spec.mcp !== undefined && spec.mcp.configName === undefined ? { ...spec, mcp: { ...spec.mcp, configName: MCP_CONFIG_FILE } } : spec;
  return createSharedGenericCliQuery(registration, {
    spawn:
      options.spawn ??
      agentSpawn({
        ...(execEnv !== undefined ? { execEnv } : {}),
        ...(options.observer !== undefined ? { observer: options.observer } : {}),
      }),
    hostPath: (path) => (execEnv !== undefined ? pathFor(execEnv, path) : path),
    prepareEnv: (env) => intoDistro(env, execEnv) ?? {},
    alwaysGranted: ALWAYS_GRANTED_TOOLS,
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    ...(options.secret !== undefined ? { secret: options.secret } : {}),
    ...(options.startBridge !== undefined ? { startBridge: options.startBridge } : {}),
    ...(options.baseEnv !== undefined ? { baseEnv: options.baseEnv } : {}),
  });
}

/**
 * The variables a generic CLI is started with, made to reach it inside a WSL distro.
 *
 * `wsl.exe` carries the Windows side's environment into the distro only for the names `WSLENV`
 * lists, so a key set here would stop at the boundary — each name is added (`/u`: from Windows into
 * WSL), after whatever `WSLENV` already lists. Natively nothing is needed. `undefined` for none.
 */
export function intoDistro(env: Record<string, string>, execEnv: ExecEnv | undefined): Record<string, string> | undefined {
  const names = Object.keys(env).filter((name) => name !== "WSLENV");
  if (names.length === 0) return Object.keys(env).length > 0 ? env : undefined;
  if (execEnv === undefined || !isWslEnv(execEnv)) return env;
  const listed = (env["WSLENV"] ?? process.env["WSLENV"] ?? "").split(":").filter((entry) => entry.length > 0);
  const add = names.map((name) => `${name}/u`).filter((entry) => !listed.includes(entry));
  return { ...env, WSLENV: [...listed, ...add].join(":") };
}

export interface GenericAgentOptions extends GenericCliQueryOptions {
  /** The configured generic agents (`config.agents.genericCli`). */
  agents?: readonly JairaGenericCliAgent[];
  /** While the sandbox is on, no agent runs code of its own (`agentHold.ts`). */
  hold?: AgentHold;
}

/**
 * Register every configured generic CLI as a `runtime` entry.
 *
 * Nothing is registered when nothing is configured, so a state naming
 * `generic-cli` in a project that never set one up fails with "unregistered
 * function" — the honest error — rather than silently running some default binary.
 */
export function registerGenericAgents(
  registry: CapabilityRegistry<WorkflowMetrics>,
  options: GenericAgentOptions = {},
): CapabilityRegistry<WorkflowMetrics> {
  for (const spec of options.agents ?? []) {
    const name = spec.name ?? AGENT_GENERIC_CLI;
    const functionOf = (registration: JairaGenericCliAgent) =>
      createClaudeCodeFunction({
        capabilities: genericCliCapsOf(registration),
        // The runtime half of `policyEnforcement: "none"`: there is no channel to route an approver
        // through, so one must not be built and then silently ignored by the query. Bridged, the gate
        // moves to the bridge instead (upstream's `AgentExecutor`).
        approvalCallback: false,
        query: createGenericCliQuery(registration, options),
      });
    const fn = functionOf(spec);
    // With no tools of its own declared off it declares no channel, so a permission set that refuses
    // anything is refused — as the prompt route of the same binary refuses it (decision 0007 §3). With
    // them off, what it holds is served over the bridge and gated there.
    const held = holdAgentFunction(genericCliToolsOf(spec), fn.run as AgentFunctionRun, name, { hold: options.hold });
    const run = bridgesOnly(spec) ? unheldPlainly(held, functionOf(unbridged(spec)).run as AgentFunctionRun, name, options.hold) : held;
    registry.functions.set(name, runtimeFunction(run as never, fn.capabilities) as never);
  }
  return registry;
}

/**
 * A bridged function's `run` for a call no permission set holds: the binary with its own tools
 * ({@link unbridged}) — unless the policy would not let an unchecked shell run, which the binary's own
 * shell would be. Its capability record says `config`, true of every held call, so §8.2's check before
 * the run lets such a state through; this is that check, made where it can see that the call is unheld.
 */
export function unheldPlainly(held: AgentFunctionRun, plain: AgentFunctionRun, label: string, hold?: AgentHold): AgentFunctionRun {
  return async (inputs, ctx) => {
    if (permissionSetViewOf(ctx) !== undefined || hold?.on() === true) return held(inputs, ctx);
    const shell = ctx.gate?.modeOf({ name: "shell" });
    if (shell === undefined || shell === "allow") return plain(inputs, ctx);
    return {
      error: {
        classification: "permanent",
        reason:
          `${label}: this state declares no permission set, so the binary would run with its own tools — its own shell among them, ` +
          `which nothing here can put to this project's policy. Give the state a permission set: then it works through JaiRA's tools, each checked`,
      },
      metrics: emptyWorkflowMetrics(),
    };
  };
}
