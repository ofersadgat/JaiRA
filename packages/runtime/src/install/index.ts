/**
 * Installing tools — the agents JaiRA drives, the git programs, and what a project's setup asks for —
 * the way the machine already installs them: `@declarative-ai/tools-setup`, every name of it.
 *
 * What is JaiRA's:
 *  - {@link installPlace}: a lookup's programs run where an {@link ExecEnv} says — natively, in a WSL
 *    distro, or in a workspace's container — through JaiRA's {@link Exec}; the last two are guests,
 *    looked at with one `sh`.
 *  - `agentInstall.ts` (beside this folder): which agent an executor is; the agents and the git
 *    programs themselves are `@mist-weaver-framework/connections`' (`agent-install`).
 */
import type { CommandRunner, InstallLookup, InstallRunOptions } from "@declarative-ai/tools-setup";
import type { Exec } from "../exec";
import { isContainerEnv, isWslEnv, onMachine, type ExecEnv } from "../paths";
import { commandsIn } from "../setupRun";

export * from "@declarative-ai/tools-setup";
/** Is this one of the ways an agent's or a git program's row knows? The framework's. */
export { isAgentInstallMethod } from "@mist-weaver-framework/connections/agent-install";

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

