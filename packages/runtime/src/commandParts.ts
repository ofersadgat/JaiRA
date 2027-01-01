/**
 * What each part of a shell line is a request FOR, and what a permission set says about it
 * (decision 0007 §4).
 *
 * `shellCommand.ts` (`@jaira/shared`) takes the line apart; this module names each piece's SUBJECT, and looks the subject
 * up in the same subject → mode map every tool answers to. There are no categories here — no
 * read/write/network classes. A file utility is the standard tool on its path, running a file is
 * `script`, and anything else is the program and its subcommand. The verdicts themselves — rules, the
 * destructive floor, the built-in asks, and how they compose with what this module finds — are
 * `policy.ts`.
 */
import {
  BACKGROUND_LINE,
  OTHER_SUBJECT,
  SCRIPT_SUBJECT,
  SET_ENV_SUBJECT,
  UNPARSED_SUBJECT,
  flagLineModes,
  kindedPlace,
  resolveResource,
  TOOL_SPEC_BY_NAME,
  type ResourcePlaces,
  holdsShellLines,
  parseToolFlagSubject,
  isAbsolutePath,
  isFunctionMode,
  linePlaces,
  placeKindOf,
  resolvePlaces,
  sameMode,
  shellSubjects,
  subjectKindOf,
  toolModes,
  permissionSetOfEnvironment,
  type CommandPartKind,
  type PermissionsDecl,
  type PlaceKind,
  type PlaceOptions,
  type TextSpan,
  type PermissionSet,
  type PermissionSetMode,
} from "@jaira/shared";
import { openerOf, openerTool, powershellParameter, systemToolOf, variableOf, type CommandDialect, type CommandWord, type ParsedCommand, type ShellRequest } from "@jaira/shared";
import {
  CMD_UTILITIES,
  EMBEDDERS,
  NO_REQUEST,
  NULL_DEVICES,
  POSIX_UTILITIES,
  POWERSHELL_HARMLESS_MEMBERS,
  POWERSHELL_INTERPRETERS,
  POWERSHELL_REDEFINERS,
  POWERSHELL_UTILITIES,
  SCRIPT_EXTENSIONS,
  SCRIPT_INTERPRETERS,
  SCRIPT_RUNNERS,
  VARIABLE_SETTERS,
  CONFIGURING_OPTIONS,
  PACKAGE_SCRIPT_RUNNERS,
  isHarmlessVariable,
  type PackageScriptRunner,
  argumentsToDescribe,
  readUses,
  type CommandDescription,
  type CommandUses,
  type DescriptionReach,
  type FileUse,
  type FlagUse,
  type UtilityNeed,
  type UtilityPaths,
  type UtilitySpec,
} from "@jaira/shared";
import { processTargetsOf, stopActionsOf, type ProcessTargets } from "./processTargets";
import { systemResourceOf } from "./systemTargets";

/** What somebody said a command does with its files, and where they said it — by `pandoc`, or `terraform plan`. */
export type DescribedCommands = (command: string) => { description: CommandDescription; by: DescriptionReach } | undefined;

/** The subject that answers for "any other command" — the shell tool's own entry. */
export const SHELL_SUBJECT = "shell";

/** The process tools a shell command can be (`ps` is `list_processes`, `kill` is `stop_process`). */
const PROCESS_COMMAND_TOOLS: ReadonlySet<string> = new Set(["list_processes", "stop_process"]);


/** A request with its subject named, and not yet judged. */
export interface ClassifiedPart {
  kind: CommandPartKind;
  /** What the part is a request for, before any entry has matched. */
  subject: string;
  span: TextSpan;
  /** What is underlined when nothing more specific matched. */
  matched: TextSpan[];
  paths: string[];
  url?: string;
  /** The standard tool whose scope table applies to {@link paths} / {@link url}. */
  tool?: string;
  widths: string[];
  via?: string[];
  /** The parsed command, for rules, the floor and the built-ins. Absent on a redirect. */
  command?: ParsedCommand;
  /** Why the parser could not vouch for it (`unparsed`, or a program decided at run time). */
  unmodelled?: string;
  /** `cd`, `echo`, `pwd`, `test`, `true`: a part only if a rule, the floor or a path makes it one. */
  noRequest?: boolean;
  /**
   * For a part that IS a process tool (`ps`, `pgrep node`, `kill 4242`, `Stop-Process -Name node`): the
   * programs and pids it names (`processTargetsOf`), the places its tool's line answers it at.
   */
  processes?: ProcessTargets;
  /**
   * For a part that is a System tool whose resource is read off the command (a service, a package, a
   * setting, what it does): its places by kind (`ResourcePlaces`) — what the command names, and what it
   * could not read as a place nobody could (decision 0023 §3.1, amended 2026-11-23).
   */
  resource?: ResourcePlaces;
  /**
   * What else the same words need (decision 0007 §4, amended 2026-12-30): `sed -i f` writes `f` and
   * reads it, `python gen.py` runs code and reads `gen.py`. Each is judged as a part of its own; a line
   * naming the program still answers for all of them.
   */
  needs?: ClassifiedPart[];
  /**
   * On one of {@link needs}: the lines that answer it where the set writes none for its tool — a script's
   * read is `script`'s, then `shell`'s, so a set that only says `shell: allow` still runs one; a copy's
   * read is `other`'s, and only with no `other` the copy's own (`write_file`).
   */
  needOf?: "script" | { tool: string };
  /** The command lines that would name it, where it is judged as something else — see `CommandPart.names`. */
  names?: string[];
  /** What the card offers to describe about it — see `CommandPart.uses`. */
  uses?: CommandUses;
  /** For what the parser could not vouch for: its text, as the line wrote it — what an answer about "this exact line" is kept at. */
  unread?: string;
}

const spanOfWords = (words: readonly CommandWord[]): TextSpan[] => {
  // Adjacent words separated by nothing but blanks read as one underline.
  const out: TextSpan[] = [];
  for (const word of [...words].sort((a, b) => a.span.start - b.span.start)) {
    const last = out[out.length - 1];
    if (last !== undefined && word.span.start - last.end <= 1) last.end = Math.max(last.end, word.span.end);
    else out.push({ ...word.span });
  }
  return out;
};

/**
 * The spans of a command's program word and the words of a SUBJECT after it — what is underlined
 * when `git commit` decided: `git` and `commit`, and not the flags between or after them.
 */
export function subjectWordSpans(command: ParsedCommand, subject: string): TextSpan[] {
  const words = command.words ?? [];
  const program = words[command.programIndex ?? 0];
  if (program === undefined) return [];
  const wanted = subject.toLowerCase().split(/\s+/).slice(1);
  const found: CommandWord[] = [program];
  let from = (command.programIndex ?? 0) + 1;
  for (const want of wanted) {
    const at = words.findIndex((w, i) => i >= from && w.value.toLowerCase() === want);
    if (at < 0) break;
    found.push(words[at]!);
    from = at + 1;
  }
  return spanOfWords(found);
}

const isFlag = (token: string): boolean => token.startsWith("-") && token !== "-" && token !== "--";

/**
 * Whether a flag a command was given is one of `flags`: the same word — or, for PowerShell's own
 * parameters (`powershell`), in any case and cut short to a prefix that names one of them alone
 * (`-Pat` is `-path`, `-Dest` is `-destination`).
 */
type FlagNamer = (given: string, flags: readonly string[]) => boolean;
const exactFlag: FlagNamer = (given, flags) => flags.includes(given);
const powershellFlag: FlagNamer = (given, flags) => powershellParameter(given, flags) !== undefined;

/**
 * A command's arguments after the program, each with its PowerShell array elements (`a, b` is one
 * argument), skipping the value each of `valueFlags` takes and a value given with a colon (`-Path:x`).
 */
function argumentsOf(command: ParsedCommand, valueFlags: readonly string[] = [], named: FlagNamer = exactFlag): CommandWord[][] {
  const words = command.words ?? [];
  const out: CommandWord[][] = [];
  const skip = (from: number): number => {
    let at = from + 1;
    while (words[at]?.element === true) at++;
    return at - 1;
  };
  for (let i = (command.programIndex ?? 0) + 1; i < words.length; i++) {
    const word = words[i]!;
    if (word.value === "--") continue;
    if (isFlag(word.value)) {
      if (named(word.value, valueFlags) && words[i + 1] !== undefined && words[i + 1]!.bound !== true) i = skip(i + 1);
      continue;
    }
    if (word.bound === true) {
      i = skip(i);
      continue;
    }
    if (word.element === true && out.length > 0) out[out.length - 1]!.push(word);
    else out.push([word]);
  }
  return out;
}

/** A command's non-flag words after the program, skipping the value each of `valueFlags` takes. */
function operandsOf(command: ParsedCommand, valueFlags: readonly string[] = [], named: FlagNamer = exactFlag): CommandWord[] {
  return argumentsOf(command, valueFlags, named).flat();
}

/** The value written after a named flag (`-Path x`, `-OutFile y`, `-Path:a,b`), for each that is present. */
function valuesOf(command: ParsedCommand, flags: readonly string[], named: FlagNamer = (given, list) => list.includes(given.toLowerCase())): CommandWord[] {
  const words = command.words ?? [];
  const out: CommandWord[] = [];
  for (let i = (command.programIndex ?? 0) + 1; i < words.length - 1; i++) {
    if (!named(words[i]!.value, flags) || isFlag(words[i + 1]!.value)) continue;
    out.push(words[i + 1]!);
    for (let at = i + 2; words[at]?.element === true; at++) out.push(words[at]!);
  }
  return out;
}

/**
 * The value each of `flags` is given, however it is written: the next word (`-o out`), joined on
 * (`--output=out`, `-oout`), or after a cluster of short flags (`-sSLo out`) — read as `getopt` reads
 * one, so `valueFlags` says which short flag takes the rest of its cluster. PowerShell's by name.
 */
function flagValuesOf(command: ParsedCommand, flags: readonly string[], valueFlags: readonly string[], powershell: boolean): CommandWord[] {
  if (powershell) return valuesOf(command, flags, powershellFlag);
  const words = command.words ?? [];
  const out: CommandWord[] = [];
  const joined = (word: CommandWord, value: string): void => {
    if (value !== "") out.push({ ...word, value });
  };
  for (let i = (command.programIndex ?? 0) + 1; i < words.length; i++) {
    const word = words[i]!;
    if (!isFlag(word.value)) continue;
    const next = words[i + 1];
    if (word.value.startsWith("--")) {
      const equals = word.value.indexOf("=");
      if (equals > 0) {
        if (flags.includes(word.value.slice(0, equals))) joined(word, word.value.slice(equals + 1));
      } else if (flags.includes(word.value) && next !== undefined) out.push(next);
      continue;
    }
    for (let at = 1; at < word.value.length; at++) {
      const flag = `-${word.value[at]!}`;
      const wanted = flags.includes(flag);
      if (!wanted && !valueFlags.includes(flag)) continue;
      if (wanted) {
        if (at + 1 < word.value.length) joined(word, word.value.slice(at + 1));
        else if (next !== undefined) out.push(next);
      }
      break;
    }
  }
  return out;
}

