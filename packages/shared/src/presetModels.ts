/**
 * A preset's MODEL — which model a state that picks the preset runs on, and how it is chosen.
 *
 * A preset (`models.presets.<name>`, selected with `configRef`) used to be call settings only; the
 * model was whatever the state or the default executor said. That made the three presets JaiRA ships
 * (`simple`, `coder`, `planner` — `builtin/settings.json`) impossible to write down: what makes
 * `coder` coder is the model, and the model it should be depends on what this machine can reach. A
 * machine with the `claude` CLI signed in wants Opus; one with only `codex` wants GPT-5.
 *
 * So `model` is one of two things:
 *
 *  - **a model id** — `"claude-sonnet-5"`, `"claude-cli/opus"` — used as a state's own `model` is;
 *  - **candidates and a rule** — `{ "candidates": [...], "choose": … }` — one of the candidates this
 *    machine can reach answers, picked by the rule:
 *    - `first-available` — the first in the list;
 *    - `most-left` — the one whose account has the most allowance left in the window its next call
 *      would hit first, read off the limits board (`docs/engineering/contracts/usage-readings.md`).
 *      No reading ranks after a figure and before an account known to be spent; among equals the
 *      list's order decides — so with no readings at all it IS `first-available`.
 *
 * It is NAMES.md §6's `$any` / `$pick` in miniature: a list and a way to pick from it.
 *
 * What a preset's model is, and every choice, are `@declarative-ai/llm/presets` (pure), re-exported
 * here; what is JaiRA's own is whether a model is AVAILABLE, which reads JaiRA's executor tree.
 *
 * ## When the choice is made, and how long it holds
 *
 * When a SESSION is created: the first call of a conversation chooses, and every later call in the
 * same conversation keeps that model — a conversation that started on Opus does not continue on GPT-5
 * because a CLI was signed out halfway through. A resumed task reads the choice off the record (the
 * model a call recorded is the model it ran on), and the next NEW session chooses again. The executor
 * that does this is `withPresetModels` in `@jaira/runtime`; everything that decides is here, pure.
 *
 * ## A preset's name where a model goes
 *
 * `executors.default.prompt.defaults.model` (the Default model) and `functions.smart.model` (the
 * judge) may name a preset: a value that is EXACTLY the name of a configured preset means that
 * preset's model — its model only; its other settings are for the states that pick it. That can only
 * be unambiguous if a preset's name can never be read as a model id, so {@link presetNameRefusal}
 * refuses every name that could: one without a dash, a slash, a dot or a colon (every model id has
 * at least one, save the few a family claims — `o3` — which are refused by family), and never
 * `default`, the word a route reads as "its own default".
 */
import {
  candidatesOf,
  chooseFirstAvailable,
  chooseMostLeft,
  keptCandidate,
  parsePresetModel,
  PRESET_CHOICES,
  presetModelOf,
  presetModelSummary,
  presetNameRefusal,
  resolveModelField,
  shortModelName,
  type ModelAvailability,
  type PresetCandidates,
  type PresetChoice,
  type PresetChoiceOutcome,
  type PresetModel,
  type RouteHealth,
} from "@declarative-ai/llm/presets";
import type { AvailabilitySnapshot, ProbeResult } from "./executors";
import { isRoutePrefixed, servingRoutes, vendorOfModel, type JairaPromptNode } from "./executorTree";

export {
  candidatesOf,
  chooseFirstAvailable,
  chooseMostLeft,
  keptCandidate,
  parsePresetModel,
  PRESET_CHOICES,
  presetModelOf,
  presetModelSummary,
  presetNameRefusal,
  resolveModelField,
  shortModelName,
};
export type { ModelAvailability, PresetCandidates, PresetChoice, PresetChoiceOutcome, PresetModel, RouteHealth };

// --- is a model available here? -----------------------------------------------------------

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
