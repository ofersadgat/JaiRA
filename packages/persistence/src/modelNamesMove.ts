/**
 * Presets became aliases and families (2026-12-31, decision 0041). By the no-back-compat rule nothing reads
 * `models.presets` or the default executor's own call settings any more: this rewrites each settings file
 * that says them, once, and keeps what it said beside the file.
 *
 *  - `models.presets.<name>`: one model is an alias of that name; candidates are a family that keeps the name,
 *    so a frozen workflow's `configRef` still finds it.
 *  - `executors.default.prompt.defaults`, what a state naming nothing was filled in with: the alias
 *    `everyday`, which the family `text` asks.
 *  - `models.speech.transcribe` and `.speak`, one server for each task (2027-01-01): the server under its model's
 *    name, an alias that says its voice, and the family of that task.
 *  - a model stated on one of the default executor's routes answered a state naming nothing before anything
 *    else did. It stays on its route, and `text` asks it first. Once: the kept file says it was done.
 *
 * A preset called what a route is (`local`) is renamed, here and where the judge names it: `local/qwen` would
 * ask it. A move that would leave settings that don't load is not made.
 *
 * A layer is read over the ones under it, since a preset may state settings only, for a model set below. What
 * each comes to is `movedNames` (`@declarative-ai/llm/names`).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { SPEECH_ROUTE, movedName, movedNames, movedSpeech, namesOver, parseNames, saysOldSpeech, type NamesConfig, type OldNames } from "@declarative-ai/llm/names";
import { MODEL_ROUTE_KEYS } from "@jaira/shared";
import { createLogger } from "@declarative-ai/log";

const log = createLogger("jaira.persistence.model-names-move");

type Doc = Record<string, unknown>;
const isDoc = (value: unknown): value is Doc => value !== null && typeof value === "object" && !Array.isArray(value);
const at = (doc: unknown, ...path: string[]): unknown => path.reduce<unknown>((found, key) => (isDoc(found) ? found[key] : undefined), doc);
const blockAt = (doc: unknown, ...path: string[]): Doc | undefined => {
  const found = at(doc, ...path);
  return isDoc(found) ? found : undefined;
};

const DEFAULTS = ["executors", "default", "prompt", "defaults"] as const;
const ROUTES = ["executors", "default", "prompt", "routes"] as const;

/** `settings.json` → `settings.before-names.json`. */
export const keptFileOf = (file: string): string => file.replace(/(\.json)?$/, ".before-names.json");

function readDoc(file: string): Doc | undefined {
  try {
    const doc: unknown = JSON.parse(readFileSync(file, "utf8"));
    return isDoc(doc) ? doc : undefined;
  } catch {
    return undefined; // No file, or one the reader of the layer will refuse in its own words.
  }
}

/** Take `path` out of a document, and each block that leaves empty. */
function taken(doc: Doc, path: readonly string[]): Doc {
  const [key, ...rest] = path as [string, ...string[]];
  const { [key]: held, ...others } = doc;
  if (rest.length === 0 || !isDoc(held)) return rest.length === 0 ? others : doc;
  const left = taken(held, rest);
  return Object.keys(left).length === 0 ? others : { ...doc, [key]: left };
}

const namesOf = (doc: Doc | undefined): NamesConfig => ({
  ...(blockAt(doc, "models", "aliases") !== undefined ? { aliases: blockAt(doc, "models", "aliases") as never } : {}),
  ...(blockAt(doc, "models", "families") !== undefined ? { families: blockAt(doc, "models", "families") as never } : {}),
});

