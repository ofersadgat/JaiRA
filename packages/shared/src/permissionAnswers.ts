/**
 * What an answer to an approval is ABOUT (decision 0007 §4, decision 0023 §4.4, both amended
 * 2026-12-30): the PERMISSION the call was missing — "Write files", "Push", "Run code" — at a PLACE,
 * and not the tool or the command it happened to use. `echo x > build/a.txt`, `tee build/a.txt` and
 * `edit` all want `edit, write_file` at `build/a.txt`, so one answer settles all three.
 *
 * Nothing here is a new kind of rule. A permission is a few of the set's own LINES, a place is a
 * place on them, and an answer is those lines at that place: what "for this conversation" keeps
 * (`CommandGrants`), what "Change a permission set" writes, and what "Show rules" prints are the one
 * expansion, {@link linesOfAnswer}. The card picks a choice; the host expands it again from the part it
 * recorded, so a screen can never write a line the part did not offer.
 */
import type { CommandPart, PartAnswer } from "./commandParts";
import { normalizeSubject, OTHER_SUBJECT, SCRIPT_SUBJECT, SET_ENV_SUBJECT, SHELL_TOOL, UNPARSED_SUBJECT } from "./permissionSets";
import { isMachineAddress, machineAddress, THIS_MACHINE } from "./machineAddress";
import { addressOn, compareRank, namesMachineOf, OWNER_ALIAS, PLACE_ANYWHERE, placeKindOf, placeRank, placeWidthsOf, type PlaceOptions, type PlaceWidth, type PlaceWidthOptions } from "./places";
import { kindOfKey, kindedPlace, type ResourcePlaces } from "./resources";
import { DEFAULT_TOOL_RESOURCES, RESOURCES, toolResourcesOf } from "./resourceVocabulary";
import { parseRunnerSubject } from "./commandRunners";
import { parseToolFlagSubject } from "./toolFlags";
import { mcpServerSubject, parseMcpSubject } from "./mcp";
import { absolutize, normalizePath } from "./scopes";
import { TOOL_SPEC_BY_NAME, type PlaceKind, type ToolSpec } from "./toolVocabulary";

/** One permission an answer may be about. */
export interface PermissionChoice {
  /** `asked`, `only:<line>`, `more:<line>`, `all`, `any-command`. */
  id: string;
  /** "Write files", "Only sed", "All file access". */
  label: string;
  /** The set's lines it is — `["edit", "write_file"]`. */
  lines: string[];
  /** Against what the call asked for. */
  reach: "asked" | "narrower" | "wider";
  /** The word before its place: "Read files *in* src", "Push *to* main". */
  prep: "in" | "from" | "to" | "of";
  /** So wide that the card says so in its warning colour. */
  warn?: true;
  /** What it covers that was not asked, in a sentence. */
  hint?: string;
}

/** Each access as an instruction (`resourceVocabulary.ts` has the nouns). */
const ACCESS_WORDS: Readonly<Record<string, { label: string; prep?: PermissionChoice["prep"] }>> = {
  "files.read": { label: "Read files" },
  "files.search": { label: "Search files" },
  "files.write": { label: "Write files" },
  "files.artifacts": { label: "Publish artifacts" },
  "files.skills": { label: "Use skills" },
  "sites.search": { label: "Search the web" },
  "sites.fetch": { label: "Fetch pages", prep: "from" },
  "repositories.read": { label: "Read merge requests and pipelines", prep: "of" },
  "repositories.write": { label: "Change merge requests", prep: "of" },
  "repositories.push": { label: "Push", prep: "to" },
  "repositories.merge": { label: "Merge", prep: "to" },
  "programs.see": { label: "See what runs" },
  "programs.run": { label: "Run commands" },
  "programs.open": { label: "Open apps" },
  "programs.control": { label: "Control programs" },
  "programs.install": { label: "Install software" },
  "programs.screen": { label: "Take pictures of the screen" },
  "machine.read": { label: "Read this machine's settings" },
  "machine.change": { label: "Change this machine's settings" },
  "machine.power": { label: "Restart or shut down" },
  "machine.clipboard": { label: "Use the clipboard" },
  "workflows.see": { label: "See tasks and workflows" },
  "workflows.start": { label: "Start tasks" },
  "workflows.move": { label: "Move tasks" },
  "workflows.control": { label: "Control tasks" },
};

