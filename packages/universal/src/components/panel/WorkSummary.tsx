import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX, type ReactNode } from "react";
import { ScrollView, useWindowDimensions, type LayoutChangeEvent, type ScrollViewInstance } from "react-native";
import { Text, View, isWeb } from "@tamagui/core";
import { approvalCallIndex } from "@jaira/ui/approvalCall";
import { ApprovalAskContext, WorkLookContext, useNow, useReadOnlyVerdicts } from "@jaira/ui/workSummaryContext";
import {
  ACTIVE_NAME,
  allOf,
  chipsOf,
  countOf,
  currentPhaseOf,
  isIdle,
  isQuiet,
  isUncounted,
  liveIndexOf,
  phasesOf,
  refusalWordsOf,
  refusedOf,
  runToneOf,
  askedCallOf,
  checkedAbove,
  secondsOf,
  sentenceOf,
  spanOf,
  thoughtLineOf,
  windowOf,
  type Said,
  type WorkChip,
  type WorkKind,
  type WorkRun,
} from "@jaira/ui/workSummary";
import { outOfView, pageTo, wheelOver, type Edges, type Spot } from "@jaira/ui/sidewaysRow";
import { retryingWordsOf } from "@jaira/ui/liveStatusModel";
import type { WorkEntry } from "@jaira/ui/transcript";
import { Press, Txt, edge, faceOf, useHover } from "@mist-weaver-framework/ui";
import { localRect, zoomOfElement } from "@mist-weaver-framework/ui";
import { useTokens, type Tokens } from "@mist-weaver-framework/ui";
import { Pulse } from "@mist-weaver-framework/ui";
import { RingEdge, shadowOf } from "@mist-weaver-framework/ui";
import { AskSpot } from "../chat/askSpot";
import { ApprovalSurface } from "../floats/ApprovalSurface";
import { Float } from "../floats/Float";
import { HoverFloatLayer, Tap, useHoverFloat, type HoverFloat } from "../floats/hoverFloat";
import { useDrawnWidth } from "@mist-weaver-framework/ui";
import { Icon, type IconName } from "./Icon";
import { ShellLine } from "./WorkRows";

/**
 * The work between two messages, summarised — a box of phases (a number, a name, a chip per kind of
 * work, the first line of its thinking, how many steps it took and how long, a chevron that opens its
 * rows under it), the latest steps of the phase in progress, and — where there is more than one phase —
 * the foot, "Every step", that opens every row in place. Everything that counts something opens the
 * rows it counts in a card: on hover under a pointer, on a press under a finger, where it is a modal a
 * press outside closes (`floats/hoverFloat.tsx`; the foot's own press opens its rows in place instead). What it says is `workSummary.ts`'s; the
 * settings, the read-only judge and the approval its host can answer are `workSummaryContext.ts`'s
 * providers. How it looks:
 *
 *   the summary     margin 6 −6 10
 *   the box         column, gap 2, padding 5 6, 1px --line but the bottom, radius 8 8 0 0, --panel-2 55%;
 *                   a lone phase's all round, radius 8 (no foot)
 *   a phase         radius 7; the current one --accent 5%, 3 under
 *   its head        row, centred, gap 8, at least 28 tall, padding 2 6
 *   its number      14 wide, right, data 600 10/12 (line normal), --tok-hint
 *   its name        92 wide, row, gap 5, app 600 12/12.5, --text (current --accent)
 *   "Earlier"       app 600 10/12.5 on 1, 0.07em, upper, --dim
 *   the chips       flex 0 1 auto, row, gap 4: a row that scrolls sideways, its scrollbar hidden; on web a
 *                   fade from under a side's count into the chips over 16, the wheel turned sideways over
 *                   it (then the page's, `sidewaysRow.ts`), and a drag with the middle button held moves
 *                   it; the phase in progress kept at its end
 *   a count         "+2" over the row's edge on a side with chips hidden: 22 tall, padding 0 7, round,
 *                   --panel with an inset 1px --line ring, app 500 11.5/12.5 --dim, tabular (hovered
 *                   --text on --panel-2); a press moves the row a screenful that way
 *   a chip          22 tall, padding 0 8 0 6, round, gap 5, the kind's hue 11% with an inset 1px ring at
 *                   22% (live: --accent, 1.5px); app 500 11.5/12.5 on 1, --text; its glyph 12 in the hue
 *   the thought     flex 1 1 0, row, gap 5, padding 0 3, radius 4, app 11.5/12.5 italic --dim; the glyph 11
 *                   --accent; hovered --text on --fill-ghost-hover
 *   its tail        pushed right, 8 before, row, centred, gap 4: the steps (padding 0 3, radius 4; hovered
 *                   --text on --fill-ghost-hover), "· how long", both data 10.5/12 (line normal) --dim
 *                   (current --accent), tabular; the chevron 20 × 20, radius 4, its glyph 13 --tok-hint
 *                   (hovered --text on --fill-ghost-hover), turned over while open
 *   its rows, open  margin 1 0 0 22, in place of the runs
 *   the runs        margin 1 0 0 22
 *   a run           row (the time, 18 for the glyph, the sentence in what is left, how long so far),
 *                   gap 6, centred, padding 2 6, radius 6, app 12/12.5 --text; live --accent 7%; failed
 *                   its glyph --bad; wait all --warn
 *   the foot        row, centred, gap 8, padding 1 12 1 10 (its tail under the phases'), 1px --line, radius 0 0 8 8 (bare 8; open 0;
 *                   bare and open 8 8 0 0), --panel-2 55%; "Every step" app 11.5/12.5 (line normal) --dim,
 *                   a press on it opens every row; then a phase's tail over every row, the time "so far"
 *                   while it works; hovered, the words --text on --panel-2
 *   every row, open padding 4 2 6, 1px --line but the top, radius 0 0 8 8
 *   the kept rows   6 above; the asking call's prompt under its own kept row when it is one of them
 *   a hover card    at most 560 (the window less 32), padding 6, 1px --line, radius 10, --panel, --lift;
 *                   its head row, spaced, 4 under, padding 4 8 6, a --line under, app 11/12.5 --dim;
 *                   it stays where it opened while its rows are unfolded (`settle`), and follows
 *                   what it was opened from when the page scrolls under it
 *   what opens one  the pointer over it, or the keyboard's focus on it (each is in the Tab order); with
 *                   no pointer that hovers, a press on it, and a press outside the card closes it
 *   a called row    22 in, hooked to the call above: 1.5px --line left and bottom, 9 × 17, −13 · −5
 */

