/**
 * The approval card's MODEL (decision 0007 §4; the card of 2026-12-30): everything the card draws, worked
 * out as plain data so it can be tested without a DOM — the renderer has no DOM test infrastructure, so
 * what is not here is not tested.
 *
 * A call is drawn as the PERMISSIONS it needs and where — "Write files in build/a.txt" — because that is
 * what an answer is about (`permissionAnswers.ts`): the tool or the command is only how it was asked.
 *
 *  - {@link approvalCard}: the whole card for a pending request and what was chosen on it so far — the
 *    line in its parts' colours, a group per command with a row per permission, the buttons at the foot
 *    and the rules an answer would keep.
 *  - {@link approvalAnswerOf}: what pressing Allow, Deny or Cancel sends.
 *
 * ## What is chosen on it
 *
 * {@link CardChoices}: how long Allow and Deny each keep their answer — this conversation until somebody
 * says otherwise, never a permission set by itself — and, per row, its permission, its size and place and
 * its own length. Nothing is sent, and nothing written, until a button at the foot is pressed; Allow and
 * Deny answer the rows nobody set.
 *
 * ## Colours
 *
 * The app has four hue tokens (`--p1 --p2 --p3 --p0`). A fifth command takes the first hue again: groups
 * are in source order, and pointing at one lights its words on the line.
 */
import {
  INLINE_PERMISSION_SET,
  pathOfRest,
  PLACE_ANYWHERE,
  PLACE_UNPROTECTED,
  SMART_FUNCTION,
  UNPARSED_SUBJECT,
  askingParts,
  coversPart,
  permissionFunctionLabel,
  isExactLinePlace,
  linesOfAnswer,
  looksSecret,
  parseMcpSubject,
  partAnswersDecision,
  permissionChoicesOf,
  placeKindOf,
  toolDisplayOf,
  toolResourcesOf,
  wheresOf,
  type AnswerLines,
  type ApprovalPermissionSetTarget,
  type ApprovalScope,
  type CommandApproval,
  type CommandPart,
  type CommandPartVerdict,
  type PartAnswer,
  type PartWhere,
  type PendingApproval,
  type PermissionChoice,
  type PlaceKind,
  type PlaceWidth,
  type TextSpan,
  type WritableSetLayer,
} from "@jaira/shared/browser";
import { hueOf, lineSegments, partPieces, type ApprovalReason, type LineSegment, type Piece, type ReasonPiece } from "@mist-weaver-framework/ui/approvalModel";
import type { PATHS } from "./iconPaths";
import type { ApprovalAnswerExtras } from "./approvalSurfaceTypes";
import { aboutCommandOf, type AboutCommand } from "./describeModel";
import { FUNCTION_ICON, MODE_META, NAMED_PLACE_WORDS, UNPROTECTED_WORDS } from "./permissionSetWords";

export { hueOf, lineSegments, middleOut, partPieces, type LineSegment, type Piece } from "@mist-weaver-framework/ui/approvalModel";

type IconName = keyof typeof PATHS;

// --- the rows -----------------------------------------------------------------------

const FALLBACK_ENTRIES: Record<string, string> = { shell: "any other command", other: "everything no line names" };

/** Did the permission set's FALLBACK answer for a command — is there no line that names it? */
function fellThrough(part: CommandPart): boolean {
  const entry = part.decidedBy.entry;
  return part.kind === "command" && part.decidedBy.source === "permissionSet" && entry !== undefined && Object.hasOwn(FALLBACK_ENTRIES, entry);
}


// --- who decided a row (decision 0023 §2.7) ------------------------------------------

/** A layer's id as a row names it: a set by its own name (`build-safe`), the three that are no file by what they are. */
export function layerNameOf(id: string): string {
  if (id === INLINE_PERMISSION_SET) return "this state";
  if (id === "tools") return "the tools layer";
  if (id === "runtime") return "this conversation";
  return id.split("/").at(-1) ?? id;
}

const DECIDES: Record<CommandPartVerdict, string> = { allowed: "allows", function: "asks", asks: "asks", denied: "denies" };

/**
 * Who decided a part (decision 0023 §2.7, design 4D): `build-safe allows, by its rule for packages`,
 * `ask-first asks · no layer above names it`, `ask-first asks · no layer names one build`. The rule is
 * the place the deciding line answered at; where the part itself acts, its row says. Absent when no layer decided — a built-in, `.jaira/`, the parser — whose own reason
 * the row keeps.
 */
export function provenanceOf(approval: CommandApproval, part: CommandPart): string | undefined {
  const layer = part.decidedBy.layer;
  if (layer === undefined) return undefined;
  const bits: string[] = [];
  const { place } = part.decidedBy;
  bits.push(`${layerNameOf(layer)} ${DECIDES[part.verdict]}${place !== undefined && place !== "" && place !== PLACE_ANYWHERE ? `, by its rule for ${place === PLACE_UNPROTECTED ? UNPROTECTED_WORDS : (NAMED_PLACE_WORDS[place] ?? place)}` : ""}`);
  if (fellThrough(part)) bits.push(`no layer names ${part.subject}`);
  else if (part.verdict === "asks" || part.verdict === "denied") {
    // A newer layer that wrote nothing for it: the merge is newest-wins per line, so none named it.
    const stack = approval.stack ?? [];
    const at = stack.indexOf(layer);
    if (at > 0 && stack.slice(0, at).some((id) => id !== "runtime")) bits.push("no layer above names it");
  }
  return bits.join(" · ");
}


// --- what is chosen on the card -----------------------------------------------------

/** How long an answer is kept: this call, this conversation, or a line in a permission set's file ({@link LayerOption.key}). */
export type Keep = "once" | "run" | `add:${string}`;

/** What one row was set to. Nothing in it is an answer until a button at the foot is pressed. */
export interface RowSetting {
  /** `allow`, `ask`, `deny`, or a permission function's name. Absent: Allow and Deny answer it. */
  mode?: string;
  /** A {@link PermissionChoice.id}. Absent: what was asked for. */
  permission?: string;
  /** The place chosen, by kind. Absent: the narrowest. */
  places?: Partial<Record<PlaceKind, string>>;
  /** Its own length. Absent: the pressed button's. */
  keep?: Keep;
}

export interface CardChoices {
  rows: Readonly<Record<number, RowSetting>>;
  allow: Keep;
  deny: Keep;
}

