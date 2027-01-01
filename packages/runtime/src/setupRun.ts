/**
 * A project's setup (decision 0027), run the way JaiRA runs commands.
 *
 * The runner is `@declarative-ai/workspace-setup/run`'s, every name of it re-exported here. What it
 * takes from the host is JaiRA's:
 *
 * - {@link execShell} — a setup's command line in a {@link Place}, through JaiRA's {@link Exec}: on the
 *   machine natively (PowerShell on Windows, with `>` writing UTF-8; `/bin/sh` elsewhere), in WSL
 *   (`bash -lc`), or in the workspace's container (`sh -lc` through `docker exec`, `exec.ts`'s
 *   `containerInvocation`). The folders a tool was installed in off the PATH go first on the machine's
 *   own PATH, natively only.
 * - {@link workspaceContainerPort} (`container.ts`) — the container a step brings up, named
 *   `jaira-<hash of the folder>` as JaiRA's always were, docker run on the machine.
 *
 * A {@link Place} and an {@link ExecEnv} say the same thing from two sides: the package's `"machine"`
 * is whichever machine env the engine runs commands in (native or a WSL distro).
 */
import type { CommandRunner, Place, SetupShell, ShellOutcome } from "@declarative-ai/workspace-setup/run";
import type { Exec } from "./exec";
import { interpreterFor, isContainerEnv, isWslEnv, type ExecEnv, type MachineExecEnv } from "./paths";

// Every name of the runner, but three JaiRA already has its own of: `containerRefusal` (`paths.ts`, over
// an ExecEnv), and the package's `CommandRunner` and `GitOptions`, here as `SetupCommandRunner` and
// `SetupGitOptions`.
export {
  WorkspaceError,
  runGit,
  runGitOk,
  gitReason,
  streamingTo,
  isEmptyOrMissing,
  cloneRepository,
  patternTest,
  removeMatching,
  checkoutRepository,
  excludeFromWorkspace,
  writeSetupFile,
  containerNameFor,
  inspectContainer,
  ensureContainer,
  dockerUp,
  parseDevcontainerUp,
  devcontainerUp,
  containerPort,
  setupStepLabel,
  stepsFor,
  isContainerStep,
  delegatedOf,
  versionWanted,
  needsOf,
  runSetup,
} from "@declarative-ai/workspace-setup/run";
export type {
  CommandOptions as SetupCommandOptions,
  CommandResult as SetupCommandResult,
  CommandRunner as SetupCommandRunner,
  GitOutput,
  GitOptions as SetupGitOptions,
  RepositoryCheckout,
  ContainerPlace,
  ContainerSpot,
  ContainerIo,
  ContainerRequest,
  ContainerOutcome,
  Place,
  ShellOutcome,
  SetupShell,
  ToolRequestLike,
  ToolCheckLike,
  ToolEnsureLike,
  SetupToolPort,
  SetupContainerPort,
  SetupPhase,
  SetupStepEvent,
  SetupStepResult,
  SetupRunResult,
  SetupReadContext,
  SetupRunContext,
} from "@declarative-ai/workspace-setup/run";

/** The {@link ExecEnv} a setup's {@link Place} is, on a machine whose own programs run in `machine`. */
export function execEnvOfPlace(place: Place, machine: MachineExecEnv): ExecEnv {
  return place === "machine" ? machine : place;
}

/** The {@link Place} an {@link ExecEnv} is: its container, or the machine. */
export function placeOfExecEnv(env: ExecEnv): Place {
  return isContainerEnv(env) ? env : "machine";
}

/** An {@link Exec} as the package's {@link CommandRunner}, each program run in `execEnv` whatever the Exec defaults to. */
export function commandsIn(exec: Exec, execEnv: ExecEnv): CommandRunner {
  return { run: (command, args, options) => exec.run(command, args, { ...(options ?? {}), execEnv }) };
}

/**
 * The setup's shell over JaiRA's {@link Exec}: `line` run by the interpreter of its place
 * ({@link interpreterFor}), and how it came out said as a person reads it (`exited 3: no such file`).
 */
export function execShell(exec: Exec, machine: MachineExecEnv, platform: string = process.platform): SetupShell {
  return async (line, at): Promise<ShellOutcome> => {
    const execEnv = execEnvOfPlace(at.place, machine);
    const [command, ...prefix] = interpreterFor(execEnv, platform);
    // Natively only: inside WSL or a workspace's container a PATH from here would be this machine's, and
    // in a container (`docker exec -e PATH`) it would replace the image's own.
    const native = !isContainerEnv(execEnv) && !isWslEnv(execEnv);
    const sep = platform === "win32" && native ? ";" : ":";
    const path: Record<string, string> =
      at.pathFirst.length > 0 && native ? { PATH: [...at.pathFirst, process.env["PATH"] ?? ""].filter((p) => p !== "").join(sep) } : {};
    // Windows PowerShell 5.1 writes what `>` redirects as UTF-16: `echo made > made.txt` made a file no
    // other tool reads as "made". Redirection follows Out-File's default, set to UTF-8 for the step — an
    // argument of its own before the line, which `-Command` joins to it, so the line is the step's as written.
    const utf8 = command.toLowerCase().startsWith("powershell") ? ["$PSDefaultParameterValues['Out-File:Encoding']='utf8';"] : [];
    const result = await exec.run(command, [...prefix, ...utf8, line], {
      cwd: at.cwd,
      env: { ...(at.env ?? {}), ...path },
      execEnv,
      wholeTree: true,
      stdin: "",
      ...(at.abortSignal !== undefined ? { abortSignal: at.abortSignal } : {}),
      ...(at.onOutput !== undefined ? { onOutput: (_stream: "stdout" | "stderr", chunk: string) => at.onOutput!(chunk) } : {}),
    });
    if (result.aborted) return { ok: false, reason: "stopped" };
    if (result.timedOut) return { ok: false, reason: "took too long" };
    if (result.code !== 0) {
      const last = (result.stderr || result.stdout)
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0)
        .pop();
      return { ok: false, reason: `exited ${String(result.code)}${last !== undefined ? `: ${last}` : ""}` };
    }
    return { ok: true };
  };
}