interface Rows {
  rowOf: (index: number) => ReactNode;
}

/** `line-height: normal`: the keyword itself on web, where the browser works it out; the figure below on a phone. */
export function normalLineOf(t: Tokens, voice: "app" | "data", scale: number): Record<string, unknown> {
  return isWeb ? { lineHeight: "normal" } : { lineHeight: `${normalLine(t, voice, scale)}px` };
}

/** `line-height: normal` as Blink works it out for one font at one size: its ascent and descent, each rounded. */
export function normalLine(t: Tokens, voice: "app" | "data", scale: number): number {
  const size = Number(t.scaled(`size-${voice}`, scale)) || 12;
  return voice === "app" ? Math.round(size * 0.992) + Math.round(size * 0.31) : Math.round(size * 1.02) + Math.round(size * 0.3);
}

/** The hue a kind of work is drawn in, by token. */
const HUES: Record<WorkKind, string> = {
  think: "accent",
  read: "ws-read",
  search: "ws-search",
  write: "ws-write",
  run: "ws-run",
  git: "ws-run",
  web: "ws-web",
  agent: "ws-tool",
  tool: "ws-tool",
  wait: "warn",
  note: "tok-hint",
  approval: "tok-hint",
  check: "accent",
};
function hueOfKind(t: Tokens, kind: WorkKind): string {
  return String(t.v(HUES[kind]));
}

type HoverCard = HoverFloat;

/** In the Tab order (web): what opens a card under the pointer opens it under the keyboard's focus too. */
const REACHED: Record<string, unknown> = isWeb ? { tabIndex: 0 } : {};

/** The float a hover card is — placed under its anchor, in the layer over everything. */
function Card({ hover, label, strong = false, count, children }: { hover: HoverCard; label: string; strong?: boolean; count?: string | undefined; children: ReactNode }): JSX.Element | null {
  const t = useTokens();
  const win = useWindowDimensions();
  if (!hover.open) return null;
  const card = (
    <Float
      anchor={hover.rect ?? { left: 0, top: 0, right: 0, bottom: 0 }}
      side="below"
      settle
      width={560}
      maxWidth={win.width - 32}
      padding={6}
      borderWidth={1}
      borderStyle="solid"
      borderColor={t.v("line") as never}
      borderRadius={10}
      backgroundColor={t.v("panel") as never}
      pointerEvents="auto"
      {...({ boxShadow: String(t.v("lift")) } as object)}
      {...hover.cardBind}
    >
      <View flexDirection="row" justifyContent="space-between" gap={10} marginBottom={4} paddingTop={4} paddingHorizontal={8} paddingBottom={6} {...(edge(t, { bottom: 1 }) as object)}>
        <Txt spec={{ voice: "app", scale: 11 / 12.5, ...(strong ? { weight: 600, color: "text" } : { color: "dim" }) }}>{label}</Txt>
        {count !== undefined ? <Txt spec={{ voice: "app", scale: 11 / 12.5, color: "dim" }}>{count}</Txt> : null}
      </View>
      {/* Taller than the screen it scrolls inside: the box's own `overflow` does on web; a phone's needs a scroller. */}
      {isWeb ? children : <ScrollView nestedScrollEnabled>{children}</ScrollView>}
    </Float>
  );
  return <HoverFloatLayer hover={hover}>{card}</HoverFloatLayer>;
}

/** A row in a list of rows: a call a tool made sits under the call that made it. */
export function Nested({ entry, children }: { entry: WorkEntry | undefined; children: ReactNode }): JSX.Element {
  const t = useTokens();
  if (entry === undefined || entry.kind !== "tool" || entry.calledBy === undefined) return <View minWidth={0}>{children}</View>;
  return (
    <View position="relative" marginLeft={22} minWidth={0}>
      <View position="absolute" left={-13} top={-5} height={17} width={9} pointerEvents="none" borderBottomLeftRadius={6} {...(edge(t, { left: 1.5, bottom: 1.5 }) as object)} />
      {children}
    </View>
  );
}

/** The rows a card stands for, as the transcript draws them, in a column with no margins. */
function RowsList({ indices, rowOf, entries }: Rows & { indices: readonly number[]; entries?: readonly WorkEntry[] | undefined }): JSX.Element {
  return (
    <View flexDirection="column" minWidth={0}>
      {indices.map((i) => (
        <Nested key={i} entry={entries?.[i]}>
          {rowOf(i)}
        </Nested>
      ))}
    </View>
  );
}

const lines = (n: number): string => (n === 1 ? "1 line" : `${n} lines`);

/** `SaidText`: a run's sentence — words, and code in the data voice (a shell line in its parts' colours). */
export function SaidText({ said }: { said: readonly Said[] }): JSX.Element {
  const t = useTokens();
  const size = t.scaled("size-data", 11 / 12);
  return (
    <>
      {said.map((part, i) =>
        "code" in part ? (
          <Text key={i} {...(faceOf(t, "data", 400, size) as object)} fontSize={size as never} color={t.v("dim") as never}>
            {part.shell === true ? <ShellLine line={part.code} /> : part.code}
          </Text>
        ) : (
          <Text key={i}>{part.text}</Text>
        ),
      )}
    </>
  );
}