/** A conversation's answers are kept for it; a request that names no task has none to keep them for. */
export function freshChoices(pending: PendingApproval): CardChoices {
  const keep: Keep = pending.taskId !== undefined && keepable(pending) ? "run" : "once";
  return { rows: {}, allow: keep, deny: keep };
}

/** `choices` with a row's setting changed; `undefined` takes a field back. A new permission starts at its own places. */
export function setRow(choices: CardChoices, part: number, change: { [K in keyof RowSetting]?: RowSetting[K] | undefined }): CardChoices {
  const next = Object.fromEntries(Object.entries({ ...choices.rows[part], ...change }).filter(([, value]) => value !== undefined)) as RowSetting;
  return { ...choices, rows: { ...choices.rows, [part]: next } };
}

const keepable = (pending: PendingApproval): boolean => pending.parts !== undefined && askingParts(pending.parts).some((part) => part.widths.length > 0);

// --- where an answer is kept -----------------------------------------------------------

/** `.jaira/permission-sets/feature/implementation/x.json` → `.jaira/permission-sets/…/x.json`: the ends are what identify it. */
export function shortFile(file: string): string {
  const match = /^(.*?\/permission-sets)\/(?:.+)\/([^/]+)$/.exec(file);
  return match === null ? file : `${match[1]}/…/${match[2]}`;
}


/** Each of the settings' layers as the card says it: whose copy it is, and whom changing it reaches. */
const LAYER_WORDS: Record<WritableSetLayer, { who: string; reaches: string }> = {
  project: { who: "this project", reaches: "everyone in this project" },
  projectYou: { who: "just you in this project", reaches: "nobody else in this project" },
  base: { who: "all projects", reaches: "every project" },
  you: { who: "just you", reaches: "only you, in every project" },
  projectMachine: { who: "this project on this machine", reaches: "nowhere else this project is open" },
  machine: { who: "this machine", reaches: "every project on this machine" },
};

/** One file of one layer of the stack "Add to" can write: `build-safe`, this project's copy. */
export interface LayerOption {
  key: string;
  /** The layer's id, as `approval:submit` names it; absent for the set that asked when the call came with no stack. */
  layer?: string;
  addTo: WritableSetLayer;
  /** `build-safe, this project`. */
  name: string;
  /** The layer's full id: `project/build-safe`. */
  id: string;
  file: string;
  /** A shipped preset: writing it changes that set for everyone who uses it (§2.8). */
  everyone: boolean;
  target: ApprovalPermissionSetTarget;
}


/** What "Add to" can write: each writable layer's files, newest layer first — or, with no stack, the set that asked. */
export function layerOptionsOf(pending: PendingApproval): LayerOption[] {
  const out: LayerOption[] = [];
  const push = (id: string, layer: string | undefined, targets: readonly ApprovalPermissionSetTarget[], everyone: boolean): void => {
    targets.forEach((target) => {
      out.push({
        key: `${id}|${target.layer}`,
        ...(layer !== undefined ? { layer } : {}),
        addTo: target.layer,
        name: `${layerNameOf(id)}, ${LAYER_WORDS[target.layer].who}`,
        id,
        file: target.file,
        everyone,
        target,
      });
    });
  };
  if (pending.layers !== undefined) {
    for (const layer of pending.layers) push(layer.id, layer.id, layer.targets, layer.everyone === true);
  } else if (pending.permissionSet !== undefined) {
    push(pending.permissionSet.id ?? "the permission set", undefined, pending.permissionSet.targets, pending.permissionSet.targets.some((t) => t.follows?.startsWith("$SYSTEM/") === true));
  }
  return out;
}


const setOf = (pending: PendingApproval, keep: Keep): LayerOption | undefined => (keep.startsWith("add:") ? layerOptionsOf(pending).find((option) => `add:${option.key}` === keep) : undefined);

/** What a length is called on a button: `once`, `this conversation`, `ask-first, this project`. */
export function keepName(pending: PendingApproval, keep: Keep): string {
  if (keep === "once") return "once";
  // A call no part could be made of is remembered by its tool, for as long as the agent runs.
  return keep === "run" ? (pending.parts === undefined ? "this run" : "this conversation") : (setOf(pending, keep)?.name ?? "a permission set");
}

/** One thing a menu offers. */
export interface CardOption {
  key: string;
  label: string;
  hint?: string;
  /** A heading over it and the ones after it with the same. */
  group?: string;
  on: boolean;
  icon?: IconName;
  tone?: CardTone;
  /** In the data face: a function, a place. */
  mono?: boolean;
}

/** Every copy of every set a line could be written into, under its set's name. */
function setOptions(pending: PendingApproval, chosen: Keep | undefined): CardOption[] {
  return layerOptionsOf(pending).map((option) => {
    const { who, reaches } = LAYER_WORDS[option.addTo];
    return { key: `add:${option.key}`, label: who[0]!.toUpperCase() + who.slice(1), hint: reaches, on: chosen === `add:${option.key}`, group: `Change ${option.id}` };
  });
}

function keepOptions(pending: PendingApproval, chosen: Keep): CardOption[] {
  const once: CardOption = { key: "once", label: "Once", hint: "this call only; nothing is kept", on: chosen === "once" };
  if (pending.asker !== undefined && !keepable(pending)) return [once];
  if (pending.parts === undefined) return [once, { key: "run", label: "This run", hint: `every ${toolDisplayOf(pending.tool).title} call, until this run ends`, on: chosen === "run" }];
  if (!keepable(pending)) return [once];
  return [once, ...(pending.taskId !== undefined ? [{ key: "run", label: "This conversation", hint: "until it ends", on: chosen === "run" }] : []), ...setOptions(pending, chosen)];
}

// --- a row ---------------------------------------------------------------------------

/** `open`: asks, and nobody set it. */
export type CardTone = "open" | "ask" | "allow" | "deny" | "function" | "none";

export interface CardSlot {
  id: string;
  label: string;
  mono?: boolean;
  /** Fewer than two: nothing to choose, so it is words and no button. */
  options: CardOption[];
}

export interface CardNote {
  text: string;
  tone: "text" | "dim" | "warn";
}

export interface CardRow {
  part: number;
  icon: IconName;
  tone: CardTone;
  what: CardSlot;
  /** `in`, `from`, `to`: before its place. */
  prep?: string;
  places: CardSlot[];
  /** What it is set to: the button of a row that asks. */
  button?: { icon: IconName; word: string; mono: boolean; keep?: string; modes: CardOption[]; lengths: CardOption[]; sets: CardOption[] };
  /** What a row nobody is asked about came to. */
  verdict?: { word: string; by?: string; denied: boolean };
  notes: CardNote[];
}

