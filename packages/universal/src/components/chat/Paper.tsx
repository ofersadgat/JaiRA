import { Children, createContext, isValidElement, useCallback, useContext, useLayoutEffect, useState, type JSX, type ReactNode } from "react";
import { View, isWeb } from "@tamagui/core";
import type { LayoutChangeEvent } from "react-native";
import type { LiveStatus } from "@jaira/ui/transcript";
import { useLook, useTokens } from "@mist-weaver-framework/ui";
import { Press, Txt, edge } from "@mist-weaver-framework/ui";
import { statusFigureOf, statusToneOf, statusVerbOf, statusWhatOf } from "@jaira/ui/liveStatusModel";
import { useElapsed } from "@jaira/ui/runActivityModel";
import { Icon } from "../panel/Icon";
import { Pulse } from "@mist-weaver-framework/ui";

/**
 * The sheet a conversation is printed on, on the grey it floats over. How it looks:
 *
 *   the page    at least the scroller's height, padding 14 16 22, --bg
 *   the sheet   900 at most, centred, --panel, 1px --line, radius 12, clipped;
 *               a shadow 0 1 3 rgba(15,20,30,.06) (dark: rgba(0,0,0,.35))
 */
export function Paper({ children, minHeight, snug = false }: { children: ReactNode; minHeight?: number | undefined; /** More of the page follows close under it (the answers of several models): no taller than what it holds, nothing left under it. */ snug?: boolean | undefined }): JSX.Element {
  const t = useTokens();
  const look = useLook();
  if (useContext(FlatPageContext)) return <FlatPaper snug={snug}>{children}</FlatPaper>;
  return (
    <View paddingTop={14} paddingHorizontal={16} paddingBottom={snug ? 0 : 22} backgroundColor={t.v("bg") as never} {...(minHeight !== undefined && !snug ? { minHeight } : {})}>
      <Sheet dark={look.scheme === "dark"}>{children}</Sheet>
    </View>
  );
}

/**
 * On a page that keeps its place as blocks are drawn above (`AgentPage`, its scroll view's
 * `maintainVisibleContentPosition`): the sheet drawn in slices, each a child of the page's content itself.
 *
 * A scroll view keeps its place by its content's own children — the first one showing, where it moved to
 * — on iOS, on Android, and on Windows as this app builds it (mist-weaver-framework `patches/windows`). A sheet around
 * the whole thread was the content's only child, and it never moved as blocks were drawn inside it, so the
 * page jumped by each one (2026-12-01). So the sheet is its parts: its top edge, each of what it holds in
 * a slice of it (`Slice`; a thread draws each block as one), and its bottom edge, which grows to fill the
 * view as the page's `minHeight` did. The page's padding and its grey are the content's (`AgentPage`).
 * The sheet's shadow is a backdrop behind its slices, as tall as they are (`FlatPaper`).
 */
export const FlatPageContext = createContext<FlatPage | null>(null);

/** A page drawn flat: its scroll view's content, what a thread's rail measures its rows against. */
export interface FlatPage {
  content: () => unknown;
}

/** The sheet's width, and the gap inside its edge. */
const SHEET_WIDTH = 900;

/**
 * A thread's trunk where its slices draw it (`SliceTrunkContext`): its middle, from the inside of a
 * slice's left side, and its colour.
 */
export interface SliceTrunk {
  x: number;
  colour: string;
}

/**
 * The trunk of a thread drawn flat on a page: each of its slices draws its own length of it, so the
 * trunk runs exactly as far as the thread does, however its slices grow and shrink. Drawn once over all
 * of them, from a height measured, it went stale on Windows — which has no way to hear a slice below
 * change size — stopping short of the thread or running past the sheet's foot into the page (the person,
 * 2026-12-04: "borders disappearing / going further than theyre supposed to / going on empty space").
 */
export const SliceTrunkContext = createContext<SliceTrunk | null>(null);

/**
 * Told whenever a slice of a thread drawn flat moves or changes size: what its rail, drawn over the
 * slices from where its rows were measured, measures again on (`useRailFrame`). Its mark, a slice of no
 * height near the top, never hears it — on Windows a view hears only its own frame change — so a fold in
 * a summary, or the page made narrower by the side panel, left the lanes where the rows had been, over
 * the conversation (the person, 2026-12-14: "i folded something … and then the rest of the ui looked
 * broken").
 */
export const SliceLayoutContext = createContext<(() => void) | null>(null);

