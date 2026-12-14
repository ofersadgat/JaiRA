import { useEffect, useMemo, useRef, useState, type JSX } from "react";
import type { ExecutorInfo, FileTree, StateSlots, ValidateSchemaResult, WorkflowLayer, WorkflowSource } from "@jaira/shared/browser";
import type { UiSurface } from "@jaira/ui/fileTypes";
import { push } from "@jaira/ui/panelStack";
import { slotRowOf } from "@jaira/ui/slotForm";
import { liveChannel, type Answer, type Attention, type Intent, type Scene } from "@mist-weaver-framework/canvas";
import { Board } from "@mist-weaver-framework/canvas/native";
import { STATE_GRAPH_CAN, openedSize, eventsOfInstance, focusOf, followRun, graphOf, layoutOf, runAt, stateGraphScene, type Focus, type GraphNode, type RunEvent, type StateGraph } from "@mist-weaver-framework/canvas/stateGraph";
import { TokenScope } from "@mist-weaver-framework/ui";
import { panelOnStack } from "../panel/panelBridge";
import { Reason } from "./controls";
import { StatePanel } from "./StatePanel";

/**
 * The workflow editor's graph tab: the state's children as boxes, the values between them as wires and
 * its moves as arrows, on the framework's board (`@mist-weaver-framework/canvas/native`, DESIGN §10).
 * What the picture says is the framework's state-graph model (`graphOf`, `layoutOf`, `focusOf`,
 * `stateGraphScene`); this tab is its host: it reads the document, says what a slot's type is called in
 * JaiRA's words, answers pointing with attention, puts a box's configuration in the side panel when it
 * is clicked, and opens a child's state when it is double-clicked. Its tokens are the `sg` scope's.
 */
export function StateGraphView(props: {
  text: string;
  stateId: string;
  declared?: Record<string, StateSlots> | undefined;
  onOpenState?: ((stateId: string) => void) | undefined;
  readState?: ((id: string) => Promise<WorkflowSource | null>) | undefined;
  saveState?: ((source: WorkflowSource, text: string) => void) | undefined;
  tree?: FileTree | null;
  executors?: ExecutorInfo[];
  busy?: boolean;
  validateSchema?: ((schemaId: string, text: string) => Promise<ValidateSchemaResult | null>) | undefined;
  loadStateSlots?: ((stateIds: string[]) => Promise<Record<string, StateSlots> | null>) | undefined;
  wrapJson?: boolean | undefined;
  onWrapJson?: ((wrap: boolean) => void) | undefined;
  ui?: UiSurface | undefined;
  readFile?: ((layer: WorkflowLayer, path: string) => Promise<string | null>) | undefined;
  /** One execution of this state, drawn on it: each child's status, the values it was handed, and a scrub. */
  run?: GraphRun | undefined;
}): JSX.Element {
  return (
    <TokenScope scope="sg">
      <Graph {...props} />
    </TokenScope>
  );
}

/**
 * Which execution of the state to draw, and the journal so far (`task:events`, read by `RunGraph`): every
 * event the task wrote, or only this instance's. `null` while it is being read.
 */
export interface GraphRun {
  instanceId: string;
  events: readonly RunEvent[] | null;
}

/**
 * A run on the graph: the task's journal, narrowed to this instance and its children, folded
 * by the framework's `runAt` into the board's live layer. Scrubbing sends the run as it stood then; events
 * that arrive while following it now pulse the moves they made (`followRun`).
 */
function useRunOnGraph(graph: StateGraph, run: GraphRun | undefined): { live: ReturnType<typeof liveChannel>; act: (intent: Intent) => Answer | null } {
  const live = useMemo(() => liveChannel(), []);
  const [at, setAt] = useState<number | null>(null);
  const seen = useRef<number | null>(null);
  const instanceId = run?.instanceId;
  const journal = run?.events ?? null;
  const events = useMemo(() => (journal === null || instanceId === undefined ? null : eventsOfInstance(journal, instanceId)), [journal, instanceId]);
  useEffect(() => {
    if (events === null || instanceId === undefined) return;
    live.send(runAt(graph, events, at, { root: instanceId }));
    // What arrived since the last read, while following the run as it is now: the moves it made, pulsed.
    const before = seen.current;
    seen.current = events.length;
    if (at !== null || before === null || before >= events.length) return;
    const follow = followRun(graph, { root: instanceId });
    events.forEach((event, i) => {
      const update = follow.push(event);
      if (i >= before && update.pulses !== undefined) live.send({ pulses: update.pulses });
    });
  }, [graph, events, at, instanceId, live]);
  const act = (intent: Intent): Answer | null => {
    if (intent.kind === "scrub") {
      setAt(intent.at);
      return { kind: "done" };
    }
    // Watching a value keeps it shown; the board does that. Setting one, or running to a box, needs a run
    // that can be paused, which the engine does not offer.
    if (intent.kind === "watch") return { kind: "done" };
    return null;
  };
  return { live, act };
}

/**
 * Children whose states are open in place, in their own boxes: which, and the scene each holds once its
 * state is read. One level deep: a box opened inside another draws its children but opens none of them.
 */