const ICON_OF_ACCESS: ReadonlyArray<[RegExp, IconName]> = [
  [/^files\.search/, "search"],
  [/^files\.write/, "write"],
  [/^files\./, "read"],
  [/^sites\./, "web"],
  [/^repositories\./, "git"],
  [/^programs\.install/, "package"],
  [/^(programs|machine)\./, "system"],
  [/^workflows\./, "workflow"],
];

function iconOf(part: CommandPart): IconName {
  if (part.kind === "mcp") return "tool";
  if (part.subject.startsWith("git push")) return "git";
  const access = part.kind === "tool" || part.kind === "redirect" ? toolResourcesOf(part.subject)[0] : undefined;
  return (access !== undefined ? ICON_OF_ACCESS.find(([pattern]) => pattern.test(access))?.[1] : undefined) ?? "terminal";
}

const unread = (part: CommandPart): boolean => part.kind === "unparsed" || part.widths[0] === UNPARSED_SUBJECT;

const ANY_WORDS: Record<PlaceKind, string> = {
  path: "anywhere",
  site: "any site",
  branch: "any branch",
  repository: "any repository",
  workflow: "any workflow",
  program: "any program",
  host: "any host",
  area: "any part of this machine",
  package: "any package",
  service: "any service",
  owner: "started by anyone",
  machine: "on any machine",
  action: "whatever is done",
  manager: "any package manager",
};
const OWNER_WORDS: Record<string, string> = { session: "started by this conversation", jaira: "started by JaiRA", user: "started by you", system: "started by the system" };

/** `*.pem` as people say it: `.pem`. */
const fileKind = (pattern: string): string => {
  const name = pattern.slice(pattern.lastIndexOf("/") + 1);
  return name.startsWith("*.") ? name.slice(1) : name;
};

/** `jaira-machine://Mac/Users/me` as people say it: `/Users/me on Mac`. */
const saidOnMachine = (address: string): string => {
  const [, host = "", rest = ""] = /^jaira-machine:\/\/([^/]*)(.*)$/i.exec(address) ?? [];
  const inner = pathOfRest(rest);
  return inner === "" ? `anywhere on ${host}` : `${NAMED_PLACE_WORDS[inner] ?? inner} on ${host}`;
};

/** What is no path there, an app, whose a process is, what is done: `jaira-machine://Mac/session` is `started by this conversation on Mac`. */
const namedOnMachine = (kind: PlaceKind, address: string): string => {
  const [, host = "", rest = ""] = /^jaira-machine:\/\/([^/]*)\/?(.*)$/i.exec(address) ?? [];
  if (rest === "" || kind === "machine") return `on ${host}`;
  const said = kind === "owner" ? (OWNER_WORDS[rest] ?? `started by ${rest.replace(/^account:/, "")}`) : kind === "action" ? `${rest} only` : rest;
  return `${said} on ${host}`;
};

function placeLabel(where: PartWhere, width: PlaceWidth): string {
  const { place } = width;
  // On another machine: the same words, and which one.
  if (width.label !== undefined) {
    if (width.width === "machine") return where.kind === "path" || where.kind === "program" ? saidOnMachine(width.label) : saidOnMachine(width.label).replace(/^anywhere /, "");
    if (width.width === "these") return width.label.split(" and ").map((each) => (each.startsWith("jaira-machine:") ? saidOnMachine(each) : each)).join(" and ");
    if (width.width === "rule-folder") return `any ${fileKind(place)} in ${saidOnMachine(width.label.slice(0, width.label.indexOf("/**/")))}`;
    if (width.width === "prints") return `what ${saidOnMachine(width.label)} prints`;
    return where.kind === "path" ? saidOnMachine(width.label) : namedOnMachine(where.kind, width.label);
  }
  if (place === PLACE_ANYWHERE) return where.kind === "branch" && where.protected?.by === undefined ? "any branch, protected too" : ANY_WORDS[where.kind];
  switch (width.width) {
    case "line":
      return "this exact line";
    case "prints":
      return `what ${place} prints`;
    case "rule":
      return `any ${fileKind(place)}`;
    case "rule-folder":
      return `any ${fileKind(place)} in ${place.slice(0, place.indexOf("/**/"))}`;
    case "these": {
      const more = width.also ?? [];
      return more.length === 1 ? `${place} and ${more[0]}` : `${place} and ${more.length} more`;
    }
    default:
  }
  if (place === PLACE_UNPROTECTED) return UNPROTECTED_WORDS;
  if (where.kind === "owner") return OWNER_WORDS[place] ?? `started by ${place.replace(/^account:/, "")}`;
  if (where.kind === "machine") return `on ${place}`;
  if (where.kind === "action") return `${place} only`;
  return where.kind === "path" ? (NAMED_PLACE_WORDS[place] ?? place) : place;
}

/** Said in words, not as the place itself. */
const inWords = (where: PartWhere, width: PlaceWidth): boolean => placeLabel(where, width) !== width.place;

