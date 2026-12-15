import { createContext, useContext, useMemo, useState, type JSX, type ReactNode } from "react";
import { useViewCarry } from "../viewCarry";

/** Inside a value view's body: a value view there is part of another, and takes no carried choice. */
const InsideValueContext = createContext(false);
import { Platform, ScrollView, TextInput, type GestureResponderEvent, type LayoutChangeEvent } from "react-native";
import { Text, View, isWeb } from "@tamagui/core";
import {
  artifactOf,
  changesOf,
  delimiterOf,
  mediaKindOf,
  mediaSrcOf,
  mimeOfFenceLang,
  parseStructured,
  parseUnifiedDiff,
  renderersFor,
  structuredFormatOf,
  viewsFor,
  type ParsedStructure,
  type PatchFile,
  type RendererId,
  type ServedArtifact,
  type ViewHint,
  type ViewId,
} from "@jaira/shared/browser";
import { editorLook } from "@jaira/ui/editorLook";
import { highlightJson, type HighlightLine, type Token } from "@jaira/ui/jsonHighlight";
import { foldRows, foldingOf, initialFold, stepped, type FoldRow, type FoldState, type FoldStates, type FoldUnit, type JsonFolding } from "@jaira/ui/jsonFold";
import { RUN_CHARS, RUN_LINES, runsOf } from "@jaira/ui/textRuns";
import { textRendererFor, useRenderChoice } from "@jaira/ui/renderChoice";
import { useArtifactFrame } from "@jaira/ui/artifactFrame";
import type { Schema } from "@jaira/ui/schemaForm/types";
import { RENDERER_META, VIEW_META, base64Of, fileNameOf, hintText, schemaDescriber } from "@jaira/ui/valueViewMeta";
import { invoke } from "@jaira/ui/store";
import { useValuePanel } from "@jaira/ui/valuePanel";
import { ContextMenu, MENU_WIDTH, type MenuAt } from "../Menu";
import { ENTER_KEEPS_FOCUS, Press, Txt, edge, font, lengthToken, textFont, viewScrollbarProps } from "@mist-weaver-framework/ui";
import { Island } from "../../islands";
import { useTokens, type Tokens } from "@mist-weaver-framework/ui";
import { DataView } from "../files/DataView";
import { ReadingForm } from "../form/Field";
import { SchemaForm } from "../form/SchemaForm";
import { FenceLineContext, Markdown, registerFenceRenderer } from "../Markdown";
import { LongText } from "../LongText";
import { Virtual } from "@mist-weaver-framework/ui";
import { usePhone } from "../../app/phone";
import { Icon } from "./Icon";
import { ClipMore, useClip } from "./ClipMore";
import { ChangesView, EmptyNote, Media, PatchView, Scroll, TableView, type ChangeOutcome } from "./ValueReadings";

/** A change over a markdown document, in the shape the markdown editor takes (`markdownEditorTypes.ts`'s `MarkdownDiff`). */
export interface MarkdownDiff {
  before: string;
  after: string;
  hunks: readonly { start: number; end: number; text: string }[];
}

/**
 * The one value view: a value in the best view that applies, the others a press away. Which views apply
 * is `viewsFor` (`shared/valueViews.ts`); this draws them. It is also what a fenced block in markdown
 * draws (registered at the foot of this file). How it looks:
 *
 *   the head         row, centred, gap 6, 3 under; inline (a fence), lifted into the block's top-right
 *                    corner (3 3), the toggle and ⋯ on --panel at 88%
 *   the label        app 10/12.5, upper, 0.07em, --tok-hint
 *   the toggle       a 1px --line box, radius 6, clipped; its buttons padding 1 7, a --line between,
 *                    app 10.5/12.5 --tok-hint (hover --text on --fill-ghost-hover; on: --text on
 *                    --fill-ghost-selected, 600)
 *   a view's ▾       the ▾ of a view with a second renderer: no rule before it, padding 1 4 1 1,
 *                    app 8/12.5, line 1 (and on as its view is)
 *   the ⋯ button     22 wide, padding 1 0 4, a transparent 1px edge, radius 6, app 12/12.5, line 1,
 *                    --tok-hint (hover: --line edge, --panel-2, --text)
 *   the source       data 11.5/12, line 1.55, --dim, pre-wrap, at most 340 tall, scrolls
 *   JSON             the source's box, coloured by token, scrolling sideways too; plain text --dim; a
 *                    line's hint in a slot of no width, overflowing it: --tok-hint, italic, 1.6em
 *                    before it
 *   markdown         app 12.5/12.5
 *   code, edited     an editor 320 tall (inline: as tall as its text)
 *   code, read       the tokenizer's reading before its colours land: data --size-data on 1.5, on --bg,
 *                    a 1px --line, radius 6, padding 8 10, `pre`, scrolls sideways
 *   a form           a `ReadingForm` (form/Field.tsx)
 *   data             `DataView`; a patch, a table and media are `ValueReadings.tsx`'s
 *
 * Rendered HTML is the `artifact` island (a page is web content; a WebView on a phone) — on web the frame
 * an interactive artifact RUNS in, where the surface lends a `serve` and the record grants it one, its
 * messages filling the composer through `onPrompt` (`PageFrame`, below); the editors (with
 * `edit`) are the markdown and code editors' islands, and so is code's coloured reading on web (the
 * `code` island's `reading`: `CodeText`, `monacoDiff.tsx`). On a phone that reading is the plain box
 * `CodeText` draws before its colours arrive: colouring is the island's tokenizer, and a WebView per
 * fenced block is too heavy — the one place a phone's code differs, as its editors do. A changeset's
 * Files view opens a file's diff in the `diff` island. The ⋯ menu's verbs: Download…, and Open in
 * context panel where a panel is there to open it in (`valuePanel.ts`); the ▾ beside an editable view
 * with a grammar picks what draws it ("Drawn by": the editor, or the code view), behind the person's
 * Appearance default (`textRendererFor`).
 */
