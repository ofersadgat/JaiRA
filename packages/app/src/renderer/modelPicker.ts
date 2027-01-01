/**
 * What the model picker WORKS OUT: what each route offers, by family and version, the pins, what Find
 * finds, and where the single column's path stands. The picker itself is
 * `packages/universal/src/components/chat/ModelPicker.tsx`.
 *
 * What a model is called, its family and its version are the library's (`naming`, on each row of the
 * catalog), as its price and its levels are: nothing here knows a model by name. The routes do not share an
 * id shape — the same model is `claude-cli/claude-opus-5-5`, `anthropic/claude-opus-5-5` and
 * `openrouter/anthropic/claude-opus-5.5` — and it is by those that they are one model by three ways, which
 * is what lets a pick move to another route, a date the CLI does not give be read off the provider's row,
 * and Find list a model once with its routes beside it.
 */
import { MODEL_PIN_LIMIT, type ModelPin } from "@jaira/shared/browser";
import { modalityMatch, tierOf, type PickModel } from "./composerCards";
import { ROUTE_BORROWS } from "./composerModel";

/** A model's name in its parts, and by which way it is asked. */
export interface ModelName {
  route: string;
  /** Whose model it is (`anthropic`, `google`), as the marks are keyed. */
  maker: string;
  /** Its name where no column says its family: `Opus 5.6`, `GPT-6.3 Astra`. */
  short: string;
  family: string;
  /** What is left of the name (`5.5`, `4 Argon`), or `latest` where the id is an alias for the newest. */
  version: string;
  latest: boolean;
  /** Another serving of the same model: `batch`, `tee`, `1m`. */
  variant?: string;
  /** What an alias runs now. */
  runs?: { short: string; version: string };
}

/** A row's name, as the library has it. An engine from before it said one has its id alone. */
function nameOf(m: Pick<PickModel, "id" | "naming">): ModelName {
  const { route, group, leaf } = tierOf(m.id);
  // `~anthropic/claude-opus-latest`: OpenRouter's own aliases, under their maker with a tilde.
  const maker = (group ?? ROUTE_BORROWS[route] ?? route).replace(/^~/, "");
  const { short, family, version, latest, variant, runs } = m.naming ?? { short: leaf, family: leaf, version: leaf, latest: false };
  return { route, maker, short, family, version, latest, ...(variant !== undefined ? { variant } : {}), ...(runs !== undefined ? { runs } : {}) };
}

/** The catalog's row for an id: its own, or its maker's where an agent's CLI is asked for a model its menu does not list. */
function rowOf(id: string, models: readonly PickModel[]): PickModel | undefined {
  const own = models.find((m) => m.id === id);
  if (own !== undefined) return own;
  const { route } = tierOf(id);
  const borrows = ROUTE_BORROWS[route];
  return borrows === undefined ? undefined : models.find((m) => m.id === `${borrows}/${id.slice(route.length + 1)}`);
}

/** What a model is called, by its id. One the catalog has no row for is called by its id. */
export const modelNameOf = (id: string, models: readonly PickModel[]): ModelName => {
  const naming = rowOf(id, models)?.naming;
  return nameOf({ id, ...(naming !== undefined ? { naming } : {}) });
};

/** The same for every way to one model, and for nothing else. */
const modelKeyOf = (n: ModelName): string => [n.maker, n.family, n.version, n.variant ?? ""].join("/").toLowerCase();

const VARIANT_WORDS: Record<string, string> = { "1m": "1M context" };
const versionWords = (n: ModelName): string => (n.variant === undefined ? n.version : `${n.version} · ${VARIANT_WORDS[n.variant] ?? n.variant}`);

/** A model's name on its own, outside a column that already says its family: `Opus 5.6`, `GPT-6.3 Astra`. */
const titleOf = (n: ModelName, id: string): string =>
  tierOf(id).leaf === "default" && ROUTE_BORROWS[n.route] !== undefined ? "Default" : n.variant === undefined ? n.short : `${n.short} · ${VARIANT_WORDS[n.variant] ?? n.variant}`;

export const modelTitleOf = (id: string, models: readonly PickModel[]): string => titleOf(modelNameOf(id, models), id);

// --- the routes ------------------------------------------------------------------------------------------

/** How a route is paid for, which is what tells apart three ways to one model; and the order within each. */
const ROUTE_GROUPS: readonly { title: string; routes: readonly string[] }[] = [
  { title: "Your plans", routes: ["claude-cli", "codex-cli", "claude-code"] },
  { title: "Your keys", routes: ["anthropic", "openai"] },
  { title: "Relay", routes: ["openrouter"] },
  { title: "On this machine", routes: ["local", "embedded"] },
];

