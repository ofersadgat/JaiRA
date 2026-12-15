/**
 * JaiRA's side of the Models pane's ports (`@mist-weaver-framework/settings-ui`'s `ModelAliases`): the
 * availability answer, read from the executor tree and the last check, and what an account has left,
 * read from the limits board. What the pane works out from them (each model's standing, which one
 * answers, the sentence it resolves to) is the framework's `aliasModel.ts`, which this file's older
 * half moved to.
 */
import {
  accountOfRoute,
  remainingPercent,
  modelAvailabilityIn,
  routeHealthOf,
  type AvailabilitySnapshot,
  type JairaPromptNode,
  type LimitsView,
} from "@jaira/shared/browser";
import type { CandidateLookup, UsageLeft } from "@mist-weaver-framework/settings-ui/models";

export type { CandidateLookup, CandidateStatus, UsageLeft } from "@mist-weaver-framework/settings-ui/models";

/** What a route runs on, in the words the Connections page uses for it. */
function planOf(snapshot: AvailabilitySnapshot, route: string): string | undefined {
  const agent = snapshot.executors.find((probe) => probe.name === route);
  if (agent !== undefined) {
    const account = agent.accounts?.find((a) => a.active) ?? agent.accounts?.[0];
    return account?.plan ?? account?.method;
  }
  if (route === "local") return "local server";
  if (route === "embedded") return "on this machine";
  return snapshot.routes.some((probe) => probe.name === route) ? "API key" : undefined;
}

/**
 * The availability port, over the availability snapshot: the configured routes and the last check's
 * verdict on each — the same question `modelAvailabilityFor` in main asks when a session chooses, so
 * what the pane says answers is what a run would pick.
 */
export function candidateLookupOf(snapshot: AvailabilitySnapshot): CandidateLookup {
  const node = snapshot.configured?.prompt as JairaPromptNode | undefined;
  if (snapshot.checkedAt === 0 || node === undefined) return () => ({ state: "unchecked" });
  const health = routeHealthOf(snapshot);
  return (model) => {
    const answer = modelAvailabilityIn(node, model, health);
    if (!answer.available) return { state: "unavailable", why: answer.why };
    const plan = planOf(snapshot, answer.route);
    return { state: "available", route: answer.route, ...(plan !== undefined ? { plan } : {}) };
  };
}

/** The usage port, over the limits board: what the account behind a route has left for a model, in percent. */
export function usageLeftOf(limits: LimitsView): UsageLeft {
  return (model, route) => {
    const reading = limits.accounts.find((a) => a.key === accountOfRoute(route))?.reading ?? null;
    return reading === null ? null : remainingPercent(reading, model);
  };
}