function Chip({ chip, rowOf }: Rows & { chip: WorkChip }): JSX.Element {
  const t = useTokens();
  const hover = useHoverFloat();
  // Red when any of it did not do its work — broke, refused or unanswered (2026-10-24, D+E).
  const hue = chip.live ? String(t.v("accent")) : chip.failed + chip.denied + chip.notRun > 0 ? String(t.v("bad")) : hueOfKind(t, chip.kind);
  const [hovered, setHovered] = useState(false);
  const on = hover.open || hovered;
  const ring = `inset 0px 0px 0px ${chip.live ? 1.5 : 1}px ${chip.live ? hue : t.mix(hue, 22, "transparent")}`;
  return (
    <>
      <Tap hover={hover} style={{ flexShrink: 0 }}>
      <View
        ref={hover.anchor as never}
        testID="ws-chip"
        flexShrink={0}
        flexDirection="row"
        alignItems="center"
        gap={5}
        height={22}
        paddingLeft={6}
        paddingRight={8}
        borderRadius={999}
        backgroundColor={t.mix(hue, on ? 20 : 11, "transparent") as never}
        {...(shadowOf(ring) as object)}
        {...REACHED}
        {...(hover.hovers
          ? {
              ...hover.bind,
              onMouseEnter: () => {
                setHovered(true);
                (hover.bind.onMouseEnter as () => void)();
              },
              onMouseLeave: () => {
                setHovered(false);
                (hover.bind.onMouseLeave as () => void)();
              },
            }
          : {})}
      >
        <RingEdge shadow={ring} radius={999} />
        {chip.live ? <Pulse color="accent" /> : <Icon name={chip.icon as IconName} size={12} color={hue} />}
        <Txt spec={{ voice: "app", scale: 11.5 / 12.5, weight: 500, color: "text", lineHeight: 1 }} numberOfLines={1}>
          {chip.label}
        </Txt>
        {chip.failed > 0 ? (
          <Txt spec={{ voice: "data", scale: 10 / (Number(t.scaled("size-data", 1)) || 12), weight: 700, color: "bad", lineHeight: 1 }}>
            {`${chip.failed}✕`}
          </Txt>
        ) : null}
        {chip.denied > 0 ? (
          <View flexDirection="row" alignItems="center" gap={2}>
            <Icon name="lock" size={10} color={String(t.v("bad"))} />
            <Txt spec={{ voice: "data", scale: 10 / (Number(t.scaled("size-data", 1)) || 12), weight: 700, color: "bad", lineHeight: 1 }}>
              {`${chip.denied}`}
            </Txt>
          </View>
        ) : null}
        {chip.notRun > 0 ? (
          <Txt spec={{ voice: "data", scale: 10 / (Number(t.scaled("size-data", 1)) || 12), weight: 700, color: "bad", lineHeight: 1 }}>
            {`${chip.notRun}–`}
          </Txt>
        ) : null}
      </View>
      </Tap>
      <Card hover={hover} label={chip.title ?? chip.label} strong={chip.title !== undefined} count={chip.counted ?? lines(chip.indices.length)}>
        <RowsList indices={chip.indices} rowOf={rowOf} />
      </Card>
    </>
  );
}

/** Between two chips. */
const CHIP_GAP = 4;
/**
 * The fade from under a side's count into the chips — web only: a phone has no mask, and its counts
 * stand on their own ground over the chips.
 */
const CHIP_FADE = 16;
/** A count's width until it is drawn: "+1" in the app face. */
const COUNT_WIDTH = 28;

/** The chip rows on the page, and when the page last took a wheel turn (web): a turn over a row soon after is still the page's. */
const chipRows = new Set<HTMLElement>();
let pageWheelAt = -Infinity;
let pageWheelHeard = false;
function hearPageWheel(): void {
  if (pageWheelHeard || typeof window === "undefined") return;
  pageWheelHeard = true;
  window.addEventListener(
    "wheel",
    (e) => {
      const over = e.target instanceof Node ? e.target : null;
      if (over === null || ![...chipRows].some((row) => row.contains(over))) pageWheelAt = performance.now();
    },
    { capture: true, passive: true },
  );
}

/** What moves a row of chips along on web besides its own scrolling: the mouse wheel turned sideways, and a drag with the middle button held. */
function moveAlong(node: HTMLElement): () => void {
  hearPageWheel();
  chipRows.add(node);
  const onWheel = (e: WheelEvent): void => {
    const now = performance.now();
    const took = wheelOver(e, { x: node.scrollLeft, width: node.clientWidth, max: node.scrollWidth - node.clientWidth }, now - pageWheelAt);
    if (took.to === "page") pageWheelAt = now;
    if (took.to !== "row") return;
    e.preventDefault();
    node.scrollLeft += took.by;
  };
  let drag: { id: number; x: number; left: number } | undefined;
  const onDown = (e: PointerEvent): void => {
    if (e.button !== 1) return;
    e.preventDefault();
    drag = { id: e.pointerId, x: e.clientX, left: node.scrollLeft };
    node.setPointerCapture(e.pointerId);
    node.style.cursor = "grabbing";
  };
  const onMove = (e: PointerEvent): void => {
    if (drag !== undefined && drag.id === e.pointerId) node.scrollLeft = drag.left - (e.clientX - drag.x) / zoomOfElement(node);
  };
  const onUp = (e: PointerEvent): void => {
    if (drag === undefined || drag.id !== e.pointerId) return;
    drag = undefined;
    node.style.cursor = "";
    if (node.hasPointerCapture(e.pointerId)) node.releasePointerCapture(e.pointerId);
  };
  // A middle press would otherwise start the browser's own autoscroll.
  const onMouseDown = (e: MouseEvent): void => {
    if (e.button === 1) e.preventDefault();
  };
  node.addEventListener("wheel", onWheel, { passive: false });
  node.addEventListener("pointerdown", onDown);
  node.addEventListener("pointermove", onMove);
  node.addEventListener("pointerup", onUp);
  node.addEventListener("pointercancel", onUp);
  node.addEventListener("mousedown", onMouseDown);
  return () => {
    chipRows.delete(node);
    node.removeEventListener("wheel", onWheel);
    node.removeEventListener("pointerdown", onDown);
    node.removeEventListener("pointermove", onMove);
    node.removeEventListener("pointerup", onUp);
    node.removeEventListener("pointercancel", onUp);
    node.removeEventListener("mousedown", onMouseDown);
  };
}

/**
 * "+2": how many chips are hidden on that side of the row; a press brings them in. It lies over the
 * row's edge, on a ground of its own, so it never moves or narrows the row (`sidewaysRow.ts`).
 */
function More({ n, before, onPress, onWidth }: { n: number; before: boolean; onPress: () => void; onWidth?: ((width: number) => void) | undefined }): JSX.Element {
  const t = useTokens();
  const which = n === 1 ? "the chip" : `the ${n} chips`;
  return (
    <Press
      onPress={onPress}
      label={`Show ${which} ${before ? "before" : "after"}`}
      position="absolute"
      top={0}
      {...(before ? { left: 0 } : { right: 0 })}
      zIndex={1}
      height={22}
      paddingHorizontal={7}
      borderRadius={999}
      alignItems="center"
      justifyContent="center"
      {...(onWidth !== undefined ? { onLayout: (e: LayoutChangeEvent) => onWidth(e.nativeEvent.layout.width) } : {})}
      {...(shadowOf(`inset 0px 0px 0px 1px ${String(t.v("line"))}`) as object)}
      box={({ hovered }) => ({ backgroundColor: hovered ? t.v("panel-2") : t.v("panel") })}
    >
      {({ hovered }) => (
        <>
          <RingEdge shadow={`inset 0px 0px 0px 1px ${String(t.v("line"))}`} radius={999} />
          <Txt spec={{ voice: "app", scale: 11.5 / 12.5, weight: 500, color: hovered ? "text" : "dim", lineHeight: 1, tabular: true }}>
            {`+${n}`}
          </Txt>
        </>
      )}
    </Press>
  );
}

