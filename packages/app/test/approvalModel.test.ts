/**
 * The approval card's model (decision 0007 §4; the card of 2026-12-30): the line as tinted stretches, a
 * row per permission with its size and place, the buttons at the foot, and the answers a press sends.
 *
 * The parts are the POLICY's, not hand-written: `decideCommand` takes each line apart, so a change to
 * what the engine reports (a span, a place, a `within`) shows up here as a change to what is drawn.
 * Hand-built parts are used only for the shapes no real line produces.
 */
import { describe, expect, it } from "vitest";
import { linesOfAnswer, parsePermissionSet, partAnswersProblem, placesOn, type CommandApproval, type CommandPart, type PendingApproval } from "@jaira/shared";
import { CommandGrants, commandDecisionOf, compilePolicy, decideCommand } from "@jaira/runtime";
// Not part of the runtime's public surface: the policy is normally handed a lowered block, and this
// is the one step that turns an authored map into what `decideCommand` takes.
import { shellPermissionSetOf } from "../../runtime/src/commandParts";
import { approvalAnswerOf, approvalCard, freshChoices, hueOf, layerOptionsOf, lineSegments, reasonLines, reasonOf, setRow, shortFile, type CardChoices, type CardGroup, type CardRow, type LineSegment } from "../src/renderer/approvalModel";

const PERMISSION_SET = { shell: "ask", read_file: "allow", glob: "allow", write_file: "allow", script: "ask", "git commit": "ask", "git log": "allow", other: "deny" } as const;

function judge(line: string, permissionSet: Record<string, string> = PERMISSION_SET, source = "$/permission-sets/feature/implementation/writes-asking"): CommandApproval {
  return decideCommand({}, line, "posix", { permissionSet: shellPermissionSetOf(parsePermissionSet(permissionSet).permissionSet), permissionSetSource: source }).parts;
}

const groupsOf = (parts: CommandApproval): CardGroup[] => approvalCard(pendingOf(parts), freshChoices(pendingOf(parts))).groups;

function pendingOf(parts: CommandApproval, permissionSet?: PendingApproval["permissionSet"]): PendingApproval {
  return { requestId: "a1", tool: "shell", command: parts.line, parts, ...(permissionSet !== undefined ? { permissionSet } : {}), input: { command: parts.line }, taskId: "t1", project: "p", at: 0 };
}

/** The segments as a string a person can read: `[0:rm_ foo.txt]` — brackets a part, `_…_` underlined. */
function sketch(segments: LineSegment[]): string {
  return segments
    .map((s) => (s.kind === "glue" ? s.text : `[${s.part}:${s.pieces.map((p) => (p.matched ? `_${p.text}_` : p.text)).join("")}]`))
    .join("");
}

const WRITABLE: NonNullable<PendingApproval["permissionSet"]> = {
  id: "feature/implementation/writes-asking",
  targets: [
    { layer: "project", file: ".jaira/permission-sets/feature/implementation/writes-asking.json" },
    { layer: "base", file: "~/.jaira/permission-sets/feature/implementation/writes-asking.json", follows: "$SYSTEM/permission-sets/feature/implementation/writes-asking" },
  ],
};

