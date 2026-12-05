/**
 * Buckets of permission sets, and the one question the composer asks of them: WHICH permission set is this map?
 * (decision 0007 §2 and §5.)
 *
 * The composer's four permission presets used to be FUNCTIONS — `tool.readOnly ? "allow" : "deny"` —
 * spent the moment they were clicked. They are files now (`$SYSTEM/permission-sets/*.json`, at the top level), a bucket
 * is a folder of them, and "which preset is this" became "which permission set IN THE CURRENT BUCKET does
 * this map exactly match". That is {@link matchPermissionSet}, and it is the whole of what a label is:
 *
 * **A label is a match, never a memory.** Nothing records that a map began as `read-only`. The chip
 * reads a permission set's name while the map IS that permission set's — the same tools held, the same mode and
 * the same implementation on each, the same command subjects, the same `other` — and `custom` the
 * moment one line differs.
 *
 * Pure, and in `shared`, because both sides ask: main words the chip before anything is opened
 * (`ChatPlanView.effective.permissions`), and the renderer asks again for whichever bucket the
 * person has picked.
 */
import { modeWord, sameMode, SMART_MODE, type PermissionModeDecl, type ToolImplementation, type PermissionSetMode } from "./operationVocabulary";
import { holdsTool, MODE_WHEN_UNSET, modeDeclOf, parsePermissionSet, type PermissionSet, type PermissionSetDecl } from "./permissionSets";
import { RESERVED_LAYER_IDS } from "./permissionLayers";
import type { SetLayer } from "./view";
import { parseToolFlagSubject } from "./toolFlags";

/** The bucket a conversation opens on when nothing it inherits is any bucket's permission set: the top level. */
export const DEFAULT_PERMISSION_SET_BUCKET = "";

/** One permission set a card can offer: where it lives, which layer supplied it, and the map itself. */
export interface PermissionSetChoice {
  /** `<bucket>/<name>`, or `<name>` at the top level — what follows `$/permission-sets/` in a reference. */
  id: string;
  /** The folder path, `/`-separated; `""` at the top level. A bucket may nest (`feature/implementation`). */
  bucket: string;
  name: string;
  /** The layer whose file this is — the first on the search path to hold the id. */
  layer: SetLayer;
  /** The map, references already followed. What picking the row writes. */
  decl: PermissionSetDecl;
}

// --- the match ---------------------------------------------------------------

/**
 * A permission set reduced to what it SAYS, in one order — two permission sets are the same iff these are equal.
 *
 *  - only HELD tools count ({@link holdsTool}): a mode for a tool the list does not offer is
 *    not a line of the map;
 *  - a tool `registered` does not list is left out on BOTH sides. A map carrying a line for something
 *    this project no longer registers is stale rather than custom, and letting a dead key hold the
 *    label at `custom` for ever would make every permission set un-selectable-looking for no reason the
 *    reader could see;
 *  - a line with no mode reads as {@link MODE_WHEN_UNSET}, and an implementation nobody chose is
 *    ours — which is how each is drawn, so what matches is what is on the screen.
 */
export function permissionSetSignature(permissionSet: PermissionSet, registered?: readonly string[]): string {
  const known = registered === undefined ? undefined : new Set(registered);
  // A line as written (`modeDeclOf`): its places and an `unavailable` are what it says too.
  const lines: Array<[string, PermissionModeDecl, ToolImplementation | ""]> = [];
  for (const [subject, entry] of Object.entries(permissionSet.entries)) {
    if (entry.kind === "tool") {
      if (known !== undefined && !known.has(subject)) continue;
      if (entry.unavailable === true) lines.push([subject, modeDeclOf(entry), ""]);
      if (!holdsTool(permissionSet, subject)) continue;
      lines.push([subject, modeDeclOf(entry), entry.implementation ?? "app"]);
    } else if (entry.kind === "tool-flag") {
      // A flag line refines its tool (decision 0032, ruling 1a): stale with it where the tool is.
      const tool = parseToolFlagSubject(subject)?.tool;
      if (known !== undefined && tool !== undefined && !known.has(tool)) continue;
      lines.push([subject, modeDeclOf(entry), ""]);
    } else {
      lines.push([subject, modeDeclOf(entry), ""]);
    }
  }
  lines.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return JSON.stringify(inKeyOrder({ lines, other: permissionSet.other ?? MODE_WHEN_UNSET }));
}

