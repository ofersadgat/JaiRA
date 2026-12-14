import { useState, type JSX } from "react";
import { View } from "@tamagui/core";
import { CanvasBoard, StateGraphView } from "@jaira/universal";

/**
 * The framework's board as specimens (decision 0015), each in a pane of a tab's usual size:
 *
 *  - `state-graph` — the workflow editor's graph tab: a state using every part of the format the graph
 *    reads (the fixture the state-graph model's tests read), fitted: the legend, the limits, every box, the
 *    sequence, the moves and their guards.
 *  - `canvas-board` — a canvas and its run (DESIGN §10.2 of the framework): a group holding a variable, a
 *    workflow node holding two drawings with Run, a slot, a drawing no node takes in a transient box, and
 *    edges that bind and that only link. The document and the variables are kept here, so moving, typing,
 *    pinning and wiring change what is drawn.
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

const DESK = {
  nodes: [
    { id: "inputs", type: "group", label: "Inputs", x: 0, y: 0, width: 300, height: 260 },
    { id: "topic", type: "text", name: "topic", role: "input", text: "", x: 20, y: 30, width: 260, height: 90 },
    { id: "tone", type: "text", text: "Keep it short.", x: 20, y: 140, width: 260, height: 90 },
    { id: "sum", type: "file", file: "flows/summarize.yaml", x: 400, y: 40, width: 320, height: 220 },
    { id: "side", type: "text", text: "", slot: "notes", x: 820, y: 40, width: 280, height: 160 },
    { id: "idea", type: "text", text: "A thought, linked to the summary.", x: 400, y: 340, width: 260, height: 80 },
  ],
  edges: [
    { id: "e1", fromNode: "topic", toNode: "sum", toPort: "text" },
    { id: "e2", fromNode: "idea", toNode: "sum", label: "see" },
  ],
};

const DRAWINGS = [
  { id: "d1", nodeId: "sum", title: "outline" },
  { id: "d2", nodeId: "sum", title: "summary" },
  { id: "d3", slot: "notes", title: "notes" },
  { id: "d4", title: "a chart" },
];

function CanvasBoardSpecimen(): JSX.Element {
  const [canvas, setCanvas] = useState<unknown>(DESK);
  const [topic, setTopic] = useState<unknown>("Tide pools");
  const [status, setStatus] = useState("idle");
  return (
    <View height={620} flexDirection="column">
      <CanvasBoard
        canvas={canvas}
        assign={(_prop, value) => setCanvas(value)}
        variables={{ topic: { value: topic, owner: "workflow" } }}
        assignVariable={(_name, value) => setTopic(value)}
        drawings={DRAWINGS}
        isWorkflowFile={(path) => path.endsWith(".yaml")}
        inputsOf={() => [{ name: "text" }, { name: "length", type: "number" }]}
        outputsOf={() => ["summary"]}
        statusOf={() => status}
        onRun={() => setStatus("running")}
      />
    </View>
  );
}

export const GRAPH_SPECIMENS = {
  "state-graph": { width: 1100, rn: StateGraphSpecimen },
  "canvas-board": { width: 1200, rn: CanvasBoardSpecimen },
};