/**
 * A phase's chips: a row that scrolls sideways when they do not fit, with a count on each side of how
 * many are out of view. `follow`: the phase in progress — its row is kept at its end, its newest chips
 * in view, until it is done.
 */
function Chips({ entries, indices, live, follow, rowOf }: Rows & { entries: readonly WorkEntry[]; indices: readonly number[]; live?: number | undefined; follow: boolean }): JSX.Element | null {
  const chips = chipsOf(entries, indices, live);
  const scroller = useRef<ScrollViewInstance>(null);
  const node = useRef<HTMLElement | null>(null);
  const widths = useRef(new Map<string, number>());
  const view = useRef({ x: 0, width: 0, content: 0 });
  const [hidden, setHidden] = useState({ before: 0, after: 0 });
  // What the counts say, as last told: `recount` sets the state only when it differs from this.
  const told = useRef(hidden);
  /*
   * How wide each side's count is drawn: what it covers of the row. Not state: measured once a count is
   * drawn, it is recounted on the spot, and the state moves only when a count's number does — not a
   * render for the width and another for its recount.
   */
  const covered = useRef<Edges>({ left: COUNT_WIDTH, right: COUNT_WIDTH });
  // Whether each side's count has been measured since it came up (`measured`).
  const risen = useRef({ left: false, right: false });
  // Where each chip lies along the row, from the widths drawn: a chip moved by one before it growing is not told.
  const spots = (): Spot[] => {
    // On web, read off the row itself (the scroller's content box, a box per chip): see the chips below.
    const drawn = isWeb ? (node.current?.firstElementChild?.children as HTMLCollectionOf<HTMLElement> | undefined) : undefined;
    let x = 0;
    return chips.map((chip, i) => {
      // The width as drawn, fractions kept (`offsetWidth` rounds, and a long row adds the roundings up).
      const w = drawn !== undefined ? (drawn[i] !== undefined ? localRect(drawn[i]).width : 0) : (widths.current.get(chip.key) ?? 0);
      const spot = { x, w };
      x += w + CHIP_GAP;
      return spot;
    });
  };
  const recount = (): void => {
    const next = outOfView(spots(), view.current, covered.current);
    const was = told.current;
    // Not `setHidden(was => …)`: an updater that hands back the same state is still a render queued.
    if (was.before === next.before && was.after === next.after) return;
    told.current = next;
    setHidden(next);
  };
  // The fade, on the scrolling box itself (it stays put while the chips move under it): none under a
  // side's count, then the chips coming in over CHIP_FADE.
  const fade = (): void => {
    const el = node.current;
    if (el === null) return;
    const left = told.current.before > 0;
    const right = told.current.after > 0;
    const l = left ? covered.current.left : 0;
    const r = right ? covered.current.right : 0;
    const image =
      left || right
        ? `linear-gradient(to right, transparent ${l}px, #000 ${left ? l + CHIP_FADE : 0}px, #000 calc(100% - ${right ? r + CHIP_FADE : 0}px), transparent calc(100% - ${r}px))`
        : "";
    el.style.setProperty("mask-image", image);
    el.style.setProperty("-webkit-mask-image", image);
  };
  const toEnd = (): void => {
    if (follow) scroller.current?.scrollToEnd({ animated: false });
  };
  const page = (dir: 1 | -1): void => {
    const v = view.current;
    const clear = isWeb ? CHIP_FADE : 4;
    const inset = { left: covered.current.left + clear, right: covered.current.right + clear };
    const to = pageTo(spots(), { x: v.x, width: v.width, max: Math.max(0, v.content - v.width) }, dir, inset);    scroller.current?.scrollTo({ x: to, animated: true });
  };
  /*
   * A count's width, measured. While that side's count stays up, what it covers only grows: a count's
   * width is not its number's size — "+7" was drawn 26.1 wide and "+6" 27.7 in a row 76 wide
   * (2026-11-24) — so the narrower "+7" let a chip out, which made it "+6", which covered the chip
   * again, without end, until React stopped drawing (its error #185). Never narrower, the count settles
   * at the most it has needed; a chip under the slack is under the count's fade.
   */
  const measured = (side: keyof Edges) => (drawn: number): void => {
    const width = risen.current[side] ? Math.max(covered.current[side], drawn) : drawn;
    risen.current[side] = true;
    if (Math.abs(covered.current[side] - width) < 0.5) return;
    covered.current = { ...covered.current, [side]: width };
    recount();
    fade();
  };
  /*
   * On web each side's count is measured here, once it is drawn and whenever its number changes, rather
   * than by `onLayout`, which Tamagui answers there with a poll for as long as the count is up (see the
   * chips below). Its width changes only with its number. A phone measures it with `onLayout` (`More`).
   */
  useLayoutEffect(() => {
    // A side with no count forgets what its count covered: the next one is measured afresh.
    if (hidden.before === 0) risen.current.left = false;
    if (hidden.after === 0) risen.current.right = false;
    const row = isWeb ? node.current?.parentElement : undefined;
    if (row !== null && row !== undefined) {
      for (const [side, end] of [["left", "before"], ["right", "after"]] as const) {
        const count = row.querySelector<HTMLElement>(`:scope > [aria-label^="Show the"][aria-label$=" ${end}"]`);
        if (count !== null) measured(side)(localRect(count).width);
      }
    }
    fade();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hidden.before, hidden.after]);
  const empty = chips.length === 0;
  useEffect(() => {
    if (!isWeb || empty) return undefined;
    const found = (scroller.current as unknown as { getScrollableNode?: () => HTMLElement | null } | null)?.getScrollableNode?.() ?? null;
    node.current = found;
    fade();
    return found === null ? undefined : moveAlong(found);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empty]);
  useEffect(toEnd, [follow]);
  if (empty) return null;
  return (
    <View position="relative" flexGrow={0} flexShrink={1} minWidth={0} flexDirection="row" alignItems="center">
      <ScrollView
        ref={scroller}
        horizontal
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        style={{ flexGrow: 0, flexShrink: 1, minWidth: 0 }}
        contentContainerStyle={{ alignItems: "center", gap: CHIP_GAP }}
        onLayout={(e) => {
          view.current.width = e.nativeEvent.layout.width;
          recount();
          toEnd();
        }}
        onContentSizeChange={(w) => {
          view.current.content = w;
          // A chip came, went or changed width: the row's content did too (web reads the widths here).
          recount();
          toEnd();
        }}
        onScroll={(e) => {
          view.current.x = e.nativeEvent.contentOffset.x;
          recount();
        }}
      >
        {chips.map((chip) => (
          <View
            key={chip.key}
            flexShrink={0}
            /*
             * A phone is told each chip's width. Web is not: Tamagui's `onLayout` there is a poll — every
             * tenth frame or so it measures every element that has one, for as long as it is mounted —
             * and a long conversation's chips were most of them (about 500 in one with 29 mock-ups,
             * 2026-11-22), the window busy while nothing moved. `spots` reads the widths off the row.
             */
            {...(isWeb
              ? {}
              : {
                  onLayout: (e: LayoutChangeEvent) => {
                    widths.current.set(chip.key, e.nativeEvent.layout.width);
                    recount();
                  },
                })}
          >
            <Chip chip={chip} rowOf={rowOf} />
          </View>
        ))}
      </ScrollView>
      {hidden.before > 0 ? <More n={hidden.before} before onPress={() => page(-1)} onWidth={isWeb ? undefined : measured("left")} /> : null}
      {hidden.after > 0 ? <More n={hidden.after} before={false} onPress={() => page(1)} onWidth={isWeb ? undefined : measured("right")} /> : null}
    </View>
  );
}