export function ValueView({
  value,
  hint,
  label,
  actions,
  inline = false,
  view: controlled,
  chrome = true,
  edit,
  diff,
  softbreak,
  outcomes,
  serve,
  onPrompt,
  runsAt,
  pinned = false,
  lead,
  segment,
  titleBar,
  folding,
}: {
  value: unknown;
  hint?: ViewHint | undefined;
  label?: string | undefined;
  actions?: ReactNode;
  inline?: boolean;
  /** Which view to show, decided by the caller — the transcript's rail owns the choice. */
  view?: ViewId | undefined;
  /** `false` ⇒ no header at all, for a caller that has somewhere better for the controls. */
  chrome?: boolean;
  /**
   * The views made WRITABLE: markdown becomes the live-preview editor and code the code editor — both
   * islands, the editors being the one place a phone may differ — and source a text box.
   */
  edit?: ((next: string) => void) | undefined;
  /** A change drawn over the markdown document, which takes the editor too. */
  diff?: MarkdownDiff | undefined;
  /** What a single newline in a markdown paragraph is (`Markdown`'s): a space where the host collapses white space. */
  softbreak?: "newline" | "space";
  /** How each change fared, by path, when the value is a set of files. */
  outcomes?: Record<string, ChangeOutcome> | undefined;
  /**
   * How to have an artifact SERVED to a frame, for the interactive case: supplied by the surface, which
   * knows the task and project a grant takes. Absent ⇒ an interactive artifact is the static page, its
   * scripts inert.
   */
  serve?: ((path: string) => Promise<ServedArtifact>) | undefined;
  /** Where a message from an interactive artifact goes (the composer, filled, never sent). Absent ⇒ nowhere. */
  onPrompt?: ((text: string) => void) | undefined;
  /**
   * Where the html view RUNS the page, already granted: a published artifact's file at its version
   * (`PublishedView`). A design canvas's artboard is a template its runtime (`support.js`, beside it in
   * the grant) fills: drawn inert from its text it is boxes and `{{item.name}}`s (2026-12-03).
   */
  runsAt?: string | null | undefined;
  /**
   * The value owns its column (the panel's Preview card): the head padded 7 10 0 and 5 over the body,
   * the body taking what is left and scrolling, a page in it full bleed.
   */
  pinned?: boolean;
  /**
   * A published artifact's own view (decision 0020 §3): the first button of the toggle, named `label`,
   * drawing `body` — the page running, the canvas — while the value's own views stay beside it.
   */
  lead?: { label: string; hint: string; body: ReactNode } | undefined;
  /** Drawn INSIDE the toggle's box, after its buttons and in their type: a published artifact's version picker. */
  segment?: ReactNode;
  /** Drawn above the head row, never instead of it: a published artifact's title bar. */
  titleBar?: ReactNode;
  /**
   * How the JSON view draws a long value (`jsonFold.ts`): folded to a budget, in chunks, its long strings
   * cut — each part on by default, and off where a host wants that part whole.
   */
  folding?: JsonFolding | undefined;
}): JSX.Element {
  const t = useTokens();
  const phone = usePhone();
  const views = viewsFor(value, hint ?? {});
  // An item of a shown set opens as the person last looked at the set (`viewCarry.ts`), and what they
  // choose here is that from now on. A value inside another value is not the item, and is not steered.
  const nested = useContext(InsideValueContext);
  const carryHere = useViewCarry();
  const carry = nested ? null : carryHere;
  const carried = carry?.get() ?? {};
  const [picked, setPickedHere] = useState<ViewId | null>(carried.view ?? null);
  // The artifact's own view leads unless the person last chose one of the value's views, and this has it.
  const [leadOn, setLeadOnHere] = useState(lead !== undefined && (carried.lead !== false || carried.view === undefined || !views.includes(carried.view)));
  const setPicked = (id: ViewId): void => {
    setPickedHere(id);
    carry?.set({ view: id });
  };
  const setLeadOn = (on: boolean): void => {
    setLeadOnHere(on);
    carry?.set({ lead: on });
  };
  const leading = lead !== undefined && leadOn;
  const view = controlled !== undefined && views.includes(controlled) ? controlled : picked !== null && views.includes(picked) ? picked : views[0]!;
  const artifact = artifactOf(value);
  const showing = artifact?.content !== undefined && view !== "json" ? artifact.content : value;
  const mime = (view === "json" ? undefined : artifact?.mime) ?? hint?.mime;

  // Which renderer draws each view that has two, behind this person's standing answer for the type
  // (Appearance's text renderer): the code view is choosing not to edit.
  const [drawnBy, setDrawnByHere] = useState<Partial<Record<ViewId, RendererId>>>(carried.renderers ?? {});
  const setDrawnBy = (next: (was: Partial<Record<ViewId, RendererId>>) => Partial<Record<ViewId, RendererId>>): void =>
    setDrawnByHere((was) => {
      const now = next(was);
      carry?.set({ renderers: now });
      return now;
    });
  const [rendMenu, setRendMenu] = useState<MenuAt | null>(null);
  const editable = edit !== undefined;
  const preferred = textRendererFor(mime, useRenderChoice());
  const renderer: RendererId = drawnBy[view] ?? preferred ?? "monaco";
  const plainly = renderer === "codeview" && renderersFor(view, mime, editable).length > 1;
  const writing = plainly ? undefined : edit;

  // The address an interactive artifact runs from, once the record granted one (`artifactFrame.ts`): the
  // window's `jaira-artifact:` protocol on a computer, the engine's HTTP route on a phone (decision 0020 §4).
  const frameUrl = useArtifactFrame(artifact, serve);
  // The source's 340 ceiling, which a value that owns its column does without.
  const ceiling = pinned ? 1e9 : 340;

  const wantsParse = view === "data" || view === "table" || view === "form";
  const parsed = useMemo<ParsedStructure | null>(() => {
    if (!wantsParse || typeof showing !== "string") return null;
    const format = structuredFormatOf(mime);
    if (format === undefined) return null;
    return parseStructured(showing, format, delimiterOf(mime));
  }, [wantsParse, showing, mime]);
  const patch = useMemo<PatchFile[]>(() => (view === "patch" && typeof showing === "string" ? parseUnifiedDiff(showing) : []), [view, showing]);

  const body = ((): ReactNode => {
    // `value`, not `showing`: a set of changes is never an artifact's payload.
    if (view === "changes") return <ChangesView changes={changesOf(value) ?? []} outcomes={outcomes} />;
    if (view === "media") {
      const src = mediaSrcOf(showing, mime);
      const kind = mediaKindOf(mime);
      if (src !== undefined && kind !== undefined) return <Media src={src} kind={kind} alone={pinned} />;
      return <Source value={showing} ceiling={ceiling} t={t} />;
    }
    if (view === "markdown") {
      // The reading renderer, unless there is an edit to take or a change to draw — then the markdown
      // editor's island, as a document (`MarkdownDocument`).
      if (writing === undefined && (diff === undefined || plainly)) return <Markdown text={String(showing)} scale={12.5 / 12.5} {...(softbreak !== undefined ? { softbreak } : {})} />;
      return (
        <Island
          component="markdownEditor"
          props={{ text: String(showing), document: true, readOnly: writing === undefined, ...(diff !== undefined && !plainly ? { diff } : {}) }}
          onEvent={(name, next) => name === "change" && writing?.(String(next))}
        />
      );
    }
    if (view === "html") {
      // A page, which is web content by nature: the artifact island (a WebView on a phone) — the frame
      // it runs in where one was granted, otherwise the same page, inert.
      const onEvent = onPrompt === undefined ? undefined : (name: string, text: unknown): void => void (name === "prompt" && typeof text === "string" && onPrompt(text));
      if (runsAt !== undefined && runsAt !== null) return <PageFrame text={String(showing)} url={runsAt} published pinned={pinned} {...(onEvent !== undefined ? { onEvent } : {})} t={t} />;
      return <PageFrame text={String(showing)} url={frameUrl} pinned={pinned} {...(onEvent !== undefined ? { onEvent } : {})} t={t} />;
    }
    if (view === "code") {
      // Read with the tokenizer, edited with the editor (320 tall in a panel, as tall as its text in a
      // fence).
      const text = String(showing);
      if (writing === undefined) return <CodeReading text={text} mime={mime ?? "text/plain"} inline={inline} t={t} />;
      const change = writing;
      return (
        <Island
          component="code"
          {...(inline ? {} : { height: 320 })}
          props={{ text, mime: mime ?? "text/plain", view: "write", ...(inline ? { autoHeight: true } : {}) }}
          onEvent={(name, next) => name === "change" && change(String(next))}
        />
      );
    }
    if (view === "patch") {
      if (patch.length === 0) return <EmptyNote marginVertical={13}>No hunks in this patch.</EmptyNote>;
      return <PatchView files={patch} />;
    }
    if (view === "table") {
      if (parsed !== null && !parsed.ok) return <ParseProblem message={parsed.message} spot={parsed.spot} />;
      return <TableView rows={parsed?.ok === true && Array.isArray(parsed.value) ? (parsed.value as string[][]) : []} />;
    }
    if (view === "data") {
      if (parsed !== null && !parsed.ok) return <ParseProblem message={parsed.message} spot={parsed.spot} />;
      return <DataView value={parsed?.ok === true ? parsed.value : showing} />;
    }
    if (view === "form") {
      // A structured document is filled in from its parse; read-only (`disabled`, `reading`, and
      // nothing "set here").
      if (parsed !== null && !parsed.ok) return <ParseProblem message={parsed.message} spot={parsed.spot} />;
      return (
        <ReadingForm>
          <SchemaForm schema={(hint?.schema ?? {}) as Schema} value={parsed?.ok === true ? parsed.value : showing} onChange={() => undefined} ctx={{ path: "", disabled: true, reading: true, isSet: () => false }} />
        </ReadingForm>
      );
    }
    // The coloured reading whether or not it may be changed: JSON is never the text box below.
    if (view === "json") return <JsonSource value={showing} schema={hint?.schema} ceiling={ceiling} folding={folding} t={t} />;
    if (writing !== undefined && typeof showing === "string") {
      // The text as written, in the data face, to type into.
      return <EditSource value={showing} onChange={writing} inline={inline} t={t} />;
    }
    return <Source value={showing} ceiling={ceiling} t={t} />;
  })();

  // The ⋯ menu: save it, and — where there is a panel — open it there.
  const panel = useValuePanel();
  const [more, setMore] = useState<MenuAt | null>(null);
  const openMore = (x: number, y: number): void => {
    const downloadName = fileNameOf(artifact?.path, mime, typeof showing === "string");
    setMore({
      x: x - MENU_WIDTH,
      y,
      items: [
        {
          label: "Download…",
          note: downloadName,
          onSelect: () => void invoke("shell:saveFile", { name: downloadName, data: base64Of(jsonTextOf(showing)) }).catch(() => undefined),
        },
        ...(panel === null
          ? []
          : [
              {
                label: "Open in context panel",
                separator: true,
                note: "keeps it on screen while you carry on",
                onSelect: () =>
                  panel.open({
                    title: artifact?.path ?? artifact?.name ?? label ?? "Value",
                    value,
                    ...(hint !== undefined ? { hint } : {}),
                    ...(label !== undefined ? { label } : {}),
                    // A live artifact keeps running where it goes: the grant travels with the value.
                    ...(serve !== undefined ? { serve } : {}),
                    ...(onPrompt !== undefined ? { onPrompt } : {}),
                  }),
              },
            ]),
      ],
    });
  };
  /** Where a press was: on web the element's box (its `side`, and under it by `dy`); on a phone the finger. */
  const pressedAt = (e: GestureResponderEvent, side: "left" | "right", dx: number, dy: number): { x: number; y: number } => {
    const el = (e as unknown as { currentTarget?: { getBoundingClientRect?: () => DOMRect } }).currentTarget;
    const rect = isWeb && typeof el?.getBoundingClientRect === "function" ? el.getBoundingClientRect() : undefined;
    return rect !== undefined ? { x: rect[side], y: rect.bottom + dy } : { x: e.nativeEvent.pageX + dx, y: e.nativeEvent.pageY + 12 };
  };

  const head = chrome && (label !== undefined || views.length > 1 || actions !== undefined || lead !== undefined);
  const toggled = views.length > 1 || lead !== undefined;
  // The head, pinned: padded 7 10 0, 5 over the body.
  const fenceLine = useContext(FenceLineContext);
  const lifted = inline ? { position: "absolute", zIndex: 2, top: 3, right: 3 } : pinned ? { flexShrink: 0, paddingTop: 7, paddingHorizontal: 10, marginBottom: 5 } : { marginBottom: 3 };
  const glass = inline ? t.mix(t.v("panel"), 88, "transparent") : undefined;
  /** A toggle button's ground and ink: on, under the pointer, or neither. */
  const toggleInk = (on: boolean, hovered: boolean): { box: Record<string, unknown>; color: string } => ({
    box: { backgroundColor: on ? t.v("fill-ghost-selected") : hovered ? t.v("fill-ghost-hover") : "transparent" },
    color: on || hovered ? "text" : "tok-hint",
  });
  return (
    <View minWidth={0} {...(inline ? { position: "relative" } : {})} {...(pinned ? { flex: 1, flexDirection: "column" } : {})}>
      {titleBar}
      {head ? (
        <View flexDirection="row" alignItems="center" gap={6} minWidth={0} {...(lifted as object)}>
          {label !== undefined ? <Txt spec={{ voice: "app", scale: 10 / 12.5, upper: true, ls: 0.07, color: "tok-hint" }}>{label}</Txt> : null}
          {inline ? null : <View flex={1} minWidth={0} />}
          {actions}
          {toggled ? (
            <View role="group" aria-label="How to show this" flexDirection="row" flexShrink={0} borderWidth={1} borderStyle="solid" borderColor={t.v("line") as never} borderRadius={6} overflow="hidden" {...(glass !== undefined ? { backgroundColor: glass as never } : {})}>
              {lead !== undefined ? (
                <Press
                  key="lead"
                  onPress={() => {
                    setLeadOn(true);
                    setRendMenu(null);
                  }}
                  title={lead.hint}
                  {...({ "aria-pressed": leading } as object)}
                  paddingVertical={1}
                  paddingHorizontal={7}
                  box={({ hovered }) => toggleInk(leading, hovered).box}
                >
                  {({ hovered }) => (
                    <Txt spec={{ voice: "app", scale: 10.5 / 12.5, weight: leading ? 600 : 400, color: toggleInk(leading, hovered).color }} textAlign="center" numberOfLines={1}>
                      {lead.label}
                    </Txt>
                  )}
                </Press>
              ) : null}
              {views.flatMap((id, i) => {
                const choices = renderersFor(id, mime, editable);
                const on = id === view && !leading;
                const button = (
                  <Press
                    key={id}
                    onPress={() => {
                      setPicked(id);
                      setLeadOn(false);
                      setRendMenu(null);
                    }}
                    title={VIEW_META[id].hint}
                    {...({ "aria-pressed": on } as object)}
                    paddingVertical={1}
                    paddingHorizontal={7}
                    {...(edge(t, { left: i === 0 && lead === undefined ? 0 : 1 }) as object)}
                    box={({ hovered }) => toggleInk(on, hovered).box}
                  >
                    {({ hovered }) => (
                      // In a fence the toggle's line is the document's (inherited, unitless), not the body's 1.5.
                      <Txt spec={{ voice: "app", scale: 10.5 / 12.5, weight: on ? 600 : 400, color: toggleInk(on, hovered).color, ...(fenceLine !== undefined ? { lineHeight: fenceLine } : {}) }} {...(fenceLine !== undefined && isWeb ? { lineHeight: String(fenceLine) } : {})} textAlign="center" numberOfLines={1}>
                        {VIEW_META[id].label}
                      </Txt>
                    )}
                  </Press>
                );
                // Only where there is a second renderer to pick (`renderersFor`).
                if (choices.length < 2) return [button];
                return [
                  button,
                  <Press
                    key={`${id}-arrow`}
                    title="Which renderer draws this"
                    label={`Renderer for ${VIEW_META[id].label}`}
                    {...({ "aria-haspopup": "menu" } as object)}
                    onPress={(e) => {
                      // Opening the menu also selects the view: a choice about something not on screen
                      // is a choice whose result cannot be seen.
                      setPicked(id);
                      const chosen = drawnBy[id] ?? preferred ?? "monaco";
                      const p = pressedAt(e, "left", -8, 3);
                      setRendMenu({
                        x: p.x,
                        y: p.y,
                        title: "Drawn by",
                        items: choices.map((how) => ({ label: RENDERER_META[how].label, checked: chosen === how, onSelect: () => setDrawnBy((was) => ({ ...was, [id]: how })) })),
                      });
                    }}
                    justifyContent="center"
                    paddingTop={1}
                    paddingRight={4}
                    paddingBottom={1}
                    paddingLeft={1}
                    box={({ hovered }) => toggleInk(id === view, hovered).box}
                  >
                    {({ hovered }) => (
                      <Txt spec={{ voice: "app", scale: 8 / 12.5, weight: id === view ? 600 : 400, color: toggleInk(id === view, hovered).color, lineHeight: 1 }} textAlign="center">
                        ▾
                      </Txt>
                    )}
                  </Press>,
                ];
              })}
              {segment !== undefined ? <View {...(edge(t, { left: 1 }) as object)}>{segment}</View> : null}
            </View>
          ) : null}
          <Press
            title="What else can be done with this"
            {...({ "aria-haspopup": "menu", "aria-expanded": more !== null } as object)}
            onPress={(e) => {
              // Under the button and aligned to its right edge.
              const p = pressedAt(e, "right", 11, 2);
              openMore(p.x, p.y);
            }}
            width={22}
            flexShrink={0}
            paddingTop={1}
            paddingBottom={4}
            borderWidth={1}
            borderStyle="solid"
            borderRadius={6}
            alignItems="center"
            box={({ hovered }) => ({ borderColor: hovered || inline ? t.v("line") : "transparent", backgroundColor: hovered ? t.v("panel-2") : (glass ?? "transparent") })}
          >
            {({ hovered }) => (
              <Txt spec={{ voice: "app", scale: 12 / 12.5, color: hovered ? "text" : "tok-hint", lineHeight: 1 }} textAlign="center">
                …
              </Txt>
            )}
          </Press>
        </View>
      ) : null}
      {pinned && !(leading || view === "html") && !isWeb && !phone ? (
        // Off the web `overflow: auto` scrolls nothing (react-native-windows clips): a ScrollView of its own.
        <ScrollView style={{ flex: 1, minHeight: 0, minWidth: 0 }} contentContainerStyle={{ paddingHorizontal: 10, paddingBottom: 10 }}>
          <InsideValueContext.Provider value={true}>{body}</InsideValueContext.Provider>
        </ScrollView>
      ) : (
        <View minWidth={0} {...(pinned ? pinnedBody(leading || view === "html", t) : {})}>
          <InsideValueContext.Provider value={true}>{leading ? lead!.body : body}</InsideValueContext.Provider>
        </View>
      )}
      {more !== null ? <ContextMenu anchor={more} onClose={() => setMore(null)} /> : null}
      {rendMenu !== null ? <ContextMenu anchor={rendMenu} onClose={() => setRendMenu(null)} /> : null}
    </View>
  );
}

