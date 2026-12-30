/**
 * A line's VARIABLES, read through where the line and its environment alone decide them (decision 0007
 * §4, amended 2026-11-25).
 *
 * `$e = "C:\…\msedge.exe"; & $e --headless` runs msedge: the line says so. Read as written, `& $e` is a
 * program decided when the line runs, which nobody can judge. So a reference whose value is CERTAIN
 * where it is read stands for that value while the line is taken apart, and each request is judged on
 * what it runs. A value is certain when:
 *  - the text assigns it exactly once, at its top (no block, branch, loop, pipeline, `&&` or `&`), as a
 *    literal — a quoted string, or a POSIX word — whose own references are certain, before the reference;
 *  - or the text never touches it, it is an environment variable (PowerShell's `$env:X`, a POSIX `$X`,
 *    cmd's `%X%`), and the environment the line runs in holds it.
 *
 * A value may also be ONE OF SEVERAL (amended 2026-12-29): a judge (`readingsOf`) keeps, for each variable,
 * the list of every value the text may give it ({@link VariableValues}) — each place that sets it counts,
 * in a branch, a loop or straight on, whatever the order — and reads the line once for each. The list
 * holds only when EVERY place that sets the variable was read; one that was not (`$b = git branch`,
 * `$i++`) leaves the variable unknown. What it is before anything sets it is on the list too, unless a
 * place that surely ran first set it.
 *
 * A function's PARAMETERS are variables like any others, and each CALL the text makes is a place that sets
 * them all (amended 2026-12-29 (later)): `function f($p) { rm $p }; f a; f b` is read once for each call, its
 * arguments together ({@link FunctionCall}). A call this does not follow — `& $x`, a splat, an alias — leaves
 * them unknown, and so does a function nothing is seen to call.
 *
 * Never:
 *  - a name that looks like a secret's — its value would be drawn in the approval for anybody to read;
 *  - a variable the shell keeps itself (`$PWD`, `$_`, `$args`, `%ERRORLEVEL%`);
 *  - anything on a text that can set variables a way this does not follow (`eval`, `read`, `source`,
 *    `Set-Variable`, `iex`, `-OutVariable`, dot-sourcing, a `.ps1` it runs, cmd's `set`);
 *  - in POSIX and cmd, an unquoted value the shell would split, glob or read again as syntax.
 *
 * A payload the line hands another shell (`sh -c '…'`, `powershell -Command "…"`) is a text of its own,
 * with a scope of its own: it inherits the environment, less whatever the texts around it may set in it.
 *
 * Every reference read through is RECORDED with its span: what lets the approval draw the line as it
 * was written and each part as it runs (`CommandApproval.variables`).
 */
import type { ResolvedVariable } from "./commandParts";
import { isShellLocalName } from "./shellTables";

/** The environment a line runs in, by name — the host's to give; absent, only the line's own values are read. */
export type EnvironmentLookup = (name: string) => string | undefined;

/**
 * An environment's values as a {@link EnvironmentLookup}: by the exact name, and where names are not
 * case-sensitive (Windows) by any case of it — a copied environment is a plain object, which is.
 */
export function environmentLookupOf(env: Readonly<Record<string, string | undefined>>, ignoreCase: boolean): EnvironmentLookup {
  return (name) => {
    const exact = Object.hasOwn(env, name) ? env[name] : undefined;
    if (exact !== undefined || !ignoreCase) return exact;
    const lower = name.toLowerCase();
    for (const key of Object.keys(env)) if (key.toLowerCase() === lower) return env[key];
    return undefined;
  };
}

/** Lower-case names programs read from the environment all the same: the proxies curl, git and wget obey. */
const LOWER_CASE_ENVIRONMENT = ["http_proxy", "https_proxy", "ftp_proxy", "all_proxy", "no_proxy", "rsync_proxy"];

/**
 * Whether a POSIX assignment of `name` that is NOT exported (`E=x`, `read E`, `local E=x`) reaches the
 * programs the line runs after it: only when `name` is in the environment already — the shell then
 * hands them its new value (decision 0007 §4, amended 2026-11-25 (later)). Without the environment,
 * guessed from the convention that a program's variables are upper case (`PATH`, `GIT_DIR`) and a
 * shell's own are not (`line`, `f`) — the proxies excepted.
 */
