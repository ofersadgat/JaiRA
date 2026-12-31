/**
 * An approval already answered, as the card it was asked with (`ApprovalSurface` with `settled`): the
 * request and what was chosen on it, read back from the call the conversation keeps of it — its arguments
 * (`ApprovalCallInput`) and the answer on its result (`ApprovalCallAnswer`). The person, 2026-12-30: "when I
 * expand a permission prompt from an inline render … it doesnt look like the original UI did with the
 * appropriate selection".
 *
 * The inverse of `approvalAnswerOf`, as far as the record goes. Two things it does not say: whether a row
 * answered the way the button pressed answers was set by hand (it is drawn as the button's), and the files
 * a permission set's copies are in (named by set and by whose copy, with no path).
 */
import type { ApprovalLayer, CommandApproval, PartAnswer, PendingApproval, WritableSetLayer } from "@jaira/shared/browser";
import { approvalCard, freshChoices, pendingOfPrompt, type ApprovalCard, type CardChoices, type Keep, type RowSetting } from "./approvalModel";
import type { ToolEntry } from "./transcript";

export interface SettledApproval {
  pending: PendingApproval;
  choices: CardChoices;
  /** The button pressed: `main` at the left, `other` beside it. `null`: nobody pressed one. */
  pressed: "main" | "other" | null;
}

type Fields = Record<string, unknown>;
const fieldsOf = (value: unknown): Fields => (value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {});
const textOf = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

/** What an answer that named no layer wrote into: the set that asked. */
const ASKING_SET = "the permission set";

/** The layers the answers wrote into, as the card's "Add to" would have listed them. */
function writtenLayers(answers: readonly PartAnswer[], asking: string): ApprovalLayer[] {
  const out = new Map<string, ApprovalLayer>();
  for (const { reach, layer = asking, addTo } of answers) {
    if (reach !== "add" || addTo === undefined) continue;
    const held = out.get(layer) ?? { id: layer, scope: "project", targets: [] };
    if (!held.targets.some((target) => target.layer === addTo)) held.targets.push({ layer: addTo as WritableSetLayer, file: "" });
    out.set(layer, held);
  }
  return [...out.values()];
}

/**
 * The card a recorded approval was answered on; `undefined` while it waits, or for a record that says too
 * little. `about` is the call it was about, whose input the record does not write twice.
 */
export function settledApprovalOf(entry: ToolEntry, about?: Pick<ToolEntry, "args">): SettledApproval | undefined {
  const asked = fieldsOf(entry.args);
  const answer = fieldsOf(entry.detail);
  const tool = textOf(asked["tool"]);
  const decision = answer["decision"];
  if (tool === undefined || (decision !== "allow" && decision !== "deny" && decision !== "continue")) return undefined;
  const parts = Array.isArray(fieldsOf(asked["parts"])["parts"]) ? (asked["parts"] as unknown as CommandApproval) : undefined;
  const answers = parts !== undefined && Array.isArray(answer["answers"]) ? (answer["answers"] as PartAnswer[]).filter((each) => parts.parts[each.part] !== undefined) : [];
  const asking = parts?.permissionSet ?? ASKING_SET;
  const command = textOf(asked["command"]);
  const reason = textOf(asked["reason"]);
  const asker = textOf(asked["asker"]);
  const pending: PendingApproval = {
    requestId: entry.callId ?? "",
    tool,
    ...(command !== undefined ? { command } : {}),
    ...(reason !== undefined ? { reason } : {}),
    ...(asker !== undefined ? { asker } : {}),
    ...(parts !== undefined ? { parts, layers: writtenLayers(answers, asking) } : {}),
    input: fieldsOf(asked["input"] ?? about?.args) as PendingApproval["input"],
    // It was a conversation's: what makes "this conversation" a length it could be kept for.
    taskId: "",
    project: "",
    at: entry.at ?? 0,
  };
  const { choices, press } = answers.length > 0 ? choicesOf(pending, answers, asking) : { choices: wholeChoices(answer["scope"], decision), press: decision === "deny" ? ("deny" as const) : ("allow" as const) };
  // Refused by a row set to Deny, the button that said so is the main one: Deny stands beside it no more.
  const other = press === "deny" && approvalCard(pending, choices).other.tone === "deny";
  return { pending, choices, pressed: answer["by"] !== undefined && answer["by"] !== "person" ? null : other ? "other" : "main" };
}