/**
 * `value` with every object's keys in one order: a line's places say the same thing in any order, and
 * a map lowered from a state wrote `read_process`'s `owner` before its `**` where the file has them the
 * other way round, so the shipped read-only matched itself as `custom` (2026-12-04).
 */
function inKeyOrder(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(inKeyOrder);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, inKeyOrder((value as Record<string, unknown>)[key])]),
  );
}

/** Do two permission sets say exactly the same thing? See {@link permissionSetSignature}. */
export function samePermissionSet(a: PermissionSet, b: PermissionSet, registered?: readonly string[]): boolean {
  return permissionSetSignature(a, registered) === permissionSetSignature(b, registered);
}

/**
 * Which permission set of `bucket` this map IS, or `undefined` for one that is nobody's — `custom`.
 *
 * A map that holds nothing at all matches nothing: "no tools were declared" is not a permission set, and a
 * bucket could otherwise claim every undeclared conversation with an empty file.
 */
export function matchPermissionSet(
  current: PermissionSet,
  choices: readonly PermissionSetChoice[],
  bucket: string,
  registered?: readonly string[],
): PermissionSetChoice | undefined {
  if (Object.keys(current.entries).length === 0) return undefined;
  const signature = permissionSetSignature(current, registered);
  return choices.find((choice) => choice.bucket === bucket && permissionSetSignature(parsePermissionSet(choice.decl).permissionSet, registered) === signature);
}

/**
 * The bucket a conversation opens on: the bucket of the permission set its state names.
 *
 * A loaded state holds the list and block its permission set LOWERED to — the reference it was written as
 * is gone by the time anybody plans a message — so "the permission set its state names" is found the way
 * every label here is, by match: the first bucket holding a permission set this map exactly is, the default
 * bucket tried first. A state that names none, or starts from one and says more, opens on the top level.
 */
export function bucketOf(current: PermissionSet, choices: readonly PermissionSetChoice[], registered?: readonly string[]): string {
  const buckets = [DEFAULT_PERMISSION_SET_BUCKET, ...choices.map((choice) => choice.bucket)];
  for (const bucket of new Set(buckets)) {
    if (matchPermissionSet(current, choices, bucket, registered) !== undefined) return bucket;
  }
  return DEFAULT_PERMISSION_SET_BUCKET;
}

// --- the words ---------------------------------------------------------------

/**
 * What the SHIPPED permission sets are called and what each is for.
 *
 * A permission set file is a map from a subject to a mode and nothing else (decision 0007 §1), so it has
 * nowhere to keep a sentence about itself. These are the words for the files JaiRA ships, kept
 * beside the code that ships them — the same arrangement as a tool's `label` and `hint` in
 * `toolVocabulary.ts`. A permission set anybody else writes is called by its file name and described by
 * what is in it ({@link permissionSetSummary}).
 */
const SHIPPED_PERMISSION_SET_WORDS: Readonly<Record<string, { label: string; hint: string; glyph: PermissionSetMode }>> = {
  "ask-first": { label: "ask first", hint: "stop and ask before every call", glyph: "ask" },
  "read-only": { label: "read-only", hint: "reading goes ahead, anything that writes is refused", glyph: "deny" },
  "read-only-scratch": { label: "read-only, with scratch", hint: "as read-only, but the agent may write in its own folder", glyph: "deny" },
  "auto": { label: "auto", hint: "each call judged by the smart function, which asks you when unsure", glyph: SMART_MODE },
  "full": { label: "full access", hint: "anything, without asking", glyph: "allow" },
  "control/ask-first": { label: "ask first", hint: "ask before starting, moving or answering anything", glyph: "ask" },
  "control/read-only": { label: "read-only", hint: "may look at tasks and workflows; starts and moves nothing", glyph: "deny" },
  "control/auto": { label: "auto", hint: "each call judged by the smart function, which asks you when unsure", glyph: SMART_MODE },
  "control/full": { label: "full access", hint: "steer without asking", glyph: "allow" },
};

