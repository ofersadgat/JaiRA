/**
 * The @s a chat message starts with, as the composer works them out (decision 0041 §6): what its menu
 * lists, which name nothing has, what a chip changed meanwhile leaves, and the line where a conversation
 * moved. What the @s DO is the engine's answer (`chat:asked`), not worked out here.
 */
import type { JsonValue } from "@declarative-ai/json";
import { SPEECH_ROUTE, countedMentions, splitField, type AliasDoc, type Mention, type Names } from "@declarative-ai/llm/names";
import type { ChatNamesView, ChatRunInput, ChatRunView, ChatSettings, NamedModelView, SaidPicture } from "@jaira/shared/browser";

export const namesOfView = (view: ChatNamesView): Names => ({
  ...(view.aliases !== undefined ? { aliases: view.aliases } : {}),
  ...(view.families !== undefined ? { families: view.families } : {}),
  ...(view.counts !== undefined ? { counts: view.counts } : {}),
  permissionSets: view.permissionSets,
  routes: view.routes,
  models: view.models,
  ...(view.workflows !== undefined ? { workflows: view.workflows.map((one) => one.id) } : {}),
});

/** The @s of a draft that count. */
export interface Leading {
  /** What the engine is asked about: the @s alone, so it is asked again only when they change. */
  head: string;
  /** The draft without those it starts with. */
  rest: string;
  /** And with those further in left as words, without their @: what stays when a chip has the last word. */
  words: string;
  /** One that is nearly a name, or is laid over one: `from` and `to` are its place in the draft. */
  unknown?: { name: string; near?: string; from: number; to: number };
}

/** A word a name could be: a path or a file has a dot, and is a file's. */
const WORD = /^[A-Za-z][\w-]*$/;

export function leadingOf(draft: string, names: Names): Leading | undefined {
  const { mentions, rest } = countedMentions(draft, names);
  if (mentions.length === 0) return undefined;
  const wrong = mentions.find((mention) => "unknown" in mention);
  if (wrong === undefined) return { head: `${mentions.map((mention) => `@${mention.written}`).join(" ")} `, rest, words: unaddressed(draft, mentions, rest) };
  if (!("unknown" in wrong)) return undefined;
  const { unknown: name, near, written, from, to } = wrong;
  const at = `/${written}/`.indexOf(`/${name}/`);
  // Still being typed while nothing follows it. Alone and like no name, it is a file, or only words.
  if (to === draft.length || !WORD.test(name) || (at === 0 && near === undefined)) return undefined;
  const starts = from + 1 + at;
  return { head: "", rest: draft, words: draft, unknown: { name, ...(near !== undefined ? { near } : {}), from: starts, to: starts + name.length } };
}

/** What is left of `draft` once nobody is asked by it: `rest`, each @ further in gone from before its name. */
function unaddressed(draft: string, mentions: readonly { from: number }[], rest: string): string {
  const start = draft.length - rest.length;
  return mentions.filter(({ from }) => from >= start).reduceRight((text, { from }) => text.slice(0, from - start) + text.slice(from - start + 1), rest);
}

/** The draft with the name it nearly says. */
export const withNear = (draft: string, unknown: { near?: string; from: number; to: number }): string => `${draft.slice(0, unknown.from)}${unknown.near ?? ""}${draft.slice(unknown.to)}`;

// --- the menu -----------------------------------------------------------------------------------------

export interface NameRow {
  /** What the @ says once it is picked, without the `@`. */
  says: string;
  name: string;
  words: string;
}
export interface NameGroup {
  heading: string;
  rows: NameRow[];
}

const FIELDS: Readonly<Record<string, string>> = { system: "instructions", prompt: "message", reasoning: "thinking", permissions: "permissions", tools: "tools", outputSchema: "answer's shape" };
const fieldWords = (doc: AliasDoc): string => Object.keys(doc.set ?? {}).map((field) => FIELDS[field] ?? "limits").filter((word, at, all) => all.indexOf(word) === at).join(", ");

