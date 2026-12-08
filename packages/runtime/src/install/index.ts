/**
 * Installing tools — the agents JaiRA drives, the git programs, and what a project's setup asks for —
 * the way the machine already installs them: `@declarative-ai/tools-setup`, every name of it.
 *
 * What is JaiRA's:
 *  - {@link installPlace}: a lookup's programs run where an {@link ExecEnv} says — natively, in a WSL
 *    distro, or in a workspace's container — through JaiRA's {@link Exec}; the last two are guests,
 *    looked at with one `sh`.
 *  - {@link isAgentInstallMethod}: the ways an agent's row knows.
 *  - `agentInstall.ts` (beside this folder): the agents' part of it.
 */
import type { CommandRunner, InstallLookup, InstallMethod, InstallRunOptions } from "@declarative-ai/tools-setup";
import type { AgentInstallMethod } from "@jaira/shared";
import type { Exec } from "../exec";
import { isContainerEnv, isWslEnv, onMachine, type ExecEnv } from "../paths";
import { commandsIn } from "../setupRun";

export * from "@declarative-ai/tools-setup";

/**
 * Where an install looks and runs: `exec` bound to `execEnv` (absent: the Exec's own), and `guest` when
 * that is a WSL distro or a workspace's container — spread into an `InstallLookup` or `InstallRunOptions`.
 */
export function installPlace(exec: Exec, execEnv?: ExecEnv): { exec: CommandRunner; guest?: true } {
  if (execEnv === undefined) return { exec };
  return { exec: commandsIn(exec, execEnv), ...(isWslEnv(execEnv) || isContainerEnv(execEnv) ? { guest: true as const } : {}) };
}

/** An {@link InstallLookup} as JaiRA asks one: its own {@link Exec}, and the {@link ExecEnv} it looks in. */
export type PlacedLookup = Omit<InstallLookup, "exec" | "guest"> & { exec: Exec; execEnv?: ExecEnv };

/** {@link InstallRunOptions} as JaiRA asks an install: its own {@link Exec}, and the {@link ExecEnv} it installs in. */
export type PlacedRunOptions = Omit<InstallRunOptions, "exec" | "guest"> & { exec: Exec; execEnv?: ExecEnv };

/** JaiRA's options as the package takes them: `exec` bound to `execEnv`, `guest` when that is one. */
export function placed<T extends { exec: Exec; execEnv?: ExecEnv }>(options: T): Omit<T, "exec" | "execEnv"> & { exec: CommandRunner; guest?: true } {
  const { exec, execEnv, ...rest } = options;
  return { ...rest, ...installPlace(exec, execEnv) };
}

/**
 * {@link placed}, on the machine: an agent and a git program are the machine's, never installed into or
 * looked for in a workspace's container (decision 0027) — its machine is looked in instead.
 */
export function placedOnMachine<T extends { exec: Exec; execEnv?: ExecEnv }>(options: T): Omit<T, "exec" | "execEnv"> & { exec: CommandRunner; guest?: true } {
  return placed(onMachine(options));
}

const AGENT_METHODS: ReadonlySet<string> = new Set<AgentInstallMethod>(["native", "homebrew", "npm", "bun", "pnpm", "winget", "chocolatey", "scoop", "command-line-tools"]);

/** Is this one of the ways an agent's row knows ({@link AgentInstallMethod})? */
export function isAgentInstallMethod(method: InstallMethod): method is AgentInstallMethod {
  return AGENT_METHODS.has(method);
}
