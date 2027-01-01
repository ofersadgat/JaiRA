/** What the composer makes of the @s a message starts with (decision 0041 §6). */
import { describe, expect, it } from "vitest";
import type { ChatNamesView } from "@jaira/shared/browser";
import { changedUnder, choicesOf, leadingOf, mayStart, movedBetween, movesOf, saidParts, nameMenuOf, namesOfView, needsOf, startsAt, withNear, withoutName } from "../src/renderer/chatNames";

const view: ChatNamesView = {
  aliases: {
    everyday: { from: "claude-sonnet-5-6" },
    opus_deep: { from: "claude-opus-5-6", set: { reasoning: { effort: "high" } } },
    local_coder: { from: "local/qwen" },
    checker: { from: { type: "text" }, set: { system: "You check.", prompt: "Check: {{text}}" } },
    think_hard: { from: { type: "text" }, set: { reasoning: { effort: "high" } } },
  },
  families: { text: { type: "text", lines: [{ then: "everyday" }] } },
  permissionSets: ["read-only", "full"],
  loose: ["full"],
  routes: ["local", "claude-cli"],
  models: ["local/qwen", "claude-cli/opus", "claude-opus-5-6"],
  now: { opus_deep: { model: "claude-cli/claude-opus-5-6", route: "claude-cli", over: [], effort: "high" }, text: { over: [], refused: "signed out" } },
};
const names = namesOfView(view);

describe("the @s a draft starts with", () => {
  it("are asked about alone", () => {
    expect(leadingOf("@opus_deep/checker, @local_coder is it?", names)).toEqual({ head: "@opus_deep/checker @local_coder ", rest: "is it?", words: "is it?" });
    expect(leadingOf("is @checker it?", names)).toBeUndefined();
  });
  it("count anywhere where the setting says so, and leave their words behind", () => {
    const anywhere = { ...names, counts: "anywhere" as const };
    expect(leadingOf("@checker, is @opus_deep right?", anywhere)).toEqual({ head: "@checker @opus_deep ", rest: "is @opus_deep right?", words: "is opus_deep right?" });
    expect(leadingOf("cc @somebody, see @README.md", anywhere)).toBeUndefined();
    expect(startsAt("is @", 3)).toBe(false);
    expect(startsAt("is @", 3, "anywhere")).toBe(true);
  });

  it("say which name nothing has, once it is written", () => {
    const draft = "@opus_deep/chekcer is it?";
    expect(leadingOf("@opus_deep/chekcer", names)).toBeUndefined();
    const wrong = leadingOf(draft, names)!.unknown!;
    expect(wrong).toMatchObject({ name: "chekcer", near: "checker" });
    expect(withNear(draft, wrong)).toBe("@opus_deep/checker is it?");
    expect(leadingOf("@opus_deep/zzzzz is it?", names)?.unknown).toMatchObject({ name: "zzzzz" });
  });
  it("leave a file a file", () => {
    for (const draft of ["@docs/operations.md is it?", "@README.md hi", "@somebody hi"]) expect(leadingOf(draft, names)).toBeUndefined();
  });
  it("leave what answers in sound out of the menu", () => {
    const spoken: ChatNamesView = { ...view, aliases: { ...view.aliases, narrator: { from: "speech/kokoro-82m" } }, families: { ...view.families, speak: { type: "speak", lines: [{ then: "narrator" }] } }, routes: [...view.routes, "speech"], other: ["narrator", "speak"] };
    const said = JSON.stringify(nameMenuOf(spoken, ""));
    for (const name of ["narrator", "speak", "speech"]) expect(said).not.toContain(`"${name}"`);
    expect(said).toContain('"opus_deep"');
  });
  it("are where the menu lists names", () => {
    expect([startsAt("@", 0), startsAt("@opus, @", 7), startsAt("see @", 4)]).toEqual([true, true, false]);
  });
});

describe("the menu", () => {
  const listed = (query: string) => nameMenuOf(view, query).map(({ heading, rows }) => [heading, ...rows.map((row) => row.name)]);
  it("lists every kind of name, then what goes over one", () => {
    expect(listed("")).toEqual([["Aliases", "everyday", "opus_deep", "local_coder", "checker", "think_hard"], ["Families", "text"], ["Models as they come", "local", "claude-cli"], ["Permission sets", "read-only", "full"]]);
    expect(listed("opus_deep/")).toEqual([["Laid over opus_deep", "checker", "think_hard"], ["Permission sets", "read-only", "full"], ["Change the model", "everyday", "opus_deep", "local_coder", "text"]]);
    expect(listed("local/")).toEqual([["Models of local", "qwen"]]);
  });
  it("says what each comes to, and all of what it writes", () => {
    const rows = nameMenuOf(view, "opus_deep/ch")[0]!.rows;
    expect(rows).toEqual([{ says: "opus_deep/checker", name: "checker", words: "instructions, message" }]);
    expect(nameMenuOf(view, "opus_d")[0]!.rows[0]!.words).toBe("claude-opus-5-6, high");
    expect(nameMenuOf(view, "tex")[0]!.rows[0]!.words).toBe("signed out");
  });
  it("says which permission set the chat has, and which asks nobody", () => {
    const words = (held?: string) => nameMenuOf(view, "opus_deep/", held).find((group) => group.heading === "Permission sets")!.rows.map((row) => row.words);
    expect(words()).toEqual(["", "nothing asks first"]);
    expect(words("read-only")).toEqual(["this chat has it now", "nothing asks first"]);
  });
  it("lists nothing for a path", () => {
    expect(listed("docs/operations.md")).toEqual([]);
    expect(listed("packages/")).toEqual([]);
  });
});

