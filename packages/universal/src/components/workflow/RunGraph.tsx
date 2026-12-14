import { View } from "@tamagui/core";
import { useEffect, useMemo, useState, type JSX } from "react";
import type { EffectiveState, StateSlots } from "@jaira/shared/browser";
import { invoke } from "@jaira/ui/store";
import { useView } from "@jaira/ui/useView";
import { graphOf, type RunEvent } from "@mist-weaver-framework/canvas/stateGraph";
import { Reason } from "./controls";
import { StateGraphView } from "./StateGraph";

/** The states a document's children mount, resolved as the graph resolves them: whose declared slots to read. */
function childStates(text: string, stateId: string): string[] {
  try {
    return [...new Set(graphOf(JSON.parse(text), stateId).nodes.flatMap((node) => (node.stateId.length > 0 ? [node.stateId] : [])))];
  } catch {
    return [];
  }
}

/**
 * One step of a task, drawn as its state's graph with the run on it (the step card's "graph"): the
 * document that ran (`state:effective` for this instance), what its children declare (`state:slots`), and
 * the journal folded onto the board by `StateGraphView`'s run. Read-only: the step has already been
 * configured, and this is where it went.
 */
export function RunGraph({ taskId, instanceId, stateId, project }: { taskId: string; instanceId: string; stateId: string; project?: string | undefined }): JSX.Element {
  const [found, setFound] = useState<{ state: EffectiveState | null; declared: Record<string, StateSlots> } | undefined>(undefined);
  useEffect(() => {
    let current = true;
    const where = project !== undefined ? { project } : {};
    void (async () => {
      const state = await invoke("state:effective", { stateId, taskId, instanceId, ...where }).catch(() => null);
      const text = state?.source?.text ?? "";
      const ids = childStates(text, stateId);
      const declared = ids.length > 0 ? await invoke("state:slots", { stateIds: ids, ...where }).catch(() => ({})) : {};
      if (current) setFound({ state, declared });
    })();
    return () => {
      current = false;
    };
  }, [taskId, instanceId, stateId, project]);
  // Held as a view: the cache reads a view that names a task again whenever that task changes, so the
  // graph follows the run while it goes.
  const request = useMemo(() => ({ taskId, ...(project !== undefined ? { project } : {}) }), [taskId, project]);
  const rows = useView("task:events", request).value;
  const run = useMemo(() => ({ instanceId, events: rows === undefined ? null : rows.map((row) => row.event as RunEvent) }), [instanceId, rows]);

  if (found === undefined) return <Reason>Reading the state…</Reason>;
  const text = found.state?.source?.text ?? "";
  if (text.length === 0) return <Reason>The state this step ran is not in the workflow any more, so there is no graph to draw it on.</Reason>;
  return (
    <View flex={1} minHeight={0} flexDirection="column" gap={6}>
      {found.state?.from === "moved" ? <Reason>The workflow has changed since this ran: the graph is the state as it is now.</Reason> : null}
      <View flex={1} minHeight={0}>
        <StateGraphView text={text} stateId={stateId} declared={found.declared} run={run} />
      </View>
    </View>
  );
}
