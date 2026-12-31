import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type JSX, type ReactNode } from "react";
import type { RenderView, SchemaFormat } from "@jaira/shared/browser";
import { Markdown } from "@jaira/ui/markdown";
import { readCanvasIndex } from "@jaira/ui/canvasIndex";
import type { CodeIntel, DiffActions, MonacoDiffProps } from "@jaira/ui/monacoDiffTypes";
import { useLook } from "@mist-weaver-framework/ui";
import { dress, islandStyles, islandStylesIn } from "./islandStyles";
import type { IslandHandle, IslandProps } from "./types";

/**
 * An island on WEB: the DOM component itself (one of `@jaira/ui`'s), inline in the page. There is no
 * WebView to host it in and no need for one. `Island.native.tsx` is the WebView.
 */
const MonacoDiffPane = lazy(() => import("@jaira/ui/monacoDiff").then((m) => ({ default: m.MonacoDiffPane })));
const MarkdownEditor = lazy(() => import("@jaira/ui/markdownEditor").then((m) => ({ default: m.MarkdownEditor })));
const MonacoCodePane = lazy(() => import("@jaira/ui/monacoDiff").then((m) => ({ default: m.MonacoCodePane })));
const CodeText = lazy(() => import("@jaira/ui/monacoDiff").then((m) => ({ default: m.CodeText })));
const SchemaTextField = lazy(() => import("@jaira/ui/schemaEditor").then((m) => ({ default: m.SchemaTextField })));
const MarkdownDocument = lazy(() => import("@jaira/ui/markdownDocument").then((m) => ({ default: m.MarkdownDocument })));
const Html = lazy(() => import("@jaira/ui/htmlFrame").then((m) => ({ default: m.Html })));
const InteractiveArtifact = lazy(() => import("@jaira/ui/interactiveArtifact").then((m) => ({ default: m.InteractiveArtifact })));
const CanvasBoard = lazy(() => import("@jaira/ui/canvasBoard").then((m) => ({ default: m.CanvasBoard })));
const PhoneScreen = lazy(() => import("@jaira/ui/phoneScreen").then((m) => ({ default: m.PhoneScreen })));
const CanvasEditor = lazy(() => import("@jaira/ui/canvasEditor").then((m) => ({ default: m.CanvasEditor })));

export function Island(props: IslandProps): JSX.Element {
  const look = useLook();
  const box = useRef<HTMLDivElement>(null);
  // The component is half its stylesheet, which the universal page does not carry: it is drawn once the
  // island's own copy of it is in (`islandStyles`), so it never lays out unstyled and then again.
  const [styled, setStyled] = useState(islandStylesIn);
  useEffect(() => {
    let here = true;
    if (!styled) void islandStyles().then(() => here && setStyled(true));
    return () => {
      here = false;
    };
  }, [styled]);
  // The look on the island's box, where the scoped stylesheet reads it (`:root` there is this box).
  useLayoutEffect(() => dress(box.current, look), [styled, look.palette, look.scheme, look.wash, look.buckets, look.lanes]);
  // Marked: the stylesheet is scoped to this box (`@scope ([data-island])`), and `pair.mts` paints it
  // out of a comparison — what stands inside is a DOM component, not this tree's drawing.
  return (
    <div ref={box} data-island={props.component}>
      {styled ? (props.under ?? []).reduceRight((inner, classes) => <div className={classes} style={{ display: "contents" }}>{inner}</div>, inline(props)) : null}
    </div>
  );
}

