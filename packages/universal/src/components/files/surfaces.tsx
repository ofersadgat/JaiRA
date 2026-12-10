import { useMemo, useState, type JSX, type ReactNode } from "react";
import { View } from "@tamagui/core";
import { delimiterOf, mimeOfPath, parseDelimited, parseStructured, parseUnifiedDiff, schemaById, type StructuredFormat, type WorkflowSource, type WritableLayer } from "@jaira/shared/browser";
import { patchSidesMore, patchSidesOf, schemaFormatOf, useSchemaChoice } from "@jaira/ui/fileEditModel";
import type { Schema } from "@jaira/ui/schemaForm/types";
import { ReadOnlyContext } from "@jaira/ui/reading";
import { ToolsFieldProvider, useToolsFieldRead } from "@jaira/ui/toolsFieldModel";
import { docKey, useDraftBox } from "@jaira/ui/drafts";
import { syncSurfaceOf } from "@jaira/ui/syncState";
import { registerSurfaceTable, newSurfaceRegistry, type SurfaceKey } from "@jaira/ui/fileSurfaceTable";
import { isReading, type FileSurface, type FileSurfaceProps } from "@jaira/ui/fileTypes";
import { Island } from "../../islands";
import { Txt } from "@mist-weaver-framework/ui";
import { useTokens } from "@mist-weaver-framework/ui";
import { Markdown } from "../Markdown";
import { LinkRootContext } from "../links/links";
import { DataView } from "./DataView";
import { LeafPanel } from "./LeafPanel";
import { WorkflowSyncPanel } from "./SyncPanel";
import { CodeSourceView, ConfigEdit, TextEdit } from "./CodeEdit";
import { JsonEdit } from "./SchemaEdit";
import { EditorActions, EditorActionsRow, FileEdit, ReadingNote, Sub } from "./EditorActions";
import { IslandBand, useEditorAppearance } from "./CodeEdit";
import { ValueView } from "../panel/ValueView";
import { PatchView, TableView } from "../panel/ValueReadings";
import { SchemaForm } from "../form/SchemaForm";
import { ReadingForm } from "../form/Field";
import { CompositeView } from "../run/RunView";
import { useRunContext } from "../run/runContext";
import { WorkflowEditor } from "../workflow/WorkflowEditor";
import { useShell } from "../../app/shell";

/**
 * The file surfaces: what draws each half of the Files panel. Which renderers a type has, and in what
 * order, is the table's (`fileSurfaceTable.ts`), which names a surface by a key; these are the
 * components behind the keys. Viewers are native; an EDITOR (CodeMirror, Monaco) is an island. Every
 * key has a surface here (`COPIED`'s type holds it to that).
 */

/** An empty note: --dim, 8 above and below, and a paragraph's margins (1em of the body's 13). */
function Empty({ children }: { children: ReactNode }): JSX.Element {
  const t = useTokens();
  return (
    <Txt spec={{ voice: "app", scale: 13 / 12.5, color: "dim" }} paddingVertical={8} marginVertical={t.scaled("size-app", 13 / 12.5) as number}>
      {children}
    </Txt>
  );
}

/** `MarkdownView`: the file, rendered (`Markdown`) in the upper half. */
function MarkdownView({ doc }: FileSurfaceProps): JSX.Element {
  if (doc.text.trim().length === 0) return <Empty>This file is empty.</Empty>;
  // Its links are relative to its own folder, as a project file's path is to the checkout (`MarkdownLink`).
  const folder = doc.layer === "project" && doc.path.includes("/") ? doc.path.slice(0, doc.path.lastIndexOf("/")) : "";
  return (
    <LinkRootContext.Provider value={{ project: doc.project, base: folder }}>
      <Markdown text={doc.text} softbreak="space" />
    </LinkRootContext.Provider>
  );
}

/** A parse failure, said: --tint-bad ground, --bad, app 11/12.5, radius --control-radius, padding 7 9. */
function Notice({ children }: { children: ReactNode }): JSX.Element {
  const t = useTokens();
  return (
    <View backgroundColor={t.v("tint-bad") as never} borderRadius={t.v("control-radius") as never} paddingVertical={7} paddingHorizontal={9}>
      <Txt spec={{ voice: "app", scale: 11 / 12.5, color: "bad" }}>{children}</Txt>
    </View>
  );
}

