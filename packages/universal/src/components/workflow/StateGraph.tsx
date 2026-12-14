import { useMemo, useState, type JSX } from "react";
import type { ExecutorInfo, FileTree, StateSlots, ValidateSchemaResult, WorkflowLayer, WorkflowSource } from "@jaira/shared/browser";
import type { UiSurface } from "@jaira/ui/fileTypes";
import { push } from "@jaira/ui/panelStack";
import { slotRowOf } from "@jaira/ui/slotForm";
import type { Attention, Intent } from "@mist-weaver-framework/canvas";
import { Board } from "@mist-weaver-framework/canvas/native";
import { STATE_GRAPH_CAN, focusOf, graphOf, layoutOf, stateGraphScene, type Focus, type GraphNode } from "@mist-weaver-framework/canvas/stateGraph";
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
}): JSX.Element {
  return (
    <TokenScope scope="sg">
      <Graph {...props} />
    </TokenScope>
  );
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
  const layout = useMemo(() => layoutOf(graph), [graph]);
  const showable = onStack !== null;
  const openable = onOpenState !== undefined;
  const scene = useMemo(
    () =>
      stateGraphScene(graph, layout, {
        shows: (node) => showable && node.config !== undefined,
        opens: (node) => openable && node.stateId.length > 0,
      }),
    [graph, layout, showable, openable],
  );
  const attention = useMemo<Attention>(() => ({ ...focusOf(graph, focus), on: focus !== null }), [graph, focus]);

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
  const act = (intent: Intent): void => {
    if (intent.kind === "point") setFocus((intent.ask as Focus | null) ?? null);
    else if (intent.kind === "select") {
      const node = nodeOf(intent.ids[0]);
      if (node !== undefined) show(node);
    } else if (intent.kind === "open") {
      const node = nodeOf(intent.box);
      if (node !== undefined && node.stateId.length > 0) onOpenState?.(node.stateId);
    }
  };

  return <Board scene={scene} attention={attention} can={STATE_GRAPH_CAN} act={act} />;
}
