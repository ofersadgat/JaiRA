/**
 * A workspace's container (decision 0027), as JaiRA makes and keeps one.
 *
 * Making one — from an image, a Dockerfile or a Dev Container, with the workspace mounted at the SAME
 * path inside as outside — is `@declarative-ai/workspace-setup/run`'s (`dockerUp`, `devcontainerUp`,
 * `ensureContainer`). What is JaiRA's:
 *
 * - The name: `jaira-<hash of the folder>`, as JaiRA's containers always were, so one made before is
 *   found again.
 * - Docker runs ON THE MACHINE, natively, whatever the Exec it is handed defaults to — and never from
 *   inside WSL (`containerRefusal`).
 * - The same path is the whole design. The machine's git, its file tools, JaiRA's own reads and every
 *   path in a task's record stay right, because a file is where it was; only the commands JaiRA runs
 *   for the workspace (its shell tool, a state's `run_command`, the setup's steps) cross over, through
 *   `docker exec` (`exec.ts`'s `containerInvocation`). A task's worktree is outside the workspace, so
 *   the folder worktrees go in is mounted the same way.
 * - Where the workspace's commands run once it is up: its settings on this machine (`record`).
 */
import { containerPort, type SetupContainerPort, type SetupToolPort } from "@declarative-ai/workspace-setup/run";
import type { Exec } from "./exec";
import { isWslEnv, type ContainerExecEnv, type ExecEnv, type MachineExecEnv } from "./paths";
import { commandsIn, execEnvOfPlace } from "./setupRun";

/** What JaiRA's containers (and the images it builds) are named after: `jaira-<hash>`. */
export const CONTAINER_PREFIX = "jaira";

/**
 * The setup's container port over a workspace on this machine: brought up through docker or the Dev
 * Containers CLI, named as JaiRA names them, and the engine's own ways of saying where the workspace's
 * commands run (`record`) and of installing there (`tools`).
 */
export function workspaceContainerPort(options: {
  /** The workspace's folder. */
  dir: string;
  /** Other folders mounted at their own paths: the one its task worktrees go in. */
  mounts?: readonly string[];
  exec: Exec;
  /** Where the machine's own programs run: a WSL distro cannot hold a container. */
  machine: MachineExecEnv;
  platform?: string;
  makeDir?: (path: string) => void;
  record(env: ContainerExecEnv): void | Promise<void>;
  tools(env: ExecEnv): SetupToolPort;
}): SetupContainerPort {
  return containerPort({
    dir: options.dir,
    prefix: CONTAINER_PREFIX,
    ...(options.mounts !== undefined ? { mounts: options.mounts } : {}),
    exec: commandsIn(options.exec, "windows"),
    wsl: isWslEnv(options.machine),
    ...(options.platform !== undefined ? { platform: options.platform } : {}),
    ...(options.makeDir !== undefined ? { makeDir: options.makeDir } : {}),
    record: (place) => options.record(place),
    tools: (place) => options.tools(execEnvOfPlace(place, options.machine)),
  });
}
