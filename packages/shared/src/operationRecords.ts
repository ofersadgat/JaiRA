/**
 * An operation record, read as the CALL it was — what a state actually ran.
 *
 * `run:records` hands back rows whose `request` and `result` are opaque JSON, and every surface that
 * wanted to say "this state called `confidence.score(maxSeverityRank: 1, …) → 0.63`" had to know the
 * engine's request shape to do it. One reader here, so a surface asks a question about a call rather
 * than picking apart a wire format, and the day the shape changes there is one place that notices.
 *
 * ## What was actually missing
 *
 * A state whose outputs are bound to function expressions dispatches a call per output and emits no
 * `operation.started` at all — so the projection gave it no `operation`, `surfaceKindOf` called it
 * `computed`, and the panel said it ran nothing. The three function names, their resolved arguments
 * and their answers were all in `operation_records` the whole time, unreachable because nothing
 * joined the journal's attribution to the store's content. `InstanceNode.calls` is that join;
 * this is what makes the result legible.
 *
 * ## Reading is TOTAL, never a throw
 *
 * Every field is optional and every shape is checked, for the same reason `structured.ts` returns a
 * complaint rather than throwing: the moment a reader most wants to know what a call was is when
 * something about it went wrong, and a viewer that gave up on an unexpected record would go blank
 * exactly then. A record it cannot read at all comes back as a call with no name and no arguments,
 * which is still more than the silence it replaces.
 */
import type { JsonValue } from "@declarative-ai/json";
import type { OperationRecordView } from "./view";

/** One call, as a surface wants to draw it. */
export interface ReadCall {
  /**
   * What to put on the line — `confidence.score`, `review_artifact`.
   *
   * The part of `functionRef` after the `#`, which is the name the workflow author wrote. The whole
   * ref is {@link ref} and belongs on a hover: `user:C:/Users/Ofer/.jaira/functions/confidence.ts`
   * is where the function lives, and where it lives is not what it is called.
   */
  name?: string;
  /** The reference exactly as recorded, when there was one. */
  ref?: string;
  /** `prompt` or `function` — from the record itself rather than from the journal event. */
  kind?: string;
  /** The arguments it was called with, resolved: name → the value the engine bound. */
  args: Record<string, JsonValue>;
  /** What it answered, when it answered. */
  result?: JsonValue;
  /** Why it did not, when it did not. */
  error?: JsonValue;
  status: string;
}

/** A JSON object and nothing else — arrays and null are not records, whatever `typeof` says. */
function objectOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * The short name in a function reference.
 *
 * `user:<path>#confidence.score` → `confidence.score`. A ref with no `#` is already the name — a
 * component is registered under a bare `review_artifact` — so the whole string stands.
 */
export function functionNameOf(ref: string): string {
  const at = ref.lastIndexOf("#");
  return at < 0 ? ref : ref.slice(at + 1);
}

/**
 * The value an input binding resolved to.
 *
 * `{ binding: { json: 3 } }` — or `{ text: "main" }`, for words — is the engine's spelling for "this argument came out as 3", and it is
 * what makes these worth showing: the arguments are the resolved ones, so a call whose answer looks
 * wrong can be checked against what it was actually handed rather than against the expression that
 * was supposed to produce it. Anything else — a binding still symbolic, a shape this does not know —
 * comes back as the binding itself, which is at least honest about being unresolved.
 */
function argOf(slot: unknown): JsonValue | undefined {
  const node = objectOf(slot);
  if (node === undefined) return slot as JsonValue;
  const binding = objectOf(node["binding"]);
  if (binding === undefined) return node["binding"] as JsonValue | undefined;
  if ("json" in binding) return binding["json"] as JsonValue;
  return typeof binding["text"] === "string" && Object.keys(binding).length === 1 ? binding["text"] : (binding as JsonValue);
}

/**
 * A record, read as a call. Never throws — see the module note.
 *
 * The result is UNWRAPPED from its `{ value: … }` envelope, because the envelope is transport: a
 * reader asking what `confidence.score` answered wants `0.63`, and `{"value":0.63}` is the same
 * answer with a word in front of it. An error is left whole, because its shape (`classification`,
 * `reason`) is the content rather than a wrapper.
 */
export function readCall(record: OperationRecordView): ReadCall {
  const request = objectOf(record.request);
  const ref = typeof request?.["functionRef"] === "string" ? (request["functionRef"] as string) : undefined;
  const input = objectOf(request?.["input"]) ?? {};
  const args: Record<string, JsonValue> = {};
  for (const [name, slot] of Object.entries(input)) {
    const value = argOf(slot);
    if (value !== undefined) args[name] = value;
  }
  const result = objectOf(record.result);
  return {
    ...(ref !== undefined ? { name: functionNameOf(ref), ref } : {}),
    ...(typeof request?.["kind"] === "string" ? { kind: request["kind"] as string } : {}),
    args,
    ...(record.result !== undefined
      ? { result: (result !== undefined && "value" in result ? result["value"] : record.result) as JsonValue }
      : {}),
    ...(record.error !== undefined ? { error: record.error } : {}),
    status: record.status,
  };
}

/**
 * A record as a conversation draws it (`run:records` with `lean`). A model call keeps what
 * {@link readCall} and a conversation read of it — its kind and reference, the prompt it was given
 * (`user`, `system`), the model and thinking it was asked of — and what it answered — its value, why it finished, its model — and drops the
 * rest: the history it was sent and the transcript it answered in (the answer's `entries`), which grow
 * with the conversation and are read only where one call is looked into. Any other call is kept whole:
 * its arguments and answer are what it is.
 */
export function leanRecordOf(record: OperationRecordView): OperationRecordView {
  const request = objectOf(record.request);
  if (request?.["kind"] !== "prompt") return record;
  const kept: Record<string, JsonValue> = {};
  for (const key of ["kind", "functionRef", "user", "system"]) if (request[key] !== undefined) kept[key] = request[key] as JsonValue;
  // Whose answer it is, said beside another model's (decision 0040): the rest of the settings stay behind.
  const config = objectOf(request["config"]);
  const asked = Object.fromEntries(["model", "reasoning"].flatMap((key) => (config?.[key] !== undefined ? [[key, config[key] as JsonValue]] : [])));
  if (Object.keys(asked).length > 0) kept["config"] = asked;
  const result = objectOf(record.result);
  const { request: _request, result: _result, ...rest } = record;
  return {
    ...rest,
    request: kept,
    ...(record.result === undefined ? {} : { result: result !== undefined && "value" in result ? { value: withoutEntries(result["value"] as JsonValue) } : record.result }),
  };
}

/**
 * A model call's answer without the transcript it answered in: `{ value, finishReason, model, entries, … }`
 * keeps all but `entries` — a few kilobytes against several megabytes a call (2026-12-01).
 */
function withoutEntries(answer: JsonValue): JsonValue {
  const fields = objectOf(answer);
  if (fields === undefined || !("entries" in fields)) return answer;
  const { entries: _entries, ...rest } = fields;
  return rest as JsonValue;
}
