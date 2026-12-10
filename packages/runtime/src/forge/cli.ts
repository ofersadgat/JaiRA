/**
 * A forge reached through its own command line — `gh` for GitHub, `glab` for GitLab — as the account
 * that command line is signed in as (decision 0004, amended 2026-11-20). The transport is the
 * framework's (`@mist-weaver-framework/git`); here it is run through JaiRA's {@link Exec}, the seam
 * every child process goes through, so it is recorded like any other.
 */
import { cliForgeHttp as frameworkCliForgeHttp, type CliRun } from "@mist-weaver-framework/git";
import type { ForgeProviderKind } from "@jaira/shared";
import type { Exec } from "../exec";
import type { ExecEnv } from "../paths";
import type { ForgeHttp } from "./http";

export { ForgeCliUnavailable, cliEndpointOf, parseIncluded } from "@mist-weaver-framework/git";

/** What a forge's command line is run with: the same seam every child process goes through. */
export interface ForgeCliOptions {
  exec: Exec;
  execEnv?: ExecEnv;
}

/** The framework's command-line runner, as JaiRA's {@link Exec} runs it. */
function runThrough(options: ForgeCliOptions): CliRun {
  return async (command, args, run) => {
    const result = await options.exec.run(command, args, {
      ...(options.execEnv !== undefined ? { execEnv: options.execEnv } : {}),
      cwd: run.cwd,
      env: run.env,
      ...(run.stdin !== undefined ? { stdin: run.stdin } : {}),
      stdoutBytes: true,
      timeoutMs: run.timeoutMs,
    });
    return { code: result.code, stdout: result.stdoutBytes ?? new TextEncoder().encode(result.stdout), stderr: result.stderr, timedOut: result.timedOut };
  };
}

/** The transport that sends a provider's requests through `gh` or `glab`. */
export function cliForgeHttp(provider: ForgeProviderKind, host: string, options: ForgeCliOptions): ForgeHttp {
  return frameworkCliForgeHttp(provider, host, { run: runThrough(options) });
}