function useInPlace(readState: ((id: string) => Promise<WorkflowSource | null>) | undefined): {
  open: ReadonlySet<string>;
  scenes: ReadonlyMap<string, Scene>;
  toggle: (node: GraphNode) => void;
} {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [scenes, setScenes] = useState<ReadonlyMap<string, Scene>>(new Map());
  const toggle = (node: GraphNode): void => {
    const closing = open.has(node.id);
    setOpen((was) => {
      const next = new Set(was);
      if (closing) next.delete(node.id);
      else next.add(node.id);
      return next;
    });
    if (closing || readState === undefined || scenes.has(node.id)) return;
    void readState(node.stateId).then((source) => {
      let doc: unknown = {};
      try {
        doc = JSON.parse(source?.text !== undefined && source.text.length > 0 ? source.text : "{}");
      } catch {
        doc = {};
      }
      const inner = graphOf(doc, node.stateId, {}, { typeOf: slotTypeText });
      const scene = stateGraphScene(inner, layoutOf(inner), { shows: () => false, opens: () => false });
      setScenes((was) => new Map(was).set(node.id, scene));
    });
  };
  return { open, scenes, toggle };
}

/** A slot's type as a port states it, in the slot form's words: the picker's word, a linked type, or the schema as written. */
function slotTypeText(schema: unknown): string {
  const row = slotRowOf("", schema === undefined ? {} : { schema });
  if (row.typeRef !== undefined) return row.typeRef;
  if (row.type === null) return row.schemaText;
  const name = row.type.name === "artifact" && row.type.mediaType !== undefined ? row.type.mediaType : row.type.name;
  return row.type.list ? `${name}[]` : name;
}

function Graph({
  text,
  stateId,
  declared,
  onOpenState,
  readState,
  saveState,
  tree = null,
  executors = [],
  busy = false,
  validateSchema,
  loadStateSlots,
  wrapJson,
  onWrapJson,
  ui,
  readFile,
  run,
}: Parameters<typeof StateGraphView>[0]): JSX.Element {
  const [focus, setFocus] = useState<Focus | null>(null);
  const onStack = panelOnStack.use();

  const parsed = useMemo<{ doc: unknown; error: string | null }>(() => {
    try {
      return { doc: JSON.parse(text.length > 0 ? text : "{}"), error: null };
    } catch (e) {
      return { doc: null, error: (e as Error).message };
    }
  }, [text]);
  const graph = useMemo(() => graphOf(parsed.doc, stateId, declared ?? {}, { typeOf: slotTypeText }), [parsed.doc, stateId, declared]);
  const inPlace = useInPlace(readState);
  const layout = useMemo(
    () =>
      layoutOf(graph, {
        sizeOf: (node) => {
          const inner = inPlace.open.has(node.id) ? inPlace.scenes.get(node.id) : undefined;
          return inner === undefined ? undefined : openedSize(node, inner);
        },
      }),
    [graph, inPlace.open, inPlace.scenes],
  );
  const showable = onStack !== null;
  const openable = onOpenState !== undefined;
  const scene = useMemo(
    () =>
      stateGraphScene(graph, layout, {
        shows: (node) => showable && node.config !== undefined,
        opens: (node) => openable && node.stateId.length > 0,
        inPlace: {
          open: (node) => (readState !== undefined && node.kind === "child" && node.stateId.length > 0 ? inPlace.open.has(node.id) : undefined),
          scene: (node) => {
            const inner = inPlace.scenes.get(node.id);
            return inner === undefined ? undefined : { scene: inner };
          },
        },
      }),
    [graph, layout, showable, openable, readState, inPlace.open, inPlace.scenes],
  );
  const attention = useMemo<Attention>(() => ({ ...focusOf(graph, focus), on: focus !== null }), [graph, focus]);
  const onRun = useRunOnGraph(graph, run);
  const can = useMemo(() => (run === undefined ? STATE_GRAPH_CAN : { ...STATE_GRAPH_CAN, scrub: true, ask: true }), [run]);

  if (parsed.error !== null) return <Reason>This file is not valid JSON ({parsed.error}) — fix it on the JSON tab to see the graph.</Reason>;

  /** Put what a box IS in the side panel: a child's state in the state panel's form, anything else its slice. */
  const show = (node: GraphNode): void => {
    if (onStack === null) return;
    const preview =
      node.stateId.length > 0 && readState !== undefined
        ? {
            title: node.stateId,
            value: node.config,
            node: (
              <StatePanel
                stateId={node.stateId}
                read={readState}
                save={saveState ?? (() => undefined)}
                tree={tree}
                executors={executors}
                busy={busy}
                {...(validateSchema !== undefined ? { validateSchema } : {})}
                {...(loadStateSlots !== undefined ? { loadStateSlots } : {})}
                {...(wrapJson !== undefined ? { wrapJson } : {})}
                onWrapJson={onWrapJson}
                ui={ui}
                {...(readFile !== undefined ? { readFile } : {})}
                onOpenState={onOpenState}
              />
            ),
          }
        : { title: node.title, value: node.config };
    onStack((was) => push(was, { kind: "preview", key: `preview:${preview.title}`, preview }));
  };

  const nodeOf = (id: string | undefined): GraphNode | undefined => graph.nodes.find((node) => node.id === id);
  const act = (intent: Intent): Answer | void => {
    const answered = run === undefined ? null : onRun.act(intent);
    if (answered !== null) return answered;
    if (intent.kind === "point") setFocus((intent.ask as Focus | null) ?? null);
    else if (intent.kind === "select") {
      const node = nodeOf(intent.ids[0]);
      if (node !== undefined) show(node);
    } else if (intent.kind === "action" && intent.action === "inner") {
      const node = nodeOf(intent.box);
      if (node !== undefined) inPlace.toggle(node);
    } else if (intent.kind === "open") {
      const node = nodeOf(intent.box);
      if (node !== undefined && node.stateId.length > 0) onOpenState?.(node.stateId);
    }
  };

  return <Board scene={scene} attention={attention} can={can} act={act} {...(run !== undefined ? { live: onRun.live.source } : {})} />;
}
