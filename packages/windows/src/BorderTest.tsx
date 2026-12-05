import { useEffect, useMemo, useState, type JSX } from "react";
import { Text, View } from "react-native";
import type { JsonValue } from "@declarative-ai/json";
import type { MessageEntry, ToolEntry, TranscriptEntry } from "@jaira/ui/transcript";
import { AgentPage, AgentTranscript } from "../../universal/src/components/chat/AgentPage";
import { Paper } from "../../universal/src/components/chat/Paper";

/**
 * A development check of the borders of a conversation as it streams (`%TEMP%\jaira-windows-screen.txt`
 * = `borders`), with no record and no clicking. A background agent puts the rail's trunk down the thread;
 * then the last stretch of work arrives a step at a time — one line, then a summary in its box, then more
 * of it — and an answer after it. When it says "done", every side of the sheet should run whole from its
 * top to its foot, the trunk end with the thread, and the summary's box be only its box.
 *
 * What it was for (2026-12-04): react-native-windows put a child mounted into a view whose ground and
 * border were already drawn among that border's layers (`MountChildComponentView`, in this package's
 * patch), and the next time the border was drawn the child was drawn as its left side. Only a view that
 * keeps its own children shows it: one that forms a stacking context (press or hover handlers, opacity,
 * `collapsable={false}`, ...); any other hands its children to such an ancestor. `borders:min` shows it
 * plainly; this conversation is the case it came from.
 */
const T0 = Date.UTC(2026, 11, 4, 9, 0, 0);
const at = (n: number): number => T0 + n * 1000;
const said = (n: number, text: string, role = "assistant", turn?: number): MessageEntry => ({ kind: "message", role, text, at: at(n), ...(turn !== undefined ? { turn } : {}) }) as MessageEntry;
const step = (n: number, callId: string, name = "Read", extra: Partial<ToolEntry> = {}): ToolEntry =>
  ({ kind: "tool", name, summary: `packages/file-${n}.ts`, callId, args: { file_path: `packages/file-${n}.ts` }, result: "…", ok: true, at: at(n), ...extra }) as ToolEntry;
const launched = [{ type: "text", text: "Async agent launched successfully.\nagentId: a-bg (internal ID - do not mention to user.)" }] as unknown as JsonValue;

/** What is there before the stream: a question, a step with a background agent, an answer. */
const BEFORE: TranscriptEntry[] = [
  said(0, "Tidy the packages.", "user", 0),
  step(1, "r-1"),
  step(1, "bg", "Agent", { sidechain: "bg", args: { description: "the bg agent", prompt: "look into it" }, summary: "the bg agent", result: launched }),
  said(2, "Started a helper; reading on meanwhile.", "assistant", 1),
];

/** What arrives, a piece at a time: the last stretch of work, then its answer. */
const STREAM: TranscriptEntry[] = [step(3, "s-1"), step(4, "s-2", "Grep"), step(5, "s-3", "Bash", { args: { command: "npm test" }, summary: "npm test" }), step(6, "s-4"), step(7, "s-5", "Edit"), said(8, "Done: the packages are tidy.", "assistant", 2)];

/**
 * The least that shows it (`borders:min`): a sheet with a ground and sides that keeps its own children
 * (`collapsable={false}`), whose first child is swapped, once its sides are drawn, for a box, and which
 * then grows so its sides are drawn again. Before the fix the box was moved to the sheet's corner as its
 * left side and the real left side stopped where the sheet had ended; now both stay where they belong.
 */
function MinimalBorders(): JSX.Element {
  const [stage, setStage] = useState(0);
  useEffect(() => {
    if (stage >= 2) return undefined;
    const next = setTimeout(() => setStage((n) => n + 1), 1500);
    return () => clearTimeout(next);
  }, [stage]);
  return (
    <View style={{ flex: 1, backgroundColor: "#F4F4F5", alignItems: "center", paddingTop: 40 }}>
      <Text testID="border-step" style={{ position: "absolute", top: 4, left: 8, color: "#111", fontSize: 12 }}>{stage >= 2 ? "done" : `stage ${stage}`}</Text>
      <View collapsable={false} style={{ width: 600, backgroundColor: "#FFFFFF", borderLeftWidth: 1, borderRightWidth: 1, borderColor: "#A1A1AA", paddingHorizontal: 16, paddingVertical: 8 }}>
        {stage === 0 ? (
          <Text key="line" style={{ color: "#111", fontSize: 13 }}>Read packages/file-1.ts</Text>
        ) : (
          <View key="box" style={{ height: 80, borderWidth: 1, borderColor: "#D4D4D8", borderRadius: 6, backgroundColor: "rgba(0,0,0,0.03)" }} />
        )}
        {stage >= 2 ? <View style={{ height: 120 }} /> : null}
      </View>
    </View>
  );
}

export function BorderTest({ minimal = false }: { minimal?: boolean }): JSX.Element {
  return minimal ? <MinimalBorders /> : <StreamingBorders />;
}

function StreamingBorders(): JSX.Element {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (shown >= STREAM.length) return undefined;
    const next = setTimeout(() => setShown((n) => n + 1), 700);
    return () => clearTimeout(next);
  }, [shown]);
  const entries = useMemo(() => [...BEFORE, ...STREAM.slice(0, shown)], [shown]);
  const done = shown >= STREAM.length;
  return (
    <View style={{ flex: 1 }}>
      <Text testID="border-step" style={{ position: "absolute", top: 4, left: 8, zIndex: 1, color: "#111", fontSize: 12 }}>{done ? "done" : `step ${shown}`}</Text>
      <AgentPage page="border-test" grew={[entries]}>
        {(viewport) => (
          <Paper minHeight={viewport}>
            <AgentTranscript session={null} entries={entries} working={!done} />
          </Paper>
        )}
      </AgentPage>
    </View>
  );
}
