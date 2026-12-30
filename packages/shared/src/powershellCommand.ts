/**
 * PowerShell, taken apart (decision 0007 §4) — the `powershell` dialect of `shellCommand.ts`.
 *
 * A PowerShell line is read the way PowerShell reads it, not as a shell line with other quotes. A
 * statement is a command, an expression, an assignment or a keyword's (`if`, `foreach`, `try`, …). A
 * command's arguments are words, parameters (`-Path x`, `-Path:x`), arrays (`a, b`), and values that
 * run code where they are written: `$( … )`, `@( … )`, `( … )`, a script block `{ … }`, a hash
 * literal's values, an expandable string's `$( … )` and a here-string's. Every command found in any of
 * them is a request, with its span in the original line, and goes through the same embedders and
 * runners a POSIX line's do (`hooks.argv`).
 *
 * What is not a command but still acts:
 *  - an assignment to `$env:X` sets a variable for what runs after it, and one to `$function:x`,
 *    `$alias:x` or `$PSDefaultParameterValues` changes what the commands after it do: pieces nobody
 *    can vouch for;
 *  - a .NET call (`[IO.File]::WriteAllText(…)`, `(Get-Item x).Delete()`) or a property set on an object
 *    is code nobody can read off the line — a `code` request, the subject `script` — unless it is a
 *    call that changes nothing (`POWERSHELL_PURE_METHODS`, `POWERSHELL_PURE_STATICS`);
 *  - `class` and `enum` define what a name is, and `using module` loads code.
 *
 * A `function` or `filter` is its body, taken apart where it is written, its parameters read as what the line's
 * calls hand them (`shellVariables.ts`). A call of one is no request of its own: its body's are what it does.
 *
 * A line PowerShell itself would refuse to parse — an unterminated string, a missing brace, `<` — is
 * unparsed. PowerShell runs none of a script it cannot parse, and the policy asks rather than allows.
 *
 * Calibrated against PowerShell's own parser (`[System.Management.Automation.Language.Parser]`): a
 * word that starts with a quote ends with it (`"a"b` is two), `(` and `{` end a word (`foo(bar)` is
 * two), `>` inside a word is a character of it (`x>y`), a parameter's name ends at `.` (`-o.txt` is
 * `-o` and `.txt`), and `` ` `` before a newline inside a word is a newline of the word.
 */
import type { TextSpan } from "./commandParts";
import type { ShellRequest } from "./shellCommand";
import { POWERSHELL_ALIASES, POWERSHELL_PURE_METHODS, POWERSHELL_PURE_STATICS, isHarmlessVariable } from "./shellTables";
import { setIn, type CallArgument, type FunctionCall, type FunctionReads, type VariableScope } from "./shellVariables";
import type { ShellToken, ShellWalk } from "./shellWords";

export interface PowerShellHooks {
  /** One command's words, taken apart as any argv is: embedders opened, runners marked. */
  argv(words: ShellToken[], via: string[], depth: number): ShellWalk;
  /**
   * What this text's variables are read through (`shellVariables.ts`): `$e` after `$e = "…"`, and
   * `$env:TEMP`. Absent, every variable is decided when the line runs.
   */
  scope?: VariableScope;
  /** The text defines a function, name and body, here. */
  defined?(span: TextSpan): void;
}

/** One parameter of a function: what a value it is given becomes, and what it is without one. */
interface Parameter {
  /** Lowercase. */
  name: string;
  /** `text`: as given. `string`: the same, a list made one string. `number`: when it is written as one. `list`: one value is a list of it. `other`: a type that may change it. */
  kind: "text" | "string" | "number" | "list" | "switch" | "other";
  /** Its default, when that is a literal; `null` when it is anything else. */
  given?: string | null;
}

const NUMBER_TYPES = new Set(["int", "int32", "int64", "long", "double", "single", "float", "decimal", "byte", "uint32", "uint64"]);

/** A number written the one way PowerShell writes it back: `5` — not `05`, `0x10` or `1.0`. */
const isPlainNumber = (value: string): boolean => /^(?:0|-?[1-9]\d{0,8})$/.test(value);

/** `-Path x` names the parameter `path`: in any case, or by the start of it no other shares. */
function parameterNamed(written: string, list: readonly Parameter[]): Parameter | undefined {
  const name = written.slice(1).toLowerCase();
  const exact = list.find((p) => p.name === name);
  if (exact !== undefined) return exact;
  const some = list.filter((p) => p.name.startsWith(name));
  return some.length === 1 ? some[0] : undefined;
}

/**
 * What each of a function's parameters is in one call, and what is left over for `$args` — named ones
 * first, then the rest in order, as PowerShell binds them. A name in neither is not known; `undefined`
 * when nothing is: a parameter named that is none of them, or named twice.
 */
function boundIn(list: readonly Parameter[], call: FunctionCall): { values: Map<string, CallArgument>; rest: CallArgument[] } | undefined {
  const given = new Map<string, CallArgument>();
  const loose: CallArgument[] = [];
  for (let k = 0; k < call.args.length; k++) {
    const arg = call.args[k]!;
    if (arg.name === undefined || list.length === 0) {
      loose.push(arg);
      continue;
    }
    const parameter = parameterNamed(arg.name, list);
    if (parameter === undefined || given.has(parameter.name)) return undefined;
    const next = call.args[k + 1];
    if (parameter.kind === "switch") {
      if (next?.bound === true) k++;
      given.set(parameter.name, {});
      continue;
    }
    if (next === undefined || next.name !== undefined) return undefined;
    given.set(parameter.name, next);
    k++;
  }
  const values = new Map<string, CallArgument>();
  for (const parameter of list) {
    const { name, kind } = parameter;
    const arg = given.get(name) ?? (kind === "switch" ? undefined : loose.shift());
    if (kind === "switch" || kind === "other") continue;
    if (arg === undefined) {
      const without = parameter.given === undefined ? (kind === "text" || kind === "string" ? "" : null) : parameter.given;
      if (without !== null) values.set(name, { value: without });
    } else if (kind === "text") values.set(name, arg);
    else if (kind === "list") values.set(name, arg.items !== undefined ? { items: arg.items } : arg);
    else if (arg.value !== undefined && (kind === "string" || isPlainNumber(arg.value))) values.set(name, arg);
  }
  return { values, rest: loose };
}

/** What a function's body reads off a call: its parameters, less the ones `changed` in it, and `$args`. `list` undefined: not read. */
function readsOf(list: readonly Parameter[] | undefined, changed: ReadonlySet<string>): FunctionReads {
  const names = new Set((list ?? []).map((p) => p.name).filter((name) => !changed.has(name)));
  return {
    has: (key) => list !== undefined && (names.has(key) || /^args(?:\[\d+\])?$/.test(key)),
    read: (call, key) => {
      const bound = boundIn(list!, call);
      if (bound === undefined || names.has(key)) return bound?.values.get(key);
      const rest = bound.rest.map((arg) => (arg.bound === true ? undefined : (arg.value ?? arg.name)));
      const nth = /^args\[(\d+)\]$/.exec(key);
      if (nth !== null) {
        const value = rest[Number(nth[1])];
        return value !== undefined ? { value } : undefined;
      }
      if (rest.some((value) => value === undefined)) return undefined;
      return rest.length === 1 ? { value: rest[0]!, items: [rest[0]!] } : { items: rest as string[] };
    },
  };
}

/** A line PowerShell would refuse to parse. */
class Syntax extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

/** PowerShell's quotes: the typewriter ones, and the typographic ones it reads as the same. */
const SINGLE_QUOTES = "'\u2018\u2019\u201a\u201b";
const DOUBLE_QUOTES = '"\u201c\u201d\u201e';
/** PowerShell's dashes: a parameter or an operator may be written with any of them. */
const DASHES = "-\u2013\u2014\u2015";

const isSingleQuote = (c: string | undefined): boolean => c !== undefined && c.length === 1 && SINGLE_QUOTES.includes(c);
const isDoubleQuote = (c: string | undefined): boolean => c !== undefined && c.length === 1 && DOUBLE_QUOTES.includes(c);
const isQuote = (c: string | undefined): boolean => isSingleQuote(c) || isDoubleQuote(c);
const isDash = (c: string | undefined): boolean => c !== undefined && c.length === 1 && DASHES.includes(c);
const isWordChar = (c: string | undefined): boolean => c !== undefined && /^[A-Za-z0-9_]$/.test(c);
/** What a splatted variable's name is made of: a word, a scope (`@global:a`), and PowerShell's own `?`. */
const isSplatChar = (c: string | undefined): boolean => c !== undefined && /^[A-Za-z0-9_:?]$/.test(c);
const isLetter = (c: string | undefined): boolean => c !== undefined && /^[A-Za-z]$/.test(c);
const isBlank = (c: string | undefined): boolean =>
  c !== undefined &&
  (c === " " || c === "\t" || c === "\r" || c === "\f" || c === "\v" || c === "\u00a0" || c === "\ufeff" || c === "\u1680" || (c >= "\u2000" && c <= "\u200a") || c === "\u202f" || c === "\u205f" || c === "\u3000");

/** What a backtick makes of the character after it. */
const ESCAPES: Readonly<Record<string, string>> = { "0": "\0", a: "\x07", b: "\b", e: "\x1b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v" };

/** Words that begin a statement of their own, at the start of one. */
const KEYWORDS = new Set([
  "if", "elseif", "else", "switch", "foreach", "for", "while", "do", "until", "try", "catch", "finally", "trap", "function", "filter",
  "workflow", "configuration", "class", "enum", "param", "begin", "process", "end", "clean", "dynamicparam", "return", "throw", "exit",
  "break", "continue", "using", "data", "parallel", "sequence", "inlinescript", "hidden", "static", "define", "from", "var",
]);