/** Every route the machine can reach, plus any a known model names, grouped. A group with none is left out. */
export function routeGroupsOf(routes: readonly string[], models: readonly PickModel[]): { title: string; routes: string[] }[] {
  const all = new Set([...routes, ...models.map((m) => tierOf(m.id).route)].filter((r) => r !== ""));
  const placed = new Set(ROUTE_GROUPS.flatMap((g) => g.routes));
  return [
    ...ROUTE_GROUPS.map((g) => ({ title: g.title, routes: g.routes.filter((r) => all.has(r)) })),
    { title: "Other", routes: [...all].filter((r) => !placed.has(r)).sort() },
  ].filter((g) => g.routes.length > 0);
}

/** A route whose models are spent from a plan rather than paid for by the token. */
export const planRoute = (route: string): boolean => ROUTE_BORROWS[route] !== undefined;

// --- what a route offers ---------------------------------------------------------------------------------

/** One row of the versions. */
export interface PickVersion {
  id: string;
  /** Other ids of this same row on this route (a dated snapshot beside its plain name). */
  twins: string[];
  label: string;
  /** What an alias runs now (`5.5`). */
  now?: string;
  /** It follows the newest rather than naming one. */
  latest?: boolean;
  levels?: string;
  released?: number;
  price?: { input: number; output: number };
}

export interface PickFamily {
  key: string;
  name: string;
  maker: string;
  versions: PickVersion[];
}

export interface PickNeeds {
  input: readonly string[];
  output: readonly string[];
}

/** Every row a route can be asked for, by its own ids: an agent's own menu, then its maker's list by id. */
function rowsOf(route: string, models: readonly PickModel[]): PickModel[] {
  const borrows = ROUTE_BORROWS[route];
  const own = models.filter((m) => tierOf(m.id).route === route && !(borrows !== undefined && tierOf(m.id).leaf === "default"));
  if (borrows === undefined) return own;
  // Re-prefixed, so picking one names the ROUTE the reader chose: `claude-cli/claude-sonnet-5`, not
  // `anthropic/claude-sonnet-5`. The binary runs any of its maker's models by id, not only its menu's.
  return [...own, ...models.filter((m) => tierOf(m.id).route === borrows).map((m) => ({ ...m, id: `${route}/${m.id.slice(borrows.length + 1)}` }))];
}

/**
 * What makes two rows one model: the library's id for it (`canonical`), and its name — which is all an
 * alias's row has, whose id in the library is that of the model it runs.
 */
const samenessOf = (m: PickModel): string[] => {
  const name = nameOf(m);
  return [...(m.canonical !== undefined && m.runs === undefined ? [`= ${m.canonical} ${name.variant ?? ""}`] : []), modelKeyOf(name)];
};

/** When each model came out, by {@link samenessOf}: an agent's rows give no date, and the provider's do. */
function releasesOf(models: readonly PickModel[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of models) {
    if (m.released === undefined) continue;
    for (const key of samenessOf(m)) out.set(key, Math.min(out.get(key) ?? Infinity, m.released));
  }
  return out;
}

const firstNumber = (words: string): number => Number(/\d+(?:\.\d+)?/.exec(words)?.[0] ?? 0);

/** The newest first; the alias that follows it, before it. Anthropic's and OpenAI's by number, which is their order. */
function newestFirst(maker: string): (a: { name: ModelName; row: PickVersion }, b: { name: ModelName; row: PickVersion }) => number {
  const numbered = maker === "anthropic" || maker === "openai";
  return (a, b) => {
    const number = firstNumber(b.name.version) - firstNumber(a.name.version);
    const date = (b.row.released ?? 0) - (a.row.released ?? 0);
    // `latest` leads; a relay's `pro latest`, `flash latest` … have no date to stand by, and go last.
    const rank = (n: ModelName): number => (!n.latest ? 1 : n.version === "latest" ? 0 : 2);
    return rank(a.name) - rank(b.name) || (numbered ? number : date || number) || a.row.label.length - b.row.label.length || a.row.label.localeCompare(b.row.label);
  };
}

/**
 * The families a route offers, each with its versions. `keep` are ids shown whatever they are (the model
 * in force, the pins): a `:batch` or `:tee` copy is otherwise folded away under the plain model it is
 * another serving of, and Find is how to reach it. The family with the newest model comes first.
 */
