/**
 * Settings → Models → Sources and Library: each place models come from, as a row, over the catalog's own
 * (`catalogModel.ts`), and what each route serves of them. Pure; drawn by `SourceRows.tsx`.
 */
import type { CatalogSourceView, CatalogStatusView } from "@jaira/shared/browser";
import { catalogRowOf, SOURCE_BRAND } from "./catalogModel";
import { routeTitle } from "./namesModel";

/** What sets a source up: a key or an address here, or the agent under Connections. */
export type SourceSetUp = "key" | "address" | "weights" | "agent";

export interface CatalogSource {
  key: string;
  /** The route its models are asked through. */
  route: string;
  name: string;
  version: string | undefined;
  state: "ready" | "off" | "failed";
  says: string;
  fix: string | undefined;
  count: string | undefined;
  models: Array<{ id: string; note?: string; hidden?: boolean }>;
  setUp: SourceSetUp;
  /** The button of its closed row. */
  action: string | undefined;
}

const SET_UP: Readonly<Record<string, SourceSetUp>> = { openrouter: "key", anthropic: "key", openai: "key", local: "address", embedded: "weights" };
/** The button where it is set up already, and where it is not. */
const ACTIONS: Readonly<Record<SourceSetUp, readonly [ready: string | undefined, off: string]>> = { key: ["Key…", "Add a key"], address: ["Address…", "Set its address…"], weights: ["Files…", "Name its files…"], agent: [undefined, "Set it up"] };
const PICTURES = "openrouter-pictures";
/** Filled from OpenRouter's answer, so it is asked, and fails, with it. Its pictures are asked apart, and said only when that fails. */
const WITHIN_ANOTHER = new Set(["openrouter-native-mirrors", PICTURES]);

const countOf = (source: CatalogSourceView): string | undefined => {
  const n = source.models.length > 0 ? source.models.length : (source.fetched ?? 0);
  if (n === 0) return undefined;
  const words = n === 1 ? "1 model" : `${n} models`;
  return source.state === "failed" ? `${words}, kept` : words;
};

/** The catalog's sources as rows; `keyed`: the routes that have a key, whatever their list of models needs. */
export function catalogSourcesOf(view: CatalogStatusView | null, now: number, keyed: (route: string) => boolean): CatalogSource[] {
  const rows = (view?.sources ?? [])
    .filter((source) => !WITHIN_ANOTHER.has(source.name) || (source.name === PICTURES && source.state === "failed"))
    .map((source): CatalogSource => {
      const route = SOURCE_BRAND[source.name] ?? source.name;
      const setUp = SET_UP[route] ?? "agent";
      const { state, say } = catalogRowOf(source, now);
      const ready = setUp === "key" ? keyed(route) : source.state === "ok" || source.state === "failed";
      const [there, not] = ACTIONS[setUp];
      const says = say.replace(/^ — /, "");
      return {
        key: source.name,
        route,
        name: routeTitle(route),
        version: source.version,
        state: state === "available" ? "ready" : state === "unavailable" ? "failed" : "off",
        // A list anyone may read says nothing of whether its models can be asked.
        says: setUp === "key" && !ready && source.state === "ok" ? `${says} · none can be asked without a key` : source.state === "not configured" ? `not set up: ${says}` : says,
        fix: source.fix,
        count: countOf(source),
        models: source.models.map((model) => ({ id: model.id, ...(model.alias !== undefined || model.levels !== undefined ? { note: (model.alias ?? model.levels)! } : {}), ...(model.hidden === true ? { hidden: true } : {}) })),
        setUp,
        action: ready ? there : not,
      };
    });
  if (view === null) return rows;
  // OpenAI says what it serves to a key only, and not what any of it takes or costs: OpenRouter's list has that.
  const keyedHere = keyed("openai");
  const openai: CatalogSource = {
    key: "openai",
    route: "openai",
    name: routeTitle("openai"),
    version: undefined,
    state: keyedHere ? "ready" : "off",
    says: keyedHere ? "its models are read from OpenRouter's list" : "not set up: no OpenAI key is set",
    fix: undefined,
    count: undefined,
    models: [],
    setUp: "key",
    action: ACTIONS.key[keyedHere ? 0 : 1],
  };
  const after = rows.findIndex((row) => row.route === "anthropic") + 1;
  return [...rows.slice(0, after || rows.length), openai, ...rows.slice(after || rows.length)];
}

/** What each route can be asked for, for the library: a source whose route has nothing set up is left out, and this machine's own, which the library has by itself. */
export function routesServed(view: CatalogStatusView | null, can: (route: string) => boolean): Array<{ route: string; label: string; models: RouteModel[] }> {
  const pictures = new Map<string, RouteModel[]>();
  for (const { id, types, price } of view?.pictureModels ?? []) {
    const [route = ""] = id.split("/", 1);
    pictures.set(route, [...(pictures.get(route) ?? []), { id, name: id.slice(route.length + 1), types: [...new Set(types.map((type) => (type === "text" ? type : "image")))], ...(price !== undefined ? { price } : {}) }]);
  }
  const listed = (view?.sources ?? []).flatMap((source) => {
    const route = SOURCE_BRAND[source.name] ?? source.name;
    if (WITHIN_ANOTHER.has(source.name) || route === "local" || source.models.length === 0 || !can(route)) return [];
    const models = source.models
      .filter((model) => model.hidden !== true)
      .map((model) => ({ id: `${route}/${model.id}`, name: model.id, ...(model.price !== undefined ? { price: model.price } : {}) }));
    if (models.length === 0) return [];
    // One that writes too is in both lists, and is said once, with everything it does.
    const makes = pictures.get(route) ?? [];
    pictures.delete(route);
    return [{ route, label: routeTitle(route), models: [...models.filter((model) => !makes.some((one) => one.id === model.id)), ...makes] }];
  });
  return [...listed, ...[...pictures].filter(([route]) => can(route)).map(([route, models]) => ({ route, label: routeTitle(route), models }))];
}

/** A model a route serves: what it does, when that is more than answering with words. */
type RouteModel = { id: string; name: string; price?: string; types?: Array<"text" | "image"> };