/** Every access of a resource at once, where it is worth offering. */
const ALL_WORDS: Readonly<Record<string, { label: string; hint: string }>> = {
  files: { label: "All file access", hint: "Wider than asked: read, search and write, with any tool" },
  repositories: { label: "Push and merge", hint: "Wider than asked: merging into it too" },
  programs: { label: "All program access", hint: "Wider than asked: see, open, stop and type into programs" },
  machine: { label: "All machine access", hint: "Wider than asked: every setting of this machine" },
  workflows: { label: "All task access", hint: "Wider than asked: start, move and stop tasks" },
};

/** The tool's lines that are the same access at the same kind of place: `write_file` is `edit` and `write_file`. */
function accessLines(access: string, kind: PlaceKind | undefined): string[] {
  return Object.keys(DEFAULT_TOOL_RESOURCES).filter((tool) => DEFAULT_TOOL_RESOURCES[tool]!.includes(access) && TOOL_SPEC_BY_NAME.has(tool) && tool !== SHELL_TOOL && placeKindOf(tool) === kind);
}

const unique = (lines: readonly string[]): string[] => [...new Set(lines)];
const sameLines = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((line) => b.includes(line));

/**
 * The permissions an answer about `part` may be, the one it asked for first, then the narrower ones,
 * then the wider ones. Empty for a part nothing can be kept about.
 */
