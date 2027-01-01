/**
 * The @s of a chat message that count (decision 0041 §6): what they make of the conversation's settings. Each
 * asks one model, its names laid over what the conversation asks now; several ask several (decision 0040).
 * What a name says stays said: the conversation goes on under it until it is changed.
 *
 * Read twice, by the same function: as the message is typed, for the composer to show where it is going, and
 * as it is sent. The call itself takes the @s off the message and puts a template round it (`withNames`).
 */
import { MAX_ASKED_MODELS, PERMISSION_SET_LAYERS_KEY, PERMISSION_SET_REF_KEY, splitAttached, type AlsoModel, type ChatSettings } from "@jaira/shared";
import { countedMentions, LAST_PICTURE, movedBy, readMentions, resolveNames, type AliasDoc, type CallSet, type Facts, type InputDefault, type Moved, type Names, type Piece } from "@declarative-ai/llm/names";

/** One model an @ asks. */
export interface ChatAsk {
  /** The @ as it was written, without the `@`. */
  written: string;
  /** What it says about the conversation, by field. */
  says: string[];
  /** The permission set it brings, and the name that says so. */
  permissions?: { set: string; from: string };
}

/** A workflow names come to, in place of a model (decision 0041 §7). */
export interface AskedRun {
  workflow: string;
  /** How its inputs and its answer are fitted, where an alias says. */
  doc?: AliasDoc;
  /** What its steps are asked with where they say nothing themselves. */
  steps: CallSet;
  /** A family chose it: what the conversation asks from here is the family, which may choose a model next. */
  chosen: boolean;
}

/** A message answered with a picture (§9). */
export interface AskedPicture {
  /** What makes it, where that can be told now. */
  model?: string;
  /** What is changed when no picture goes with the message. Absent: nothing is needed. */
  starts?: InputDefault;
  /** Whether it can't be made without one to start from. */
  needed: boolean;
}

export type AskedByNames =
  /** The conversation's settings from here; with `run`, this message starts that workflow, and with `picture` it is answered with one. */
  | { settings: ChatSettings; asks: ChatAsk[]; run?: AskedRun; picture?: AskedPicture; goesOn?: never }
  /** One of the models being asked already, by its id (`own`: the conversation's own): it goes on alone. */
  | { goesOn: string; asks: ChatAsk[]; settings?: never; run?: never; picture?: never }
  | { refused: string };

/** The conversation's own model among those asked. */
export const OWN_ASKED = "own";

/** The layers of a conversation's stack with `set` as the bottom one. A map that is no stack is one set's lines: they give way whole. */
export function withPermissionSet(settings: ChatSettings, set: string): ChatSettings["permissionSet"] {
  const reference = `$/permission-sets/${set}`;
  const now = settings.permissionSet as unknown;
  const stack = now !== null && typeof now === "object" && !Array.isArray(now) ? (now as Record<string, unknown>) : undefined;
  const layers = stack?.[PERMISSION_SET_LAYERS_KEY];
  if (stack === undefined || (!Array.isArray(layers) && stack[PERMISSION_SET_REF_KEY] === undefined)) return { [PERMISSION_SET_LAYERS_KEY]: [reference] };
  const { [PERMISSION_SET_REF_KEY]: copied, ...rest } = stack;
  const above = (Array.isArray(layers) ? (layers as string[]) : []).slice(copied === undefined ? 1 : 0).filter((layer) => layer !== reference);
  return { ...rest, [PERMISSION_SET_LAYERS_KEY]: [reference, ...above] } as ChatSettings["permissionSet"];
}

/** The settings one model is asked under once `moved` is said: what it does not name stays. */
function under(settings: ChatSettings, moved: Moved): ChatSettings {
  const next = { ...settings };
  if (moved.model !== undefined) next.model = moved.model;
  // A thinking level chosen in the box lies over every name: it gives way to one that says its own.
  if (moved.says.includes("reasoning")) delete next.reasoning;
  if (moved.permissions !== undefined) next.permissionSet = withPermissionSet(settings, moved.permissions.set);
  return next;
}

/** The workflow `written` comes to now; nothing where it is a model, or can't be told. */
export function askedRun(written: string | readonly Piece[] | undefined, names: Names, facts: Facts = {}): AskedRun | { refused: string } | undefined {
  if (written === undefined || written === "") return undefined;
  const out = resolveNames(written, names, { facts, check: "none", bare: true });
  if ("refused" in out || out.workflow === undefined) return undefined;
  const { permissions, tools, ...steps } = out.set;
  const holds = permissions !== undefined ? "permissions" : tools !== undefined ? "tools" : undefined;
  if (holds !== undefined) return { refused: `'${out.from[holds] ?? holds}' says what may be done, and ${out.workflow.name} is a workflow: its own steps say that` };
  return { workflow: out.workflow.name, ...(out.workflow.doc !== undefined ? { doc: out.workflow.doc } : {}), steps, chosen: out.picks.length > 0 };
}