it("a chip changed under @s is theirs to keep or its own to say", () => {
  const given = { model: "everyday", tools: ["a"] };
  const moved = { model: "opus_deep", tools: ["a"] };
  expect(changedUnder(given, moved, { ...moved, tools: ["b"] })).toEqual({ settings: { model: "everyday", tools: ["b"] }, said: false });
  expect(changedUnder(given, moved, { ...moved, model: "x/y" })).toEqual({ settings: { model: "x/y", tools: ["a"] }, said: true });
  expect(changedUnder(given, moved, { model: "opus_deep" })).toEqual({ settings: { model: "everyday" }, said: false });
  expect(withoutName("opus_deep/checker", "checker")).toBe("opus_deep");
});

it("a move says what came, what stayed and what it was", () => {
  expect(movedBetween("everyday", "opus_deep/checker", names)).toEqual({ to: "opus_deep", by: ["checker"], still: [], was: "everyday" });
  expect(movedBetween("opus_deep/checker", "checker/local_coder", names)).toEqual({ to: "local_coder", by: [], still: ["checker"], was: "opus_deep" });
  expect(movedBetween("opus_deep", "opus_deep/checker", names)).toEqual({ to: "opus_deep", by: ["checker"], still: [] });
  expect(movedBetween("opus_deep", "opus_deep", names)).toBeUndefined();
});

it("a sent message's @ further in asked someone only where the chat moved to it, whatever the setting says now", () => {
  const said = [
    { turn: 0, text: "@opus_deep/checker is it?", model: "opus_deep/checker" },
    { turn: 1, text: "what does @checker look for?", model: "opus_deep/checker" },
    { turn: 2, text: "would @everyday say so?", model: "checker/everyday" },
    { turn: 3, text: "and @opus_deep?", model: "checker/local_coder" },
  ];
  for (const counts of ["start", "anywhere"] as const) {
    const now = { ...names, counts };
    const moves = movesOf(said, now);
    expect([...moves.keys()]).toEqual([0, 2]);
    expect(said.map(({ turn, text }) => saidParts(text, now, moves.get(turn)).filter((part) => part.name).map((part) => part.text))).toEqual([["@opus_deep/checker"], [], ["@everyday"], []]);
  }
});

it("a message answered with a picture moved nothing, though the chat was asked under a name for the first time", () => {
  const names = namesOfView({ ...view, families: { ...view.families, image: { type: "image", lines: [{ then: "openai/gpt-image-2" }] } } });
  expect([...movesOf([{ turn: 0, text: "@image a fox", model: "everyday" }, { turn: 2, text: "@local_coder hi", model: "local_coder" }], names).keys()]).toEqual([2]);
});

describe("a workflow among the names", () => {
  const more: ChatNamesView = {
    ...view,
    aliases: { ...view.aliases, release_notes: { from: { workflow: "release/notes" } } },
    workflows: [{ id: "release/notes", inputs: 3 }, { id: "release/check", inputs: 1 }, { id: "tidy", inputs: 0 }],
    now: { ...view.now, release_notes: { over: [], workflow: "release/notes" } },
  };
  it("is in the menu under its own id, slashes and all, and under an alias", () => {
    const listed = (query: string) => nameMenuOf(more, query).map(({ heading, rows }) => [heading, ...rows.map((row) => `${row.name}: ${row.words}`)]);
    expect(listed("rel")).toEqual([["Aliases", "release_notes: runs release/notes"], ["Workflows", "release/notes: 3 inputs", "release/check: 1 input"]]);
    expect(listed("release/n")).toEqual([["Workflows", "release/notes: 3 inputs"]]);
    expect(listed("tidy")).toEqual([["Workflows", "tidy: no inputs"]]);
    expect(leadingOf("@release/notes the phone view", namesOfView(more))).toEqual({ head: "@release/notes ", rest: "the phone view", words: "the phone view" });
  });
  it("is sent once nothing it needs is missing", () => {
    const audience = { name: "audience", schema: { type: "string", enum: ["users", "developers"] }, required: true };
    const run = { workflow: "release/notes", inputs: [{ name: "request", schema: { type: "string" }, required: true, from: "text" as const }, { name: "pictures", schema: { type: "array" }, required: true, from: "files" as const }, audience] };
    expect(needsOf(run, 0).map((input) => input.name)).toEqual(["pictures", "audience"]);
    expect(needsOf(run, 1).map((input) => input.name)).toEqual(["audience"]);
    expect(choicesOf(audience).map((one) => one.word)).toEqual(["users", "developers"]);
    expect(choicesOf({ ...audience, schema: { type: "boolean" } }).map((one) => one.value)).toEqual([true, false]);
    const filled = { ...run, inputs: run.inputs.slice(0, 2) };
    expect([mayStart(run, "x", 1), mayStart(filled, "x", 1), mayStart(filled, " ", 1)]).toEqual([false, true, false]);
  });
});