function inline({ component, props: p, height, onEvent, handle }: IslandProps): JSX.Element {
  const event = (name: string) => (value: unknown) => onEvent?.(name, value);
  const box = height !== undefined ? { height } : undefined;
  switch (component) {
    case "markdown":
      return <Markdown text={String(p["text"] ?? "")} />;
    case "diff":
      return <DiffInline p={p} box={box} event={event} {...(handle !== undefined ? { handle } : {})} />;
    case "markdownEditor":
      // A value view's document (an artifact under review): `MarkdownDocument`, which draws the
      // editor as tall as its words, with a change over it.
      if (p["document"] === true) {
        return (
          <Suspense fallback={null}>
            <MarkdownDocument
              text={String(p["text"] ?? "")}
              {...(p["readOnly"] === false ? { onChange: event("change") } : { readOnly: true })}
              {...(p["diff"] !== undefined ? { diff: p["diff"] as never } : {})}
              {...(typeof p["mime"] === "string" ? { mime: p["mime"] } : {})}
            />
          </Suspense>
        );
      }
      // A file's editor, in its band. With the file's type (`mime`) it is `MarkdownDocument` too, which
      // hands the editor the palette chosen for that type and view (`viewTheme`): a workflow description
      // has its own, and is not read under markdown's.
      return (
        <div className="file-edit" style={box}>
          <Suspense fallback={null}>
            {typeof p["mime"] === "string" ? (
              <MarkdownDocument text={String(p["text"] ?? "")} mime={p["mime"]} {...(p["readOnly"] === false ? { onChange: event("change") } : { readOnly: true })} />
            ) : (
              <MarkdownEditor text={String(p["text"] ?? "")} readOnly={p["readOnly"] !== false} {...(p["readOnly"] === false ? { onChange: event("change") } : {})} />
            )}
          </Suspense>
        </div>
      );
    // The island pages' own markup (`client/island/code.tsx`, `schemaText.tsx`), in the region given.
    case "code": {
      const text = String(p["text"] ?? "");
      const mime = String(p["mime"] ?? "text/plain");
      const file = typeof p["file"] === "string" ? p["file"] : undefined;
      const reveal = p["reveal"] as { line: number; column: number } | undefined;
      // `autoHeight`: a fenced block's editor, as tall as its text (`MonacoCodePane`'s), in no band.
      const fit = p["autoHeight"] === true;
      // The compiler, where the host has one for this file (`CodeEdit.tsx`), handed straight through.
      const intel = p["intel"] !== null && typeof p["intel"] === "object" ? (p["intel"] as CodeIntel) : undefined;
      return (
        <div className="file-edit" style={{ ...box, display: "flex", flexDirection: "column" }}>
          <Suspense fallback={null}>
            {p["reading"] === true ? (
              <CodeText text={text} mime={mime} {...(typeof p["theme"] === "string" ? { theme: p["theme"] } : {})} />
            ) : (
              <MonacoCodePane
                key={file}
                text={text}
                mime={mime}
                onChange={event("change")}
                {...(p["readOnly"] === true ? { readOnly: true } : {})}
                view={(p["view"] as RenderView | undefined) ?? "write"}
                {...(fit ? { autoHeight: true } : {})}
                {...(file === undefined ? {} : { file })}
                {...(intel === undefined ? {} : { intel })}
                {...(reveal === undefined ? {} : { reveal })}
              />
            )}
          </Suspense>
        </div>
      );
    }
    // An HTML or SVG artifact, drawn as the page it is (`htmlFrame.tsx`'s `Html`) — or, with a `url` the
    // record granted it (`artifactFrame.ts`), the frame it RUNS in (`interactiveArtifact.tsx`), whose
    // messages come back as `prompt` events. Each brings its own sandbox; `style` is the frame's box,
    // stated by the host (`ValueView.tsx`'s `PageFrame`), and `strut` the font of the block the frame
    // stands in: an iframe is inline, on its line's baseline, so the block is the frame and the line's
    // depth below that baseline (a value's body, 13/12.5 on 1.5, adds 5.5 to 360).
    case "artifact": {
      const style = p["style"] as CSSProperties | undefined;
      const strut = p["strut"] as CSSProperties | undefined;
      const frame = (
        <NearScreen box={style}>
          <Suspense fallback={<FrameBox box={style} />}>
            {typeof p["url"] === "string" ? (
              <InteractiveArtifact
                url={p["url"]}
                onPrompt={event("prompt")}
                {...(p["downloads"] === true ? { onDownload: event("download") } : {})}
                style={style}
                published={p["published"] === true}
              />
            ) : (
              <Html text={String(p["text"] ?? "")} style={style} />
            )}
          </Suspense>
        </NearScreen>
      );
      return strut === undefined ? frame : <div style={strut}>{frame}</div>;
    }
    // A design canvas (decision 0020 §5): its index, and the grant its artboards are framed from.
    case "canvas":
      return (
        <Suspense fallback={null}>
          <CanvasBoard
            index={readCanvasIndex(typeof p["index"] === "string" ? p["index"] : undefined)}
            base={String(p["base"] ?? "")}
            stamps={p["stamps"] as Parameters<typeof CanvasBoard>[0]["stamps"]}
            place={p["place"] as Parameters<typeof CanvasBoard>[0]["place"]}
            {...(p["style"] !== undefined ? { style: p["style"] as CSSProperties } : {})}
          />
        </Suspense>
      );
    // The canvas editor: web only, so its props carry the host's functions as they are.
    // A phone's screen (decision 0039), from the engine's listener.
    case "phone":
      return (
        <Suspense fallback={null}>
          <PhoneScreen url={String(p["url"] ?? "")} title={String(p["title"] ?? "The phone")} height={height ?? 480} look={p["look"] === true} onState={event("state")} />
        </Suspense>
      );
    case "canvasEditor":
      return (
        <Suspense fallback={null}>
          <CanvasEditor
            files={(p["files"] ?? {}) as Record<string, string>}
            base={Number(p["base"] ?? 0)}
            frames={String(p["frames"] ?? "")}
            place={p["place"] as Parameters<typeof CanvasEditor>[0]["place"]}
            onSave={p["onSave"] as Parameters<typeof CanvasEditor>[0]["onSave"]}
            onReload={() => onEvent?.("reload", null)}
            onExport={(file, format, size) => onEvent?.("export", { file, format, size })}
            comments={p["comments"] as Parameters<typeof CanvasEditor>[0]["comments"]}
            onComment={p["onComment"] as Parameters<typeof CanvasEditor>[0]["onComment"]}
            onSettleComment={p["onSettleComment"] as Parameters<typeof CanvasEditor>[0]["onSettleComment"]}
            serveVersion={p["serveVersion"] as Parameters<typeof CanvasEditor>[0]["serveVersion"]}
            {...(p["style"] !== undefined ? { style: p["style"] as CSSProperties } : {})}
          />
        </Suspense>
      );
    case "schemaText":
      return (
        <div style={box}>
          <Suspense fallback={null}>
            <SchemaTextField
              text={String(p["text"] ?? "")}
              onChange={event("change")}
              readOnly={p["readOnly"] === true}
              wrap={p["wrap"] === true}
              schemaId={typeof p["schemaId"] === "string" ? p["schemaId"] : null}
              format={(p["format"] as SchemaFormat | undefined) ?? "json"}
              {...(typeof p["mime"] === "string" ? { mime: p["mime"] } : {})}
              fill={Number(p["fill"] ?? 0)}
            />
          </Suspense>
        </div>
      );
  }
}

