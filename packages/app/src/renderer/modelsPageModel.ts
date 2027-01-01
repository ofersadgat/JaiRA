/**
 * What Settings → Models (`ModelsPage.tsx`) reads out of the configuration, as pure functions — the
 * executor overlays a document states, and a layer in a word. Its names are `namesModel.ts`'s.
 */
import { DEFAULT_EXECUTOR, pin, type ConfigLayer, type ConfigView, type JairaOperationNode } from "@jaira/shared/browser";
import { LAYER_LABELS } from "./layerLabels";

/** The executor overlays a document states, as an object. */
export function definitionsOf(doc: unknown): Record<string, JairaOperationNode> {
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) return {};
  const block = (doc as Record<string, unknown>)["executors"];
  if (block === null || typeof block !== "object" || Array.isArray(block)) return {};
  return block as Record<string, JairaOperationNode>;
}

/** A layer as words in a sentence — "Shared (all projects)" → "shared", "This project" → "this project". */
export function layerWordOf(layer: ConfigLayer): string {
  return LAYER_LABELS[layer].replace(/\s*\(.*\)\s*$/, "").toLowerCase();
}

/** The default executor's overlay in the layer being edited. */
export function defaultOverlayOf(config: ConfigView, layer: ConfigLayer): JairaOperationNode | undefined {
  return definitionsOf(config[layer])[DEFAULT_EXECUTOR];
}

/**
 * What saving the default executor's function rules writes — Settings → Tools draws them as its
 * available column, and they are still the default executor's overlay, pinned like any other field.
 */
export function functionRulesOverlay(config: ConfigView, layer: ConfigLayer, rules: string[] | undefined): [name: string, definition: JairaOperationNode, layer: ConfigLayer] {
  const overlay = definitionsOf(config[layer])[DEFAULT_EXECUTOR];
  return [DEFAULT_EXECUTOR, pin(overlay, "function.rules", rules), layer];
}