/** What a 1px border is laid out as on this page (in whole device pixels, under the zoom), asked of Chromium once. */
let HAIRLINE: number | undefined;
function hairline(): number {
  if (HAIRLINE !== undefined) return HAIRLINE;
  if (typeof document === "undefined") return 1;
  const probe = document.createElement("div");
  probe.style.cssText = "position:absolute;visibility:hidden;border-top:1px solid;";
  document.body.appendChild(probe);
  HAIRLINE = parseFloat(getComputedStyle(probe).borderTopWidth) || 1;
  probe.remove();
  return HAIRLINE;
}

/**
 * Code, read. On web the tokenizer's coloured text, in the `code` island (`CodeText`); on a phone the
 * box `CodeText` draws until its colours arrive (`pre.code-text`): the text in --text, not coloured —
 * the tokenizer is the island's, and a WebView per fenced block is too heavy.
 *
 * The web island is given the height of the reading's box, worked out here rather than measured:
 * `.code-shiki` (a 1px --line) round `.shiki` (padding 8 10, a line of `code`'s size × 1.5 each, the
 * last one too), inside markdown also `.markdown pre`'s 1px ring, and a 10px scrollbar under a line
 * wider than the box (`overflow-x: auto`) — a monospace line is its characters × 0.6em.
 */