/** `ThoughtLine`: the first line of a phase's reasoning, cut off before the time; the whole of it on hover. */
function ThoughtLine({ entries, indices }: { entries: readonly WorkEntry[]; indices: readonly number[] }): JSX.Element | null {
  const t = useTokens();
  const line = thoughtLineOf(entries, indices);
  const hover = useHoverFloat();
  if (line === undefined) return <View flexGrow={1} flexShrink={1} flexBasis={0} />;
  return (
    <>
      <Tap hover={hover} style={{ flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 }}>
      <View
        ref={hover.anchor as never}
        flexGrow={1}
        flexShrink={1}
        flexBasis={0}
        minWidth={0}
        flexDirection="row"
        alignItems="center"
        gap={5}
        overflow="hidden"
        paddingHorizontal={3}
        borderRadius={4}
        backgroundColor={(hover.open ? t.v("fill-ghost-hover") : "transparent") as never}
        {...REACHED}
        {...hover.bind}
      >
        <Icon name="think" size={11} color={String(t.v("accent"))} />
        <Txt spec={{ voice: "app", scale: 11.5 / 12.5, italic: true, color: hover.open ? "text" : "dim" }} ellip minWidth={0} flexShrink={1}>
          {line.first}
        </Txt>
      </View>
      </Tap>
      <Card hover={hover} label="Thinking">
        <Txt spec={{ voice: "app", scale: 12.5 / 12.5, italic: true, color: "text", lineHeight: 1.55 }} whiteSpace="pre-wrap" paddingTop={4} paddingHorizontal={8} paddingBottom={6}>
          {line.full}
        </Txt>
      </Card>
    </>
  );
}