const comesTo = (now: NamedModelView | undefined): string => (now === undefined ? "" : now.refused !== undefined ? now.refused : now.workflow !== undefined ? `runs ${now.workflow}` : [now.model?.slice((now.route?.length ?? -1) + 1), now.effort].filter((word) => word !== undefined && word !== "").join(", "));

/** The newest first, as their own names count: `claude-opus-5-6` before `claude-opus-4-1`, whichever route each is on. */
const byNewest = (models: readonly string[]): string[] => {
  const leaf = (id: string): string => id.slice(id.lastIndexOf("/") + 1);
  return [...models].sort((a, b) => leaf(b).localeCompare(leaf(a), "en", { numeric: true }));
};

/** How many rows a heading has before something is typed: a machine may reach hundreds of models. */
const SHOWN = 6;

/**
 * What the menu lists for what is typed after an @: every kind of name, or, after a slash, what goes over
 * the names before it. `query` is all of what is typed, slashes and all; `held` is the permission set the
 * chat has now.
 */
export function nameMenuOf(view: ChatNamesView, query: string, held?: string): NameGroup[] {
  const names = namesOfView(view);
  const slash = query.lastIndexOf("/");
  const under = slash < 0 ? "" : query.slice(0, slash);
  const before = under === "" ? undefined : splitField(under, names);
  // A workflow's own id has slashes: what is typed is matched against all of it.
  const ids = query.toLowerCase();
  const workflows: NameGroup = {
    heading: "Workflows",
    rows: [...(view.workflows ?? [])]
      .filter(({ id }) => id.toLowerCase().includes(ids))
      .sort((a, b) => Number(!a.id.toLowerCase().startsWith(ids)) - Number(!b.id.toLowerCase().startsWith(ids)))
      .slice(0, SHOWN)
      .map(({ id, inputs }) => ({ says: id, name: id, words: inputs === 0 ? "no inputs" : `${inputs} input${inputs === 1 ? "" : "s"}` })),
  };
  if (before !== undefined && ("unknown" in before || (before.pieces.length === 1 && before.pieces[0]!.kind === "model" && !view.models.includes(under)))) return workflows.rows.length > 0 ? [workflows] : [];
  const typed = query.slice(slash + 1).toLowerCase();
  const found = (all: readonly string[]): string[] =>
    all
      .filter((name) => name.toLowerCase().includes(typed))
      .sort((a, b) => Number(!a.toLowerCase().startsWith(typed)) - Number(!b.toLowerCase().startsWith(typed)))
      .slice(0, SHOWN);
  const row = (name: string, words: string): NameRow => ({ says: under === "" ? name : `${under}/${name}`, name, words });
  const answers = (name: string): boolean => view.other?.includes(name) !== true;
  const aliases = Object.entries(view.aliases ?? {}).filter(([name]) => answers(name));
  const families = Object.keys(view.families ?? {}).filter(answers);
  const routes = view.routes.filter((name) => name !== SPEECH_ROUTE);
  const starts = (doc: AliasDoc): boolean => typeof doc.from === "string" || "workflow" in doc.from;
  const aliasRow = (name: string): NameRow => row(name, starts(view.aliases![name]!) ? comesTo(view.now[name]) : fieldWords(view.aliases![name]!));
  const family = (name: string): NameRow => row(name, before === undefined ? comesTo(view.now[name]) : "a family");
  const sets = { heading: "Permission sets", rows: found(view.permissionSets).map((name) => row(name, name === held ? "this chat has it now" : view.loose.includes(name) ? "nothing asks first" : "")) };
  // A route alone is what its own models follow.
  const route = before !== undefined && before.pieces.length === 1 && before.pieces[0]!.kind === "route" ? before.pieces[0]!.name : undefined;
  const groups: NameGroup[] =
    route !== undefined
      ? [{ heading: `Models of ${route}`, rows: found(byNewest(view.models.filter((id) => id.startsWith(`${route}/`))).map((id) => id.slice(route.length + 1))).map((id) => row(id, "")) }]
      : before === undefined
        ? [
            { heading: "Aliases", rows: found(aliases.map(([name]) => name)).map(aliasRow) },
            { heading: "Families", rows: found(families).map(family) },
            workflows,
            { heading: "Models as they come", rows: [...found(routes), ...(typed === "" ? [] : found(byNewest(view.models)))].map((name) => row(name, view.routes.includes(name) ? "a route" : "")) },
            sets,
          ]
        : [
            { heading: `Laid over ${under}`, rows: found(aliases.filter(([, doc]) => !starts(doc)).map(([name]) => name)).map(aliasRow) },
            sets,
            { heading: "Change the model", rows: [...found(aliases.filter(([, doc]) => starts(doc)).map(([name]) => name)).map(aliasRow), ...found(families).map(family)] },
          ];
  return groups.filter((group) => group.rows.length > 0);
}