/** What a chosen place takes with it, or leaves out, that its name does not say. */
function placeNote(part: CommandPart, where: PartWhere, width: PlaceWidth): CardNote | undefined {
  if (where.kind === "branch") {
    if (width.place === PLACE_UNPROTECTED) return { text: "Follows the setting: a branch protected later asks again", tone: "text" };
    return width.place === PLACE_ANYWHERE ? { text: "Protected branches included", tone: "warn" } : undefined;
  }
  if (where.kind !== "path" || unread(part) || !["folder", "package", "project", "anywhere"].includes(width.width)) return undefined;
  const kinds = [...new Set((width.also ?? []).filter((place) => /[*?{]/.test(place)).map(fileKind))];
  return { text: kinds.length > 0 ? `Every file there, ${kinds.join(" and ")} files included. Files with another rule of their own still ask` : "Files with a rule of their own still ask", tone: "text" };
}

interface RowState {
  part: CommandPart;
  index: number;
  setting: RowSetting;
  choices: PermissionChoice[];
  choice: PermissionChoice | undefined;
  widths: Array<{ where: PartWhere; width: PlaceWidth }>;
  /** The row whose answer settles this one too. */
  coveredBy?: RowState;
}

function rowStates(approval: CommandApproval, choices: CardChoices): RowState[] {
  const rows = approval.parts.map((part, index): RowState => {
    const setting = part.verdict === "asks" ? (choices.rows[index] ?? {}) : {};
    const offered = permissionChoicesOf(part);
    return {
      part,
      index,
      setting,
      choices: offered,
      choice: offered.find((each) => each.id === setting.permission) ?? offered[0],
      widths: wheresOf(part).flatMap((where) => {
        const width = where.widths.find((each) => each.place === setting.places?.[where.kind]) ?? where.widths[0];
        return width !== undefined ? [{ where, width }] : [];
      }),
    };
  });
  const asking = rows.filter((row) => row.part.verdict === "asks");
  const lines = new Map(asking.map((row) => [row, linesOfAnswer(row.part, { decision: "allow", reach: "run", ...aboutOf(row) }) ?? {}]));
  const covers = (by: RowState, row: RowState): boolean => by !== row && by.setting.mode !== "deny" && by.setting.mode !== "ask" && coversPart(lines.get(by)!, row.part);
  for (const row of asking) {
    if (row.setting.mode !== undefined || row.setting.keep !== undefined || row.choice?.id !== row.choices[0]?.id) continue;
    // Two that settle each other are asked about once, at the first; one already settled settles nothing.
    const by = asking.find((each) => each.coveredBy === undefined && covers(each, row) && (each.index < row.index || !covers(row, each)));
    if (by !== undefined) row.coveredBy = by;
  }
  return rows;
}

/** A row's permission and places, as an answer names them. */
function aboutOf(row: RowState): Pick<PartAnswer, "permission" | "place" | "at"> {
  if (row.choice === undefined) return {};
  const own = row.widths.find(({ where }) => where === row.part.where);
  const at = Object.fromEntries(row.widths.filter(({ where }) => where !== row.part.where).map(({ where, width }) => [where.kind, width.place]));
  return { permission: row.choice.id, ...(own !== undefined ? { place: own.width.place } : {}), ...(Object.keys(at).length > 0 ? { at } : {}) };
}

const isFunctionName = (mode: string | undefined): boolean => mode !== undefined && mode !== "allow" && mode !== "ask" && mode !== "deny";
const toneOf = (mode: string | undefined): CardTone => (mode === undefined ? "open" : isFunctionName(mode) ? "function" : (mode as "allow" | "ask" | "deny"));

/** A mode in words: its glyph, its name, and what it does. */
function modeWords(mode: string): { icon: IconName; label: string; hint: string; does: string } {
  if (mode === "allow" || mode === "ask" || mode === "deny") {
    const does = { allow: "Goes ahead", ask: "You answer this call, and are asked again next time", deny: "Refused, and the whole call with it" }[mode];
    return { ...MODE_META[mode], does };
  }
  const label = permissionFunctionLabel(mode);
  return { icon: FUNCTION_ICON, label, hint: mode === SMART_FUNCTION ? "decides each call, and may ask you" : "a function of this project", does: `${label} decides` };
}

/** How long a row is really kept: what nothing can be kept about is answered once, and one exact line is no permission set's to hold. */
function keepOf(pending: PendingApproval, row: RowState, keep: Keep): Keep {
  if (row.choice === undefined) return "once";
  if (keep.startsWith("add:") && row.widths.some(({ width }) => isExactLinePlace(width.place))) return pending.taskId !== undefined ? "run" : "once";
  return keep;
}

function cardRow(pending: PendingApproval, approval: CommandApproval, row: RowState, functions: readonly string[]): CardRow {
  const { part, index, setting, choice } = row;
  const words = choice?.label ?? part.subject;
  const first = row.choices[0];
  const asks = part.verdict === "asks";
  // Its place as the call has it — what could only be kept anywhere has none worth a word.
  const placed = asks ? row.widths.filter(({ where }) => where.widths.length > 1) : [];
  // What a settled row acted at is all there is to say of it: there are no places to choose between.
  const settled = asks ? undefined : (part.where?.at ?? part.paths?.join(", "));
  const slot = ({ where, width }: RowState["widths"][number]): CardSlot => {
    const ruled = where.widths.find((each) => each.width === "rule");
    const inRule = (each: PlaceWidth): boolean => ["this", "these", "rule", "rule-folder"].includes(each.width);
    return {
      id: where.kind,
      label: placeLabel(where, width),
      mono: !inWords(where, width),
      options: where.widths.map((each) => ({
        key: each.place,
        label: placeLabel(where, each),
        on: each === width,
        mono: !inWords(where, each),
        ...(ruled !== undefined ? { group: inRule(each) ? `The ${fileKind(ruled.place)} rule that asked` : "Wider than that rule" } : {}),
      })),
    };
  };
  const base = {
    part: index,
    icon: iconOf(part),
    what: {
      id: "what",
      label: words,
      options: asks
        ? (["narrower", "asked", "wider"] as const).flatMap((reach) =>
            row.choices
              .filter((each) => each.reach === reach)
              .map((each) => ({ key: each.id, label: each.label, on: each === choice, hint: reach === "asked" ? "what this call asked for" : reach === "narrower" ? "narrower: other tools still ask" : (each.hint ?? "wider than this call asked for") })),
          )
        : [],
    },
    ...((placed.length > 0 && !["owner", "machine", "action", "program", "package"].includes(placed[0]!.where.kind)) || settled !== undefined ? { prep: choice?.prep ?? first?.prep ?? "in" } : {}),
    places: settled !== undefined ? [{ id: "at", label: settled, mono: true, options: [] }] : placed.map(slot),
  };
  const why = whyOf(approval, part);
  if (!asks) {
    const by = part.decidedBy.source === "function" ? part.decidedBy.function : undefined;
    return { ...base, tone: "none", verdict: { word: part.verdict === "denied" ? "denied" : "allowed", denied: part.verdict === "denied", ...(by !== undefined ? { by: permissionFunctionLabel(by) } : {}) }, notes: why !== undefined ? [{ text: why, tone: "dim" }] : [] };
  }
  const notes: CardNote[] = [];
  const keep = setting.keep !== undefined ? keepOf(pending, row, setting.keep) : undefined;
  if (row.coveredBy !== undefined) notes.push({ text: `Covered by \u201c${row.coveredBy.choice?.label ?? row.coveredBy.part.subject}\u201d`, tone: "dim" });
  else {
    if (choice?.reach === "wider" && choice.hint !== undefined) notes.push({ text: choice.hint, tone: choice.warn === true ? "warn" : "text" });
    for (const { where, width } of row.widths) {
      const note = placeNote(part, where, width);
      if (note !== undefined && where.widths.length > 1) notes.push(note);
    }
    const said = setting.mode !== undefined ? modeWords(setting.mode).does : why;
    const kept = keep === undefined || setting.mode === "ask" ? "" : keep === "once" ? "kept for this call only" : keep === "run" ? "kept for this conversation" : `changes ${keepName(pending, keep)}`;
    const line = [said, kept].filter((each) => each !== undefined && each !== "").join(" \u00b7 ");
    if (line !== "") notes.push({ text: line, tone: "dim" });
    if (choice === undefined) notes.push({ text: "This could not be read well enough to keep an answer about it, so it is asked about every time.", tone: "dim" });
    const protection = part.where?.protected;
    if (protection !== undefined) notes.push({ text: `Protected: ${protection.patterns.join(", ") || "none"}`, tone: "dim" });
  }
  const mode = setting.mode !== undefined ? modeWords(setting.mode) : undefined;
  const lengths = keepable(pending) && choice !== undefined ? keepOptions(pending, keep ?? "once").filter((each) => !each.key.startsWith("add:")) : [];
  return {
    ...base,
    tone: row.coveredBy !== undefined ? "function" : toneOf(setting.mode),
    button: {
      icon: row.coveredBy !== undefined ? "check" : (mode?.icon ?? MODE_META.ask.icon),
      word: row.coveredBy !== undefined ? "covered" : (mode?.label ?? "asks"),
      mono: isFunctionName(setting.mode) && setting.mode !== SMART_FUNCTION,
      ...(keep !== undefined ? { keep: keep.startsWith("add:") ? layerNameOf(setOf(pending, keep)?.id ?? "") : keepName(pending, keep) } : {}),
      modes: ["allow", "ask", "deny", ...(unread(part) || choice === undefined ? [] : [SMART_FUNCTION, ...functions.filter((name) => name !== SMART_FUNCTION)])].map((each) => {
        const { icon, label, hint } = modeWords(each);
        const own = isFunctionName(each);
        return { key: each, label, hint, icon, tone: toneOf(each), on: setting.mode === each, ...(own ? { group: "A function decides", mono: each !== SMART_FUNCTION } : {}) };
      }),
      lengths: lengths.length > 1 ? [{ key: "", label: "Same as the rest", on: keep === undefined }, ...lengths.map(({ hint: _hint, ...each }) => ({ ...each, on: keep === each.key }))] : [],
      sets: lengths.length > 1 && !row.widths.some(({ width }) => isExactLinePlace(width.place)) ? setOptions(pending, keep) : [],
    },
    notes,
  };
}

/** Who decided a row and what else matters about it: `ask-first asks · no layer above names it`, `inside bash`. */
function whyOf(approval: CommandApproval, part: CommandPart): string | undefined {
  const notes: string[] = [];
  // Opened out of something that is not itself a row (`bash -c '…'`, `$( … )`): say so in words.
  if (part.within === undefined && part.via !== undefined && part.via.length > 0 && part.needOf === undefined) notes.push(`inside ${part.via.join(" \u203a ")}`);
  const { source, reason, entry } = part.decidedBy;
  const who = provenanceOf(approval, part);
  if (who !== undefined) notes.push(who);
  // The SUBJECT, not the program: a permission set that holds `git commit` does have lines that name git.
  else if (fellThrough(part)) notes.push(`no line names ${part.subject} \u2014 ${FALLBACK_ENTRIES[entry!]}`);
  // Beside a permission set's entry the policy keeps the built-in's reason after a dash; it is why the ask matters.
  if (source === "permissionSet" && reason.includes(" \u2014 ")) notes.push(reason.slice(reason.indexOf(" \u2014 ") + 3));
  // A function that could NOT answer says why once, under the rows (`reasonLines`).
  else if (source !== "permissionSet" && source !== "default" && source !== "function") notes.push(reason);
  const by = part.where?.protected?.by;
  if (by !== undefined) notes.push(by === part.where!.at ? `${by} is protected` : `${part.where!.at} is protected by ${by}`);
  return notes.length > 0 ? notes.join(" \u00b7 ") : undefined;
}

// --- the card ------------------------------------------------------------------------

export interface CardGroup {
  key: number;
  /** The CSS value of its hue. */
  hue: string;
  depth: number;
  /** Its words as they run. Absent for a tool with no line: its input is over the rows already. */
  pieces?: Piece[];
  note?: string;
  rows: CardRow[];
  /** What is known of its command's files, and the window that says more. */
  about?: AboutCommand;
}

/** A line of a tool's input: a field, or a stretch taken out or put in. */
export type InputLine = { kind: "field"; name: string; value: string } | { kind: "removed" | "added"; text: string };

export interface CardPress {
  verb: string;
  /** `stop`: it refuses. */
  tone: "go" | "stop" | "deny" | "plain";
  /** How long it keeps its answer, on the button; absent where every row says its own, or nothing is kept. */
  keep?: string;
  options: CardOption[];
}

export interface ApprovalCard {
  heading: string;
  title: string;
  asker?: string;
  segments?: LineSegment[];
  /** What is asked about, where there is no line. */
  input?: InputLine[];
  /** The whole input, as JSON. */
  full?: string;
  /** What its variables stand for. */
  values: ApprovalReason[];
  groups: CardGroup[];
  reasons: Array<ApprovalReason & { warn: boolean }>;
  main: CardPress;
  /** Deny — or Cancel, once the main button is not a yes to answer with a no. */
  other: CardPress;
  note?: { text: string; bad: boolean };
  /** What a press would change for more than this conversation. */
  changes: string[];
  /** The lines Allow would keep, by where they go. */
  rules: Array<{ title: string; lines: string[] }>;
}

interface Outcome {
  verb: string;
  stop: boolean;
  /** Whether Deny stands beside it. */
  asks: boolean;
  /** Whether a row takes the button's own length. */
  shared: boolean;
  note?: string;
}

function outcomeOf(pending: PendingApproval, rows: readonly RowState[]): Outcome {
  const unset = rows.length === 0 || rows.some((row) => row.setting.mode === undefined);
  const shared = rows.length === 0 || rows.some((row) => row.setting.keep === undefined);
  const fn = rows.find((row) => isFunctionName(row.setting.mode));
  if (rows.some((row) => row.setting.mode === "deny")) return { verb: "Refuse", stop: true, asks: false, shared: rows.some((row) => row.setting.mode !== undefined && row.setting.keep === undefined), note: "One part is denied, so the whole call is refused." };
  // The function that asked is not asked again about this call: it was unsure of it.
  if (pending.asker !== undefined && fn !== undefined) return { verb: "Allow", stop: false, asks: true, shared, note: `${permissionFunctionLabel(pending.asker)} was unsure about this call, so you still answer it. ${permissionFunctionLabel(fn.setting.mode!)} decides the next one.` };
  if (unset || rows.some((row) => row.setting.mode === "ask")) return { verb: "Allow", stop: false, asks: true, shared, ...(unset && rows.some((row) => row.setting.mode !== undefined) ? { note: "Allow and Deny answer the rows you have not set." } : {}) };
  return fn !== undefined ? { verb: "Continue", stop: false, asks: false, shared, note: "A function decides before this runs." } : { verb: "Run", stop: false, asks: false, shared };
}

/** The rows an answer has to speak for: every one that asks and no other settles. */
const answering = (rows: readonly RowState[]): RowState[] => rows.filter((row) => row.part.verdict === "asks" && row.coveredBy === undefined);

/** One row's answer when a button is pressed. */
function rowAnswer(pending: PendingApproval, row: RowState, press: "allow" | "deny", choices: CardChoices, stop: boolean): PartAnswer {
  const { mode } = row.setting;
  // Refusing never grants: a row nobody set keeps nothing.
  if (mode === undefined && press === "allow" && stop) return { part: row.index, decision: "deny", reach: "once" };
  const keep = keepOf(pending, row, row.setting.keep ?? choices[press]);
  const set = setOf(pending, keep);
  const asked = pending.asker !== undefined;
  const decision = mode === undefined || mode === "ask" || (asked && isFunctionName(mode)) ? press : isFunctionName(mode) ? "continue" : (mode as "allow" | "deny");
  return {
    part: row.index,
    decision,
    ...(mode !== undefined && mode !== decision ? { mode } : {}),
    reach: keep === "once" ? "once" : set !== undefined ? "add" : "run",
    ...aboutOf(row),
    ...(set !== undefined ? { ...(set.layer !== undefined ? { layer: set.layer } : {}), addTo: set.addTo } : {}),
  };
}

export interface ApprovalAnswer {
  decision: "allow" | "deny" | "continue";
  scope: ApprovalScope;
  extras?: ApprovalAnswerExtras;
}

/** What a press sends. Cancel refuses the call and keeps nothing anybody chose. */
export function approvalAnswerOf(pending: PendingApproval, choices: CardChoices, press: "allow" | "deny" | "cancel"): ApprovalAnswer {
  if (press === "cancel") return { decision: "deny", scope: "once" };
  const approval = pending.parts;
  // A call no part could be made of is answered whole.
  if (approval === undefined) return { decision: press, scope: choices[press] === "run" ? "workflow-run" : "once" };
  const rows = rowStates(approval, choices);
  const own = answering(rows);
  if (own.length === 0) return { decision: press, scope: "once" };
  const { stop } = outcomeOf(pending, own);
  const answers = own.map((row) => rowAnswer(pending, row, press, choices, stop));
  for (const row of rows) {
    if (row.coveredBy === undefined) continue;
    // Settled by another's lines: the same answer for this call, and nothing of its own to keep.
    const { decision, mode } = answers.find((answer) => answer.part === row.coveredBy!.index)!;
    answers.push({ part: row.index, decision, ...(mode !== undefined && decision === "continue" ? { mode } : {}), reach: "once" });
  }
  answers.sort((a, b) => a.part - b.part);
  return { decision: partAnswersDecision(approval, answers), scope: answers.some((answer) => answer.reach !== "once") ? "workflow-run" : "once", extras: { answers } };
}

/** An answer's lines as a permission set's file has them: `"write_file": { "build": "allow" }`. */
export function ruleLines(lines: AnswerLines): string[] {
  return Object.entries(lines).map(([line, places]) => {
    const at = Object.entries(places);
    const plain = at.length === 1 && at[0]![0] === PLACE_ANYWHERE;
    return `${JSON.stringify(line)}: ${plain ? JSON.stringify(at[0]![1]) : `{ ${at.map(([place, mode]) => `${JSON.stringify(place)}: ${JSON.stringify(mode)}`).join(", ")} }`}`;
  });
}

function rulesOf(pending: PendingApproval, choices: CardChoices): ApprovalCard["rules"] {
  const approval = pending.parts;
  if (approval === undefined) return [];
  const out = new Map<string, Set<string>>();
  for (const answer of approvalAnswerOf(pending, choices, "allow").extras?.answers ?? []) {
    const lines = linesOfAnswer(approval.parts[answer.part]!, answer);
    if (lines === undefined) continue;
    const set = answer.reach === "add" ? layerOptionsOf(pending).find((option) => option.addTo === answer.addTo && option.layer === answer.layer) : undefined;
    const title = set !== undefined ? `${set.name}${set.file !== "" ? `: ${shortFile(set.file)}` : ""}` : "This conversation";
    const held = out.get(title) ?? new Set<string>();
    for (const line of ruleLines(lines)) held.add(line);
    out.set(title, held);
  }
  return [...out].map(([title, lines]) => ({ title, lines: [...lines] }));
}

/** The references of a line whose value is never shown, by their names. */
function secretsOf(line: string): string[] {
  const names = [...line.matchAll(/\$(?:env:)?\{?([A-Za-z_]\w*)\}?|%([A-Za-z_]\w*)%/gi)].filter((match) => looksSecret(match[1] ?? match[2]!)).map((match) => match[0]);
  return [...new Set(names)];
}

/** What a line's variables stand for: `$dir is dist or build`. */
function valuesOf(approval: CommandApproval): ApprovalReason[] {
  const values = new Map<string, Set<string>>();
  for (const { name, value } of [...(approval.variables ?? []), ...approval.parts.flatMap((part) => part.variables ?? [])]) values.set(name, (values.get(name) ?? new Set<string>()).add(value));
  return [
    ...[...values].map(([name, each]): ApprovalReason => ({ pieces: [{ code: name }, " is ", ...[...each].flatMap((value, at): ReasonPiece[] => [...(at > 0 ? [" or "] : []), { code: value }])] })),
    ...secretsOf(approval.line).filter((name) => !values.has(name)).map((name): ApprovalReason => ({ pieces: [{ code: name }, " is not shown: its name looks like a secret\u2019s"] })),
  ];
}

const REMOVED = new Set(["old_string", "old_text", "old_str"]);
const ADDED = new Set(["new_string", "new_text", "new_str", "content"]);
const FIELD_ROOM = 400;

/** A tool's input as lines a person reads: what an edit takes out and puts in, and every other field by name. */
export function inputLines(input: PendingApproval["input"]): InputLine[] {
  return Object.entries(input).flatMap(([name, value]): InputLine[] => {
    if (typeof value === "string" && (REMOVED.has(name) || ADDED.has(name))) return [{ kind: REMOVED.has(name) ? "removed" : "added", text: value }];
    const text = typeof value === "string" ? value : JSON.stringify(value);
    return [{ kind: "field", name, value: text.length > FIELD_ROOM ? `${text.slice(0, FIELD_ROOM)}\u2026` : text }];
  });
}

/** The whole card, for a pending request and what was chosen on it. `functions`: the project's own, offered beside auto. */
export function approvalCard(pending: PendingApproval, choices: CardChoices, functions: readonly string[] = pending.functions ?? []): ApprovalCard {
  const approval = pending.parts;
  const rows = approval !== undefined ? rowStates(approval, choices) : [];
  const own = answering(rows);
  const outcome = outcomeOf(pending, own);
  const mcp = approval?.parts[0]?.kind === "mcp";
  const drawn = approval !== undefined && approval.parts.length > 0 && pending.command !== undefined && !mcp;
  // One group per command: a part that is another permission of the same words stands under the first.
  const heads = approval?.parts.flatMap((part, index) => (part.needOf === undefined ? [index] : [])) ?? [];
  const groups = heads.map((head, at): CardGroup => {
    const part = approval!.parts[head]!;
    let depth = 0;
    const seen = new Set<number>([head]);
    for (let up = part.within; up !== undefined && !seen.has(up) && approval!.parts[up] !== undefined; up = approval!.parts[up]!.within) {
      seen.add(up);
      depth++;
    }
    const parent = part.within !== undefined ? approval!.parts[part.within] : undefined;
    // Under a runner, the same words again would read as the line listed twice: it is what the runner runs.
    const repeats = parent?.text === part.text;
    const found = part.via?.at(-1) === "find" && part.paths !== undefined ? `whatever find matches under ${part.paths.join(", ")}` : undefined;
    // Written inside another command, it stands indented under it, which says so.
    const note = repeats ? undefined : found;
    const about = drawn ? aboutCommandOf(pending, part) : undefined;
    return {
      key: head,
      hue: hueOf(at),
      depth,
      ...(drawn ? { pieces: repeats ? [{ text: "what it runs", matched: false }] : partPieces(approval!.line, part, part.variables ?? approval!.variables) } : {}),
      ...(note !== undefined && drawn ? { note } : {}),
      rows: rows.filter((row) => row.index === head || row.part.needOf === head).map((row) => cardRow(pending, approval!, row, functions)),
      ...(about !== undefined ? { about } : {}),
    };
  });
  const canKeep = keepOptions(pending, "once").length > 1;
  const press = (which: "allow" | "deny", verb: string, tone: CardPress["tone"], split: boolean): CardPress => ({
    verb,
    tone,
    ...(split && canKeep ? { keep: keepName(pending, choices[which]), options: keepOptions(pending, choices[which]) } : { options: [] }),
  });
  const changes = outcome.shared
    ? ([["allow", outcome.verb], ...(outcome.asks ? [["deny", "Deny"]] : [])] as Array<["allow" | "deny", string]>).flatMap(([which, verb]) => {
        const set = setOf(pending, choices[which]);
        return set === undefined ? [] : [`${verb} changes ${set.name} (${LAYER_WORDS[set.addTo].reaches}): ${shortFile(set.file)}${set.target.shadowed === true ? ". A nearer copy of it still wins here" : ""}`];
      })
    : [];
  return {
    heading: drawn ? "Approve this command?" : "Approve this?",
    title: toolDisplayOf(pending.tool).title,
    ...(pending.asker !== undefined ? { asker: permissionFunctionLabel(pending.asker) } : {}),
    ...(drawn ? { segments: lineSegments(approval!.line, heads.map((head) => approval!.parts[head]!), approval!.variables) } : pending.command !== undefined && !mcp ? { segments: [{ kind: "glue", text: pending.command }] } : { input: inputLines(pending.input), full: JSON.stringify(pending.input, null, 2) }),
    values: drawn ? valuesOf(approval!) : [],
    groups,
    reasons: reasonLines(pending).map((line) => ({ ...reasonOf(line), warn: line.kind !== "stack" })),
    main: press("allow", outcome.verb, outcome.stop ? "stop" : "go", outcome.shared),
    other: outcome.asks ? press("deny", "Deny", "deny", outcome.shared) : { verb: "Cancel", tone: "plain", options: [] },
    ...(outcome.note !== undefined ? { note: { text: outcome.note, bad: outcome.stop } } : {}),
    changes,
    rules: rulesOf(pending, choices),
  };
}

// --- the reason line ------------------------------------------------------------

export type ReasonLine =
  /** `Permission set <name>: <b>git commit</b> asks` — `permission set` absent when the map has no file. */
  | { kind: "permissionSet"; permissionSet?: string; entries: string[] }
  /** The permission set holds no line for these subjects, and that is why they ask. */
  | { kind: "unheld"; permissionSet?: string; subjects: string[] }
  /**
   * The STACK the line was judged under (decision 0023 §2.6), oldest first — `ask-first +
   * project/build-safe, then this conversation` — in place of naming the set and its entries: each row says which
   * layer decided it.
   */
  | { kind: "stack"; layers: string[]; thisRun: boolean }
  /** A function a line names could not decide, so the person is asked — its own sentence. */
  | { kind: "function"; text: string }
  | { kind: "policy"; text: string };

/** The permission set's name as a person reads it: `feature/implementation/writes-asking`. */
export function permissionSetNameOf(pending: PendingApproval): string | undefined {
  if (pending.permissionSet?.id !== undefined) return pending.permissionSet.id;
  const reference = pending.parts?.permissionSet;
  return reference === undefined || reference === INLINE_PERMISSION_SET ? undefined : reference;
}

export function reasonLines(pending: PendingApproval): ReasonLine[] {
  const asking = pending.parts !== undefined ? askingParts(pending.parts) : [];
  if (asking.length === 0) return pending.reason !== undefined ? [{ kind: "policy", text: pending.reason }] : [];
  const permissionSet = permissionSetNameOf(pending);
  const named = permissionSet !== undefined ? { permissionSet } : {};
  const entries: string[] = [];
  const unheld: string[] = [];
  const policy: string[] = [];
  const failed: string[] = [];
  const add = (list: string[], value: string): void => void (list.includes(value) ? undefined : list.push(value));
  for (const part of asking) {
    if (part.decidedBy.source === "function") add(failed, part.decidedBy.reason);
    else if (part.decidedBy.source !== "permissionSet") add(policy, part.decidedBy.reason);
    else if (part.decidedBy.entry !== undefined) add(entries, part.decidedBy.entry);
    else add(unheld, part.subject);
  }
  const stack = [...(pending.parts?.stack ?? [])].reverse();
  const files = stack.filter((id) => id !== "runtime" && id !== "tools");
  const byStack = files.length > 0 && (entries.length > 0 || unheld.length > 0);
  return [
    ...(byStack ? [{ kind: "stack" as const, layers: files, thisRun: stack.includes("runtime") }] : []),
    ...(!byStack && entries.length > 0 ? [{ kind: "permissionSet" as const, ...named, entries }] : []),
    ...(!byStack && unheld.length > 0 ? [{ kind: "unheld" as const, ...named, subjects: unheld }] : []),
    ...failed.map((text) => ({ kind: "function" as const, text })),
    ...policy.map((text) => ({ kind: "policy" as const, text })),
  ];
}

// --- the approval prompt, called by a function ---------------------------------------

/**
 * A request `approve_tool_call` was handed, as the pending approval it is — for a caller that has the
 * function's inputs rather than the hub's request (the Components gallery). The line is drawn with the
 * ONE part being asked about as its one part (the rest of the line is glue: those parts are some other
 * function's, or no one's, to decide); a tool that is not the shell shows its arguments.
 */
export function pendingOfPrompt(requestId: string, prompt: string | undefined, raw: unknown): PendingApproval {
  const request = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const part = request["part"] !== null && typeof request["part"] === "object" ? (request["part"] as Record<string, unknown>) : undefined;
  const lineText = stringOf(request["line"]);
  const span = part?.["span"] as TextSpan | undefined;
  const tool = stringOf(request["tool"]) ?? "?";
  const subject = stringOf(request["subject"]) ?? stringOf(part?.["subject"]) ?? tool;
  const asker = stringOf(request["function"]);
  const input = (request["input"] ?? {}) as PendingApproval["input"];
  const base: PendingApproval = {
    requestId,
    tool,
    ...(lineText !== undefined ? { command: lineText } : {}),
    ...(prompt !== undefined ? { reason: prompt } : {}),
    input,
    ...(stringOf(request["task"]) !== undefined ? { taskId: stringOf(request["task"])! } : {}),
    ...(asker !== undefined ? { asker } : {}),
    project: "",
    at: 0,
  };
  if (lineText === undefined || part === undefined || span === undefined || typeof span.start !== "number" || typeof span.end !== "number") return base;
  // The program and its subcommand are what a person reads first: underlined, as a matched entry is.
  const text = stringOf(part["text"]) ?? lineText.slice(span.start, span.end);
  const program = stringOf(part["program"]);
  const sub = stringOf(part["subcommand"]);
  const head = program !== undefined ? text.indexOf(program) : -1;
  const headEnd = head >= 0 && sub !== undefined && text.indexOf(sub, head + program!.length) >= 0 ? text.indexOf(sub, head + program!.length) + sub.length : head >= 0 ? head + program!.length : -1;
  const asked: CommandPart = {
    span: { start: span.start, end: span.end },
    matched: head >= 0 ? [{ start: span.start + head, end: span.start + headEnd }] : [],
    text,
    kind: (stringOf(part["kind"]) ?? "command") as CommandPart["kind"],
    subject: stringOf(part["subject"]) ?? subject,
    verdict: "asks",
    decidedBy: { source: "function", ...(asker !== undefined ? { function: asker } : {}), reason: asker !== undefined ? `'${asker}' asks you` : "a function asks you" },
    widths: [],
  };
  const permissionSet = stringOf(request["permissionSet"]);
  return { ...base, parts: { line: lineText, dialect: "posix", parts: [asked], verdict: "asks", ...(permissionSet !== undefined ? { permissionSet } : {}) } };
}

const stringOf = (value: unknown): string | undefined => (typeof value === "string" && value.length > 0 ? value : undefined);


// --- the reasons, in words -------------------------------------------------------------

/** A list in words: `a`, `a and b`, `a, b and c` — each name set in bold. */
function namesOf(names: readonly string[]): ReasonPiece[] {
  return names.flatMap((name, at) => [...(at > 0 ? [at === names.length - 1 ? " and " : ", "] : []), { strong: name }]);
}

/**
 * A reason line as the surface says it: `Policy: …`; the stack, oldest first — `ask-first +
 * project/build-safe, then this conversation`; `Permission set feature/x: git commit asks`; `This state's
 * permission set holds no line for terraform, so it asks`.
 */
export function reasonOf(line: ReasonLine): ApprovalReason {
  if (line.kind === "policy") return { pieces: [`Policy: ${line.text}`] };
  if (line.kind === "function") return { pieces: [line.text] };
  if (line.kind === "stack") {
    const pieces: ReasonPiece[] = ["Judged by ", ...line.layers.flatMap((id, at): ReasonPiece[] => [...(at > 0 ? [" + "] : []), { code: id }])];
    return { pieces: line.thisRun ? [...pieces, ", then this conversation"] : pieces, testID: "approval-stack" };
  }
  const names = line.kind === "permissionSet" ? line.entries : line.subjects;
  const set: ReasonPiece[] = line.permissionSet !== undefined ? ["Permission set ", { code: line.permissionSet }] : ["This state\u2019s permission set"];
  return line.kind === "permissionSet"
    ? { pieces: [...set, ": ", ...namesOf(names), names.length === 1 ? " asks" : " ask"] }
    : { pieces: [...set, " holds no line for ", ...namesOf(names), names.length === 1 ? ", so it asks" : ", so they ask"] };
}
