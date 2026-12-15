import { useMemo, useState, type JSX } from "react";
import { View } from "@tamagui/core";
import { CanvasBoard, StateGraphView } from "@jaira/universal";
import { innerPath, type Intent } from "@mist-weaver-framework/canvas";
import { graphOf, layoutOf, openedInPlace, stateGraphScene, toggledOpen, type RunEvent } from "@mist-weaver-framework/canvas/stateGraph";

/**
 * The framework's board as specimens (decision 0015), each in a pane of a tab's usual size:
 *
 *  - `state-graph` — the workflow editor's graph tab: a state using every part of the format the graph
 *    reads (the fixture the state-graph model's tests read), fitted: the legend, the limits, every box, the
 *    sequence, the moves and their guards.
 *    A child that mounts a state offers "open here", which draws that state (`CHILD_STATE`) inside its box,
 *    whose children offer it in turn. The document is kept here: a line drawn from a value to a slot binds
 *    the slot, and the bindings are listed under the graph.
 *  - `state-graph-run` — the same state with a run on it: a journal of twelve events, the run partway
 *    through. "next" writes the next event, as a live run would, and the scrub goes back over what was.
 *  - `canvas-board` — a canvas and its run (DESIGN §10.2 of the framework): a group holding a variable, a
 *    workflow node holding two drawings with Run, a slot, a drawing no node takes in a transient box, and
 *    edges that bind and that only link. The document and the variables are kept here, so moving, typing,
 *    pinning and wiring change what is drawn. Run goes running, then done; `review.yaml` opens here as a
 *    state graph (`CHILD_STATE`), and a child in it opens in place in turn (`onInner`).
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

/** What any child's state reads as here, for "open here": a small state of its own. */
const CHILD_STATE = {
  inputs: { issue: { schema: { type: "string" } } },
  children: { read: { inputs: { issue: ".inputs.issue" } }, answer: { inputs: { notes: ".children.read.output.notes" } } },
  sequence: ["read", "answer"],
};
const readChildState = async (stateId: string): Promise<never> =>
  ({ stateId, layer: "project", file: `${stateId}.json`, text: JSON.stringify(CHILD_STATE), exists: true }) as never;

/** Every binding the document holds, one line each: what a line drawn on the graph wrote. */
function bindingsOf(text: string): string[] {
  const doc = JSON.parse(text) as { children?: Record<string, { inputs?: Record<string, unknown> }>; outputs?: Record<string, { binding?: unknown }> };
  const lines = Object.entries(doc.children ?? {}).flatMap(([key, child]) => Object.entries(child.inputs ?? {}).map(([name, value]) => `${key}.${name} ← ${JSON.stringify(value)}`));
  for (const [name, out] of Object.entries(doc.outputs ?? {})) if (out.binding !== undefined) lines.push(`output ${name} ← ${JSON.stringify(out.binding)}`);
  return lines;
}

function StateGraphSpecimen(): JSX.Element {
  const [text, setText] = useState(() => JSON.stringify(PLAN, null, 2));
  return (
    <View height={620} flexDirection="column" gap={6}>
      <View flex={1} minHeight={0}>
        <StateGraphView text={text} onText={setText} stateId="feature/plan" onOpenState={() => undefined} readState={readChildState} />
      </View>
      <View flexDirection="row" flexWrap="wrap" gap={12} {...({ "data-bindings": "" } as object)}>
        {bindingsOf(text).map((line) => (
          <span key={line} style={{ font: "11px monospace", opacity: 0.7 }}>
            {line}
          </span>
        ))}
      </View>
    </View>
  );
}

