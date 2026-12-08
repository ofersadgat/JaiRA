/**
 * The tool installer as a project's setup uses it on this machine (decision 0027): `install` steps are
 * checked and installed through `@declarative-ai/tools-setup` (re-exported by `@jaira/runtime`) — the
 * same code that installs the agents and git, which goes through whatever installed a tool there before.
 */
import { NodeExec, checkTool, ensureTool, installPlace, machineInstallDeps, type ExecEnv, type SetupToolPort } from "@jaira/runtime";

/** `install` steps for this machine, where commands run in `execEnv`. */
export function setupToolPort(execEnv: ExecEnv, options: { cwd?: string; abortSignal?: AbortSignal } = {}): SetupToolPort {
  // Where the setup installs: the machine, WSL, or the workspace's container (a guest, looked at with `sh`).
  const place = installPlace(new NodeExec({ execEnv }), execEnv);
  // As the person's terminal sees this machine: a version manager their profile sets up is found.
  const machine = (): ReturnType<typeof machineInstallDeps> => machineInstallDeps(new NodeExec());
  return {
    check: async (request) => checkTool(request, { ...place, deps: await machine(), ...(options.cwd !== undefined ? { cwd: options.cwd } : {}) }),
    ensure: async (request, onOutput) =>
      ensureTool(request, {
        ...place,
        deps: await machine(),
        onOutput,
        ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
        ...(options.abortSignal !== undefined ? { abortSignal: options.abortSignal } : {}),
      }),
  };
}
