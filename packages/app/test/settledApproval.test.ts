/**
 * An answered approval read back out of the conversation (`settledApproval.ts`): what `approvalAnswerOf`
 * sent, put through the shape the record keeps, has to draw the card it was sent from.
 */
import { describe, expect, it } from "vitest";
import { parsePermissionSet, placesOn, type CommandApproval, type PendingApproval } from "@jaira/shared";
import { decideCommand } from "@jaira/runtime";
import { shellPermissionSetOf } from "../../runtime/src/commandParts";
import { approvalAnswerOf, approvalCard, freshChoices, setRow, type CardChoices } from "../src/renderer/approvalModel";
import { settledApprovalOf, settledCard, settledPromptOf } from "../src/renderer/settledApproval";
import { answeredGateOf } from "../src/renderer/runConversationModel";
import type { ToolEntry } from "../src/renderer/transcript";

const SET = { shell: "ask", read_file: "allow", write_file: "ask", other: "deny" } as const;
const judge = (line: string): CommandApproval =>
  decideCommand({}, line, "posix", { permissionSet: shellPermissionSetOf(parsePermissionSet(SET as Record<string, string>).permissionSet), permissionSetSource: "$/permission-sets/ask-first" }).parts;

const LAYERS: NonNullable<PendingApproval["layers"]> = [{ id: "ask-first", scope: "project", targets: [{ layer: "project", file: ".jaira/permission-sets/ask-first.json" }, { layer: "you", file: "~/.jaira/x.json" }] }];
const pendingOf = (line: string): PendingApproval => ({ requestId: "approval-1", tool: "shell", command: line, parts: judge(line), layers: LAYERS, input: { command: line }, taskId: "t1", project: "p", at: 0 });

/** The call and result the conversation keeps of it (`ApprovalCallInput`, `ApprovalCallAnswer`), through JSON as a record is. */
function recorded(pending: PendingApproval, choices: CardChoices, press: "allow" | "deny", by = "person"): ToolEntry {
  const { decision, scope, extras } = approvalAnswerOf(pending, choices, press);
  return JSON.parse(
    JSON.stringify({
      kind: "tool",
      name: "approve_tool_call",
      summary: "",
      callId: "approve_x_approval-1",
      args: { tool: pending.tool, command: pending.command, parts: pending.parts },
      detail: { decision, scope, ...(extras?.answers !== undefined ? { answers: extras.answers } : {}), by, waitedMs: 5 },
      ok: true,
      result: "allowed",
    }),
  ) as ToolEntry;
}

/** What a reader sees of a card: each row's words, where, and what it is set to; and the two buttons. */
const seen = (card: ReturnType<typeof approvalCard>) => ({
  rows: card.groups.flatMap((group) => group.rows.map((row) => ({ what: row.what.label, places: row.places.map((place) => place.label), word: row.button?.word, keep: row.button?.keep }))),
  main: [card.main.verb, card.main.keep],
  other: [card.other.verb, card.other.keep],
});