/** Whether one of `flags` is given, alone, with a value joined on, or inside a cluster of short ones (`-fsSLO`). */
function hasAnyFlag(command: ParsedCommand, flags: readonly string[], valueFlags: readonly string[]): boolean {
  return (command.words ?? []).slice((command.programIndex ?? 0) + 1).some(({ value }) => {
    if (!isFlag(value)) return false;
    if (value.startsWith("--")) return flags.includes(value.split("=")[0]!);
    for (let at = 1; at < value.length; at++) {
      const flag = `-${value[at]!}`;
      if (flags.includes(flag)) return true;
      if (valueFlags.includes(flag)) return false;
    }
    return false;
  });
}

const looksLikeUrl = (value: string): boolean => /^[a-z][a-z0-9+.-]*:\/\//i.test(value);
const looksLikeFile = (value: string): boolean => /[\\/]/.test(value) || SCRIPT_EXTENSIONS.some((ext) => value.toLowerCase().endsWith(ext));
const commandSubjectOk = (subject: string): boolean => subjectKindOf(subject) === "command";

const KNOWN_PROGRAMS = new Set<string>([
  ...Object.keys(EMBEDDERS),
  ...Object.keys(POSIX_UTILITIES),
  ...Object.keys(POWERSHELL_UTILITIES),
  ...Object.keys(CMD_UTILITIES),
  ...Object.keys(SCRIPT_INTERPRETERS),
  ...SCRIPT_RUNNERS.map((r) => r.program),
]);

/** The file utility a program is, as its dialect names it — a POSIX one beside it (`rg` under PowerShell). */
function utilityOf(program: string, dialect: CommandDialect): UtilitySpec | undefined {
  const own = (table: Readonly<Record<string, UtilitySpec>>): UtilitySpec | undefined => (Object.hasOwn(table, program) ? table[program] : undefined);
  if (dialect === "powershell") return own(POWERSHELL_UTILITIES) ?? own(POSIX_UTILITIES);
  if (dialect === "cmd") return own(CMD_UTILITIES) ?? own(POSIX_UTILITIES);
  return own(POSIX_UTILITIES);
}

/** A registry path as PowerShell's file cmdlets take one: a drive (`HKLM:\…`) or the provider's name. */
const REGISTRY_PATH = /^(?:(?:microsoft\.powershell\.core\\)?registry::|hk(?:lm|cu|cr|u|cc):)/i;

/** PowerShell's drives that are no files: setting an item there changes a variable, or what a name runs. */
const POWERSHELL_DRIVE = /^(env|function|alias|variable):\\?(.*)$/i;

/**
 * What a PowerShell part does that its subject does not say, or `undefined`: a cmdlet that points a
 * name elsewhere (`Set-Alias`), one handed a variable that changes every command after it, an item set
 * on the `env:`, `function:` or `alias:` drive. The part is then one nobody can vouch for.
 */
function powershellUnmodelled(command: ParsedCommand, paths: readonly string[]): string | undefined {
  if (Object.hasOwn(POWERSHELL_REDEFINERS, command.program)) return POWERSHELL_REDEFINERS[command.program];
  if (command.program === "set-variable" || command.program === "new-variable") {
    const named = valuesOf(command, ["-name"], powershellFlag)[0] ?? operandsOf(command, ["-value", "-scope", "-option", "-description", "-visibility"], powershellFlag)[0];
    if (named !== undefined && /^(global:|script:|local:|private:)?psdefaultparametervalues$/i.test(named.value)) return "changes the parameters every command after it is given";
  }
  for (const path of paths) {
    const drive = POWERSHELL_DRIVE.exec(path);
    if (drive === null) continue;
    const kind = drive[1]!.toLowerCase();
    const name = drive[2]!;
    if (kind === "env" && !isHarmlessVariable(`$env:${name}`)) return `it sets ${name || "variables"}, which can change what runs after it`;
    if (kind === "function" || kind === "alias") return `defines what '${name}' runs`;
  }
  return undefined;
}

/**
 * What a variable-setting builtin points elsewhere that is no variable — `hash -p /x/git git` (see
 * {@link VARIABLE_SETTERS}' `always`). The variables they set are `set_env` parts of their own, which the
 * parser emits beside them (decision 0007 §4, amended 2026-11-25 (latest)).
 */
function redirectedBy(command: ParsedCommand): string | undefined {
  const spec = Object.hasOwn(VARIABLE_SETTERS, command.program) ? VARIABLE_SETTERS[command.program]! : undefined;
  if (spec === undefined || !("flag" in spec) || spec.always !== true) return undefined;
  const after = (command.words ?? []).slice((command.programIndex ?? 0) + 1).map((w) => w.value);
  const at = after.indexOf(spec.flag);
  return at < 0 ? undefined : (after[at + 1] ?? spec.flag);
}

/**
 * The part a command is, before it is judged: {@link classifyCommand}, and not vouched for when it is
 * given one of its own {@link CONFIGURING_OPTIONS}. The variables set for it (`X=1 cmd`) are `set_env`
 * parts beside it.
 */
function classifyWithSets(command: ParsedCommand, span: TextSpan, dialect: CommandDialect, described: DescribedCommands | undefined): ClassifiedPart {
  const part = describedPart(classifyCommand(command, span, dialect), command, dialect, described);
  if (part.unmodelled !== undefined) return part;
  const own = Object.hasOwn(CONFIGURING_OPTIONS, command.program) ? CONFIGURING_OPTIONS[command.program]! : [];
  const configuring = (command.leadingFlags ?? []).filter((flag) => own.some((option) => (option.endsWith("=") ? flag.startsWith(option) : flag === option || flag.startsWith(`${option}=`))));
  if (configuring.length === 0) return part;
  const { noRequest: _noRequest, ...rest } = part;
  return { ...rest, unmodelled: `${configuring.join(", ")} changes what ${command.program} runs` };
}

/** Programs whose words mean more than files, and are judged by it: a push by its branch, a connection by its host. */
const NOT_BY_FILES: ReadonlySet<string> = new Set(["git", "ssh", "scp", "sftp", "rsync", "docker", "podman", "kubectl", "gh", "glab"]);

/**
 * A command as somebody DESCRIBED it (`commandUses.ts`): the permissions its words need, at the files
 * they name — in place of "Run pandoc", or of what JaiRA ships for the utility. Only for a command whose
 * words are files or nothing: one judged by something else (a script, a push, a site, a process) keeps
 * its own reading. A call the description does not cover in full is read as if there were none.
 */
function describedPart(part: ClassifiedPart, command: ParsedCommand, dialect: CommandDialect, described: DescribedCommands | undefined): ClassifiedPart {
  const { program } = command;
  if (part.unmodelled !== undefined || part.noRequest === true || !commandSubjectOk(program) || NOT_BY_FILES.has(program) || part.url !== undefined || part.resource !== undefined || part.processes !== undefined) return part;
  // Named by its path, it is that file, whatever its name (`/tmp/x/pandoc`).
  if (/[\\/]/.test(command.words?.[command.programIndex ?? 0]?.value ?? program)) return part;
  const utility = part.kind === "tool" ? utilityOf(program, dialect) : undefined;
  // An unknown program, or a file utility read by its words: not a cmdlet's named parameters, nor what runs something else.
  if (part.kind === "command" ? KNOWN_PROGRAMS.has(program) : utility === undefined || utility.url === true || utility.pathParams !== undefined) return part;
  const name = part.kind === "command" ? part.subject : program;
  const own = described?.(name);
  const said = own ?? (name !== program ? described?.(program) : undefined);
  const key = own !== undefined || said === undefined ? name : program;
  const shipped = utility !== undefined ? shippedDescription(utility, part, command) : undefined;
  const files = said !== undefined ? readUses(command, key, said.description) : undefined;
  const uses: CommandUses = {
    command: key,
    ...(said !== undefined ? { by: said.by } : shipped !== undefined ? { by: "shipped" as const } : {}),
    ...(said !== undefined || shipped !== undefined ? { description: said?.description ?? shipped! } : {}),
    words: (command.words ?? []).slice((command.programIndex ?? 0) + 1).map((word) => word.value),
    arguments: argumentsToDescribe(command, key, said?.description ?? shipped),
  };
  if (files === undefined) return { ...part, uses };
  const at = (...wanted: FileUse[]): string[] => [...new Set(files.filter((file) => wanted.includes(file.use)).map((file) => file.path))];
  const [reads, writes, runs] = [at("read", "read-write", "run"), at("write", "read-write"), at("run")];
  const base = { span: part.span, matched: part.matched, command, ...(part.via !== undefined ? { via: part.via } : {}) };
  const names = namesOf([...new Set([name, program])]);
  const tool = (subject: "read_file" | "write_file", paths: string[]): ClassifiedPart => ({ ...base, kind: "tool", subject, tool: subject, paths, widths: [name], ...names });
  const parts: ClassifiedPart[] = [
    ...(runs.length > 0 ? [{ ...base, kind: "script" as const, subject: SCRIPT_SUBJECT, matched: [{ ...part.span }], paths: runs, widths: [SCRIPT_SUBJECT], ...names }] : []),
    ...(writes.length > 0 ? [tool("write_file", writes)] : []),
    ...(reads.length > 0 ? [tool("read_file", reads)] : []),
  ];
  const [first, ...rest] = parts;
  // Described as using no files, it is still a program that runs: asked about as one.
  if (first === undefined) return { ...base, kind: "command", subject: name, paths: [], widths: name === program ? [program] : [name, program], uses };
  const needOf = first.kind === "script" ? ("script" as const) : { tool: first.tool! };
  return { ...first, uses, ...(rest.length > 0 ? { needs: rest.map((need) => ({ ...need, needOf })) } : {}) };
}

/** What JaiRA ships for a utility, in a description's words — what the describe window starts from. */
function shippedDescription(utility: UtilitySpec, part: ClassifiedPart, command: ParsedCommand): CommandDescription {
  const useOf = (tool: string): FileUse => (tool === "write_file" ? "write" : "read");
  const out: CommandDescription = {};
  const both = (held: FileUse | undefined, use: FileUse): FileUse => (held === undefined || held === "none" || held === use ? use : "read-write");
  const add = (paths: UtilityPaths, use: FileUse): void => {
    if (paths === "target") out.last = both(out.last, use);
    else if (paths === "first" || paths === "after-first") {
      if (paths === "first") out.first = both(out.first, use);
      else out.first ??= "none";
      out.words = paths === "first" ? (out.words ?? "none") : both(out.words, use);
    } else if (paths !== "none") out.words = both(out.words, use);
  };
  add(utility.paths, useOf(part.tool ?? utility.tool));
  const flags: Record<string, FlagUse> = Object.fromEntries((utility.valueFlags ?? []).map((flag) => [flag, "none" as const]));
  for (const flag of utility.targetFlags ?? []) flags[flag] = useOf(utility.tool);
  for (const need of (utility.also ?? []).filter((each) => each.atSign !== true)) {
    if (need.flagValues === undefined && need.whenFlags === undefined && need.tool !== part.tool) add(need.paths ?? utility.paths, useOf(need.tool));
    for (const flag of need.flagValues ?? []) flags[flag] = useOf(need.tool);
  }
  // Every other flag of this call is one that takes no value, as the utility's own reading has it.
  for (const word of (command.words ?? []).slice((command.programIndex ?? 0) + 1)) {
    const flag = word.value.split("=")[0]!;
    if (isFlag(word.value) && !Object.hasOwn(flags, flag)) flags[flag] = "switch";
  }
  return Object.keys(flags).length > 0 ? { ...out, flags } : out;
}

