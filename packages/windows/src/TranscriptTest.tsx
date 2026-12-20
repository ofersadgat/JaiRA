import { useEffect, useMemo, useState, type JSX, type ReactNode } from "react";
import { Text, View } from "react-native";
import type { JsonValue } from "@declarative-ai/json";
import type { EventEntry, MessageEntry, ToolEntry, TranscriptEntry } from "@jaira/ui/transcript";
import { AgentPage, AgentTranscript } from "../../universal/src/components/chat/AgentPage";
import { Paper } from "../../universal/src/components/chat/Paper";

/**
 * A development check of a long conversation drawn from its end (`chat/earlier.ts`), with no record and
 * no clicking (`%TEMP%\jaira-windows-screen.txt` = `transcript`, `transcript:gate` or `transcript:cut`):
 * 120 blocks, an answer and a step of work by turns, and on the rail the cases that start above what is
 * first drawn —
 *
 *   back      a background agent started near the top that returns near the end
 *   live      one started near the top and still running
 *   cross     one started near the top that the conversation waits for near the end
 *   early     one started and returned near the top: nothing of it is drawn at first
 *   c1, c2    two agents started together and waited for, near the end
 *
 * `gate` asks a gate at a call near the top, and `cut` arms a cut from a message near the top: each must
 * be drawn however far above the end it is. `two` draws it on two sheets, a mark between, as a fork does.
 * `grow` adds an answer every 700 ms, as a reply coming in does: the sheet moves up under a pointer held
 * still, and the buttons a lane brought out under it (`LaneStack`) must stay (2026-12-19).
 * Read through the debugger (`RailOverlay`'s shapes, the transcript's start), not by looking.
 */
export function TranscriptTest({ mode }: { mode: string }): JSX.Element {
  const whole = useMemo(conversation, []);
  const [grown, setGrown] = useState(0);
  useEffect(() => {
    if (mode !== "grow") return undefined;
    const timer = setInterval(() => setGrown((n) => n + 1), 700);
    return () => clearInterval(timer);
  }, [mode]);
  const entries = useMemo(
    () => (grown === 0 ? whole : [...whole, ...Array.from({ length: grown }, (_, i) => said(200 + i, `Still going, ${i + 1}: more of a reply that keeps coming in.`, "assistant", 100 + i))]),
    [whole, grown],
  );
  const half = Math.floor(entries.length / 2);
  const gateAt = useMemo(
    () => (mode === "gate" ? (callId: string): ReactNode | undefined => (callId === "gate-call" ? <Text testID="test-gate">a gate asked at its call</Text> : undefined) : undefined),
    [mode],
  );
  return (
    <View style={{ flex: 1 }}>
      <AgentPage page={`transcript-test:${mode}`} grew={[entries]} {...(gateAt !== undefined ? { gateAt } : {})}>
        {(viewport) =>
          mode === "two" ? (
            // Two sheets on one page, a mark between, as a conversation with a fork draws (`ChatThread`).
            <>
              <Paper minHeight={viewport}>
                <AgentTranscript session={null} entries={entries.slice(0, half)} />
              </Paper>
              <View style={{ width: "100%", maxWidth: 900, alignSelf: "center", paddingVertical: 12 }}>
                <Text testID="test-fork">the fork</Text>
              </View>
              <Paper minHeight={viewport}>
                <AgentTranscript session={null} entries={entries.slice(half)} working />
              </Paper>
            </>
          ) : (
            <Paper minHeight={viewport}>
              <AgentTranscript session={null} entries={entries} working {...(mode === "cut" ? { doomedFrom: 6 } : {})} />
            </Paper>
          )
        }
      </AgentPage>
    </View>
  );
}

const T0 = Date.UTC(2026, 10, 30, 9, 0, 0);
const at = (n: number): number => T0 + n * 60_000;
const said = (n: number, text: string, role = "assistant", turn?: number): MessageEntry => ({ kind: "message", role, text, at: at(n), ...(turn !== undefined ? { turn } : {}) }) as MessageEntry;
const step = (n: number, callId: string, name = "Read", extra: Partial<ToolEntry> = {}): ToolEntry =>
  ({ kind: "tool", name, summary: `packages/file-${n}.ts`, callId, args: { file_path: `packages/file-${n}.ts` }, result: "…", ok: true, at: at(n), ...extra }) as ToolEntry;
const launched = (id: string): JsonValue => [{ type: "text", text: `Async agent launched successfully.\nagentId: ${id} (internal ID - do not mention to user.)` }] as unknown as JsonValue;
const agent = (n: number, call: string, extra: Partial<ToolEntry> = {}): ToolEntry => step(n, call, "Agent", { sidechain: call, args: { description: `the ${call} agent`, prompt: "look into it" }, summary: `the ${call} agent`, ...extra });
const notified = (n: number, call: string): EventEntry => ({ kind: "event", tone: "plain", text: "system: task_notification", at: at(n), detail: { type: "system", subtype: "task_notification", tool_use_id: call, status: "completed" } }) as EventEntry;

/** 120 blocks: a person's message, then a step of work and an answer by turns, with the agents above. */
function conversation(): TranscriptEntry[] {
  const out: TranscriptEntry[] = [said(0, "Look through the packages and tidy what you find.", "user", 0)];
  for (let k = 1; k < 60; k++) {
    const n = k * 2;
    const work: TranscriptEntry[] = [step(n, `read-${k}`)];
    if (k === 2) work.push(agent(n, "early", { result: launched("a-early") }));
    if (k === 3) work.push(agent(n, "back", { result: launched("a-back") }));
    if (k === 4) work.push(step(n, "gate-call", "publish"));
    if (k === 5) work.push(agent(n, "live", { result: launched("a-live") }));
    if (k === 7) work.push(agent(n, "cross", { result: launched("a-cross") }));
    if (k === 9) work.push(notified(n, "early"));
    if (k === 55) work.push(notified(n, "back"));
    if (k === 57) work.push(step(n, "wait-cross", "TaskOutput", { args: { task_id: "a-cross", block: true } }));
    out.push(...work);
    if (k === 58) {
      out.push(said(n, "Splitting the rest in two."));
      out.push(agent(n + 1, "c1", { result: "c1 is done" }), agent(n + 1, "c2", { result: "c2 is done" }));
    }
    out.push(said(n + 1, `Step ${k}: read packages/file-${n}.ts and noted what it holds.`, "assistant", k));
  }
  return out;
}
