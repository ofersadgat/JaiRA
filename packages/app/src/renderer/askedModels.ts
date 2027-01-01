/**
 * Asking several models (decision 0040), as the window works it out: the models the composer's `+` lists
 * and what each is called, the settings an edit of that list leaves, and a conversation's compared
 * messages with each model's answer beside the others'. Drawn by `Composer.tsx` (the pills), by
 * `ModelPicker.tsx` (the list and the levels) and by `chat/Answers.tsx` (the answers).
 *
 * The conversation's own model is the FIRST of the list and is kept where it always was
 * (`ChatSettings.model`, `reasoning`); the others are `ChatSettings.also`.
 */
import { MAX_ASKED_MODELS, permissionSetIdOf, type NamedModelView, type AlsoModel, type AskedModel, type ChatCallPlace, type ChatSettings, type OperationRecordView, type ReasoningDecl } from "@jaira/shared/browser";
import { tierOf, type PickModel } from "./composerCards";
import { modelNameOf, modelTitleOf } from "./modelPicker";
import type { TranscriptEntry } from "./transcript";

/** The conversation's own model among those asked: the one kept as `ChatSettings.model`. */
export const OWN_MODEL = "own";

/** What the picker is open on, where it is not one of the models asked: one more, or the list of them. */
export const NEW_MODEL = "new";
export const ASK_LIST = "list";

/** An id for a model added: only ever compared, within one conversation. */
export const newAskId = (): string => `m${Math.random().toString(36).slice(2, 8)}`;

/** One model a message goes to. */
export interface AskSlot {
  id: string;
  model: string;
  effort?: string;
  /** The permission set it is held to, where each has its own. */
  permissions?: string;
}

const slotOf = (id: string, model: string, effort: string | undefined, permissions?: string): AskSlot => ({ id, model, ...(effort !== undefined ? { effort } : {}), ...(permissions !== undefined ? { permissions } : {}) });
/** The set a stack stands on, as it is said beside another's. */
export const heldTo = (node: unknown): string => setOf(node) ?? "the workflow's own";
const setOf = (node: unknown): string | undefined => {
  const bottom = typeof node === "string" ? node : ((node as { layers?: string[] } | null | undefined)?.layers?.[0] ?? (node as { $ref?: string } | null | undefined)?.$ref);
  return bottom === undefined ? undefined : permissionSetIdOf(bottom);
};
const effortOf = (reasoning: ReasoningDecl | undefined): string | undefined => reasoning?.effort;

/** The models a message sent now goes to: the conversation's own, as the plan has it, then the others. */
export function askSlotsOf(overrides: ChatSettings, current: string, effort: string | undefined): AskSlot[] {
  const also = (overrides.also ?? []).slice(0, MAX_ASKED_MODELS - 1);
  const apart = also.some((one) => one.permissionSet !== undefined);
  const setFor = (node: unknown): string | undefined => (apart ? heldTo(node) : undefined);
  return [slotOf(OWN_MODEL, current, effort, setFor(overrides.permissionSet)), ...also.map((one) => slotOf(one.id, one.model, effortOf(one.reasoning), setFor(one.permissionSet === undefined ? overrides.permissionSet : one.permissionSet)))];
}

/** Whether one more may be asked. */
export const canAskMore = (slots: readonly AskSlot[]): boolean => slots.length < MAX_ASKED_MODELS;

// --- what an edit of the list leaves ----------------------------------------------------------------------

const withAlso = (settings: ChatSettings, also: readonly AlsoModel[]): ChatSettings => {
  const { also: _was, ...rest } = settings;
  return also.length > 0 ? { ...rest, also } : rest;
};
const alsoOf = (id: string, model: string, effort: string | undefined): AlsoModel => ({ id, model, ...(effort !== undefined ? { reasoning: { effort } as ReasoningDecl } : {}) });

/**
 * One more model, asked under `effort` — or, that very model being asked at that level already, under
 * the hardest it is not, of the `levels` it takes (`effortsOf`): the same question put twice the same way is
 * rarely what adding it meant. Where its levels are not known, it is added as asked.
 */
export function withModelAdded(settings: ChatSettings, slots: readonly AskSlot[], id: string, model: string, effort: string | undefined, levels: readonly string[] = []): ChatSettings {
  if (!canAskMore(slots)) return settings;
  const taken = new Set(slots.filter((one) => one.model === model).map((one) => one.effort));
  const level = taken.has(effort) ? ([...levels].reverse().find((each) => !taken.has(each)) ?? effort) : effort;
  return withAlso(settings, [...(settings.also ?? []), alsoOf(id, model, level)]);
}