/** The chat's pictures an @ may name, the newest first: one a later picture took the name of is that later one. */
export function pictureMenuOf(pictures: readonly SaidPicture[], query: string): NameGroup[] {
  const typed = query.toLowerCase();
  const names = [...new Set([...pictures].reverse().map((picture) => picture.name))].filter((name) => name.toLowerCase().includes(typed)).slice(0, SHOWN);
  return names.length === 0 ? [] : [{ heading: "Pictures in this chat", rows: names.map((name) => ({ says: name, name, words: "sends it again" })) }];
}

// --- a workflow's inputs --------------------------------------------------------------------------------

/** What the workflow still needs of whoever sends it: with nothing attached, a file it needs too. */
export const needsOf = (run: ChatRunView, files: number): ChatRunInput[] => run.inputs.filter((input) => input.required && (input.from === undefined || (input.from === "files" && files === 0)));

/** Whether it may go: nothing is missing, and the words it needs are there. */
export const mayStart = (run: ChatRunView, rest: string, files: number): boolean => needsOf(run, files).length === 0 && (rest.trim() !== "" || !run.inputs.some((input) => input.required && input.from === "text"));

/** An input's values where it has few enough to be buttons. */
export function choicesOf({ schema }: ChatRunInput): Array<{ word: string; value: JsonValue }> {
  const shape = (schema ?? {}) as { enum?: JsonValue[]; type?: unknown };
  if (shape.type === "boolean") return [{ word: "yes", value: true }, { word: "no", value: false }];
  const all = Array.isArray(shape.enum) ? shape.enum : [];
  return all.length > 0 && all.length <= 4 ? all.map((value) => ({ word: typeof value === "string" ? value : JSON.stringify(value), value })) : [];
}

/** Whether an @ at `at` of a draft may say who is asked: one of those it starts with, with only @s and what parts them before it, or any where they all count. */
export const startsAt = (draft: string, at: number, counts: ChatNamesView["counts"] = "start"): boolean => counts === "anywhere" || /^\s*(?:@[^\s,]+[\s,:;]+)*$/.test(draft.slice(0, at));

// --- the chips ----------------------------------------------------------------------------------------

/**
 * A chip changed while the box holds @s: `next` is what the chip wrote, over `moved`, the settings they
 * make of `given`. Where they say nothing of what was changed, they stay and it is changed under them;
 * else the chip has the last word, over all they say, and they are done with (`said`).
 */
export function changedUnder(given: ChatSettings, moved: ChatSettings, next: ChatSettings): { settings: ChatSettings; said: boolean } {
  const keys = [...new Set([...Object.keys(given), ...Object.keys(moved), ...Object.keys(next)])] as Array<keyof ChatSettings>;
  const same = (a: ChatSettings, b: ChatSettings, key: keyof ChatSettings): boolean => JSON.stringify(a[key]) === JSON.stringify(b[key]);
  const changed = keys.filter((key) => !same(moved, next, key));
  if (changed.some((key) => !same(given, moved, key))) return { settings: next, said: true };
  const settings: Record<string, unknown> = { ...given };
  for (const key of changed) {
    if (next[key] === undefined) delete settings[key];
    else settings[key] = next[key];
  }
  return { settings: settings as ChatSettings, said: false };
}