export function familiesOf(route: string, models: readonly PickModel[], needs: PickNeeds, keep: readonly string[] = []): PickFamily[] {
  const released = releasesOf(models);
  const kept = new Set(keep);
  const rows = rowsOf(route, models).filter((m) => modalityMatch(m, needs));
  const plain = new Set(rows.map(nameOf).filter((n) => n.variant === undefined).map(modelKeyOf));
  const byKey = new Map<string, { name: ModelName; row: PickVersion }>();
  for (const m of rows) {
    const name = nameOf(m);
    if (route === "openrouter" && name.variant !== undefined && !kept.has(m.id) && plain.has(modelKeyOf({ ...name, variant: undefined } as unknown as ModelName))) continue;
    const key = modelKeyOf(name);
    const had = byKey.get(key);
    if (had !== undefined) {
      // The first is the route's own spelling; what only the other says (a price, a date) is taken from it.
      if (m.id !== had.row.id) had.row.twins.push(m.id);
      had.row.released ??= m.released;
      continue;
    }
    const at = m.released ?? samenessOf(m).map((each) => released.get(each)).find((each) => each !== undefined);
    const now = name.runs?.version;
    byKey.set(key, {
      name,
      row: { id: m.id, twins: [], label: versionWords(name), ...(name.latest ? { latest: true } : {}), ...(now !== undefined ? { now } : {}), ...(m.levels !== undefined ? { levels: m.levels } : {}), ...(at !== undefined && !name.latest ? { released: at } : {}), ...(m.price !== undefined ? { price: m.price } : {}) },
    });
  }
  const families = new Map<string, { name: string; maker: string; rows: { name: ModelName; row: PickVersion }[] }>();
  for (const entry of byKey.values()) {
    const key = `${entry.name.maker}/${entry.name.family}`.toLowerCase();
    const family = families.get(key) ?? { name: entry.name.family, maker: entry.name.maker, rows: [] };
    family.rows.push(entry);
    families.set(key, family);
  }
  // As its newest is written: a retired one nobody names any more has only its id's spelling.
  for (const f of families.values()) {
    f.rows.sort(newestFirst(f.maker));
    f.name = (f.rows.find((r) => !r.name.latest) ?? f.rows[0]!).name.family;
  }
  const names = [...families.values()].map((f) => f.name);
  const listed = [...families.entries()]
    .map(([key, f]) => ({
      key,
      // Two makers with a family of one name (a DeepSeek another lab tuned): the second says whose.
      name: names.filter((n) => n === f.name).length > 1 && !f.maker.startsWith(f.name.toLowerCase()) ? `${f.name} · ${f.maker}` : f.name,
      maker: f.maker,
      versions: f.rows.map((r) => r.row),
      newest: Math.max(...f.rows.map((r) => r.row.released ?? 0)),
    }))
    .sort((a, b) => b.newest - a.newest || a.name.localeCompare(b.name))
    .map(({ newest: _, ...family }) => family);
  // Nothing is known of what the CLI would pick, so it is not offered while something is asked of the model.
  return planRoute(route) && needs.input.length + needs.output.length === 0 ? [defaultFamily(route, models), ...listed] : listed;
}

/** The key of {@link familiesOf}'s first family on an agent's route: whatever its CLI picks. */
export const DEFAULT_FAMILY = "default";

/** An agent's `default`: whatever its CLI picks, with the levels and the model the CLI says that is. */
function defaultFamily(route: string, models: readonly PickModel[]): PickFamily {
  const id = `${route}/default`;
  const row = models.find((m) => m.id === id);
  const now = row?.naming?.runs?.short;
  // The route's own name alone is the same choice, as a state may write it.
  return { key: DEFAULT_FAMILY, name: "Default", maker: route, versions: [{ id, twins: [route], label: "default", ...(now !== undefined ? { now } : {}), ...(row?.levels !== undefined ? { levels: row.levels } : {}) }] };
}

/** Whether a row is the model in force, under any of the ids it goes by on its route. */
export const inForce = (row: Pick<PickVersion, "id" | "twins">, current: string): boolean => row.id === current || row.twins.includes(current);

/** What pressing a family picks: its newest version by name, so what was picked does not change under the person. */
export const newestOf = (family: PickFamily): PickVersion | undefined => family.versions.find((v) => v.latest !== true) ?? family.versions[0];

/** The family the model in force is in, on the route shown. */
export const familyInForce = (families: readonly PickFamily[], current: string): PickFamily | undefined => families.find((f) => f.versions.some((v) => inForce(v, current)));

