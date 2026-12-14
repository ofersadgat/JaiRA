import type { JsonValue } from "@declarative-ai/json";
import type { RunEventRow } from "@jaira/shared";

/** The longest a string in an event stays: the graph shows a value in a line, so a page of it is waste. */
export const LONGEST = 2000;

/** A value with every long string cut to {@link LONGEST}, an ellipsis saying so. */
export function trimmed(value: unknown, depth = 0): JsonValue {
  if (typeof value === "string") return value.length > LONGEST ? `${value.slice(0, LONGEST - 1)}…` : value;
  if (value === null || typeof value === "number" || typeof value === "boolean") return value;
  if (depth > 8) return "…";
  if (Array.isArray(value)) return value.map((one) => trimmed(one, depth + 1));
  if (typeof value === "object") return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, one]) => [key, trimmed(one, depth + 1)]));
  return null;
}

const TEXT = ["type", "instanceId", "stateId", "childKey", "parentInstanceId", "to", "outcome"] as const;

/** An engine event with only the fields the state graph's run reads (`task:events`), its values trimmed. */
export function runEventOf(event: Record<string, unknown>): RunEventRow["event"] {
  const out: Record<string, unknown> = { type: typeof event["type"] === "string" ? event["type"] : "" };
  for (const key of TEXT) if (typeof event[key] === "string") out[key] = event[key];
  const inputs = event["inputs"];
  if (inputs !== null && typeof inputs === "object" && !Array.isArray(inputs)) out["inputs"] = trimmed(inputs);
  if ("value" in event && event["value"] !== undefined) out["value"] = trimmed(event["value"]);
  return out as RunEventRow["event"];
}