/** One layer's document with its presets and its speech said as names, and what was taken out of it. Undefined when it had none. */
export function movedSettings(doc: Doc, under: NamesConfig, before: boolean, reserved: readonly string[] = []): { doc: Doc; kept: Doc } | undefined {
  const presets = blockAt(doc, "models", "presets");
  const defaults = blockAt(doc, ...DEFAULTS);
  const speech = at(doc, "models", "speech");
  const spoken = saysOldSpeech(speech) ? speech : undefined;
  const first = before
    ? []
    : Object.entries(blockAt(doc, ...ROUTES) ?? {}).flatMap(([route, node]) => {
        const model = at(node, "model");
        return typeof model === "string" && model !== "" ? [`${route}/${model}`] : [];
      });
  if (presets === undefined && defaults === undefined && first.length === 0 && spoken === undefined) return undefined;
  const old: OldNames = { ...(presets !== undefined ? { presets: presets as never } : {}), ...(defaults !== undefined ? { defaults } : {}), first, reserved };
  const moved = movedNames(old, namesOf(doc), under);
  const voices = spoken === undefined ? undefined : movedSpeech(spoken, moved, under, reserved);
  const { aliases, families } = voices ?? moved;
  const judge = at(doc, "functions", "smart", "model");
  const renamed = typeof judge === "string" && presets !== undefined && Object.hasOwn(presets, judge) ? movedName(judge, reserved) : judge;
  const said: Doc = renamed === judge ? doc : { ...doc, functions: { ...blockAt(doc, "functions"), smart: { ...blockAt(doc, "functions", "smart"), model: renamed } } };
  const left = taken(taken(said, ["models", "presets"]), DEFAULTS);
  const models = { ...blockAt(left, "models"), ...(Object.keys(aliases).length > 0 ? { aliases } : {}), ...(Object.keys(families).length > 0 ? { families } : {}), ...(voices !== undefined ? { speech: voices.speech } : {}) };
  return {
    doc: Object.keys(models).length > 0 ? { ...left, models } : left,
    kept: {
      ...(presets !== undefined || spoken !== undefined ? { models: { ...(presets !== undefined ? { presets } : {}), ...(spoken !== undefined ? { speech: spoken } : {}) } } : {}),
      ...(defaults !== undefined ? { executors: { default: { prompt: { defaults } } } } : {}),
    },
  };
}

/** The routes a layer adds: its own executors, and the agents it names. */
function routesIn(doc: Doc | undefined): string[] {
  const agents = at(doc, "agents", "genericCli");
  const named = Array.isArray(agents) ? agents.map((one) => at(one, "name")).filter((name): name is string => typeof name === "string") : [];
  return [...Object.keys(blockAt(doc, "executors") ?? {}), ...named];
}

/**
 * Move the settings files of one root. `layers` is the whole stack its files are read in, weakest first;
 * only the files in `own` are written. A file that can't be written is left, and said so.
 */
export function movePresetsToNames(layers: readonly string[], own: readonly string[]): void {
  let under: NamesConfig = {};
  const files = [...new Set(layers)];
  const reserved = [...new Set([...MODEL_ROUTE_KEYS, SPEECH_ROUTE, ...files.flatMap((file) => routesIn(readDoc(file)))])];
  for (const file of files) {
    const doc = readDoc(file);
    if (doc === undefined) continue;
    const moved = own.includes(file) ? movedSettings(doc, under, existsSync(keptFileOf(file)), reserved) : undefined;
    if (moved !== undefined) {
      try {
        parseNames(namesOver(under, namesOf(moved.doc)));
        // What it said first: a move cut short then starts again from the same file.
        const kept = keptFileOf(file);
        const was = existsSync(kept) ? readDoc(kept) : {};
        // A file kept before this one's speech was moved takes that in; what it says already stays.
        const { speech } = (moved.kept["models"] ?? {}) as { speech?: unknown };
        const keeps = was === undefined ? undefined : Object.keys(was).length === 0 ? moved.kept : speech !== undefined && at(was, "models", "speech") === undefined ? { ...was, models: { ...blockAt(was, "models"), speech } } : undefined;
        if (keeps !== undefined) writeFileSync(kept, `${JSON.stringify(keeps, null, 2)}\n`, "utf8");
        writeFileSync(file, `${JSON.stringify(moved.doc, null, 2)}\n`, "utf8");
        log.info("presets and speech moved to aliases and families", { file, kept });
      } catch (error) {
        log.warn("presets and speech could not be moved to aliases and families", { file, error: error instanceof Error ? error.message : String(error) });
      }
    }
    under = namesOver(under, namesOf(moved?.doc ?? doc));
  }
}