/** What `pieces` make a picture with; nothing where they answer in anything else. */
export function askedPicture(pieces: string | readonly Piece[], names: Names, facts: Facts = {}): AskedPicture | undefined {
  const out = resolveNames(pieces, names, { facts, check: "none", bare: true });
  if ("refused" in out || out.workflow !== undefined || (out.type !== "image" && out.type !== "image_edit")) return undefined;
  const needed = out.type === "image_edit";
  const starts = out.picture?.default ?? (needed ? { $expr: LAST_PICTURE } : undefined);
  return { ...(out.model !== undefined ? { model: out.model } : {}), ...(starts !== undefined ? { starts } : {}), needed };
}

const naming = (pieces: readonly Piece[]): string[] => pieces.filter((piece) => piece.kind !== "permissions").map((piece) => piece.name);

/** Which of the models asked now an @ names: the one, and only one, whose names hold all of it. */
function askedAlready(pieces: readonly Piece[], settings: ChatSettings, names: Names): string | undefined {
  const want = naming(pieces);
  if (want.length === 0 || pieces.some((piece) => piece.kind === "permissions")) return undefined;
  const holds = (model: string | undefined): boolean => {
    const read = model === undefined ? undefined : readMentions(`@${model}`, names).mentions[0];
    const has = read !== undefined && "pieces" in read ? naming(read.pieces) : [model ?? ""];
    return want.every((name) => has.includes(name));
  };
  const found = [{ id: OWN_ASKED, model: settings.model }, ...(settings.also ?? [])].filter((one) => holds(one.model));
  return found.length === 1 ? found[0]!.id : undefined;
}

/** What the @s `message` starts with make of `settings`; nothing when it starts with none, or with one that is no name here. */
export function askedByNames(message: string, settings: ChatSettings, options: { names: Names; facts?: Facts; /** The model the conversation asks when its settings name none. */ declared?: string }): AskedByNames | undefined {
  const { names, facts } = options;
  const { mentions } = countedMentions(message, names, splitAttached(message).text.length);
  if (mentions.length === 0) return undefined;
  const each: Array<{ written: string; pieces: Piece[]; moved: Moved }> = [];
  for (const mention of mentions) {
    if ("unknown" in mention) return undefined;
    const run = askedRun(mention.pieces, names, facts);
    if (run !== undefined) {
      if ("refused" in run) return run;
      if (mentions.length > 1) return { refused: `'${mention.written}' starts the workflow ${run.workflow}, which is asked by itself: take the other names out` };
      // A workflow answers this message and no other: the conversation keeps the model it has.
      if (!run.chosen) return { settings, asks: [{ written: mention.written, says: [] }], run };
      const moved = movedBy(settings.model ?? options.declared, mention.pieces, names, facts);
      if ("refused" in moved) return moved;
      return { settings: under(settings, moved), asks: [{ written: mention.written, says: moved.says }], run };
    }
    const picture = askedPicture(mention.pieces, names, facts);
    if (picture !== undefined) {
      if (mentions.length > 1) return { refused: `'${mention.written}' makes a picture, and is asked by itself: take the other names out` };
      // A picture answers this message and no other, as a workflow does.
      return { settings, asks: [{ written: mention.written, says: [] }], picture };
    }
    const moved = movedBy(settings.model ?? options.declared, mention.pieces, names, facts);
    if ("refused" in moved) return moved;
    each.push({ written: mention.written, pieces: mention.pieces, moved });
  }
  if (each.length > MAX_ASKED_MODELS) return { refused: `${each.length} are named, and ${MAX_ASKED_MODELS} can be asked at once` };
  const asks = each.map(({ written, moved }): ChatAsk => ({ written, says: moved.says, ...(moved.permissions !== undefined ? { permissions: moved.permissions } : {}) }));
  if (each.length === 1 && (settings.also?.length ?? 0) > 0) {
    const goesOn = askedAlready(each[0]!.pieces, settings, names);
    if (goesOn !== undefined) return { goesOn, asks };
  }
  const { also: was, ...own } = settings;
  const [first, ...others] = each.map((one) => under(own, one.moved));
  if (others.length === 0) return { settings: first!, asks };
  const model = (one: ChatSettings): string | undefined => one.model ?? options.declared;
  if (model(first!) === undefined) return { refused: `'${each[0]!.written}' names no model, so it can't be asked beside another` };
  const taken = new Set<string>();
  const also = others.map((one, index): AlsoModel | undefined => {
    const asked = model(one);
    if (asked === undefined) return undefined;
    // One asked already stays the one it was, in its own copy of the conversation.
    const id = (was ?? []).find((each) => each.model === asked && !taken.has(each.id))?.id ?? `at_${index + 1}_${asked}`;
    taken.add(id);
    return { id, model: asked, ...(one.reasoning !== undefined ? { reasoning: one.reasoning } : {}), ...(one.permissionSet !== first!.permissionSet ? { permissionSet: one.permissionSet ?? null } : {}) };
  });
  const nameless = also.indexOf(undefined);
  if (nameless >= 0) return { refused: `'${each[nameless + 1]!.written}' names no model, so it can't be asked beside another` };
  return { settings: { ...first!, also: also as AlsoModel[] }, asks };
}