/** `names` for a part, of the lines a permission set can write as a command's: `grep` is a tool's own name, and no command's. */
function namesOf(lines: readonly string[]): { names?: string[] } {
  const names = lines.filter(commandSubjectOk);
  return names.length > 0 ? { names } : {};
}

/** The line that names a package script: the program and the words right after it — `npm run build`, `make all`. */
function scriptLineOf(command: ParsedCommand): string {
  const out = [command.program];
  for (const word of (command.words ?? []).slice((command.programIndex ?? 0) + 1, (command.programIndex ?? 0) + 3)) {
    if (word.dynamic === true || !/^[a-z0-9][a-z0-9._:-]*$/i.test(word.value)) break;
    out.push(word.value.toLowerCase());
  }
  return out.join(" ");
}

function classifyCommand(command: ParsedCommand, span: TextSpan, dialect: CommandDialect): ClassifiedPart {
  const words = command.words ?? [];
  const programWord = words[command.programIndex ?? 0];
  const programSpan = programWord !== undefined ? [{ ...programWord.span }] : [{ ...span }];
  const base = { span, paths: [] as string[], ...(command.via !== undefined ? { via: command.via } : {}), command };
  const program = command.program;

  const undecided: ClassifiedPart = { ...base, kind: "command", subject: SHELL_SUBJECT, matched: programSpan, widths: [UNPARSED_SUBJECT], unmodelled: "what runs is decided when the line runs" };
  if (programWord?.dynamic === true) return undecided;

  // Running a file, named by its path: `./x.sh`, `scripts/smoke.sh`, `build.ps1`.
  const raw = programWord?.value ?? program;
  const hasSeparator = /[\\/]/.test(raw);
  const hasExtension = SCRIPT_EXTENSIONS.some((ext) => raw.toLowerCase().endsWith(ext));
  // Running a file reads it: what it would run is what is in it (the person, 2026-12-30: "`python
  // gen.py` should require read access to gen.py").
  const readOf = (files: readonly string[]): { needs?: ClassifiedPart[] } =>
    files.length === 0 ? {} : { needs: [{ ...base, kind: "tool", subject: "read_file", tool: "read_file", matched: programSpan, paths: [...files], widths: ["read_file"], needOf: "script" }] };
  if ((hasSeparator && (hasExtension || !isAbsolutePath(raw))) || (!hasSeparator && hasExtension && !KNOWN_PROGRAMS.has(program))) {
    return { ...base, kind: "script", subject: SCRIPT_SUBJECT, matched: [{ ...span }], paths: [raw], widths: [SCRIPT_SUBJECT], ...readOf([raw]) };
  }

  const unmodelledBy = (why: string): ClassifiedPart => ({ ...base, kind: "command", subject: program, matched: programSpan, widths: [UNPARSED_SUBJECT], unmodelled: why });
  if (dialect === "powershell") {
    const why = powershellUnmodelled(command, []);
    if (why !== undefined) return unmodelledBy(why);
  }

  if (NO_REQUEST[dialect].includes(program)) {
    const redirected = dialect === "posix" ? redirectedBy(command) : undefined;
    if (redirected !== undefined) return unmodelledBy(`it points ${redirected} elsewhere, which can change what runs after it`);
    // `ForEach-Object Delete` calls `Delete` on every object it is handed — code the line does not show.
    const member = program === "foreach-object" ? memberCalledBy(command) : undefined;
    if (member !== undefined) return { ...base, kind: "script", subject: SCRIPT_SUBJECT, matched: [{ ...span }], widths: [SCRIPT_SUBJECT] };
    return { ...base, kind: "command", subject: program, matched: programSpan, widths: [], noRequest: true, paths: operandsOf(command).map((w) => w.value) };
  }

  // Running a file through its interpreter, or code the line carries inline. A cmdlet's flags are
  // PowerShell's: any case, cut short.
  const interpreter = Object.hasOwn(SCRIPT_INTERPRETERS, program) ? SCRIPT_INTERPRETERS[program] : undefined;
  if (interpreter !== undefined) {
    const named: FlagNamer = POWERSHELL_INTERPRETERS.includes(program) ? powershellFlag : exactFlag;
    const lower = words.map((w) => w.value.toLowerCase());
    const has = (flags: readonly string[] | undefined): boolean =>
      (flags ?? []).some((f) => words.some((w, i) => w.value === f || lower[i] === f || (named === powershellFlag && isFlag(w.value) && powershellFlag(w.value, [f]))));
    const script = (paths: string[]): ClassifiedPart => ({ ...base, kind: "script", subject: SCRIPT_SUBJECT, matched: [{ ...span }], paths, widths: [SCRIPT_SUBJECT], ...namesOf([program]), ...readOf(paths) });
    if (!has(interpreter.moduleFlags)) {
      if (has(interpreter.inlineFlags)) return script([]);
      const given = valuesOf(command, interpreter.fileFlags ?? [], named === powershellFlag ? powershellFlag : undefined)[0];
      if (given !== undefined) return script([given.value]);
      const file = operandsOf(command, interpreter.valueFlags, named)[0];
      const runner = SCRIPT_RUNNERS.some((r) => r.program === program && r.subcommands?.includes(command.subcommand ?? "") === true);
      if (file !== undefined && !runner && (interpreter.anyOperand === true || looksLikeFile(file.value) || (command.dynamic === true && file.dynamic === true))) return script([file.value]);
    }
  }

  // Running a named script out of a project file: `npm run build`, `make all`.
  if (runsPackageScript(command) || SCRIPT_RUNNERS.some((r) => r.program === program && (r.subcommands === undefined || r.subcommands.includes(command.subcommand ?? "")))) {
    return { ...base, kind: "script", subject: SCRIPT_SUBJECT, matched: [{ ...span }], widths: [SCRIPT_SUBJECT], ...namesOf([scriptLineOf(command)]) };
  }

  // A program that opens something in its app — a file, a folder, a link, an app by name — is
  // `open_app`; opening what would run as a program is running it (decision 0019 §3).
  const opener = openerOf(program, dialect);
  if (opener !== undefined && (opener.sub === undefined || command.subcommand === opener.sub)) {
    const handed = command.flags.some((f) => (opener.passesArgs ?? []).includes(f));
    const named: FlagNamer = dialect === "powershell" ? powershellFlag : exactFlag;
    const given = [...operandsOf(command, opener.valueFlags ?? [], named).slice(opener.sub !== undefined ? 1 : 0), ...(dialect === "powershell" ? valuesOf(command, ["-path", "-literalpath", "-lp"], powershellFlag) : [])].map((w) => w.value);
    if (handed || openerTool(given, dialect) === "script") return { ...base, kind: "script", subject: SCRIPT_SUBJECT, matched: [{ ...span }], paths: given, widths: [SCRIPT_SUBJECT] };
    return { ...base, kind: "tool", subject: "open_app", tool: "open_app", matched: programSpan, widths: [commandSubjectOk(program) ? program : "open_app"], resource: systemResourceOf("open_app", command, dialect)! };
  }

  // A program that acts on the machine, where a System tool does that: `kill` is `stop_process`,
  // `systemctl start` is `control_service`. cmd's switches (`/release`) are its flags.
  const switches = dialect === "posix" ? [] : operandsOf(command).filter((w) => /^\/[a-z0-9?]+(:.*)?$/i.test(w.value));
  const system = systemToolOf(
    program,
    [...command.flags, ...switches.map((w) => w.value.toLowerCase())],
    operandsOf(command).filter((w) => !switches.includes(w)).map((w) => w.value),
    dialect,
  );
  if (system !== undefined) {
    const targets = PROCESS_COMMAND_TOOLS.has(system) ? processTargetsOf(command, dialect) : undefined;
    const processes = targets !== undefined && system === "stop_process" ? { ...targets, actions: stopActionsOf(command, dialect) } : targets;
    // What it acts on, of every kind its line decides by (decision 0023 §3.1, amended 2026-11-23).
    const resource = processes === undefined ? systemResourceOf(system, command, dialect) : undefined;
    return { ...base, kind: "tool", subject: system, tool: system, matched: programSpan, widths: [commandSubjectOk(program) ? program : system], ...namesOf([program]), ...(processes !== undefined ? { processes } : {}), ...(resource !== undefined ? { resource } : {}) };
  }

  // A file utility is the standard tool on its path.
  const utility = utilityOf(program, dialect);
  if (utility !== undefined) {
    // A cmdlet's parameters are PowerShell's: in any case, and cut short to a prefix.
    const named: FlagNamer = utility.pathParams !== undefined || utility.urlParams !== undefined ? powershellFlag : exactFlag;
    const flagged = (pattern: string): boolean => command.flags.some((f) => new RegExp(pattern).test(f));
    let tool = utility.when?.find((w) => flagged(w.flag))?.tool ?? utility.tool;
    // cmd's switches are written with a slash (`rd /s /q x`), and are no places.
    const groups = argumentsOf(command, utility.valueFlags, named).filter((group) => dialect !== "cmd" || !/^\/[a-z0-9?]+(:.*)?$/i.test(group[0]!.value));
    const operands = groups.flat();
    const patternGiven = (utility.patternFlags ?? []).some((f) => command.flags.some((g) => named(g, [f])));
    const byName = (flags: readonly string[]): CommandWord[] => valuesOf(command, flags, named === powershellFlag ? powershellFlag : undefined);
    const valueFlags = utility.valueFlags ?? [];
    // Where a copy goes, when the line names it by a flag (`-t DIR`, `-Destination DIR`).
    const targets = utility.targetFlags !== undefined ? flagValuesOf(command, utility.targetFlags, valueFlags, named === powershellFlag) : [];
    const targetWords = new Set(targets.map((w) => w.span.start));
    const byParam = byName((utility.pathParams ?? []).filter((param) => utility.targetFlags?.includes(param) !== true));
    const placesFor = (paths: UtilityPaths): CommandWord[] => {
      const own = ((): CommandWord[] => {
        switch (paths) {
          case "all":
            return [...operands, ...targets];
          case "after-first":
            return patternGiven ? operands : groups.slice(1).flat();
          case "first":
            return groups.slice(0, 1).flat();
          case "before-flags": {
            const firstFlag = words.findIndex((w, i) => i > (command.programIndex ?? 0) && isFlag(w.value));
            return operands.filter((w) => firstFlag < 0 || words.indexOf(w) < firstFlag);
          }
          case "target":
          case "sources": {
            // The last operand is the target, where something stands before it to be copied.
            const last = targets.length === 0 && groups.length + byParam.length > 1 ? groups.at(-1) : undefined;
            if (paths === "sources") return [...(last !== undefined ? groups.slice(0, -1) : groups).flat(), ...byParam];
            if (targets.length > 0) return targets;
            return last ?? (operands.length + byParam.length > 0 ? [{ value: ".", span: { ...(programWord?.span ?? span) } }] : []);
          }
          case "none":
            return [];
        }
      })();
      return [...new Set(paths === "target" || paths === "sources" ? own : [...own, ...byParam])];
    };
    const places = placesFor(utility.paths);
    // What else the command is: a part for each tool beside its own, at the places it is about.
    const needs = (utility.also ?? []).flatMap((need) => needOf(need));
    function needOf(need: UtilityNeed): ClassifiedPart[] {
      if (need.tool === tool && need.flagValues === undefined && need.whenFlags === undefined) return [];
      if (need.whenFlags !== undefined && !hasAnyFlag(command, need.whenFlags, valueFlags)) return [];
      const at = placesFor(need.paths ?? utility!.paths).filter((w) => need.paths !== "sources" || !targetWords.has(w.span.start)).map((w) => w.value).filter((value) => !NULL_DEVICES.includes(value.toLowerCase()));
      for (const { value } of need.flagValues !== undefined ? flagValuesOf(command, need.flagValues, valueFlags, named === powershellFlag) : []) {
        // `-F file=@photo.png;type=…`, `-d @body.json`: what follows the `@` is the file.
        const file = need.atSign === true ? /(?:^|=)@([^;]+)/.exec(value)?.[1] : value;
        // `-` is the pipe; nothing is written to the null device.
        if (file !== undefined && file !== "-" && !NULL_DEVICES.includes(file.toLowerCase())) at.push(file);
      }
      if (need.hereUnless !== undefined && !hasAnyFlag(command, need.hereUnless, valueFlags)) at.push(".");
      if (at.length === 0) return [];
      return [{ ...base, kind: "tool", subject: need.tool, tool: need.tool, matched: programSpan, paths: [...new Set(at)], widths: [commandSubjectOk(program) ? program : need.tool], needOf: { tool } }];
    }
    const urlWord = utility.url === true ? (byName(utility.urlParams ?? [])[0] ?? operands.find((w) => looksLikeUrl(w.value)) ?? operands[0]) : undefined;
    if (dialect === "powershell") {
      // `Set-Item env:NODE_ENV x`, `Remove-Item env:X`: what the cmdlet changes is a variable — `set_env NODE_ENV`.
      if (tool === "write_file") {
        const set = places.flatMap((w) => {
          const drive = POWERSHELL_DRIVE.exec(w.value);
          return drive !== null && drive[1]!.toLowerCase() === "env" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(drive[2]!) ? [{ word: w, name: drive[2]! }] : [];
        });
        if (set.length === places.length && set.length === 1) {
          const { word, name } = set[0]!;
          if (isHarmlessVariable(`$env:${name}`)) return { ...base, kind: "command", subject: program, matched: programSpan, widths: [], noRequest: true };
          return envPartOf(name, span, word.span, command.via);
        }
      }
      const why = powershellUnmodelled(command, places.map((w) => w.value));
      if (why !== undefined) return unmodelledBy(why);
      // A file cmdlet handed the registry reads or changes the machine's settings, not a file.
      if (places.length > 0 && places.every((w) => REGISTRY_PATH.test(w.value))) {
        tool = tool === "write_file" ? "write_settings" : "read_settings";
        const resource = systemResourceOf(tool, command, dialect);
        return { ...base, kind: "tool", subject: tool, tool, matched: programSpan, widths: [commandSubjectOk(program) ? program : tool], ...(resource !== undefined ? { resource } : {}) };
      }
    }
    return {
      ...base,
      kind: "tool",
      subject: tool,
      tool,
      matched: programSpan,
      paths: places.map((w) => w.value),
      ...(urlWord !== undefined ? { url: urlWord.value } : {}),
      // `grep` is a tool's name as well as a program's: remembered, it is the tool's own entry.
      widths: [commandSubjectOk(program) ? program : tool],
      ...namesOf([program]),
      ...(needs.length > 0 ? { needs } : {}),
    };
  }

  // Anything else: the program and its subcommand. One decided at run time (`git $(cat x) --hard`,
  // `docker $x`) could be any the set has a line for, which is `lookUp`'s to weigh.
  // A cmdlet (`Install-Module`, Verb-Noun) is its whole verb: what follows it is no subcommand.
  const cmdlet = dialect === "powershell" && /^[a-z]+-[a-z]/.test(program);
  const sub = !cmdlet && command.subcommand !== undefined && /^[a-z][a-z0-9_-]*$/.test(command.subcommand) ? command.subcommand : undefined;
  const subject = sub !== undefined ? `${program} ${sub}` : program;
  return {
    ...base,
    kind: "command",
    subject,
    matched: programSpan,
    widths: commandSubjectOk(program) ? (sub !== undefined ? [subject, program] : [program]) : [],
  };
}

