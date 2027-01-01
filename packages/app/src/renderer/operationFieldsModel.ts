/**
 * What `OperationFields.tsx` (`packages/universal/src/components/workflow`) works out for one
 * `operation` or `environment` block — which fields a block shows, which lint path each answers for,
 * whether the model knobs were tuned, the reasoning value SchemaForm edits. Nothing here draws.
 */
import {
  JSON_FIELDS,
  OWNED_KEYS,
  SIMPLE_FIELDS,
  type OperationFieldsForm,
  type ReasoningForm,
  type SimpleField,
} from "./operationForm";
import type { CallSettings } from "@mist-weaver-framework/settings-ui/models";
import type { FieldProblem } from "@mist-weaver-framework/settings-ui/call/model";
import { fieldClass, type FormIssues } from "./issues";
import { jsonValueOf, listOf, listTextOf } from "./jsonText";

export const REF_HINT = "a referenced value — edit it on the JSON tab";

/**
 * Every lint path a control inside an `operation` block marks for itself.
 *
 * Exported because the KIND picker sits outside the block and takes what is left: a diagnostic
 * against `operation` that none of these claims — the block failing to resolve at all, or a lowered
 * spelling this form does not render, like `operation.config.model` — is about what kind of
 * operation this is, and the picker is the box that says so.
 */
export function operationFieldPaths(path: string): string[] {
  return [...SIMPLE_FIELDS.map((spec) => `${path}.${spec.key}`), `${path}.session`, `${path}.input`, `${path}.output`];
}

/** The block's own knobs: a call's settings but its model, prompts and tools. */
const KNOBS = SIMPLE_FIELDS.filter((spec) => spec.group === "model" && spec.prominent !== true);
const JSON_KNOBS = JSON_FIELDS.filter((spec) => spec.group === "model");

/** The keys the form for a call leaves to this block's own controls: all but its knobs. */
export const RESERVED_KEYS: readonly string[] = [...OWNED_KEYS].filter((key) => key !== "reasoning" && ![...KNOBS, ...JSON_KNOBS].some((spec) => spec.key === key));