const FENCE_UNDER = ["markdown", "md-block", "vv vv-inline", "vv-body"] as const;
const READING_UNDER = ["vv", "vv-body"] as const;

function CodeReading({ text, mime, inline, t }: { text: string; mime: string; inline: boolean; t: Tokens }): JSX.Element {
  const [room, setRoom] = useState<number | null>(null);
  // Its lines are `code`'s face: data 11/12 (the island stylesheet's `code` rule), inside markdown `.markdown code`'s 12/12.
  const face = inline ? 1 : 11 / 12;
  // JaiRA for Windows is a computer, not a phone: a value's code view is coloured there as on web — one
  // page, sized to the reading (no `height`: a page sized to what it holds hands the wheel it does not use
  // to the scroller round it, `JairaWebView.cpp`). A fence stays the plain box: a page per fenced block is
  // a window and a browser page each (2026-12-03: an artifact's Code view was plain text on Windows).
  if (!isWeb && Platform.OS === "windows" && !inline) {
    return <Island component="code" under={READING_UNDER} props={{ text, mime, reading: true, autoHeight: true }} />;
  }
  if (isWeb) {
    const size = Number(t.scaled("size-data", face)) || 12 * face;
    const px = hairline();
    const rings = inline ? 2 : 1;
    const rows = text.split("\n");
    const tab = editorLook("code").tabSize;
    const widest = Math.max(0, ...rows.map((row) => row.replace(/\t/g," ".repeat(tab)).length)) * 0.6 * size;
    const scroll = room !== null && widest > room - 2 * rings * px - 20 ? 10 : 0;
    const height = rows.length * size * 1.5 + 16 + 2 * rings * px + scroll;
    return (
      <View onLayout={(e: LayoutChangeEvent) => setRoom(e.nativeEvent.layout.width)}>
        {/* Under the ancestors the island's stylesheet names: `.markdown pre`'s ring and `.markdown code`'s size are written for them. */}
        <Island component="code" height={height} under={inline ? FENCE_UNDER : READING_UNDER} props={{ text, mime, reading: true }} />
      </View>
    );
  }
  // A phone wraps the lines, in runs (`LongText`), as a fence does: sideways it was one text as wide as
  // the longest line and as tall as all of them — one bitmap that size on iOS.
  return (
    <View backgroundColor={t.v("bg") as never} borderWidth={1} borderStyle="solid" borderColor={t.v("line") as never} borderRadius={6} paddingVertical={8} paddingHorizontal={10} minWidth={0}>
      <LongText text={text} spec={{ voice: "data", scale: face, lineHeight: 1.5 }} />
    </View>
  );
}

