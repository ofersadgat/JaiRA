/**
 * A forge reached through its own command line - `gh` for GitHub, `glab` for GitLab - as the account
 * that command line is signed in as (decision 0004, amended 2026-11-20). The transport is
 * `@declarative-ai/connectors/git`'; here it is run through JaiRA's {@link Exec}, the seam every child
 * process goes through, so it is recorded like any other.
 */
import { cliForgeHttp as connectorCliForgeHttp, type CliRun, type ForgeCliOptions as ConnectorCliOptions, type ForgeHttp, type ForgeProviderKind } from "@declarative-ai/connectors/git";
import type { Exec } from "../exec";
import type { ExecEnv } from "../paths";

export { ForgeCliUnavailable, cliEndpointOf, parseIncluded } from "@declarative-ai/connectors/git";

/** What a forge's command line is run with: the same seam every child process goes through. */
export interface ForgeCliOptions {
  exec: Exec;
  execEnv?: ExecEnv;
}

/** The connectors' command-line runner, as JaiRA's {@link Exec} runs it. */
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

/** JaiRA's command-line options as the connectors take them: a runner. */
export function connectorCli(options: ForgeCliOptions): ConnectorCliOptions {
  return { run: runThrough(options) };
}

/** The transport that sends a provider's requests through `gh` or `glab`. */
export function cliForgeHttp(provider: ForgeProviderKind, host: string, options: ForgeCliOptions): ForgeHttp {
  return connectorCliForgeHttp(provider, host, connectorCli(options));
}