/** One of the phase's latest rows: consecutive calls of one kind, said in a sentence. */
function RunRow({ entries, run, live, now, clock, rowOf, below }: Rows & { entries: readonly WorkEntry[]; run: WorkRun; live?: number | undefined; now: number; clock: (at?: number) => string; below?: ReactNode }): JSX.Element {
  const t = useTokens();
  const hover = useHoverFloat();
  const { said, now: doing } = sentenceOf(entries, run, live);
  const running = doing !== undefined;
  // What did not do its work, by why: broke, refused, or nobody answered (2026-10-24, D+E).
  const failedCount = run.rows.filter((i) => {
    const e = entries[i]!;
    return e.kind === "tool" && e.ok === false && e.refused === undefined;
  }).length;
  const deniedCount = run.rows.filter((i) => refusedOf(entries[i]!)?.kind === "denied").length;
  const notRunCount = run.rows.filter((i) => refusedOf(entries[i]!)?.kind === "not run").length;
  // Who stopped a lone call, after its pill: "by the permission set", "nobody answered".
  const lone = run.rows.length === 1 ? refusedOf(entries[run.rows[0]!]!) : undefined;
  const thoughtMs = run.thoughts.reduce((sum, i) => {
    const e = entries[i]!;
    return sum + (e.kind === "thought" ? (e.durationMs ?? 0) : 0);
  }, 0);
  // The agent's bookkeeping is in the row's card, and counted nowhere.
  const noted = run.notes.filter((i) => !isUncounted(entries[i]!)).length;
  const first = entries[run.rows[0]!]!;
  const startedAt = live !== undefined ? entries[live]!.at : undefined;
  // Its subagent's model did not answer and is being asked again: more than how long it has been.
  const at = live !== undefined ? entries[live] : undefined;
  const retrying = at?.kind === "tool" ? at.retrying : undefined;
  const wait = run.kind === "wait";
  // Waiting for YOU is the waiting amber (the status line's, the board's); a check, the ink of its verdict.
  const tone = runToneOf(entries, run, live);
  const yours = running && tone === "warn";
  const live_ = yours ? "warn" : "accent";
  const iconInk = failedCount + deniedCount + notRunCount > 0 ? "bad" : wait ? "warn" : (tone ?? "dim");
  const kind = chipsOf(entries, run.rows)[0]?.icon ?? "tool";
  return (
    <>
      <View flexDirection="row" alignItems="center" gap={6} minWidth={0} paddingVertical={2} paddingHorizontal={6} borderRadius={6} backgroundColor={(running ? t.mix(t.v(live_), yours ? 12 : 7, "transparent") : "transparent") as never}>
        <Txt spec={{ voice: "data", scale: 10 / 12, color: "tok-hint", tabular: true }} {...normalLineOf(t, "data", 10 / 12)} flexShrink={0}>
          {clock(first.at)}
        </Txt>
        <View width={18} flexShrink={0} flexDirection="row" justifyContent="center">
          {yours ? <Icon name="pause" size={13} color={String(t.v("warn"))} /> : running ? <Pulse color="dim" /> : <Icon name={kind as IconName} size={13} color={String(t.v(iconInk))} />}
        </View>
        <View flex={1} minWidth={0} flexDirection="row" alignItems="center" gap={6}>
          <Tap hover={hover} style={{ flexGrow: 0, flexShrink: 1, minWidth: 0 }}>
          <View ref={hover.anchor as never} flexGrow={0} flexShrink={1} minWidth={0} borderRadius={4} {...REACHED} {...hover.bind}>
            <Txt spec={{ voice: "app", scale: 12 / 12.5, color: wait ? "warn" : (tone ?? "text") }} ellip>
              <SaidText said={said} />
              {doing !== undefined ? (
                <Text color={t.v(live_) as never} {...(yours ? { fontWeight: "600" as never } : {})}>
                  <SaidText said={doing} />
                </Text>
              ) : null}
            </Txt>
          </View>
          </Tap>
          {failedCount > 0 ? (
            <View flexShrink={0} paddingHorizontal={5} borderRadius={4} backgroundColor={t.mix(t.v("bad"), 12, "transparent") as never}>
              <Txt spec={{ voice: "app", scale: 11 / 12.5, weight: 600, color: "bad" }}>{`${failedCount} failed`}</Txt>
            </View>
          ) : null}
          {deniedCount > 0 ? (
            <View flexShrink={0} flexDirection="row" alignItems="center" gap={3} paddingHorizontal={5} borderRadius={4} backgroundColor={t.mix(t.v("bad"), 12, "transparent") as never}>
              <Icon name="lock" size={10} color={String(t.v("bad"))} />
              <Txt spec={{ voice: "app", scale: 11 / 12.5, weight: 600, color: "bad" }}>{`${deniedCount} denied`}</Txt>
            </View>
          ) : null}
          {notRunCount > 0 ? (
            <View flexShrink={0} paddingHorizontal={5} borderRadius={4} backgroundColor={t.mix(t.v("bad"), 12, "transparent") as never}>
              <Txt spec={{ voice: "app", scale: 11 / 12.5, weight: 600, color: "bad" }}>{`– ${notRunCount} not run`}</Txt>
            </View>
          ) : null}
          {lone !== undefined ? (
            <Txt spec={{ voice: "app", scale: 11 / 12.5, color: "dim" }} flexShrink={0} numberOfLines={1}>
              {refusalWordsOf(lone, true)}
            </Txt>
          ) : null}
          {thoughtMs > 0 ? (
            <View flexShrink={0} flexDirection="row" alignItems="center" gap={3}>
              <Icon name="think" size={11} color={String(t.v("dim"))} />
              <Txt spec={{ voice: "app", scale: 10.5 / 12.5, color: "dim" }}>{secondsOf(thoughtMs)}</Txt>
            </View>
          ) : null}
          {noted > 0 ? (
            <Txt spec={{ voice: "app", scale: 10.5 / 12.5, color: "dim" }} flexShrink={0}>
              {`+${noted} system`}
            </Txt>
          ) : null}
        </View>
        <Txt spec={{ voice: "data", scale: 10.5 / 12, color: live_, tabular: true }} {...normalLineOf(t, "data", 10.5 / 12)} flexShrink={0}>
          {running && retrying !== undefined ? retryingWordsOf(retrying) : running && startedAt !== undefined ? secondsOf(Math.max(0, now - startedAt)) : ""}
        </Txt>
      </View>
      {below}
      <Card hover={hover} label={running ? "Now" : "These steps"} count={lines(allOf(run).length)}>
        <RowsList indices={allOf(run)} rowOf={rowOf} entries={entries} />
      </Card>
    </>
  );
}

/**
 * Below this width the prompt under a row stands at the summary's edge (`afterRow`'s indent) rather than
 * at the row's text: in a side panel the deeper indent left the prompt a column a word wide.
 */
const NARROW_SUMMARY = 520;

/** The approval the step waits on, under its row. */
function Ask({ children, afterRow }: { children: ReactNode; afterRow: boolean }): JSX.Element {
  const t = useTokens();
  return (
    <View
      marginTop={4}
      marginBottom={8}
      marginLeft={afterRow ? 30 : 104}
      paddingVertical={10}
      paddingHorizontal={12}
      borderWidth={1}
      borderStyle="solid"
      borderColor={t.v("line") as never}
      borderRadius={10}
      backgroundColor={t.v("panel") as never}
      minWidth={0}
    >
      {children}
    </View>
  );
}

/**
 * A summary's foot: "Every step", and the tail every phase has (its `children`). Lit under the pointer
 * — which is its own to know: kept in the summary, every chip, card and row of it was drawn again as the
 * pointer came onto its foot and again as it left (277 components each way in one summary, 45–57 ms of
 * the window's JavaScript on Windows, 2026-12-02).
 */
function Foot({ radius, wash, open, onToggle, children }: { radius: Record<string, unknown>; wash: string; open: boolean; onToggle: () => void; children: ReactNode }): JSX.Element {
  const t = useTokens();
  const [hovered, hover] = useHover();
  return (
    <View
      flexDirection="row"
      alignItems="center"
      gap={8}
      minWidth={0}
      paddingVertical={1}
      paddingLeft={10}
      paddingRight={12}
      borderWidth={1}
      borderStyle="solid"
      borderColor={t.v("line") as never}
      {...radius}
      backgroundColor={(hovered ? t.v("panel-2") : wash) as never}
      {...hover}
    >
      <Press onPress={onToggle} focusable={false} {...({ "aria-expanded": open } as object)} flex={1} alignSelf="stretch" minWidth={0} justifyContent="center">
        <Txt spec={{ voice: "app", scale: 11.5 / 12.5, color: hovered ? "text" : "dim" }} {...normalLineOf(t, "app", 11.5 / 12.5)} minWidth={0}>
          Every step
        </Txt>
      </Press>
      {children}
    </View>
  );
}

/**
 * One stretch of work, summarised. `working`: the agent is still at it. `kept`: the rows no summary may
 * hide, drawn under it. `rowOf` draws one entry as the transcript's own row.
 */