describe("an answered approval, opened again", () => {
  const LINE = "rm foo.txt && npm publish";
  const asking = (pending: PendingApproval): number[] => pending.parts!.parts.flatMap((part, i) => (part.verdict === "asks" ? [i] : []));

  it("is the card it was, with Allow marked", () => {
    const pending = pendingOf(LINE);
    const choices = freshChoices(pending);
    const settled = settledApprovalOf(recorded(pending, choices, "allow"))!;
    expect(settled.pressed).toBe("main");
    expect(seen(settledCard(settled))).toEqual(seen(approvalCard(pending, choices)));
  });

  it("keeps how long each button was set to, and Deny is Deny", () => {
    const pending = pendingOf(LINE);
    const once = settledApprovalOf(recorded(pending, { ...freshChoices(pending), allow: "once" }, "allow"))!;
    expect(settledCard(once).main.keep).toBe("once");
    const denied = settledApprovalOf(recorded(pending, { ...freshChoices(pending), deny: "once" }, "deny"))!;
    expect(denied.pressed).toBe("other");
    expect(settledCard(denied).other).toMatchObject({ verb: "Deny", keep: "once" });
  });

  it("names the permission set it was added to, by whose copy, with no path the record does not have", () => {
    const pending = pendingOf(LINE);
    const card = settledCard(settledApprovalOf(recorded(pending, { ...freshChoices(pending), allow: "add:ask-first|you" }, "allow"))!);
    expect(card.main.keep).toBe(approvalCard(pending, { ...freshChoices(pending), allow: "add:ask-first|you" }).main.keep);
    expect(card.changes).toEqual([]);
    expect(card.rules.every((rule) => !rule.title.endsWith(": "))).toBe(true);
  });

  it("has each row's own answer, permission and place where they were set apart", () => {
    const pending = pendingOf(LINE);
    const [first, second] = asking(pending) as [number, number];
    // Another permission than the one asked for, where the row offers one.
    const other = approvalCard(pending, freshChoices(pending)).groups.flatMap((g) => g.rows).find((row) => row.part === first)!.what.options.find((o) => !o.on);
    let choices = setRow(freshChoices(pending), first, { mode: "deny", ...(other !== undefined ? { permission: other.key } : {}) });
    choices = setRow(choices, second, { mode: "allow", keep: "once" });
    const settled = settledApprovalOf(recorded(pending, choices, "allow"))!;
    const was = approvalCard(pending, choices);
    const is = settledCard(settled);
    expect(was.main.verb).toBe("Refuse");
    expect(is.main.verb).toBe("Refuse");
    expect(settled.pressed).toBe("main");
    const rows = (card: typeof was) => seen(card).rows.map(({ what, places, word }) => ({ what, places, word }));
    expect(rows(is)).toEqual(rows(was));
    expect(is.rules).toEqual([]);
  });

  it("names the machine it was for, and the place there it was widened to (decision 0037)", () => {
    const mac = { id: "id-mac", name: "Mac", os: "macos", folders: { "~": "/Users/me" } };
    const self = { id: "id-desk", name: "desk", here: true as const };
    const places = placesOn({ machines: { self, all: () => [self, mac] } }, { machine: mac, device: "" });
    const permissionSet = shellPermissionSetOf(parsePermissionSet({ read_file: "ask", shell: "ask", cat: "ask" }).permissionSet);
    const parts = decideCommand({}, "cat notes/a.md", "posix", { permissionSet, cwd: "/Users/me", root: "/Users/me", places }).parts;
    const pending: PendingApproval = { ...pendingOf(LINE), command: "cat notes/a.md", parts, input: { command: "cat notes/a.md" } };
    const at = parts.parts.findIndex((part) => part.verdict === "asks" && part.where?.kind === "path");
    const wide = parts.parts[at]!.where!.widths.find((each) => each.width === "machine")!.place;
    const choices = setRow(freshChoices(pending), at, { places: { path: wide } });
    const is = seen(settledCard(settledApprovalOf(recorded(pending, choices, "allow"))!)).rows;
    expect(is).toEqual(seen(approvalCard(pending, choices)).rows);
    expect(is[at]!.places.join()).toContain("anywhere on Mac");
  });

  it("marks no button when nobody pressed one, and is nothing while it waits", () => {
    const pending = pendingOf(LINE);
    const entry = recorded(pending, freshChoices(pending), "deny", "stopped");
    expect(settledApprovalOf(entry)!.pressed).toBeNull();
    const { detail: _detail, ...waiting } = entry;
    expect(settledApprovalOf(waiting as ToolEntry)).toBeUndefined();
  });

  it("shows the input of the call beside it, for a tool with no command line", () => {
    const entry = { kind: "tool", name: "approve_tool_call", summary: "", args: { tool: "write_file" }, detail: { decision: "allow", scope: "workflow-run", by: "person", waitedMs: 1 }, ok: true } as unknown as ToolEntry;
    const card = settledCard(settledApprovalOf(entry, { args: { path: "a.txt", content: "hello" } })!);
    expect(card.input).toEqual([{ kind: "field", name: "path", value: "a.txt" }, { kind: "added", text: "hello" }]);
    expect(card.main).toMatchObject({ verb: "Allow", keep: "this run" });
  });

  it("reads a permission function's own question by the value it came back with", () => {
    expect(settledPromptOf("r", "Allow this?", { tool: "shell", line: "ls" }, "deny").pressed).toBe("other");
    expect(settledPromptOf("r", "Allow this?", { tool: "shell", line: "ls" }, { decision: "allow" }).pressed).toBe("main");
    expect(settledPromptOf("r", "Allow this?", { tool: "shell", line: "ls" }, undefined).pressed).toBeNull();
  });
});

describe("an answered question's row, opened again", () => {
  const entry = { kind: "tool", name: "Pick one", fn: "choose_option", summary: "", args: { prompt: "Which?", options: ["a", "b"] }, result: { decision: "b" }, ok: true, callId: "c1" } as unknown as ToolEntry;

  it("is the question it was, with its answer", () => {
    const gate = answeredGateOf(entry, "t1", "p")!;
    expect(gate.pending).toMatchObject({ component: "choose_option", taskId: "t1", project: "p", config: { component: "choose_option", prompt: "Which?" } });
    expect(gate.value).toEqual({ decision: "b" });
  });

  it("is its arguments and result where it is no question, still waits, or failed", () => {
    const { result: _result, ...waiting } = entry;
    expect(answeredGateOf(waiting as ToolEntry, "t1", "p")).toBeUndefined();
    expect(answeredGateOf({ ...entry, ok: false }, "t1", "p")).toBeUndefined();
    expect(answeredGateOf({ ...entry, fn: "read_file" }, "t1", "p")).toBeUndefined();
  });
});