/** `StructuredView`: a JSON or YAML document parsed by the one parse (`parseStructured`), as its tree. */
function StructuredView({ text, format }: { text: string; format: StructuredFormat }): JSX.Element {
  if (text.trim().length === 0) return <Empty>This file is empty.</Empty>;
  const parsed = parseStructured(text, format);
  if (!parsed.ok) {
    return (
      <Notice>
        does not parse: {parsed.message}
        {parsed.spot !== undefined ? ` (line ${parsed.spot.line}, column ${parsed.spot.column})` : ""}
      </Notice>
    );
  }
  return <DataView value={parsed.value} />;
}
const JsonView = ({ doc }: FileSurfaceProps): JSX.Element => <StructuredView text={doc.text} format="json" />;
const YamlView = ({ doc }: FileSurfaceProps): JSX.Element => <StructuredView text={doc.text} format="yaml" />;

/** `ConfigEffectiveView`: both configuration layers merged (a column, gap 6, padding 2 2 10). */
function ConfigEffectiveView({ context }: FileSurfaceProps): JSX.Element {
  if (context.config === null) return <Empty>Open a project to see the effective configuration.</Empty>;
  return (
    <View flexDirection="column" gap={6} paddingTop={2} paddingHorizontal={2} paddingBottom={10}>
      <Txt spec={{ voice: "app", scale: 11 / 12.5, color: "dim" }}>shared config with this project&apos;s laid over it</Txt>
      <DataView value={context.config.effective} />
    </View>
  );
}

// Save and Revert, the reading note and the box (`FileEdit`) are `EditorActions.tsx`'s, shared by every editor.
export { EditorActions } from "./EditorActions";

/**
 * `MarkdownFileEdit`: markdown, edited in the live preview — CodeMirror, an island (`MarkdownEditor`),
 * in a column, gap 8: the editor takes the rest, at least 200 tall, and scrolls inside itself; under
 * it the draft box's Save and Revert, as every text editor has.
 */
function MarkdownFileEdit({ doc, busy, onSave, context }: FileSurfaceProps): JSX.Element {
  const draft = useDraftBox(context.drafts, context.onDraft, docKey(doc.layer, doc.path), doc.text);
  const reading = isReading(context);
  const appearance = useEditorAppearance();
  const [height, setHeight] = useState(0);
  return (
    <View flexDirection="column" flexGrow={1} flexShrink={1} flexBasis="auto" gap={8} minHeight={0}>
      <View flexGrow={1} flexShrink={1} flexBasis="auto" minHeight={200} onLayout={(e) => setHeight(Math.round(e.nativeEvent.layout.height))}>
        {height > 0 ? (
          <Island
            component="markdownEditor"
            // The document's own type, for the palette chosen per type and view: a workflow description
            // is a type of its own, and is not read under plain markdown's key.
            props={{ text: reading ? doc.text : draft.text, readOnly: reading, mime: doc.mime }}
            appearance={appearance}
            height={height}
            onEvent={(name, value) => {
              if (name === "change" && !reading) draft.set(String(value));
            }}
          />
        ) : null}
      </View>
      {reading ? (
        <ReadingNote />
      ) : (
        <EditorActions dirty={draft.dirty || !doc.exists} busy={busy} onSave={() => onSave(draft.text)} onRevert={draft.revert}>
          {doc.exists ? null : <Sub>new file — saving creates it</Sub>}
        </EditorActions>
      )}
    </View>
  );
}

/**
 * `WorkflowRunView`: what a state file IS DOING — its board, or its tasks and their conversation
 * (`CompositeView`, `components/run/RunView.tsx`), exactly what the Tasks room shows for the same
 * state. The run it reads comes from the store (`useRunContext`), over the room's context. A leaf has
 * no board: its own panel, its tasks and what they said (`LeafPanel.tsx`).
 */
function WorkflowRunView(props: FileSurfaceProps): JSX.Element {
  const context = { ...props.context, ...useRunContext() };
  const { state } = context;
  if (state === null) return <Empty>This file does not resolve to a state.</Empty>;
  if (state.board === null) return <LeafPanel context={context} />;
  return <CompositeView {...props} context={context} state={state} />;
}