/**
 * A pinned value's body: what the column leaves, scrolling inside itself (on web; a phone's panel
 * scrolls round it), padded 0 10 10 — and, for a page, full bleed and clipped.
 */
function pinnedBody(page: boolean, t: Tokens): Record<string, unknown> {
  if (page) return { flex: 1, minHeight: 0, overflow: "hidden" };
  return { flex: 1, minHeight: 0, paddingHorizontal: 10, paddingBottom: 10, ...(isWeb ? { overflow: "auto", ...viewScrollbarProps(t) } : {}) };
}

/**
 * The html view's page: the `artifact` island — `iframe.vv-html`, the static page (`Html`, `sandbox=""`)
 * or, with a granted `url`, the frame it runs in (`InteractiveArtifact`, `sandbox="allow-scripts"`). On
 * web the frame's box is given inline (`style`), by whether the value is pinned:
 *
 *   the frame                         100% wide, 360 tall, a 1px --line, radius 6, on #fff
 *   pinned (the Preview card)         full bleed: what the column leaves, no edge
 *
 * A pinned frame is as tall as the room measured for it (a `flex: 1` box round the island). On a phone
 * the island page draws the page inert and as tall as its content: `style` and `strut` are web's.
 */
function PageFrame({ text, url, published = false, pinned, onEvent, t }: { text: string; url: string | null; published?: boolean; pinned: boolean; onEvent?: (name: string, value: unknown) => void; t: Tokens }): JSX.Element {
  const [room, setRoom] = useState<number | null>(null);
  // Pinned, the frame is a block that fills its box: it stands on no line, so it takes no strut.
  const box = pinned
    ? { width: "100%", height: room ?? 0, border: 0, borderRadius: 0, display: "block" }
    : { width: "100%", height: 360, border: `1px solid ${String(t.v("line"))}`, borderRadius: 6 };
  const style = { ...box, background: "#fff", boxSizing: "border-box" };
  // The line the inline frame sits on: the body's font, 13/12.5 on 1.5.
  const face = font(t, { voice: "app", scale: 13 / 12.5 });
  const px = (v: unknown): unknown => (typeof v === "number" ? `${v}px` : v);
  const strut = pinned ? undefined : { fontFamily: face["fontFamily"], fontSize: px(face["fontSize"]), lineHeight: px(face["lineHeight"]) };
  // A published grant is an origin of its own (`InteractiveArtifact`): the page may read its own files.
  const island = <Island component="artifact" props={{ text, ...(url !== null ? { url, ...(published ? { published: true } : {}) } : {}), style, ...(strut !== undefined ? { strut } : {}) }} {...(onEvent !== undefined ? { onEvent } : {})} />;
  if (!pinned) return island;
  return (
    <View flex={1} minHeight={0} onLayout={(e: LayoutChangeEvent) => setRoom(e.nativeEvent.layout.height)}>
      {island}
    </View>
  );
}