describe("the line in the colours of its parts", () => {
  it("tints each part whole, underlines only what matched, and leaves what joins them as glue", () => {
    const approval = judge("rm foo.txt && git commit -m wip");
    expect(sketch(lineSegments(approval.line, approval.parts))).toBe("[0:_rm_ foo.txt] && [1:_git commit_ -m wip]");
  });

  it("underlines the program alone when nothing but the shell's own line matched", () => {
    const approval = judge("terraform plan -out tf.plan");
    expect(sketch(lineSegments(approval.line, approval.parts))).toBe("[0:_terraform_ plan -out tf.plan]");
  });

  it("underlines words that are not adjacent, and a script's whole invocation", () => {
    expect(sketch(lineSegments("git -C sub commit -m x", judge("git -C sub commit -m x").parts))).toBe("[0:_git_ -C sub _commit_ -m x]");
    const scripts = judge("npm run build && ./scripts/smoke.sh");
    // The file `./x.sh` is read as well as run: one command, so one colour.
    expect(sketch(lineSegments(scripts.line, scripts.parts.filter((part) => part.needOf === undefined)))).toBe("[0:_npm run build_] && [1:_./scripts/smoke.sh_]");
  });

  it("gives a part written INSIDE another its own colour, and the host the rest — `rm` inside `-exec rm {}`, and the redirect's operator", () => {
    const line = "find . -name '*.tmp' -exec rm {} \\; | tee cleaned.log > out.txt";
    const approval = judge(line);
    expect(approval.parts.map((p) => p.within)).toEqual([undefined, 0, undefined, undefined]);
    expect(sketch(lineSegments(line, approval.parts))).toBe("[0:_find_ . -name '*.tmp' -exec ][1:_rm_ {}][0: \\;] | [2:_tee_ cleaned.log] [3:_>_ out.txt]");
  });

  it("draws what a runner runs indented under it, and says so rather than repeating the line", () => {
    const part = (subject: string, text: string, verdict: CommandPart["verdict"], extra: Partial<CommandPart> = {}): CommandPart => ({
      span: { start: 0, end: 13 },
      matched: [{ start: 0, end: 3 }],
      text,
      kind: "command",
      subject,
      verdict,
      decidedBy: { source: "default", reason: "" },
      widths: [],
      ...extra,
    });
    const groups = groupsOf({
      line: "npm run build",
      dialect: "powershell",
      verdict: "asks",
      parts: [part("runner:npm", "npm run build", "allowed", { kind: "runner" }), part("script", "npm run build", "asks", { within: 0 }), part("git status", "git status", "allowed", { within: 1, via: ["npm run build"] })],
    });
    expect(groups.map((g) => [g.depth, g.pieces!.map((p) => p.text).join("")])).toEqual([
      [0, "npm run build"],
      [1, "what it runs"],
      [2, "git status"],
    ]);
    expect(groups[2]!.note).toBeUndefined();
  });

  it("dims an embedder that is no request itself, and tints what it embeds", () => {
    const approval = judge("bash -c 'git commit -m x && rm y'");
    expect(sketch(lineSegments(approval.line, approval.parts))).toBe("bash -c '[0:_git commit_ -m x] && [1:_rm_ y]'");
  });

  it("cycles the four hues past four parts, in source order", () => {
    const approval = judge("a && b && c && d && e && f");
    expect(approval.parts).toHaveLength(6);
    expect(groupsOf(approval).map((group) => group.hue)).toEqual(["var(--p1)", "var(--p2)", "var(--p3)", "var(--p0)", "var(--p1)", "var(--p2)"]);
    expect(hueOf(4)).toBe(hueOf(0));
    expect(sketch(lineSegments(approval.line, approval.parts))).toBe("[0:_a_] && [1:_b_] && [2:_c_] && [3:_d_] && [4:_e_] && [5:_f_]");
  });
});

describe("the reason line", () => {
  it("names the permission set and the subject that asks", () => {
    expect(reasonLines(pendingOf(judge("rm foo.txt && git commit -m wip"), WRITABLE))).toEqual([{ kind: "permissionSet", permissionSet: "feature/implementation/writes-asking", entries: ["git commit"] }]);
  });

  it("names each asking entry once, and a map with no file by no name", () => {
    const pending = pendingOf(judge("git commit -m a && npm run build && git commit -m b", PERMISSION_SET, "inline"));
    expect(reasonLines(pending)).toEqual([{ kind: "permissionSet", entries: ["git commit", "script"] }]);
  });

  it("falls back to the policy's reason — for a part the permission set did not decide, and for a request with no parts", () => {
    expect(reasonLines(pendingOf(judge("git commit -m 'unterminated")))).toEqual([{ kind: "policy", text: "command could not be parsed (unterminated quote)" }]);
    expect(reasonLines({ requestId: "a", tool: "write_file", reason: "writes outside the worktree", input: {}, project: "p", at: 0 })).toEqual([
      { kind: "policy", text: "writes outside the worktree" },
    ]);
    expect(reasonLines({ requestId: "a", tool: "write_file", input: {}, project: "p", at: 0 })).toEqual([]);
  });
});

