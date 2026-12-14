import type { JSX } from "react";
import { View } from "@tamagui/core";
import { StateGraphView } from "@jaira/universal";

/**
 * The workflow editor's graph tab as a specimen (decision 0015): a state using every part of the format
 * the graph reads (the fixture the state-graph model's tests read), drawn on the framework's board
 * (`@mist-weaver-framework/canvas/native`) in a pane of the tab's usual size.
 *
 *  - `state-graph` — fitted: the legend, the limits, every box, the sequence, the moves and their guards.
 */
const PLAN = {
  label: "Planning",
  inputs: { issue: { schema: { type: "string" } }, depth: { schema: { type: "integer" }, default: 2 } },
  outputs: { plan_doc: { binding: ".children.context.output.plan_doc" } },
  children: {
    goals: { inputs: { issue: ".inputs.issue" } },
    context: { inputs: { goals: ".children.goals.output.goals" }, async: true },
    critique: {
      inputs: { plan_doc: ".children.context.output.plan_doc", tone: { text: "strict" } },
      transitions: [
        { to: "terminate.success", when: ".children.critique.output.outcome === 'clean'" },
        { to: "goals" },
      ],
    },
    escalate: { state: "$/lib/escalate" },
  },
  sequence: ["goals", "context", "critique"],
  transitions: [{ to: "terminate.error", when: ".run.iteration >= .limits.max_iterations" }],
  limits: { max_iterations: 3, timeout: 600 },
};

function StateGraphSpecimen(): JSX.Element {
  return (
    <View height={560} flexDirection="column">
      <StateGraphView text={JSON.stringify(PLAN)} stateId="feature/plan" onOpenState={() => undefined} />
    </View>
  );
}

export const GRAPH_SPECIMENS = {
  "state-graph": { width: 1100, rn: StateGraphSpecimen },
};

