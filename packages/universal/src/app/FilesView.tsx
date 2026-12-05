import { useMemo, type JSX } from "react";
import { View } from "@tamagui/core";
import { lookOf } from "@jaira/ui/appearanceLayer";
import type { FileSurfaceContext } from "@jaira/ui/fileTypes";
import { FOLD, HALVES, PANE, modeOf, paneOf } from "@jaira/ui/uiState";
import { FactsButton, FileAddressBar, FileInspector, FolderInspector } from "../components/files/FileAddressBar";
import { FilePanel } from "../components/files/FilePanel";
import { ArtifactInMain } from "./ArtifactInMain";
import { PanelColumn } from "./PanelColumn";
import { Panes } from "./SplitPane";
import { useShell } from "./shell";
import { definitionReveal, issueReveal, runMode } from "./viewState";

/**
 * What the Files room's surfaces are handed beyond the file itself: the drafts, the renderer choices,
 * the tree, the editors' services and the ways out of the address bar. Not the whole context, hence the
 * cast: what a RUN is read from is `useRunContext`'s (`components/run/runContext.ts`), laid over this
 * wherever a run is drawn, and the sync panel's is added from the store where it is drawn (`surfaces.tsx`).
 */
export function useFileSurfaces(): FileSurfaceContext {
  const { state, actions } = useShell();
  const mode = runMode.use();
  const reveal = issueReveal.use();
  const revealAt = definitionReveal.use();
  const look = useMemo(() => lookOf(state.config), [state.config]);
  const renderers = look.renderers;
  const ui = state.settings.ui;
  const partial: Partial<FileSurfaceContext> = {
    state: state.state,
    config: state.config,
    tree: state.tree,
    executors: state.executors,
    ...(state.selectedProject !== null ? { project: state.selectedProject } : {}),
    selected: state.selected,
    detail: state.detail,
    onSelectTask: actions.select,
    onDrill: actions.selectState,
    trail: state.trail,
    trailState: state.trailState,
    onWalkTo: actions.walkTo,
    onOpenFile: actions.openPath,
    onOpenDir: actions.openDir,
    onOpenProject: () => actions.chooseProject("open"),
    runMode: mode,
    onRunMode: runMode.set,
    readFile: actions.readFile,
    builtInActions: {
      hasProject: state.at !== null,
      onOverride: (stateId, toLayer) => void actions.moveWorkflow({ stateId, layer: "system", to: stateId, toLayer, copy: true }),
      onEditCopy: (stateId, toLayer, text) => void actions.moveWorkflow({ stateId, layer: "system", to: stateId, toLayer, copy: true, draft: text }),
      onEditFileCopy: (path, original) => void actions.editBuiltInFile(path, original),
    },
    drafts: state.drafts,
    onDraft: actions.setDraft,
    // The state editor's (`WorkflowEdit`): its slots, reading and saving the state, which of its tabs is
    // open, and the issue the inspector asked it to show (`viewState.issueReveal`).
    stateSlots: actions.stateSlots,
    readState: actions.readState,
    saveState: actions.saveState,
    editorTab: state.editorTab,
    onEditorTab: actions.setEditorTab,
    ...(reveal !== null ? { revealIssue: reveal } : {}),
    renderers,
    // The editors' (`components/files/CodeEdit.tsx`, `SchemaEdit.tsx`): saving `settings.json`, the
    // schema a document answers to and its check, wrapping, and the field reference's remembered pane.
    onSaveConfig: (layer, doc) => actions.saveConfigFile(layer, doc),
    validateSchema: actions.validateSchema,
    schemaChoice: state.schemaChoice,
    onSchemaChoice: actions.setSchemaChoice,
    detectSchema: actions.detectSchema,
    wrapJson: look.editors.json.wrap,
    onWrapJson: actions.setWrapJson,
    ui: {
      pane: (id, fallback) => ui.panes[id] ?? fallback,
      setPane: actions.setPane,
      open: (id, fallback) => ui.open[id] ?? fallback,
      setOpen: actions.setFold,
    },
    // Following a definition into another file (`CodeEdit.tsx`'s `intel`). The position is kept BEFORE
    // the open, so it is there when that file's editor is made: the pane reads it once, at creation.
    // `openPath`, not a tree node: the compiler answered with a path, and the file may be one the tree
    // does not draw (a `.d.ts` under `node_modules`).
    onOpenDefinition: (at, caret) => {
      definitionReveal.set({ path: at.path, line: caret.line, column: caret.column });
      actions.openPath(at.layer, at.path);
    },
    revealAt,
  };
  return partial as FileSurfaceContext;
}

/** The box the Files room's own view stands in: a row, the file panel and an artifact over it. */
export const FILES_ROOM_BOX = { flexDirection: "row" } as const;

/**
 * The Files room's own view: `FilePanel` — the viewer over the editor, or a folder's listing — and an
 * artifact put over it. What a pane holding the room draws in the Files room.
 */
export function FilesRoom(): JSX.Element {
  const { state, actions } = useShell();
  const ui = state.settings.ui;
  const context = useFileSurfaces();
  return (
    <>
      <FilePanel
        doc={state.doc}
        dir={state.dir}
        busy={state.busy}
        context={context}
        viewerHeight={paneOf(ui, PANE.filesViewer)}
        onViewerHeight={(size) => actions.setPane(PANE.filesViewer, size)}
        half={modeOf(ui, FOLD.filesEditor, HALVES, "half")}
        onHalf={(half) => actions.setMode(FOLD.filesEditor, half)}
        onSave={actions.saveDoc}
      />
      <ArtifactInMain at={state.doc?.path ?? state.dir?.path} />
    </>
  );
}

/**
 * The Files room on a phone: its own view, and the side panel beside it (`PanelColumn`, room-generic:
 * the files room's stack, with the state inspector on it for a state and nothing for a plain file). On a
 * computer the room stands the panes and the panel it shares with Tasks and Chat (`UniversalApp.tsx`).
 */
export function FilesView(): JSX.Element {
  const { state } = useShell();
  return (
    <View flex={1} minWidth={0} minHeight={0} flexDirection="row">
      <Panes view="files" at={state.doc?.path ?? state.dir?.path} roomBox={FILES_ROOM_BOX} room={<FilesRoom />} />
      <PanelColumn />
    </View>
  );
}

/** The file address bar in the title bar (`FileAddressBar`), on the store. */
export function FilesAddress(): JSX.Element | null {
  const { state, actions } = useShell();
  const context = useFileSurfaces();
  return (
    <FileAddressBar
      doc={state.doc}
      dir={state.dir}
      context={context}
      onWalkBack={actions.walkBackTo}
      onInspect={actions.inspectState}
      facts={
        state.stateId === null && (state.doc !== null || state.dir !== null) ? (
          <FactsButton>
            {state.dir !== null ? <FolderInspector layer={state.dir.layer} path={state.dir.path} tree={state.tree} /> : <FileInspector doc={state.doc} />}
          </FactsButton>
        ) : undefined
      }
    />
  );
}