/** One row of a sheet drawn in slices: the sheet's ground and its two sides, as wide as the sheet. */
export function Slice({ children, inset = true, ...rest }: { children?: ReactNode; inset?: boolean } & Record<string, unknown>): JSX.Element {
  const t = useTokens();
  const trunk = useContext(SliceTrunkContext);
  const moved = useContext(SliceLayoutContext);
  return (
    <View
      position="relative"
      width="100%"
      maxWidth={SHEET_WIDTH}
      alignSelf="center"
      minWidth={0}
      backgroundColor={t.v("panel") as never}
      {...(edge(t, { right: 1, left: 1 }) as object)}
      {...(inset ? { paddingHorizontal: 16 } : {})}
      {...(moved !== null ? { onLayout: moved } : {})}
      {...rest}
    >
      {/* A slice inside this one is not the thread's: it draws no trunk of its own, and its rail hears it move by this one. */}
      <SliceTrunkContext.Provider value={null}>
        <SliceLayoutContext.Provider value={null}>{children}</SliceLayoutContext.Provider>
      </SliceTrunkContext.Provider>
      {trunk !== null ? <View position="absolute" top={0} bottom={0} left={trunk.x - 1} width={2} backgroundColor={trunk.colour as never} pointerEvents="none" /> : null}
    </View>
  );
}

/**
 * How many of the page's content children a sheet draws before the child that draws its own slices (the
 * thread): its top edge and what stands above the thread. The thread adds its mark and tells the page where
 * its blocks begin (`Earlier.head`) — the index its scroll view keeps in place from
 * (`maintainVisibleContentPosition`'s `minIndexForVisible`), so the sheet's top and the mark, which never
 * move, are not what is kept while the blocks under them are pushed down.
 */
export const SheetHeadContext = createContext<{ head: number; count: (slices: number) => void }>({ head: 0, count: () => undefined });

/**
 * One of the page's own items (a sheet, a mark between sheets), as the page lays them out (`AgentPage`):
 * how many of the content's children come before it, and where it says how many it draws. Anything but a
 * sheet draws one.
 */
export const PageItemContext = createContext<{ offset: number; count: (children: number) => void } | null>(null);

/** A child of a sheet that draws its own slices (a thread on a page): not put in one. */
export const DRAWS_SLICES = Symbol("draws its own slices");

function FlatPaper({ children, snug }: { children: ReactNode; snug: boolean }): JSX.Element {
  const t = useTokens();
  const page = useContext(PageItemContext);
  const offset = page?.offset ?? 0;
  // How many slices the thread on it draws (it says, `SheetHeadContext`).
  const [threadSlices, setThreadSlices] = useState(0);
  const count = useCallback((slices: number) => setThreadSlices((was) => (was === slices ? was : slices)), []);
  const sheet = { width: "100%", maxWidth: SHEET_WIDTH, alignSelf: "center", backgroundColor: t.v("panel") } as const;
  // The children drawn before the thread: the top edge, then each slice above it; and after it.
  let before = 1;
  let others = 0;
  let threads = 0;
  const drawn = Children.map(children, (child) => {
    if (child === null || child === undefined || typeof child === "boolean") return child;
    const own = isValidElement(child) && typeof child.type === "function" && (child.type as unknown as Record<symbol, unknown>)[DRAWS_SLICES] === true;
    if (!own) {
      others += 1;
      if (threads === 0) before += 1;
      return <Slice inset={false}>{child}</Slice>;
    }
    threads += 1;
    return <SheetHeadContext.Provider value={{ head: offset + before, count }}>{child}</SheetHeadContext.Provider>;
  });
  // What this sheet draws among the page's content children: its two edges, its slices, its thread's.
  const total = 2 + others + (threads > 0 ? threadSlices : 0);
  const tell = page?.count;
  useLayoutEffect(() => tell?.(total), [tell, total]);
  // The sheet whole, under its slices: its edge and its shadow, from the top edge to the bottom one —
  // hung from the top edge, so it is no child of the page of its own (`PageItemContext`). The edge is
  // positioned for it in a browser too, as every box is on a phone; left static, the backdrop stood
  // against a box further out and drew its edge and shadow round that instead (2026-12-04).
  const look = useLook();
  const [top, setTop] = useState<number | null>(null);
  const [bottom, setBottom] = useState<number | null>(null);
  const height = top !== null && bottom !== null ? Math.max(0, bottom - top) : 0;
  return (
    <>
      <View {...(sheet as object)} position="relative" height={12} marginTop={14} borderTopLeftRadius={12} borderTopRightRadius={12} {...(edge(t, { top: 1, right: 1, left: 1 }) as object)} onLayout={(e: LayoutChangeEvent) => setTop(e.nativeEvent.layout.y)}>
        {height > 0 ? (
          <View
            position="absolute"
            top={-1}
            left={-1}
            right={-1}
            height={height}
            pointerEvents="none"
            borderRadius={12}
            // No ground of its own: in a browser a box placed absolutely is painted over the slices after it,
            // and the sheet's ground covered the conversation (2026-12-01). Its edge and shadow only — the
            // shadow in a browser alone: react-native-windows paints a shadow under the whole of a box with
            // no ground, so on Windows the sheet's top lay under a grey film (2026-12-03, the person: "the
            // first message has a weird grey background to it").
            {...(edge(t, { top: 1, right: 1, bottom: 1, left: 1 }) as object)}
            {...((isWeb ? { boxShadow: look.scheme === "dark" ? "0px 1px 3px rgba(0, 0, 0, 0.35)" : "0px 1px 3px rgba(15, 20, 30, 0.06)" } : {}) as object)}
          />
        ) : null}
      </View>
      {drawn}
      <View
        {...(sheet as object)}
        {...(snug ? { height: 12 } : { minHeight: 22, flexGrow: 1, marginBottom: 22 })}
        borderBottomLeftRadius={12}
        borderBottomRightRadius={12}
        {...(edge(t, { right: 1, bottom: 1, left: 1 }) as object)}
        onLayout={(e: LayoutChangeEvent) => setBottom(e.nativeEvent.layout.y + e.nativeEvent.layout.height)}
      />
    </>
  );
}