/** What the block says of its call, as the one form for a call edits it. */
export function callOf(form: OperationFieldsForm): CallSettings {
  const call: CallSettings = {};
  for (const spec of KNOBS) {
    const text = form.fields[spec.name] ?? "";
    if (form.structured[spec.name] === true || text.trim() === "") continue;
    const value = spec.type === "list" ? listOf(text) : spec.type === "number" ? Number(text) : text;
    if (value !== undefined && !Number.isNaN(value)) call[spec.key] = value;
  }
  for (const spec of JSON_KNOBS) {
    const value = jsonValueOf(form.json[spec.name] ?? "");
    if (value !== undefined) call[spec.key] = value;
  }
  const reasoning = reasoningValueOf(form.reasoning);
  if (Object.keys(reasoning).length > 0) call["reasoning"] = reasoning;
  return { ...call, ...form.other };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The block once the form for a call says `next`: only what changed is written. */
export function withCall(form: OperationFieldsForm, next: CallSettings): OperationFieldsForm {
  const was = callOf(form);
  const fields = { ...form.fields };
  const json = { ...form.json };
  const other: Record<string, unknown> = Object.fromEntries(Object.entries(next).filter(([key]) => !OWNED_KEYS.has(key)));
  for (const spec of KNOBS) {
    const value = next[spec.key];
    if (form.structured[spec.name] === true || same(value, was[spec.key])) continue;
    fields[spec.name] = value === undefined ? "" : Array.isArray(value) ? listTextOf(value) : String(value);
  }
  for (const spec of JSON_KNOBS) if (!same(next[spec.key], was[spec.key])) json[spec.name] = next[spec.key] === undefined ? "" : JSON.stringify(next[spec.key], null, 2);
  return { ...form, fields, json, other, reasoning: same(next["reasoning"], was["reasoning"]) ? form.reasoning : reasoningFormOf(next["reasoning"]) };
}

/** The knobs held as a reference, and the words that stand in place of their boxes. */
export function heldOf(form: OperationFieldsForm): Record<string, string> {
  return Object.fromEntries([...KNOBS.map((spec) => [spec.name, spec.key] as const), ["reasoning", "reasoning"] as const].filter(([name]) => form.structured[name] === true).map(([, key]) => [key, REF_HINT]));
}

/** What the linter found wrong in the block's call, by setting. */
export function callProblemsOf(issues: FormIssues, path: string | undefined): Record<string, FieldProblem> {
  if (path === undefined || issues.empty) return {};
  const found: Record<string, FieldProblem> = {};
  for (const key of ["system", "prompt", "tools", "reasoning", ...KNOBS.map((spec) => spec.key), ...JSON_KNOBS.map((spec) => spec.key)]) {
    const mark = fieldClass(issues, `${path}.${key}`);
    if (mark.includes("issue-bad")) found[key] = "bad";
    else if (mark.includes("issue-warn")) found[key] = "warn";
  }
  return found;
}

/** The Prompts section's line: which of the two the block says, as words or as a link. */
export function promptsSummaryOf(form: OperationFieldsForm): string {
  const says = (name: string): boolean => (form.fields[name] ?? "").trim() !== "" || form.refs[name] !== undefined || form.structured[name] === true;
  return [says("system") ? "system" : "", says("prompt") ? "user" : ""].filter((word) => word !== "").join(" · ") || "none";
}

/** The Tools section's line: the set it starts from, and how many lines are written over it. */
export function toolsSummaryOf(form: OperationFieldsForm): string {
  const field = form.toolsField;
  if (field === undefined) return form.structured["tools"] === true ? "a referenced value" : "not set";
  const lines = Object.keys(field.lines).length;
  return [field.reference.split("/").pop() ?? "", lines === 0 ? "" : `${lines} ${lines === 1 ? "line" : "lines"}`].filter((word) => word !== "").join(" · ") || "not set";
}

/** The form's reasoning text as the value the form for a call edits: a level, and a budget. */
export function reasoningValueOf(form: ReasoningForm): Record<string, unknown> {
  const budget = form.budgetTokens.trim();
  return {
    ...(form.effort !== "" ? { effort: form.effort } : {}),
    ...(budget !== "" ? { budgetTokens: Number.isFinite(Number(budget)) ? Number(budget) : budget } : {}),
  };
}

/** That value back as the form's text — what the form serialises from. */
export function reasoningFormOf(value: unknown): ReasoningForm {
  const bag = value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const effort = bag["effort"];
  const budget = bag["budgetTokens"];
  return {
    effort: typeof effort === "string" ? effort : "",
    budgetTokens: typeof budget === "number" || typeof budget === "string" ? String(budget) : "",
  };
}

/** A form shows every field it COULD hold; a reading only what the state says. */
export function simpleFieldShown(readOnly: boolean, form: OperationFieldsForm, spec: SimpleField): boolean {
  const structured = form.structured[spec.name] === true;
  const linked = form.refs[spec.name] !== undefined;
  const value = form.fields[spec.name] ?? "";
  return !(readOnly && !linked && !structured && value.trim().length === 0);
}

/** The block's edits: one field's text, one JSON field, and a field's reference set or cleared. */
export function withField(form: OperationFieldsForm, name: string, value: string): OperationFieldsForm {
  return { ...form, fields: { ...form.fields, [name]: value } };
}
export function withJson(form: OperationFieldsForm, name: string, value: string): OperationFieldsForm {
  return { ...form, json: { ...form.json, [name]: value } };
}
export function withRef(form: OperationFieldsForm, name: string, ref: string | null): OperationFieldsForm {
  const refs = { ...form.refs };
  // Deleting the key is what "not linked" IS — an empty string there means a link whose target has
  // not been typed yet, and the two must stay distinguishable or unlinking would write a literal
  // empty prompt.
  if (ref === null) delete refs[name];
  else refs[name] = ref;
  return { ...form, refs };
}

/** The session picker's choices, in the order it offers them. */
export const SESSION_CHOICES = [
  { value: "absent", label: "not declared — its own stream" },
  { value: "named", label: "named — shared by every state using the name" },
  { value: "fresh", label: "fresh — override the chain and start new" },
] as const;
export const STRUCTURED_SESSION = { value: "structured", label: "a computed position" } as const;
export const SESSION_TITLE = "which conversation stream this call joins";
export const SESSION_NAME_TITLE = "also the resource-bundle key — workspace and permissions";
export const CONVERSATION_TITLE = "the transcript preamble injected into THIS call (SPEC §4.7)";
export const FORK_TITLE = "always branch, rather than appending when the position is still the head";
export const LINKED_NOTE = "spliced in where it is referenced — a copy, not a live link";