/** A model field's names without one of them. */
export const withoutName = (model: string, name: string): string => model.split("/").filter((each) => each !== name).join("/");

// --- where a conversation moved ------------------------------------------------------------------------

/** A message as it was typed, and the model its call was asked of, as that was written. */
export interface AskedMessage {
  turn: number;
  text: string;
  model: string | undefined;
}

/**
 * The @s of a message already sent that asked someone. One further in did only where the conversation moved
 * to what it names: whether they count is a setting, and what it says now is not what it said then.
 */
function sentMentions(text: string, names: Names, move: Moved | undefined): Mention[] {
  if (!text.includes("@")) return [];
  const { mentions } = countedMentions(text, { ...names, counts: move === undefined ? "start" : "anywhere" });
  const first = countedMentions(text, { ...names, counts: "start" }).mentions.length;
  const held = move === undefined ? [] : [...move.to.split("/"), ...move.by, ...move.still];
  return mentions.filter((mention, i) => {
    if (i < first) return true;
    const said = "pieces" in mention ? mention.pieces.filter((piece) => piece.kind !== "permissions").map((piece) => piece.name) : [];
    return said.length > 0 && said.every((name) => held.includes(name));
  });
}

/** Where the conversation moved, by the turn of the message whose one @ moved it. One that only answered (a picture) moved nothing. */
export function movesOf(messages: readonly AskedMessage[], names: Names): Map<number, Moved> {
  const moves = new Map<number, Moved>();
  let before: string | undefined;
  for (const { turn, text, model } of messages) {
    if (model === undefined) continue;
    const moved = text.includes("@") ? movedBetween(before, model, names) : undefined;
    const mentions = sentMentions(text, names, moved);
    const only = mentions.length === 1 ? mentions[0]! : undefined;
    const now = moved === undefined ? "" : `/${[moved.to, ...moved.by, ...moved.still].join("/")}/`;
    if (moved !== undefined && only !== undefined && "pieces" in only && only.pieces.some((piece) => now.includes(`/${piece.name}/`))) moves.set(turn, moved);
    before = model;
  }
  return moves;
}

/** A message in its parts: the @s that asked someone, and the words between and after them. `move`: where it moved the conversation. */
export function saidParts(text: string, names: Names, move?: Moved): Array<{ text: string; name: boolean }> {
  const mentions = sentMentions(text, names, move);
  if (mentions.length === 0 || mentions.some((mention) => "unknown" in mention)) return [{ text, name: false }];
  let at = 0;
  const parts = mentions.flatMap(({ from, to }) => {
    const out = [{ text: text.slice(at, from), name: false }, { text: text.slice(from, to), name: true }];
    at = to;
    return out;
  });
  return [...parts, { text: text.slice(at), name: false }].filter((part) => part.text !== "");
}

export interface Moved {
  /** What decides the model from here. */
  to: string;
  /** The names over it that came with this message, and those that were there before. */
  by: string[];
  still: string[];
  was?: string;
}

/** What is said between two messages asked under different names; nothing where the names are the same. */
export function movedBetween(before: string | undefined, after: string, names: Names): Moved | undefined {
  if (before === after) return undefined;
  const read = (model: string): { to: string; over: string[] } => {
    const split = splitField(model, names);
    if ("unknown" in split) return { to: model, over: [] };
    const over = split.pieces.filter((piece) => piece.kind === "alias" && typeof names.aliases?.[piece.name]?.from === "object").map((piece) => piece.name);
    const to = split.pieces.filter((piece) => !over.includes(piece.name)).map((piece) => piece.name);
    return { to: to.join("/"), over };
  };
  const now = read(after);
  const was = before === undefined ? undefined : read(before);
  const still = now.over.filter((name) => was?.over.includes(name) === true);
  return { to: now.to, by: now.over.filter((name) => !still.includes(name)), still, ...(was !== undefined && was.to !== now.to ? { was: was.to } : {}) };
}