/** A model changed for another, or its level: what is not named stays. */
export function withModelChanged(settings: ChatSettings, id: string, to: { model?: string; effort?: string | undefined }): ChatSettings {
  if (id === OWN_MODEL) return { ...settings, ...(to.model !== undefined ? { model: to.model } : {}), ...(to.effort !== undefined ? { reasoning: { effort: to.effort } as ReasoningDecl } : {}) };
  return withAlso(settings, (settings.also ?? []).map((one) => (one.id === id ? { ...alsoOf(id, to.model ?? one.model, to.effort ?? effortOf(one.reasoning)), ...(one.permissionSet !== undefined ? { permissionSet: one.permissionSet } : {}) } : one)));
}

/** A model taken out. The conversation's own is taken out by the next one taking its place. */
export function withModelDropped(settings: ChatSettings, id: string): ChatSettings {
  const also = settings.also ?? [];
  if (id !== OWN_MODEL) return withAlso(settings, also.filter((one) => one.id !== id));
  const next = also[0];
  if (next === undefined) return settings;
  const { model: _model, reasoning: _reasoning, permissionSet, ...rest } = settings;
  const held = next.permissionSet === undefined ? permissionSet : next.permissionSet;
  const others = also.slice(1).map((one) => (one.permissionSet === undefined && held !== permissionSet ? { ...one, permissionSet: permissionSet ?? null } : one));
  return withAlso({ ...rest, model: next.model, ...(next.reasoning !== undefined ? { reasoning: next.reasoning } : {}), ...(held != null ? { permissionSet: held } : {}) }, others);
}

// --- what each is called ----------------------------------------------------------------------------------

export interface AskName {
  id: string;
  model: string;
  /** `Opus 5.6`. */
  name: string;
  route: string;
  /** Whose it is, as the marks are keyed. */
  maker: string;
  effort?: string | undefined;
  /** The permission set it is held to, where each has its own. */
  permissions?: string | undefined;
  /** Its way and its thinking: `claude-cli · high`. */
  sub: string;
  /** What tells it from another of the same name in the list — its route, or its level when that is the same too. */
  tag?: string;
}

/** Every model asked, by the name it goes by among the others. */
export function askNamesOf(slots: readonly { id: string; model: string; effort?: string | undefined; permissions?: string | undefined }[], models: readonly PickModel[], names: Readonly<Record<string, NamedModelView>> = {}): AskName[] {
  const named = slots.map(({ id, model, effort: level, permissions }) => {
    const set = permissions !== undefined ? { permissions } : {};
    const view = names[model];
    if (view !== undefined) {
      // Asked by name: that is what it is called, and the model it comes to now is how it is reached.
      const { route, maker } = view.model === undefined ? { route: "", maker: "" } : modelNameOf(view.model, models);
      const effort = level ?? view.effort;
      return { id, model: view.model ?? model, name: model, route, maker, effort, ...set, sub: [view.refused ?? route, effort].filter((word) => word !== undefined && word !== "").join(" · ") };
    }
    const effort = level;
    const { route, maker } = modelNameOf(model, models);
    const own = tierOf(model).leaf;
    // An agent's default is whatever its CLI picks: the agent is the only name it has.
    const name = model === "" ? "No model" : own === "default" || own === "" ? route || model : modelTitleOf(model, models);
    return { id, model, name, route, maker, effort, ...set, sub: [route === name ? "default" : route, effort].filter((word) => word !== undefined && word !== "").join(" · ") };
  });
  return named.map((one, index) => {
    const { effort } = one;
    const same = named.filter((each) => each.name === one.name);
    if (same.length < 2) return one;
    if (same.every((each) => each.route !== one.route || each.id === one.id)) return { ...one, tag: one.route };
    const level = effort ?? "default";
    if (same.every((each) => each.id === one.id || each.route !== one.route || (each.effort ?? "default") !== level)) return { ...one, tag: same.every((each) => each.route === one.route) ? level : `${one.route} · ${level}` };
    // Asked twice the very same way: only their places tell them apart.
    return { ...one, tag: String(named.slice(0, index + 1).filter((each) => each.name === one.name).length) };
  });
}

/** With this many or more, a pill says the name alone and its way is in its title. */
export const NAMES_ALONE = 3;

/** What the box says while several are asked: the next message goes to all of them. */
export const replyToAll = (count: number): string => `Reply to all ${count}`;

// --- a conversation's compared messages -------------------------------------------------------------------

/** The other models message `k` was asked of. */
export const askedAt = (asked: readonly AskedModel[], k: number): AskedModel[] => asked.filter((one) => one.from <= k && (one.until === undefined || k < one.until));