/**
 * `WorkflowEdit`: the authoring form for a state file — the workflow editor
 * (`components/workflow/WorkflowEditor.tsx`) over the document, saved through the channel that lints it.
 * What the room's context does not carry yet (the children's slots, reading and writing another state,
 * the tab each file was left on) is read from the store (`useShell`).
 */
function WorkflowEdit({ doc, busy, onSave, context }: FileSurfaceProps): JSX.Element {
  const { state, actions } = useShell();
  // The Tools field's permission sets and tools, read here for the form under it.
  const toolsFieldData = useToolsFieldRead(state.at, state.tree);
  const key = docKey(doc.layer, doc.path);
  const reading = isReading(context);
  if (doc.stateId === undefined) return <Empty>This file does not name a state.</Empty>;
  const source: WorkflowSource = {
    stateId: doc.stateId,
    layer: doc.layer,
    file: doc.file,
    text: doc.text,
    exists: doc.exists,
    ...(doc.builtIn !== undefined ? { builtIn: doc.builtIn } : {}),
  };
  const editorTab = context.editorTab ?? state.editorTab;
  const onEditorTab = context.onEditorTab ?? actions.setEditorTab;
  const readState = context.readState ?? actions.readState;
  const saveState = context.saveState ?? actions.saveState;
  const form = (
    <WorkflowEditor
      source={source}
      tree={context.tree}
      executors={context.executors}
      busy={busy}
      validateSchema={context.validateSchema}
      loadStateSlots={context.stateSlots ?? actions.stateSlots}
      {...(context.wrapJson !== undefined ? { wrapJson: context.wrapJson } : {})}
      onWrapJson={context.onWrapJson}
      ui={context.ui}
      issues={context.state?.issues ?? []}
      reveal={context.revealIssue ?? null}
      draft={context.drafts?.[key] ?? null}
      {...(context.onDraft ? { onDraft: (text: string | null) => context.onDraft?.(key, text) } : {})}
      tab={editorTab?.[key] ?? "form"}
      onTab={(next) => onEditorTab(key, next)}
      onOpenState={context.onDrill}
      readState={readState}
      saveState={saveState}
      {...(context.readFile !== undefined ? { readFile: context.readFile } : {})}
      {...(context.builtInActions !== undefined
        ? {
            layerActions: {
              hasProject: context.builtInActions.hasProject,
              onOverride: (toLayer) => context.builtInActions?.onOverride(source.stateId, toLayer),
              ...(context.builtInActions.onEditCopy !== undefined ? { onEditCopy: (toLayer: WritableLayer, text: () => string) => context.builtInActions?.onEditCopy?.(source.stateId, toLayer, text) } : {}),
            },
          }
        : {})}
      onSave={(_stateId, _layer, text) => onSave(text)}
    />
  );
  return <ToolsFieldProvider value={toolsFieldData}>{reading ? <ReadOnlyContext.Provider value={true}>{form}</ReadOnlyContext.Provider> : form}</ToolsFieldProvider>;
}

/**
 * `RenderedFileView`: an HTML page or an SVG drawing, rendered — the value view, typed by its path
 * (`mimeOfPath`, the classifier the tree's row used).
 */
export function RenderedFileView({ doc }: FileSurfaceProps): JSX.Element {
  return <ValueView value={doc.text} hint={{ mime: mimeOfPath(doc.path) }} />;
}

/**
 * `PatchSideBySide`: a patch as the two revisions it is between, in the panes a review uses — the diff
 * island (Monaco's, side by side) in a band at least 200 tall, and the file it compares in the pinned
 * row under it (`EditorActionsRow`). The fold is `fileEditModel.ts`'s.
 */
export function PatchSideBySide({ doc }: FileSurfaceProps): JSX.Element {
  const files = useMemo(() => parseUnifiedDiff(doc.text), [doc.text]);
  const sides = useMemo(() => patchSidesOf(files), [files]);
  if (doc.text.trim().length === 0) return <Empty>This file is empty.</Empty>;
  if (sides === null) return <Notice>not a unified diff — the editor below has the text</Notice>;
  return (
    <FileEdit>
      <IslandBand min={200}>
        {(height) => (
          <Island component="diff" height={height} props={{ original: sides.before, modified: sides.after, mime: mimeOfPath(sides.file.path), file: sides.file.path, readOnly: true, sideBySide: true }} />
        )}
      </IslandBand>
      <EditorActionsRow>
        <Sub>
          {sides.file.path}
          {patchSidesMore(files)}
        </Sub>
      </EditorActionsRow>
    </FileEdit>
  );
}