/** The sheet alone — the second and third pages of a thread with a seam, which sit on the same page. */
export function Sheet({ children, dark }: { children: ReactNode; dark: boolean }): JSX.Element {
  const t = useTokens();
  return (
    <View
      width="100%"
      maxWidth={900}
      alignSelf="center"
      backgroundColor={t.v("panel") as never}
      borderRadius={12}
      overflow="hidden"
      {...(edge(t, { top: 1, right: 1, bottom: 1, left: 1 }) as object)}
      {...({ boxShadow: dark ? "0px 1px 3px rgba(0, 0, 0, 0.35)" : "0px 1px 3px rgba(15, 20, 30, 0.06)" } as object)}
    >
      {children}
    </View>
  );
}

/**
 * What the model is doing right now, in one of two places (`appearance.conversation.liveStatus`): a
 * pill over the thread's end (`LiveStatusPill`), or the composer's first line (`LiveStatusLine`). The
 * words, and who it waits on, are `liveStatusModel.ts`'s; both draw the same ones. Neither stands
 * between the thread and the box, so the thread's fade into the ground is its own.
 *
 *   the words           row, centred, gap 8, app 11.5/12.5, --dim, tabular
 *   the mark            the pulse; waiting for you, or to ask the model again: the pause mark (13, --warn; asleep, --dim); checking with auto: the
 *                       star (13, --accent)
 *   the verb            600, --accent (waiting for you, retrying: --warn)
 *   what it is on       the data voice, one line
 *   the jump            --accent, pressed to go back to the live edge
 */
function LiveStatusWords({ status, grow }: { status: LiveStatus; grow: boolean }): JSX.Element {
  const t = useTokens();
  const since = status.kind === "writing" || status.kind === "working" || status.kind === "retrying" || status.kind === "asleep" ? undefined : status.since;
  // A retry counts down to its next try, off the same clock.
  const elapsed = useElapsed(status.kind === "retrying" ? status.nextAt : since, true);
  const figure = statusFigureOf(status, elapsed);
  const tone = statusToneOf(status);
  const what = statusWhatOf(status);
  return (
    <>
      {tone === "asleep" ? <Icon name="pause" size={13} color={String(t.v("dim"))} /> : tone === "you" || tone === "retry" ? <Icon name="pause" size={13} color={String(t.v("warn"))} /> : tone === "check" ? <Icon name="star" size={13} color={String(t.v("accent"))} /> : <Pulse />}
      <Txt spec={{ ...LIVE_FACE, weight: 600, color: tone === "asleep" ? "dim" : tone === "you" || tone === "retry" ? "warn" : "accent" }} flexShrink={0}>
        {statusVerbOf(status)}
      </Txt>
      {what !== "" || grow ? (
        <Txt spec={{ ...LIVE_FACE, voice: "data" }} fontSize={t.scaled("size-app", 11.5 / 12.5)} ellip minWidth={0} {...(grow ? { flex: 1 } : { flexShrink: 1 })}>
          {what}
        </Txt>
      ) : null}
      {figure !== undefined ? (
        <Txt spec={LIVE_FACE} flexShrink={0}>
          {figure}
        </Txt>
      ) : null}
    </>
  );
}