describe("a line read through its variables (decision 0007 §4, amended 2026-11-25)", () => {
  const EDGE = String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`;
  const line = String.raw`$d="$env:TEMP\tdshots"; $e="${EDGE}"; foreach($n in 1..6){ & $e --headless --screenshot="$d\d$n.png" "http://127.0.0.1:8142/?hero=$n" 2>$null | Out-Null }; dir $d`;
  const env = (name: string): string | undefined => (name.toLowerCase() === "temp" ? String.raw`C:\Temp` : undefined);
  const approval = decideCommand({}, line, "powershell", { permissionSet: shellPermissionSetOf(parsePermissionSet({ shell: "ask" }).permissionSet), permissionSetSource: "inline", env }).parts;

  /** A row's pieces as a string: `{value}` a variable's value, `_…_` underlined. */
  const drawn = (pieces: readonly { text: string; matched: boolean; variable?: unknown }[]): string =>
    pieces.map((p) => (p.variable !== undefined ? `{${p.matched ? `_${p.text}_` : p.text}}` : p.matched ? `_${p.text}_` : p.text)).join("");

  it("judges the part on what runs, and says so in its row", () => {
    const row = groupsOf(approval).find((g) => g.pieces!.some((p) => p.text === EDGE))!;
    expect(drawn(row.pieces!)).toBe(String.raw`{_${EDGE}_} --headless --screenshot="{C:\Temp\tdshots}\d$n.png" "http://127.0.0.1:8142/?hero=$n"`);
    expect(groupsOf(approval).at(-1)!.pieces!.map((p) => p.text).join("")).toBe(String.raw`dir C:\Temp\tdshots`);
  });

  it("draws the line as written, each reference read through a piece of its own", () => {
    const pieces = lineSegments(approval.line, approval.parts, approval.variables).flatMap((s) => (s.kind === "part" ? s.pieces : []));
    const references = pieces.filter((p) => p.variable !== undefined).map((p) => `${p.text}=${p.variable!.value}`);
    expect(references).toEqual([`$e=${EDGE}`, String.raw`$d=C:\Temp\tdshots`, String.raw`$d=C:\Temp\tdshots`]);
    // The reference is underlined on the line where its value is in the row: the program the entry matched.
    expect(pieces.find((p) => p.text === "$e")!.matched).toBe(true);
  });

  it("has a row for each value a variable may have, and says them all on the line (amended 2026-12-29)", () => {
    const either = decideCommand({}, "$e = @('C:\\a\\x.exe','C:\\b\\y.exe') | ? { Test-Path $_ } | Select -First 1; & $e --go", "powershell", {
      permissionSet: shellPermissionSetOf(parsePermissionSet({ shell: "ask", glob: "allow" }).permissionSet),
      permissionSetSource: "inline",
    }).parts;
    const rows = groupsOf(either).filter((g) => g.rows[0]!.button !== undefined);
    expect(rows.map((r) => drawn(r.pieces!))).toEqual(["{_C:\\a\\x.exe_} --go", "{_C:\\b\\y.exe_} --go"]);
    const said = lineSegments(either.line, either.parts, either.variables).flatMap((s) => (s.kind === "part" ? s.pieces : [])).find((p) => p.text === "$e");
    expect(said!.variable!.value).toBe("C:\\a\\x.exe or C:\\b\\y.exe");
  });
});

const ROOT = "/work";
const ASK_FIRST = { shell: "ask", read_file: { "**": "allow", "**/*.pem": "ask" }, glob: "allow", grep: "allow", edit: { "**": "ask", "**/*.pem": "ask" }, write_file: { "**": "ask", "**/*.pem": "ask" }, script: "ask", web_fetch: "ask", "git push": "ask", git_push: "ask", unparsed: "ask", other: "ask" };
const options = (grants?: CommandGrants) => ({
  permissionSet: shellPermissionSetOf(parsePermissionSet(ASK_FIRST).permissionSet)!,
  permissionSetSource: "$/permission-sets/ask-first",
  root: ROOT,
  places: { root: ROOT, named: { $PROJECT: ROOT } },
  ...(grants !== undefined ? { grants } : {}),
});
const LAYERS: NonNullable<PendingApproval["layers"]> = [
  { id: "runtime", scope: "runtime", targets: [], unwritable: "This task's own answers." },
  { id: "ask-first", scope: "built in", everyone: true, targets: [{ layer: "project", file: ".jaira/permission-sets/ask-first.json", follows: "$SYSTEM/permission-sets/ask-first" }, { layer: "you", file: "~/.jaira/personal/permission-sets/ask-first.json" }] },
];
const ask = (line: string, more: Partial<PendingApproval> = {}): PendingApproval => ({ ...pendingOf(decideCommand({}, line, "posix", options()).parts), layers: LAYERS, defaultLayer: "ask-first", ...more });
const rowsOf = (pending: PendingApproval, choices: CardChoices = freshChoices(pending)): CardRow[] => approvalCard(pending, choices).groups.flatMap((group) => group.rows);
const said = (row: CardRow): string => [row.what.label, ...(row.prep !== undefined ? [row.prep] : []), ...row.places.map((place) => place.label)].join(" ");
/** What the answer keeps for the conversation, and whether the same line asks again under it. */
function kept(pending: PendingApproval, choices: CardChoices, press: "allow" | "deny" = "allow"): { lines: string[]; again: string } {
  const answer = approvalAnswerOf(pending, choices, press);
  const answers = answer.extras!.answers!;
  expect(partAnswersProblem(pending.parts!, answers)).toBeUndefined();
  const grants = new CommandGrants();
  for (const each of answers) {
    const lines = each.reach === "run" ? linesOfAnswer(pending.parts!.parts[each.part]!, each) : undefined;
    if (lines !== undefined) grants.rememberLines(lines);
  }
  return { lines: Object.entries(grants.list()).map(([at, mode]) => `${at}: ${mode}`).sort(), again: decideCommand({}, pending.command!, "posix", options(grants)).action };
}

describe("a row per permission, where it is needed", () => {
  it("says a redirect as writing its file, and a program as itself", () => {
    expect(rowsOf(ask("echo hi > build/a.txt")).filter((row) => row.button !== undefined).map(said)).toEqual(["Write files in build/a.txt"]);
    expect(rowsOf(ask("terraform plan")).map((row) => row.button?.word)).toEqual(["asks"]);
  });

  it("puts every permission one command needs under it: sed -i reads and writes, python reads its script", () => {
    const sed = approvalCard(ask("sed -i s/a/b/ src/a.ts"), freshChoices(ask("sed -i s/a/b/ src/a.ts")));
    expect(sed.groups).toHaveLength(1);
    expect(sed.groups[0]!.rows.map((row) => row.what.label).sort()).toEqual(["Read files", "Write files"]);
    expect(rowsOf(ask("python gen.py")).some((row) => row.what.label === "Read files" && row.places[0]!.label === "gen.py")).toBe(true);
  });

  it("offers a narrower and a wider permission than the call asked for", () => {
    const [row] = rowsOf(ask("rm build/a.txt")).filter((each) => each.button !== undefined);
    expect(row!.what.options.map((option) => option.label)).toEqual(expect.arrayContaining(["Write files", "All file access"]));
    expect(row!.what.options.find((option) => option.on)!.hint).toBe("what this call asked for");
    expect(row!.what.options.some((option) => option.hint?.startsWith("narrower"))).toBe(true);
  });

  it("offers the rule that asked, and the places wider than it", () => {
    const [row] = rowsOf(ask("rm certs/dev.pem")).filter((each) => each.button !== undefined);
    const groups = new Map<string | undefined, string[]>();
    for (const option of row!.places[0]!.options) groups.set(option.group, [...(groups.get(option.group) ?? []), option.label]);
    expect([...groups.keys()]).toEqual(["The .pem rule that asked", "Wider than that rule"]);
    expect(groups.get("The .pem rule that asked")).toContain("any .pem");
    expect(groups.get("Wider than that rule")).toEqual(expect.arrayContaining(["certs", "anywhere"]));
  });

  it("says who decided each row, and what no line names", () => {
    expect(rowsOf(ask("terraform plan"))[0]!.notes[0]!.text).toMatch(/no line names terraform plan/);
    expect(groupsOf(judge("bash -c 'git commit -m x'"))[0]!.rows[0]!.notes.map((note) => note.text).join()).toMatch(/inside bash/);
    const find = groupsOf(judge("find . -name '*.tmp' -exec rm {} \\;", { ...PERMISSION_SET, write_file: "ask" }));
    expect(find.map((group) => group.depth)).toEqual([0, 1]);
    expect(find[1]!.note).toBe("whatever find matches under .");
  });

  it("offers a push the branch, any unprotected one, and any at all", () => {
    const pending = { ...pendingOf(decideCommand({}, "git push origin feature/x", "posix", { ...options(), places: { ...options().places, protectedBranches: () => ["main"] } }).parts), layers: LAYERS };
    const branch = rowsOf(pending).flatMap((row) => row.places).find((place) => place.id === "branch");
    expect(branch!.options.map((option) => option.label)).toEqual(expect.arrayContaining(["origin:feature/x", "any unprotected branch", "any branch, protected too"]));
  });
});

describe("what the buttons keep", () => {
  it("keeps an answer for this conversation unless told otherwise, and never in a permission set by itself", () => {
    const pending = ask("rm build/a.txt");
    const card = approvalCard(pending, freshChoices(pending));
    expect([card.main.verb, card.main.keep, card.other.verb, card.other.keep]).toEqual(["Allow", "this conversation", "Deny", "this conversation"]);
    expect(card.changes).toEqual([]);
    expect(card.rules.map((rule) => rule.title)).toEqual(["This conversation"]);
    const { lines, again } = kept(pending, freshChoices(pending));
    expect(lines).toEqual(["edit @ build/a.txt: allow", "write_file @ build/a.txt: allow"]);
    expect(again).toBe("allow");
    expect(kept(pending, freshChoices(pending), "deny").again).toBe("deny");
  });

  it("has no conversation to keep it for when the call names no task", () => {
    const { taskId: _task, ...pending } = ask("rm build/a.txt");
    expect(approvalCard(pending, freshChoices(pending)).main.keep).toBe("once");
    expect(approvalAnswerOf(pending, freshChoices(pending), "allow").extras!.answers!.every((answer) => answer.reach === "once")).toBe(true);
  });

  it("changes a permission set only when one is picked, and says which file and for whom", () => {
    const pending = ask("rm build/a.txt");
    const set = layerOptionsOf(pending)[0]!;
    const choices: CardChoices = { ...freshChoices(pending), allow: `add:${set.key}` };
    const card = approvalCard(pending, choices);
    expect(card.main.keep).toBe("ask-first, this project");
    expect(card.changes[0]).toMatch(/^Allow changes ask-first, this project \(everyone in this project\): /);
    expect(approvalAnswerOf(pending, choices, "allow").extras!.answers).toMatchObject([{ reach: "add", layer: "ask-first", addTo: "project", permission: "asked" }]);
    // Deny keeps its own length.
    expect(approvalAnswerOf(pending, choices, "deny").extras!.answers).toMatchObject([{ decision: "deny", reach: "run" }]);
  });

  it("does not ask the same call again, whichever place is chosen", () => {
    for (const line of ["rm certs/dev.pem", "cp certs/dev.pem build/dev.pem", "rm build/a.txt", "echo x > build/a.txt"]) {
      const pending = ask(line);
      for (const row of rowsOf(pending).filter((each) => each.button !== undefined)) {
        for (const option of row.places[0]?.options ?? []) {
          let choices = freshChoices(pending);
          for (const each of rowsOf(pending).filter((other) => other.button !== undefined)) if (each.places[0]?.options.some((o) => o.key === option.key)) choices = setRow(choices, each.part, { places: { path: option.key } });
          expect(kept(pending, choices).again, `${line} @ ${option.key}`).toBe("allow");
        }
      }
    }
  });
});

describe("a row set on its own", () => {
  const LINE = "rm build/a.txt && terraform plan";
  const pending = ask(LINE);
  const [write, plan] = rowsOf(pending).filter((row) => row.button !== undefined) as [CardRow, CardRow];
  const fresh = freshChoices(pending);

  it("can be allowed, asked, denied or handed to a function, each kept as long as it says", () => {
    expect(write.button!.modes.map((mode) => mode.label)).toEqual(["allow", "ask", "deny", "auto"]);
    expect(rowsOf({ ...pending, functions: ["budget"] })[0]!.button!.modes.map((mode) => mode.label)).toContain("budget");
    expect(write.button!.lengths.map((length) => length.label)).toEqual(["Same as the rest", "Once", "This conversation"]);
    expect(write.button!.sets.map((set) => set.label)).toEqual(["This project", "Just you"]);
    expect(new Set(write.button!.sets.map((set) => set.group))).toEqual(new Set(["Change ask-first"]));
    const once = setRow(fresh, write.part, { mode: "allow", keep: "once" });
    expect(rowsOf(pending, once)[0]!.button).toMatchObject({ word: "allow", keep: "once" });
    expect(approvalAnswerOf(pending, once, "allow").extras!.answers!.map((answer) => [answer.part, answer.reach])).toEqual([[write.part, "once"], [plan.part, "run"]]);
    expect(approvalCard(pending, once).note!.text).toBe("Allow and Deny answer the rows you have not set.");
  });

  it("refuses the whole call when one is denied, and grants nothing it was not told to", () => {
    const denied = setRow(fresh, plan.part, { mode: "deny" });
    const card = approvalCard(pending, denied);
    expect([card.main.verb, card.other.verb]).toEqual(["Refuse", "Cancel"]);
    const answer = approvalAnswerOf(pending, denied, "allow");
    expect(answer.decision).toBe("deny");
    expect(answer.extras!.answers).toMatchObject([{ part: write.part, decision: "deny", reach: "once" }, { part: plan.part, decision: "deny", reach: "run" }]);
    expect(approvalAnswerOf(pending, denied, "cancel")).toEqual({ decision: "deny", scope: "once" });
  });

  it("runs when each is allowed, and continues when a function is to decide", () => {
    const all = setRow(setRow(fresh, write.part, { mode: "allow" }), plan.part, { mode: "allow" });
    expect(approvalCard(pending, all).main.verb).toBe("Run");
    const auto = setRow(all, plan.part, { mode: "smart" });
    expect(approvalCard(pending, auto).main.verb).toBe("Continue");
    expect(approvalAnswerOf(pending, auto, "allow")).toMatchObject({ decision: "continue", extras: { answers: [{ decision: "allow" }, { decision: "continue", mode: "smart" }] } });
  });

  it("answers this call itself when the function that asked is left to decide the next", () => {
    const asked = { ...pending, asker: "smart" };
    const auto = setRow(setRow(fresh, write.part, { mode: "smart" }), plan.part, { mode: "allow" });
    const card = approvalCard(asked, auto);
    expect([card.asker, card.main.verb, card.other.verb]).toEqual(["auto", "Allow", "Deny"]);
    expect(card.note!.text).toMatch(/^auto was unsure about this call/);
    expect(approvalAnswerOf(asked, auto, "allow")).toMatchObject({ decision: "allow", extras: { answers: [{ decision: "allow", mode: "smart" }, { decision: "allow" }] } });
  });

  it("is covered by a wider row that settles it too", () => {
    const two = ask("rm build/a.txt && rm build/b.txt");
    const [first, second] = rowsOf(two) as [CardRow, CardRow];
    const wide = setRow(freshChoices(two), first.part, { permission: "all", places: { path: "$PROJECT" } });
    const covered = rowsOf(two, wide)[1]!;
    expect([covered.button!.word, covered.notes[0]!.text]).toEqual(["covered", "Covered by \u201cAll file access\u201d"]);
    expect(approvalAnswerOf(two, wide, "allow").extras!.answers).toMatchObject([{ part: first.part, reach: "run" }, { part: second.part, decision: "allow", reach: "once" }]);
    expect(kept(two, wide).again).toBe("allow");
  });

  it("never hands code nobody can read to a function, but lets its row be set", () => {
    const [row] = rowsOf(ask("git commit -m 'unterminated"));
    expect(row!.button!.modes.map((mode) => mode.label)).toEqual(["allow", "ask", "deny"]);
    expect(row!.places[0]!.options.map((option) => option.label)).toContain("this exact line");
  });
});

describe("a call with no command line", () => {
  const block = (): PendingApproval => {
    const input = { path: "src/a.ts", old_string: "one", new_string: "two" };
    const policy = compilePolicy({}, { workspaceRoot: ROOT });
    policy.scopeOf!({ name: "edit" }, input as never, { shellPermissionSet: shellPermissionSetOf(parsePermissionSet(ASK_FIRST).permissionSet) } as never);
    const parts = commandDecisionOf(input)?.parts;
    return { requestId: "a", tool: "edit", ...(parts !== undefined ? { parts } : {}), input, project: "p", at: 0, taskId: "t1" };
  };

  it("shows what it would change, and its whole input when asked", () => {
    const card = approvalCard(block(), freshChoices(block()));
    expect(card.heading).toBe("Approve this?");
    expect(card.input).toEqual([{ kind: "field", name: "path", value: "src/a.ts" }, { kind: "removed", text: "one" }, { kind: "added", text: "two" }]);
    expect(JSON.parse(card.full!)).toMatchObject({ path: "src/a.ts" });
  });

  it("is answered whole when no part could be made of it", () => {
    const { parts: _parts, ...bare } = block();
    expect(approvalCard(bare, freshChoices(bare)).main).toMatchObject({ verb: "Allow", keep: "once" });
    expect(approvalAnswerOf(bare, freshChoices(bare), "deny")).toEqual({ decision: "deny", scope: "once" });
    expect(approvalAnswerOf(bare, { ...freshChoices(bare), allow: "run" }, "allow")).toEqual({ decision: "allow", scope: "workflow-run" });
  });
});

describe("the reasons, in words", () => {
  it("names the stack a line was judged by, and shortens a nested bucket's path", () => {
    expect(reasonOf({ kind: "stack", layers: ["ask-first", "project/build-safe"], thisRun: true })).toEqual({
      pieces: ["Judged by ", { code: "ask-first" }, " + ", { code: "project/build-safe" }, ", then this conversation"],
      testID: "approval-stack",
    });
    expect(shortFile(".jaira/permission-sets/feature/implementation/writes-asking.json")).toBe(".jaira/permission-sets/…/writes-asking.json");
  });

  it("says a secret variable is not shown, by its name alone", () => {
    const pending = ask('curl -H "auth: $API_TOKEN" https://example.com');
    const values = approvalCard(pending, freshChoices(pending)).values.map((line) => line.pieces.map((piece) => (typeof piece === "string" ? piece : "code" in piece ? piece.code : piece.strong)).join(""));
    expect(values).toEqual(["$API_TOKEN is not shown: its name looks like a secret\u2019s"]);
  });
});

describe("a command on another machine (decision 0037)", () => {
  it("says the place and the machine in words, and keeps the answer by its id", () => {
    const mac = { id: "id-mac", name: "Mac", os: "macos", folders: { "~": "/Users/me" } };
    const self = { id: "id-desk", name: "desk", here: true as const };
    const places = placesOn({ machines: { self, all: () => [self, mac] } }, { machine: mac, device: "" });
    const parts = decideCommand({}, "cat notes/a.md", "posix", { permissionSet: shellPermissionSetOf(parsePermissionSet({ read_file: "ask", shell: "ask", cat: "ask" }).permissionSet), cwd: "/Users/me", root: "/Users/me", places }).parts;
    const said = JSON.stringify(approvalCard(pendingOf(parts), freshChoices(pendingOf(parts))));
    expect(said).toContain("/Users/me/notes on Mac");
    expect(said).toContain("anywhere on Mac");
    expect(parts.parts.flatMap((part) => part.where?.widths ?? []).map((width) => width.place)).toContain("jaira-machine://id-mac/Users/me/notes");
  });

  it("says an app, whose it is and what is done to it in words, not as paths", () => {
    const at = (kind: string, name: string) => ({ kind, at: `jaira-machine://pixel.Mac${name}`, widths: [{ width: "this", place: `jaira-machine://pixel.id-mac${name}`, label: `jaira-machine://pixel.Mac${name}` }, { width: "anywhere", place: "**" }] });
    const parts = { line: "open_app", dialect: "posix", parts: [{ span: { start: 0, end: 8 }, matched: [], text: "open_app", kind: "tool", subject: "open_app", verdict: "asks", decidedBy: { source: "permissionSet", entry: "open_app", layer: "ask-first", reason: "asks" }, widths: ["open_app"], where: { ...at("program", "/settings"), more: [at("owner", "/session"), at("machine", ""), at("action", "/launch")] } }] } as unknown as CommandApproval;
    const said = JSON.stringify(approvalCard(pendingOf(parts), freshChoices(pendingOf(parts))));
    for (const words of ["settings on pixel.Mac", "started by this conversation on pixel.Mac", '"on pixel.Mac', "launch only on pixel.Mac"]) expect(said).toContain(words);
    expect(said).not.toMatch(/"\/(settings|session|launch) on/);
  });
});