/** The order the shipped NAMES are listed in, strictest-sounding first — the order the presets had. */
const SHIPPED_NAME_ORDER: readonly string[] = ["ask-first", "read-only", "read-only-scratch", "auto", "full"];

/**
 * The permission sets of one bucket, in the order its rows are drawn: the names that ship in the order
 * the presets always had (scratch beside the read-only it widens), then anybody else's by name.
 */
export function permissionSetsOfBucket(choices: readonly PermissionSetChoice[], bucket: string): PermissionSetChoice[] {
  const rank = (choice: PermissionSetChoice): number => permissionSetRank(choice.name);
  return choices
    .filter((choice) => choice.bucket === bucket)
    .sort((a, b) => rank(a) - rank(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * The MODE whose glyph stands beside a permission set's name — a shut lock, a shield, a star, an open lock.
 *
 * The shipped ones are told, because `control`'s four all refuse everything else and would
 * otherwise all wear the shield. Anybody else's wears the glyph of its `other`, which is the one line
 * every permission set has.
 */
export function permissionSetGlyph(choice: PermissionSetChoice): PermissionSetMode {
  return SHIPPED_PERMISSION_SET_WORDS[choice.id]?.glyph ?? parsePermissionSet(choice.decl).permissionSet.other ?? MODE_WHEN_UNSET;
}

/** The icon a set wears in the browser when its file names none and it is not one that ships (decision 0023 §4.1). */
export const GENERIC_PERMISSION_SET_ICON = "layers";

/**
 * The icon a set FILE wears in the set browser (decision 0023 §4.1, ruling 10: "each permission set is
 * a file on a path, each one has an icon"). The decision does not say where it comes from; it is:
 *
 *  1. the file's own `"icon"` key (`PERMISSION_SET_ICON_KEY`) — a glyph name from the app's icon set,
 *     or a mode word for that mode's glyph;
 *  2. else, for a set that ships, the mode word of its glyph ({@link permissionSetGlyph}: `ask`,
 *     `deny`, `smart`, `allow`) — the glyph its row already wears in the composer;
 *  3. else {@link GENERIC_PERMISSION_SET_ICON}.
 *
 * A mode word (`ask`, `deny`, `allow`, or a function's name such as `smart`) is drawn as that mode's
 * glyph, anything else as the icon of that name. `own` is the file's own text read, before references.
 */
export function permissionSetIconOf(id: string, own: unknown): string {
  const named = own !== null && typeof own === "object" && !Array.isArray(own) ? (own as Record<string, unknown>)["icon"] : undefined;
  if (typeof named === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(named.trim())) return named.trim();
  const shipped = SHIPPED_PERMISSION_SET_WORDS[id]?.glyph;
  return shipped !== undefined ? modeWord(shipped) : GENERIC_PERMISSION_SET_ICON;
}

/**
 * What a set FILE says it is for, in one line — the second line of its row in the composer's set list
 * (2026-11-14): its own `"description"` (`PERMISSION_SET_DESCRIPTION_KEY`), else a shipped preset's
 * words, else nothing (the list then says how many lines it writes). `own` is the file's own text read.
 */
export function permissionSetDescriptionOf(id: string, own: unknown): string | undefined {
  const named = own !== null && typeof own === "object" && !Array.isArray(own) ? (own as Record<string, unknown>)["description"] : undefined;
  if (typeof named === "string" && named.trim() !== "" && !/[\r\n]/.test(named)) return named.trim();
  return SHIPPED_PERMISSION_SET_WORDS[id]?.hint;
}

/** Where a set's NAME sits among the sets of its bucket: the names that ship in the presets' order, then everybody else's (by name, after). */
export function permissionSetRank(name: string): number {
  const at = SHIPPED_NAME_ORDER.indexOf(name);
  return at === -1 ? SHIPPED_NAME_ORDER.length : at;
}

const SHIPPED_BUCKET_HINTS: Readonly<Record<string, string>> = {
  control: "its own four — the task and workflow tools only",
};

/** What a permission set is called on a row and on the chip. */
export function permissionSetLabel(choice: Pick<PermissionSetChoice, "id" | "name">): string {
  return SHIPPED_PERMISSION_SET_WORDS[choice.id]?.label ?? choice.name;
}

/**
 * A permission set in a line, from what is in it: `9 lines · all ask`, `7 lines · other deny`.
 *
 * "All" only when every line AND `other` agree, because that is the one case where the count is the
 * less interesting half. A set that writes no `other` says so — `4 lines · no other` — since what it
 * leaves out falls through to the sets under it (decision 0023 §2.3), and is not asked about.
 */
export function permissionSetSummary(permissionSet: PermissionSet): string {
  const modes = Object.values(permissionSet.entries).map((entry) => entry.mode ?? MODE_WHEN_UNSET);
  const count = `${modes.length} ${modes.length === 1 ? "line" : "lines"}`;
  if (permissionSet.other === undefined) return `${count} · no other`;
  const other = permissionSet.other;
  return modes.length > 0 && modes.every((mode) => sameMode(mode, other)) ? `${count} · all ${modeWord(other)}` : `${count} · other ${modeWord(other)}`;
}

/** The sentence under a permission set's name: the shipped words for a shipped file, a summary otherwise. */
export function permissionSetHint(choice: PermissionSetChoice): string {
  const shipped = choice.layer === "system" ? SHIPPED_PERMISSION_SET_WORDS[choice.id]?.hint : undefined;
  return shipped ?? permissionSetSummary(parsePermissionSet(choice.decl).permissionSet);
}

// --- the hierarchy ------------------------------------------------------------

/** One row of the bucket picker. */
export interface PermissionSetBucket {
  /** The folder path — `feature/implementation`. */
  path: string;
  /** Its own name — `implementation`. */
  name: string;
  /** How far in it sits: 0 for a top-level bucket. */
  depth: number;
  /**
   * The layer that DEFINES it: the furthest-back layer any of its permission sets comes from, so a shipped
   * bucket with one file overridden here is still the shipped bucket. A folder holding only other
   * buckets takes it from what is inside.
   */
  layer: SetLayer;
  /** The permission sets directly in it. */
  permissionSets: PermissionSetChoice[];
  /** What it holds, in a line. */
  hint: string;
}

const LAYER_DEPTH: Readonly<Record<SetLayer, number>> = { system: 0, base: 1, project: 2, machine: 3, projectMachine: 4, you: 5, projectYou: 6 };

/**
 * The bucket hierarchy, parents before children, siblings by name.
 *
 * A folder that only holds other buckets is listed too — `feature`, above
 * `feature/implementation` — because the picker draws the tree and a child indented under nothing
 * reads as a mistake.
 */
export function permissionSetBuckets(choices: readonly PermissionSetChoice[]): PermissionSetBucket[] {
  const paths = new Set<string>();
  for (const choice of choices) {
    const parts = choice.bucket.split("/");
    for (let i = 1; i <= parts.length; i++) paths.add(parts.slice(0, i).join("/"));
  }
  // Segment-wise, so the top level (`""`) sorts first, `control` ahead of `control_x`, and a child directly under its parent.
  const ordered = [...paths].sort((a, b) => {
    const left = a.split("/");
    const right = b.split("/");
    for (let i = 0; i < Math.min(left.length, right.length); i++) {
      if (left[i] !== right[i]) return left[i]! < right[i]! ? -1 : 1;
    }
    return left.length - right.length;
  });
  return ordered.map((path) => {
    const own = permissionSetsOfBucket(choices, path);
    const under = choices.filter((choice) => choice.bucket === path || choice.bucket.startsWith(`${path}/`));
    const inside = ordered.filter((other) => other.startsWith(`${path}/`) && !other.slice(path.length + 1).includes("/")).length;
    const layer = under.reduce<SetLayer>((deepest, choice) => (LAYER_DEPTH[choice.layer] < LAYER_DEPTH[deepest] ? choice.layer : deepest), "projectYou");
    const counted = `${own.length} ${own.length === 1 ? "permission set" : "permission sets"}`;
    const hint =
      (layer === "system" ? SHIPPED_BUCKET_HINTS[path] : undefined) ??
      (inside > 0 ? `${counted}, and ${inside} ${inside === 1 ? "bucket" : "buckets"} inside` : own.map(permissionSetLabel).join(" · "));
    return { path, name: bucketNameOf(path), depth: path.split("/").length - 1, layer, permissionSets: own, hint };
  });
}

/**
 * What a bucket is called on a row: its own folder's name, and {@link TOP_LEVEL_BUCKET_NAME} for the
 * sets directly in `permission-sets/` — the conversation presets. The top level sits beside the
 * buckets rather than over them: a set is in exactly one place, and `control/` is not inside
 * `read-only`'s.
 */
export function bucketNameOf(path: string): string {
  return path === "" ? TOP_LEVEL_BUCKET_NAME : path.slice(path.lastIndexOf("/") + 1);
}

/** The top level's name on a row. */
export const TOP_LEVEL_BUCKET_NAME = "top level";

/** A layer, as the picker names it beside a bucket. */
export const PERMISSION_SET_LAYER_LABELS: Readonly<Record<SetLayer, string>> = {
  system: "built in",
  base: "all projects",
  project: "this project",
  machine: "this machine",
  projectMachine: "this project on this machine",
  you: "just you",
  projectYou: "you in this project",
};

// --- keeping a map as a new permission set ------------------------------------------

/**
 * Is this a name a permission set FILE can have? One path segment, the characters a reference can carry.
 *
 * Returns what is wrong with it, or `undefined`. Shared so the form that asks and the write that
 * refuses say the same sentence.
 */
export function permissionSetNameProblem(name: string): string | undefined {
  if (name.length === 0) return "a permission set needs a name";
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name)) return "a name is letters, digits, '-', '_' and '.', starting with a letter or a digit";
  return undefined;
}

/** The same for a bucket path: `""` for the top level, or one or more such segments. */
export function permissionSetBucketProblem(bucket: string): string | undefined {
  if (bucket.length === 0) return undefined;
  for (const segment of bucket.split("/")) {
    if (permissionSetNameProblem(segment) !== undefined) return `'${bucket}' is not a bucket — each folder is letters, digits, '-', '_' and '.'`;
  }
  return undefined;
}

/**
 * What is wrong with a set at `bucket` called `name`, or `undefined`: the bucket's and the name's
 * problems, and at the top level a name a stack already uses for a layer that is no file (`tools`,
 * `runtime`, `inline` — `RESERVED_LAYER_IDS`).
 */
export function permissionSetPlaceProblem(bucket: string, name: string): string | undefined {
  const problem = permissionSetBucketProblem(bucket) ?? permissionSetNameProblem(name);
  if (problem !== undefined) return problem;
  if (bucket === "" && RESERVED_LAYER_IDS.includes(name)) return `'${name}' names a layer of every stack — put it in a bucket, or call it something else`;
  return undefined;
}

/** A set's id from where it is: `<bucket>/<name>`, or the bare name at the top level. */
export function permissionSetIdAt(bucket: string, name: string): string {
  return bucket === "" ? name : `${bucket}/${name}`;
}
