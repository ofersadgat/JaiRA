/**
 * An answer is about the PERMISSION and the PLACE (decision 0007 §4, 0023 §4.4, amended 2026-12-30): what
 * settles `tee` settles `edit`, a narrower rule still asks, and whatever is chosen on the card, the SAME
 * call does not ask again. Each case answers a real decision with one of the choices it offers and puts
 * the call to the policy again.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { linesOfAnswer, lowerPermissionSet, parsePermissionSet, permissionChoicesOf, wheresOf, type CommandPart } from "@jaira/shared";
import { shellPermissionSetOf } from "../src/commandParts";
import { CommandGrants, commandDecisionOf, compilePolicy, decideCommand } from "../src/policy";

const ROOT = "/work";
const FIRST = { shell: "ask", read_file: { "**": "allow", "**/*.pem": "ask", "**/.env": "ask" }, glob: "allow", grep: "allow", edit: { "**": "ask", "**/*.pem": "ask" }, write_file: { "**": "ask", "**/*.pem": "ask" }, script: "ask", web_fetch: "ask", "git push": "ask", git_push: "ask", unparsed: "ask", other: "ask" };
/** The set most conversations start with, as it ships. */
const SHIPPED = (({ layers: _layers, ...lines }) => lines)(JSON.parse(readFileSync(new URL("../../shared/builtin/permission-sets/ask-first.json", import.meta.url), "utf8")) as Record<string, unknown>);
const setOf = (decl: Record<string, unknown>) => shellPermissionSetOf(parsePermissionSet(decl).permissionSet)!;
const judge = (line: string, grants?: CommandGrants, decl: Record<string, unknown> = FIRST, cwd?: string) =>
  decideCommand({}, line, "posix", { permissionSet: setOf(decl), root: ROOT, places: { root: ROOT, named: { $PROJECT: ROOT } }, ...(cwd !== undefined ? { cwd } : {}), ...(grants !== undefined ? { grants } : {}) });
const asking = (line: string, decl?: Record<string, unknown>, cwd?: string): CommandPart[] => judge(line, undefined, decl, cwd).parts.parts.filter((part) => part.verdict === "asks");
const keep = (grants: CommandGrants, part: CommandPart, permission: string, place?: string, mode?: string): void => {
  const lines = linesOfAnswer(part, { decision: "allow", reach: "run", permission, ...(place !== undefined ? { place } : {}), ...(mode !== undefined ? { mode } : {}) });
  expect(lines, `${permission} @ ${place}`).toBeDefined();
  grants.rememberLines(lines!);
};
const answered = (line: string, permission: string, place?: string, mode?: string): CommandGrants => {
  const grants = new CommandGrants();
  for (const part of asking(line)) keep(grants, part, permission, place, mode);
  return grants;
};

describe("an answer is about the permission", () => {
  it("settles every tool and command that needs it there, and nothing else", () => {
    const grants = answered("echo x > build/a.txt", "asked", "build");
    expect(grants.list()).toEqual({ "edit @ build": "allow", "write_file @ build": "allow" });
    for (const line of ["tee build/b.txt", "rm build/c", "cp src/a build/a", "sed -i s/a/b/ build/x"]) expect(judge(line, grants).action, line).toBe("allow");
    for (const line of ["rm src/a", "python build/x.py", "rm build/dev.pem"]) expect(judge(line, grants).action, line).toBe("require_approval");
    // A direct call to the tool, which no command was: the same answer.
    const block = lowerPermissionSet(parsePermissionSet(FIRST).permissionSet, "inline").permissions;
    const policy = compilePolicy({}, { workspaceRoot: ROOT, grants });
    expect(policy.scopeOf!({ name: "edit" }, { path: "build/x.ts" } as never, block as never)).toBeUndefined();
    const elsewhere = { path: "src/x.ts" };
    expect(policy.scopeOf!({ name: "edit" }, elsewhere as never, block as never)).toBe("ask");
    expect(permissionChoicesOf(commandDecisionOf(elsewhere)!.parts.parts[0]!).map((choice) => choice.label)).toEqual(["Write files", "Only edit", "All file access"]);
  });

  it("can be narrower: only this program, at the files it names", () => {
    const grants = answered("cp src/a build/a", "only:cp", "build");
    expect(judge("cp src/b build/b", grants).action).toBe("allow");
    expect(judge("tee build/b", grants).action).toBe("require_approval");
  });

  it("can be wider: all file access, with rules of their own still asking", () => {
    const grants = answered("rm src/a", "all", "$PROJECT");
    expect(Object.keys(grants.list()).sort()).toEqual(["edit @ $PROJECT", "glob @ $PROJECT", "grep @ $PROJECT", "read_file @ $PROJECT", "write_file @ $PROJECT"]);
    expect(judge("mv a b", grants).action).toBe("allow");
    expect(judge("cat .env", grants).action).toBe("require_approval");
    expect(judge("rm /etc/x", grants).action).toBe("require_approval");
  });

  it("offers each other kind of thing its own choices", () => {
    const labels = (line: string) => asking(line).map((part) => permissionChoicesOf(part).map((choice) => choice.label));
    expect(labels("python gen.py")).toEqual([["Run code", "Only python", "Run any command"]]);
    expect(labels("npm run build")).toEqual([["Run code", "Only npm run build", "Run any command"]]);
    expect(labels("git push origin main")).toEqual([["Push", "Only git push", "Push and merge"]]);
    expect(labels("terraform plan")).toEqual([["Run terraform plan", "Run any terraform command", "Run any command"]]);
    expect(labels("curl https://a.dev/x")).toEqual([["Fetch pages", "Only curl"]]);
    expect(labels("NODE_ENV=x true")).toEqual([["Set NODE_ENV", "Set any variable"]]);
    expect(labels('eval "$(./setup.sh)"')).toContainEqual(["Run unreadable code", "Run any command"]);
    expect(labels("kill 42")).toEqual([["Control programs", "Only kill", "All program access"]]);
  });
});