export function reachesPrograms(name: string, env: EnvironmentLookup | undefined): boolean {
  if (env !== undefined) return env(name) !== undefined;
  return !isShellLocalName(name) || LOWER_CASE_ENVIRONMENT.includes(name);
}

export type VariableDialect = "posix" | "powershell" | "cmd";

/** A name whose value is a credential's, or may be: never read through, so never drawn. */
const SECRET = /pass|secret|token|credential|auth|cookie|session|private|signature|cert|apikey|(?:^|[_-])(?:api[_-]?)?keys?(?:$|[_-])/i;

export function looksSecret(name: string): boolean {
  return SECRET.test(name);
}

/** What a POSIX shell keeps itself, whatever the environment says. */
const POSIX_KEPT = new Set([
  "PWD", "OLDPWD", "RANDOM", "SRANDOM", "SECONDS", "LINENO", "BASHPID", "PPID", "UID", "EUID", "REPLY", "OPTIND", "OPTARG", "OPTERR",
  "IFS", "PIPESTATUS", "FUNCNAME", "BASH_SOURCE", "BASH_LINENO", "BASH_REMATCH", "BASH_COMMAND", "BASH_SUBSHELL", "HISTCMD",
  "EPOCHSECONDS", "EPOCHREALTIME", "COLUMNS", "LINES", "SHLVL", "_",
]);

/** cmd's dynamic variables, lowercase: decided as the line runs. */
const CMD_KEPT = new Set(["cd", "date", "time", "random", "errorlevel", "cmdextversion", "cmdcmdline", "highestnumanodenumber", "__cd__", "__appdir__"]);

/** PowerShell's automatic variables, lowercase: PowerShell sets them, not the line. */
const POWERSHELL_AUTOMATIC = new Set([
  "_", "psitem", "args", "input", "this", "matches", "lastexitcode", "error", "pwd", "home", "host", "myinvocation", "pscmdlet",
  "psboundparameters", "psscriptroot", "pscommandpath", "executioncontext", "true", "false", "null", "ofs", "shellid", "pid",
  "profile", "psversiontable", "pshome", "stacktrace", "event", "eventargs", "eventsubscriber", "sender", "foreach", "switch",
  "nestedpromptlevel", "consolefilename", "islinux", "iswindows", "ismacos", "iscoreclr", "psculture", "psuiculture",
  "psedition", "psdebugcontext", "pssenderinfo", "psitem", "?", "^", "$",
]);

/**
 * PowerShell that can set a variable this does not follow: the `*-Variable` cmdlets and their aliases,
 * the `variable:` drive, `iex`, `[ref]`, the common parameters that name a variable to fill, a session
 * state reached by hand, a script it runs (whose `$global:` reaches this line's), and dot-sourcing.
 */