/**
 * The member `ForEach-Object` is told to call on every object it is handed (`ForEach-Object Delete`,
 * `% -MemberName Kill`), when it is told one that may change something. A script block is no member,
 * and a property it only reads (`% FullName`) is harmless.
 */
function memberCalledBy(command: ParsedCommand): string | undefined {
  const member = valuesOf(command, ["-membername"], powershellFlag)[0] ?? argumentsOf(command, ["-begin", "-end", "-process", "-inputobject", "-argumentlist", "-throttlelimit", "-timeoutseconds"], powershellFlag).flat().find((w) => w.code !== true);
  if (member === undefined || member.code === true) return undefined;
  return POWERSHELL_HARMLESS_MEMBERS.includes(member.value.toLowerCase()) ? undefined : member.value;
}

/**
 * A `set_env` part (decision 0007 §4, amended 2026-11-25 (latest)): judged as `set_env NAME`, then
 * `set_env`, then `other` — never the shell's line. It carries a command of its own, `set_env NAME`, so a
 * line naming the variable matches it as `git commit` matches git's, and a permission function is told
 * which variable.
 */
function envPartOf(name: string, span: TextSpan, nameSpan: TextSpan, via: string[] | undefined): ClassifiedPart {
  const word = (value: string): CommandWord => ({ value, span: { ...nameSpan } });
  const command: ParsedCommand = {
    program: SET_ENV_SUBJECT,
    subcommand: name.toLowerCase(),
    flags: [],
    args: [],
    tokens: [SET_ENV_SUBJECT, name],
    words: [word(SET_ENV_SUBJECT), word(name)],
    programIndex: 0,
    span: { ...span },
    ...(via !== undefined ? { via } : {}),
  };
  const subject = `${SET_ENV_SUBJECT} ${name}`;
  return { kind: "env", subject, span, matched: [{ ...nameSpan }], paths: [], widths: [subject, SET_ENV_SUBJECT], command, ...(via !== undefined ? { via } : {}) };
}

/** Name what one request is for. `undefined` for a redirect to nowhere (`> /dev/null`, `> $null`). */
export function classifyRequest(request: ShellRequest, dialect: CommandDialect, described?: DescribedCommands): ClassifiedPart | undefined {
  if (request.kind === "env") return envPartOf(request.name, request.span, request.nameSpan, request.via);
  if (request.kind === "unparsed") {
    return { kind: "unparsed", subject: SHELL_SUBJECT, span: request.span, matched: [{ ...request.span }], paths: [], widths: [UNPARSED_SUBJECT], unmodelled: request.reason, ...(request.via !== undefined ? { via: request.via } : {}) };
  }
  // Read, and not vouched for: the same as `export PATH=…`, which is a command that asks and says why.
  // Nothing is known of what it runs, so it is answered as what could not be read: by the `unparsed` line.
  if (request.kind === "unvouched") {
    return { kind: "command", subject: SHELL_SUBJECT, span: request.span, matched: [{ ...request.span }], paths: [], widths: [UNPARSED_SUBJECT], unmodelled: request.reason, ...(request.via !== undefined ? { via: request.via } : {}) };
  }
  // Code nobody can read off the line — a .NET call, a property set — is what `python -c` is.
  if (request.kind === "code") {
    return { kind: "script", subject: SCRIPT_SUBJECT, span: request.span, matched: [{ ...request.span }], paths: [], widths: [SCRIPT_SUBJECT], ...(request.via !== undefined ? { via: request.via } : {}) };
  }
  if (request.kind === "redirect") {
    if (NULL_DEVICES.includes(request.target.toLowerCase()) || /^\/dev\/fd\/\d+$/.test(request.target)) return undefined;
    const tool = request.direction === "read" ? "read_file" : "write_file";
    return { kind: "redirect", subject: tool, tool, span: request.span, matched: [{ ...request.opSpan }], paths: [request.target], widths: [tool], ...(request.via !== undefined ? { via: request.via } : {}) };
  }
  return classifyWithSets(request.command, request.span, request.dialect ?? dialect, described);
}

/// --- the permission set, as the shell reads it ---------------------------------------

/**
 * Every subject a shell part can answer to, with its mode: tools, commands, `script`, and `other`. A
 * mode may be a FUNCTION — the part is then put to it (see `policy.ts`, the `function` verdict).
 *
 * `entries` holds each line's OWN mode — its plain decision, or its place map's `**`; `places` each
 * line's other places (decision 0023 §3), by subject. A line with places and no `**` is in `places`
 * alone: it speaks only where one of its places matches the part, and elsewhere the part falls to the
 * next less specific line ({@link lookUp}).
 */
export interface ShellPermissionSet {
  entries: Record<string, PermissionSetMode>;
  places?: Record<string, Record<string, PermissionSetMode>>;
  other?: PermissionSetMode;
}

/**
 * The map a shell line is judged against, from a {@link Permission set}. `undefined` when the permission set says
 * nothing about the shell — no line for `shell`, no command subject, no `script`, with a mode or with
 * places — which is the same test {@link shellPermissionSetOfBlock} applies to a lowered block, since
 * lowering writes `subjects` from exactly these (`holdsShellLines`).
 */
export function shellPermissionSetOf(permissionSet: PermissionSet): ShellPermissionSet | undefined {
  if (!holdsShellLines(permissionSet)) return undefined;
  const places = linePlaces(permissionSet);
  return {
    // The flag lines too: `shell --run_in_background …` judges a start that keeps running (decision 0032).
    entries: { ...toolModes(permissionSet), ...shellSubjects(permissionSet), ...flagLineModes(permissionSet) },
    ...(Object.keys(places).length > 0 ? { places } : {}),
    ...(permissionSet.other !== undefined ? { other: permissionSet.other } : {}),
  };
}

/** One map a line is judged against, and where it came from. */
export interface JudgingPermissionSet {
  permissionSet: ShellPermissionSet;
  source?: string;
}

/**
 * The map a lowered block judges a line against, or `undefined` when the block carries no shell
 * subjects — a state that declared no permission set, or a map that holds no shell — and the command policy
 * decides.
 *
 * The block is a conversation turn's, a state read straight off its file, or a RUN's (upstream
 * `literalPermissions` passes a host's keys through, declarative-ai 3f5e5cc and later). `subjects`
 * merges per key of `permissions`, so a child's own replaces its parent's — and `places` with it.
 */
export function shellPermissionSetOfBlock(block: PermissionsDecl | undefined): JudgingPermissionSet | undefined {
  if (block?.subjects === undefined) return undefined;
  // The block read back into the one map — the gate's modes, the subjects' authored ones, every line a
  // FUNCTION answers for (which lowering wrote as `ask` and named in `functions`), and every line's places.
  const read = permissionSetOfEnvironment(undefined, block);
  const entries: Record<string, PermissionSetMode> = {};
  for (const [subject, entry] of Object.entries(read.entries)) if (entry.mode !== undefined) entries[subject] = entry.mode;
  const places = linePlaces(read);
  return {
    permissionSet: { entries, ...(Object.keys(places).length > 0 ? { places } : {}), ...(read.other !== undefined ? { other: read.other } : {}) },
    ...(block.source !== undefined ? { source: block.source } : {}),
  };
}