/**
 * The same model on another route, when that route has it.
 *
 * "The same model somewhere else" is the common move — a subscription runs out, a provider is down. It is
 * a LOOKUP, not string surgery: splicing a prefix turned `openrouter/openai/gpt-5` into
 * `anthropic/openai/gpt-5`, an id no route serves. A re-point lands on a real row or says it cannot, and
 * the picker then only shows the route.
 */
export function repoint(route: string, model: string, models: readonly PickModel[]): string | undefined {
  if (tierOf(model).leaf === "") return undefined;
  const rows = rowsOf(route, models);
  // As its own route knows it: that row says which model it is. One no list has is read from its id.
  const same = samenessOf(rowsOf(tierOf(model).route, models).find((m) => m.id === model) ?? { id: model, input: [], output: [] });
  return (rows.find((m) => m.id === model) ?? same.map((key) => rows.find((m) => samenessOf(m).includes(key))).find((m) => m !== undefined))?.id;
}

/**
 * The thinking levels a model takes, as the library's catalog has them — its own row's, else the same
 * model's on the route it borrows from; empty where it takes none, `undefined` where nobody says.
 */
export function effortsOf(id: string, models: readonly PickModel[]): readonly string[] | undefined {
  const { route } = tierOf(id);
  return [...models.filter((m) => m.id === id), ...rowsOf(route, models).filter((m) => m.id === id)].find((m) => m.efforts !== undefined)?.efforts;
}

// --- the words on a row ----------------------------------------------------------------------------------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const money = (n: number): string => `$${n >= 100 ? Math.round(n) : Number(n.toFixed(2))}`;

/** Under a version: what an alias runs now, else when it came out; then the levels an agent gives it. */
export function versionHintOf(row: Pick<PickVersion, "now" | "released" | "levels">): string {
  const at = row.released !== undefined ? new Date(row.released * 1000) : undefined;
  const when = row.now !== undefined ? `now ${row.now}` : at !== undefined ? `${MONTHS[at.getUTCMonth()]} ${at.getUTCFullYear()}` : undefined;
  return [when, row.levels].filter((w) => w !== undefined).join(" · ");
}

/** What a version costs: nothing more on a plan, else its price in and out. */
export function versionCostOf(route: string, price: PickVersion["price"]): { text: string; title: string } | undefined {
  if (planRoute(route)) return { text: "your plan", title: "Uses your subscription, not an API key" };
  if (price === undefined) return undefined;
  if (price.input === 0 && price.output === 0) return { text: "free", title: "No charge per token" };
  return { text: `${money(price.input)} / ${money(price.output)}`, title: `${money(price.input)} per million tokens in, ${money(price.output)} out` };
}

// --- Find ------------------------------------------------------------------------------------------------

export interface ModelHit {
  key: string;
  title: string;
  maker: string;
  ways: { route: string; id: string }[];
}

/** How many models Find lists. */
export const HIT_LIMIT = 40;

/**
 * The models a few words name, each once with every route to it. Every word has to be in the model's name,
 * its id, its maker or one of its routes, in any order and case. A `:batch` or `:tee` copy is listed only
 * when its own word is asked for.
 */
export function findModels(query: string, routes: readonly string[], models: readonly PickModel[], needs: PickNeeds): ModelHit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const released = releasesOf(models);
  const hits = new Map<string, ModelHit & { said: string; at: number; variant: string | undefined; latest: boolean }>();
  for (const route of routeGroupsOf(routes, models).flatMap((g) => g.routes)) {
    for (const m of rowsOf(route, models)) {
      if (!modalityMatch(m, needs)) continue;
      const name = nameOf(m);
      const key = modelKeyOf(name);
      const hit = hits.get(key) ?? { key, title: titleOf(name, m.id), maker: name.maker, ways: [], said: "", at: released.get(key) ?? 0, variant: name.variant, latest: name.latest };
      if (!hit.ways.some((w) => w.route === route)) hit.ways.push({ route, id: m.id });
      hit.said += ` ${hit.title} ${m.id} ${route}`.toLowerCase();
      hits.set(key, hit);
    }
  }
  return [...hits.values()]
    .filter((h) => words.every((w) => h.said.includes(w)))
    .filter((h) => h.variant === undefined || h.variant === "1m" || words.some((w) => h.variant!.startsWith(w)))
    .map((h) => ({ h, starts: h.title.toLowerCase().startsWith(words[0]!) }))
    .sort((a, b) => Number(b.starts) - Number(a.starts) || Number(b.h.latest) - Number(a.h.latest) || b.h.at - a.h.at || a.h.title.localeCompare(b.h.title))
    .slice(0, HIT_LIMIT)
    .map(({ h }) => ({ key: h.key, title: h.title, maker: h.maker, ways: h.ways }));
}