/**
 * The source to type into: data 12/12 on a 1.5 line, --text on --bg, a 1px --line, radius
 * --control-radius, padding 8 10, at least 240 tall (inline: as tall as its lines, at most 24).
 */
function EditSource({ value, onChange, inline, t }: { value: string; onChange: (next: string) => void; inline: boolean; t: Tokens }): JSX.Element {
  const rows = inline ? Math.min(Math.max(value.split("\n").length, 1), 24) : undefined;
  const size = Number(t.scaled("size-data", 1)) || 12;
  return (
    <TextInput {...(ENTER_KEEPS_FOCUS as object)}
      value={value}
      onChangeText={onChange}
      multiline
      spellCheck={false}
      {...((rows !== undefined ? { rows, numberOfLines: rows } : {}) as object)}
      style={
        {
          ...(font(t, { voice: "data", scale: 1, color: "text" }) as object),
          width: "100%",
          ...(rows !== undefined ? { height: rows * size * 1.5 + 18 } : { minHeight: 240 }),
          paddingVertical: 8,
          paddingHorizontal: 10,
          borderWidth: 1,
          borderStyle: "solid",
          borderColor: t.v("line"),
          borderRadius: lengthToken(t, "control-radius", 7),
          backgroundColor: t.v("bg"),
          textAlignVertical: "top",
        } as never
      }
    />
  );
}

/** The value as text, and never `undefined`. */
function jsonTextOf(value: unknown): string {
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2) ?? "undefined";
}

/** `Source`: the raw form — text as written, or JSON pretty-printed. */
function Source({ value, ceiling, t }: { value: unknown; ceiling: number; t: Tokens }): JSX.Element {
  const clip = useClip(useMemo(() => jsonTextOf(value), [value]));
  return (
    <Scroll maxHeight={ceiling} t={t}>
      <LongText text={clip.shown} spec={{ voice: "data", scale: 11.5 / 12, lineHeight: 1.55, color: "dim" }} {...((isWeb ? { whiteSpace: "pre-wrap", lineHeight: "1.55", style: { overflowWrap: "anywhere" } } : {}) as object)} />
      <ClipMore rest={clip.rest} onMore={clip.more} />
    </Scroll>
  );
}

// Plain text is --dim, the source's ink, not --text: JSON is the source's box, coloured.
const TOKEN_INK: Record<string, string> = { key: "accent", string: "tok-string", number: "tok-number", literal: "tok-number", punct: "dim", comment: "dim", plain: "dim" };

/** A line `JsonSource` draws: a value's (`FoldRow`), or one of a JSON text's (`HighlightLine`). */
type JsonLine = FoldRow | (HighlightLine & { kind?: undefined });