describe("the same call never asks again", () => {
  it("asks no more about a word of a command that a rule on every command matched", () => {
    const decl = { shell: { "**": "allow", "**/.env": "ask", "**/*.pem": "ask" }, other: "ask" };
    const part = asking("node --version .env", decl)[0]!;
    const grants = new CommandGrants();
    keep(grants, part, "asked", part.where!.widths[0]!.place);
    expect(judge("node --version .env", grants, decl).action).toBe("allow");
    // The other rule, and any other program, still ask.
    expect(judge("node --version a.pem", grants, decl).action).toBe("require_approval");
    expect(judge("deno --version .env", grants, decl).action).toBe("require_approval");
  });

  it.each<[string, string?]>([
    ["echo x > build/a.txt"],
    ["cp certs/dev.pem build/dev.pem"],
    ["rm src/a lib/b"],
    ["rm certs/dev.pem src/a"],
    ["sed -i s/a/b/ .env"],
    ["python gen.py"],
    ["npm run build", "packages/app"],
    ["terraform plan"],
    ["pandoc docs/in.md --output=/tmp/out.pdf"],
    ["git push origin claude/x"],
    ["curl -o out/x https://docs.a.dev/en/x"],
    ["kill 42"],
    ["NODE_ENV=x true"],
    ['eval "$(./setup.sh)"'],
    ["$TOOL --go"],
  ])("%s", (line, cwd) => {
    for (const decl of [FIRST, SHIPPED, { ...FIRST, rm: "ask", "git push": "ask", terraform: "ask", pandoc: { docs: "ask" } }]) {
      const parts = asking(line, decl, cwd);
      expect(parts.length).toBeGreaterThan(0);
      const widest = Math.max(...parts.map((part) => (part.where?.widths.length ?? 1)));
      const choices = [...new Set(parts.flatMap((part) => permissionChoicesOf(part).map((choice) => choice.id)))];
      for (const id of choices) for (let at = 0; at < widest; at++) {
        const grants = new CommandGrants();
        const said: string[] = [];
        for (const part of parts) {
          const choice = permissionChoicesOf(part).find((each) => each.id === id)?.id ?? "asked";
          const widths = part.where?.widths ?? [];
          const place = widths[Math.min(at, widths.length - 1)]?.place;
          said.push(`${choice} @ ${place}`);
          keep(grants, part, choice, place);
        }
        const again = judge(line, grants, decl, cwd);
        expect(`${again.action} ${said.join(", ")} ${again.reason === undefined ? "" : again.action === "allow" ? "" : again.reason}`.trim()).toBe(`allow ${said.join(", ")}`);
      }
    }
  });
});

describe("where an answer may be kept", () => {
  it("offers the rule that asked, and wider places that settle it too", () => {
    const [write] = asking("cp certs/dev.pem build/dev.pem");
    expect(write!.where!.widths).toEqual([
      { width: "this", place: "build/dev.pem" },
      { width: "rule-folder", place: "build/**/*.pem" },
      { width: "rule", place: "**/*.pem" },
      { width: "folder", place: "build", also: ["build/**/*.pem"] },
      { width: "project", place: "$PROJECT", also: ["$PROJECT/**/*.pem"] },
      { width: "anywhere", place: "**", also: ["**/*.pem"] },
    ]);
    const grants = answered("rm build/dev.pem", "asked", "$PROJECT");
    expect(judge("rm certs/other.pem", grants).action).toBe("allow");
    expect(judge("rm /etc/x.pem", grants).action).toBe("require_approval");
  });

  it("offers several files together, and the folder that holds them", () => {
    expect(asking("rm src/a/x src/b/y")[0]!.where!.widths).toEqual([
      { width: "these", place: "src/a/x", also: ["src/b/y"] },
      { width: "folder", place: "src" },
      { width: "project", place: "$PROJECT" },
      { width: "anywhere", place: "**" },
    ]);
  });

  it("offers unreadable code this exact line, and the file that prints it", () => {
    const part = asking('eval "$(./setup.sh)"').find((each) => each.widths[0] === "unparsed")!;
    expect(part.where!.widths).toEqual([{ width: "line", place: '= eval "$(./setup.sh)"' }, { width: "prints", place: "setup.sh" }, { width: "anywhere", place: "**" }]);
    expect(wheresOf(part)).toHaveLength(1);
  });
});

describe("what is kept may be any mode", () => {
  const SMART = { ...FIRST, write_file: "smart", edit: "smart" };
  it("lets an answer stand for a function, and a function decide from now on", () => {
    const grants = new CommandGrants();
    grants.remember("write_file", "allow", "build");
    expect(judge("rm build/x", grants, SMART).action).toBe("allow");
    expect(judge("rm src/x", grants, SMART).parts.parts[0]!.verdict).toBe("function");
    const auto = answered("rm src/x", "asked", "src", "smart");
    expect(judge("rm src/y", auto).parts.parts[0]).toMatchObject({ verdict: "function", decidedBy: { source: "remembered", function: "smart", place: "src" } });
  });

  it("never lifts a refusal, and never hands unreadable code to a function", () => {
    const grants = new CommandGrants();
    for (const line of ["edit", "write_file", "rm"]) grants.remember(line, "allow");
    grants.remember("unparsed", "smart");
    expect(judge("rm secrets/x", grants, { ...FIRST, write_file: { "**": "ask", secrets: "deny" } }).action).toBe("deny");
    expect(judge("$TOOL --go", grants).parts.parts[0]!.verdict).toBe("asks");
  });
});