/** A pass through the plan: goals and context done, critique sends it back, goals again, then critique clean. */
const JOURNAL: RunEvent[] = [
  { type: "instance.entered", instanceId: "r", inputs: { issue: "The flaky upload test", depth: 2 } },
  { type: "instance.entered", instanceId: "g1", parentInstanceId: "r", childKey: "goals", inputs: { issue: "The flaky upload test" } },
  { type: "instance.terminated", instanceId: "g1", outcome: "success" },
  { type: "instance.entered", instanceId: "c1", parentInstanceId: "r", childKey: "context", inputs: { goals: ["stable in CI", "under 2s"] } },
  { type: "call.waiting", instanceId: "c1" },
  { type: "call.settled", instanceId: "c1" },
  { type: "instance.terminated", instanceId: "c1", outcome: "success" },
  { type: "instance.entered", instanceId: "k1", parentInstanceId: "r", childKey: "critique", inputs: { plan_doc: { artifact: true, path: "plan.md" }, tone: "strict" } },
  { type: "instance.terminated", instanceId: "k1", outcome: "success" },
  { type: "transition.taken", instanceId: "r", to: "goals" },
  { type: "instance.entered", instanceId: "g2", parentInstanceId: "r", childKey: "goals", inputs: { issue: "The flaky upload test" } },
  { type: "instance.terminated", instanceId: "g2", outcome: "success" },
  { type: "instance.entered", instanceId: "c2", parentInstanceId: "r", childKey: "context", inputs: { goals: ["stable in CI"] } },
  { type: "instance.terminated", instanceId: "c2", outcome: "success" },
  { type: "instance.entered", instanceId: "k2", parentInstanceId: "r", childKey: "critique", inputs: { plan_doc: { artifact: true, path: "plan.md" }, tone: "strict" } },
  { type: "instance.terminated", instanceId: "k2", outcome: "success" },
  { type: "transition.taken", instanceId: "r", to: "terminate.success" },
  { type: "instance.terminated", instanceId: "r", outcome: "success" },
];

function StateGraphRunSpecimen(): JSX.Element {
  const [written, setWritten] = useState(12);
  const run = useMemo(() => ({ instanceId: "r", events: JOURNAL.slice(0, written) }), [written]);
  return (
    <View height={600} flexDirection="column" gap={6}>
      <View flexDirection="row" gap={8} {...({ "data-journal": written } as object)}>
        <button onClick={() => setWritten((n) => Math.min(JOURNAL.length, n + 1))}>next</button>
        <button onClick={() => setWritten(1)}>from the start</button>
        <span>{written} of {JOURNAL.length} events written</span>
      </View>
      <View flex={1} minHeight={0}>
        <StateGraphView text={JSON.stringify(PLAN)} stateId="feature/plan" run={run} />
      </View>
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
    { id: "review", type: "file", file: "flows/review.yaml", x: 820, y: 260, width: 340, height: 240 },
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

/**
 * What `review.yaml` holds, for "open here": `CHILD_STATE`, drawn by the state-graph model, with the
 * children in it that are opened (by their path from the node in) drawn in place in turn.
 */
function reviewInside(opened: ReadonlySet<string>): { scene: ReturnType<typeof stateGraphScene> } {
  const graph = graphOf(CHILD_STATE, "flows/review");
  const inside = openedInPlace(graph, "flows/review", { read: () => CHILD_STATE, opened });
  return { scene: stateGraphScene(graph, layoutOf(graph, { sizeOf: inside.sizeOf }), { shows: () => false, opens: () => false, inPlace: inside.inPlace }) };
}

function CanvasBoardSpecimen(): JSX.Element {
  const [canvas, setCanvas] = useState<unknown>(DESK);
  const [topic, setTopic] = useState<unknown>("Tide pools");
  const [status, setStatus] = useState("idle");
  // The children opened inside `review.yaml`'s inside, by their path from it.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const innerOf = useMemo(() => {
    const inside = reviewInside(opened);
    return (node: { file?: unknown }) => (node.file === "flows/review.yaml" ? inside : undefined);
  }, [opened]);
  const onInner = (_node: unknown, intent: Intent): void => {
    const { path, intent: pressed } = innerPath(intent);
    if (pressed.kind === "action" && pressed.action === "inner") setOpened((was) => toggledOpen(was, [...path, pressed.box]));
  };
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
        onRun={() => {
          setStatus("running");
          setTimeout(() => setStatus("done"), 1500);
        }}
        innerOf={innerOf}
        onInner={onInner}
      />
    </View>
  );
}

export const GRAPH_SPECIMENS = {
  "state-graph": { width: 1100, rn: StateGraphSpecimen },
  "state-graph-run": { width: 1100, rn: StateGraphRunSpecimen },
  "canvas-board": { width: 1200, rn: CanvasBoardSpecimen },
};
