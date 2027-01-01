/**
 * What Settings → Models hands the framework's Families and Aliases (`@mist-weaver-framework/settings-ui/names`,
 * decision 0041), as pure functions over the configuration, the last availability check and the catalog.
 * What a name comes to is never worked out here: the engine is asked (`names:resolve`).
 */
import type { SpeechConfig } from "@declarative-ai/llm/engines";
import { withSpeech, type Names, type NamesConfig } from "@declarative-ai/llm/names";
import { speechStanding, typeOfIn, type ModelOption, type NameChanges, type Standing } from "@mist-weaver-framework/settings-ui/names/model";
import {
  CONFIG_LAYERS,
  EXECUTOR_TITLES,
  modelAvailabilityIn,
  routeHealthOf,
  servingRoutes,
  type AvailabilitySnapshot,
  type CatalogStatusView,
  type ConfigLayer,
  type ConfigView,
  type JairaPromptNode,
} from "@jaira/shared/browser";
import { SOURCE_BRAND } from "./catalogModel";
import { modelsBlock, MODEL_ROUTES, type ModelPatch } from "./modelsConfig";

/** The names one settings document states. */
export function namesBlockOf(doc: unknown): NamesConfig {
  const block = (key: "aliases" | "families"): object => {
    const value = modelsBlock(doc)?.[key];
    return value !== null && typeof value === "object" && !Array.isArray(value) ? { [key]: value } : {};
  };
  return { ...block("aliases"), ...block("families") };
}

/** Every name a merged document states, for a model field's suggestions. */
export function nameSuggestions(effective: unknown): string[] {
  const { aliases, families } = namesBlockOf(effective);
  return [...Object.keys(families ?? {}), ...Object.keys(aliases ?? {})];
}

/** What a route is called: an agent's name, a provider's. */
export const routeTitle = (route: string): string => EXECUTOR_TITLES[route] ?? MODEL_ROUTES.find((one) => one.key === route)?.label ?? route;

const routesOf = (snapshot: AvailabilitySnapshot): Record<string, JairaPromptNode> => {
  const node = snapshot.configured?.prompt as { routes?: Record<string, JairaPromptNode> } | undefined;
  return node?.routes ?? {};
};

/** Whether what an alias asks can answer here, by the last check. Nothing before the first one. */
export function standingOf(snapshot: AvailabilitySnapshot): (written: string) => Standing | undefined {
  const node = snapshot.configured?.prompt as JairaPromptNode | undefined;
  if (snapshot.checkedAt === 0 || node === undefined) return () => undefined;
  const health = routeHealthOf(snapshot);
  return (written) => {
    const answer = modelAvailabilityIn(node, written, health);
    return answer.available ? { through: routeTitle(answer.route) } : { warn: answer.why };
  };
}

/** Every route here that serves a model. */
export function routesForOf(snapshot: AvailabilitySnapshot): (model: string) => Array<{ route: string; label: string }> {
  const routes = routesOf(snapshot);
  return (model) => (model.includes("/") ? [] : servingRoutes(routes, model).map((route) => ({ route, label: routeTitle(route) })));
}

/**
 * The models to choose from: what the routes here serve of the catalog's, newest first, under what would
 * answer them, and a local server's own. One nothing here serves is left out: its id can still be typed.
 */
export function modelOptionsOf(snapshot: AvailabilitySnapshot, catalog: CatalogStatusView | null): ModelOption[] {
  const standing = standingOf(snapshot);
  const unchecked = snapshot.checkedAt === 0;
  const native = (catalog?.modelIds ?? []).flatMap((id): ModelOption[] => {
    const at = standing(id);
    return unchecked ? [{ id, group: "Models" }] : at !== undefined && "through" in at ? [{ id, group: at.through }] : [];
  });
  const own = (catalog?.sources ?? []).flatMap((source) => {
    const route = SOURCE_BRAND[source.name];
    if (route !== "local" && route !== "embedded") return [];
    return source.models.filter((model) => model.hidden !== true).map((model): ModelOption => ({ id: model.id.startsWith(`${route}/`) ? model.id : `${route}/${model.id}`, group: routeTitle(route) }));
  });
  const pictures = (catalog?.pictureModels ?? []).flatMap((model): ModelOption[] => {
    const at = standing(model.id);
    const option = (group: string): ModelOption => ({ id: model.id, group, types: model.types, ...(model.price !== undefined ? { note: model.price } : {}) });
    return unchecked ? [option("Pictures")] : at !== undefined && "through" in at ? [option(at.through)] : [];
  });
  return [...new Map([...native, ...pictures, ...own].map((one) => [one.id, one])).values()];
}

/** The speech models served here, by name. */
export const speechHere = (config: ConfigView): SpeechConfig => (modelsBlock(config.effective)?.["speech"] ?? {}) as SpeechConfig;

/** {@link standingOf}, a speech model's first: no route of the prompt tree serves one. */
export function standingHere(snapshot: AvailabilitySnapshot, speech: SpeechConfig): (written: string) => Standing | undefined {
  const other = standingOf(snapshot);
  return (written) => speechStanding(written, speech) ?? other(written);
}

/** Every name in effect, with the routes and models they may ask. */
export function namesHere(config: ConfigView, snapshot: AvailabilitySnapshot, models: readonly ModelOption[]): Names {
  const routes = [...new Set([...MODEL_ROUTES.map((one) => one.key), ...Object.keys(routesOf(snapshot)), ...snapshot.executors.map((one) => one.name)])];
  return withSpeech({ ...namesBlockOf(config.effective), routes, models: models.map((one) => one.id), typeOf: typeOfIn(models) }, speechHere(config));
}

/** What the layers other than `layer` state, whoever wrote them: whether a name is still there without it. */
export function othersOf(config: ConfigView, layer: ConfigLayer): NamesConfig {
  const docs = CONFIG_LAYERS.filter((one) => one !== layer).map((one) => namesBlockOf(config[one]));
  return { aliases: Object.assign({}, ...docs.map((doc) => doc.aliases)) as never, families: Object.assign({}, ...docs.map((doc) => doc.families)) as never };
}

/** What to say where a name asks for a picture and nothing here makes one. */
export const NO_PICTURES = {
  image: "Nothing here makes pictures yet: that needs an OpenRouter or OpenAI key, under Sources.",
  image_edit: "Nothing here edits pictures yet: that needs an OpenRouter or OpenAI key, under Sources.",
};

/** A change as paths under `models`, for `saveModels`. */
export function namesPatch(changes: NameChanges): ModelPatch {
  const under = (block: "aliases" | "families"): Array<[string, unknown]> => Object.entries(changes[block] ?? {}).map(([name, doc]) => [`${block}.${name}`, doc]);
  return Object.fromEntries([...under("aliases"), ...under("families")]);
}