/** Fold states that follow the value: a new value starts from its own first view (`initialFold`). */
function useFold(value: unknown, folding: Required<JsonFolding>): { states: FoldStates; step: (path: string, change: (was: FoldState) => FoldState) => void } {
  const key = JSON.stringify(folding);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `folding` by its content, which `key` is
  const fresh = useMemo(() => initialFold(value, folding), [value, key]);
  const [held, setHeld] = useState<{ of: unknown; key: string; states: FoldStates } | null>(null);
  const states = held !== null && held.of === value && held.key === key ? held.states : fresh;
  return { states, step: (path, change) => setHeld({ of: value, key, states: stepped(states, path, change) }) };
}

const countOf = (n: number, unit: FoldUnit): string => `${n.toLocaleString()} ${n === 1 ? unit.slice(0, -1) : unit}`;

/**
 * `JsonSource`: the value as JSON, coloured as the one highlighter colours it (`highlightJson`'s
 * tokens), each key's description from the schema (`schemaDescriber`) ghosted at the end of its line —
 * and drawn from the value a piece at a time (`jsonFold.ts`): objects and arrays fold, a long one shows
 * a chunk and `… N more items`, a long string its start. `folding` turns each of those off; all three
 * off is `JSON.stringify(value, null, 2)` drawn whole. A value that is already text (a JSON document)
 * is coloured as written, cut by `ClipMore`.
 *
 *   the hint        web: in a slot of no width, so it never moves where a line breaks and runs past the
 *                   box's edge, which scrolls; a phone cannot hold a box of no width, so it follows its
 *                   line after the gap, and a long one can wrap it
 *   the gutter      with folding, 2ch before each line's content; an open or closed container's
 *                   chevron (▾ ▸) in it, --tok-hint (hover --text)
 *   closed          its first members, shortened, --tok-hint italic; then its size, app 10.5/12.5,
 *                   --dim on --panel-2, radius 9, padding 0 6 (hover --text on --line); both open it
 *   … N more        --tok-hint italic, then "Show 20 more" --accent and "Show all" --dim (hover
 *                   underlined), 2 spaces apart
 *   a cut string    its start and …", then "N more characters" --tok-hint italic, "more" --accent
 *                   (five times as much) and "all" --dim
 *
 * `ceiling`: the box's height, past which it scrolls; none, no box — the folding keeps it short.
 */
