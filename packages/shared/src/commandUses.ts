/**
 * What a command does with its FILES, as somebody described it (decision 0007 §4, amended 2026-12-30).
 *
 * JaiRA ships this for the usual utilities (`shellTables.ts`); a program it does not know is asked about
 * as a program, "Run pandoc", since nothing says which of its words are files. Describing one is saying
 * so — `-o` is a file it writes, the other words are files it reads — after which its calls are asked
 * about by those permissions, at those files, like any other.
 *
 * It ALLOWS nothing (the person, 2026-12-30: "'A command JaiRA does not know' conflates the UI for
 * assigning meaning to the command with allowing that command the permission it needs"): what a call may
 * do is still the permission set's to say. And it says nothing about what it does not mention: a call
 * with a flag, or a word, the description has no use for is read as if there were none ({@link readUses}),
 * so `-o out.html` is never taken for one more file it reads.
 *
 * ```jsonc
 * "permissions": { "commands": { "pandoc": { "words": "read", "flags": { "-o": "write", "-s": "switch" } } } }
 * ```
 */
import type { CommandWord, ParsedCommand } from "./shellCommand";

/** What a word of a command is: not a file, a file it reads, writes, or both, or code it reads and runs. */
export const FILE_USES = ["none", "read", "write", "read-write", "run"] as const;
export type FileUse = (typeof FILE_USES)[number];

/** A flag's: what its value is, or `switch` for one that takes none — the word after it stands on its own. */
export type FlagUse = FileUse | "switch";

export interface CommandDescription {
  /** The first word that is no flag, where it is not what the others are (`grep PATTERN file`). */
  first?: FileUse;
  /** The last one, where it is not (`cp from to`). */
  last?: FileUse;
  /** Every other word that is no flag. */
  words?: FileUse;
  /** Each flag, as it is written: `-o`, `--output`. */
  flags?: Record<string, FlagUse>;
}

/** Where a description is kept: this conversation, this project, or every project of this person's. */
export const DESCRIPTION_REACHES = ["conversation", "project", "everywhere"] as const;
export type DescriptionReach = (typeof DESCRIPTION_REACHES)[number];

/** One word, or flag, of a call, as the describe window lists it. */
export interface DescribedArgument {
  /** Which of the description's fields it is: `first`, `last`, `words`, or the flag itself. */
  key: string;
  /** As the line wrote it: `notes.md`, `-o docs/notes.html`. */
  text: string;
  /** What it is now, by the description in force or by what ships. Absent: nobody has said. */
  use?: FlagUse;
  /** Where nobody has said: what it looks like, and why. */
  guess?: { use: FlagUse; why: string };
}

/** What the card needs to offer "Describe pandoc…": the command, who says what it does, and this call's words. */
export interface CommandUses {
  /** What a description is kept under: `pandoc`, or `terraform plan`. */
  command: string;
  /** Who says it: JaiRA (`shipped`), a description, or nobody (absent). */
  by?: "shipped" | DescriptionReach;
  /** What is said of it now, whole: this call may not use every flag it names. */
  description?: CommandDescription;
  /** The call's words after its program, as written — what {@link describingRows} reads again when a flag is said to take no value. */
  words: string[];
  arguments: DescribedArgument[];
}

const isFileUse = (value: unknown): value is FileUse => (FILE_USES as readonly unknown[]).includes(value);

/** A description out of a settings file, or a sentence saying what is wrong with it. Strict, like every block. */
export function parseCommandDescription(raw: unknown, at: string): CommandDescription {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`${at} must say what the command does with its files, like { "words": "read", "flags": { "-o": "write" } }`);
  const out: CommandDescription = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === "first" || key === "last" || key === "words") {
      if (!isFileUse(value)) throw new Error(`${at}.${key} must be one of ${FILE_USES.join(", ")}`);
      out[key] = value;
    } else if (key === "flags") {
      if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error(`${at}.flags must give each flag its use, like { "-o": "write" }`);
      out.flags = {};
      for (const [flag, use] of Object.entries(value)) {
        if (!/^-[^\s=]+$/.test(flag)) throw new Error(`${at}.flags: ${JSON.stringify(flag)} is no flag — write it as the command takes it, like -o or --output`);
        if (use !== "switch" && !isFileUse(use)) throw new Error(`${at}.flags["${flag}"] must be one of ${FILE_USES.join(", ")}, or switch for a flag that takes no value`);
        out.flags[flag] = use;
      }
    } else throw new Error(`${at} has no field ${JSON.stringify(key)} — it takes first, last, words and flags`);
  }
  return out;
}

/** What a command may be described under: a program, or a program and its subcommand. */
export function describedCommandProblem(command: string): string | undefined {
  return /^[a-z0-9][a-z0-9._+-]*( [a-z0-9][a-z0-9._-]*)?$/.test(command) ? undefined : `${JSON.stringify(command)} is no command to describe — write its program, like pandoc, or its program and subcommand, like terraform plan`;
}

