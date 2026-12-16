/**
 * Installing and updating the coding agents JaiRA drives — `claude`, `codex`, `gemini`, `agy`, `muse`
 * and `opencode` — as `@mist-weaver-framework/connections` does it for every app over the framework: its
 * catalog says how each vendor ships its agent, and its `agent-install` reads the way an agent was
 * installed off WHERE ITS BINARY LIVES and updates it back through the same installer.
 *
 * What is JaiRA's: which agent an executor is ({@link agentOfExecutor} — a built-in kind names its own, a
 * generic CLI is known by its program), what it is called here ({@link agentTitleOf}), and where it is
 * installed: the machine agents run on, never a workspace's container (decision 0027).
 *
 * Nothing here runs at a probe but lookups. What installs or updates is run only when a person
 * presses the button, and what runs is decided from what was found — the window only names the agent
 * and the way.
 */
import { EXECUTOR_TITLES, type AgentInstallMethod, type AgentInstallOutcome, type AgentInstallRequest, type ExecutorInfo, type ExecutorKind } from "@jaira/shared";
import { AGENT_PACKAGES, agentOf, agentOfCommand, type AgentEntry } from "@mist-weaver-framework/connections/agent-catalog";
import { agentInstallOf, installAgent as installCatalogAgent, installChoicesFor } from "@mist-weaver-framework/connections/agent-install";
import { placedOnMachine, type AgentPackage, type ChainRunHooks, type PlacedRunOptions } from "./install";

export { AGENT_PACKAGES, agentInstallOf, installChoicesFor };

/** What an agent is called in a sentence: its row's title, else its name. */
export function agentTitleOf(info: ExecutorInfo): string {
  return EXECUTOR_TITLES[info.name] ?? info.name;
}

/** The built-in kinds that drive one agent's binary, and which. */
export const PACKAGE_OF_KIND: Partial<Record<ExecutorKind, string>> = { cli: "claude", codex: "codex" };

/**
 * The catalog's agent this executor runs, when it is one JaiRA knows. A built-in kind names its own; a
 * generic CLI is known by its PROGRAM, whatever it is called here — a CLI added as `my-agent` running
 * `opencode` is OpenCode, and installs and updates as it.
 */
export function agentOfExecutor(info: ExecutorInfo): AgentEntry | undefined {
  const byKind = PACKAGE_OF_KIND[info.kind];
  if (byKind !== undefined) return agentOf(byKind);
  if (info.kind !== "generic" || info.command === undefined) return undefined;
  return agentOfCommand(info.command);
}

/** The package JaiRA installs this executor from, when it is one it knows how to install. */
export function agentPackageOf(info: ExecutorInfo): AgentPackage | undefined {
  return agentOfExecutor(info)?.package;
}

/**
 * Install an agent the way named, or by the path chosen through its install menu (each step in turn:
 * Node.js, then npm's install of it), or — with neither — update it the way it was installed (a broken
 * one is reinstalled). Only a way the facts offer is run: the request names a way or a path, never a
 * command. Answers when the last installer exits, with where the binary is now.
 */
export async function installAgent(info: ExecutorInfo, request: AgentInstallRequest | AgentInstallMethod | undefined, options: PlacedRunOptions, hooks: ChainRunHooks = {}): Promise<AgentInstallOutcome> {
  const agent = agentOfExecutor(info);
  if (agent === undefined) return { ok: false, reason: `JaiRA does not know how to install ${info.name}` };
  // An agent is the machine's: never installed into a workspace's container (decision 0027).
  return installCatalogAgent(agent, request, { ...placedOnMachine(options), command: info.command ?? agent.binary, title: agentTitleOf(info) }, hooks);
}