const LIVE_FACE = { voice: "app" as const, scale: 11.5 / 12.5, color: "dim", tabular: true };

/** How tall the status pill stands over the thread, with the 8 under it: what the thread leaves free. */
export const LIVE_PILL_HEIGHT = 40;

/**
 * `LiveStatusPill`: the words on a pill, in the row the waits' pills stand in over the box
 * (`WaitPills`, design W3), first of them.
 *
 *   the pill            row, at most 560, radius 999, --panel, a 1px --line ring, 0 4 14
 *                       rgba(15,20,30,.12); waiting for you, retrying: --warn 10% into --panel, a --warn 30% into
 *                       --line ring, as a wait's pill
 *   its words           padding 5 14 5 12
 *   the jump            away from the live edge: a second compartment, a 1px --line before it, padding
 *                       0 12 0 10, app 11.5/12.5 --accent; hovered --fill-ghost-hover
 */
export function LiveStatusPill({ status, onJump }: { status: LiveStatus; onJump?: (() => void) | undefined }): JSX.Element {
  const t = useTokens();
  const you = statusToneOf(status) === "you" || statusToneOf(status) === "retry";
  return (
    <View
      flexDirection="row"
      alignItems="stretch"
      minWidth={0}
      flexShrink={1}
      maxWidth={560}
      borderRadius={999}
      overflow="hidden"
      backgroundColor={(you ? t.mix(t.v("warn"), 10, t.v("panel")) : t.v("panel")) as never}
      {...(edge(t, { top: 1, right: 1, bottom: 1, left: 1 }, you ? t.mix(t.v("warn"), 30, t.v("line")) : undefined) as object)}
      {...({ boxShadow: "0px 4px 14px rgba(15, 20, 30, 0.12)" } as object)}
    >
      <View role="status" flexDirection="row" alignItems="center" gap={8} minWidth={0} flexShrink={1} paddingVertical={5} paddingLeft={12} paddingRight={14}>
        <LiveStatusWords status={status} grow={false} />
      </View>
      {onJump !== undefined ? (
        <Press
          onPress={onJump}
          flexShrink={0}
          flexDirection="row"
          alignItems="center"
          paddingLeft={10}
          paddingRight={12}
          {...(edge(t, { left: 1 }) as object)}
          box={({ hovered }) => ({ backgroundColor: hovered ? t.v("fill-ghost-hover") : "transparent" }) as never}
        >
          <Txt spec={{ ...LIVE_FACE, color: "accent" }} numberOfLines={1}>
            Jump to live ↓
          </Txt>
        </Press>
      ) : null}
    </View>
  );
}

/**
 * `LiveStatusLine`: the words as the composer's first line, over what is being typed.
 *
 *   the line            row, padding 7 15 0; what it is on takes the room, the jump hard right
 *   waiting for you     padding 7 15, --warn 10% into --panel, the shell's top corners (21)
 */
export function LiveStatusLine({ status, onJump }: { status: LiveStatus; onJump?: (() => void) | undefined }): JSX.Element {
  const t = useTokens();
  const you = statusToneOf(status) === "you" || statusToneOf(status) === "retry";
  return (
    <View
      role="status"
      flexDirection="row"
      alignItems="center"
      gap={8}
      minWidth={0}
      paddingTop={7}
      paddingHorizontal={15}
      {...(you ? { paddingBottom: 7, borderTopLeftRadius: 21, borderTopRightRadius: 21, backgroundColor: t.mix(t.v("warn"), 10, t.v("panel")) as never } : {})}
    >
      <LiveStatusWords status={status} grow />
      {onJump !== undefined ? (
        <Press onPress={onJump} flexShrink={0} paddingHorizontal={2}>
          <Txt spec={{ ...LIVE_FACE, color: "accent" }} numberOfLines={1}>
            Jump to live ↓
          </Txt>
        </Press>
      ) : null}
    </View>
  );
}
