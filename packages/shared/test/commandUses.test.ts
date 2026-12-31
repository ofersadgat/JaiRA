import { describe, expect, it } from "vitest";
import { argumentsToDescribe, describedBy, guessedUse, parseCommandDescription, parseConfig, readUses, takeApart, type CommandDescription, type ParsedCommand } from "../src/index";

const commandOf = (line: string): ParsedCommand => {
  const [request] = takeApart(line, "posix").requests;
  if (request?.kind !== "command") throw new Error(`${line} is no one command`);
  return request.command;
};
const uses = (line: string, description: CommandDescription, name = "pandoc") => readUses(commandOf(line), name, description)?.map(({ path, use }) => `${use} ${path}`);
const PANDOC: CommandDescription = { words: "read", flags: { "-o": "write", "--output": "write", "-s": "switch", "--title": "none" } };

describe("a call read by its description", () => {
  it("finds the files of its words and of its flags, however a flag's value is written", () => {
    expect(uses("pandoc a.md b.md -o out.html", PANDOC)).toEqual(["write out.html", "read a.md", "read b.md"]);
    expect(uses("pandoc a.md --output=out.html", PANDOC)).toEqual(["write out.html", "read a.md"]);
    expect(uses("pandoc -s a.md --title 'A title'", PANDOC)).toEqual(["read a.md"]);
    expect(uses("pandoc -", PANDOC)).toEqual([]);
  });
  it("is not read by it when it holds anything the description does not mention", () => {
    expect(uses("pandoc a.md --log out.txt", PANDOC)).toBeUndefined();
    expect(uses("pandoc a.md --log=out.txt", PANDOC)).toBeUndefined();
    expect(uses("pandoc -s=x a.md", PANDOC)).toBeUndefined();
    expect(uses("pandoc a.md", { flags: { "-o": "write" } })).toBeUndefined();
    // `--` ends the flags: what follows is a word, whatever it looks like.
    expect(uses("pandoc -- -x", PANDOC)).toEqual(["read -x"]);
  });
  it("is not read by it where only the shell knows the file", () => {
    expect(uses("pandoc $FILE", PANDOC)).toBeUndefined();
    expect(uses("pandoc a.md --title $T", PANDOC)).toEqual(["read a.md"]);
  });
  it("tells the first and the last word from the others", () => {
    const copy: CommandDescription = { words: "read", last: "write" };
    expect(uses("put a b c", copy, "put")).toEqual(["read a", "read b", "write c"]);
    expect(uses("put a", copy, "put")).toEqual(["read a"]);
    expect(uses("find2 pattern f g", { first: "none", words: "read" }, "find2")).toEqual(["read f", "read g"]);
    // Nobody said what a word between them is.
    expect(uses("put a b c", { first: "read", last: "write" }, "put")).toBeUndefined();
  });
  it("leaves the subcommand it is described with out of its words", () => {
    expect(uses("terraform plan -out plan.bin dir", { words: "read", flags: { "-out": "write" } }, "terraform plan")).toEqual(["write plan.bin", "read dir"]);
  });
});

describe("what the window lists", () => {
  it("is one row for each word and flag of the call, with what is said of each", () => {
    expect(argumentsToDescribe(commandOf("pandoc notes.md -o docs/notes.html --standalone"), "pandoc", undefined)).toEqual([
      { key: "words", text: "notes.md" },
      { key: "-o", text: "-o docs/notes.html" },
      { key: "--standalone", text: "--standalone", use: "switch" },
    ]);
    expect(argumentsToDescribe(commandOf("put a b c"), "put", undefined).map((each) => [each.key, each.text])).toEqual([["first", "a"], ["words", "b"], ["last", "c"]]);
    expect(argumentsToDescribe(commandOf("pandoc a.md b.md -o x"), "pandoc", PANDOC)).toEqual([
      { key: "words", text: "a.md b.md", use: "read" },
      { key: "-o", text: "-o x", use: "write" },
    ]);
  });
  it("starts from a guess, and says why", () => {
    const exists = (path: string) => path === "notes.md";
    expect(guessedUse({ key: "words", text: "notes.md" }, exists)).toEqual({ use: "read", why: "the file exists" });
    expect(guessedUse({ key: "-o", text: "-o docs/x.html" }, exists).use).toBe("write");
    expect(guessedUse({ key: "words", text: "fast" }, exists).use).toBe("none");
  });
  it("adds what is said now to what was said before", () => {
    expect(describedBy([{ key: "words", use: "read" }, { key: "--log", use: "write" }], PANDOC)).toEqual({ words: "read", flags: { ...PANDOC.flags, "--log": "write" } });
  });
});

describe("in settings", () => {
  it("is read strictly", () => {
    expect(parseConfig({ permissions: { commands: { pandoc: PANDOC } } }).permissions.commands).toEqual({ pandoc: PANDOC });
    expect(() => parseCommandDescription({ words: "reads" }, "x")).toThrow(/none, read, write/);
    expect(() => parseCommandDescription({ flags: { o: "write" } }, "x")).toThrow(/is no flag/);
    expect(() => parseConfig({ permissions: { commands: { "../pandoc": {} } } })).toThrow(/no command to describe/);
  });
});
