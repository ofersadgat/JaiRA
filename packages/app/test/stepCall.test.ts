/**
 * A workflow step's call in the one form for a call (`operationFieldsModel.ts`'s `callOf` and
 * `withCall`): what the form is given, what an edit writes, and that a step opened and saved is the step.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { otherEdit } from "@mist-weaver-framework/settings-ui/call/model";
import { formIssues } from "../src/renderer/issues";
import { RESERVED_KEYS, callOf, callProblemsOf, heldOf, promptsSummaryOf, toolsSummaryOf, withCall } from "../src/renderer/operationFieldsModel";
import { applyOperationFields, operationFieldsOf } from "../src/renderer/operationForm";
import { applyForm, editedText, formOf } from "../src/renderer/stateForm";

const STEP = {
  kind: "prompt",
  prompt: "Say {{.inputs.x}}",
  system: { $ref: "$/prompts/house" },
  model: "opus",
  tools: { $ref: "$/permission-sets/read-only", write_file: "ask" },
  temperature: { $expr: ".inputs.heat" },
  topP: 0.5,
  stopSequences: ["\n\n", "a, b"],
  reasoning: { budgetTokens: 2000 },
  providerOptions: { anthropic: { cacheControl: true } },
  outputModalities: ["text"],
  parallelToolCalls: false,
  configRef: "deep",
  session: null,
};

/** The step once the form for a call has said `edit`. */
const edited = (step: unknown, edit: (call: ReturnType<typeof callOf>) => ReturnType<typeof callOf>): Record<string, unknown> => {
  const form = operationFieldsOf(step);
  return applyOperationFields(step, withCall(form, edit(callOf(form))));
};

describe("what the form is given", () => {
  const form = operationFieldsOf(STEP);
  it("is the call's own settings, whatever has a control elsewhere left out", () => {
    expect(callOf(form)).toEqual({ topP: 0.5, stopSequences: ["a", "b"], outputModalities: ["text"], providerOptions: { anthropic: { cacheControl: true } }, reasoning: { budgetTokens: 2000 }, parallelToolCalls: false });
    expect(otherEdit({}, '{"session": "a"}', { reserved: RESERVED_KEYS })).toHaveProperty("problem");
  });
  it("says what it holds as a reference, and what its prompts and tools are in a line", () => {
    expect(heldOf(form)).toEqual({ temperature: expect.stringContaining("JSON tab") });
    expect(heldOf(operationFieldsOf({ reasoning: { $expr: ".inputs.how" } }))).toHaveProperty("reasoning");
    expect(promptsSummaryOf(form)).toBe("system · user");
    expect(toolsSummaryOf(form)).toBe("read-only · 1 line");
    expect(toolsSummaryOf(operationFieldsOf({}))).toBe("not set");
  });
  it("carries the linter's marks by setting", () => {
    const issues = formIssues([{ severity: "error", path: "operation.topP", message: "no", stateId: "a" } as never, { severity: "warning", path: "operation.tools.x", message: "hm", stateId: "a" } as never]);
    expect(callProblemsOf(issues, "operation")).toEqual({ topP: "bad", tools: "warn" });
    expect(callProblemsOf(issues, undefined)).toEqual({});
  });
});

describe("what an edit writes", () => {
  it("is that setting and no other", () => {
    expect(edited(STEP, (call) => call)).toEqual(STEP);
    expect(edited(STEP, (call) => ({ ...call, topP: 0.9 }))).toEqual({ ...STEP, topP: 0.9 });
    const { topP: _gone, ...without } = STEP;
    expect(edited(STEP, ({ topP: _was, ...call }) => call)).toEqual(without);
  });
  it("takes a key with no control, and takes one out", () => {
    expect(edited(STEP, (call) => ({ ...call, logprobs: true }))).toEqual({ ...STEP, logprobs: true });
    const { parallelToolCalls: _gone, ...without } = STEP;
    expect(edited(STEP, ({ parallelToolCalls: _was, ...call }) => call)).toEqual(without);
  });
  it("leaves a reference alone whatever is said over it", () => {
    expect(edited(STEP, (call) => ({ ...call, temperature: 1 }))).toEqual(STEP);
    const computed = { kind: "prompt", reasoning: { $expr: ".inputs.how" } };
    expect(edited(computed, (call) => ({ ...call, reasoning: { effort: "high" } }))).toEqual(computed);
  });
});

describe("a box reporting the words it was given", () => {
  const doc = { label: "Goals", operation: { kind: "prompt", prompt: "Say it" } };
  const form = formOf(doc);
  it("is no edit", () => {
    expect(editedText(doc, form, { ...form, label: "Goals" })).toBeNull();
    expect(editedText(doc, form, { ...form, operation: withCall(form.operation, callOf(form.operation)) })).toBeNull();
  });
  it("is one once the words differ", () => {
    expect(JSON.parse(editedText(doc, form, { ...form, label: "Aims" })!)).toEqual({ ...doc, label: "Aims" });
  });
});

describe("the workflows that ship", () => {
  const root = fileURLToPath(new URL("../../shared/builtin/workflows", import.meta.url));
  const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".json"));
  it("are there to check", () => expect(files.length).toBeGreaterThan(3));
  it.each(files)("%s opens and saves as it is", (file) => {
    const doc = JSON.parse(readFileSync(join(root, file), "utf8")) as Record<string, unknown>;
    const form = formOf(doc);
    const saved = applyForm(doc, { ...form, operation: withCall(form.operation, callOf(form.operation)), environment: form.environment === null ? null : withCall(form.environment, callOf(form.environment)) });
    expect(saved).toEqual(doc);
  });
});