const isFlag = (value: string): boolean => value.startsWith("-") && value !== "-" && value !== "--";

/** A call's words as a description sees them: its flags, each with the words it may take, and the rest. */
interface CallWords {
  words: CommandWord[];
  flags: Array<{ flag: string; value?: CommandWord; joined: boolean }>;
}

/** Take a call apart by what is known of its flags: one that is a `switch` leaves the next word alone, any other takes it. */
function wordsOf(command: ParsedCommand, name: string, flags: Readonly<Record<string, FlagUse>>): CallWords {
  const out: CallWords = { words: [], flags: [] };
  const all = (command.words ?? []).slice((command.programIndex ?? 0) + 1);
  // `terraform plan x`: `plan` is part of what it is described as.
  let sub = name.includes(" ") ? name.slice(name.indexOf(" ") + 1) : undefined;
  let onlyWords = false;
  for (let i = 0; i < all.length; i++) {
    const word = all[i]!;
    if (!onlyWords && word.value === "--") {
      onlyWords = true;
      continue;
    }
    if (!onlyWords && isFlag(word.value)) {
      const equals = word.value.indexOf("=");
      const flag = equals > 0 ? word.value.slice(0, equals) : word.value;
      if (equals > 0) {
        out.flags.push({ flag, value: { ...word, value: word.value.slice(equals + 1) }, joined: true });
        continue;
      }
      const next = all[i + 1];
      const takes = flags[flag] !== "switch" && next !== undefined && !isFlag(next.value) && next.value !== "--";
      out.flags.push({ flag, ...(takes ? { value: next } : {}), joined: false });
      if (takes) i++;
      continue;
    }
    if (sub !== undefined && word.value.toLowerCase() === sub) {
      sub = undefined;
      continue;
    }
    out.words.push(word);
  }
  return out;
}

/** Which field of a description a word answers to, by where it stands among the words that are no flag. */
function keyOf(description: CommandDescription, index: number, count: number): "first" | "last" | "words" {
  if (index === 0 && description.first !== undefined) return "first";
  if (index === count - 1 && description.last !== undefined && (count > 1 || description.words === undefined)) return "last";
  return "words";
}

/**
 * The files one call uses, by its description — or `undefined` when the call has something the description
 * does not mention, or a word only the shell can work out. The call is then read as if nobody had
 * described it, and asks.
 */
export function readUses(command: ParsedCommand, name: string, description: CommandDescription): Array<{ path: string; use: Exclude<FileUse, "none"> }> | undefined {
  const flags = description.flags ?? {};
  const call = wordsOf(command, name, flags);
  const out: Array<{ path: string; use: Exclude<FileUse, "none"> }> = [];
  const add = (word: CommandWord, use: FileUse | undefined): boolean => {
    if (use === undefined || word.dynamic === true) return use === "none";
    // `-` is the pipe.
    if (use !== "none" && word.value !== "-" && word.value !== "") out.push({ path: word.value, use });
    return true;
  };
  for (const { flag, value, joined } of call.flags) {
    const use = Object.hasOwn(flags, flag) ? flags[flag]! : undefined;
    if (use === undefined) return undefined;
    if (use === "switch") {
      if (joined) return undefined;
      continue;
    }
    if (value !== undefined && !add(value, use)) return undefined;
  }
  for (const [index, word] of call.words.entries()) if (!add(word, description[keyOf(description, index, call.words.length)])) return undefined;
  return out;
}

/**
 * This call's words and flags, one row each, as the describe window lists them, with what each is by
 * `description`. A flag's value stands beside it; words that answer to the same field share a row.
 */
export function argumentsToDescribe(command: ParsedCommand, name: string, description: CommandDescription | undefined): DescribedArgument[] {
  const flags = description?.flags ?? {};
  const call = wordsOf(command, name, flags);
  const out: DescribedArgument[] = [];
  const count = call.words.length;
  // Nobody has said: the first, the last and those between may each be something else.
  const shape: CommandDescription = description ?? (count > 1 ? { first: "none", last: "none" } : {});
  for (const [index, word] of call.words.entries()) {
    const key = keyOf(shape, index, count);
    const held = out.find((each) => each.key === key);
    if (held !== undefined) held.text += ` ${word.value}`;
    else out.push({ key, text: word.value, ...(description?.[key] !== undefined ? { use: description[key] } : {}) });
  }
  for (const { flag, value, joined } of call.flags) {
    if (out.some((each) => each.key === flag)) continue;
    const use = Object.hasOwn(flags, flag) ? flags[flag] : undefined;
    out.push({ key: flag, text: value === undefined ? flag : `${flag}${joined ? "=" : " "}${value.value}`, ...(use !== undefined ? { use } : value === undefined ? { use: "switch" } : {}) });
  }
  return out;
}