export interface PermissionSetAnswer {
  /** The entry's mode — a word, or a FUNCTION the part is to be put to. */
  mode?: PermissionSetMode;
  /** The entry that answered — `git commit`, `git`, `shell`, `write_file`, `script`, `other` — or none. */
  entry?: string;
  /** True when the entry NAMES this program (`git commit`, `rm`), as against a fallback. */
  specific: boolean;
  /** The words of the line that entry matched. */
  matched?: TextSpan[];
  /** The PLACE of the entry's line that answered (`packages/app`), when a place did rather than the line's own mode. */
  place?: string;
  /** The word decided when the line runs that COULD make the entry match, when nothing written does ({@link possibleCommandEntries}). */
  possibly?: string;
}

interface CommandEntry {
  key: string;
  /** The line's own mode; absent for a place map with no `**`. */
  mode?: PermissionSetMode;
  program: string;
  subs: string[];
  flags: string[];
}

/** How strict a mode is, for picking between two equally specific entries: allow ▸ function ▸ ask ▸ deny. */
const MODE_RANK = (mode: PermissionSetMode): number => (isFunctionMode(mode) ? 1 : { allow: 0, ask: 2, deny: 3 }[mode]);

/** A line's places other than `**`, when it has any. */
function placesOfLine(permissionSet: ShellPermissionSet, key: string): Readonly<Record<string, PermissionSetMode>> | undefined {
  const places = permissionSet.places !== undefined && Object.hasOwn(permissionSet.places, key) ? permissionSet.places[key] : undefined;
  return places !== undefined && Object.keys(places).length > 0 ? places : undefined;
}

/** How strict a LINE is, for ordering equally specific entries: the strictest of its own mode and its places. */
function lineRank(permissionSet: ShellPermissionSet, key: string, mode: PermissionSetMode | undefined): number {
  const modes = [...(mode !== undefined ? [mode] : []), ...Object.values(placesOfLine(permissionSet, key) ?? {})];
  return modes.reduce((worst, next) => Math.max(worst, MODE_RANK(next)), -1);
}

/** Is there a line for this subject at all — an own mode, or places? */
function hasLine(permissionSet: ShellPermissionSet, key: string): boolean {
  return Object.hasOwn(permissionSet.entries, key) || placesOfLine(permissionSet, key) !== undefined;
}

function commandEntriesOf(permissionSet: ShellPermissionSet): CommandEntry[] {
  const out: CommandEntry[] = [];
  const keys = [...new Set([...Object.keys(permissionSet.entries), ...Object.keys(permissionSet.places ?? {})])];
  for (const key of keys) {
    if (subjectKindOf(key) !== "command" || !hasLine(permissionSet, key)) continue;
    const [program, ...rest] = key.split(/\s+/);
    const mode = Object.hasOwn(permissionSet.entries, key) ? permissionSet.entries[key] : undefined;
    out.push({ key, ...(mode !== undefined ? { mode } : {}), program: program!.toLowerCase(), subs: rest.filter((w) => !isFlag(w)).map((w) => w.toLowerCase()), flags: rest.filter(isFlag) });
  }
  return out;
}

/**
 * Whether a flag an entry names is the flag a command was given — or the entry that refuses it is a
 * spelling away from never matching:
 *  - the same word;
 *  - a long flag with its value joined on: `git diff --output` names `--output=patch.diff`;
 *  - a one-letter flag inside a cluster of short ones, or with its value joined on: `git push -f`
 *    names `-fu`, `git grep -O` names `-Ovim`. Where an allowing and a refusing entry then both
 *    match, they are equally specific and the stricter wins (`matchCommandEntry`).
 */
const flagMatches = (named: string, given: string, cmdlet = false): boolean => {
  if (given === named) return true;
  // A cmdlet's parameter, as PowerShell reads one: in any case, cut short, its value joined with `:`
  // (`Remove-Item -r`, `-Recurse:$true` name `remove-item -recurse`).
  if (cmdlet && /^-[A-Za-z]{2,}$/.test(named)) {
    const word = given.toLowerCase().split(":")[0]!;
    return word.length >= 2 && /^-[a-z]/.test(word) && named.toLowerCase().startsWith(word);
  }
  if (named.startsWith("--")) return !named.includes("=") && given.startsWith(`${named}=`);
  return /^-[A-Za-z0-9]$/.test(named) && /^-[^-]{2,}/.test(given) && given.slice(1).includes(named[1]!);
};

/**
 * The flags a command was given, as a line reads them: its own, and `--force` for a push whose refspec
 * forces (`git push origin +main` is `git push --force` for one ref), so `git push --force` names both.
 */
function flagsGiven(command: ParsedCommand): readonly string[] {
  const forced = command.program === "git" && command.subcommand === "push" && command.args.some((arg) => arg.startsWith("+"));
  return forced && !command.flags.includes("--force") ? [...command.flags, "--force"] : command.flags;
}

/** A line's word against the command's: the same, or — ending in `*` — the family it names (`set_env GIT_*`). */
const subMatches = (named: string, given: string | undefined): boolean =>
  given !== undefined && (named.length > 1 && named.endsWith("*") ? given.toLowerCase().startsWith(named.slice(0, -1)) : given.toLowerCase() === named);

/** One command entry that matches a command, with the words it matched and how specific it is. */
export interface CommandMatch {
  entry: CommandEntry;
  words: CommandWord[];
  score: number;
}

/**
 * EVERY command entry that matches, most specific first — program, then its subcommand words as a
 * prefix, then every flag it names; among equally specific entries the stricter first, and among
 * those the first written. A PowerShell command answers to its cmdlet's name and to the alias the line
 * called it by (`Remove-Item`'s entry, or `rm`'s, for `rm x`). A line with places none of which
 * matches a part passes it to the next of these (decision 0023 §3.4), which is why all of them are
 * wanted and not the best alone.
 */
export function matchCommandEntries(permissionSet: ShellPermissionSet, command: ParsedCommand): CommandMatch[] {
  // Up to the first word nobody knows: what `git $x status` runs is not `git status`.
  const all = subcommandWords(command);
  const unknown = all.findIndex((w) => w.dynamic === true);
  const subs = unknown < 0 ? all : all.slice(0, unknown);
  const out: Array<CommandMatch & { rank: number }> = [];
  const given = flagsGiven(command);
  const cmdlet = command.program.includes("-");
  for (const entry of commandEntriesOf(permissionSet)) {
    if (entry.program !== command.program && entry.program !== command.alias) continue;
    if (!entry.subs.every((s, i) => subMatches(s, subs[i]?.value))) continue;
    if (!entry.flags.every((f) => given.some((g) => flagMatches(f, g, cmdlet)))) continue;
    const score = entry.subs.length * 2 + entry.flags.length;
    const all = command.words ?? [];
    const program = all[command.programIndex ?? 0];
    const flagWords = entry.flags.flatMap((f) => all.find((w) => flagMatches(f, w.value, cmdlet)) ?? []);
    out.push({ entry, score, rank: lineRank(permissionSet, entry.key, entry.mode), words: [...(program !== undefined ? [program] : []), ...subs.slice(0, entry.subs.length), ...flagWords] });
  }
  // Array.prototype.sort is stable: among equals, the first written stays first.
  return out.sort((a, b) => b.score - a.score || b.rank - a.rank).map(({ rank: _rank, ...match }) => match);
}

/** A command's non-flag words from its subcommand on — `git -C dir commit`: the value `-C` takes is not the subcommand. */
function subcommandWords(command: ParsedCommand): CommandWord[] {
  if (command.subcommand === undefined) return [];
  const operands = operandsOf(command);
  const at = operands.findIndex((w) => w.value.toLowerCase() === command.subcommand);
  return at < 0 ? [] : operands.slice(at);
}