export function permissionChoicesOf(part: CommandPart): PermissionChoice[] {
  const out: PermissionChoice[] = [];
  const add = (choice: Omit<PermissionChoice, "prep"> & { prep?: PermissionChoice["prep"] }): void => {
    if (choice.lines.length === 0 || out.some((held) => sameLines(held.lines, choice.lines))) return;
    out.push({ prep: "in", ...choice });
  };
  const anyCommand = (prep: PermissionChoice["prep"] = "in"): void =>
    add({ id: "any-command", label: "Run any command", lines: [SCRIPT_SUBJECT, SHELL_TOOL, UNPARSED_SUBJECT], reach: "wider", prep, warn: true, hint: "Much wider than asked: any command, readable or not" });
  const only = (line: string, prep?: PermissionChoice["prep"]): void => add({ id: `only:${line}`, label: `Only ${line}`, lines: [line], reach: "narrower", ...(prep !== undefined ? { prep } : {}) });

  if (part.widths.length === 0) return [];
  const first = part.widths[0]!;

  // What could not be read.
  if (part.kind === "unparsed" || first === UNPARSED_SUBJECT) {
    add({ id: "asked", label: "Run unreadable code", lines: [UNPARSED_SUBJECT], reach: "asked", prep: "from" });
    anyCommand("from");
    return out;
  }
  if (part.kind === "env") {
    const name = part.subject.slice(SET_ENV_SUBJECT.length + 1);
    add({ id: "asked", label: `Set ${name}`, lines: [first], reach: "asked" });
    add({ id: "all", label: "Set any variable", lines: [SET_ENV_SUBJECT], reach: "wider", hint: "Wider than asked: any variable" });
    return out;
  }
  if (part.kind === "mcp") {
    const parsed = parseMcpSubject(first);
    const server = parsed !== undefined ? mcpServerSubject(parsed.server) : undefined;
    add({ id: "asked", label: parsed?.tool !== undefined ? `Use ${parsed.tool}, from ${parsed.server}` : `Use ${first}`, lines: [first], reach: "asked" });
    if (server !== undefined) add({ id: "all", label: `Use every ${parsed!.server} tool`, lines: [server], reach: "wider", warn: true, hint: `Wider than asked: every tool ${parsed!.server} has` });
    return out;
  }
  if (part.kind === "runner") {
    const program = parseRunnerSubject(first)?.program ?? first;
    add({ id: "asked", label: `Run things with ${program}`, lines: [first], reach: "asked" });
    for (const line of part.widths.slice(1)) add({ id: `more:${line}`, label: "Run things with any runner", lines: [line], reach: "wider", hint: "Wider than asked: every command runner" });
    return out;
  }
  const flagged = parseToolFlagSubject(first);
  if (flagged !== undefined) {
    // `shell --run_in_background npm run dev`, then `… npm`, then the bare line.
    part.widths.forEach((line, index) => {
      const each = parseToolFlagSubject(line);
      const background = each?.tool === SHELL_TOOL && each.flags[0]?.name === "run_in_background";
      const label = background ? (each.command !== undefined ? `Keep ${each.command} running` : "Keep any command running") : `Use ${line}`;
      add({ id: index === 0 ? "asked" : `more:${line}`, label, lines: [line], reach: index === 0 ? "asked" : "wider", ...(index > 0 ? { hint: "Wider than asked" } : {}) });
    });
    return out;
  }
  if (part.kind === "script") {
    add({ id: "asked", label: "Run code", lines: [SCRIPT_SUBJECT], reach: "asked", prep: "from" });
    for (const name of part.names ?? []) only(name, "from");
    anyCommand("from");
    return out;
  }
  if (part.kind === "tool" || part.kind === "redirect") {
    const tool = part.subject;
    const kind = placeKindOf(tool);
    const access = toolResourcesOf(tool)[0];
    const words = access !== undefined ? ACCESS_WORDS[access] : undefined;
    // A network command's place is its site, as `web_fetch`'s is.
    const lines = access !== undefined ? unique([...accessLines(access, kind), tool]) : [tool];
    add({ id: "asked", label: words?.label ?? `Use ${tool}`, lines, reach: "asked", ...(words?.prep !== undefined ? { prep: words.prep } : {}) });
    // Another permission of a command is not narrowed to the program: `cp` allowed to read is `cp` allowed to write.
    if (part.needOf === undefined) for (const name of part.names ?? []) only(name, words?.prep);
    // A direct call: this one tool, and not the others that do the same.
    if (lines.length > 1 && part.kind === "tool" && first === tool) only(tool, words?.prep);
    const resource = access !== undefined ? RESOURCES.find((each) => access.startsWith(`${each.id}.`)) : undefined;
    const all = resource !== undefined ? ALL_WORDS[resource.id] : undefined;
    if (all !== undefined) {
      const every = unique(resource!.accesses.filter((each) => !["artifacts", "skills"].includes(each.id)).flatMap((each) => accessLines(`${resource!.id}.${each.id}`, kind)));
      if (resource!.id === "repositories") every.push(...(kind === "branch" ? ["git push"] : []));
      if (every.length > lines.length) add({ id: "all", label: all.label, lines: unique([...every, ...lines]), reach: "wider", hint: all.hint, ...(words?.prep !== undefined ? { prep: words.prep } : {}) });
    }
    return out;
  }
  // A command: `git push` is the push permission; anything else is running that program.
  const words = first.split(" ");
  if (words[0] === "git" && words[1] === "push") {
    add({ id: "asked", label: "Push", lines: ["git push", "git_push"], reach: "asked", prep: "to" });
    only("git push", "to");
    add({ id: "all", label: ALL_WORDS["repositories"]!.label, lines: ["git push", "git_push", "git_merge"], reach: "wider", prep: "to", hint: ALL_WORDS["repositories"]!.hint });
    return out;
  }
  add({ id: "asked", label: `Run ${first}`, lines: [first], reach: "asked" });
  for (const line of part.widths.slice(1)) add({ id: `more:${line}`, label: `Run any ${line} command`, lines: [line], reach: "wider", hint: `Wider than asked: everything ${line} does` });
  anyCommand();
  return out;
}

// --- the places ----------------------------------------------------------------------------------