/**
 * The diff, inline: `MonacoDiffPane` with what the changeset reviewer wires into it. `select` reports the
 * line selection (`select`: the passage and whether it covers a changed line — what Revert says before
 * it is pressed); the pane's actions are the handle's `revertSelectedLines`, answered as `reverted`;
 * `intel` is the compiler on each side, handed straight through. `loading` is the fallback a host draws
 * while Monaco loads (its words and its box's style); `frame` is the look a host gives the pane's own
 * box (`.monaco-host` — the changeset reviewer's ring, radius and floor), laid on the element itself: the
 * host stands outside the island and cannot style what is inside it any other way.
 */
function DiffInline({ p, box, event, handle }: { p: Record<string, unknown>; box: CSSProperties | undefined; event: (name: string) => (value: unknown) => void; handle?: (handle: IslandHandle | null) => void }): JSX.Element {
  const actions = useRef<DiffActions | null>(null);
  // The latest host's, for the handle: it is handed over once, when the pane is made.
  const live = useRef(event);
  live.current = event;
  const loading = p["loading"] as { text: string; style: CSSProperties } | undefined;
  const wrap = useRef<HTMLDivElement>(null);
  const frame = p["frame"] as Record<string, string> | undefined;
  const dress = (): void => {
    const host = wrap.current?.querySelector<HTMLElement>(".monaco-host");
    if (host !== null && host !== undefined && frame !== undefined) Object.assign(host.style, frame);
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(dress, [JSON.stringify(frame)]);
  return (
    <div style={box} ref={wrap}>
      <Suspense fallback={loading === undefined ? null : <div style={loading.style}>{loading.text}</div>}>
        <MonacoDiffPane
          original={String(p["original"] ?? "")}
          modified={String(p["modified"] ?? "")}
          mime={String(p["mime"] ?? "text/plain")}
          readOnly={p["readOnly"] !== false}
          sideBySide={p["sideBySide"] === true}
          {...(typeof p["file"] === "string" ? { file: p["file"] } : {})}
          {...(p["readOnly"] === false ? { onModified: event("modified") } : {})}
          {...(p["select"] === true ? { onSelect: (selection) => event("select")({ selection, canRevert: actions.current?.hasChangedSelection() === true }) } : {})}
          onReady={(ready) => {
            actions.current = ready;
            dress();
            handle?.(ready === null ? null : { command: (name) => name === "revertSelectedLines" && live.current("reverted")(ready.revertSelectedLines()) });
          }}
          {...(p["intel"] !== null && typeof p["intel"] === "object" ? { intel: p["intel"] as NonNullable<MonacoDiffProps["intel"]> } : {})}
        />
      </Suspense>
    </div>
  );
}

/**
 * How near the conversation's visible part a page's frame must come to be drawn, and how far it must go
 * to be let go: a screen and a half, and four. Between the two it stays as it is, so a frame scrolled
 * a little past the edge and back is the same frame, not loaded again.
 */
const NEAR = "150% 0px";
const FAR = "400% 0px";

/**
 * A page's frame, drawn only while it is near what can be seen (2026-11-22).
 *
 * Every frame is a page of its own, and a published one a PROCESS of its own (its grant is an origin of
 * its own, so Chromium isolates it): a conversation that showed 29 mock-ups held 28 renderer processes
 * at about 100 MB each, beside the window's own 1.6 GB. Far from the screen the frame is let go and its
 * box stands in its place — the same box, so nothing above or below it moves, and a frame let go and
 * drawn again opens where it was put, not where it was scrolled to inside it.
 *
 * Watched against the nearest scrolling box (the conversation's scroller, a panel's body), not the
 * window: the margin of an `IntersectionObserver` widens its root only, and a frame under a scroller's
 * fold is clipped by the scroller before the window is asked. A frame in a pane put out of sight
 * (`display: none`) is nowhere, and let go with the far ones.
 */
function NearScreen({ box, children }: { box: CSSProperties | undefined; children: ReactNode }): JSX.Element {
  const at = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = at.current;
    if (el === null) return undefined;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return undefined;
    }
    const root = scrollerOf(el);
    const toward = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && setNear(true), { root, rootMargin: NEAR });
    const away = new IntersectionObserver((entries) => entries.every((entry) => !entry.isIntersecting) && setNear(false), { root, rootMargin: FAR });
    toward.observe(el);
    away.observe(el);
    return () => {
      toward.disconnect();
      away.disconnect();
    };
  }, []);
  // A block round the frame, in the font of the block it stands in: the frame keeps its line.
  return <div ref={at}>{near ? children : <FrameBox box={box} />}</div>;
}

/** The frame's box with nothing in it: where a frame stands while it is far, or while its code loads. */
function FrameBox({ box }: { box: CSSProperties | undefined }): JSX.Element {
  // Inline, on the baseline, as the iframe it stands in for is, unless the box says how it is shown.
  return <div aria-hidden style={{ display: "inline-block", verticalAlign: "baseline", ...box }} />;
}

/** The nearest box that scrolls, or none (the window). */
function scrollerOf(el: HTMLElement): Element | null {
  for (let up = el.parentElement; up !== null; up = up.parentElement) {
    const overflow = getComputedStyle(up).overflowY;
    if (overflow === "auto" || overflow === "scroll" || overflow === "overlay") return up;
  }
  return null;
}