export function JsonSource({ value, schema, ceiling, folding, t }: { value: unknown; schema?: unknown; ceiling?: number | undefined; folding?: JsonFolding | undefined; t: Tokens }): JSX.Element {
  const describe = useMemo(() => schemaDescriber(schema), [schema]);
  const parts = foldingOf(folding);
  const { states, step } = useFold(value, parts);
  // A JSON document as text: coloured as written, cut before it is (every token is an element).
  const clip = useClip(typeof value === "string" ? value : "");
  const lines = useMemo<JsonLine[]>(() => (typeof value === "string" ? highlightJson(clip.shown, describe) : foldRows(value, states, parts, describe)), [value, clip.shown, states, parts.fold, parts.chunk, parts.strings, describe]);
  const more = typeof value === "string" ? <ClipMore rest={clip.rest} onMore={clip.more} /> : null;
  const gutter = lines.some((line) => line.kind === "line" && line.fold !== undefined);

  const base = { voice: "data" as const, scale: 11.5 / 12, lineHeight: 1.55 };
  const ghost = textFont(t, { ...base, color: "tok-hint", italic: true });
  const ink = (color: string, extra: Record<string, unknown> = {}): object => ({ ...(textFont(t, { ...base, color, ...extra }) as object), ...(isWeb ? { lineHeight: "inherit" } : {}) });
  /** A word that does something, inline in the line: a button to a screen reader, a hand to the pointer. */
  const act = (key: string, label: string, color: string, onPress: () => void, extra: object = {}): ReactNode => (
    // Underlined while hovered (Tamagui 3's flat values; `hoverStyle` is gone).
    <Text key={key} role="button" onPress={onPress} cursor="pointer" textDecorationLine={{ default: "none", hover: "underline" } as never} {...(ink(color, { voice: "app", scale: 11 / 12.5 }) as object)} {...extra}>
      {label}
    </Text>
  );
  /** The gutter's slot: the chevron of a container that opens here, else as wide and empty. */
  const slot = (line: JsonLine): ReactNode => {
    if (!gutter) return null;
    const fold = line.kind === "line" ? line.fold : undefined;
    const box = isWeb ? { style: { display: "inline-block", width: "2ch" } as never } : {};
    if (fold === undefined) return <Text {...box}>{isWeb ? "" : "  "}</Text>;
    return (
      <Text
        role="button"
        aria-label={fold.open ? "Fold" : `Open ${countOf(fold.size, fold.unit)}`}
        aria-expanded={fold.open}
        onPress={() => step(fold.path, (s) => ({ ...s, open: !fold.open }))}
        cursor="pointer"
        {...(ink("tok-hint") as object)}
        color={{ default: t.v("tok-hint"), hover: t.v("text") } as never}
        {...box}
      >
        {fold.open ? "▾" : "▸"}
        {isWeb ? "" : " "}
      </Text>
    );
  };
  const tokensOf = (tokens: readonly Token[], from: number): ReactNode =>
    tokens.map((token, j) => (
      // Each token keeps the line's own height (web: the parent's unitless 1.55), not one of its own.
      <Text key={from + j} {...(ink(TOKEN_INK[token.kind] ?? "text", token.kind === "comment" ? { italic: true } : {}) as object)}>
        {token.text}
      </Text>
    ));
  const drawn = (run: readonly JsonLine[], from: number): ReactNode =>
    run.map((line, k) => {
      // The gutter goes between a line's indent and its content, so a chevron sits beside what it folds.
      const [first, ...rest] = line.tokens;
      const indented = first !== undefined && first.kind === "plain" && first.text.trim() === "";
      const lead = indented ? tokensOf([first], 0) : null;
      const body = indented ? rest : line.tokens;
      return (
        <Text key={from + k}>
          {lead}
          {slot(line)}
          {tokensOf(body, 1)}
          {line.kind === "more" ? (
            <>
              <Text {...(ghost as object)} {...(isWeb ? { lineHeight: "inherit" } : {})}>
                … {line.rest.toLocaleString()} more {line.rest === 1 ? line.unit.slice(0, -1) : line.unit}
              </Text>
              {"  "}
              {act("next", `Show ${line.step.toLocaleString()} more`, "accent", () => step(line.path, (s) => ({ ...s, shown: line.shown + line.step })))}
              {line.rest > line.step ? (
                <>
                  {"  "}
                  {act("all", "Show all", "dim", () => step(line.path, (s) => ({ ...s, shown: Number.MAX_SAFE_INTEGER })))}
                </>
              ) : null}
            </>
          ) : null}
          {line.kind === "line" && line.closed !== undefined ? (
            <>
              {line.closed.peek.length > 0 ? (
                <Text {...(ghost as object)} {...(isWeb ? { lineHeight: "inherit" } : {})}>
                  {" "}
                  {line.closed.peek}
                </Text>
              ) : null}{" "}
              {act("size", countOf(line.fold!.size, line.fold!.unit), "dim", () => step(line.fold!.path, (s) => ({ ...s, open: true })), {
                borderRadius: 9,
                paddingHorizontal: 6,
                // Hovered (Tamagui 3's flat values; `hoverStyle` is gone): --text on --line.
                color: { default: t.v("dim"), hover: t.v("text") },
                backgroundColor: { default: t.v("panel-2"), hover: t.v("line") },
              })}{" "}
              {tokensOf(line.closed.after, 100)}
            </>
          ) : null}
          {line.kind === "line" && line.cut !== undefined ? (
            <>
              <Text {...(ghost as object)} {...(isWeb ? { lineHeight: "inherit" } : {})}>
                {" "}
                {line.cut.rest.toLocaleString()} more characters
              </Text>
              {"  "}
              {act("more", "more", "accent", () => step(line.cut!.path, (s) => ({ ...s, chars: line.cut!.shown * 5 })))}
              {"  "}
              {act("all", "all", "dim", () => step(line.cut!.path, (s) => ({ ...s, chars: Number.MAX_SAFE_INTEGER })))}
            </>
          ) : null}
          {line.hint === undefined ? null : isWeb ? (
            // The hint's slot: an inline block of no width whose text overflows it, `pre`.
            <Text style={{ display: "inline-block", width: 0, overflow: "visible", whiteSpace: "pre" } as never}>
              <Text {...(ghost as object)} lineHeight="inherit" style={{ paddingLeft: "1.6em" } as never}>
                {hintText(line.hint)}
              </Text>
            </Text>
          ) : (
            <Text {...(ghost as object)}>
              {"   "}
              {hintText(line.hint)}
            </Text>
          )}
          {k < run.length - 1 ? "\n" : null}
        </Text>
      );
    });
  const box = (children: ReactNode, both: boolean): JSX.Element =>
    ceiling === undefined ? (
      <View minWidth={0}>{children}</View>
    ) : (
      <Scroll maxHeight={ceiling} both={both} t={t}>
        {children}
      </Scroll>
    );
  if (isWeb) {
    return box(
      <>
        {/* The line height unitless on web: Blink multiplies it out in float. */}
        <Txt spec={{ ...base, color: "dim" }} whiteSpace="pre-wrap" lineHeight="1.55" style={{ overflowWrap: "anywhere" }}>
          {drawn(lines, 0)}
        </Txt>
        {more}
      </>,
      true,
    );
  }
  // A phone wraps the lines, a run of them to a text (`textRuns.ts`) kept near the screen (`Virtual`):
  // one text of every line, sideways, was one bitmap as wide as the longest and as tall as all of them.
  let from = 0;
  return box(
    <>
      {runsOf(lines, (line) => line.tokens.reduce((n, token) => n + token.text.length, 0) + 1, RUN_CHARS, RUN_LINES).map((run) => {
        const at = from;
        from += run.length;
        return (
          <Virtual key={at}>
            <Txt spec={{ ...base, color: "dim" }}>{drawn(run, at)}</Txt>
          </Virtual>
        );
      })}
      {more}
    </>,
    false,
  );
}

/**
 * `ParseProblem`: a structured document that does not parse, and where (a row, gap 7, baseline, padding
 * 8 10, a 1px --line, radius 6, --warn in the data face at 11.5/12; the ⚠ 1em, centred; where, --dim at
 * the app's 11/12.5).
 */
function ParseProblem({ message, spot }: { message: string; spot?: { line: number; column: number } | undefined }): JSX.Element {
  const t = useTokens();
  const size = Number(t.scaled("size-data", 11.5 / 12)) || 11.5;
  return (
    <View flexDirection="row" alignItems="baseline" gap={7} paddingVertical={8} paddingHorizontal={10} borderWidth={1} borderStyle="solid" borderColor={t.v("line") as never} borderRadius={6}>
      <View flexShrink={0} alignSelf="center">
        <Icon name="alert" size={size} color={String(t.v("warn"))} />
      </View>
      <Txt spec={{ voice: "data", scale: 11.5 / 12, color: "warn" }} flexShrink={1} minWidth={0}>
        {message}
        {spot !== undefined ? (
          <Txt {...(textFont(t, { voice: "data", scale: 1, color: "dim" }) as object)} fontSize={t.scaled("size-app", 11 / 12.5) as never}>
            {" "}— line {spot.line}, column {spot.column}
          </Txt>
        ) : null}
      </Txt>
    </View>
  );
}

/**
 * A fenced block, drawn as what it is — the same `ValueView`, inline. A language nothing recognises
 * returns `undefined`, and the block is its source. Installed at import time: importing this module
 * gives every `Markdown` its fenced blocks.
 */
registerFenceRenderer(({ lang, code }) => {
  const mime = mimeOfFenceLang(lang);
  if (mime === undefined) return undefined;
  return <ValueView value={code} hint={{ mime }} inline />;
});
