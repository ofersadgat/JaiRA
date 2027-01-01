import { describe, expect, it } from "vitest";
import { type CommandDescription } from "@jaira/shared";
import { decideCommand, type DescribedCommands } from "../src/index";

const PANDOC: CommandDescription = { words: "read", flags: { "-o": "write" } };
const says = (table: Record<string, CommandDescription>): DescribedCommands => (command) => (table[command] !== undefined ? { description: table[command]!, by: "conversation" } : undefined);
const SET = { read_file: { $PROJECT: "allow", "**/*.pem": "ask", "**": "ask" }, write_file: "ask", script: "ask", shell: "ask" };
const decide = (line: string, table: Record<string, CommandDescription> = {}, set: object = SET) => {
  const entries: Record<string, string> = {};
  const places: Record<string, Record<string, string>> = {};
  for (const [subject, value] of Object.entries(set)) {
    if (typeof value === "string") entries[subject] = value;
    else {
      const { "**": all, ...rest } = value as Record<string, string>;
      if (all !== undefined) entries[subject] = all;
      places[subject] = rest;
    }
  }
  return decideCommand({}, line, "posix", { permissionSet: { entries, places } as never, root: "/w", described: says(table), exists: (path) => path === "/w/notes.md" });
};
const rows = (line: string, table?: Record<string, CommandDescription>, set?: object) => decide(line, table, set).parts.parts.map((p) => `${p.subject} ${(p.paths ?? []).join(",")} ${p.verdict}`.replace(/ +/g, " "));

describe("a command somebody described", () => {
  it("is asked about as a program until then, with what would describe it", () => {
    expect(rows("pandoc notes.md -o docs/notes.html")).toEqual(["pandoc asks"]);
    expect(decide("pandoc notes.md -o docs/notes.html").parts.parts[0]!.uses).toEqual({
      command: "pandoc",
      words: ["notes.md", "-o", "docs/notes.html"],
      arguments: [
        { key: "words", text: "notes.md", guess: { use: "read", why: "the file exists" } },
        { key: "-o", text: "-o docs/notes.html", guess: { use: "write", why: "-o is usually what a command writes" } },
      ],
    });
  });

  it("is asked about by the permissions its files need — and gains none by it", () => {
    expect(rows("pandoc notes.md -o docs/notes.html", { pandoc: PANDOC })).toEqual(["write_file docs/notes.html asks", "read_file notes.md allowed"]);
    expect(decide("pandoc notes.md", { pandoc: PANDOC }).action).toBe("allow");
    expect(rows("pandoc certs/dev.pem", { pandoc: PANDOC })).toEqual(["read_file certs/dev.pem asks"]);
    expect(rows("pandoc ../x.md", { pandoc: PANDOC })).toEqual(["read_file ../x.md asks"]);
  });

  it("still answers to a line naming it, a deny above all", () => {
    expect(decide("pandoc notes.md", { pandoc: PANDOC }, { ...SET, pandoc: "deny" }).action).toBe("deny");
    expect(decide("pandoc notes.md -o x", { pandoc: PANDOC }, { ...SET, pandoc: "allow" }).action).toBe("allow");
  });

  it("is a program again for a call the description does not cover", () => {
    expect(rows("pandoc notes.md --log x.txt", { pandoc: PANDOC })).toEqual(["pandoc asks"]);
    expect(rows("/tmp/x/pandoc notes.md", { pandoc: PANDOC })[0]).not.toMatch(/^read_file/);
  });

  it("runs code when it is said to, and reads it", () => {
    expect(rows("runit job.txt", { runit: { words: "run" } })).toEqual(["script job.txt asks", "read_file job.txt allowed"]);
  });

  it("is still asked about when it is said to use no files", () => {
    const decided = decide("fetchit fast", { "fetchit fast": { words: "none" }, fetchit: { words: "none" } });
    expect(decided.action).toBe("require_approval");
    expect(decided.parts.parts[0]!.uses?.by).toBe("conversation");
  });

  it("replaces what ships for a utility, and says who described it", () => {
    expect(decide("cp notes.md ../b.md").parts.parts[0]!.uses).toMatchObject({ command: "cp", by: "shipped", arguments: [{ key: "words", use: "read" }, { key: "last", use: "write" }] });
    expect(decide("sed -i s/a/b/ ../x").parts.parts[0]!.uses).toMatchObject({ by: "shipped", arguments: [{ key: "first", use: "none" }, { key: "words", use: "read-write" }, { key: "-i", use: "switch" }] });
    expect(rows("cp notes.md b.md", { cp: { words: "none" } })).toEqual(["cp asks"]);
    // One flag it says nothing of, and the shipped reading stands.
    expect(rows("cp -v notes.md b.md", { cp: { words: "none" } })).toEqual(["write_file b.md asks", "read_file notes.md allowed"]);
  });

  it("is never said of what is judged by more than files", () => {
    const all: CommandDescription = { words: "none", flags: { "-c": "none", "-i": "switch" } };
    for (const line of ["git push origin main", "ssh host", "npm install x", "node a.js", "curl https://x.dev", "sudo ls", "kill 42", "bash -c 'rm x'"]) {
      const program = line.split(" ")[0]!;
      const before = rows(line);
      expect(rows(line, { [program]: all, [line.split(" ").slice(0, 2).join(" ")]: all }), line).toEqual(before);
      expect(decide(line).parts.parts.every((part) => part.uses === undefined || part.uses.command !== program), line).toBe(true);
    }
  });
});