// The part of a file rule that says which files, whatever folder: `**/*.pem` and `*.pem` are `*.pem`, `keys/**/*.pem` too.
function fileTailOf(rule: string): string | undefined {
  const text = rule.trim().replace(/\\/g, "/");
  if (text.endsWith("/**") || !/[*?{]/.test(text)) return undefined;
  const at = text.lastIndexOf("**/");
  if (at >= 0) return text.slice(at + 3);
  return text.includes("/") ? undefined : text;
}

/** The nearest folder that holds every one of `paths` — absolute, or under `root`. */
function commonFolderOf(paths: readonly string[], root: string | undefined): string | undefined {
  const parts = paths.map((path) => (root !== undefined ? absolutize(path, root) : normalizePath(path)).split("/").slice(0, -1));
  const shared: string[] = [];
  for (let i = 0; i < parts[0]!.length; i++) {
    if (!parts.every((each) => each[i]?.toLowerCase() === parts[0]![i]!.toLowerCase())) break;
    shared.push(parts[0]![i]!);
  }
  return shared.filter((part) => part !== "").length < 1 || (shared.length === 1 && /^[a-z]:$/i.test(shared[0]!)) ? undefined : shared.join("/");
}

/** What {@link answerPlacesOf} reads beside the call's places. */
export interface AnswerPlaceOptions extends PlaceWidthOptions {
  /** The places on the lines that judged it that would still ask or refuse: an answer has to outrank the one its call matches. */
  rules?: readonly string[];
  /** The rule that asked, when a place did — what "any .pem" is offered from. */
  asked?: string | undefined;
}

/**
 * The places an answer about `calls` may be kept at (decision 0023 §3.8, amended 2026-12-30), narrowest
 * first — each one enough that the SAME call does not ask again:
 *
 *  - it holds every place the call is about: `rm a/x b/y` is offered both files, the folder that holds
 *    them, the project — never `a/x` alone;
 *  - it outranks the rule the call matched. `$PROJECT` alone would leave a rule that asks about every
 *    `.pem` speaking for `certs/dev.pem`, so that width also carries the project's `.pem` files
 *    ({@link PlaceWidth.also}); rules for files the call is not about are left alone, and still ask.
 *
 * Where a rule about a kind of file asked, the kind is offered too: every `.pem` in `certs`, every `.pem`.
 */
export function answerPlacesOf(kind: PlaceKind, calls: readonly string[], options: AnswerPlaceOptions = {}): PlaceWidth[] {
  const about = unique(calls);
  if (about.length === 0) return [];
  const covers = (place: string): boolean => about.every((call) => placeRank(kind, place, call, options) !== undefined);
  const candidates: PlaceWidth[] = [];
  const push = (width: PlaceWidth): void => {
    if (!candidates.some((held) => held.place === width.place)) candidates.push(width);
  };
  const each = about.map((call) => placeWidthsOf(kind, call, options));
  if (about.length > 1) {
    const own = unique(each.flatMap((widths) => (widths[0] !== undefined ? [widths[0].place] : [])));
    const labels = each.flatMap((widths) => (widths[0]?.label !== undefined ? [widths[0].label] : []));
    if (own.length > 1 && !own.includes(PLACE_ANYWHERE)) push({ width: "these", place: own[0]!, also: own.slice(1), ...(labels.length > 0 ? { label: labels.length === 2 ? labels.join(" and ") : `${labels[0]} and ${labels.length - 1} more` } : {}) });
    const common = kind === "path" ? commonFolderOf(about, options.named?.$PROJECT ?? options.root) : undefined;
    // Read as a place the way any path is written: relative to the project where it lies inside.
    if (common !== undefined) for (const width of placeWidthsOf("path", common, options).filter((w) => w.width === "this")) if (covers(width.place)) push({ ...width, width: width.place === "$PROJECT" ? "project" : "folder" });
  }
  for (const width of each.flat()) if (covers(width.place)) push(width);
  if (!candidates.some((width) => width.place === PLACE_ANYWHERE)) push({ width: "anywhere", place: PLACE_ANYWHERE });

  // The rule for a kind of file that asked: every such file here, and anywhere.
  const tail = kind === "path" && options.asked !== undefined ? fileTailOf(options.asked) : undefined;
  const within = candidates.find((width) => width.width === "folder");
  const folder = within?.place;
  const ruled: PlaceWidth[] = [];
  if (tail !== undefined) {
    if (folder !== undefined) ruled.push({ width: "rule-folder", place: `${folder}/**/${tail}`, ...(within?.label !== undefined ? { label: `${within.label}/**/${tail}` } : {}) });
    ruled.push({ width: "rule", place: options.asked! });
  }
  const narrow = candidates.filter((width) => width.width === "this" || width.width === "these");
  const wide = candidates.filter((width) => width.width !== "this" && width.width !== "these");
  const ordered = [...narrow, ...ruled.filter((width) => covers(width.place)), ...wide].sort((a, b) => Number(a.width === "anywhere") - Number(b.width === "anywhere"));

  const rules = unique(options.rules ?? []);
  return ordered.map((width) => {
    const also = [...(width.also ?? [])];
    for (const call of about) {
      // The rule this call would answer to, were nothing kept: the most specific that matches it.
      type Rule = { place: string; rank: readonly number[] };
      let first: Rule | undefined;
      // And the most specific that names its machine, which one that names none does not loosen (`resolvePlace`).
      let named: Rule | undefined;
      for (const place of rules) {
        const rank = placeRank(kind, place, call, options);
        if (rank === undefined) continue;
        if (first === undefined || compareRank(rank, first.rank) > 0) first = { place, rank };
        if (isMachineAddress(place) && namesMachineOf(kind, place, call, options) && (named === undefined || compareRank(rank, named.rank) > 0)) named = { place, rank };
      }
      for (const rule of first === undefined ? [] : named === undefined || named.place === first.place ? [first] : [first, named]) {
        const ofMachine = rule === named || (isMachineAddress(rule.place) && namesMachineOf(kind, rule.place, call, options));
        if (ofMachine && width.place !== PLACE_ANYWHERE && !namesMachineOf(kind, width.place, call, options)) also.push(onItsMachine(kind, width.place, options));
        const beats = (place: string): boolean => {
          if (place === rule.place) return true;
          if (ofMachine && !namesMachineOf(kind, place, call, options)) return false;
          const rank = placeRank(kind, place, call, options);
          return rank !== undefined && compareRank(rank, rule.rank) > 0;
        };
        if ([width.place, ...also].some(beats)) continue;
        const kindOfFile = kind === "path" ? fileTailOf(rule.place) : undefined;
        const inside = kindOfFile === undefined ? undefined : width.place === PLACE_ANYWHERE ? rule.place : `${width.place}/**/${kindOfFile}`;
        also.push(inside !== undefined && beats(inside) ? inside : rule.place);
      }
    }
    const { also: _also, ...rest } = width;
    return also.length > 0 ? { ...rest, also: unique(also) } : rest;
  });
}

/** A place that names no machine, as an address of the machine the call is on. A bare path is the project's. */
function onItsMachine(kind: PlaceKind, place: string, options: PlaceOptions): string {
  const anyFolder = /^([$~]|\*\*\/)/.test(place) || (/[*?{]/.test(place) && !place.includes("/"));
  const inner = kind === "path" && !anyFolder ? `$PROJECT/${place}` : place;
  return options.on === undefined ? machineAddress(THIS_MACHINE, inner) : addressOn(inner, options);
}

/**
 * The place an answer about one exact line of unreadable code is kept at. It is no place a permission set
 * can write — a set is about files, not about a line's text — so it is offered for the conversation alone.
 */
export function exactLinePlace(line: string): string {
  return `= ${line.trim().replace(/\s+/g, " ")}`;
}
export const isExactLinePlace = (place: string): boolean => place.startsWith("= ");

/** Where unreadable code comes from: this exact line, the file that prints it where one does, or anywhere. */
export function unreadWhereOf(line: string | undefined, files: readonly string[], options: PlaceOptions = {}): PartWhere {
  const widths: PlaceWidth[] = line !== undefined ? [{ width: "line", place: exactLinePlace(line) }] : [];
  const from = unique(files);
  if (from.length === 1) {
    const file = placeWidthsOf("path", from[0]!, options)[0];
    if (file !== undefined && file.place !== PLACE_ANYWHERE) widths.push({ width: "prints", place: file.place, ...(file.label !== undefined ? { label: file.label } : {}) });
  }
  widths.push({ width: "anywhere", place: PLACE_ANYWHERE });
  return { kind: "path", at: from[0] ?? line ?? "", widths };
}

/** The other kinds of place a resource is answered at — whose process, on which machine, to do what. */
export function otherWheresOf(spec: Pick<ToolSpec, "scope" | "dimensions">, resource: ResourcePlaces, rulesOf: (kind: PlaceKind) => readonly string[], options: PlaceWidthOptions = {}): PartWhere[] {
  return (spec.dimensions ?? []).flatMap((kind) => {
    // An owner is written with every name it has (`session;jaira`): the first is the closest.
    const values = (resource[kind] ?? []).map((value) => (kind === "owner" ? value.split(OWNER_ALIAS)[0]! : value));
    if (values.length === 0 || kind === spec.scope) return [];
    const widths = answerPlacesOf(kind, values, { ...options, rules: rulesOf(kind) });
    // Nothing could read it, so anywhere is all it could be kept at: no choice, and nothing to offer.
    return widths.length > 1 ? [{ kind, at: values[0]!, widths }] : [];
  });
}

/** Where a part acts, in one kind of place, as an answer may keep it. */
export interface PartWhere {
  kind: PlaceKind;
  /** The place it is about, as it reads — the first, when there are several. */
  at: string;
  widths: PlaceWidth[];
  /** For a branch: what this project protects, and the pattern that protects this one, when one does. Absent where it is not known. */
  protected?: { patterns: string[]; by?: string };
}

/** Every kind of place a part is answered at: its own, then the others its line decides by (an owner, a machine). */
export function wheresOf(part: CommandPart): PartWhere[] {
  return part.where === undefined ? [] : [part.where, ...(part.where.more ?? [])];
}

// --- the answer, as lines --------------------------------------------------------------------------

/** An answer as the set's lines: `{ "write_file": { "build": "allow" } }` — `**` where it holds everywhere. */
export type AnswerLines = Record<string, Record<string, string>>;

/** The permission a row's answer names, or the one the part asked for. */
export function choiceOf(part: CommandPart, id: string | undefined): PermissionChoice | undefined {
  const choices = permissionChoicesOf(part);
  return id === undefined ? choices[0] : choices.find((choice) => choice.id === id);
}

/**
 * The line the part was judged by, when that is MORE specific than every line of the answer — a set with
 * `rm: ask` still asks about `rm x` once `write_file` is allowed there — so it is answered with them.
 */
export function decidingLineOf(part: CommandPart, lines: readonly string[]): string | undefined {
  const entry = part.decidedBy.entry !== undefined ? normalizeSubject(part.decidedBy.entry) : undefined;
  // One of the part's own lines, which are narrowest first: only a line at least as narrow answers it.
  const at = entry !== undefined ? part.widths.indexOf(entry) : -1;
  if (at >= 0) return lines.some((line) => part.widths.slice(0, at + 1).includes(line)) ? undefined : entry;
  if (entry === undefined || lines.includes(entry) || entry === OTHER_SUBJECT || entry === SHELL_TOOL || entry === SCRIPT_SUBJECT || entry === UNPARSED_SUBJECT || entry === SET_ENV_SUBJECT) return undefined;
  // A tool's own line, or a server's: no more specific than the lines that are the permission.
  if (TOOL_SPEC_BY_NAME.has(entry) || parseMcpSubject(entry) !== undefined || entry === "runner:*") return undefined;
  // A line the answer already names more exactly (`git` under `git push`).
  if (lines.some((line) => line.startsWith(`${entry} `))) return undefined;
  return entry;
}

/** The mode an answer keeps: `mode` where the row says one, else what this call gets. */
export function modeOfAnswer(answer: Pick<PartAnswer, "decision" | "mode">): string {
  return answer.mode ?? answer.decision;
}

/**
 * One row's answer as the lines it keeps. The same for the conversation, for a permission set's file and
 * for what the card shows; `undefined` when the answer is for this call alone, or names what the part
 * does not offer.
 */
export function linesOfAnswer(part: CommandPart, answer: Pick<PartAnswer, "decision" | "mode" | "permission" | "width" | "place" | "at" | "reach">): AnswerLines | undefined {
  if (answer.reach === "once") return undefined;
  const mode = modeOfAnswer(answer);
  // An answer given before permissions were what is answered: one width — its narrowest, when it named
  // none — at one place or everywhere. Never read as more than it was.
  const own = answer.width ?? part.widths[0];
  const named = answer.permission === undefined ? (own !== undefined ? [own] : undefined) : choiceOf(part, answer.permission)?.lines;
  if (named === undefined || named.length === 0) return undefined;
  const deciding = answer.permission !== undefined ? decidingLineOf(part, named) : undefined;
  const lines = deciding !== undefined ? [...named, deciding] : named;
  const out: AnswerLines = {};
  const keep = (line: string, place: string): void => {
    (out[line] ??= {})[place] = mode;
  };
  for (const line of lines) {
    const kind = placeKindOf(line);
    const spec = TOOL_SPEC_BY_NAME.get(parseToolFlagSubject(line)?.tool ?? line);
    let placed = false;
    for (const where of wheresOf(part)) {
      const chosen = where === part.where ? answer.place : answer.at?.[where.kind];
      if (chosen === undefined || chosen === PLACE_ANYWHERE) {
        // Everywhere — and at the rules that would still speak for this very call.
        if (chosen === PLACE_ANYWHERE && where.kind === kind) {
          for (const place of where.widths.find((width) => width.place === chosen)?.also ?? []) keep(line, place);
        }
        continue;
      }
      const width = where.widths.find((each) => each.place === chosen);
      if (width === undefined) continue;
      const own = where.kind === kind;
      if (!own && !(spec?.dimensions ?? []).includes(where.kind)) continue;
      placed = true;
      for (const place of [width.place, ...(width.also ?? [])]) keep(line, own ? place : kindedPlace(where.kind, place));
    }
    if (!placed) keep(line, PLACE_ANYWHERE);
  }
  return out;
}

/**
 * Whether one answer already settles another row: its lines name the row's, at a place that holds
 * everything the row is about. What draws a row as "covered" instead of asking twice.
 */
export function coversPart(lines: AnswerLines, part: CommandPart, options: PlaceOptions = {}): boolean {
  const asked = permissionChoicesOf(part)[0];
  if (asked === undefined) return false;
  const tool = part.kind === "tool" || part.kind === "redirect" ? part.subject : asked.lines[0]!;
  const held = lines[tool];
  if (held === undefined) return false;
  const where = part.where;
  if (where === undefined) return held[PLACE_ANYWHERE] !== undefined;
  const places = Object.keys(held).filter((place) => kindOfKey(place) === undefined);
  // One of the row's own widths, whole: with the rule that asked about it answered as well.
  if (where.widths.some((width) => places.includes(width.place) && (width.also ?? []).every((place) => places.includes(place)))) return true;
  // Or a place between two of them, where no rule of its own asked.
  const own = where.widths[0];
  if (own === undefined || part.decidedBy.place !== undefined) return false;
  const about = own.width === "these" ? [own.place, ...(own.also ?? [])] : [own.place];
  return about.every((at) => places.some((place) => placeRank(where.kind, place, at, options) !== undefined));
}
