/**
 * `sleep` — a run waiting for a moment to come (declarative-ai SCRIPTS.md §17).
 *
 * A script's `await sleep("2 days")` arrives as `{ until }`: the engine worked the moment out when the
 * script first slept and journaled it, so a run taken up again asks for the same one. A JSON state names
 * the function itself — `{ "function": "sleep", "args": { "for": "2 days" } }`, or `until` — and a
 * length counts from when that state first began, which the host reads off its journal
 * ({@link SleepHubOptions.beganAt}).
 *
 * It asks nobody anything, so it is no hub request: a sleeping run is PARKED, like one that waits for an
 * event. The app closing suspends it, and the next start resumes it — at once, when the moment passed
 * meanwhile.
 */
import { hostFunction, type CapabilityRegistry, type ExecServices, type FunctionInputs, type FunctionResult, type HostCapabilities, type InlineFamily, type ResolvedValue, type Signature } from "@declarative-ai/exec";
import type { WorkflowMetrics } from "@declarative-ai/hw";
import { DURATION_FORM, durationMs, momentMs, SLEEP_FUNCTION, waitUntil } from "@declarative-ai/hw/script";

export const SLEEP_SIGNATURE: Signature<InlineFamily> = {
  input: {
    /** How long: a number of seconds, or `"30m"`, `"2 days"`. */
    for: { kind: "json", index: 0, optional: true, schema: { type: ["string", "number"] } as never },
    /** The moment to wake at, instead: an ISO date and time, or epoch milliseconds. */
    until: { kind: "json", optional: true, schema: { type: ["string", "number"] } as never },
  },
  /** `woke_at`: the moment it was to wake at, ISO — what a state after it can count from. */
  output: { name: "value", kind: "json", schema: { type: "object", properties: { woke_at: { type: "string" } }, required: ["woke_at"] } },
};

export const SLEEP_CAPABILITIES: HostCapabilities = {
  interactive: false,
  readOnly: true,
  // Time passing, not a computation: a memo would answer the next sleep at once.
  memoizable: false,
};

/** A run asleep, and until when — epoch ms. */
export interface Sleep {
  taskId: string;
  until: number;
}

export interface SleepHubOptions {
  /** When this call first began — its instance's own, across every resume. Absent or unknown: now. */
  beganAt?: (taskId: string, instanceId: string) => number | undefined;
  /** A task fell asleep, or woke. */
  onChange?: (taskId: string) => void;
  now?: () => number;
}

/** What `sleep`'s arguments come to: the moment it ends, or why they say none. */
export function sleepEnd(inputs: FunctionInputs, beganAt: number): { until: number } | { error: string } {
  const { for: length, until } = inputs as { for?: unknown; until?: unknown };
  const absent = (v: unknown): boolean => v === undefined || v === null;
  if (absent(length) === absent(until)) return { error: `${SLEEP_FUNCTION}: say how long (for), or the moment to wake at (until) — one of them` };
  if (!absent(until)) {
    const at = momentMs(until);
    return at !== undefined ? { until: at } : { error: `${SLEEP_FUNCTION}: ${JSON.stringify(until)} is not a moment — write an ISO date and time, or epoch milliseconds` };
  }
  const ms = durationMs(length);
  return ms !== undefined ? { until: beganAt + ms } : { error: `${SLEEP_FUNCTION}: ${JSON.stringify(length)} is not a length of time — write ${DURATION_FORM}` };
}

export class SleepHub {
  private readonly sleeping = new Set<Sleep>();

  constructor(private readonly options: SleepHubOptions = {}) {}

  /** Every run asleep now. */
  list(): Sleep[] {
    return [...this.sleeping];
  }

  /** When a task next wakes, when it is asleep. */
  wakesAt(taskId: string): number | undefined {
    const ends = [...this.sleeping].filter((s) => s.taskId === taskId).map((s) => s.until);
    return ends.length > 0 ? Math.min(...ends) : undefined;
  }

  /** Register `sleep` for one run. */
  register(registry: CapabilityRegistry<WorkflowMetrics>, taskId: string): this {
    registry.functions.set(
      SLEEP_FUNCTION,
      hostFunction(
        async (inputs: FunctionInputs, ctx: ExecServices): Promise<FunctionResult<ResolvedValue, WorkflowMetrics>> => {
          const now = this.options.now ?? Date.now;
          const instance = ctx?.scope?.instanceId;
          const end = sleepEnd(inputs, (instance !== undefined ? this.options.beganAt?.(taskId, instance) : undefined) ?? now());
          if ("error" in end) return { error: { classification: "permanent", reason: end.error } };
          const sleep: Sleep = { taskId, until: end.until };
          this.sleeping.add(sleep);
          this.options.onChange?.(taskId);
          try {
            const came = await waitUntil(end.until, ctx?.abortSignal, now);
            return came ? { value: { woke_at: new Date(end.until).toISOString() } } : { error: { classification: "canceled", reason: "the run was stopped while it slept" } };
          } finally {
            this.sleeping.delete(sleep);
            this.options.onChange?.(taskId);
          }
        },
        SLEEP_CAPABILITIES,
        { signature: SLEEP_SIGNATURE },
      ),
    );
    return this;
  }
}