const POWERSHELL_UNFOLLOWED =
  /(?<![\w$.-])(?:set|sv|nv|rv|clv|gv|iex|ipmo)(?![\w-])|\b(?:set|new|remove|clear|get)-variable\b|\binvoke-expression\b|\bimport-module\b|variable:|\$executioncontext\b|\$pscmdlet\b|\[ref\]|(?<![\w-])[-\u2013\u2014\u2015](?:ov|ev|wv|iv|pv|pi|outv|errorv|warningv|informationv|pipelinev)\w*|\.psm?1\b|(?:^|[\n;|&({])\s*\.\s+\S/i;

/** PowerShell that can change the environment a payload inherits, past `$env:X = …`. */
const POWERSHELL_ENVIRONMENT = /(?<![$\w{])env:|setenvironmentvariable|\[(?:system\.)?environment\]::/i;

/** POSIX that can set a variable this does not follow. */
const POSIX_UNFOLLOWED =
  /(?<![\w./$-])(?:eval|source|read|declare|typeset|local(?=\s+-)|readonly|unset|getopts|mapfile|readarray|let|set|select|printf|export\s+-n)(?![\w.-])|\(\(|(?:^|[\n;&|(){}]|\b(?:then|do|else)\b)\s*\.\s+\S/;

/**
 * PowerShell that can call a function, or change what its name runs, where no call is written: the
 * `function:` drive, `Get-Command`, an alias, and the `--%` that ends PowerShell's reading of a line.
 */
const POWERSHELL_CALLS_UNFOLLOWED = /function:|(?<![\w-])(?:get-command|gcm|set-alias|new-alias|sal|nal)(?![\w-])|--%/i;

/**
 * POSIX that can call a function where no call is written, change what its name runs, or change its
 * arguments under it (`shift`, `set --`) — and `case`, whose `)` closes nothing.
 */
const POSIX_CALLS_UNFOLLOWED =
  /(?<![\w./$-])(?:eval|source|set|shift|alias|trap|unset|case|select|coproc|command_not_found_handle|export\s+-[a-z]*f)(?![\w.-])|(?:^|[\n;&|(){}]|\b(?:then|do|else)\b)\s*\.\s+\S/;

/** A POSIX function's name where it is defined, up to its body. Group 1 after `function`, group 2 before `()`. */
export const POSIX_DEFINITION = /(?:function[ \t]+([^\s;&|<>()$`'"\\{}=]+)(?:[ \t]*\([ \t]*\))?|([A-Za-z_][^\s;&|<>()$`'"\\{}=]*)[ \t]*\([ \t]*\))\s*(?=\{\s|\()/.source;
const POWERSHELL_DEFINITION = /(?<![\w$.-])(?:function|filter)\s+(?:(?:global|script|local|private):)?([^\s({]+)/gi;

/** cmd that sets a variable — and so changes what `%X%` is, on a line of its own after it. */
const CMD_UNFOLLOWED = /(?<![\w-])(?:set|call|setlocal)(?![\w-])/i;

/** A PowerShell variable reference: `$x`, `$env:X`, `${any name}`. Group 1 a braced name, group 2 a bare one. */
const POWERSHELL_REFERENCE = /\$(?:\{([^}]*)\}|([A-Za-z0-9_?]+(?::[A-Za-z0-9_?]+)?))/g;
/**
 * What makes a reference to it an assignment: `=`, `+=`, `??=`, and `++`/`--` standing alone — not the
 * `--headless` an argument starts with (`& $e --headless`).
 */
const POWERSHELL_ASSIGNS = /^\s*(?:=(?!=)|[+\-*/%]=|\?\?=)|^\s*(?:\+\+|--)(?![\w-])/;

/** What one variable of one text may be. */
interface VariableEntry {
  /** Each value it may have, when it is a single value. */
  values: Set<string>;
  /** It may be a value that is not listed: nothing is known of it. */
  open: boolean;
  /** Each value a loop over it may give, where it may be a list (`$dirs = 'a', 'b'`). */
  items: Set<string>;
  /** A loop over it may give a value that is not listed. */
  itemsOpen: boolean;
}

/** What one place that sets a variable may give it: a value, or a list; neither, when it was not read. */
export interface VariableGiven {
  values?: readonly string[] | undefined;
  items?: readonly string[] | undefined;
}

/**
 * Every value the variables of a line may have, as its readings find them. One variable's values may be
 * made of another's (`$b = "$a/x"`), so `readingsOf` reads the line until the lists stop growing; it only
 * ever adds to them.
 */
export class VariableValues {
  private readonly entries = new Map<string, VariableEntry>();
  /** Whether anything was added since the last {@link settled}. */
  private grew = false;

  get(key: string): VariableEntry | undefined {
    return this.entries.get(key);
  }

  add(key: string, given: VariableGiven): void {
    const entry = this.entries.get(key) ?? { values: new Set<string>(), open: false, items: new Set<string>(), itemsOpen: false };
    const before = this.sizeOf(entry);
    for (const value of given.values ?? []) entry.values.add(value);
    // A single value looped over is a list of one.
    for (const item of given.items ?? given.values ?? []) entry.items.add(item);
    if (given.values === undefined) entry.open = true;
    if (given.items === undefined && given.values === undefined) entry.itemsOpen = true;
    if (!this.entries.has(key) || this.sizeOf(entry) !== before) this.grew = true;
    this.entries.set(key, entry);
  }

  /** Whether nothing was added since this was last asked. */
  settled(): boolean {
    const { grew } = this;
    this.grew = false;
    return !grew;
  }

  private sizeOf(entry: VariableEntry): number {
    return entry.values.size + entry.items.size + (entry.open ? 1 : 0) + (entry.itemsOpen ? 1 : 0);
  }
}

/**
 * The choices one READING of a line makes: for each variable that may be one of several values, which one
 * it is here. A choice met with none made yet takes the first and is left in {@link open}, for
 * `readingsOf` to read the line again with each of the others.
 */
export class VariableChoices {
  /** The first choice this reading used and nobody had made: the variable, and every value it may have. */
  open: { key: string; values: readonly string[] } | undefined;
  /** A value was asked for whose variable has nothing listed YET: what it was for says nothing, either way. */
  early = false;
  /** A value was asked for that is another in another reading: what is made of it is not certain. */
  chose = false;

  constructor(
    readonly known: VariableValues,
    private readonly made: ReadonlyMap<string, string> = new Map(),
  ) {}

  /** The value the variable `key` has in this reading, one of `values`. */
  pick(key: string, values: readonly string[]): string {
    const made = this.made.get(key);
    this.chose = true;
    if (made === undefined) this.open ??= { key, values };
    return made ?? values[0]!;
  }

  /** This reading's choices, and the open one made each way. */
  each(): Array<Map<string, string>> {
    const { open } = this;
    return open === undefined ? [] : open.values.map((value) => new Map(this.made).set(open.key, value));
  }
}

/** One argument a call hands a function: its value, or its elements when it is a list; neither when not known. */
export interface CallArgument {
  value?: string;
  items?: string[];
  /** A PowerShell parameter's name, dash first (`-Path`): the argument after it is its value. */
  name?: string;
  /** The value a PowerShell parameter was given with a colon (`-Path:x`). */
  bound?: true;
}

/** One call of a function. `open`: arguments past these that nobody can count (a glob, an unquoted `$x`). */
export interface FunctionCall {
  args: CallArgument[];
  open?: true;
}

/** What a function's body reads off the call that runs it. */
export interface FunctionReads {
  /** Whether `key` is one of its parameters — or of what the shell keeps its arguments in — and not changed in its body. */
  has(key: string): boolean;
  /** What `key` is in `call`; undefined when that is not known. */
  read(call: FunctionCall, key: string): { value?: string; items?: string[] } | undefined;
}

/** A function whose body is being read: where its calls are listed. */
export interface FunctionFrame {
  key: string;
  reads: FunctionReads;
}

/** A POSIX function's `$1`…, and all of them at once as `@`. */
export const POSITIONAL: FunctionReads = {
  has: (key) => /^(?:[1-9]\d*|@)$/.test(key),
  read: ({ args, open }, key) => {
    if (key === "@") return open === true || args.some((a) => a.value === undefined) ? undefined : { items: args.map((a) => a.value!) };
    const arg = args[Number(key) - 1];
    return arg ?? (open === true ? undefined : { value: "" });
  },
};

/** What one text does to its variables, as far as this follows it. */
interface Analysis {
  /** Nothing on the text is certain: it can set variables a way this does not follow. */
  all: boolean;
  /** How many times the text assigns each name (by key). */
  assigned: Map<string, number>;
  /** Names the text touches in a way this does not follow (by key). */
  touched: Set<string>;
  /** Environment names (lowercase) the text may change for what it starts. */
  environment: Set<string>;
  /** The text may change any of the environment for what it starts. */
  environmentAll: boolean;
  /** POSIX: `IFS` is touched, so no unquoted value can be said to stay one word. */
  splitting: boolean;
  /** The functions the text defines (by key). */
  functions: Set<string>;
  /** It may call them, or change what their names run, a way this does not follow. */
  callsUnfollowed: boolean;
}

const bump = (map: Map<string, number>, key: string): void => {
  map.set(key, (map.get(key) ?? 0) + 1);
};

/** Where the text writes a parameter list — `param($x)`, `function f($x)` — up to its `)`. */
function parameterLists(text: string): Array<[number, number]> {
  return [...text.matchAll(/\bparam\s*\(|\b(?:function|filter|workflow|configuration)\s+[^\s({]+\s*\(/gi)].map((m) => {
    let depth = 1;
    let end = m.index + m[0].length;
    for (; end < text.length && depth > 0; end++) depth += text[end] === "(" ? 1 : text[end] === ")" ? -1 : 0;
    return [m.index, end];
  });
}

/** The variables (by key) a PowerShell text may set, one way or another. */
export function setIn(text: string): ReadonlySet<string> {
  const { assigned, touched } = analysePowerShell(text);
  return new Set([...assigned.keys(), ...touched]);
}

function analysePowerShell(text: string): Analysis {
  const out: Analysis = { all: POWERSHELL_UNFOLLOWED.test(text), assigned: new Map(), touched: new Set(), environment: new Set(), environmentAll: POWERSHELL_ENVIRONMENT.test(text), splitting: false, functions: new Set([...text.matchAll(POWERSHELL_DEFINITION)].map((m) => m[1]!.toLowerCase())), callsUnfollowed: POWERSHELL_CALLS_UNFOLLOWED.test(text) };
  const lists = parameterLists(text);
  for (const m of text.matchAll(POWERSHELL_REFERENCE)) {
    const name = m[1] ?? m[2]!;
    const at = m.index;
    const before = text.slice(0, at);
    const after = text.slice(at + m[0].length);
    // A parameter's: the caller sets it, and `= x` after it is its default.
    if (lists.some(([from, to]) => at >= from && at < to)) {
      out.touched.add(name.toLowerCase());
      continue;
    }
    const assigning = POWERSHELL_ASSIGNS.test(after) || /(?<![\w-])(?:\+\+|--)$/.test(before);
    const colon = name.indexOf(":");
    const drive = colon > 0 ? name.slice(0, colon).toLowerCase() : undefined;
    const own = (colon > 0 ? name.slice(colon + 1) : name).toLowerCase();
    if (drive === "env") {
      if (assigning) {
        out.environment.add(own);
        out.touched.add(`env:${own}`);
      }
    } else if (drive !== undefined) {
      // `$script:e`, `$global:e`: the same variable by another way in — or a drive item, which is code.
      if (["global", "script", "local", "private", "using", "variable"].includes(drive)) out.touched.add(own);
    } else if (assigning) bump(out.assigned, own);
    else if (/^\s+in\b/i.test(after) && /foreach\s*\(\s*$/i.test(before)) bump(out.assigned, own);
  }
  // `$a, $b = 'x', 'y'`: each is set, and only the last is written before the `=`.
  for (const m of text.matchAll(/(?:\$\{?\w+\}?\s*,\s*)+\$\{?\w+\}?\s*=(?!=)/g)) for (const name of m[0].matchAll(/\w+/g)) out.touched.add(name[0].toLowerCase());
  return out;
}

function analysePosix(text: string): Analysis {
  const all = POSIX_UNFOLLOWED.test(text);
  const out: Analysis = { all, assigned: new Map(), touched: new Set(), environment: new Set(), environmentAll: all, splitting: /\bIFS\b/.test(text), functions: new Set([...text.matchAll(new RegExp(`(?:^|[\\s;&|(){}])${POSIX_DEFINITION}`, "g"))].map((m) => (m[1] ?? m[2])!)), callsUnfollowed: POSIX_CALLS_UNFOLLOWED.test(text) };
  for (const m of text.matchAll(/(?:^|[\s;&|(){}`])([A-Za-z_][A-Za-z0-9_]*)\+?=/g)) bump(out.assigned, m[1]!);
  for (const m of text.matchAll(/\bfor\s+([A-Za-z_][A-Za-z0-9_]*)/g)) bump(out.assigned, m[1]!);
  // `${X:=y}` assigns, `${X:-y}` reads something else: no reference with an operator is certain.
  for (const m of text.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)[^}A-Za-z0-9_]/g)) out.touched.add(m[1]!);
  for (const name of [...out.assigned.keys(), ...out.touched]) out.environment.add(name.toLowerCase());
  return out;
}

function analyseCmd(text: string): Analysis {
  const all = CMD_UNFOLLOWED.test(text);
  return { all, assigned: new Map(), touched: new Set(), environment: new Set(), environmentAll: all, splitting: false, functions: new Set(), callsUnfollowed: true };
}

/**
 * What one text's references are read through: the values its own top-level assignments gave, and the
 * environment it was handed less what the texts around it may have set in it.
 */
export class VariableScope {
  private readonly analysis: Analysis;
  /** What tells this text's variables from another's on the same line. */
  private readonly id: string;
  private readonly values = new Map<string, string>();
  /** Variables something that surely ran has set, where the walk now is ({@link enter}). */
  private set = new Set<string>();
  /** Where the walk found each variable set, by where that is written. */
  private readonly places = new Map<string, Set<number>>();
  /** The functions whose bodies the walk is in, innermost last. */
  private readonly frames: FunctionFrame[] = [];

  constructor(
    readonly dialect: VariableDialect,
    text: string,
    private readonly parent: VariableScope | undefined,
    private readonly env: EnvironmentLookup | undefined,
    private readonly sink: ResolvedVariable[],
    private readonly choices?: VariableChoices,
    /** The text shares its parent's variables — a POSIX `$( … )` — of which these were surely set where it stands. */
    private readonly shares?: ReadonlySet<string>,
    /** The function whose body that text stands in. */
    inside?: FunctionFrame,
  ) {
    if (inside !== undefined) this.frames.push(inside);
    this.id = `${parent === undefined ? 0 : parent.depth + 1}\n${dialect}\n${text}\n`;
    this.analysis = dialect === "powershell" ? analysePowerShell(text) : dialect === "posix" ? analysePosix(text) : analyseCmd(text);
  }

  /** POSIX names are case-sensitive; PowerShell's and cmd's are not. */
  private key(name: string): string {
    return this.dialect === "posix" ? name : name.toLowerCase();
  }

  /**
   * A top-level, straight-line assignment of a literal: kept when it is the only assignment of `name` the
   * text makes and nothing else touches it. `name` as a reference would name it (`e`, `HOME`).
   */
  assign(name: string, value: string): void {
    const key = this.key(name);
    if (this.assignable(name, key)) this.values.set(key, value);
  }

  private assignable(name: string, key: string): boolean {
    return this.analysis.assigned.get(key) === 1 && this.listed(name, key);
  }

  /** Whether the text sets `name`, and only in ways this follows. */
  private listed(name: string, key: string): boolean {
    if (this.analysis.all || this.analysis.touched.has(key) || !this.analysis.assigned.has(key)) return false;
    return !looksSecret(name) && !this.kept(name);
  }

  /** The value about to be read is a place's own: whether it is known, and certain, is asked afresh. */
  begins(): void {
    if (this.choices === undefined) return;
    this.choices.early = false;
    this.choices.chose = false;
  }

  /** One word, read, and whether it was made of what the next look may know. What {@link begins} began goes on. */
  reading<T>(read: () => T): { read: T; early: boolean } {
    const { choices } = this;
    if (choices === undefined) return { read: read(), early: false };
    const before = choices.early;
    choices.early = false;
    const out = { read: read(), early: false };
    out.early = choices.early;
    choices.early = before || out.early;
    return out;
  }

  /** Whether a value was asked for, since {@link begins}, that another reading has another of. */
  get chose(): boolean {
    return this.choices?.chose === true;
  }

  /** Whether a value was asked for, since {@link begins}, that the next look at the line may know. */
  get early(): boolean {
    return this.choices?.early === true;
  }

  /**
   * A place at `at` that sets `name`, wherever it stands, and what it may give it. `early`: it is made of
   * a variable nothing is listed for yet, so this look at the line says nothing of it.
   */
  gives(name: string, at: number, given: VariableGiven, early: boolean = this.early): void {
    const key = this.key(name);
    if (this.choices === undefined || !this.listed(name, key)) return;
    const places = this.places.get(key) ?? new Set();
    this.places.set(key, places.add(at));
    if (given.values !== undefined || given.items !== undefined || !early) this.choices.known.add(this.id + key, given);
    this.set.add(key);
  }

  /** What is surely set where the walk is, to go back to with {@link leave}: a branch may not run. */
  enter(): ReadonlySet<string> {
    return new Set(this.set);
  }

  /** Back out of a part of the text that may not have run. Returns what was surely set at its end. */
  leave(before: ReadonlySet<string>): ReadonlySet<string> {
    const ended = this.set;
    this.set = new Set(before);
    return ended;
  }

  /** One of `branches` surely ran: what each of them sets is set. */
  joins(branches: ReadonlyArray<ReadonlySet<string>>): void {
    for (const key of branches[0] ?? []) if (branches.every((branch) => branch.has(key))) this.set.add(key);
  }

  /** The text is read to its end: a variable set somewhere the walk did not see could be anything. */
  finish(): void {
    if (this.choices === undefined) return;
    for (const [key, count] of this.analysis.assigned) {
      if ((this.places.get(key)?.size ?? 0) < count) this.choices.known.add(this.id + key, {});
    }
  }

  /** What `name` may be where `set` is surely set, when all of it is listed: one value, the reading's. */
  private oneOf(name: string, key: string, set: ReadonlySet<string>): string | undefined {
    const { choices } = this;
    if (choices === undefined || !this.listed(name, key)) return undefined;
    const entry = choices.known.get(this.id + key);
    if (entry === undefined) {
      choices.early = true;
      return undefined;
    }
    if (entry.open) return undefined;
    const sure = set.has(key);
    const first = sure ? undefined : this.unset(name);
    if (!sure && first === undefined) return undefined;
    const values = [...new Set([...entry.values, ...(first !== undefined ? [first] : [])])];
    return values.length === 1 ? values[0] : choices.pick(`${this.id}${key}${sure ? "" : "?"}`, values);
  }

  /** What `name` is before the text sets it, when that is known. */
  private unset(name: string): string | undefined {
    if (this.dialect === "powershell") return "";
    if (this.env === undefined || this.parent?.environmentChanged(name.toLowerCase()) === true) return undefined;
    return this.env(name) ?? "";
  }

  // --- functions ------------------------------------------------------------------------------

  /** What a function is listed under: no variable's name. */
  private functionKey(name: string): string {
    return `${this.key(name)}()`;
  }

  /** The text that defines the function `name` as this one would run it, and whether it surely has by now. */
  private definer(name: string, set: ReadonlySet<string> = this.set): { scope: VariableScope; sure: boolean } | undefined {
    if (this.analysis.functions.has(this.key(name))) return { scope: this, sure: set.has(this.functionKey(name)) && !this.analysis.callsUnfollowed };
    if (this.shares === undefined || this.dialect !== "posix") return undefined;
    const held = this.parent?.definer(name, this.shares);
    return held !== undefined && this.analysis.callsUnfollowed ? { ...held, sure: false } : held;
  }

  /** The body of `name` is read from here to {@link leaveFunction}: what it reads is what its calls hand it. */
  enterFunction(name: string, reads: FunctionReads): void {
    this.frames.push({ key: this.id + this.functionKey(name), reads });
  }

  leaveFunction(): void {
    this.frames.pop();
  }

  /** The function whose body the walk is in, for a text inside this one. */
  get frame(): FunctionFrame | undefined {
    return this.analysis.callsUnfollowed ? undefined : this.frames.at(-1);
  }

  /** `name` runs what its body says from here on. */
  defines(name: string): void {
    this.set.add(this.functionKey(name));
  }

  /** Whether `name` surely runs a function of the line's here — whose body is judged where it is written. */
  surely(name: string): boolean {
    return this.definer(name)?.sure === true && !(this.dialect === "powershell" && this.analysis.all);
  }

  /**
   * The text calls `name`, if a function has that name: one more place that sets its parameters.
   * `call` undefined: nobody can say with what. `early`: an argument is made of a variable nothing is
   * listed for yet ({@link gives}).
   */
  calls(name: string, call: FunctionCall | undefined, early: boolean): void {
    const definer = this.definer(name);
    if (definer === undefined || this.choices === undefined || early) return;
    this.choices.known.add(definer.scope.id + this.functionKey(name), call === undefined ? {} : { values: [JSON.stringify(call)] });
  }

  /** The text runs something decided when the line runs: it could be any function. */
  callsAny(): void {
    for (const name of this.analysis.functions) this.calls(name, undefined, false);
    if (this.shares !== undefined) this.parent?.callsAny();
  }

  /** What the function being read is handed as `key`, when it is one of its parameters: the reading's call says. */
  private handed(key: string): { value?: string; items?: string[] } | undefined {
    const frame = this.frame;
    const { choices } = this;
    if (frame === undefined || choices === undefined) return undefined;
    const entry = choices.known.get(frame.key);
    if (entry === undefined) {
      choices.early = true;
      return undefined;
    }
    if (entry.open) return undefined;
    const calls = [...entry.values];
    return frame.reads.read(JSON.parse(calls.length === 1 ? calls[0]! : choices.pick(frame.key, calls)) as FunctionCall, key);
  }

  /** Whether `key` is a parameter of the function being read. */
  private isHanded(key: string): boolean {
    return this.frames.at(-1)?.reads.has(key) === true;
  }

  /** Every value a loop over `name` may give, when all of them are listed. */
  items(name: string): string[] | undefined {
    const key = this.key(name);
    if (this.isHanded(key)) {
      if ((this.dialect === "powershell" && this.analysis.all) || looksSecret(name)) return undefined;
      const handed = this.handed(key);
      return handed?.items ?? (handed?.value !== undefined ? [handed.value] : undefined);
    }
    if (this.choices === undefined || !this.listed(name, key)) return undefined;
    const entry = this.choices.known.get(this.id + key);
    if (entry === undefined) this.choices.early = true;
    return entry === undefined || entry.itemsOpen ? undefined : [...entry.items];
  }

  /** How many texts this one is inside. */
  private get depth(): number {
    return this.parent === undefined ? 0 : this.parent.depth + 1;
  }

  /**
   * The value of a reference, when it is certain where it is read: `e` and `env:TEMP` in PowerShell,
   * `HOME` in POSIX, `TEMP` in cmd. `undefined` leaves the reference decided when the line runs.
   */
  value(name: string): string | undefined {
    // A POSIX function's `$1`: nothing that sets a variable sets it.
    if (this.dialect === "posix" && this.isHanded(name)) return this.handed(name)?.value;
    if (this.analysis.all || name.length === 0 || looksSecret(name)) return undefined;
    const key = this.key(name);
    if (this.dialect === "powershell") {
      if (this.isHanded(key)) return this.handed(key)?.value;
      if (key.startsWith("env:")) return this.analysis.touched.has(key) ? undefined : this.fromEnvironment(name.slice(4));
      if (key.includes(":") || POWERSHELL_AUTOMATIC.has(key)) return undefined;
      return this.values.get(key) ?? this.oneOf(name, key, this.set);
    }
    if (this.values.has(key)) return this.values.get(key);
    if (this.listed(name, key)) return this.oneOf(name, key, this.set);
    if (this.shares !== undefined && this.choices !== undefined && this.parent !== undefined && !this.analysis.touched.has(key) && !this.analysis.assigned.has(key) && !this.kept(name)) {
      const held = this.parent.from(name, this.shares);
      if (held !== undefined) return held;
    }
    if (this.kept(name) || this.analysis.assigned.has(key) || this.analysis.touched.has(key)) return undefined;
    return this.fromEnvironment(name);
  }

  /** What `name` may be to a text inside this one that shares its variables, standing where `set` is surely set. */
  private from(name: string, set: ReadonlySet<string>): string | undefined {
    const key = this.key(name);
    if (this.listed(name, key)) return this.oneOf(name, key, set);
    if (this.analysis.all || this.analysis.touched.has(key) || this.shares === undefined) return undefined;
    return this.parent?.from(name, this.shares);
  }

  /**
   * Whether `value` stays the one word the reference was, where the reference stands: a PowerShell
   * value always does; a POSIX one unquoted is split and globbed, a cmd one read again as syntax.
   */
  fits(value: string, quoted: boolean): boolean {
    if (this.dialect === "powershell") return true;
    if (this.dialect === "posix") return quoted || ((value.length > 0 || this.choices !== undefined) && !this.analysis.splitting && !/[\s*?[\]]/.test(value));
    return quoted ? !/["%!\r\n]/.test(value) : value.length > 0 && !/[\s&|<>^"%!(),;=]/.test(value);
  }

  /** A reference read through, for the approval to draw. */
  record(resolved: ResolvedVariable): void {
    this.sink.push(resolved);
  }

  private kept(name: string): boolean {
    if (this.dialect === "posix") return POSIX_KEPT.has(name);
    if (this.dialect === "cmd") return CMD_KEPT.has(name.toLowerCase());
    return POWERSHELL_AUTOMATIC.has(name.toLowerCase());
  }

  private fromEnvironment(name: string): string | undefined {
    if (this.env === undefined || looksSecret(name) || this.environmentChanged(name.toLowerCase())) return undefined;
    return this.env(name);
  }

  /** Whether this text or one around it may have set `name` (lowercase) in the environment. */
  private environmentChanged(name: string): boolean {
    const a = this.analysis;
    if (a.environmentAll || a.environment.has(name)) return true;
    return this.parent?.environmentChanged(name) ?? false;
  }
}
