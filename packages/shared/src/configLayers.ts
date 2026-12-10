/**
 * The configuration's layers, as one ordered list — and the two questions a settings screen asks of
 * them about one key: what would it be WITHOUT this layer, and which layer says so.
 *
 * Seven layers, weakest first: what JaiRA ships (the built-in defaults, and whatever a built-in
 * document states), then {@link CONFIG_LAYERS} — Shared (`<base>/settings.json`), the project
 * (`.jaira/settings.json`), this machine (`machine-settings.json`), the project on this machine
 * (`.jaira/settings.local.json`), Just you (`personal-settings.json`) and you in the project
 * (`projects/<key>/personal-settings.json`). Least to most specific, compared person first, then
 * machine, then project (the person's ruling, 2026-11-17). Every document has the same schema; objects
 * merge key by key and the stronger layer wins (`mergeConfigDocuments`). Still one total order, so every
 * question here walks it in a line.
 *
 * Pure, and browser-safe: the renderer asks these to draw a row's "instead of … from …" line, and main
 * uses the merge to read and validate what it writes. The walking is the framework's
 * (`@mist-weaver-framework/settings`); the layers, the built-in document and the merge rules are JaiRA's.
 */
import type { JsonValue } from "@declarative-ai/json";
import { BUILT_IN_SOURCE, createLayers, pathKeys, statedChanges, statesPath, valueAtPath, withPaths, type PathWrite, type SettingsPath } from "@mist-weaver-framework/settings";
import { CONFIG_MERGE_RULES, defaultConfig } from "./config";
import { CONFIG_LAYERS, type ConfigLayer, type ConfigView } from "./ipc";

export { BUILT_IN_SOURCE, pathKeys, statedChanges, statesPath, valueAtPath, withPaths, type PathWrite };

/** JaiRA's layers over the framework's walk: the built-in document is the view's `system`. */
const LAYERS = createLayers<ConfigLayer>({ order: CONFIG_LAYERS, builtIn: "system", rules: CONFIG_MERGE_RULES, defaults: defaultConfig });
const asView = (view: ConfigView): Readonly<Record<string, unknown>> => view as unknown as Readonly<Record<string, unknown>>;

/** A layer that states a key, or the built-in defaults when none does. */
export type ConfigSource = ConfigLayer | typeof BUILT_IN_SOURCE;

/** One layer's own document as the view holds it — what that layer's rows edit. */
export function layerDocument(view: ConfigView, layer: ConfigLayer): JsonValue | null {
  return view[layer] ?? null;
}

/**
 * The parts of a Settings path (a project, a machine, Just you), as kinds: which are in it. A part left
 * out means "all".
 */
export interface ConfigScope {
  project?: boolean;
  machine?: boolean;
  you?: boolean;
}

/**
 * The layer a path's parts make, or undefined for the one pair that makes none: a machine with Just you
 * (the machines are the person's own, so there is nothing between them to tell apart).
 */
export function layerOfScope(scope: ConfigScope): ConfigLayer | undefined {
  if (scope.you === true && scope.machine === true) return undefined;
  if (scope.you === true) return scope.project === true ? "projectYou" : "you";
  if (scope.machine === true) return scope.project === true ? "projectMachine" : "machine";
  return scope.project === true ? "project" : "base";
}

/** The parts a layer's path has — {@link layerOfScope} backwards. */
export function scopeOfLayer(layer: ConfigLayer): Required<ConfigScope> {
  return {
    project: layer === "project" || layer === "projectMachine" || layer === "projectYou",
    machine: layer === "machine" || layer === "projectMachine",
    you: layer === "you" || layer === "projectYou",
  };
}

/** The layers that belong to one project: written only with a project named, and read only for one. */
export function isProjectLayer(layer: ConfigLayer): boolean {
  return scopeOfLayer(layer).project;
}

/** The layers that stay on their machine: never synced, and not read or written on another. */
export function isMachineLayer(layer: ConfigLayer): boolean {
  return layer === "machine" || layer === "projectMachine";
}

/** The layers weaker than `layer`, weakest first. */
export function layersBelow(layer: ConfigLayer): ConfigLayer[] {
  return LAYERS.below(layer);
}

/**
 * What a layer would see if it said nothing: what JaiRA ships (`$SYSTEM/settings.json`) and every
 * weaker layer merged, as raw documents (the parser's defaults are not filled in — a key absent here is
 * one nothing below states).
 */
export function inheritedDoc(view: ConfigView, layer: ConfigLayer): Record<string, unknown> {
  return LAYERS.inheritedDoc(asView(view), layer);
}

/**
 * A place in a settings document: a dotted path (`appearance.palette`), or its keys as a list, for a
 * key that has dots of its own — an event name (`events`, `git.pushed`, `enabled`), a remote, a host.
 */
export type ConfigPath = SettingsPath;

/**
 * The strongest layer that states `path` — among the layers weaker than `below` when it is given —
 * or {@link BUILT_IN_SOURCE} when none does and the value is what ships: the built-in document's, or
 * the parser's default.
 */
export function statingLayer(view: ConfigView, path: ConfigPath, below?: ConfigLayer): ConfigSource {
  return LAYERS.statingLayer(asView(view), path, below);
}

/** The layers stronger than `layer`, weakest first. */
export function layersAbove(layer: ConfigLayer): ConfigLayer[] {
  return LAYERS.above(layer);
}

/**
 * The stronger layers' documents once a change to `layer` is made to SHOW — the person's rule for
 * Settings (2026-09-25): a change is written to the layer the page is editing, and every stronger
 * layer that states the same setting has it taken out, so what was picked is what the window uses.
 *
 * `next` is `layer`'s whole new document; only what it newly states is carried up. A stronger layer
 * that holds something that is not an object at a parent of a changed path (a `null` where a block
 * would be) loses that parent, since it would cover the change as surely as the path itself. Only the
 * layers whose documents change are returned, weakest first. The additive lists (`CONFIG_MERGE_RULES`)
 * are never taken out: a stronger layer adds to them rather than shadowing them.
 *
 * `written` names the paths the edit stated, when the caller knows them: those are taken out of the
 * stronger layers even where `layer` already said the same thing. Picking on Shared the palette Shared
 * already states, under a personal one, changed nothing in Shared's document — so, read off the
 * document alone, there was nothing to carry up and the personal palette stayed on screen (the person,
 * 2026-09-26: "the base layer value should change and it should clear the value from any more specific
 * layer"). A path written `undefined` is a ↺ and never reaches past its own document.
 */
export function clearedAbove(
  view: ConfigView,
  layer: ConfigLayer,
  next: unknown,
  written: ReadonlyArray<ConfigPath> = [],
): Array<{ layer: ConfigLayer; doc: Record<string, unknown> }> {
  return LAYERS.clearedAbove(asView(view), layer, next, written);
}

/**
 * What `path` would be if `layer` said nothing, and where that comes from — the weaker layers' value,
 * or the shipped default (`undefined` for a key with none, such as a model left to the state).
 */
export function inheritedValue(view: ConfigView, path: ConfigPath, layer: ConfigLayer): { value: unknown; from: ConfigSource } {
  return LAYERS.inheritedValue(asView(view), path, layer);
}