/** A description made of what each row was set to, over what was already said: a flag this call does not use keeps its use. */
export function describedBy(rows: readonly { key: string; use: FlagUse }[], over: CommandDescription = {}): CommandDescription {
  const out: CommandDescription = { ...over, ...(over.flags !== undefined ? { flags: { ...over.flags } } : {}) };
  for (const { key, use } of rows) {
    if (key.startsWith("-")) (out.flags ??= {})[key] = use;
    else if ((key === "first" || key === "last" || key === "words") && use !== "switch") out[key] = use;
  }
  return out;
}

/** One row of the describe window: a word or a flag of this call, and what it is. */
export interface DescribingRow {
  key: string;
  text: string;
  /** A flag, which may also take no value. */
  flag: boolean;
  use: FlagUse;
  /** Why it is thought to be that, where nobody has said. */
  guess?: string;
}

/**
 * The describe window's rows, with what was chosen in them so far (`chosen`, by key). A flag said to take
 * no value gives the word after it back to the command, so the rows are read again: what the word was as
 * the flag's value it stays, until somebody says otherwise.
 */
export function describingRows(uses: CommandUses, chosen: Readonly<Record<string, FlagUse>>): DescribingRow[] {
  const command = { program: uses.command.split(" ")[0]!, programIndex: -1, words: uses.words.map((value) => ({ value })) } as unknown as ParsedCommand;
  const flags: Record<string, FlagUse> = { ...uses.description?.flags };
  for (const [key, use] of Object.entries(chosen)) if (key.startsWith("-")) flags[key] = use;
  const call = wordsOf(command, uses.command, flags);
  const shape: CommandDescription = uses.description ?? (call.words.length > 1 ? { first: "none", last: "none" } : {});
  /** What each word was thought to be when the call was asked about. */
  const thought = new Map<string, { use: FlagUse; why?: string }>();
  for (const { key, text, use, guess } of uses.arguments) {
    const was = use !== undefined ? { use } : guess;
    if (was === undefined) continue;
    const words = key.startsWith("-") ? [text.slice(key.length + 1)] : text.split(" ");
    for (const word of words) if (word !== "" && was.use !== "switch") thought.set(word, was);
  }
  const row = (key: string, text: string, flag: boolean, word: string | undefined): DescribingRow => {
    const said = chosen[key] ?? (key.startsWith("-") ? uses.description?.flags?.[key] : uses.description?.[key as "first" | "last" | "words"]);
    if (said !== undefined) return { key, text, flag, use: said };
    const was = word !== undefined ? thought.get(word) : undefined;
    return { key, text, flag, use: word === undefined ? "switch" : (was?.use ?? "none"), ...(was?.why !== undefined ? { guess: was.why } : {}) };
  };
  const out: DescribingRow[] = [];
  for (const [index, word] of call.words.entries()) {
    const key = keyOf(shape, index, call.words.length);
    const held = out.find((each) => each.key === key);
    if (held !== undefined) held.text += ` ${word.value}`;
    else out.push(row(key, word.value, false, word.value));
  }
  for (const { flag, value, joined } of call.flags) {
    if (out.some((each) => each.key === flag)) continue;
    out.push(row(flag, value === undefined ? flag : `${flag}${joined ? "=" : " "}${value.value}`, true, value?.value));
  }
  return out;
}

/**
 * What the window saves: its rows over what was said already. Words nobody told apart — the first and the
 * last alike — are said once for all of them, so a call with one more is covered too.
 */
export function descriptionOf(uses: CommandUses, rows: readonly DescribingRow[]): CommandDescription {
  const made = describedBy(rows, uses.description);
  if (uses.description !== undefined || made.first === undefined || made.first !== made.last || (made.words ?? made.first) !== made.first) return made;
  const { first, last: _last, ...rest } = made;
  return { ...rest, words: first };
}

const WRITES = new Set(["-o", "--output", "--out", "--outfile", "--output-file", "--out-dir", "--outdir", "--output-dir", "-O", "--dest", "--log-file"]);
const READS = new Set(["-i", "--input", "--input-file", "-c", "--config", "--config-file", "-f", "--file", "--template", "--from"]);

/** What a word nobody has described looks like, for the window to start from: never what decides anything. */
export function guessedUse(argument: DescribedArgument, exists: (path: string) => boolean): { use: FlagUse; why: string } {
  const flag = argument.key.startsWith("-") ? argument.key : undefined;
  if (flag !== undefined && WRITES.has(flag)) return { use: "write", why: `${flag} is usually what a command writes` };
  if (flag !== undefined && READS.has(flag)) return { use: "read", why: `${flag} is usually a file a command reads` };
  const value = flag === undefined ? argument.text : argument.text.slice(flag.length + 1);
  if (value !== "" && value.split(" ").every((each) => exists(each))) return { use: "read", why: "the file exists" };
  if (/[\\/]|\.[a-z0-9]{1,5}$/i.test(value) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return { use: "write", why: "it looks like a file, and there is none there yet" };
  return { use: "none", why: "it does not look like a file" };
}
