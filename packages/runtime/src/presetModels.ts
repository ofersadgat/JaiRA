/**
 * Presets, applied BEFORE a call is routed — and a preset's model chosen when its session is created.
 *
 * The executor is `withPresetModels` in `@declarative-ai/promptop` (what a preset's model is, and every
 * choice, are `@declarative-ai/llm/presets`); JaiRA supplies what only it knows — `config.models.presets`,
 * the default executor's defaults, whether a model is available here (its routes and probes), what a
 * session's record says answered it last, and how much allowance the limits board says is left.
 *
 * Why in front of the whole tree: `configRef` used to be resolved inside the PROVIDER leaf, after the
 * router had already dispatched on `op.config.model`, so a preset's model could never choose a route
 * and an AGENT route ignored the preset outright. The order is the documented one — the default
 * executor's defaults, then the preset, then the state's own config.
 */
import type { JsonValue } from "@declarative-ai/exec";
import { withPresetModels as presetLayer, type PresetModelOptions } from "@declarative-ai/promptop";
import type { StackedExecutor } from "./executorStack";

export { resolvePresetCall, type PresetModelOptions, type PresetResolution } from "@declarative-ai/promptop";

/** Put the preset layer in front of a prompt executor — see the module comment. */
export function withPresetModels(options: PresetModelOptions, defaults: Record<string, JsonValue> | undefined, inner: StackedExecutor): StackedExecutor {
  return presetLayer(options, defaults, inner);
}
