import type { JSX } from "react";
import type { ExecutorInfo, FileTree, StateSlots, ValidateSchemaResult, WorkflowLayer, WorkflowSource } from "@jaira/shared/browser";
import type { UiSurface } from "@jaira/ui/fileTypes";
import { push } from "@jaira/ui/panelStack";
import { slotRowOf } from "@jaira/ui/slotForm";
import { StateGraphBoard, type StateGraphRun } from "@mist-weaver-framework/canvas/native";
import type { GraphNode } from "@mist-weaver-framework/canvas/stateGraph";
import { panelOnStack } from "../panel/panelBridge";
import { Reason } from "./controls";
import { StatePanel } from "./StatePanel";

/**
 * The workflow editor's graph tab: the state's children as boxes, the values between them as wires and
 * its moves as arrows, on the framework's board. The framework's `StateGraphBoard` is the state-graph
 * model's host (DESIGN §10): it builds, lays out and draws the graph, opens children in place, lights
 * what is pointed at, binds a slot when a line is drawn to it and folds a run onto the live layer. This
 * tab gives it JaiRA's parts: what a slot's type is called (the slot form's words), a box's configuration
 * in the side panel when it is clicked, and a child's state opened when it is double-clicked. Given
 * `onText`, the document a binding writes comes back through it.
 */
export function StateGraphView(props: {
  text: string;
  stateId: string;
  /** Write the state document: the tab that holds its text. Ports are connected only with it. */
  onText?: ((text: string) => void) | undefined;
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
  const { text, stateId, onText, declared, onOpenState, readState, saveState, tree = null, executors = [], busy = false, validateSchema, loadStateSlots, wrapJson, onWrapJson, ui, readFile, run } = props;
  const onStack = panelOnStack.use();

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

  return (
    <StateGraphBoard
      text={text}
      stateId={stateId}
      onText={onText}
      declared={declared}
      typeOf={slotTypeText}
      readState={readState === undefined ? undefined : (id) => readState(id).then(documentOf)}
      onSelect={onStack === null ? undefined : show}
      onOpen={onOpenState === undefined ? undefined : (node) => onOpenState(node.stateId)}
      run={run}
      invalid={(message) => <Reason>This file is not valid JSON ({message}) — fix it on the JSON tab to see the graph.</Reason>}
    />
  );
}

/**
 * Which execution of the state to draw, and the journal so far (`task:events`, read by `RunGraph`): every
 * event the task wrote, or only this instance's. `null` while it is being read.
 */
export type GraphRun = StateGraphRun;

/** A state read for opening it in place: its document, or nothing when it is not there or not JSON. */
function documentOf(source: WorkflowSource | null): unknown {
  try {
    return JSON.parse(source?.text !== undefined && source.text.length > 0 ? source.text : "{}");
  } catch {
    return {};
  }
}

/** A slot's type as a port states it, in the slot form's words: the picker's word, a linked type, or the schema as written. */
function slotTypeText(schema: unknown): string {
  const row = slotRowOf("", schema === undefined ? {} : { schema });
  if (row.typeRef !== undefined) return row.typeRef;
  if (row.type === null) return row.schemaText;
  const name = row.type.name === "artifact" && row.type.mediaType !== undefined ? row.type.mediaType : row.type.name;
  return row.type.list ? `${name}[]` : name;
}