export function WorkSummary({ entries, working, kept, rowOf, clock }: Rows & { entries: readonly WorkEntry[]; working: boolean; kept: readonly number[]; clock: (at?: number) => string }): JSX.Element {
  const t = useTokens();
  const look = useContext(WorkLookContext);
  const [open, setOpen] = useState(false);
  // The phases opened under their heads, each by its first line.
  const [opened, setOpened] = useState<ReadonlySet<number>>(() => new Set());
  const toggle = (at: number): void =>
    setOpened((was) => {
      const next = new Set(was);
      if (!next.delete(at)) next.add(at);
      return next;
    });
  const live = useMemo(() => liveIndexOf(entries, working), [entries, working]);
  const now = useNow(working);
  const all = useMemo(() => entries.map((_, i) => i), [entries]);
  const dropIdle = look.notes !== "show";
  const { verdicts, heard } = useReadOnlyVerdicts(entries);
  const phases = useMemo(() => {
    if (look.phases) return phasesOf(entries, { merge: look.thinking ? "withheld" : "all", dropIdle, verdicts });
    return dropIdle && isIdle(entries, all) ? [] : [{ name: undefined, indices: all }];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, look.phases, look.thinking, dropIdle, all, verdicts, heard]);
  const counted = (indices: readonly number[]): number[] => (look.notes === "hide" ? indices.filter((i) => !isQuiet(entries[i]!)) : [...indices]);
  const currentAt = currentPhaseOf(phases, live, working);
  const whole = spanOf(entries, all);
  const took = whole.start === undefined ? undefined : (working ? now : (whole.end ?? whole.start)) - whole.start;
  const ask = useContext(ApprovalAskContext);
  // A request found in the record after the app closed under it is asked with nothing working: the
  // agent that asked is gone until the answer continues it.
  const askAt = ask !== undefined && (working || ask.pending.recovered === true) ? approvalCallIndex(entries, ask.pending.requestId) : -1;
  // How wide the summary is drawn: a side panel is too narrow for the prompt to stand at a row's text.
  // Measured only while it asks: a width arriving draws the summary again, and every summary of a
  // thread did so as it was drawn (2026-12-01).
  const [width, widthProps] = useDrawnWidth();
  const measuring = askAt >= 0 ? widthProps : {};
  const narrow = width !== undefined && width < NARROW_SUMMARY;
  const prompt = (afterRow: boolean): ReactNode =>
    askAt >= 0 && ask !== undefined ? (
      <Ask afterRow={afterRow || narrow}>
        {/* A function's question sits under the check that put it, whose row says why: not said twice. */}
        <AskSpot id={ask.pending.requestId}>
          <ApprovalSurface key={ask.pending.requestId} pending={ask.pending} onDecide={ask.onDecide} heading={false} reasons={!checkedAbove(entries, askAt)} />
        </AskSpot>
      </Ask>
    ) : null;
  let promptPlaced = false;
  const bare = phases.length === 0;
  // One phase is the whole stretch: its own count, time and list say what the foot would, so there is no
  // foot — and its list is every line, the notes a dropped phase held among them.
  const lone = phases.length === 1;
  const everyOpen = open && !lone;
  const rowsOfPhase = (phase: { indices: readonly number[] }): readonly number[] => (lone ? all : phase.indices);
  // The lines drawn in an opened phase are not drawn again below the summary.
  const unfolded = new Set(phases.filter((phase) => opened.has(phase.indices[0]!)).flatMap(rowsOfPhase));
  const listed = (i: number): boolean => everyOpen || unfolded.has(i);
  // The asking call kept under the summary (a shell command has no result until it is answered, so it is
  // always kept): its prompt goes under that row, the call's last place on the page. Under the phase's
  // latest line instead, every row kept after it — a background command's live terminal — stood between
  // the prompt and the live edge, and the page, pinned there, showed the call without it (2026-12-06).
  // The call is the one the approval is ABOUT (`askedCallOf`): the approval is a call of its own, nested
  // under it, and is never kept.
  const askedAt = askAt >= 0 ? askedCallOf(entries, askAt) : -1;
  const askKept = askedAt >= 0 && kept.includes(askedAt) && !listed(askedAt);
  const wash = t.mix(t.v("panel-2"), 55, "transparent");
  const footRadius = open ? (bare ? { borderTopLeftRadius: 8, borderTopRightRadius: 8, borderBottomLeftRadius: 0, borderBottomRightRadius: 0 } : { borderRadius: 0 }) : bare ? { borderRadius: 8 } : { borderTopLeftRadius: 0, borderTopRightRadius: 0, borderBottomLeftRadius: 8, borderBottomRightRadius: 8 };
  return (
    <View testID="work-summary" marginTop={6} marginHorizontal={-6} marginBottom={10} minWidth={0} {...(measuring as object)}>
      {bare ? null : (
        <View
          flexDirection="column"
          gap={2}
          paddingVertical={5}
          paddingHorizontal={6}
          {...(lone ? { borderRadius: 8 } : { borderTopLeftRadius: 8, borderTopRightRadius: 8 })}
          backgroundColor={wash as never}
          minWidth={0}
          {...(edge(t, lone ? { top: 1, right: 1, bottom: 1, left: 1 } : { top: 1, right: 1, left: 1 }) as object)}
        >
          {phases.map((phase, n) => {
            const current = n === currentAt;
            // A phase is known by its first line: it keeps that while lines join it.
            const at = phase.indices[0]!;
            const isOpen = opened.has(at);
            // Opened, every row of it is drawn under the head: its latest rows are among them, so its chips count all of it.
            const win = current && !isOpen ? windowOf(entries, counted(phase.indices), look.rows) : { rolled: counted(phase.indices), shown: [] as WorkRun[] };
            const span = lone ? whole : spanOf(entries, phase.indices);
            const phaseTook = span.start === undefined ? undefined : (current || (lone && working) ? now : (span.end ?? span.start)) - span.start;
            return (
              <View key={n} minWidth={0} borderRadius={7} {...(current ? { backgroundColor: t.mix(t.v("accent"), 5, "transparent") as never, paddingBottom: 3 } : {})}>
                <View flexDirection="row" alignItems="center" gap={8} minWidth={0} minHeight={28} paddingVertical={2} paddingHorizontal={6}>
                  {phase.name !== undefined ? (
                    <>
                      <Txt spec={{ voice: "data", scale: 10 / 12, weight: 600, color: "tok-hint" }} {...normalLineOf(t, "data", 10 / 12)} width={14} flexShrink={0} textAlign="right">
                        {String(n + 1)}
                      </Txt>
                      <PhaseName name={current ? ACTIVE_NAME[phase.name] : phase.name} current={current} />
                    </>
                  ) : win.shown.length > 0 && win.rolled.length > 0 ? (
                    <Txt spec={{ voice: "app", scale: 10 / 12.5, weight: 600, ls: 0.07, upper: true, color: "dim", lineHeight: 1 }} flexShrink={0}>
                      Earlier
                    </Txt>
                  ) : null}
                  <Chips entries={entries} indices={win.rolled} live={live} follow={current} rowOf={rowOf} />
                  {look.thinking ? <ThoughtLine entries={entries} indices={phase.indices} /> : <View flexGrow={1} flexShrink={1} flexBasis={0} />}
                  <PhaseTail
                    entries={entries}
                    indices={rowsOfPhase(phase)}
                    label={phase.name ?? "Every step"}
                    took={phaseTook}
                    current={current}
                    open={isOpen}
                    onToggle={() => toggle(at)}
                    rowOf={rowOf}
                  />
                </View>
                {isOpen ? (
                  <View marginTop={1} marginLeft={22} minWidth={0}>
                    <RowsList indices={rowsOfPhase(phase)} rowOf={rowOf} entries={entries} />
                  </View>
                ) : win.shown.length > 0 ? (
                  <View marginTop={1} marginLeft={22} minWidth={0}>
                    {win.shown.map((run, k) => {
                      const here = askAt >= 0 && !askKept && k === win.shown.length - 1 && run.rows.includes(askAt);
                      if (here) promptPlaced = true;
                      // A call a tool made — its permission checked, or put to you — sits under the call it is about.
                      return (
                        <Nested key={run.rows[0]} entry={entries[run.rows[0]!]}>
                          <RunRow entries={entries} run={run} live={live} now={now} clock={clock} rowOf={rowOf} {...(here ? { below: prompt(false) } : {})} />
                        </Nested>
                      );
                    })}
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      )}
      {/* The foot: its words, and the tail every phase has — the count opens every row in a card, the
          chevron (or a press on the words) opens them in place. The words are out of the Tab order: the
          chevron is the control the keyboard reaches. */}
      {lone ? null : (
        <Foot radius={footRadius} wash={wash} open={open} onToggle={() => setOpen((was) => !was)}>
          <PhaseTail entries={entries} indices={all} label="Every step" took={took} soFar={working} current={false} open={open} onToggle={() => setOpen((was) => !was)} rowOf={rowOf} />
        </Foot>
      )}
      {everyOpen ? (
        <View flexDirection="column" minWidth={0} paddingTop={4} paddingHorizontal={2} paddingBottom={6} borderBottomLeftRadius={8} borderBottomRightRadius={8} {...(edge(t, { right: 1, bottom: 1, left: 1 }) as object)}>
          <RowsList indices={all} rowOf={rowOf} entries={entries} />
        </View>
      ) : kept.some((i) => !listed(i)) ? (
        <View flexDirection="column" minWidth={0} marginTop={6}>
          {kept
            .filter((i) => !listed(i))
            .map((i) => {
              const asksHere = askKept && i === askedAt;
              if (asksHere) promptPlaced = true;
              return (
                <View key={i} minWidth={0}>
                  {rowOf(i)}
                  {asksHere ? prompt(true) : null}
                </View>
              );
            })}
        </View>
      ) : null}
      {askAt >= 0 && !promptPlaced ? (
        <>
          {listed(askAt) ? null : (
            <View flexDirection="column" minWidth={0} marginTop={6}>
              {rowOf(askAt)}
            </View>
          )}
          {prompt(!listed(askAt))}
        </>
      ) : null}
    </View>
  );
}

/** The phase's name, a pulse before it while it is the one in progress. */
function PhaseName({ name, current }: { name: string; current: boolean }): JSX.Element {
  return (
    <View width={92} flexShrink={0} flexDirection="row" alignItems="center" gap={5}>
      {current ? <Pulse /> : null}
      <Txt spec={{ voice: "app", scale: 12 / 12.5, weight: 600, color: current ? "accent" : "text" }} numberOfLines={1}>
        {name}
      </Txt>
    </View>
  );
}

/**
 * The end of a phase's head, and of the foot: how many steps it took and how long, from the start of the
 * first to the end of the last (so far, while it is the one in progress; `soFar` says so in words, as the
 * foot does while the agent works). The count opens its rows in a card; the chevron opens them in place.
 */
function PhaseTail({ entries, indices, label, took, soFar = false, current, open, onToggle, rowOf }: Rows & { entries: readonly WorkEntry[]; indices: readonly number[]; label: string; took: number | undefined; soFar?: boolean; current: boolean; open: boolean; onToggle: () => void }): JSX.Element {
  const t = useTokens();
  const hover = useHoverFloat();
  const ink = current ? "accent" : "dim";
  return (
    <View flexShrink={0} marginLeft="auto" paddingLeft={8} flexDirection="row" alignItems="center" gap={4}>
      <Tap hover={hover} style={{ flexShrink: 0 }}>
      <View ref={hover.anchor as never} testID="ws-phase-steps" flexShrink={0} paddingHorizontal={3} borderRadius={4} backgroundColor={(hover.open ? t.v("fill-ghost-hover") : "transparent") as never} {...REACHED} {...hover.bind}>
        <Txt spec={{ voice: "data", scale: 10.5 / 12, color: hover.open ? "text" : ink, tabular: true }} {...normalLineOf(t, "data", 10.5 / 12)}>
          {countOf(indices.map((i) => entries[i]!))}
        </Txt>
      </View>
      </Tap>
      {took !== undefined ? (
        <Txt spec={{ voice: "data", scale: 10.5 / 12, color: ink, tabular: true }} {...normalLineOf(t, "data", 10.5 / 12)}>
          {`· ${secondsOf(took)}${soFar ? " so far" : ""}`}
        </Txt>
      ) : null}
      <Press
        onPress={onToggle}
        label={open ? "Hide steps" : "Show steps"}
        {...({ "aria-expanded": open } as object)}
        width={20}
        height={20}
        alignItems="center"
        justifyContent="center"
        borderRadius={4}
        box={({ hovered }) => ({ backgroundColor: hovered ? t.v("fill-ghost-hover") : "transparent" })}
      >
        {({ hovered }) => (
          <View flexDirection="row" transform={open ? [{ rotate: "180deg" }] : []}>
            <Icon name="chevron" size={13} color={String(t.v(hovered ? "text" : "tok-hint"))} />
          </View>
        )}
      </Press>
      <Card hover={hover} label={label} count={lines(indices.length)}>
        <RowsList indices={indices} rowOf={rowOf} entries={entries} />
      </Card>
    </View>
  );
}