/** A stretch of messages every one of which was asked of several models. */
export interface Comparison {
  from: number;
  /** The first message after it; absent while it still goes on. */
  until?: number;
  /** Everyone asked anywhere in it, the conversation's own aside. */
  members: AskedModel[];
}

export function comparisonsOf(asked: readonly AskedModel[] | undefined): Comparison[] {
  const out: Comparison[] = [];
  for (const one of [...(asked ?? [])].filter((each) => each.until === undefined || each.until > each.from).sort((a, b) => a.from - b.from)) {
    const last = out.at(-1);
    if (last === undefined || (last.until !== undefined && last.until < one.from)) {
      out.push({ from: one.from, ...(one.until !== undefined ? { until: one.until } : {}), members: [one] });
      continue;
    }
    last.members.push(one);
    if (one.until === undefined) delete last.until;
    else if (last.until !== undefined) last.until = Math.max(last.until, one.until);
  }
  return out;
}

/** Where the person's messages stand in a thread: its opening turn, and each later one's (`ChatThreadView`). */
export interface MessageTurns {
  opening?: { turn: number } | undefined;
  points: readonly { turn: number }[];
}

/**
 * Which message each entry of a thread BEGINS, by its place in `entries`: counted from 0, the opening one,
 * as `AskedModel` counts them. One sent and not recorded yet has no turn: it is the next after those that
 * are. What the app or a workflow wrote is nobody's message.
 */
export function messagesAt(entries: readonly TranscriptEntry[], thread: MessageTurns | null): Map<number, number> {
  const numbers = new Map<number, number>();
  if (thread !== null) {
    if (thread.opening !== undefined) numbers.set(thread.opening.turn, 0);
    thread.points.forEach((point, i) => numbers.set(point.turn, i + 1));
  }
  // No opening place is known in an older record: the first message held whole is it.
  let next = thread === null ? 0 : thread.points.length + 1;
  const out = new Map<number, number>();
  let held = false;
  entries.forEach((entry, index) => {
    if (entry.kind !== "message" || entry.role !== "user") return;
    if (entry.turn !== undefined) {
      const k = numbers.get(entry.turn) ?? (!held && entry.turn === 0 ? 0 : undefined);
      if (k !== undefined) {
        out.set(index, k);
        held = true;
      }
      return;
    }
    if (entry.by === undefined) out.set(index, next++);
  });
  return out;
}

/** One message and what was said to it, in one thread. */
export interface Round<E = TranscriptEntry> {
  k: number;
  question: E;
  answer: E[];
}

/** A thread as its rounds, with what stands before the first of them it holds. */
export function roundsOf(entries: readonly TranscriptEntry[], thread: MessageTurns | null): { before: TranscriptEntry[]; rounds: Round[] } {
  const starts = [...messagesAt(entries, thread)].map(([index, k]) => ({ index, k }));
  return {
    before: entries.slice(0, starts[0]?.index ?? entries.length),
    rounds: starts.map(({ index, k }, i) => ({ k, question: entries[index]!, answer: entries.slice(index + 1, starts[i + 1]?.index ?? entries.length) })),
  };
}

/** What a compared conversation's page is made of, top to bottom. */
export type ComparePart =
  /** The thread as any other; `end`: it is the last of it, where what is arriving is drawn. */
  | { kind: "thread"; key: string; entries: TranscriptEntry[]; end: boolean }
  /** One message's answers beside each other: the conversation's own (`own`), then each model's asked it. */
  | { kind: "answers"; key: string; k: number; own: TranscriptEntry[]; asked: AskedModel[]; last: boolean; open: boolean }
  /** After a stretch one answer of which was chosen: what was asked there, folded away or unfolded. */
  | { kind: "mark"; key: string; comparison: Comparison; shown: boolean };

/**
 * The page of a conversation some of whose messages were asked of several models. A stretch still going on
 * is drawn as answers; one over, as the thread it became — the chosen answers — with a mark under it that
 * brings the others back (`unfolded`, by the message it began at).
 */
