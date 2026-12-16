/**
 * What an agent call's outcome says about the AGENT — not about the workflow that called it.
 *
 * One failure is a fact about the executor rather than the work: a refused sign-in. Every call through
 * that agent fails the same way until a person signs it in again, so the host wants to hear about it
 * (to mark the agent unusable, and stop routing to it by default) and the person reading the failure
 * wants the one command that fixes it. Both are decided here, from the failure's own `code` — never
 * from its prose.
 *
 * The free health check cannot catch this case: `claude auth status` reads the stored sign-in and
 * does not ask the server, so an expired, unrenewable token reads as signed in until a call is refused.
 *
 * The vocabulary — the refusal's code, each agent's sign-in command, the fix's wording — is the
 * framework's (`@mist-weaver-framework/connections/agent-sign-in`); hearing a route's outcomes is JaiRA's.
 */
import type { Executor, ExecHandle, ExecServices } from "@declarative-ai/exec";
import type { Failure } from "@declarative-ai/json";
import { withSignInFix } from "@mist-weaver-framework/connections/agent-sign-in";

export { SIGN_IN_COMMANDS, SIGN_IN_REFUSED, isSignInRefused, signInCommand, withSignInFix } from "@mist-weaver-framework/connections/agent-sign-in";

/** Hear every agent call's outcome: the failure, or `undefined` for a call that succeeded. */
export type AgentOutcomeObserver = (agent: string, error: Failure | undefined) => void;

/**
 * Read one settled result: fix its failure's wording, and tell the observer.
 *
 * A cancelled or interrupted call says nothing about the agent — someone stopped it — so it is passed
 * through unreported.
 */
function settle<R extends { error?: Failure } | object>(agent: string, result: R, observe: AgentOutcomeObserver | undefined, command?: string): R {
  const error = (result as { error?: Failure }).error;
  if (error?.classification === "canceled" || error?.classification === "interrupted") return result;
  try {
    observe?.(agent, error);
  } catch {
    // An observer is bookkeeping; it must never change what the call returned.
  }
  return error === undefined ? result : ({ ...result, error: withSignInFix(agent, error, command) } as R);
}

/** A function entry's `run`, observed. */
export function observeAgentRun<F extends (inputs: never, ctx: never) => Promise<unknown>>(
  agent: string,
  run: F,
  observe: AgentOutcomeObserver | undefined,
  command?: string,
): F {
  return (async (inputs: never, ctx: never) => settle(agent, (await run(inputs, ctx)) as object, observe, command)) as F;
}

/** A prompt route, observed: the same executor, whose handles settle through {@link settle}. */
export function observeAgentRoute<E extends Executor<ExecServices, any>>(
  agent: string,
  inner: E,
  observe: AgentOutcomeObserver | undefined,
  command?: string,
): E {
  return {
    capabilities: inner.capabilities,
    metrics: inner.metrics,
    ...(inner.capabilitiesFor !== undefined ? { capabilitiesFor: (op: Parameters<NonNullable<E["capabilitiesFor"]>>[0]) => inner.capabilitiesFor!(op) } : {}),
    start: (op: Parameters<E["start"]>[0], ctx: ExecServices) => {
      const handle = inner.start(op, ctx) as ExecHandle<unknown, any>;
      return {
        events: handle.events,
        result: handle.result.then((result) => settle(agent, result, observe, command)),
        cancel: () => handle.cancel(),
        // A getter, not a copy: `control` follows the CURRENT inner attempt (see ExecHandle).
        get control() {
          return handle.control;
        },
      };
    },
  } as unknown as E;
}