// --- the pins --------------------------------------------------------------------------------------------

export interface PinRow extends ModelPin {
  title: string;
  route: string;
  maker: string;
  /** The model in force, at the level in force. */
  on: boolean;
}

/** The pins as they are drawn: those whose route this machine can reach. One it cannot is kept, not shown. */
export function pinRowsOf(pins: readonly ModelPin[], routes: readonly string[], models: readonly PickModel[], current: string, effort: string | undefined): PinRow[] {
  const reach = new Set(routeGroupsOf(routes, models).flatMap((g) => g.routes));
  return pins
    .map((pin) => {
      const name = modelNameOf(pin.model, models);
      return { ...pin, title: titleOf(name, pin.model), route: name.route, maker: name.maker, on: pin.model === current && (pin.effort === undefined || pin.effort === effort) };
    })
    .filter((pin) => reach.has(pin.route));
}

/** A pin's second line, and what tells apart two pins of one name. */
export const pinWordsOf = (pin: Pick<PinRow, "route" | "effort">): string => (pin.effort === undefined ? pin.route : `${pin.route} · ${pin.effort}`);

/** A model pinned at a level, or unpinned: one pin to a model on a route. Full, the oldest goes. */
export function withPinToggled(pins: readonly ModelPin[], pin: ModelPin): ModelPin[] {
  if (pins.some((p) => p.model === pin.model)) return pins.filter((p) => p.model !== pin.model);
  return [...pins, pin].slice(-MODEL_PIN_LIMIT);
}

// --- one column or three ---------------------------------------------------------------------------------

/**
 * Room for the three columns: the composer this wide, in a window this wide. Less, and there is one with a
 * path. The card may stand past its composer's edge, so it is not the columns' own width: a conversation
 * beside its open side panel in a 1280 window has 518, and gets the three; a side panel's own does not.
 */
export const WIDE_ROOM = 480;
export const WIDE_WINDOW = 780;

export const pickerWide = (phone: boolean, composer: number, window: number): boolean => !phone && composer >= WIDE_ROOM && window >= WIDE_WINDOW;

/**
 * Where the single column stands: the pins and routes, one route's families, or one family's versions —
 * and, where several models are asked (decision 0040), the list of them and one's thinking levels.
 */
export type PickerAt = { at: "asking" } | { at: "thinking" } | { at: "routes" } | { at: "families"; route: string } | { at: "versions"; route: string; family: string };

/** What the lists are for, where a model is one of several: how many are asked, and the one being changed (none: one is being added). */
export interface PickerAsked {
  count: number;
  name: string | undefined;
}

/** What a pick will do, as the picker is headed. */
export const pickerTitle = (asked: PickerAsked | undefined): string => (asked === undefined ? "Model" : asked.name === undefined ? "Add a model" : asked.count > 1 ? `Change ${asked.name}` : "Model");

/** The path to where it stands, each step with where pressing it goes; the last is where it is. */
export function pickerPath(at: PickerAt, familyName: string | undefined, asked?: PickerAsked): { label: string; to: PickerAt }[] {
  if (at.at === "asking" || at.at === "thinking") {
    const list = { label: `Asking ${asked?.count ?? 1}`, to: { at: "asking" } as const };
    return at.at === "asking" ? [list] : [list, { label: `${asked?.name ?? "Model"} thinking`, to: at }];
  }
  const path: { label: string; to: PickerAt }[] = [{ label: pickerTitle(asked), to: { at: "routes" } }];
  if (at.at !== "routes") path.push({ label: at.route, to: { at: "families", route: at.route } });
  if (at.at === "versions") path.push({ label: familyName ?? at.family, to: at });
  return path;
}

/** One step back, or nowhere from the first — which, of several models, is the list of them. */
export function pickerBack(at: PickerAt, asked?: PickerAsked): PickerAt | undefined {
  if (at.at === "thinking") return { at: "asking" };
  if (at.at === "routes" && asked !== undefined && asked.count > 1) return { at: "asking" };
  if (at.at === "versions") return { at: "families", route: at.route };
  return at.at === "families" ? { at: "routes" } : undefined;
}