export function comparePartsOf(entries: readonly TranscriptEntry[], thread: MessageTurns | null, asked: readonly AskedModel[], unfolded: ReadonlySet<number>): ComparePart[] {
  const stretches = comparisonsOf(asked);
  const { before, rounds } = roundsOf(entries, thread);
  const parts: ComparePart[] = [];
  let run: TranscriptEntry[] = [...before];
  let runKey = "start";
  const flush = (end: boolean): void => {
    if (run.length > 0) parts.push({ kind: "thread", key: `thread:${runKey}`, entries: run, end });
    run = [];
  };
  /** The thread's next entries: named by the message it goes on from, so it is the same part as more comes after it. */
  const say = (k: number, more: readonly TranscriptEntry[]): void => {
    if (run.length === 0) runKey = parts.length === 0 ? "start" : String(k);
    run.push(...more);
  };
  rounds.forEach((round, i) => {
    const last = i === rounds.length - 1;
    const stretch = stretches.find((each) => each.from <= round.k && (each.until === undefined || round.k < each.until));
    const open = stretch !== undefined && stretch.until === undefined;
    if (stretch !== undefined && (open || unfolded.has(stretch.from))) {
      say(round.k, [round.question]);
      flush(false);
      parts.push({ kind: "answers", key: `answers:${round.k}`, k: round.k, own: round.answer, asked: askedAt(asked, round.k), last, open });
    } else {
      say(round.k, [round.question, ...round.answer]);
    }
    // The mark: after the stretch's last message, or after the last held of it.
    if (stretch?.until !== undefined && (last || rounds[i + 1]!.k >= stretch.until)) {
      flush(last);
      parts.push({ kind: "mark", key: `mark:${stretch.from}`, comparison: stretch, shown: unfolded.has(stretch.from) });
    }
  });
  flush(true);
  return parts;
}

/** The model a call was asked of, and its thinking, as its record has them (`leanRecordOf`). */
function askedInRecord(record: OperationRecordView | undefined): { model: string; effort?: string } | undefined {
  const config = (record?.request as { config?: { model?: unknown; reasoning?: { effort?: unknown } } } | undefined)?.config;
  if (typeof config?.model !== "string") return undefined;
  const effort = config.reasoning?.effort;
  return { model: config.model, ...(typeof effort === "string" ? { effort } : {}) };
}

/**
 * Which model answered a message, by the call that did: the one whose record begins at the message's turn
 * (`ChatThreadView.calls`), or, for a message not recorded yet, the call being made now. Read from the
 * record and not from what the composer says, which is what the NEXT message is asked of.
 */
export function answeredBy(question: TranscriptEntry | undefined, calls: Readonly<Record<string, ChatCallPlace>> | undefined, records: Readonly<Record<string, OperationRecordView>>): { model: string; effort?: string } | undefined {
  const turn = question?.kind === "message" ? question.turn : undefined;
  if (turn !== undefined) {
    for (const [id, place] of Object.entries(calls ?? {})) {
      const asked = place.said === true && place.turn === turn ? askedInRecord(records[id]) : undefined;
      if (asked !== undefined) return asked;
    }
    return undefined;
  }
  const now = Object.values(records)
    .filter((record) => record.status === "open" && askedInRecord(record) !== undefined)
    .sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0))
    .at(-1);
  return askedInRecord(now);
}

/** What one model said to message `k`: the message as its thread has it, and what followed. Absent where it has not come to it. */
export function roundAt(entries: readonly TranscriptEntry[], thread: MessageTurns | null, k: number): Round | undefined {
  return roundsOf(entries, thread).rounds.find((round) => round.k === k);
}

/** How long an answer took, from when it was asked to the last thing in it; absent where the record gives no times. */
export function tookOf(question: TranscriptEntry | undefined, answer: readonly TranscriptEntry[]): number | undefined {
  const asked = question !== undefined && "at" in question ? question.at : undefined;
  const ends = answer.flatMap((entry) => ("at" in entry && entry.at !== undefined ? [entry.at] : []));
  if (asked === undefined || ends.length === 0) return undefined;
  const took = Math.max(...ends) - asked;
  return took > 0 ? took : undefined;
}

/** How wide a page of answers may be: beside each other they are given more than a thread's sheet, which is one answer's width. */
export const SHEET = 900;
export const answersWidthOf = (layout: AnswersLayout, count: number): number => (layout === "tabs" ? SHEET : Math.max(SHEET, count * 560));

/** How several answers are laid out, where the person has not said: two beside each other, more as tabs; a phone has tabs. */
export type AnswersLayout = "columns" | "tabs";
export const answersLayoutOf = (count: number, narrow: boolean, chosen: AnswersLayout | null): AnswersLayout => (narrow ? "tabs" : (chosen ?? (count <= 2 ? "columns" : "tabs")));

/** The narrowest an answer beside another may be; less, and they are tabs whatever was chosen. */
export const ANSWER_COLUMN = 260;
export const columnsFit = (width: number, count: number): boolean => width <= 0 || (width - 12 * (count - 1)) / count >= ANSWER_COLUMN;
