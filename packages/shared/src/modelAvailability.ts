/**
 * Whether a model can answer on this machine: what a family's line asks with "can answer here" (decision
 * 0041), and what the Models page says beside an alias. It reads JaiRA's executor tree and the last check of
 * each route.
 */
import type { ModelAvailability, RouteHealth } from "@declarative-ai/llm/presets";
import type { AvailabilitySnapshot, ProbeResult } from "./executors";
import { isRoutePrefixed, servingRoutes, vendorOfModel, type JairaPromptNode } from "./executorTree";

export type { ModelAvailability, RouteHealth };

/**
 * Is `model` available here?
 *
 * "Available" is the rule the person set: the id resolves to a route that is registered and enabled
 * (`routes` — every CONFIGURED route, working or not, so a route the probe marked down can still be
 * named as the reason), and the host's probe does not say that route is failing or needs a sign-in
 * (`health`). A host with no probe — the CLI — passes no `health`, and registered-and-enabled is the
 * whole answer.
 *
 * A PREFIXED id names its route and is judged by that route alone; a BARE id is available through the
 * first route that serves it and is healthy — the same order the router dispatches in, so what this
 * says is where the call would go.
 */
export function modelAvailability(
  routes: Record<string, JairaPromptNode> | undefined,
  model: string,
  health?: RouteHealth,
): ModelAvailability {
  const check = (route: string): { ok: true } | { ok: false; why: string } => health?.(route) ?? { ok: true };
  if (isRoutePrefixed(model, routes)) {
    const route = model.slice(0, model.indexOf("/"));
    if (!(route in (routes ?? {}))) return { available: false, why: `the ${route} route is not set up here` };
    const ok = check(route);
    return ok.ok ? { available: true, route } : { available: false, why: ok.why };
  }
  const serving = servingRoutes(routes, model);
  if (serving.length === 0) {
    const family = vendorOfModel(model);
    return {
      available: false,
      why: family === undefined ? "no route here recognises it" : `nothing here serves ${family} models`,
    };
  }
  const reasons: string[] = [];
  for (const route of serving) {
    const ok = check(route);
    if (ok.ok) return { available: true, route };
    reasons.push(ok.why);
  }
  return { available: false, why: reasons.join("; ") };
}

/**
 * {@link modelAvailability} against a resolved PROMPT NODE — the default executor's prompt half.
 *
 * A router is judged by its routes. A prompt half pinned to one provider or agent is not a router:
 * every call reaches that leaf whatever it names, so every model is available through it, as far as
 * its health goes — the same reading `namedModelAnswer` takes of a pinned leaf.
 */
export function modelAvailabilityIn(
  node: JairaPromptNode | undefined,
  model: string,
  health?: RouteHealth,
): ModelAvailability {
  if (node === undefined) return { available: false, why: "there is no prompt executor configured" };
  if (node.kind === "provider" || node.kind === "agent") {
    const leaf = (node as { provider?: string; agent?: string }).provider ?? (node as { agent?: string }).agent ?? node.kind;
    const ok = health?.(leaf) ?? { ok: true };
    return ok.ok ? { available: true, route: leaf } : { available: false, why: ok.why };
  }
  return modelAvailability((node as { routes?: Record<string, JairaPromptNode> }).routes, model, health);
}

/**
 * The host's probes as a {@link RouteHealth}.
 *
 * A route no check has looked at is healthy — the same optimistic reading `stateViewOptions` takes,
 * for the same reason: refusing over a check that never ran is worse than the failure it prevents.
 * `disabled` is not here either: a disabled executor is not a configured route at all.
 */
export function routeHealthOf(snapshot: Pick<AvailabilitySnapshot, "routes" | "executors" | "checkedAt"> | undefined): RouteHealth {
  const byName = new Map<string, ProbeResult>();
  for (const probe of [...(snapshot?.routes ?? []), ...(snapshot?.executors ?? [])]) byName.set(probe.name, probe);
  return (route) => {
    const probe = byName.get(route);
    if (probe === undefined) return { ok: true };
    if (probe.status === "needs-sign-in") return { ok: false, why: `${route} is not signed in` };
    if (probe.status === "failed") return { ok: false, why: `${route}: ${probe.detail}` };
    return { ok: true };
  };
}