/** A number, as PowerShell writes one: `0x1F`, `1.5e3`, `10kb`, `5L`. Never the first dot of `1..3`. */
const NUMBER = /^(0x[0-9a-f]+|0b[01]+|(\d+(\.(?!\.)\d*)?|\.\d+)(e[+-]?\d+)?)(ul|us|uy|u|l|d|y|s|n)?(kb|mb|gb|tb|pb)?/i;

const MAX_NESTING = 128;

/** What may stand before a variable's name: its scope, or a drive whose items are variables of a kind. */
const VARIABLE_DRIVES = new Set(["global", "script", "local", "private", "using", "workflow", "env", "variable", "function", "alias"]);

/** A string's text, with where each character was written. */
interface Piece {
  value: string;
  map: number[];
  dynamic: boolean;
}

/** `.Where({ … })` and `.ForEach({ … })` run the block, which is taken apart; handed a name, they call it. */
function pureMethod(name: string, text: string, open: number): boolean {
  const lower = name.toLowerCase();
  if (!POWERSHELL_PURE_METHODS.includes(lower)) return false;
  if (lower === "where" || lower === "foreach") return /^\(\s*\{/.test(text.slice(open));
  return true;
}

/** `[string]::Join`, `[IO.Path]::Combine`, `[List[int]]::new` — by the type's name, without `System.` or its type arguments. */
function pureStatic(type: string | undefined, name: string): boolean {
  if (type === undefined) return false;
  const key = type.toLowerCase().replace(/^system\./, "").replace(/\[.*$/s, "").trim();
  const members = Object.hasOwn(POWERSHELL_PURE_STATICS, key) ? POWERSHELL_PURE_STATICS[key] : undefined;
  return members !== undefined && (members === "*" || members.includes(name.toLowerCase()));
}

/** The comma-separated targets of an assignment (`$a, $b = 1, 2`), as offsets into `text`. */
function targetsOf(text: string, from: number, to: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let depth = 0;
  let start = from;
  for (let k = from; k < to; k++) {
    const c = text[k];
    if (c === "[" || c === "(" || c === "{") depth++;
    else if (c === "]" || c === ")" || c === "}") depth--;
    else if (c === "," && depth === 0) {
      out.push([start, k]);
      start = k + 1;
    }
  }
  out.push([start, to]);
  return out.map(([a, b]) => {
    while (a < b && isBlank(text[a])) a++;
    while (b > a && (isBlank(text[b - 1]) || text[b - 1] === "\n")) b--;
    return [a, b];
  });
}

class Parser {
  i = 0;
  readonly requests: ShellRequest[] = [];
  unparsed: string | undefined;
  /** The regions the parser is inside, outermost first (`{…}`, `$(…)`): what each request was opened out of. */
  private readonly marks: string[] = [];
  /** How many script blocks handed to something else (`Start-Job { … }`, `$x = { … }`) the walk is in: where they run, the line's functions may not be. */
  private elsewhere = 0;
  /** How many script blocks the walk is in, inside the function being read: each has an `$args` of its own. */
  private blocks = 0;
  /** The command being read runs the blocks it is handed right here (`ForEach-Object { … }`). */
  private runsBlocks = false;

  constructor(
    private readonly text: string,
    private readonly map: readonly number[] | undefined,
    private readonly via: readonly string[],
    private readonly depth: number,
    private readonly hooks: PowerShellHooks,
  ) {}

  // --- where things are ----------------------------------------------------------------------

  /** The original-line offset of `text[k]`. */
  private at(k: number): number {
    const map = this.map;
    if (map === undefined) return k;
    return k < map.length ? map[k]! : (map[map.length - 1] ?? -1) + 1;
  }

  /** The original-line offset just past `text[k - 1]`. */
  private end(k: number): number {
    return k > 0 ? this.at(k - 1) + 1 : this.at(0);
  }

  private span(from: number, to: number): TextSpan {
    return { start: this.at(from), end: this.end(to) };
  }

  private viaNow(): string[] {
    return [...this.via, ...this.marks];
  }

  private withVia<T extends object>(request: T): T & { via?: string[] } {
    const via = this.viaNow();
    return via.length > 0 ? { ...request, via } : request;
  }

  /** PowerShell syntax this does not model, which leaves the line unparsed. */
  private unmodelled(from: number, to: number, reason: string): void {
    this.requests.push(this.withVia({ kind: "unparsed" as const, span: this.span(from, to), reason }));
    this.unparsed ??= reason;
  }

  /** A piece that was read, and that nobody can vouch for. */
  private unvouched(from: number, to: number, reason: string): void {
    this.requests.push(this.withVia({ kind: "unvouched" as const, span: this.span(from, to), reason }));
  }

  /** Code the line runs that nobody can read off it — the subject `script`. */
  private code(from: number, to: number, what: string): void {
    this.requests.push(this.withVia({ kind: "code" as const, span: this.span(from, to), what }));
  }

  private merge(walk: ShellWalk): void {
    this.requests.push(...walk.requests);
    if (walk.unparsed !== undefined) this.unparsed ??= walk.unparsed;
  }

  // --- blanks --------------------------------------------------------------------------------

  /** Past blanks, line continuations and comments — never past a newline. */
  private blanks(): void {
    for (;;) {
      const c = this.text[this.i];
      if (isBlank(c)) {
        this.i++;
        continue;
      }
      if (c === "`" && (this.text[this.i + 1] === "\n" || (this.text[this.i + 1] === "\r" && this.text[this.i + 2] === "\n"))) {
        this.i += this.text[this.i + 1] === "\r" ? 3 : 2;
        continue;
      }
      if (c === "<" && this.text[this.i + 1] === "#") {
        const close = this.text.indexOf("#>", this.i + 2);
        if (close < 0) throw new Syntax("unterminated comment");
        this.i = close + 2;
        continue;
      }
      if (c === "#") {
        while (this.i < this.text.length && this.text[this.i] !== "\n") this.i++;
      }
      return;
    }
  }

  /** Past blanks and newlines. */
  private lines(): void {
    for (;;) {
      this.blanks();
      if (this.text[this.i] !== "\n") return;
      this.i++;
    }
  }

  private endsCommand(): boolean {
    const c = this.text[this.i];
    return c === undefined || c === "\n" || c === ";" || c === "|" || c === "&" || c === ")" || c === "}";
  }

  // --- statements ----------------------------------------------------------------------------

  /** Statements, to the end of the text or to `close`, which is left for the caller. */
  statements(close?: string): void {
    for (;;) {
      this.blanks();
      const c = this.text[this.i];
      if (c === undefined) {
        if (close !== undefined) throw new Syntax(`missing '${close}'`);
        return;
      }
      if (c === close) return;
      if (c === "\n" || c === ";") {
        this.i++;
        continue;
      }
      if (c === ")" || c === "}" || c === "]") throw new Syntax(`unexpected '${c}'`);
      const separated = this.statement();
      this.blanks();
      const after = this.text[this.i];
      if (!separated && after !== undefined && after !== "\n" && after !== ";" && after !== close) throw new Syntax(`unexpected '${after}'`);
    }
  }

  /**
   * One statement. True when what ended it also separates it from the next: a keyword's statement
   * (`if (…) { … } b` is two).
   */
  private statement(): boolean {
    this.blanks();
    // `:outer foreach (…)`: a loop's label.
    if (this.text[this.i] === ":" && /[A-Za-z_]/.test(this.text[this.i + 1] ?? "")) {
      this.i++;
      while (isWordChar(this.text[this.i])) this.i++;
      this.blanks();
    }
    this.attributes();
    const word = this.keyword();
    if (word !== undefined) {
      this.keywordStatement(word);
      return true;
    }
    return this.chain();
  }

  /** `[CmdletBinding()]` before a `param` block: read past, and left where they are when no `param` follows. */
  private attributes(): void {
    if (this.text[this.i] !== "[") return;
    const save = this.i;
    try {
      while (this.text[this.i] === "[") {
        this.typeLiteral();
        this.lines();
      }
      if (this.keyword() === "param") return;
    } catch (error) {
      if (!(error instanceof Syntax)) throw error;
    }
    this.i = save;
  }

  /** The keyword at `this.i`, if a statement's first word is one. */
  private keyword(): string | undefined {
    const m = /^[A-Za-z]+/.exec(this.text.slice(this.i, this.i + 16));
    if (m === null) return undefined;
    const word = m[0].toLowerCase();
    if (!KEYWORDS.has(word)) return undefined;
    const next = this.text[this.i + m[0].length];
    if (next !== undefined && !isBlank(next) && !"\n;({)}$#".includes(next)) return undefined;
    return word;
  }

  /** Pipelines joined by `&&` and `||` (PowerShell 7). A lone `&` after them is refused. */
  private chain(): boolean {
    this.pipeline();
    for (;;) {
      this.blanks();
      const two = this.text.slice(this.i, this.i + 2);
      if (two === "&&" || two === "||") {
        this.i += 2;
        this.lines();
        this.pipeline();
        continue;
      }
      // PowerShell 7 runs what is before a lone `&` in the background; Windows PowerShell — the one
      // JaiRA's own shell runs, and the only one a Windows machine is sure to have — refuses the line
      // and runs none of it. It is nearly always a URL's `&` left unquoted (`?a=1&b=2`), so the line is
      // unparsed: read as PowerShell 7 would, it is commands that never ran (2026-11-25).
      if (this.text[this.i] === "&") throw new Syntax("'&' is not allowed here: Windows PowerShell refuses the line, and PowerShell 7 would run what is before it in the background");
      return false;
    }
  }

  /** Elements joined by `|`, or an assignment — whose value is a statement of its own. */
  private pipeline(): void {
    this.blanks();
    const from = this.i;
    if (this.startsExpression()) {
      const assign = this.expression();
      if (assign !== undefined) {
        this.assignment(from, assign);
        return;
      }
    } else this.command();
    for (;;) {
      this.blanks();
      if (this.text[this.i] !== "|" || this.text[this.i + 1] === "|") return;
      this.i++;
      this.lines();
      if (!this.startsExpression()) this.command();
      else if (this.expression() !== undefined) throw new Syntax("an assignment cannot follow '|'");
    }
  }

  /** Whether the element at `this.i` is an expression (`$x`, `"…"`, `(…)`, `[T]::M()`, `5`, `-not …`) rather than a command. */
  private startsExpression(): boolean {
    const c = this.text[this.i];
    const n = this.text[this.i + 1];
    if (c === undefined) return false;
    if (c === "$" || c === "(" || c === "[" || c === "{" || c === "!" || c === "," || c === "+" || isQuote(c) || isDash(c)) return true;
    if (c === "@") return n === "(" || n === "{" || isQuote(n) || isWordChar(n);
    if (c === "." && /^\d$/.test(n ?? "")) return true;
    if (/^\d$/.test(c)) {
      // `7z x a.zip` is a program; `1..3`, `10kb`, `5 + 3` are numbers.
      const m = NUMBER.exec(this.text.slice(this.i));
      if (m === null) return false;
      const after = this.text[this.i + m[0].length];
      return after === undefined || !/[A-Za-z0-9_\\/:.]/.test(after) || this.text.startsWith("..", this.i + m[0].length);
    }
    return false;
  }

  // --- commands ------------------------------------------------------------------------------

  /** A command — after `&` (call) or `.` (dot-source), or by name — and its arguments and redirects. */
  private command(): void {
    const c = this.text[this.i];
    const n = this.text[this.i + 1];
    const lead = c === "&" && n !== "&" ? "&" : c === "." && (isBlank(n) || n === "{" || n === "$" || n === "(" || isQuote(n)) ? "." : undefined;
    if (lead !== undefined) {
      this.i++;
      this.blanks();
      if (this.endsCommand()) throw new Syntax(`a command is missing after '${lead}'`);
    }
    const words: ShellToken[] = [];
    // `& $e` where `$e` is empty: PowerShell refuses it, and nothing runs.
    let nothing = false;
    // `& { … }`, `. { … }`: the block runs here — and was taken apart where it was written.
    let block = false;
    // The words as a function is handed them: an empty variable is an argument to it.
    const handed: ShellToken[] = [];
    const outer = this.runsBlocks;
    if (lead !== undefined && this.text[this.i] === "{") {
      this.runsBlocks = true;
      this.scriptBlock();
      block = true;
    } else {
      nothing = this.emptyReference() !== undefined;
      words.push(this.word());
      handed.push(words[0]!);
    }
    this.runsBlocks = !block && /^(?:%|\?|foreach|foreach-object|where|where-object)$/i.test(words[0]!.value);
    let element = false;
    for (;;) {
      this.blanks();
      if (this.endsCommand()) break;
      const ch = this.text[this.i];
      if (ch === ",") {
        this.i++;
        this.lines();
        element = true;
        continue;
      }
      if (this.redirect()) continue;
      if (ch === "<") throw new Syntax("the '<' operator is reserved for future use");
      if (this.text.startsWith("--%", this.i) && (this.text[this.i + 3] === undefined || isBlank(this.text[this.i + 3]) || this.text[this.i + 3] === "\n")) {
        const rest = this.verbatim();
        words.push(...rest);
        handed.push(...rest);
        continue;
      }
      // An empty variable alone is no argument.
      const past = this.emptyReference();
      if (past !== undefined) {
        this.readThrough(this.i, { end: past, value: "" });
        handed.push({ type: "word", value: "", ...this.span(this.i, past), map: [], ...(element ? { element: true } : {}) });
        this.i = past;
        element = false;
        continue;
      }
      const tokens = this.allArguments() ?? this.argument();
      // `ForEach-Object -Parallel { … }` runs its block in a session of its own.
      if (tokens.some((t) => t.parameter === true && /^-(?:pa|as)/i.test(t.value))) this.runsBlocks = false;
      if (element) {
        if (tokens[0] !== undefined) tokens[0] = { ...tokens[0], element: true };
        element = false;
      }
      words.push(...tokens);
      handed.push(...tokens);
    }
    this.runsBlocks = outer;
    if (element) throw new Syntax("a value is missing after ','");
    if (block || nothing || words.length === 0 || this.calls(handed)) return;
    this.merge(this.hooks.argv(words, this.viaNow(), this.depth));
  }

  /**
   * A command as a call of the function of its name, if the line defines one: what its parameters are.
   * True when that function is surely what runs, so that its body — judged where it is written — is
   * everything this does. An alias of the name comes before it.
   */
  private calls(words: readonly ShellToken[]): boolean {
    const scope = this.hooks.scope;
    const head = words[0]!;
    if (scope === undefined) return false;
    if (head.dynamic === true) {
      if (head.early !== true) scope.callsAny();
      return false;
    }
    let call: FunctionCall | undefined = { args: [] };
    for (const word of words.slice(1)) {
      // `@params`: any arguments at all.
      if (word.dynamic === true && /^@[\w:?]+$/.test(word.value)) call = undefined;
      if (call === undefined) break;
      const known = word.dynamic !== true && word.code !== true && !(/^[-+.]?\d/.test(word.value) && NUMBER.exec(word.value.replace(/^[-+]/, ""))?.[0].length === word.value.replace(/^[-+]/, "").length && !isPlainNumber(word.value));
      const last = call.args.at(-1);
      if (word.element === true && last !== undefined && last.name === undefined) {
        const items = last.items ?? (last.value !== undefined ? [last.value] : undefined);
        const { bound } = last;
        call.args[call.args.length - 1] = { ...(items !== undefined && known ? { items: [...items, word.value] } : {}), ...(bound === true ? { bound } : {}) };
      } else if (word.parameter === true) call.args.push({ name: word.value });
      else call.args.push({ ...(known ? { value: word.value } : {}), ...(word.bound === true ? { bound: true as const } : {}) });
    }
    scope.calls(head.value, call, words.some((word) => word.early === true));
    return this.elsewhere === 0 && scope.surely(head.value) && !Object.hasOwn(POWERSHELL_ALIASES, head.value.toLowerCase());
  }

  /** `$args` or `@args` standing alone in a function's body, every one known: each a word of its own. */
  private allArguments(): ShellToken[] | undefined {
    const scope = this.hooks.scope;
    const from = this.i;
    const m = /^([$@])args(?=[\s;|)}]|$)/i.exec(this.text.slice(from, from + 6));
    if (m === null || scope === undefined || scope.frame === undefined || this.blocks > 0) return undefined;
    const items = scope.items("args");
    if (items === undefined) return undefined;
    this.i += m[0].length;
    const span = this.span(from, this.i);
    scope.record({ span, name: m[0], value: items.join(" ") });
    return items.map((value, k) => ({
      type: "word" as const,
      value,
      ...span,
      map: Array.from({ length: value.length }, (_, c) => this.at(from + Math.min(c, m[0].length - 1))),
      ...(m[1] === "$" && k > 0 ? { element: true } : {}),
    }));
  }

  /** A script block at `this.i`, taken apart where it is written. */
  private scriptBlock(): void {
    const away = this.runsBlocks ? 0 : 1;
    this.elsewhere += away;
    this.blocks++;
    this.region(1, "}", "{…}");
    this.blocks--;
    this.elsewhere -= away;
  }

  /** {@link generic}, marked when it is made of a variable nothing is listed for yet. */
  private word(): ShellToken {
    const scope = this.hooks.scope;
    if (scope === undefined) return this.generic();
    const { read, early } = scope.reading(() => this.generic());
    return early ? { ...read, early: true } : read;
  }

  /** One argument: a parameter (`-Path`, `-Path:x` — two words), or a word. */
  private argument(): ShellToken[] {
    if (isDash(this.text[this.i]) && /[A-Za-z_?]/.test(this.text[this.i + 1] ?? "")) return this.parameter();
    return [this.word()];
  }

  /** `-Name`, and `-Name:value` with its value marked `bound`. Any of PowerShell's dashes, written as `-`. */
  private parameter(): ShellToken[] {
    const from = this.i;
    let j = from + 1;
    while (j < this.text.length && !isBlank(this.text[j]) && !"\n;|&(){},:.".includes(this.text[j]!) && !isQuote(this.text[j])) j++;
    // A quote straight after the name (`-m"msg"`) makes the whole a plain word, as PowerShell reads it.
    if (isQuote(this.text[j])) return [this.generic()];
    const map = [this.at(from)];
    for (let k = from + 1; k < j; k++) map.push(this.at(k));
    const flag: ShellToken = { type: "word", value: `-${this.text.slice(from + 1, j)}`, start: this.at(from), end: this.end(j), map, parameter: true };
    this.i = j;
    if (this.text[j] !== ":") return [flag];
    this.i++;
    this.blanks();
    if (this.endsCommand() || this.text[this.i] === ",") throw new Syntax(`a value is missing after '${flag.value}:'`);
    return [flag, { ...this.word(), bound: true }];
  }

  /** `--%`: the rest of the line, to a newline or a `|`, goes to the program as it is written. */
  private verbatim(): ShellToken[] {
    this.i += 3;
    const out: ShellToken[] = [];
    for (;;) {
      while (isBlank(this.text[this.i])) this.i++;
      const c = this.text[this.i];
      if (c === undefined || c === "\n" || c === "|") return out;
      const from = this.i;
      let value = "";
      const map: number[] = [];
      while (this.i < this.text.length && !isBlank(this.text[this.i]) && this.text[this.i] !== "\n" && this.text[this.i] !== "|") {
        if (this.text[this.i] !== '"') {
          value += this.text[this.i];
          map.push(this.at(this.i));
        }
        this.i++;
      }
      out.push({ type: "word", value, start: this.at(from), end: this.end(this.i), map, ...(/%[^%\s]+%/.test(value) ? { dynamic: true } : {}) });
    }
  }

  /** A redirect at `this.i`, as a request: `>`, `>>`, `2>`, `*>>`. `2>&1` joins two streams and names no place. */
  private redirect(): boolean {
    const m = /^([1-6*])?(>>?)(&[12])?/.exec(this.text.slice(this.i, this.i + 5));
    if (m === null) return false;
    const from = this.i;
    this.i += m[0].length;
    if (m[3] !== undefined) return true;
    const opEnd = this.i;
    this.blanks();
    if (this.endsCommand() || this.text[this.i] === ",") throw new Syntax("a redirect without a target");
    const target = this.generic();
    this.requests.push(
      this.withVia({
        kind: "redirect" as const,
        span: { start: this.at(from), end: target.end },
        op: this.text.slice(from, opEnd),
        opSpan: this.span(from, opEnd),
        direction: "write" as const,
        target: target.value,
        targetSpan: { start: target.start, end: target.end },
        ...(target.dynamic === true ? { dynamic: true } : {}),
      }),
    );
    return true;
  }

  /**
   * One word: a run of characters with quotes, escapes and expansions inside it — or a value that is
   * a word of its own: a string, a variable (with its members), `( … )`, `$( … )`, `@( … )`, `@{ … }`,
   * a script block, a splat.
   */
  private generic(): ShellToken {
    const from = this.i;
    let value = "";
    const map: number[] = [];
    let dynamic = false;
    let code = false;
    const keep = (a: number, b: number): void => {
      for (let k = a; k < b; k++) {
        value += this.text[k];
        map.push(this.at(k));
      }
    };
    const add = (piece: Piece): void => {
      value += piece.value;
      map.push(...piece.map);
      if (piece.dynamic) dynamic = true;
    };
    const token = (): ShellToken => ({
      type: "word",
      value,
      start: this.at(from),
      end: this.end(this.i),
      map,
      ...(dynamic ? { dynamic: true } : {}),
      ...(code ? { code: true } : {}),
    });

    const c = this.text[this.i];
    const n = this.text[this.i + 1];
    if (c === "{") {
      this.scriptBlock();
      code = true;
      keep(from, this.i);
      return token();
    }
    if (c === "(" || (c === "@" && n === "(")) {
      this.region(c === "@" ? 2 : 1, ")", c === "@" ? "@(…)" : "(…)");
      this.postfix(from);
      dynamic = true;
      keep(from, this.i);
      return token();
    }
    if (c === "@" && n === "{") {
      this.hash();
      dynamic = true;
      keep(from, this.i);
      return token();
    }
    if (c === "@" && isSplatChar(n)) {
      // `@params`: splatted — the arguments are decided as the line runs. A word that goes on past the
      // name is no splat, and a word like any other: `@jaira/app`, `@a-b`, `@a=1`.
      let end = this.i + 1;
      while (isSplatChar(this.text[end])) end++;
      const after = this.text[end];
      if (after === undefined || isBlank(after) || "\n;|&(){},.[".includes(after)) {
        this.i = end;
        dynamic = true;
        keep(from, this.i);
        return token();
      }
    }
    if (c === "@" && isQuote(n)) {
      const here = this.hereString();
      if (here !== undefined) {
        add(here);
        return token();
      }
    }
    // A word that starts with a quote ends with it: `"a"b` is two words.
    if (isQuote(c)) {
      add(this.quoted());
      return token();
    }
    if (c === "$") {
      // `& $e …` after `$e = "…"`: the word is the value — unless a member or an index of it is taken.
      // An empty one is left as it is written, for whoever reads the word alone (`command`).
      const ref = this.nthArgument(this.i) ?? this.certainAt(this.i);
      if (ref !== undefined && ref.value !== "" && !this.memberAt(ref.end)) {
        add(this.readThrough(this.i, ref));
        this.i = ref.end;
        return token();
      }
    }
    if (c === "$" && this.dollar()) {
      this.postfix(from);
      dynamic = true;
      keep(from, this.i);
      return token();
    }
    for (;;) {
      const ch = this.text[this.i];
      if (ch === undefined || isBlank(ch) || "\n;|&(){},".includes(ch)) break;
      if (ch === "`") {
        const next = this.text[this.i + 1];
        // At the very end of the line PowerShell keeps it as it is.
        if (next === undefined) {
          keep(this.i, this.i + 1);
          this.i++;
          continue;
        }
        // `` ` `` before a newline inside a word is a newline of the word.
        const crlf = next === "\r" && this.text[this.i + 2] === "\n";
        value += crlf ? "\n" : (ESCAPES[next] ?? next);
        map.push(this.at(this.i));
        this.i += crlf ? 3 : 2;
        continue;
      }
      if (isQuote(ch)) {
        add(this.quoted());
        continue;
      }
      if (ch === "$") {
        const k = this.i;
        const ref = this.certainAt(k);
        if (ref !== undefined) {
          add(this.readThrough(k, ref));
          this.i = ref.end;
          continue;
        }
        if (this.dollar()) {
          dynamic = true;
          keep(k, this.i);
          continue;
        }
      }
      keep(this.i, this.i + 1);
      this.i++;
    }
    if (this.i === from) throw new Syntax(`unexpected '${this.text[from] ?? "end of line"}'`);
    return token();
  }

  // --- values --------------------------------------------------------------------------------

  // --- variables read through -----------------------------------------------------------------

  /**
   * A plain variable reference at `j` — `$e`, `${e}`, `$env:TEMP` — whose value the scope makes certain
   * here (`shellVariables.ts`): where it ends, and the value. Nothing is consumed or recorded.
   */
  private certainAt(j: number): { end: number; value: string } | undefined {
    const scope = this.hooks.scope;
    if (scope === undefined || this.text[j] !== "$") return undefined;
    let name: string;
    let end: number;
    if (this.text[j + 1] === "{") {
      const close = this.text.indexOf("}", j + 2);
      if (close < 0) return undefined;
      name = this.text.slice(j + 2, close);
      if (name.includes("`")) return undefined;
      end = close + 1;
    } else {
      const m = /^[A-Za-z0-9_]+(?::[A-Za-z0-9_]+)?/.exec(this.text.slice(j + 1, j + 258));
      if (m === null) return undefined;
      name = m[0];
      end = j + 1 + m[0].length;
    }
    // A block's own `$args`, not the function's it is written in.
    if (this.blocks > 0 && name.toLowerCase() === "args") return undefined;
    const value = scope.value(name);
    return value === undefined ? undefined : { end, value };
  }

  /** `$args[0]` at `j`, in a function's body. */
  private nthArgument(j: number): { end: number; value: string } | undefined {
    const m = /^\$args\[(\d+)\]/i.exec(this.text.slice(j, j + 12));
    if (m === null || this.blocks > 0) return undefined;
    const value = this.hooks.scope?.value(`args[${m[1]}]`);
    return value === undefined ? undefined : { end: j + m[0].length, value };
  }

  /** The reference standing alone at `this.i`, when its value is empty: where it ends. */
  private emptyReference(): number | undefined {
    const ref = this.certainAt(this.i);
    return ref !== undefined && ref.value === "" && !this.memberAt(ref.end) ? ref.end : undefined;
  }

  /** Whether a member or an index of the value before `k` is taken (`$e.Length`, `$e[0]`, `$e::X`). */
  private memberAt(k: number): boolean {
    const c = this.text[k];
    return c === "[" || (c === ":" && this.text[k + 1] === ":") || (c === "." && /[A-Za-z_"'$\u2018\u2019\u201c\u201d]/.test(this.text[k + 1] ?? ""));
  }

  /** The reference at `j` as its value, each character mapped into the reference — and recorded. */
  private readThrough(j: number, ref: { end: number; value: string }): Piece {
    const map: number[] = [];
    for (let k = 0; k < ref.value.length; k++) map.push(this.at(j + Math.min(k, ref.end - j - 1)));
    this.hooks.scope?.record({ span: this.span(j, ref.end), name: this.text.slice(j, ref.end), value: ref.value });
    return { value: ref.value, map, dynamic: false };
  }

  /**
   * The value `from`…`to` is, when it is a literal: a quoted string whose references are all certain,
   * or a certain reference alone. A bare word is no literal in PowerShell — `$e = C:\x.exe` runs it.
   */
  private literalAt(from: number, to: number): string | undefined {
    let end = to;
    while (end > from && (isBlank(this.text[end - 1]) || this.text[end - 1] === "\n" || this.text[end - 1] === ";")) end--;
    const c = this.text[from];
    if (isSingleQuote(c)) {
      const saved = this.i;
      this.i = from;
      try {
        const piece = this.single();
        return this.i === end ? piece.value : undefined;
      } catch (error) {
        if (error instanceof Syntax) return undefined;
        throw error;
      } finally {
        this.i = saved;
      }
    }
    if (isDoubleQuote(c)) {
      let value = "";
      let j = from + 1;
      for (;;) {
        const ch = this.text[j];
        if (ch === undefined) return undefined;
        if (isDoubleQuote(ch)) {
          if (!isDoubleQuote(this.text[j + 1])) break;
          value += '"';
          j += 2;
          continue;
        }
        if (ch === "`") {
          const n = this.text[j + 1];
          if (n === undefined) return undefined;
          value += ESCAPES[n] ?? n;
          j += 2;
          continue;
        }
        if (ch === "$") {
          const ref = this.certainAt(j);
          if (ref !== undefined) {
            value += ref.value;
            j = ref.end;
            continue;
          }
          // A `$` that names nothing is a character; one that does is decided when the line runs.
          if (/^[A-Za-z0-9_{(?^$:]/.test(this.text[j + 1] ?? "")) return undefined;
        }
        value += ch;
        j++;
      }
      return j + 1 === end ? value : undefined;
    }
    if (c === "$") {
      const ref = this.certainAt(from);
      return ref !== undefined && ref.end === end ? ref.value : undefined;
    }
    return undefined;
  }

  /**
   * The values `from`…`to` may be, when it writes them all out: a list of literals, of which a pipeline
   * then picks one — `@("a", "b") | ? { Test-Path $_ } | Select -First 1`. A filter may let none through,
   * so "" is one of them; what the filter tests is not read. Anything else is `undefined`: a list nothing
   * picks from is no single value, and a command that is not one of these may change what it is handed.
   */
  private pickedAt(from: number, to: number): string[] | undefined {
    return this.aside(from, () => {
      const items = this.literals();
      if (items === undefined) return undefined;
      let filtered = false;
      for (;;) {
        this.blanks();
        if (this.i >= to || this.text[this.i] !== "|") return undefined;
        this.i++;
        this.lines();
        const name = /^(?:\?|where-object|where|select-object|select)(?=[\s{])/i.exec(this.text.slice(this.i, this.i + 16))?.[0].toLowerCase();
        if (name === undefined) return undefined;
        this.i += name.length;
        this.blanks();
        if (name === "?" || name.startsWith("where")) {
          if (this.text[this.i] !== "{") return undefined;
          this.region(1, "}", "{…}");
          filtered = true;
          continue;
        }
        const one = /^-(first|last)[ \t]+1(?![\w.])/i.exec(this.text.slice(this.i, this.i + 32));
        if (one === null) return undefined;
        this.i += one[0].length;
        this.blanks();
        while (this.i < to && (this.text[this.i] === ";" || this.text[this.i] === "\n" || isBlank(this.text[this.i]))) this.i++;
        if (this.i < to) return undefined;
        if (filtered) return [...items, ""];
        return [one[1]!.toLowerCase() === "first" ? items[0]! : items.at(-1)!];
      }
    });
  }

  /**
   * Every value `from`…`to` may be, when all of them can be read off it: a literal or a number, one
   * picked from a list, `if (…) { 'a' } else { 'b' }`, `'a' + $b`, `Join-Path $a 'b'`, any of them in
   * parentheses. `undefined` when it may be anything else.
   */
  private valuesAt(from: number, to: number, depth = 0): string[] | undefined {
    if (depth > 8) return undefined;
    while (to > from && (isBlank(this.text[to - 1]) || ";\n\r".includes(this.text[to - 1]!))) to--;
    while (from < to && (isBlank(this.text[from]) || "\n\r".includes(this.text[from]!))) from++;
    const literal = this.literalAt(from, to);
    if (literal !== undefined) return [literal];
    const written = this.text.slice(from, to);
    if (/^-?\d+(?:\.\d+)?$/.test(written)) return [written];
    const picked = this.pickedAt(from, to);
    if (picked !== undefined) return picked;
    if (this.text[from] === "(") {
      const inside = this.aside(from, () => {
        this.region(1, ")", "(…)");
        return this.i === to ? to - 1 : undefined;
      });
      return inside === undefined ? undefined : this.valuesAt(from + 1, inside, depth + 1);
    }
    if (/^if\b/i.test(written)) return this.branchesAt(from, to, depth);
    if (/^join-path\s/i.test(written)) return this.joinedAt(from + "join-path".length, to, depth);
    return this.addedAt(from, to);
  }

  /** What `if (…) { … } else { … }` may be: what each branch is, and nothing where there is no `else`. */
  private branchesAt(from: number, to: number, depth: number): string[] | undefined {
    const blocks: Array<[number, number]> = [];
    const last = this.aside(from, () => {
      let word = "if";
      for (;;) {
        this.i += word.length;
        if (word !== "else") this.condition();
        this.lines();
        const open = this.i;
        this.body();
        blocks.push([open + 1, this.i - 1]);
        if (this.i === to) return word;
        this.lines();
        const next = this.keyword();
        if (next !== "elseif" && next !== "else") return undefined;
        word = next;
      }
    });
    if (last === undefined) return undefined;
    const out = last === "else" ? [] : [""];
    for (const [a, b] of blocks) {
      const values = this.valuesAt(a, b, depth + 1);
      if (values === undefined) return undefined;
      out.push(...values);
    }
    return out;
  }

  /** `Join-Path $a 'b'`, its two places written in order or by name. */
  private joinedAt(from: number, to: number, depth: number): string[] | undefined {
    const parts = this.aside(from, () => {
      const out: string[] = [];
      for (;;) {
        this.blanks();
        if (this.i >= to) return out.length === 2 ? out : undefined;
        if (/^-(?:path|childpath)[ \t]/i.test(this.text.slice(this.i, this.i + 12))) {
          this.i += this.text.slice(this.i).search(/[ \t]/);
          continue;
        }
        if (isDash(this.text[this.i])) return undefined;
        const start = this.i;
        const word = this.generic();
        const value = word.dynamic !== true ? word.value : this.text[start] === "(" ? this.valuesAt(start, this.i, depth + 1)?.[0] : undefined;
        if (value === undefined || value === "" || word.code === true) return undefined;
        out.push(value);
      }
    });
    if (parts === undefined) return undefined;
    const [parent, child] = parts as [string, string];
    const slash = /\\|^[A-Za-z]:/.test(parent) ? "\\" : "/";
    return [`${parent.replace(/[\\/]+$/, "")}${slash}${child.replace(/^[\\/]+/, "")}`];
  }

  /** `'a' + $b + "c"`: strings, put together. */
  private addedAt(from: number, to: number): string[] | undefined {
    return this.aside(from, () => {
      let out = "";
      for (;;) {
        this.lines();
        const start = this.i;
        if (isQuote(this.text[start])) this.quoted();
        else {
          const ref = this.certainAt(start);
          if (ref === undefined) return undefined;
          this.i = ref.end;
        }
        const value = this.literalAt(start, this.i);
        if (value === undefined) return undefined;
        out += value;
        this.blanks();
        if (this.i >= to) return [out];
        if (this.text[this.i] !== "+") return undefined;
        this.i++;
      }
    });
  }

  /** The variable standing alone at `j`, by name, for the list it may hold: where it ends. */
  private nameAt(j: number): { end: number; name: string } | undefined {
    const m = /^\$(?:\{([^}:`]*)\}|([A-Za-z0-9_]+))(?![\w:[.(])/.exec(this.text.slice(j, j + 258));
    return m === null ? undefined : { end: j + m[0].length, name: m[1] ?? m[2]! };
  }

  /** The literals `from`…`to` lists and nothing else — what a `foreach` walks. */
  private listedAt(from: number, to: number): string[] | undefined {
    return this.aside(from, () => {
      const items = this.literals();
      this.lines();
      return this.i === to ? items : undefined;
    });
  }

  /** `"a", "b"`, `("a", "b")` or `@("a", "b")` at `this.i`, as its values, when every one is a literal. */
  private literals(): string[] | undefined {
    this.lines();
    const open = this.text[this.i] === "@" && this.text[this.i + 1] === "(" ? 2 : this.text[this.i] === "(" ? 1 : 0;
    this.i += open;
    const out: string[] = [];
    for (;;) {
      if (open > 0 || out.length > 0) this.lines();
      const start = this.i;
      const held = this.nameAt(start);
      const items = held !== undefined ? this.hooks.scope?.items(held.name) : undefined;
      if (items !== undefined) {
        // `$dirs` in a list is everything it holds.
        this.i = held!.end;
        out.push(...items);
      } else {
        if (isQuote(this.text[start])) this.quoted();
        else {
          const ref = this.certainAt(start);
          if (ref === undefined) return undefined;
          this.i = ref.end;
        }
        const value = this.literalAt(start, this.i);
        if (value === undefined) return undefined;
        out.push(value);
      }
      if (open > 0) this.lines();
      else this.blanks();
      if (this.text[this.i] !== ",") break;
      this.i++;
    }
    if (open === 0) return out;
    if (this.text[this.i] !== ")") return undefined;
    this.i++;
    return out;
  }

  /** Read from `from` again without consuming or requesting anything: that text was taken apart already. */
  private aside<T>(from: number, read: () => T | undefined): T | undefined {
    const { i, unparsed, elsewhere, blocks, runsBlocks } = this;
    const requests = this.requests.length;
    const marks = this.marks.length;
    this.i = from;
    try {
      return read();
    } catch (error) {
      if (error instanceof Syntax) return undefined;
      throw error;
    } finally {
      this.i = i;
      this.unparsed = unparsed;
      this.elsewhere = elsewhere;
      this.blocks = blocks;
      this.runsBlocks = runsBlocks;
      this.requests.length = requests;
      this.marks.length = marks;
    }
  }

  /** `$( … )` or a variable at `this.i`: past it, and true; false (and nowhere) for a `$` that is a character. */
  private dollar(): boolean {
    if (this.text[this.i + 1] === "(") {
      this.region(2, ")", "$(…)");
      return true;
    }
    return this.variable();
  }

  /**
   * `$name`, `$env:Path`, `${any name}`, `$?`, `$$`, `$^`. A name on a drive that is no scope's and no
   * variable's (`${C:\notes.txt}`, `$HKCU:Software`) is an item of that drive — read where it is
   * written, and written where it is assigned — which is code nobody reads as a file tool.
   */
  private variable(): boolean {
    const from = this.i;
    const n = this.text[this.i + 1];
    let name: string;
    if (n === "{") {
      let j = this.i + 2;
      while (j < this.text.length && this.text[j] !== "}") j += this.text[j] === "`" ? 2 : 1;
      if (j >= this.text.length) throw new Syntax("unterminated variable name");
      name = this.text.slice(this.i + 2, j);
      this.i = j + 1;
    } else if (n === "$" || n === "?" || n === "^") {
      this.i += 2;
      return true;
    } else {
      if (!isWordChar(n)) return false;
      let j = this.i + 1;
      while (isWordChar(this.text[j])) j++;
      if (this.text[j] === ":" && isWordChar(this.text[j + 1])) {
        j++;
        while (isWordChar(this.text[j])) j++;
      }
      name = this.text.slice(this.i + 1, j);
      this.i = j;
    }
    const drive = /^([^:]+):/.exec(name)?.[1]?.toLowerCase();
    if (drive !== undefined && !VARIABLE_DRIVES.has(drive)) this.code(from, this.i, `reaches the item ${name}`);
    return true;
  }

  /** What follows a value — `.Name`, `[i]`, `::Member` — where a call (`.Delete()`) is code unless it changes nothing. */
  private postfix(from: number, type?: string): void {
    let known = type;
    for (;;) {
      const c = this.text[this.i];
      if (c === "[") {
        this.region(1, "]", "[…]");
        known = undefined;
        continue;
      }
      const isStatic = c === ":" && this.text[this.i + 1] === ":";
      if (!isStatic && !(c === "." && this.text[this.i + 1] !== ".")) return;
      const dot = this.i;
      this.i += isStatic ? 2 : 1;
      let name: string | undefined;
      const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(this.text.slice(this.i));
      if (word !== null) {
        name = word[0];
        this.i += word[0].length;
      } else if (isQuote(this.text[this.i])) {
        const quoted = this.quoted();
        name = quoted.dynamic ? undefined : quoted.value;
      } else if (this.text[this.i] === "$" && this.dollar()) {
        name = undefined;
      } else if (!isStatic) {
        // A `.` that names nothing is a character of the word (`$dir.`).
        this.i = dot;
        return;
      } else throw new Syntax("a member's name is missing after '::'");
      if (this.text[this.i] === "(") {
        const pure = name !== undefined && (isStatic ? pureStatic(known, name) : pureMethod(name, this.text, this.i));
        this.region(1, ")", "(…)");
        if (!pure) this.code(from, this.i, isStatic ? `calls [${known ?? "…"}]::${name ?? "…"}()` : `calls .${name ?? "…"}()`);
      }
      known = undefined;
    }
  }

  /**
   * One expression, to where it ends — or, when it meets an assignment operator at its own level,
   * that operator's place: the expression was the assignment's target.
   */
  private expression(): { from: number; to: number } | undefined {
    // Whether a value may come next (`[` is then a type) or an operator (`[` then indexes).
    let operand = true;
    for (;;) {
      this.blanks();
      const c = this.text[this.i];
      const n = this.text[this.i + 1];
      if (c === undefined || c === "\n" || c === ";" || c === ")" || c === "}" || c === "]" || c === "|" || c === "&") return undefined;
      const from = this.i;
      const assign = /^(=|\+=|-=|\*=|\/=|%=|\?\?=)/.exec(this.text.slice(this.i, this.i + 3));
      if (assign !== null) return { from: this.i, to: this.i + assign[0].length };
      if (this.redirect()) {
        operand = false;
        continue;
      }
      if (c === "<") throw new Syntax("the '<' operator is reserved for future use");
      if (c === "@" && isQuote(n)) {
        if (this.hereString() === undefined) throw new Syntax("a here-string's opening quote must end its line");
      } else if (isQuote(c)) this.quoted();
      else if (c === "@" && n === "(") this.region(2, ")", "@(…)");
      else if (c === "@" && n === "{") this.hash();
      else if (c === "$") {
        if (!this.dollar()) throw new Syntax("unexpected '$'");
      } else if (c === "(") this.region(1, ")", "(…)");
      else if (c === "{") {
        const outer = this.runsBlocks;
        this.runsBlocks = false;
        this.scriptBlock();
        this.runsBlocks = outer;
      } else if (c === "[") {
        if (!operand) {
          this.region(1, "]", "[…]");
          continue;
        }
        const type = this.typeLiteral();
        // `[IO.File]::X`: a static member. Otherwise a cast, and a value comes next (`[int]$x`).
        if (this.text.startsWith("::", this.i)) {
          this.postfix(from, type);
          operand = false;
        }
        continue;
      } else if (/^\d$/.test(c) || (c === "." && /^\d$/.test(n ?? ""))) {
        this.i += NUMBER.exec(this.text.slice(this.i))![0].length;
      } else if (isDash(c) && isLetter(n)) {
        // An operator: `-eq`, `-replace`, `-f`, `-not`, `-join`.
        this.i++;
        while (isLetter(this.text[this.i])) this.i++;
        operand = true;
        continue;
      } else if (c === "." && n === ".") {
        this.i += 2;
        operand = true;
        continue;
      } else if (c === "," || c === "!" || c === "+" || c === "*" || c === "/" || c === "%" || c === "?" || c === ":" || isDash(c)) {
        this.i++;
        operand = true;
        continue;
      } else if (c === "." && !operand) {
        this.postfix(from);
        if (this.i === from) throw new Syntax("unexpected '.'");
        continue;
      } else {
        // A word where a value or an operator belongs (`$x Get-Item`) is an error PowerShell reports.
        throw new Syntax(`unexpected '${c}' in an expression`);
      }
      this.postfix(from);
      operand = false;
    }
  }

  /** `[T]` at `this.i`: past it, and the type's name. An attribute's arguments are read past too. */
  private typeLiteral(): string {
    const from = this.i;
    let depth = 0;
    while (this.i < this.text.length) {
      const c = this.text[this.i]!;
      if (isQuote(c)) {
        this.quoted();
        continue;
      }
      if (c === "{") throw new Syntax("a script block inside an attribute is not modelled");
      if (c === "[") depth++;
      else if (c === "]") {
        depth--;
        if (depth === 0) {
          this.i++;
          return this.text.slice(from + 1, this.i - 1).trim();
        }
      }
      this.i++;
    }
    throw new Syntax("missing ']'");
  }

  /** `@{ key = value; … }`: each value is a statement, and runs where it is written. */
  private hash(): void {
    if (this.marks.length >= MAX_NESTING) throw new Syntax("nested too deeply to follow");
    this.i += 2;
    this.marks.push("@{…}");
    for (;;) {
      this.blanks();
      const c = this.text[this.i];
      if (c === undefined) throw new Syntax("missing '}'");
      if (c === "}") {
        this.i++;
        break;
      }
      if (c === "\n" || c === ";") {
        this.i++;
        continue;
      }
      if (isQuote(c)) this.quoted();
      else if (c === "$" || c === "(") this.expression();
      else {
        const key = /^[^\s=;}]+/.exec(this.text.slice(this.i));
        if (key === null) throw new Syntax("missing a key in a hash literal");
        this.i += key[0].length;
      }
      this.blanks();
      if (this.text[this.i] !== "=") throw new Syntax("missing '=' after a key in a hash literal");
      this.i++;
      this.lines();
      this.statement();
    }
    this.marks.pop();
  }

  /** What the last region read had surely set at its end. */
  private ended: ReadonlySet<string> = new Set();

  /** A region: `open` characters at `this.i`, statements, then `close`. */
  private region(open: number, close: string, mark: string): void {
    if (this.marks.length >= MAX_NESTING) throw new Syntax("nested too deeply to follow");
    this.i += open;
    this.marks.push(mark);
    const before = this.hooks.scope?.enter();
    this.statements(close);
    // What it sets is not surely set past it: it may not run, or run in a scope of its own.
    if (before !== undefined) this.ended = this.hooks.scope!.leave(before);
    this.marks.pop();
    if (this.text[this.i] !== close) throw new Syntax(`missing '${close}'`);
    this.i++;
  }

  // --- strings -------------------------------------------------------------------------------

  private quoted(): Piece {
    return isSingleQuote(this.text[this.i]) ? this.single() : this.double();
  }

  /** `'…'`: verbatim, `''` a quote. */
  private single(): Piece {
    const piece: Piece = { value: "", map: [], dynamic: false };
    let j = this.i + 1;
    for (;;) {
      const c = this.text[j];
      if (c === undefined) throw new Syntax("unterminated string");
      if (isSingleQuote(c)) {
        if (!isSingleQuote(this.text[j + 1])) break;
        piece.value += "'";
        piece.map.push(this.at(j));
        j += 2;
        continue;
      }
      piece.value += c;
      piece.map.push(this.at(j));
      j++;
    }
    this.i = j + 1;
    return piece;
  }

  /** `"…"`: `""` a quote, backtick escapes, and `$x` and `$( … )` expanded — the latter run where they are written. */
  private double(): Piece {
    const piece: Piece = { value: "", map: [], dynamic: false };
    let j = this.i + 1;
    for (;;) {
      const c = this.text[j];
      if (c === undefined) throw new Syntax("unterminated string");
      if (isDoubleQuote(c)) {
        if (!isDoubleQuote(this.text[j + 1])) break;
        piece.value += '"';
        piece.map.push(this.at(j));
        j += 2;
        continue;
      }
      j = this.expandable(piece, j);
    }
    this.i = j + 1;
    return piece;
  }

  /** One character of an expandable string's body at `j`: an escape, an expansion, or itself. Returns where the next begins. */
  private expandable(piece: Piece, j: number): number {
    const c = this.text[j]!;
    if (c === "`") {
      const n = this.text[j + 1];
      if (n === undefined) throw new Syntax("unterminated string");
      piece.value += ESCAPES[n] ?? n;
      piece.map.push(this.at(j));
      return j + 2;
    }
    if (c === "$") {
      const ref = this.certainAt(j);
      if (ref !== undefined) {
        const read = this.readThrough(j, ref);
        piece.value += read.value;
        piece.map.push(...read.map);
        return ref.end;
      }
      const saved = this.i;
      this.i = j;
      if (this.dollar()) {
        const to = this.i;
        this.i = saved;
        for (let k = j; k < to; k++) {
          piece.value += this.text[k];
          piece.map.push(this.at(k));
        }
        piece.dynamic = true;
        return to;
      }
      this.i = saved;
    }
    piece.value += c;
    piece.map.push(this.at(j));
    return j + 1;
  }

  /**
   * `@"` … `"@` and `@'` … `'@` at `this.i`: the opening quote ends its line, and the body ends at a
   * line that begins with the closing one. `undefined` (and nowhere) when the opening is no here-string's.
   */
  private hereString(): Piece | undefined {
    const single = isSingleQuote(this.text[this.i + 1]);
    let k = this.i + 2;
    while (isBlank(this.text[k])) k++;
    if (this.text[k] !== "\n") return undefined;
    let end = -1;
    for (let e = k; e >= 0 && e < this.text.length; e = this.text.indexOf("\n", e + 1)) {
      const q = this.text[e + 1];
      if ((single ? isSingleQuote(q) : isDoubleQuote(q)) && this.text[e + 2] === "@") {
        end = e;
        break;
      }
    }
    if (end < 0) throw new Syntax("unterminated here-string");
    const piece: Piece = { value: "", map: [], dynamic: false };
    const stop = end > k + 1 && this.text[end - 1] === "\r" ? end - 1 : end;
    for (let j = k + 1; j < stop; ) {
      if (single) {
        piece.value += this.text[j];
        piece.map.push(this.at(j));
        j++;
      } else j = this.expandable(piece, j);
    }
    this.i = end + 3;
    return piece;
  }

  // --- assignments ---------------------------------------------------------------------------

  /** `target = statement`: the target judged, then the statement taken apart. */
  private assignment(from: number, op: { from: number; to: number }): void {
    const targets = targetsOf(this.text, from, op.from);
    for (const [a, b] of targets) this.target(a, b);
    this.i = op.to;
    this.lines();
    const valueFrom = this.i;
    // At the top of the text, `$e = "…"` is straight-line: what `$e` is from here on (`shellVariables.ts`).
    const top = this.marks.length === 0;
    this.statement();
    if (targets.length !== 1 || this.text.slice(op.from, op.to).trim() !== "=") return;
    const own = /^(?:\[string\]\s*)?\$(?:\{([^}:`]*)\}|([A-Za-z0-9_]+))$/i.exec(this.text.slice(targets[0]![0], targets[0]![1]).trim());
    const scope = this.hooks.scope;
    if (own === null || scope === undefined) return;
    const name = own[1] ?? own[2]!;
    scope.begins();
    const values = this.valuesAt(valueFrom, this.i);
    if (top && values?.length === 1 && !scope.chose) scope.assign(name, values[0]!);
    const items = values === undefined ? this.listedAt(valueFrom, this.i) : undefined;
    scope.gives(name, this.at(from), { values, items });
  }

  /**
   * One target of an assignment: a variable of the line's own is nothing to anybody else; one that
   * reaches past the line is a piece of its own.
   */
  private target(from: number, to: number): void {
    const written = this.text.slice(from, to);
    // Casts first: `[int]$x`, `[string[]]$names`.
    const bare = written.replace(/^(\s*\[[^\]]*(\[[^\]]*\][^\]]*)*\]\s*)+/, "");
    const variable = /^\$(?:\{([^}]*)\}|([A-Za-z0-9_?]+(?::[A-Za-z0-9_?]+)?))/.exec(bare);
    if (variable === null) {
      // `[Environment]::CurrentDirectory = …`, `(Get-Item x).IsReadOnly = …`: a property of something past the line.
      if (/::|\./.test(bare)) this.code(from, to, `sets ${written.trim()}`);
      return;
    }
    const name = variable[1] ?? variable[2]!;
    const rest = bare.slice(variable[0].length).trim();
    const colon = name.indexOf(":");
    const drive = colon > 0 ? name.slice(0, colon).toLowerCase() : undefined;
    const own = colon > 0 ? name.slice(colon + 1) : name;
    if (drive === "env") {
      // `$env:NODE_ENV = …` is the subject `set_env NODE_ENV` (decision 0007 §4, amended 2026-11-25 (latest)).
      if (!isHarmlessVariable(`$env:${own}`) && own.length > 0) {
        const at = this.text.indexOf(own, from + written.indexOf(bare));
        const nameSpan = at >= 0 && at < to ? this.span(at, at + own.length) : this.span(from, to);
        this.requests.push(this.withVia({ kind: "env" as const, span: this.span(from, to), name: own, nameSpan, reach: "line" as const }));
      }
    } else if (drive === "function" || drive === "alias") this.unvouched(from, to, `defines what '${own}' runs`);
    else if (own.toLowerCase() === "psdefaultparametervalues" && (drive === undefined || ["global", "script", "local", "private"].includes(drive))) {
      this.unvouched(from, to, "changes the parameters every command after it is given");
    } else if (rest.startsWith(".")) this.code(from, to, `sets ${written.trim()}`);
  }

  // --- keyword statements --------------------------------------------------------------------

  private condition(): void {
    this.lines();
    if (this.text[this.i] !== "(") throw new Syntax("missing '('");
    this.region(1, ")", "(…)");
  }

  private body(): void {
    this.lines();
    if (this.text[this.i] !== "{") throw new Syntax("missing '{'");
    this.region(1, "}", "{…}");
  }

  private endsStatement(): boolean {
    const c = this.text[this.i];
    return c === undefined || c === "\n" || c === ";" || c === ")" || c === "}" || c === "|" || c === "&";
  }

  /** A `{ … }` read past and not taken apart — a class's, whose methods run only when called by a .NET call. */
  private skipBraces(): void {
    let depth = 0;
    while (this.i < this.text.length) {
      const c = this.text[this.i]!;
      if (isQuote(c)) {
        this.quoted();
        continue;
      }
      if (c === "{") depth++;
      else if (c === "}" && --depth === 0) {
        this.i++;
        return;
      }
      this.i++;
    }
    throw new Syntax("missing '}'");
  }

  private keywordStatement(word: string): void {
    const from = this.i;
    this.i += word.length;
    switch (word) {
      case "if": {
        this.condition();
        this.body();
        const branches = [this.ended];
        for (;;) {
          const save = this.i;
          this.lines();
          const next = this.keyword();
          if (next === "elseif") {
            this.i += next.length;
            this.condition();
            this.body();
            branches.push(this.ended);
          } else if (next === "else") {
            this.i += next.length;
            this.body();
            // One of them ran.
            this.hooks.scope?.joins([...branches, this.ended]);
            return;
          } else {
            this.i = save;
            return;
          }
        }
      }
      case "while":
      case "for":
        this.condition();
        this.body();
        return;
      case "foreach":
        this.foreach();
        return;
      case "do": {
        this.body();
        this.lines();
        const next = this.keyword();
        if (next !== "while" && next !== "until") throw new Syntax("'do' is missing its 'while' or 'until'");
        this.i += next.length;
        this.condition();
        return;
      }
      case "switch":
        this.switchStatement();
        return;
      case "try": {
        this.body();
        for (;;) {
          const save = this.i;
          this.lines();
          const next = this.keyword();
          if (next === "catch") {
            this.i += next.length;
            this.blanks();
            while (this.text[this.i] === "[") {
              this.typeLiteral();
              this.blanks();
              if (this.text[this.i] === ",") {
                this.i++;
                this.lines();
              }
            }
            this.body();
          } else if (next === "finally") {
            this.i += next.length;
            this.body();
            return;
          } else {
            this.i = save;
            return;
          }
        }
      }
      case "trap":
        this.blanks();
        if (this.text[this.i] === "[") this.typeLiteral();
        this.body();
        return;
      case "function":
      case "filter":
        this.definition(from);
        return;
      case "workflow":
      case "configuration": {
        // It defines what a name runs for the rest of the line; the body is taken apart all the same.
        this.blanks();
        this.i += /^[^\s({]*/.exec(this.text.slice(this.i))![0].length;
        this.blanks();
        if (this.text[this.i] === "(") this.region(1, ")", "(…)");
        this.body();
        this.unmodelled(from, this.i, `'${word}' is not modelled`);
        return;
      }
      case "class":
      case "enum": {
        while (!this.endsStatement() && this.text[this.i] !== "{") this.i++;
        this.lines();
        if (this.text[this.i] !== "{") throw new Syntax(`'${word}' is missing its '{'`);
        this.skipBraces();
        this.unmodelled(from, this.i, `'${word}' is not modelled`);
        return;
      }
      case "param":
        this.blanks();
        if (this.text[this.i] !== "(") throw new Syntax("'param' is missing its '('");
        this.region(1, ")", "(…)");
        return;
      case "begin":
      case "process":
      case "end":
      case "clean":
      case "dynamicparam":
        this.body();
        return;
      case "return":
      case "throw":
      case "exit":
        this.blanks();
        if (!this.endsStatement()) this.chain();
        return;
      case "break":
      case "continue":
        this.blanks();
        if (!this.endsStatement()) this.generic();
        return;
      case "using": {
        this.blanks();
        const kind = (/^[A-Za-z]+/.exec(this.text.slice(this.i))?.[0] ?? "").toLowerCase();
        this.i += kind.length;
        const start = this.i;
        for (;;) {
          this.blanks();
          if (this.endsStatement()) break;
          if (this.text[this.i] === ",") this.i++;
          else this.generic();
        }
        if (kind === "module" || kind === "assembly") this.unvouched(from, this.i, `loads code from ${this.text.slice(start, this.i).trim()}`);
        return;
      }
      case "data":
        // `data -SupportedCommand a, b { … }`
        for (;;) {
          this.blanks();
          if (this.endsStatement() || this.text[this.i] === "{") break;
          if (this.text[this.i] === ",") this.i++;
          else this.generic();
        }
        this.body();
        return;
      case "parallel":
      case "sequence":
      case "inlinescript":
        this.body();
        this.unmodelled(from, this.i, `'${word}' belongs to a workflow, which is not modelled`);
        return;
      default:
        throw new Syntax(`unexpected '${word}'`);
    }
  }

  /** `function name(…) { … }`, past its keyword: its body, read as its calls run it. */
  private definition(from: number): void {
    const scope = this.hooks.scope;
    this.blanks();
    const written = /^[^\s({]*/.exec(this.text.slice(this.i))![0];
    this.i += written.length;
    const name = written.replace(/^(?:global|script|local|private):/i, "");
    if (name === "") throw new Syntax("a function's name is missing");
    this.blanks();
    let list: Parameter[] | undefined = [];
    if (this.text[this.i] === "(") {
      const open = this.i;
      this.region(1, ")", "(…)");
      list = this.parametersAt(open + 1, this.i - 1);
    }
    this.lines();
    // Its `param` block, and where what it does begins.
    const bodyFrom = this.i;
    const block = this.paramBlockAt(bodyFrom);
    if (block !== undefined) list = block.list;
    const codeFrom = block?.end ?? bodyFrom + 1;
    const end = this.aside(bodyFrom, () => {
      this.skipBraces();
      return this.i;
    });
    const { blocks, runsBlocks } = this;
    this.blocks = 0;
    this.runsBlocks = false;
    scope?.enterFunction(name, readsOf(end === undefined ? undefined : list, end === undefined ? new Set() : setIn(this.text.slice(codeFrom, end))));
    try {
      this.body();
    } finally {
      scope?.leaveFunction();
    }
    this.blocks = blocks;
    this.runsBlocks = runsBlocks;
    // What it changes was looked for in the wrong text: nothing is known of its parameters.
    if (end !== undefined && end !== this.i) scope?.calls(name, undefined, false);
    scope?.defines(name);
    this.hooks.defined?.(this.span(from, this.i));
  }

  /** The `param(…)` a body at `j` begins with: its parameters — `undefined` when they were not read — and where it ends. */
  private paramBlockAt(j: number): { list: Parameter[] | undefined; end: number } | undefined {
    const block = this.aside(j, () => {
      if (this.text[this.i] !== "{") return undefined;
      this.i++;
      this.lines();
      const attributes = this.i;
      this.attributes();
      const positional = !/positionalbinding/i.test(this.text.slice(attributes, this.i));
      if (this.keyword() !== "param") return undefined;
      this.i += "param".length;
      this.lines();
      if (this.text[this.i] !== "(") return undefined;
      const open = this.i;
      this.region(1, ")", "(…)");
      return { positional, open, end: this.i };
    });
    return block === undefined ? undefined : { list: block.positional ? this.parametersAt(block.open + 1, block.end - 1) : undefined, end: block.end };
  }

  /** The parameters written `from`…`to`; `undefined` when one says something of itself this does not follow. */
  private parametersAt(from: number, to: number): Parameter[] | undefined {
    return this.aside(from, () => {
      const out: Parameter[] = [];
      for (;;) {
        this.lines();
        if (this.i >= to) return out;
        let kind: Parameter["kind"] = "text";
        while (this.text[this.i] === "[") {
          const type = this.typeLiteral().toLowerCase().replace(/^system\./, "");
          this.lines();
          if (/^parameter\s*\(\s*(?:mandatory(?:\s*=\s*\$true)?)?\s*\)$/.test(type)) continue;
          if (type === "string") kind = "string";
          else if (type === "object" || type === "psobject") kind = "text";
          else if (type === "switch" || type === "management.automation.switchparameter") kind = "switch";
          else if (type === "string[]" || type === "object[]" || type === "array") kind = "list";
          else if (NUMBER_TYPES.has(type)) kind = "number";
          else if (/^[\w.]+(?:\[\])?$/.test(type)) kind = "other";
          // `[Alias('p')]`, `[Parameter(Position = 1)]`: how it is bound is not what its place says.
          else return undefined;
        }
        const name = /^\$(?:\{([^}`:]+)\}|([A-Za-z0-9_]+))/.exec(this.text.slice(this.i, this.i + 258));
        if (name === null) return undefined;
        this.i += name[0].length;
        this.lines();
        const parameter: Parameter = { name: (name[1] ?? name[2]!).toLowerCase(), kind };
        if (this.text[this.i] === "=") {
          this.i++;
          this.lines();
          const start = this.i;
          for (let depth = 0; this.i < to && (depth > 0 || this.text[this.i] !== ","); ) {
            const c = this.text[this.i]!;
            if (isQuote(c)) {
              this.quoted();
              continue;
            }
            if ("([{".includes(c)) depth++;
            else if (")]}".includes(c)) depth--;
            this.i++;
          }
          this.hooks.scope?.begins();
          const written = this.text.slice(start, this.i).trim();
          const value = isPlainNumber(written) ? written : this.literalAt(start, this.i);
          parameter.given = value === undefined || this.hooks.scope?.chose === true ? null : value;
        }
        out.push(parameter);
        if (this.i < to && this.text[this.i] !== ",") return undefined;
        this.i++;
      }
    });
  }

  /** `foreach ($x in …) { … }` — PowerShell 7's `-Parallel` and `-ThrottleLimit n` read past. */
  private foreach(): void {
    for (;;) {
      this.blanks();
      if (this.text[this.i] === "(" || this.endsStatement()) break;
      this.generic();
    }
    this.lines();
    if (this.text[this.i] !== "(") throw new Syntax("'foreach' is missing its '('");
    if (this.marks.length >= MAX_NESTING) throw new Syntax("nested too deeply to follow");
    this.i++;
    this.marks.push("(…)");
    this.lines();
    const at = this.i;
    if (this.text[this.i] !== "$" || !this.variable()) throw new Syntax("'foreach' is missing its variable");
    const own = /^\$(?:\{([^}:`]*)\}|([A-Za-z0-9_]+))$/.exec(this.text.slice(at, this.i));
    this.lines();
    if (!/^in(?![A-Za-z0-9_-])/i.test(this.text.slice(this.i))) throw new Syntax("'foreach' is missing its 'in'");
    this.i += 2;
    const listFrom = this.i;
    this.statements(")");
    this.marks.pop();
    if (this.text[this.i] !== ")") throw new Syntax("missing ')'");
    // `foreach ($p in 'a', 'b')`: the body runs with `$p` each of them.
    const scope = this.hooks.scope;
    const before = scope?.enter();
    let looped: ReadonlySet<string> | undefined;
    if (scope !== undefined && own !== null) {
      const name = own[1] ?? own[2]!;
      scope.begins();
      const items = this.listedAt(listFrom, this.i);
      if (this.marks.length === 0 && items?.length === 1 && !scope.chose) scope.assign(name, items[0]!);
      scope.gives(name, this.at(at), { values: items });
      if (items !== undefined && items.length > 0) looped = scope.enter();
    }
    this.i++;
    this.body();
    if (before !== undefined) scope!.leave(before);
    // Over a list that is not empty, its variable is set past it too.
    if (looped !== undefined) scope!.joins([looped]);
  }

  /** `switch [-File path] (…) { condition { … } … }`. `-File` reads the file it names. */
  private switchStatement(): void {
    for (;;) {
      this.blanks();
      if (!isDash(this.text[this.i]) || !isLetter(this.text[this.i + 1])) break;
      const flagFrom = this.i;
      const [flag] = this.parameter();
      if (/^-f/i.test(flag!.value)) {
        this.blanks();
        const target = this.generic();
        this.requests.push(
          this.withVia({
            kind: "redirect" as const,
            span: { start: this.at(flagFrom), end: target.end },
            op: flag!.value,
            opSpan: { start: flag!.start, end: flag!.end },
            direction: "read" as const,
            target: target.value,
            targetSpan: { start: target.start, end: target.end },
            ...(target.dynamic === true ? { dynamic: true } : {}),
          }),
        );
      }
    }
    this.blanks();
    if (this.text[this.i] === "(") this.region(1, ")", "(…)");
    this.lines();
    if (this.text[this.i] !== "{") throw new Syntax("'switch' is missing its '{'");
    if (this.marks.length >= MAX_NESTING) throw new Syntax("nested too deeply to follow");
    this.i++;
    this.marks.push("{…}");
    for (;;) {
      this.lines();
      const c = this.text[this.i];
      if (c === undefined) throw new Syntax("missing '}'");
      if (c === "}") {
        this.i++;
        break;
      }
      if (c === ";") {
        this.i++;
        continue;
      }
      // A clause's condition is a value or a script block — never a command.
      const from = this.i;
      if (c === "{") this.region(1, "}", "{…}");
      else if (c === "(") this.region(1, ")", "(…)");
      else if (isQuote(c)) this.quoted();
      else if (c === "$") {
        if (!this.dollar()) throw new Syntax("unexpected '$'");
        this.postfix(from);
      } else this.generic();
      this.lines();
      if (this.text[this.i] !== "{") throw new Syntax("a 'switch' clause is missing its '{'");
      this.region(1, "}", "{…}");
    }
    this.marks.pop();
  }
}

/**
 * Take one PowerShell text apart — a line, or the inside of `powershell -Command "…"` — with `map`
 * giving each character's offset in the original line. See the module header.
 */
export function walkPowerShell(text: string, map: readonly number[] | undefined, via: string[], depth: number, hooks: PowerShellHooks): ShellWalk {
  const parser = new Parser(text, map, via, depth, hooks);
  try {
    parser.statements();
  } catch (error) {
    // Taking a line apart never throws (`takeApart`): whatever stopped the parser — PowerShell syntax
    // it would refuse, or a line too deep for the stack — leaves the line unread, which asks.
    const reason = error instanceof Syntax ? error.reason : "the line could not be read";
    // At the top the LINE is unparsed and holds nothing: PowerShell runs none of a script it cannot
    // parse. Inside a payload the piece is, and the rest of the line is still judged.
    if (depth === 0) return { requests: [], unparsed: reason };
    const first = map === undefined ? 0 : (map[0] ?? 0);
    const last = map === undefined ? text.length : (map[map.length - 1] ?? first - 1) + 1;
    return { requests: [{ kind: "unparsed", span: { start: first, end: last }, reason, ...(via.length > 0 ? { via } : {}) }], unparsed: reason };
  }
  return { requests: parser.requests, ...(parser.unparsed !== undefined ? { unparsed: parser.unparsed } : {}) };
}
