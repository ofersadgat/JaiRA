import { describe, expect, it } from "vitest";
import type { CommandUses, ConfigView, PendingApproval } from "@jaira/shared/browser";
import { aboutCommandOf, chooseUse, describeRequestOf, describeViewOf, describedRowsOf, saysOf } from "../src/renderer/describeModel";

const PANDOC: CommandUses = {
  command: "pandoc",
  words: ["-s", "notes.md", "-o", "out.html"],
  arguments: [
    { key: "-s", text: "-s notes.md", guess: { use: "read", why: "the file exists" } },
    { key: "-o", text: "-o out.html", guess: { use: "write", why: "-o is usually what a command writes" } },
  ],
};
const PENDING = { requestId: "r", tool: "shell", input: {}, taskId: "1", project: "/p", at: 0 } as PendingApproval;
const part = (uses?: CommandUses) => ({ uses }) as never;
const uses = (rows: ReturnType<typeof describeViewOf>["rows"]) => rows.map((row) => [row.key, row.text, row.use]);

describe("describing a command from its approval", () => {
  it("is offered for one nobody knows, and quietly for one somebody does", () => {
    expect(aboutCommandOf(PENDING, part(PANDOC))).toEqual({ text: "JaiRA does not know which files pandoc uses.", link: "Describe pandoc…", quiet: false });
    expect(aboutCommandOf(PENDING, part({ ...PANDOC, by: "shipped" }))).toEqual({ link: "What pandoc does…", quiet: true });
    expect(aboutCommandOf(PENDING, part({ ...PANDOC, by: "project" }))?.text).toBe("Files as you described pandoc, for this project");
  });

  it("is not offered where nothing would judge the call again", () => {
    expect(aboutCommandOf({ ...PENDING, recovered: true }, part(PANDOC))).toBeUndefined();
    expect(aboutCommandOf({ ...PENDING, asker: "smart" }, part(PANDOC))).toBeUndefined();
    const { taskId: _taskId, ...orphan } = PENDING;
    expect(aboutCommandOf(orphan, part(PANDOC))).toBeUndefined();
    expect(aboutCommandOf(PENDING, part())).toBeUndefined();
  });

  it("starts from the guesses, says why, and that it allows nothing", () => {
    const view = describeViewOf(PANDOC, {});
    expect(view.lead).toBe("This describes pandoc. It allows nothing: the card still asks. These are guesses.");
    expect(uses(view.rows)).toEqual([["-s", "-s notes.md", "read"], ["-o", "-o out.html", "write"]]);
    expect(view.rows[0]!.how).toBe("the value of -s · guessed: the file exists");
  });

  it("gives a flag's word back to the command when the flag takes no value, as the file it was", () => {
    const chosen = chooseUse({}, { key: "-s", use: "read" }, "switch");
    expect(uses(describeViewOf(PANDOC, chosen).rows)).toEqual([["words", "notes.md", "read"], ["-s", "-s", "switch"], ["-o", "-o out.html", "write"]]);
    expect(describeRequestOf(PENDING, PANDOC, chosen, "conversation").description).toEqual({ words: "read", flags: { "-s": "switch", "-o": "write" } });
    // And back again: what was said of the words it moved is let go.
    const back = chooseUse({ ...chosen, words: "write" }, { key: "-s", use: "switch" }, "none");
    expect(back).toEqual({ "-s": "none" });
  });

  it("says the first and the last word once when they are alike, and apart when they are not", () => {
    const two: CommandUses = { command: "put", words: ["a", "b"], arguments: [{ key: "first", text: "a", guess: { use: "read", why: "x" } }, { key: "last", text: "b", guess: { use: "write", why: "y" } }] };
    expect(describeRequestOf(PENDING, two, {}, "project").description).toEqual({ first: "read", last: "write" });
    expect(describeRequestOf(PENDING, two, { last: "read" }, "project").description).toEqual({ words: "read" });
  });

  it("keeps what was said of a flag this call does not use", () => {
    const said: CommandUses = { command: "pandoc", by: "project", description: { words: "read", flags: { "--log": "write" } }, words: ["a.md"], arguments: [{ key: "words", text: "a.md", use: "read" }] };
    expect(describeRequestOf(PENDING, said, { words: "read-write" }, "conversation").description).toEqual({ words: "read-write", flags: { "--log": "write" } });
  });
});

describe("the commands Settings lists", () => {
  it("says what each does in a line", () => {
    expect(saysOf({ words: "read", flags: { "-o": "write", "-s": "switch" } })).toBe("reads its words · writes -o");
    expect(saysOf({ first: "none", words: "read", last: "write" })).toBe("reads its other words · writes its last word");
    expect(saysOf({ words: "none" })).toBe("uses no files");
  });

  it("lists the page's layer and those under it, never a project's on a page about every project", () => {
    const say = (command: string) => ({ permissions: { commands: { [command]: { words: "read" } } } });
    const config = { base: say("shared"), project: say("mine"), effective: {} } as unknown as ConfigView;
    expect(describedRowsOf(config, "base").map((row) => row.command)).toEqual(["shared"]);
    expect(describedRowsOf(config, "project").map((row) => [row.command, row.stated])).toEqual([["mine", true], ["shared", false]]);
  });
});