/**
 * `PatchFileSurface`: a `.patch` or `.diff` as the change it describes — the value view's patch reading
 * (`PatchView`), the one the transcript draws, over the one parse (`parseUnifiedDiff`).
 */
export function PatchFileSurface({ doc }: FileSurfaceProps): JSX.Element {
  const files = useMemo(() => parseUnifiedDiff(doc.text), [doc.text]);
  if (doc.text.trim().length === 0) return <Empty>This file is empty.</Empty>;
  if (files.length === 0) return <Notice>not a unified diff — the editor below has the text</Notice>;
  return <PatchView files={files} />;
}

/**
 * `DelimitedView`: a CSV or TSV file as a table — the value view's table reading (`TableView`), over
 * the one parse (`parseDelimited`, its delimiter by the file's type).
 */
export function DelimitedView({ doc }: FileSurfaceProps): JSX.Element {
  const mime = mimeOfPath(doc.path);
  const rows = useMemo(() => parseDelimited(doc.text, delimiterOf(mime)), [doc.text, mime]);
  if (doc.text.trim().length === 0) return <Empty>This file is empty.</Empty>;
  return <TableView rows={rows} />;
}

/**
 * `JsonFormView`: a JSON or YAML document as the fields its schema declares — a READING, not an editor
 * (`disabled`, `reading`, and nothing "set here"), in a file's `ReadingForm` (padding 8 10, the paths
 * hidden, a nested block's fields stacked, the controls without their boxes). Which schema is
 * `useSchemaChoice`'s, shared with the editor below it.
 */
export function JsonFormView({ doc, context }: FileSurfaceProps): JSX.Element {
  const chosen = useSchemaChoice(doc, context);
  const entry = chosen === undefined || chosen === "" ? undefined : schemaById(chosen);
  if (doc.text.trim().length === 0) return <Empty>This file is empty.</Empty>;
  const parsed = parseStructured(doc.text, schemaFormatOf(doc));
  if (!parsed.ok) {
    return (
      <Notice>
        does not parse: {parsed.message}
        {parsed.spot !== undefined ? ` (line ${parsed.spot.line}, column ${parsed.spot.column})` : ""}
      </Notice>
    );
  }
  if (entry === undefined) {
    return <Empty>No schema for this document, so there are no fields to draw. Choose one in the editor’s Schema picker, or read it as Data.</Empty>;
  }
  return (
    <ReadingForm file>
      <SchemaForm schema={entry.document as Schema} value={parsed.value} onChange={() => undefined} ctx={{ path: "", disabled: true, reading: true, isSet: () => false }} />
    </ReadingForm>
  );
}

/**
 * `WorkflowSyncPanel` as the table registers it: over the description rendered. The room's context does
 * not carry the sync bag yet, so it is built from the store (`syncSurfaceOf`) — only then, so a host
 * that hands one (a specimen) needs no shell.
 */
export function SyncSurface(props: FileSurfaceProps): JSX.Element {
  const preview = <MarkdownView {...props} />;
  if (props.context.sync !== undefined) return <WorkflowSyncPanel {...props} preview={preview} />;
  return <SyncFromStore {...props} preview={preview} />;
}
function SyncFromStore(props: FileSurfaceProps & { preview: ReactNode }): JSX.Element {
  const { state, actions } = useShell();
  return <WorkflowSyncPanel {...props} context={{ ...props.context, sync: syncSurfaceOf(state.sync, actions) }} />;
}

/** The surfaces there are, by the table's key. */
const COPIED: Record<SurfaceKey, FileSurface> = {
  MarkdownView,
  MarkdownFileEdit,
  JsonView,
  JsonFormView,
  YamlView,
  ConfigEffectiveView,
  WorkflowRunView,
  WorkflowEdit,
  TextEdit,
  CodeSourceView,
  ConfigEdit,
  JsonEdit,
  RenderedFileView,
  PatchSideBySide,
  PatchFileSurface,
  DelimitedView,
  // A workflow description: the sync bar, over the report or over the description rendered.
  WorkflowSyncPanel: SyncSurface,
};

/** The table, registered with these surfaces. */
export const SURFACES = registerSurfaceTable(COPIED, newSurfaceRegistry());