/** What is written of a word before its first value decided at run time: `re` of `re$x`, nothing of `$x`. */
const writtenOf = (word: CommandWord): string => /^[^$%`(@{]*/.exec(word.value)![0];

/**
 * The command entries that do not match what is written but COULD, by what a word decided when the line
 * runs turns out to be (decision 0007 §4, amended 2026-12-29 (later still)) — `git push $x` could be
 * `git push --force`, `git re$x` could be `git reset` and not `git push`. From the first such word on
 * anything may follow: it may be several words, or none.
 *
 * It is no flag where it cannot be one: after `--`; as the value a program's own `-C` takes; when
 * something else is written before it (`HEAD:$b`); and in a cmdlet, which binds a variable as a value,
 * unless it is splatted (`@args`).
 */
export function possibleCommandEntries(permissionSet: ShellPermissionSet, command: ParsedCommand): Array<{ entry: CommandEntry; word: CommandWord }> {
  const words = command.words ?? [];
  const start = (command.programIndex ?? 0) + 1;
  if (!words.slice(start).some((w) => w.dynamic === true)) return [];
  const certain = new Set(matchCommandEntries(permissionSet, command).map((match) => match.entry.key));
  const cmdlet = command.program.includes("-");
  const given = flagsGiven(command);
  const subs = subcommandWords(command);
  const first = subs[0] !== undefined ? words.indexOf(subs[0]) : words.length;
  const end = words.findIndex((w, i) => i >= start && w.value === "--");
  const unknown = words.filter((w, i) => i >= start && w.dynamic === true && (end < 0 || i < end) && (i >= first || isFlag(w.value)));
  const couldBeFlag = (named: string): CommandWord | undefined =>
    unknown.find((w) => {
      const written = writtenOf(w);
      if (written === "") return !cmdlet || w.value.startsWith("@");
      if (!written.startsWith("-")) return false;
      return named.toLowerCase().startsWith(written.toLowerCase()) || (/^-[A-Za-z0-9]$/.test(named) && !written.startsWith("--"));
    });
  const out: Array<{ entry: CommandEntry; word: CommandWord }> = [];
  for (const entry of commandEntriesOf(permissionSet)) {
    if ((entry.program !== command.program && entry.program !== command.alias) || certain.has(entry.key)) continue;
    let word: CommandWord | undefined;
    let could = true;
    for (const [i, named] of entry.subs.entries()) {
      const sub = subs[i];
      if (sub?.dynamic === true) {
        const written = writtenOf(sub).toLowerCase();
        could = written === "" || named.startsWith(written) || (named.endsWith("*") && written.startsWith(named.slice(0, -1)));
        word = sub;
        break;
      }
      if (!subMatches(named, sub?.value)) {
        could = false;
        break;
      }
    }
    if (!could) continue;
    for (const flag of entry.flags) {
      if (given.some((g) => flagMatches(flag, g, cmdlet))) continue;
      const by = couldBeFlag(flag);
      if (by === undefined) {
        could = false;
        break;
      }
      word ??= by;
    }
    if (could && word !== undefined) out.push({ entry, word });
  }
  return out;
}

/** The most specific command entry that matches — the first of {@link matchCommandEntries}. */
export function matchCommandEntry(permissionSet: ShellPermissionSet, command: ParsedCommand): { entry: CommandEntry; words: CommandWord[] } | undefined {
  return matchCommandEntries(permissionSet, command)[0];
}

/**
 * Where a part acts, for the places of the lines it answers to (decision 0023 §3.1): the places it is
 * about, of each kind a line can be about, as `places.ts` compares them. Built by the policy, which
 * knows the directory the part runs in and the packages a script runs in (`partPlacesOf` in `policy.ts`).
 */
export interface PartPlaces {
  /** The places the part is about for the line `line`, of kind `kind` — empty when it names none that can be read. */
  of(kind: PlaceKind, line: string): readonly string[];
  /**
   * For a part that is a System tool, its resource's places of every kind (decision 0023 §3.1, amended
   * 2026-11-23) — what a line deciding by several kinds answers it at.
   */
  resource?(line: string): ResourcePlaces | undefined;
  /** What a path place is resolved against: the project root and the named places. */
  options?: PlaceOptions | undefined;
  /** Every word the part is handed, as a path where it acts (`~` and `$VARS` expanded, made absolute) — what `shell`'s places are read at ({@link argumentAnswerOf}). */
  words?(): readonly string[];
}

/** One line a part may answer to, in the order it is asked. */
interface LineStep {
  key: string;
  mode?: PermissionSetMode;
  places?: Readonly<Record<string, PermissionSetMode>>;
  specific: boolean;
  matched?: TextSpan[];
}

/**
 * What the permission set says about one part.
 *
 * Lookup order — the lines from most specific to least: every command entry naming the program
 * (`git commit`, then `git`; for a utility or a script runner that is `rm`, `npm run`), most specific
 * first; then the part's own subject — the standard tool, or `script` — and for a plain command, or a
 * script that `script` does not answer, the shell's entry (`shell`, "any other command"); then `other`.
 * With nothing at all the answer is `ask`: absent means not offered.
 *
 * A line with PLACES (decision 0023 §3.4) answers only where one of its places matches what the part
 * is about (`where`): the most specific place that matches decides, a part about several places takes
 * the strictest (§3.5), and the places no place of the line matches go to the line's own mode — its
 * `**` — or, where it has none, on down the lookup order, never to a guess. Without `where` a line's
 * places match nothing, and only its own mode speaks.
 *
 * A word decided when the line runs may make a more specific line match than any written word does: the
 * part takes the STRICTEST of what each such line, and the lines that match as written, answer
 * ({@link possibleCommandEntries}; decision 0007 §4, amended 2026-12-29 (later still)).
 */
export function lookUp(permissionSet: ShellPermissionSet, part: ClassifiedPart, where?: PartPlaces): PermissionSetAnswer {
  const steps: LineStep[] = [];
  const step = (key: string, specific: boolean, matched?: TextSpan[]): void => {
    if (!hasLine(permissionSet, key) || steps.some((s) => s.key === key)) return;
    const mode = Object.hasOwn(permissionSet.entries, key) ? permissionSet.entries[key] : undefined;
    const places = placesOfLine(permissionSet, key);
    steps.push({ key, specific, ...(mode !== undefined ? { mode } : {}), ...(places !== undefined ? { places } : {}), ...(matched !== undefined ? { matched } : {}) });
  };
  if (part.command !== undefined && part.kind !== "unparsed" && part.unmodelled === undefined) {
    // A `set_env` part: only a line NAMING the variable is specific — the bare `set_env` is its subject's
    // line, which does not lift the built-in ask on `PATH` (decision 0007 §4, amended 2026-11-25 (latest)).
    for (const named of matchCommandEntries(permissionSet, part.command)) step(named.entry.key, part.kind !== "env" || named.entry.subs.length > 0, spanOfWords(named.words));
  }
  // `set_env NODE_ENV`, then `set_env`, then `other`: setting a variable is not "any other command".
  const subject = part.kind === "tool" || part.kind === "redirect" ? part.tool! : part.kind === "script" ? SCRIPT_SUBJECT : part.kind === "env" ? SET_ENV_SUBJECT : SHELL_SUBJECT;
  step(subject, false);
  // §3.4: elsewhere, `npm run build` is `script`'s, then `shell`'s, then `other`'s. A part that is a
  // FILE TOOL is not "any other command": `cat x` is `read_file`'s, then `other`'s, as it always was.
  if (part.kind === "script") step(SHELL_SUBJECT, false);
  // Another permission of a command, which the set says nothing of: the command's own answers.
  if (part.needOf === "script") {
    step(SCRIPT_SUBJECT, false);
    step(SHELL_SUBJECT, false);
  } else if (part.needOf !== undefined && permissionSet.other === undefined) step(part.needOf.tool, false);
  // A set that writes no `set_env` line asks about one, as every line setting a variable asked before the
  // subject was (decision 0007 §4, amended 2026-11-25 (latest)) — its `other` was written without it in mind.
  const fallback: PermissionSetAnswer =
    permissionSet.other !== undefined && part.kind !== "env" ? { mode: permissionSet.other, entry: OTHER_SUBJECT, specific: false } : { mode: "ask", specific: false };
  let answer = walkLines(steps, 0, undefined, fallback, where);
  if (part.command !== undefined && part.kind !== "unparsed" && part.kind !== "env" && part.unmodelled === undefined) {
    const command = part.command;
    const consider = (next: PermissionSetAnswer, word: CommandWord): void => {
      if (MODE_RANK(next.mode ?? "ask") > MODE_RANK(answer.mode ?? "ask")) answer = { ...next, possibly: word.value };
    };
    for (const { entry, word } of possibleCommandEntries(permissionSet, command)) {
      const places = placesOfLine(permissionSet, entry.key);
      const program = command.words?.[command.programIndex ?? 0];
      const line: LineStep = { key: entry.key, specific: true, ...(entry.mode !== undefined ? { mode: entry.mode } : {}), ...(places !== undefined ? { places } : {}), matched: spanOfWords([...(program !== undefined ? [program] : []), word]) };
      const next = walkLines([line, ...steps], 0, undefined, fallback, where);
      if (next.entry === entry.key) consider(next, word);
    }
  }
  // A command that is a tool refined by flag lines this does not read off the command (`shutdown /r` is
  // `power`, but which action?) could be any of them: it takes the strictest of what each flag line, and
  // the bare line, answers — so `power --action=restart: deny` is not passed by the shell's spelling of it.
  if (part.kind !== "tool" || part.processes !== undefined || subject === SHELL_SUBJECT) return answer;
  const at = steps.findIndex((s) => s.key === subject);
  let worst = answer;
  for (const key of unreadFlagLinesOf(permissionSet, subject)) {
    const mode = Object.hasOwn(permissionSet.entries, key) ? permissionSet.entries[key] : undefined;
    const places = placesOfLine(permissionSet, key);
    const flagged: LineStep = { key, specific: false, ...(mode !== undefined ? { mode } : {}), ...(places !== undefined ? { places } : {}) };
    const chain = at === -1 ? [...steps, flagged] : [...steps.slice(0, at), flagged, ...steps.slice(at)];
    const next = walkLines(chain, 0, undefined, fallback, where);
    if (MODE_RANK(next.mode ?? "ask") > MODE_RANK(worst.mode ?? "ask")) worst = next;
  }
  return worst;
}

/** Every flag line of `tool` the set writes (none naming a command) — what a command that is the tool, whose arguments are not read, could match. */
function unreadFlagLinesOf(permissionSet: ShellPermissionSet, tool: string): string[] {
  const keys = [...new Set([...Object.keys(permissionSet.entries), ...Object.keys(permissionSet.places ?? {})])];
  return keys.filter((key) => {
    const parsed = parseToolFlagSubject(key);
    return parsed?.tool === tool && parsed.command === undefined && hasLine(permissionSet, key);
  });
}


/**
 * What a chain of lines, most specific first, says about a part — each line's places, then its own
 * mode, a place that matches nothing passing on to the next (decision 0023 §3.4) — or `undefined` when
 * none of them says anything here. The runner gate's question (`runner:npm`, then `runner:*`), which
 * answers nothing rather than `other` when no runner line speaks.
 */
export function answerOfLines(permissionSet: ShellPermissionSet, keys: readonly string[], where?: PartPlaces): PermissionSetAnswer | undefined {
  const steps: LineStep[] = [];
  for (const key of keys) {
    if (!hasLine(permissionSet, key) || steps.some((s) => s.key === key)) continue;
    const mode = Object.hasOwn(permissionSet.entries, key) ? permissionSet.entries[key] : undefined;
    const places = placesOfLine(permissionSet, key);
    steps.push({ key, specific: false, ...(mode !== undefined ? { mode } : {}), ...(places !== undefined ? { places } : {}) });
  }
  const answer = walkLines(steps, 0, undefined, { specific: false }, where);
  return answer.mode === undefined ? undefined : answer;
}

// --- a start that keeps running (decision 0032) -------------------------------------------------------

/**
 * The `shell --run_in_background` lines that go on to name a COMMAND (`shell --run_in_background npm run
 * dev`), as a set of their own keyed by that command — so a part is matched to them exactly as to a
 * command line, by program, subcommand and flag ({@link matchCommandEntries}) — and the line each came from.
 */
function backgroundCommandsOf(permissionSet: ShellPermissionSet, flag = "run_in_background"): { set: ShellPermissionSet; lineOf: Map<string, string> } {
  const entries: Record<string, PermissionSetMode> = {};
  const places: Record<string, Record<string, PermissionSetMode>> = {};
  const lineOf = new Map<string, string>();
  for (const key of new Set([...Object.keys(permissionSet.entries), ...Object.keys(permissionSet.places ?? {})])) {
    const parsed = parseToolFlagSubject(key);
    if (parsed?.tool !== "shell" || parsed.command === undefined || parsed.flags.length !== 1 || parsed.flags[0]!.name !== flag || parsed.flags[0]!.value !== undefined) continue;
    const command = parsed.command.replace(/\s+/g, " ");
    lineOf.set(command, key);
    if (Object.hasOwn(permissionSet.entries, key)) entries[command] = permissionSet.entries[key]!;
    const own = placesOfLine(permissionSet, key);
    if (own !== undefined) places[command] = { ...own };
  }
  return { set: { entries, ...(Object.keys(places).length > 0 ? { places } : {}) }, lineOf };
}

/** The stricter of `answer` and what each line of `named` an unknown word of `command` could reach says ({@link possibleCommandEntries}). */
function orPossible(permissionSet: ShellPermissionSet, answer: PermissionSetAnswer | undefined, named: { set: ShellPermissionSet; lineOf: Map<string, string> }, command: ParsedCommand, where?: PartPlaces): PermissionSetAnswer | undefined {
  let worst = answer;
  for (const { entry, word } of possibleCommandEntries(named.set, command)) {
    const next = answerOfLines(permissionSet, [named.lineOf.get(entry.key)!], where);
    // With no other line speaking, the part asks: only a refusal is stricter.
    if (next !== undefined && MODE_RANK(next.mode ?? "ask") > MODE_RANK(worst?.mode ?? "ask")) worst = { ...next, possibly: word.value };
  }
  return worst;
}

/**
 * What a set says about starting `command` so that it keeps running (decision 0032, rulings 1 and 1a):
 * the `shell --run_in_background` lines naming it, most specific first — `shell --run_in_background npm
 * run dev` before `… npm` — then the bare `shell --run_in_background`, each line's places read as a shell
 * line's are (a place none matches passing on to the next line). `specific` says a line NAMING the
 * command answered.
 *
 * `undefined` when no such line says anything here — the caller's to answer; the policy ASKS.
 */
export function backgroundAnswerOf(permissionSet: ShellPermissionSet, command: ParsedCommand | undefined, where?: PartPlaces): PermissionSetAnswer | undefined {
  const named = backgroundCommandsOf(permissionSet);
  const lines = command !== undefined ? matchCommandEntries(named.set, command).map((match) => named.lineOf.get(match.entry.key)!) : [];
  const written = answerOfLines(permissionSet, [...lines, BACKGROUND_LINE], where);
  const answer = command !== undefined ? orPossible(permissionSet, written, named, command, where) : written;
  if (answer === undefined) return undefined;
  return { ...answer, specific: answer.entry !== undefined && answer.entry !== BACKGROUND_LINE };
}

/** The line a part that starts a process out of every tree JaiRA follows answers to (`startsUntracked`). */
export const UNTRACKED_LINE = "shell --untracked";

/**
 * What a set says about a line that starts a process JaiRA cannot follow (`setsid`, `schtasks /create`,
 * `crontab`): the `shell --untracked` lines naming the command, then the `shell --run_in_background`
 * lines naming it (decision 0032, ruling 7: a start the set names as one to keep running is that), then
 * the bare `shell --untracked` — `security/guarded`'s refusal. `undefined` when none of them speaks: the
 * part is then any other command, judged by its own lines.
 */
export function untrackedAnswerOf(permissionSet: ShellPermissionSet, command: ParsedCommand, where?: PartPlaces): PermissionSetAnswer | undefined {
  const untracked = backgroundCommandsOf(permissionSet, "untracked");
  const background = backgroundCommandsOf(permissionSet);
  const lines = [
    ...matchCommandEntries(untracked.set, command).map((match) => untracked.lineOf.get(match.entry.key)!),
    ...matchCommandEntries(background.set, command).map((match) => background.lineOf.get(match.entry.key)!),
  ];
  const answer = orPossible(permissionSet, answerOfLines(permissionSet, [...lines, UNTRACKED_LINE], where), untracked, command, where);
  if (answer === undefined) return undefined;
  return { ...answer, specific: answer.entry !== UNTRACKED_LINE };
}

/**
 * What the `shell` line's PLACES say about the words a command is handed — `cat ~/.ssh/config`,
 * `curl -d @.env …`, `git push --repo=../secrets.json` — whatever line answered the command itself: a
 * place on `shell` is about what any command may touch there (`security/standard`'s credentials), so a
 * line naming the program (`git push: allow`) does not walk past it. Only its places, never its `**`:
 * where nothing it names is touched, it says nothing. `undefined` then, and for a part with no words.
 */
export function argumentAnswerOf(permissionSet: ShellPermissionSet, part: ClassifiedPart, where?: PartPlaces): PermissionSetAnswer | undefined {
  const command = part.command;
  // A file tool (`cat`, `Get-Content`) answers to its own line's places — `read_file`'s, as a direct call does.
  if (command === undefined || part.kind === "env" || part.kind === "unparsed" || part.kind === "tool" || part.kind === "redirect") return undefined;
  const places = placesOfLine(permissionSet, SHELL_SUBJECT);
  if (places === undefined) return undefined;
  const named = Object.fromEntries(Object.entries(places).filter(([place]) => place.trim() !== "**"));
  if (Object.keys(named).length === 0) return undefined;
  const words = where?.words?.() ?? [];
  if (words.length === 0) return undefined;
  const at: PartPlaces = { of: (kind) => (kind === "path" ? words : []), ...(where?.options !== undefined ? { options: where.options } : {}) };
  const answer = walkLines([{ key: SHELL_SUBJECT, specific: false, places: named }], 0, undefined, { specific: false }, at);
  return answer.mode === undefined ? undefined : answer;
}

/**
 * The lines an answer about starting `command` to keep running may be kept at, narrowest first — the
 * program with up to two of the words after it, then the bare line: `["shell --run_in_background npm run
 * dev", "shell --run_in_background npm run", "shell --run_in_background npm", "shell
 * --run_in_background"]`. A word a line could not hold as written (a path, a quoted string) ends it.
 */
export function backgroundWidthsOf(command: ParsedCommand | undefined): string[] {
  if (command === undefined || command.dynamic === true) return [BACKGROUND_LINE];
  const words = [command.program];
  for (const word of operandsOf(command).slice(0, 2)) {
    if (word.dynamic === true || !/^[a-z0-9][a-z0-9._:@-]*$/i.test(word.value)) break;
    words.push(word.value.toLowerCase());
  }
  if (!/^[a-z0-9][a-z0-9._+-]*$/i.test(command.program)) return [BACKGROUND_LINE];
  const out: string[] = [];
  for (let n = words.length; n >= 1; n--) out.push(`${BACKGROUND_LINE} ${words.slice(0, n).join(" ")}`);
  return [...out, BACKGROUND_LINE];
}

/** The answer of `steps[at]` and the lines after it, for the places in `calls` (all of the part's, when undefined). */
function walkLines(
  steps: readonly LineStep[],
  at: number,
  calls: { kind: PlaceKind; calls: readonly string[] } | undefined,
  fallback: PermissionSetAnswer,
  where: PartPlaces | undefined,
): PermissionSetAnswer {
  const line = steps[at];
  if (line === undefined) return fallback;
  const answer = (mode: PermissionSetMode, place?: string): PermissionSetAnswer => ({
    mode,
    entry: line.key,
    specific: line.specific,
    ...(line.matched !== undefined ? { matched: line.matched } : {}),
    ...(place !== undefined ? { place } : {}),
  });
  if (line.places === undefined) return line.mode !== undefined ? answer(line.mode) : walkLines(steps, at + 1, calls, fallback, where);
  // A System tool's line, deciding by the kinds of place its resources have: every kind must allow the
  // part's resource — the strictest of their answers — and where one is unmatched, the line's own mode,
  // else the next line.
  const spec = TOOL_SPEC_BY_NAME.get(parseToolFlagSubject(line.key)?.tool ?? line.key);
  const resource = spec !== undefined && (spec.dimensions ?? []).length > 0 ? where?.resource?.(line.key) : undefined;
  if (spec !== undefined && resource !== undefined) {
    const resolved = resolveResource(line.places, spec, resource, where?.options ?? {});
    const answers: PermissionSetAnswer[] = [];
    if (resolved.decision !== undefined) answers.push(answer(resolved.decision, resolved.kind === undefined || resolved.kind === spec.scope ? resolved.place : kindedPlace(resolved.kind, resolved.place ?? "**")));
    if (resolved.unmatched || resolved.decision === undefined) answers.push(line.mode !== undefined ? answer(line.mode) : walkLines(steps, at + 1, undefined, fallback, where));
    return answers.reduce((worst, next) => (MODE_RANK(next.mode ?? "ask") > MODE_RANK(worst.mode ?? "ask") ? next : worst));
  }
  const kind = placeKindOf(line.key) ?? "path";
  // What the part is about, as this line's kind reads it: carried down from a line of the same kind
  // that matched none of them, else read afresh — a `git push` line's branches mean nothing to `git`'s folders.
  const about = calls !== undefined && calls.kind === kind ? calls.calls : (where?.of(kind, line.key) ?? []);
  const resolved = resolvePlaces(line.places, kind, about, where?.options ?? {});
  const answers: PermissionSetAnswer[] = [];
  if (resolved.decision !== undefined) {
    const deciding = resolved.matches.find((match) => sameMode(match.decision, resolved.decision)) ?? resolved.matches[0]!;
    answers.push(answer(resolved.decision, deciding.place));
  }
  // A part that names no place of this kind is about none of the line's places: all of it is "elsewhere".
  if (about.length === 0 || resolved.unmatched.length > 0) {
    answers.push(line.mode !== undefined ? answer(line.mode) : walkLines(steps, at + 1, about.length === 0 ? undefined : { kind, calls: resolved.unmatched }, fallback, where));
  }
  // Several places, the strictest answer (§3.5); among equals, the more specific line, met first.
  return answers.reduce((worst, next) => (MODE_RANK(next.mode ?? "ask") > MODE_RANK(worst.mode ?? "ask") ? next : worst));
}

// --- a package's script, by name ---------------------------------------------------------------------

/**
 * Whether a package manager is told to run a script, whatever stands before the word: the value of a
 * flag (`npm --workspace @a/b run x`) is no subcommand, and a flag this does not read does not make the
 * line any less a script. Not when what runs is decided as the line runs: that stays nobody's to vouch for.
 */
function runsPackageScript(command: ParsedCommand): boolean {
  const runner = Object.hasOwn(PACKAGE_SCRIPT_RUNNERS, command.program) ? PACKAGE_SCRIPT_RUNNERS[command.program]! : undefined;
  if (runner === undefined || command.dynamic === true) return false;
  return packageScriptOf(command) !== undefined || (command.words ?? []).slice((command.programIndex ?? 0) + 1).some((word) => runner.run.includes(word.value));
}

/** The workspaces a line picks: by name, name glob or path; every one; the root beside them; less those taken back. */
export interface WorkspacePicks {
  picked: string[];
  all: boolean;
  root: boolean;
  excluded: string[];
}

/** A package manager asked to run a script — which script, with what, and in which package. */
export interface PackageScriptCall {
  name: string;
  /** The words passed on to the script (`npm run lint -- --max-warnings 0` → `["--max-warnings", "0"]`). */
  args: string[];
  /** Where the package is found from, as written, when the manager was told (`npm --prefix app test`). */
  prefix?: string;
  /** The workspaces picked, when any were. */
  workspaces?: WorkspacePicks;
  /** A picked package without the script is passed over rather than an error (`--if-present`, `pnpm -r`). */
  ifPresent: boolean;
}

/**
 * The script a package manager is asked to run: its name, the words passed on to it, and which
 * package it runs in — the nearest, one found from a `--prefix`, or the workspaces a line picks:
 * npm's `-w`/`--workspaces`, pnpm's `--filter`/`-r`/`-w`, yarn's `workspace <name>`,
 * `workspaces run` and `workspaces foreach`. npm reads its own flags anywhere before `--`, so
 * `npm run build -w app` picks as `npm -w app run build` does. `undefined` when the line names no
 * script, or gives the manager something this does not read — a flag of its own it does not model
 * (`--script-shell`), a pick by what a package depends on (`pnpm --filter app...`), a pick by git
 * history (`--since`): what runs then cannot be read off the files.
 */
export function packageScriptOf(command: ParsedCommand): PackageScriptCall | undefined {
  const runner = Object.hasOwn(PACKAGE_SCRIPT_RUNNERS, command.program) ? PACKAGE_SCRIPT_RUNNERS[command.program]! : undefined;
  if (runner === undefined || command.dynamic === true) return undefined;
  const words = (command.words ?? []).slice((command.programIndex ?? 0) + 1).map((w) => w.value);
  return command.program === "yarn" ? yarnScriptOf(runner, words) : managerScriptOf(runner, words);
}

/** A pick as a manager spells it, read into {@link WorkspacePicks}; `false` for one this does not read. */
function addPick(runner: PackageScriptRunner, picks: WorkspacePicks, value: string): boolean {
  if (runner.unreadPicks?.some((marker) => value.includes(marker)) === true) return false;
  const negated = value.startsWith("!");
  // pnpm's `{packages/app}` is a directory, written so it cannot be mistaken for a name.
  const bare = (negated ? value.slice(1) : value).replace(/^\{(.*)\}$/, "$1");
  if (bare === "") return false;
  (negated ? picks.excluded : picks.picked).push(bare);
  return true;
}

/** npm and pnpm: flags anywhere before `--` (pnpm's after the script's name are the script's), and the script's name among the words. */
function managerScriptOf(runner: PackageScriptRunner, words: readonly string[]): PackageScriptCall | undefined {
  const cut = words.indexOf("--");
  const head = cut < 0 ? words : words.slice(0, cut);
  const tail = cut < 0 ? [] : words.slice(cut + 1);
  const nameOf = (positionals: readonly string[]): { name: string; used: number } | undefined => {
    const first = positionals[0];
    if (first === undefined) return undefined;
    if (runner.run.includes(first)) return positionals[1] !== undefined ? { name: positionals[1], used: 2 } : undefined;
    if (Object.hasOwn(runner.named, first)) return { name: runner.named[first]!, used: 1 };
    if (runner.bare !== undefined && !runner.bare.includes(first)) return { name: first, used: 1 };
    return undefined;
  };
  const positionals: string[] = [];
  const passed: string[] = [];
  const picks: WorkspacePicks = { picked: [], all: false, root: false, excluded: [] };
  let rootOnly = false;
  let prefix: string | undefined;
  let ifPresent = false;
  const has = (list: readonly string[] | undefined, flag: string): boolean => list?.includes(flag) === true;
  for (let i = 0; i < head.length; i++) {
    const word = head[i]!;
    const named = nameOf(positionals) !== undefined;
    if (!isFlag(word)) {
      (named ? passed : positionals).push(word);
      continue;
    }
    // pnpm and yarn hand everything after the script's name to the script; npm keeps flags for itself.
    if (named && runner.passesArgs) {
      passed.push(word);
      continue;
    }
    const eq = word.startsWith("--") ? word.indexOf("=") : -1;
    const flag = eq > 0 ? word.slice(0, eq) : word;
    const inline = eq > 0 ? word.slice(eq + 1) : undefined;
    const value = (): string | undefined => {
      const v = inline ?? head[++i];
      return v === undefined || isFlag(v) ? undefined : v;
    };
    const on = inline !== "false";
    if (has(runner.quiet, flag)) continue;
    if (has(runner.quietValued, flag)) {
      if (value() === undefined) return undefined;
      continue;
    }
    if (has(runner.ifPresent, flag)) ifPresent = on;
    else if (has(runner.workspace, flag)) {
      const v = value();
      if (v === undefined || !addPick(runner, picks, v)) return undefined;
    } else if (has(runner.allWorkspaces, flag)) {
      if (inline !== undefined && inline !== "true" && inline !== "false") return undefined;
      picks.all = on;
    } else if (has(runner.includeRoot, flag)) picks.root = on;
    else if (has(runner.rootOnly, flag)) rootOnly = on;
    else if (has(runner.prefix, flag)) {
      const v = value();
      if (v === undefined) return undefined;
      prefix = v;
    } else return undefined;
  }
  const found = nameOf(positionals);
  if (found === undefined) return undefined;
  if (rootOnly) {
    picks.root = true;
    picks.all = false;
    picks.picked = [];
  }
  const picking = picks.picked.length > 0 || picks.all || rootOnly;
  return {
    name: found.name,
    args: [...positionals.slice(found.used), ...passed, ...tail],
    ...(prefix !== undefined ? { prefix } : {}),
    ...(picking ? { workspaces: picks } : {}),
    // Several workspaces picked, pnpm passes over the ones without the script; one asked for by name, it fails.
    ifPresent: ifPresent || (picking && runner.skipsMissing === true && (picks.all || picks.picked.length !== 1 || /[*?]/.test(picks.picked[0]!))),
  };
}

/** `yarn foreach`'s own flags: those that take a value, and those that change nothing about what runs. */
const FOREACH_VALUED = ["-j", "--jobs"];
const FOREACH_QUIET = ["-p", "--parallel", "-i", "--interlaced", "-v", "--verbose", "-t", "--topological", "--topological-dev", "--no-private"];

/**
 * yarn: `workspace <name> <script>`, classic's `workspaces run <script>`, Berry's
 * `workspaces foreach [-A] [--include g] [--exclude g] run <script>` — subcommands rather than flags —
 * then the script as any yarn line names one. `--cwd <dir>` may come first.
 */
function yarnScriptOf(runner: PackageScriptRunner, words: readonly string[]): PackageScriptCall | undefined {
  let at = 0;
  let prefix: string | undefined;
  while (words[at] !== undefined && isFlag(words[at]!)) {
    const word = words[at]!;
    if (runner.quiet.includes(word)) at++;
    else if (runner.prefix?.includes(word) === true && words[at + 1] !== undefined) {
      prefix = words[at + 1];
      at += 2;
    } else if (word.startsWith("--cwd=")) {
      prefix = word.slice("--cwd=".length);
      at++;
    } else return undefined;
  }
  // A `--cwd` before the subcommand, and another after it, is two answers to one question.
  const withPrefix = (call: PackageScriptCall | undefined): PackageScriptCall | undefined => {
    if (call === undefined || prefix === undefined) return call;
    return call.prefix !== undefined ? undefined : { ...call, prefix };
  };
  const first = words[at];
  if (first === "workspace") {
    const name = words[at + 1];
    if (name === undefined || isFlag(name)) return undefined;
    const inner = managerScriptOf(runner, words.slice(at + 2));
    if (inner === undefined || inner.workspaces !== undefined) return undefined;
    return withPrefix({ ...inner, workspaces: { picked: [name], all: false, root: false, excluded: [] }, ifPresent: false });
  }
  if (first === "workspaces") {
    const verb = words[at + 1];
    if (verb === "run") {
      const inner = managerScriptOf(runner, words.slice(at + 1));
      if (inner === undefined || inner.workspaces !== undefined) return undefined;
      return withPrefix({ ...inner, workspaces: { picked: [], all: true, root: false, excluded: [] }, ifPresent: false });
    }
    if (verb !== "foreach") return undefined;
    const picks: WorkspacePicks = { picked: [], all: false, root: false, excluded: [] };
    let i = at + 2;
    for (; i < words.length && isFlag(words[i]!); i++) {
      const word = words[i]!;
      const eq = word.startsWith("--") ? word.indexOf("=") : -1;
      const flag = eq > 0 ? word.slice(0, eq) : word;
      const value = (): string | undefined => (eq > 0 ? word.slice(eq + 1) : words[++i]);
      if (flag === "-A" || flag === "--all" || flag === "-W" || flag === "--worktree") {
        // The whole project — the root is one of its workspaces.
        picks.all = true;
        picks.root = true;
      } else if (flag === "-R" || flag === "--recursive") {
        // This workspace and what it depends on: not read, so every workspace, which judges more, never less.
        picks.all = true;
        picks.root = true;
      } else if (flag === "--include" || flag === "--exclude") {
        const v = value();
        if (v === undefined) return undefined;
        (flag === "--include" ? picks.picked : picks.excluded).push(v);
      } else if (FOREACH_VALUED.includes(flag)) {
        if (value() === undefined) return undefined;
      } else if (!FOREACH_QUIET.includes(flag)) return undefined;
    }
    // `--include` narrows whatever `-A` named to the workspaces it matches.
    if (picks.picked.length > 0) {
      picks.all = false;
      picks.root = false;
    } else picks.all = true;
    const inner = managerScriptOf(runner, words.slice(i));
    if (inner === undefined || inner.workspaces !== undefined) return undefined;
    // `foreach run` passes over a workspace without the script.
    return withPrefix({ ...inner, workspaces: picks, ifPresent: true });
  }
  return withPrefix(managerScriptOf(runner, words.slice(at)));
}

// --- make's targets ----------------------------------------------------------------------------------

/** `make` asked to build targets: where, from which makefile, with what — what its dry run is asked. */
export interface MakeCall {
  /** Where it runs, as written (`-C sub`, several joined in order), when it was told. */
  dir?: string;
  /** The makefile it reads, as written (`-f build.mk`), when it was told. */
  makefile?: string;
  /** Its assignments (`V=1`) and targets, in order — passed to the dry run as they were written. */
  args: string[];
  /** The line is a dry run already (`make -n`): it prints what it would run, and runs nothing it prints. */
  dryRun: boolean;
}

/** Programs that are make. */
export const MAKE_PROGRAMS: readonly string[] = ["make", "gmake"];

/** Flags that change how make works but not what a recipe runs; those taking a value say so. */
const MAKE_QUIET = ["-s", "--silent", "--quiet", "-k", "--keep-going", "-S", "--no-keep-going", "--stop", "-w", "--print-directory", "--no-print-directory", "-r", "--no-builtin-rules", "-R", "--no-builtin-variables", "-B", "--always-make", "-i", "--ignore-errors", "-O", "--output-sync"];
const MAKE_DRY = ["-n", "--just-print", "--dry-run", "--recon"];
/** Variables that change the shell a printed line would run in, or make itself. */
const MAKE_SHELL_VARIABLES = ["SHELL", ".SHELLFLAGS", "MAKE", "MAKEFLAGS", "MFLAGS", "MAKEFILES", "MAKESHELL"];

/**
 * The make call a line is, or `undefined` when it cannot be read off the line: a flag this does not
 * model (`-t` touches the targets, `--eval` adds a rule, `-q`, `-p`), two makefiles, or an assignment
 * to the shell a printed line would run in (`SHELL=…`).
 */
export function makeCallOf(command: ParsedCommand): MakeCall | undefined {
  if (!MAKE_PROGRAMS.includes(command.program) || command.dynamic === true) return undefined;
  const words = (command.words ?? []).slice((command.programIndex ?? 0) + 1).map((w) => w.value);
  const args: string[] = [];
  const dirs: string[] = [];
  let makefile: string | undefined;
  let dryRun = false;
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    if (!isFlag(word)) {
      const assigned = /^([A-Za-z_.][A-Za-z0-9_.]*)\s*[:?+]?=/.exec(word);
      if (assigned !== null && MAKE_SHELL_VARIABLES.includes(assigned[1]!)) return undefined;
      args.push(word);
      continue;
    }
    const eq = word.startsWith("--") ? word.indexOf("=") : -1;
    const flag = eq > 0 ? word.slice(0, eq) : word;
    const inline = eq > 0 ? word.slice(eq + 1) : undefined;
    const value = (short: string): string | undefined => {
      if (inline !== undefined) return inline;
      if (word.length > short.length && word.startsWith(short) && !word.startsWith("--")) return word.slice(short.length);
      const next = words[++i];
      return next === undefined || isFlag(next) ? undefined : next;
    };
    if (flag === "-C" || flag === "--directory" || (word.startsWith("-C") && !word.startsWith("--"))) {
      const v = value("-C");
      if (v === undefined) return undefined;
      dirs.push(v);
    } else if (flag === "-f" || flag === "--file" || flag === "--makefile" || (word.startsWith("-f") && !word.startsWith("--"))) {
      const v = value("-f");
      if (v === undefined || makefile !== undefined) return undefined;
      makefile = v;
    } else if (flag === "-j" || flag === "--jobs" || /^-j\d+$/.test(word)) {
      // `-j 4`: the count is the next word when it is one.
      if (inline === undefined && word === "-j" && /^\d+$/.test(words[i + 1] ?? "")) i++;
    } else if (MAKE_DRY.includes(flag)) dryRun = true;
    else if (!MAKE_QUIET.includes(flag)) return undefined;
  }
  return { ...(dirs.length > 0 ? { dir: dirs.join("/") } : {}), ...(makefile !== undefined ? { makefile } : {}), args, dryRun };
}