/** A permission function's own question (`approve_tool_call`, a call of its workflow's), answered: its `request`, and the value it came back with. */
export function settledPromptOf(requestId: string, prompt: string | undefined, request: unknown, value: unknown): SettledApproval {
  const pending = pendingOfPrompt(requestId, prompt, request);
  const decision = textOf(value) ?? textOf(fieldsOf(value)["decision"]);
  const pressed = decision === "deny" ? "other" : decision === undefined ? null : "main";
  // It answers the one call: a function remembers nothing of what the person told it.
  return { pending, choices: { rows: {}, allow: "once", deny: "once" }, pressed };
}

/** A call answered whole: how long, for the button that answered it. */
function wholeChoices(scope: unknown, decision: string): CardChoices {
  const keep: Keep = scope === undefined || scope === "once" ? "once" : "run";
  return { rows: {}, allow: decision === "deny" ? "once" : keep, deny: decision === "deny" ? keep : "once" };
}

const keepOfAnswer = (answer: PartAnswer, asking: string): Keep => (answer.reach === "add" && answer.addTo !== undefined ? `add:${answer.layer ?? asking}|${answer.addTo}` : answer.reach === "once" ? "once" : "run");

/** What was chosen on the rows for these to be the answers, and which way the button pressed answered. */
function choicesOf(pending: PendingApproval, answers: readonly PartAnswer[], asking: string): { choices: CardChoices; press: "allow" | "deny" } {
  // One that says neither its permission nor its line was settled by another's, or refused with the rest: nobody set it.
  const own = answers.filter((answer) => answer.permission !== undefined || answer.width !== undefined);
  const said = own.length > 0 ? own : answers;
  // A row that is asked about again next time, or handed to the function that asked, is answered by the button.
  const byButton = said.find((answer) => answer.mode !== undefined && answer.decision !== "continue");
  const plain = said.every((answer) => answer.mode === undefined && answer.decision === said[0]!.decision);
  const press = plain ? said[0]!.decision : byButton?.decision;
  const keeps = new Set(said.map((answer) => keepOfAnswer(answer, asking)));
  const shared = keeps.size === 1 ? [...keeps][0]! : undefined;
  const rows: Record<number, RowSetting> = {};
  for (const answer of said) {
    const mode = answer.mode ?? (answer.decision === press ? undefined : answer.decision);
    const kind = pending.parts!.parts[answer.part]!.where?.kind;
    const places = { ...(kind !== undefined && answer.place !== undefined ? { [kind]: answer.place } : {}), ...answer.at };
    rows[answer.part] = {
      ...(mode !== undefined ? { mode } : {}),
      ...(answer.permission !== undefined ? { permission: answer.permission } : {}),
      ...(Object.keys(places).length > 0 ? { places } : {}),
      ...(shared === undefined ? { keep: keepOfAnswer(answer, asking) } : {}),
    };
  }
  const fresh = freshChoices(pending);
  const down = press === "deny";
  return { choices: { rows, allow: down ? fresh.allow : (shared ?? fresh.allow), deny: down ? (shared ?? fresh.deny) : fresh.deny }, press: down ? "deny" : "allow" };
}

/** The answered card: the same one, without what it says of a press still to come. */
export function settledCard(settled: SettledApproval): ApprovalCard {
  const { note: _note, ...card } = approvalCard(settled.pending, settled.choices);
  return { ...card, changes: [], rules: settled.pressed === "main" && card.main.tone === "go" ? card.rules : [] };
}
