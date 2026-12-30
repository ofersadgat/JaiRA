/**
 * Variables read through as a line is taken apart (decision 0007 §4, amended 2026-11-25) —
 * `shellVariables.ts` through `takeApart(line, dialect, [], { env })`.
 */
import { describe, expect, it } from "vitest";
import { readingsOf, takeApart, type CommandDialect, type ParsedCommand } from "../src/shellCommand";
import { environmentLookupOf, looksSecret } from "../src/shellVariables";

const ENV = environmentLookupOf({ TEMP: String.raw`C:\Users\me\AppData\Local\Temp`, HOME: "/home/me", GITHUB_TOKEN: "ghp_x", SPACED: "a b", EDGE: "/opt/edge" }, true);

const commandsOf = (line: string, dialect: CommandDialect, env = ENV): ParsedCommand[] => takeApart(line, dialect, [], { env }).commands;
const first = (line: string, dialect: CommandDialect, env = ENV): ParsedCommand => commandsOf(line, dialect, env)[0]!;
const variablesOf = (line: string, dialect: CommandDialect, env = ENV): string[] =>
  (takeApart(line, dialect, [], { env }).variables ?? []).map((v) => `${line.slice(v.span.start, v.span.end)}=${v.value}`);

const EDGE = String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`;

describe("PowerShell", () => {
  const line = String.raw`$d="$env:TEMP\tdshots"; $e="${EDGE}"; foreach($n in 1..6){ & $e --headless --disable-gpu --hide-scrollbars --screenshot="$d\d$n.png" --window-size=1440,1560 --virtual-time-budget=12000 "http://127.0.0.1:8142/?hero=$n" 2>$null | Out-Null }; Start-Sleep 5; dir $d | select Name,Length`;

  it("reads `& $e` as the program it was set to, and its arguments through the variables that are certain", () => {
    const edge = commandsOf(line, "powershell").find((c) => c.program === "msedge")!;
    expect(edge.dynamic).toBeUndefined();
    expect(edge.tokens[0]).toBe(EDGE);
    // `$d` is certain, the loop's `$n` is not.
    expect(edge.tokens).toContain(String.raw`--screenshot=C:\Users\me\AppData\Local\Temp\tdshots\d$n.png`);
    expect(edge.words!.find((w) => w.value.startsWith("--screenshot"))!.dynamic).toBe(true);
    expect(commandsOf(line, "powershell").find((c) => c.program === "get-childitem")!.subcommand).toBe(String.raw`c:\users\me\appdata\local\temp\tdshots`);
  });

  it("records each reference read through, with its span in the line as written", () => {
    expect(variablesOf(line, "powershell")).toEqual([
      String.raw`$env:TEMP=C:\Users\me\AppData\Local\Temp`,
      `$e=${EDGE}`,
      String.raw`$d=C:\Users\me\AppData\Local\Temp\tdshots`,
      String.raw`$d=C:\Users\me\AppData\Local\Temp\tdshots`,
    ]);
  });

  it("reads single quotes, `${braced}` names, and a variable set to another", () => {
    expect(first("$a = 'C:\\x\\git.exe'; $b = $a; & ${b} status", "powershell").program).toBe("git");
  });

  it("leaves a value that is not certain where it is read decided at run time", () => {
    const dynamic = (l: string): boolean | undefined => commandsOf(l, "powershell").at(-1)!.dynamic;
    expect(dynamic("& $e x; $e = 'git'")).toBe(true); // read before it is set
    expect(dynamic("$e = 'git'; $e = 'rm'; & $e x")).toBe(true); // set twice
    expect(dynamic("if ($c) { $e = 'git' }; & $e x")).toBe(true); // set in a block
    expect(dynamic("$e = 'git'; foreach ($i in 1..2) { $e += 'x' }; & $e x")).toBe(true); // set again in a loop
    expect(dynamic("$e = (Get-Command git).Source; & $e x")).toBe(true); // set from what a command prints
    expect(dynamic("$e = 'git'; Set-Variable e rm; & $e x")).toBe(true); // set a way this does not follow
    expect(dynamic("$e = 'git'; .\\setup.ps1; & $e x")).toBe(true); // a script could set it
    expect(dynamic("$e = 'git'; & $e.Trim() x")).toBe(true); // a member of it
    expect(dynamic("& $env:GITHUB_TOKEN x")).toBe(true); // a secret's name
    expect(dynamic("& $env:NOPE x")).toBe(true); // not in the environment
    expect(dynamic("$env:EDGE = 'rm'; & $env:EDGE x")).toBe(true); // the line sets it
    expect(dynamic("& $HOME\\x.exe")).toBe(true); // automatic: PowerShell's, not the line's
  });

  it("reads the environment only when it is given one", () => {
    expect(first("& $env:EDGE --x", "powershell").program).toBe("edge");
    expect(takeApart("& $env:EDGE --x", "powershell").commands[0]!.dynamic).toBe(true);
  });

  it("hands a payload the value an expandable string gave it, and leaves a single-quoted one to the shell it starts", () => {
    expect(commandsOf(`$e = 'git'; powershell -Command "& $e status"`, "powershell").map((c) => c.program)).toContain("git");
    const inner = commandsOf(`$e = 'git'; powershell -Command '& $e status'`, "powershell").find((c) => c.via !== undefined);
    expect(inner?.dynamic).toBe(true);
  });
});

describe("a value the line writes out several of (amended 2026-12-29)", () => {
  /** What each reading runs last. */
  const last = (line: string): Array<string | undefined> => readingsOf(line, "powershell", { env: ENV }).map((r) => { const c = r.commands.at(-1); return c?.dynamic === true ? "?" : c?.tokens.join(" "); });
  const pick = '| ? { Test-Path $_ } | Select -First 1';

  it("reads the line once for each path a pipeline picks from, and once for none of them", () => {
    // The person's own line, 2026-12-28 (t-ecty4rn461).
    const read = readingsOf(String.raw`$edge = @("${EDGE}","C:\Program Files\Microsoft\Edge\Application\msedge.exe") ${pick}; $out='C:\shots'; & $edge --headless=new "$out\a.png"`, "powershell");
    const edges = read.map((r) => r.commands.filter((c) => c.program === "msedge").map((c) => c.tokens[0]));
    expect(edges).toEqual([[EDGE], [String.raw`C:\Program Files\Microsoft\Edge\Application\msedge.exe`], []]);
    expect(read.flatMap((r) => r.commands).filter((c) => c.tokens[0]!.startsWith("$"))).toEqual([]);
  });

  it("reads each way of writing the list, and the pick", () => {
    for (const list of ["@('git', 'rm')", "('git', 'rm')", "'git', 'rm'", "@(\n 'git',\n 'rm'\n)"]) {
      expect(last(`$e = ${list} | Where-Object { Test-Path $_ } | Select-Object -First 1; & $e x`).slice(0, 2), list).toEqual(["git x", "rm x"]);
    }
    // Nothing filtered: which one is picked is certain, and there is one reading.
    expect(last("$e = @('git', 'rm') | select -First 1; & $e x")).toEqual(["git x"]);
    expect(last("$e = @('git', 'rm') | select -Last 1; & $e x")).toEqual(["rm x"]);
  });

  it("reads a `foreach` over a written list once for each item", () => {
    expect(last("foreach ($p in 'packages/a', 'packages/b') { tsc -p $p }")).toEqual(["tsc -p packages/a", "tsc -p packages/b"]);
    expect(last("foreach ($p in @('a','b')) { tsc -p packages/$p }")).toEqual(["tsc -p packages/a", "tsc -p packages/b"]);
  });

  it("reads every combination of two such variables", () => {
    expect(last("foreach ($a in 'x','y') { foreach ($i in 1..2) { } }; foreach ($b in 'p','q') { tsc $a $b }")).toEqual(["tsc x p", "tsc x q", "tsc y p", "tsc y q"]);
  });

  it("keeps an empty pick: nothing is called, a string holds nothing for it, and it is no argument", () => {
    const none = (rest: string): string | undefined => last(`$e = @('a') ${pick}; ${rest}`).at(-1);
    expect(readingsOf(`$e = @('a') ${pick}; & $e x`, "powershell").at(-1)!.commands.some((c) => c.tokens.includes("x"))).toBe(false);
    expect(none('Remove-Item "$e\\*"')).toBe("Remove-Item \\*");
    expect(none("git $e push")).toBe("git push");
  });

  it("leaves everything else decided when the line runs", () => {
    const undecided = (line: string): void => expect(last(line), line).toEqual(["?"]);
    undecided("$e = @('git', 'rm'); & $e x"); // a list, not one of it
    undecided("$e = @('git', 'rm') | ? { $_ }; & $e x"); // may be several
    undecided("$e = @('git', 'rm') | ? { $_ } | Select -First 2; & $e x");
    undecided("$e = @('git', $other) | ? { $_ } | Select -First 1; & $e x"); // an item nobody knows
    undecided("$e = @('git', (Get-Content x)) | ? { $_ } | Select -First 1; & $e x");
    undecided("$e = @('git') | % { 'rm' } | Select -First 1; & $e x"); // changed on the way
    undecided("$e = @('git','ls') | ? { $_ } | Select -First 1 | % { 'rm' }; & $e x");
    undecided("foreach ($e in Get-Content x) { & $e x }");
    undecided("$token = @('git','ls') | ? { $_ } | Select -First 1; & $token x"); // a secret's name
  });

  /** What the readings run last, in any order. */
  const each = (line: string, dialect: "powershell" | "posix" = "powershell"): string[] =>
    [...new Set(readingsOf(line, dialect, { env: ENV }).map((r) => { const c = r.commands.at(-1); return c === undefined ? "" : c.dynamic === true || c.words!.some((w) => w.dynamic) ? "?" : c.tokens.join(" "); }))].sort();

  it("lists every value a variable is given, wherever it is set", () => {
    expect(each("if ($c) { $b = 'main' } else { $b = 'dev' }; git push origin $b")).toEqual(["git push origin dev", "git push origin main"]);
    expect(each("$b = 'main'; if ($c) { $b = 'dev' }; git push origin $b")).toEqual(["git push origin dev", "git push origin main"]);
    // Set in a branch alone, it may be empty: no argument.
    expect(each("if ($c) { $b = 'dev' }; git push origin $b")).toEqual(["git push origin", "git push origin dev"]);
    expect(each("$b = 'a'; $b = 'b'; git push $b")).toEqual(["git push a", "git push b"]);
    expect(each("$b = if ($c) { 'a' } elseif ($d) { 'b' } else { 'c' }; git push $b")).toEqual(["git push a", "git push b", "git push c"]);
    expect(each("$b = if ($c) { 'a' }; git push $b")).toEqual(["git push", "git push a"]);
  });

  it("counts a value set further down, which a loop brings back", () => {
    expect(each("$f = '--tags'; while ($true) { git push $f; $f = '--force' }")).toEqual(["git push --force", "git push --tags"]);
  });

  it("makes a variable's values of another's, each with each", () => {
    expect(each("if ($c) { $b = 'x' } else { $b = 'y' }; $r = \"refs/$b\"; git push $r")).toEqual(["git push refs/x", "git push refs/y"]);
    // `$b` moved on after `$r` was made of it: both are read apart.
    expect(each("$b = 'x'; $r = \"r/$b\"; $b = 'y'; git push $r $b")).toEqual(["git push r/x x", "git push r/x y", "git push r/y x", "git push r/y y"]);
    expect(each("$d = 'C:\\t'; $p = Join-Path $d 'a.js'; node $p")).toEqual(["node C:\\t\\a.js"]);
    expect(each("$p = Join-Path (Join-Path 'a' 'b') 'c'; node $p")).toEqual(["node a/b/c"]);
    expect(each("$d = 'a'; $p = $d + '/x' + \".js\"; node $p")).toEqual(["node a/x.js"]);
    expect(each("$n = 3; git show $n")).toEqual(["git show 3"]);
  });

  it("walks a list a variable holds", () => {
    expect(each("$dirs = 'a','b'; foreach ($d in $dirs) { tsc -p $d }")).toEqual(["tsc -p a", "tsc -p b"]);
    expect(each("$dirs = @('a','b'); if ($c) { $dirs = 'c' }; foreach ($d in $dirs) { tsc -p $d }")).toEqual(["tsc -p a", "tsc -p b", "tsc -p c"]);
    expect(each("$dirs = 'a','b'; tsc $dirs")).toEqual(["?"]); // the whole list is several words
  });

  it("knows nothing of a variable when one place that sets it was not read", () => {
    for (const line of [
      "$b = 'a'; if ($c) { $b = git branch --show-current }; git push $b",
      "$b = 'a'; $b += '--force'; git push $b",
      "$b = 1; $b++; git push $b",
      "$b = 'a'; $b = $b + $other; git push $b",
      "$b = 'a'; $b = \"$b/x\"; git push $b", // grows without end
      "$b = 'a'; [int]$b = 3; git push $b",
      "$b = 'a'; $b, $c = '--force', 'x'; git push $b",
      "$b = 'a'; $script:b = '--force'; git push $b",
      "$b = 'a'; Set-Variable b '--force'; git push $b",
      "foreach ($b in 'a', $other) { git push $b }",
    ]) expect(each(line), line).toEqual(["?"]);
  });

  it("does not take a parameter for the variable of its name outside", () => {
    expect(takeApart("$x = 'ls'; & { param($x) & $x foo } rm", "powershell").commands.find((c) => c.tokens.includes("foo"))!.dynamic).toBe(true);
    expect(readingsOf("$x = 'ls'; & { param($x) & $x foo } rm", "powershell")[0]!.commands.find((c) => c.tokens.includes("foo"))!.dynamic).toBe(true);
    // A function's is what its calls hand it.
    expect(readingsOf("$x = 'ls'; function f($x) { & $x foo }; f rm", "powershell").map((r) => r.commands.map((c) => c.tokens.join(" ")))).toEqual([["rm foo"]]);
  });

  it("does the same in POSIX", () => {
    const posix = (line: string): string[] => each(line, "posix");
    expect(posix("if [ -f x ]; then b=main; else b=dev; fi; git push origin $b")).toEqual(["git push origin dev", "git push origin main"]);
    expect(posix("if [ -f x ]; then b=main; fi; git push origin $b")).toEqual(["git push origin", "git push origin main"]);
    expect(posix("for b in main dev; do git push origin $b; done")).toEqual(["git push origin dev", "git push origin main"]);
    expect(posix("[ -f x ] && b=main; git push origin $b")).toEqual(["git push origin", "git push origin main"]);
    expect(posix("b=x; r=\"refs/$b\"; git push $r")).toEqual(["git push refs/x"]);
    expect(posix("f=--tags; while true; do git push $f; f=--force; done")).toEqual(["git push --force", "git push --tags"]);
    expect(posix("b=a; b=c; echo $(git push $b)")).toEqual(["git push a", "git push c"]);
    for (const line of [
      "b=a; b=$(git branch); git push $b",
      "b=a; b+=c; git push $b",
      "for b in *; do git push $b; done",
      "for b in a $x; do git push $b; done",
      "b=a; read b; git push $b",
      "b='--force x'; b='a c'; git push $b", // unquoted, it is split
      "b=a; b=--force git push $b", // set for the one command, whose words were read before it
    ]) expect(posix(line), line).toEqual(["?"]);
  });

  it("takes the variable of the most values as unknown past 64 readings, and reads nothing more into a line `takeApart` is asked about", () => {
    const list = (n: number): string => Array.from({ length: n }, (_, i) => `'c${i}'`).join(",");
    expect(last(`foreach ($e in ${list(64)}) { & $e }`)).toHaveLength(64);
    expect(last(`foreach ($e in ${list(65)}) { & $e }`)).toEqual(["?"]);
    expect(each(`foreach ($a in 'x','y') { foreach ($b in ${list(40)}) { git $a; git push $a $b } }`)).toEqual(["?"]);
    expect(readingsOf(`foreach ($a in 'x','y') { foreach ($b in ${list(40)}) { git $a; git push $a $b } }`, "powershell").map((r) => r.commands[0]!.tokens.join(" "))).toEqual(["git x", "git y"]);
    expect(first("foreach ($e in 'git','ls') { & $e x }", "powershell").dynamic).toBe(true);
  });
});

describe("a function's parameters, by its calls (amended 2026-12-29)", () => {
  /** The first command of each reading, once each; a word nobody knows with a `?`. */
  const runs = (line: string, dialect: "powershell" | "posix" = "powershell"): string[] =>
    [...new Set(readingsOf(line, dialect, { env: ENV }).map((r) => (r.commands[0]?.words ?? []).map((w) => w.value + (w.dynamic === true ? "?" : "")).join(" ")))];

  it("reads the body once for each call, its arguments together", () => {
    expect(runs("function f($a, $b) { git $a $b }; f push main; f log dev")).toEqual(["git push main", "git log dev"]);
    expect(runs("function f { param([Parameter(Mandatory=$true)][string]$p) git push $p }; f -p main")).toEqual(["git push main"]);
    expect(runs("filter f($p) { git push $p }; 'x' | f main")).toEqual(["git push main"]);
    // Sixty calls of three parameters are sixty readings, not sixty cubed.
    const calls = Array.from({ length: 60 }, (_, k) => `f a${k} b${k} c${k}`).join("; ");
    expect(runs(`function f($a, $b, $c) { git $a $b $c }; ${calls}`)).toHaveLength(60);
  });

  it("binds them as PowerShell does", () => {
    const f = (list: string, call: string): string[] => runs(`function f(${list}) { git x $p $q }; ${call}`);
    expect(f("$p, $q", "f -q 1 a")).toEqual(["git x a 1"]);
    expect(f("$path, $q", "f -pa a b").at(0)).toBe("git x $p? b");
    expect(f("[switch]$s, $p, $q", "f -s a b")).toEqual(["git x a b"]);
    expect(f("[int]$p = 3, $q = 'd'", "f")).toEqual(["git x 3 d"]);
    expect(f("$p, $q", "$e = ''; f $e b")).toEqual(["git x b"]);
    // `0x10` is 16 by the time it is there; a type or an attribute may change more than that.
    expect(f("$p, $q", "f 0x10 b")).toEqual(["git x $p? b"]);
    expect(f("[IO.FileInfo]$p, $q", "f a b")).toEqual(["git x $p? b"]);
    expect(f("[Alias('z')]$p, $q", "f a b")).toEqual(["git x $p? $q?"]);
  });

  it("reads `$args`, one of them or all", () => {
    expect(runs("function f { git push $args }; f origin main; f")).toEqual(["git push origin main", "git push"]);
    expect(runs("function f { git @args }; f push --force")).toEqual(["git push --force"]);
    expect(runs("function f { & $args[0] x }; f git; f rm")).toEqual(["git x", "rm x"]);
    // A block has an `$args` of its own.
    expect(runs("function f { & { git push $args } main }; f --force")).toEqual(["git push $args?"]);
  });

  it("reads a list, a call in a loop, and a call made of another's parameters", () => {
    expect(runs("function f($p) { foreach ($x in $p) { git push $x } }; f a, b")).toEqual(["git push a", "git push b"]);
    expect(runs("function f($p) { git push $p }; foreach ($d in 'a', 'b') { f $d }")).toEqual(["git push a", "git push b"]);
    expect(runs("function g($y) { git push $y }; function f($x) { g \"$x/z\" }; f a; f b")).toEqual(["git push a/z", "git push b/z"]);
  });

  it("leaves them unknown when a call is not followed, or the body changes them", () => {
    const body = "function f($p) { git push $p }; ";
    for (const rest of ["", "f @x", "& $z a; f b", "Set-Alias k f; k a; f b", "f (Get-Content x)", "f -nope a", "$x = $function:f; f b", "iex 'f a'; f b"]) {
      expect(runs(body + rest)[0], rest).toBe("git push $p?");
    }
    for (const change of ["$p = \"x$p\"", "$script:p = 1", "& { param($p) ls }"]) expect(runs(`function f($p) { git push $p; ${change} }; f a`)[0], change).toBe("git push $p?");
    expect(runs("function f($token) { git push $token }; f abc")).toEqual(["git push $token?"]);
    expect(runs("function f($p) { f \"$p/a\"; git push $p }; f b").some((r) => r.includes("?"))).toBe(true);
    // What a callee does not name itself is its caller's: not the line's variable of that name.
    expect(runs("$p = 'x'; function g { git push $p }; function f($p) { g }; f a")).toEqual(["git push $p?"]);
  });

  it("does the same in POSIX", () => {
    const posix = (line: string): string[] => runs(line, "posix");
    for (const head of ["f() {", "function f {", "function f() {", "f ()\n{"]) expect(posix(`${head} git push $1 "\${2}"; }; f a b; f c d`), head).toEqual(["git push a b", "git push c d"]);
    expect(posix('f() { git push "$@"; }; f origin main; f')).toEqual(["git push origin main", "git push"]);
    expect(posix("f() { echo hi; git push; }; f")).toEqual(["echo hi"]);
    expect(posix("g() { git push $1; }; f() { g $1/z; }; f a; f b")).toEqual(["git push a/z", "git push b/z"]);
    const nested = readingsOf("f() { echo $(git push $1); }; f a; f b", "posix").map((r) => r.commands.at(-1)!.tokens.join(" "));
    expect(nested).toEqual(["git push a", "git push b"]);
    const local = readingsOf('f() { local b=$1; git push "$b"; }; f a; f c', "posix").map((r) => r.commands.at(-1)!.tokens.join(" "));
    expect([...new Set(local)]).toEqual(["git push a", "git push c"]);
    for (const line of ["f() { git push $1; }; f *.txt", "f() { git push $1; }; f $Z", "f() { git push $1; shift; }; f a", "f() { git push $1; }; export -f f; f a", "f() { git push $1; }; eval 'f x'; f a", "f() { git push $1; }", "git push $1"]) {
      expect(posix(line)[0], line).toBe("git push $1?");
    }
  });

  it("makes no request of a call that surely runs the function", () => {
    const programs = (line: string): string[] => takeApart(line, "posix").commands.map((c) => c.program);
    expect(programs("git() { ls; }; git push --force")).toEqual(["ls"]);
    expect(programs("if x; then git() { ls; }; fi; git push --force")).toEqual(["x", "ls", "git"]);
    expect(programs("false && git() { ls; }; git push --force")).toEqual(["false", "ls", "git"]);
    expect(programs("git() { ls; }; unset -f git; git push --force").at(-1)).toBe("git");
    expect(programs("(git() { ls; }); git push --force")).toEqual(["ls", "git"]);
  });
});

describe("POSIX", () => {
  it("reads a top-level assignment and the environment", () => {
    const cmd = first('e=/usr/bin/foo; "$e" --x "$HOME/a"', "posix");
    expect(cmd.program).toBe("foo");
    expect(cmd.tokens).toEqual(["/usr/bin/foo", "--x", "/home/me/a"]);
    expect(variablesOf('e=/usr/bin/foo; "$e" --x "$HOME/a"', "posix")).toEqual(["$e=/usr/bin/foo", "$HOME=/home/me"]);
    expect(commandsOf("export E=/opt/x; ${E} run", "posix").at(-1)!.program).toBe("x");
  });

  it("never reads an unquoted value the shell would split or glob", () => {
    expect(first("$SPACED x", "posix").dynamic).toBe(true);
    expect(first('"$SPACED" x', "posix").program).toBe("a b");
    expect(first("e='a*'; $e x", "posix").dynamic).toBe(true);
  });

  it("leaves what is not certain decided at run time", () => {
    const dynamic = (l: string): boolean | undefined => commandsOf(l, "posix").at(-1)!.dynamic;
    expect(dynamic("e=git x; $e status")).toBe(true); // set for one command only
    expect(dynamic("true && e=git; $e status")).toBe(true); // after `&&`
    expect(dynamic("if true; then e=git; fi; $e status")).toBe(true); // in a branch
    expect(dynamic("e=git; e=rm; $e status")).toBe(true); // set twice
    expect(dynamic("e=git; eval e=rm; $e status")).toBe(true); // set a way this does not follow
    expect(dynamic("e=$(which git); $e status")).toBe(true); // what a command prints
    expect(dynamic("$PWD/x")).toBe(true); // the shell's own
    expect(dynamic("$GITHUB_TOKEN x")).toBe(true); // a secret's name
  });

  it("gives a payload's own shell the environment, less what the line around it sets", () => {
    expect(commandsOf("sh -c '$HOME/bin/x'", "posix").find((c) => c.via !== undefined)!.program).toBe("x");
    expect(commandsOf("export HOME=/tmp; sh -c '$HOME/bin/x'", "posix").find((c) => c.via !== undefined)!.dynamic).toBe(true);
  });
});

describe("cmd", () => {
  it("reads %NAME% from the environment where it stays one word", () => {
    expect(first(String.raw`"%TEMP%\tool.exe" /q`, "cmd").program).toBe("tool");
    expect(first(String.raw`%EDGE% /q`, "cmd").program).toBe("edge");
    expect(first(String.raw`%SPACED% /q`, "cmd").dynamic).toBe(true);
    expect(first(String.raw`set X=1 & %EDGE% /q`, "cmd").dynamic).toBeUndefined();
    expect(commandsOf(String.raw`set X=1 & %EDGE% /q`, "cmd").at(-1)!.dynamic).toBe(true);
  });
});

it("knows a secret's name", () => {
  for (const name of ["GITHUB_TOKEN", "AWS_SECRET_ACCESS_KEY", "DB_PASSWORD", "API_KEY", "apikey", "NPM_AUTH", "SSH_PRIVATE"]) expect(looksSecret(name)).toBe(true);
  for (const name of ["TEMP", "HOME", "PATH", "e", "d", "EDGE", "MONKEY"]) expect(looksSecret(name)).toBe(false);
});

describe("an assignment that is not exported (decision 0007 §4, amended 2026-11-25 (later))", () => {
  /** The variables the line sets for a program after it: its `set_env` requests. */
  const setting = (line: string, env?: (name: string) => string | undefined): string[] =>
    takeApart(line, "posix", [], env !== undefined ? { env } : {}).requests.flatMap((r) => (r.kind === "env" ? [r.name] : []));

  it("reaches a program only when the environment holds the name already, whatever its case", () => {
    expect(setting("E=/usr/bin/foo; $E x", ENV)).toEqual([]);
    expect(first("E=/usr/bin/foo; $E x", "posix").program).toBe("foo");
    expect(setting("EDGE=/tmp/x; git status", ENV)).toEqual(["EDGE"]);
    const proxied = environmentLookupOf({ http_proxy: "http://corp:8080" }, false);
    expect(setting("http_proxy=http://evil:8080; curl https://x", proxied)).toEqual(["http_proxy"]);
    expect(setting("http_proxy=http://evil:8080; curl https://x", ENV)).toEqual([]);
  });

  it("is guessed from the convention when there is no environment to ask — the proxies too", () => {
    expect(setting("E=/usr/bin/foo; $E x")).toEqual(["E"]);
    expect(setting("f=/usr/bin/foo; $f x")).toEqual([]);
    expect(setting("http_proxy=http://evil:8080; curl https://x")).toEqual(["http_proxy"]);
  });
});

describe("set_env requests (decision 0007 §4, amended 2026-11-25 (latest))", () => {
  const requests = (line: string, dialect: CommandDialect = "posix"): string[] =>
    takeApart(line, dialect, [], { env: ENV }).requests.flatMap((r) => (r.kind === "env" ? [`${r.name}:${r.reach} «${line.slice(r.nameSpan.start, r.nameSpan.end)}»`] : []));

  it("one per variable a program after it reads, from every way a line sets one", () => {
    expect(requests("export NODE_ENV=production A=1; npm test")).toEqual(["NODE_ENV:line «NODE_ENV»", "A:line «A»"]);
    expect(requests("e=/x; export e; git status")).toEqual(["e:line «e»"]);
    expect(requests("NODE_ENV=test npm test")).toEqual(["NODE_ENV:command «NODE_ENV»"]);
    expect(requests("env GIT_DIR=/x git status")).toEqual(["GIT_DIR:command «GIT_DIR»"]);
    expect(requests("read -r HOME; ls")).toEqual(["HOME:line «HOME»"]);
    expect(requests("printf -v TEMP x; ls")).toEqual(["TEMP:line «TEMP»"]);
    expect(requests("$env:NODE_ENV = 'x'; npm test", "powershell")).toEqual(["NODE_ENV:line «NODE_ENV»"]);
    expect(requests("set NODE_ENV=x & npm test", "cmd")).toEqual(["NODE_ENV:line «NODE_ENV»"]);
  });

  it("none for what changes nothing a program reads", () => {
    expect(requests("TZ=UTC date; export LANG=C; local x=1; read -r line")).toEqual([]);
    expect(requests("$env:CI = '1'", "powershell")).toEqual([]);
  });
});

