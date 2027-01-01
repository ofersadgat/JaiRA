import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX, type ReactNode } from "react";
import { Pressable, type GestureResponderEvent } from "react-native";
import { View, isWeb } from "@tamagui/core";
import { agentRailOf, columnsOver, gutterOf, LANE_PITCH, laneHueOf, laneXOf, runningCallsOf, trunkXOf, type AgentLane, type AgentRail, type LaneMark } from "@jaira/ui/agentRail";
import type { RunWait } from "@jaira/ui/childRunModel";
import { subagentLineOf } from "@jaira/ui/subagentModel";
import type { ToolEntry, TranscriptEntry } from "@jaira/ui/transcript";
import { shownInChain } from "@jaira/ui/transcriptRows";
import type { ArtifactSurface } from "@jaira/ui/transcriptViewTypes";
import { secondsOf } from "@jaira/ui/workSummary";
import { useNow } from "@jaira/ui/workSummaryContext";
import { cursorStyle } from "@mist-weaver-framework/ui";
import { useCanHover } from "@mist-weaver-framework/ui";
import { localRect } from "@mist-weaver-framework/ui";
import { Press, Txt } from "@mist-weaver-framework/ui";
import { useTokens } from "@mist-weaver-framework/ui";
import { ChildRunLine } from "../chat/ChildRun";
import type { SliceTrunk } from "../chat/Paper";
import { Pulse } from "@mist-weaver-framework/ui";
import { Float } from "../floats/Float";
import { HoverFloatLayer } from "../floats/hoverFloat";
import { MenuLayer } from "@mist-weaver-framework/ui";
import { Icon, type IconName } from "./Icon";
import { ShownFilesView } from "./ShownFiles";
import { Svg, type Shape } from "@mist-weaver-framework/ui";
import { cssColour } from "./Rail";

/**
 * The agents a conversation started, drawn on a rail beside it (`agentRail.ts` says which lane is what;
 * the person's rulings, 2026-11-14, rounds 1–5):
 *
 * An agent's rail is always right of the rail of the agent that started it (2026-11-25): the trunk at
 * the gutter's left edge, the lanes of the agents it started in columns to its right, and an opened
 * agent's own rail, nested, right of all of them.
 *
 *   the trunk            the conversation: a 2px line at the gutter's `trunkXOf`, --rule (a nested
 *                        agent's conversation: the agent's own hue, being its lane)
 *   a waited-for agent   its line on a knot on the trunk; folded, the rail's bump with a plus (out past
 *                        the gutter's columns); opened, a curve to the right into its conversation,
 *                        nested, and a join back under it
 *   a background agent   its knot curves right into its column and runs down the gutter beside the
 *                        conversation — to its live end (a dot, level with the foot) while it runs, and
 *                        back into the trunk where it returned or where the conversation began to wait
 *                        for it (the crossover: on from the trunk into its nest)
 *   brought here         a background agent opened in this conversation: drawn as a waited-for one, its
 *                        knot filled; pressing its lane sends it back
 *   resumed              a lane runs only while its agent does: an agent continued after it returned is
 *                        a new lane from the call that resumed it ("resumed …"), in the agent's hue, and
 *                        opened, holds only what that run said
 *
 * Hovering a lane lights it and brings out a stack of four round buttons ON the lane at the pointer
 * (4C, with the square, round 5): the lane's own click (bring here, send back, fold or show here), the
 * main window (enter it, as a substate), beside (a split pane), the side panel. The stack hangs from the
 * pointer with the lane's own click under it, so clicking the rail where it is pointed at folds or shows
 * the lane there, the rest below it (centred on the pointer, a click on the rail fell on whichever button
 * was in the middle). Under a finger the lane is pressed for them instead, and they come with their words.
 *
 * The rows say what happened in words (`AgentLaneRow`); the rail is drawn over the column from where
 * those rows are measured to be (`useRailFrame`), so a lane can run past any number of rows in between.
 * A phone keeps only the rows near its window drawn (`Virtual.tsx`): a lane whose rows are not drawn
 * is not drawn either.
 */

/** Where an agent can be opened besides in place — the host's (the Chat view's) to say. */
export interface AgentHost {
  /** What its line says, when the host knows more than the record (its waits, what it runs). */
  info?: (call: string) => { name: string; kind?: string; waits: readonly RunWait[]; running?: { step: string; path: string[] }; steps: number; took: string } | undefined;
  /** Make its conversation the main view — entering it, as a substate. */
  walkIn?: (call: string, name: string) => void;
  /** A split pane beside this one. */
  beside?: (call: string, name: string) => void;
  /** The side panel. */
  panel?: (call: string, name: string) => void;
  /** Where it is open now, besides here. */
  litOf?: (call: string) => { beside: boolean; panel: boolean };
}

/** Read inside the lane's float too, which JaiRA for Windows draws in an overlay: carried into it (`index.ts`). */
export const AgentHostContext = createContext<AgentHost | undefined>(undefined);

/**
 * What a registered row tells the drawing besides where it is: a nest's trunk (where its conversation's
 * own trunk stands, or `draw`: the rail draws the lane down it itself — a band has no trunk of its own),
 * a block's time (where a wait that began then is marked).
 */
type Extra = { trunk?: number; draw?: boolean; at?: number };

/** A part of a lane's row the rail is drawn against. */
type Part = "head" | "nest" | "foot";
type Rect = { x: number; y: number; w: number; h: number };

interface RailCtx {
  rail: AgentRail;
  hueOf: (call: string) => string;
  open: ReadonlySet<string>;
  toggle: (key: string) => void;
  register: (key: string, extra?: Extra) => (el: unknown) => void;
  /** The call that started a lane, by the lane's key (an agent's own call for its first run). */
  forkOf: (key: string) => ToolEntry | undefined;
  sidechainOf: ((call: string) => TranscriptEntry[]) | undefined;
  streaming: ReadonlySet<string>;
  working: boolean;
  onOpenSidechain: ((call: string, name: string) => void) | undefined;
  artifacts: ArtifactSurface | undefined;
  /** An agent's conversation, nested beside its lane, with its lane as its trunk (lit with it). */
  nested: (entries: TranscriptEntry[], working: boolean, hue: string, lit: boolean) => ReactNode;
  /** The lane (its key) lit under the pointer, held here so a nested conversation's trunk lights with it. */
  lit: string | null;
  setLit: (key: string | null) => void;
  /** The background lane (its key) whose stretch is laid out side by side with the conversation (⧉). */
  sideBySide: string | null;
  setSideBySide: (key: string | null) => void;
}

const RailContext = createContext<RailCtx | null>(null);

/** The key a lane's rows are measured and opened under: its own key, and `@cross` for its crossover's nest. */
const keyOf = (lane: string, mark: LaneMark, part: Part): string => `${lane}:${mark}:${part}`;
const openKey = (lane: string, mark: LaneMark): string => (mark === "cross" ? `${lane}@cross` : lane);

/**
 * How a nested conversation stands inside its row: its trunk (its own gutter's left edge) just right of
 * the column's start, so right of every lane of this conversation's gutter.
 */
const NEST_LEFT = -4;

/**
 * What one run of an agent said: its conversation from the call that started this run to the one that
 * resumed it next. An entry with no time of its own goes with the one before it.
 */
function runOf(ctx: RailCtx, lane: AgentLane, chain: TranscriptEntry[]): TranscriptEntry[] {
  const from = lane.resumed !== undefined ? ctx.forkOf(lane.key)?.at : undefined;
  const to = lane.next !== undefined ? ctx.forkOf(lane.next)?.at : undefined;
  if (from === undefined && to === undefined) return chain;
  let last = from ?? Number.NEGATIVE_INFINITY;
  return chain.filter((one) => {
    const at = (one as { at?: number }).at;
    if (typeof at === "number") last = at;
    return (from === undefined || last >= from) && (to === undefined || last < to);
  });
}

/**
 * The rail around a conversation's column: its context, the props its column takes (a ref, and a layout
 * listener), the padding its gutter needs, and the drawing over it. `lane`: this conversation is an
 * agent's, nested — its trunk is drawn in that agent's hue.
 */
export function useRailFrame({
  entries,
  working,
  streaming,
  sidechainOf,
  onOpenSidechain,
  lane,
  laneLit = false,
  artifacts,
  nested,
  flat,
}: {
  entries: readonly TranscriptEntry[];
  working: boolean;
  streaming: ReadonlySet<string>;
  sidechainOf: ((call: string) => TranscriptEntry[]) | undefined;
  onOpenSidechain: ((call: string, name: string) => void) | undefined;
  lane: string | undefined;
  /** This conversation's trunk is a lane lit under the pointer in the conversation it is nested in. */
  laneLit?: boolean;
  artifacts: ArtifactSurface | undefined;
  nested: RailCtx["nested"];
  /** Drawn flat on a page (`FlatPaper`): the page's content, which its rows are measured against. */
  flat?: (() => unknown) | undefined;
}): {
  on: boolean;
  ctx: RailCtx;
  /** The gutter with no lane down it: the trunk's own room, every row's least. */
  gutter: number;
  /**
   * The room a stretch of entries (`from` to `to`) needs right of `gutter` for the lanes running past it:
   * the gutter is as wide as the lanes beside each row, not as the busiest stretch anywhere.
   */
  indent: (from: number, to: number) => number;
  columnProps: Record<string, unknown>;
  /** The lanes over the column; `drawnFrom`, the first entry drawn (a thread drawn from its end, `chat/earlier.ts`). */
  overlay: (drawnFrom?: number) => ReactNode;
  /** Drawn flat: the trunk, which the thread's slices draw (`SliceTrunkContext`), not the overlay. */
  trunk: SliceTrunk | null;
  /** Measure again, at the next frame: a slice of the thread moved or changed size (`SliceLayoutContext`). */
  moved: () => void;
} {
  const t = useTokens();
  const running = useMemo(() => runningCallsOf(entries, streaming, working), [entries, streaming, working]);
  const rail = useMemo(() => agentRailOf(entries, running), [entries, running]);
  const on = rail.lanes.length > 0 || lane !== undefined;
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = useCallback((key: string) => setOpen((was) => {
    const next = new Set(was);
    if (!next.delete(key)) next.add(key);
    return next;
  }), []);
  // What the rows registered, and where each was last measured against the column.
  const els = useRef(new Map<string, { el: unknown } & Extra>()).current;
  const [lit, setLit] = useState<string | null>(null);
  const [sideBySide, setSideBySide] = useState<string | null>(null);
  const column = useRef<unknown>(null);
  const [geo, setGeo] = useState<Geo>(() => ({ size: { w: 0, h: 0 }, rects: new Map(), extras: new Map(), origin: NO_ORIGIN }));
  // A thread drawn flat on a page (`FlatPaper`): its column is a mark where it would stand, and its rows,
  // children of the page's content, are measured against that content.
  const against = useRef(flat);
  against.current = flat;
  const frame = useRef<number | undefined>(undefined);
  const measure = useCallback(() => {
    if (frame.current !== undefined) return;
    const run = (): void => {
      frame.current = undefined;
      const col = column.current as Measurable | null;
      if (col === null) return;
      const done = (size: { w: number; h: number }, rects: Map<string, Rect>, origin: { x: number; y: number }): void => {
        const extras = new Map<string, Extra>();
        for (const [key, one] of els) if (one.trunk !== undefined || one.at !== undefined || one.draw !== undefined) extras.set(key, { ...(one.trunk !== undefined ? { trunk: one.trunk } : {}), ...(one.draw !== undefined ? { draw: one.draw } : {}), ...(one.at !== undefined ? { at: one.at } : {}) });
        setGeo((was) => (sameGeo(was, size, rects) && was.origin.x === origin.x && was.origin.y === origin.y ? was : { size, rects, extras, origin }));
      };
      const page = against.current?.() as Measurable | null | undefined;
      if (page === null || page === undefined) measureAll(col, els, (size, rects) => done(size, rects, NO_ORIGIN));
      else measureFlat(page, col, els, done);
    };
    frame.current = typeof requestAnimationFrame === "function" ? (requestAnimationFrame(run) as unknown as number) : (setTimeout(run, 16) as unknown as number);
  }, [els]);
  const register = useCallback(
    (key: string, extra?: Extra) => (el: unknown) => {
      if (el === null) els.delete(key);
      else els.set(key, { el, ...(extra ?? {}) });
      measure();
    },
    [els, measure],
  );
  // Measured after every draw, and whenever the column changes size under it (a row opened inside).
  useLayoutEffect(() => {
    if (on) measure();
  });
  useEffect(() => {
    if (!on || !isWeb) return undefined;
    const el = column.current as Element | null;
    if (el === null || typeof ResizeObserver === "undefined") return undefined;
    const seen = new ResizeObserver(() => measure());
    seen.observe(el);
    return () => seen.disconnect();
  }, [on, measure]);
  const forks = useMemo(() => {
    const map = new Map<string, ToolEntry>();
    for (const [entry, at] of rail.marks) if (at.mark === "fork" && entry.kind === "tool") map.set(at.lane.key, entry);
    return map;
  }, [rail]);
  const ctx = useMemo<RailCtx>(
    () => ({ rail, hueOf: (call) => laneHueOf(rail, call), open, toggle, register, forkOf: (call) => forks.get(call), sidechainOf, streaming, working, onOpenSidechain, artifacts, nested, lit, setLit, sideBySide, setSideBySide }),
    [rail, open, toggle, register, forks, sidechainOf, streaming, working, onOpenSidechain, artifacts, nested, lit, sideBySide],
  );
  // The column is held from its first draw, rail or not: a host's View attaches the ref it mounted with,
  // so one handed over only once the conversation's agents arrived (a record read after the first draw)
  // was never called, and the rail was measured against nothing and never drawn.
  const holdColumn = useCallback((el: unknown) => void (column.current = el), []);
  const columnProps = on ? { ref: holdColumn, onLayout: () => measure(), position: "relative" } : { ref: holdColumn };
  const overlay = (drawnFrom = 0): ReactNode => {
    if (!on) return null;
    const drawn = <RailOverlay ctx={ctx} geo={geo} trunkColour={lane} trunkLit={laneLit} drawnFrom={drawnFrom} trunk={flat === undefined} />;
    // Flat on a page: over the content, where its column's mark stands.
    return flat === undefined ? drawn : (
      <View position="absolute" left={geo.origin.x} top={geo.origin.y} pointerEvents="box-none">
        {drawn}
      </View>
    );
  };
  // The mark the lanes are drawn from stands in a slice with no inset, at the inside of its left side:
  // the trunk's middle is as far into every slice.
  const trunk = useMemo(() => (on && flat !== undefined ? { x: trunkXOf(rail.columns), colour: cssColour(t, lane ?? "var(--rule)") } : null), [on, flat, rail.columns, t, lane]);
  const indent = useCallback((from: number, to: number) => columnsOver(rail, from, to) * LANE_PITCH, [rail]);
  return { on, ctx, gutter: gutterOf(0), indent, columnProps, overlay, trunk, moved: measure };
}

type Geo = { size: { w: number; h: number }; rects: Map<string, Rect>; extras: Map<string, Extra>; origin: { x: number; y: number } };

const NO_ORIGIN = { x: 0, y: 0 };

/**
 * A thread drawn flat on a page: its rows against `mark` (where its column would stand), each a child of
 * the page's `content`. A browser measures any element against any other; a phone or this window only
 * against an ancestor, so there the rows are measured against the content, and the mark's place taken
 * off. The rail is as wide as the mark and runs to the content's end; `origin`, where the mark stands.
 */
function measureFlat(content: Measurable, mark: Measurable, els: Map<string, { el: unknown }>, then: (size: { w: number; h: number }, rects: Map<string, Rect>, origin: { x: number; y: number }) => void): void {
  if (typeof content.getBoundingClientRect === "function" && typeof mark.getBoundingClientRect === "function") {
    const c = localRect(content as Boxed);
    const m = localRect(mark as Boxed);
    measureAll(mark, els, (_size, rects) => then({ w: m.width, h: c.top + c.height - m.top }, rects, { x: m.left - c.left, y: m.top - c.top }));
    return;
  }
  mark.measureLayout?.(
    content,
    (ox, oy, w) =>
      measureAll(content, els, (size, rects) => {
        const moved = new Map<string, Rect>();
        for (const [key, r] of rects) moved.set(key, { ...r, x: r.x - ox, y: r.y - oy });
        then({ w, h: size.h - oy }, moved, { x: ox, y: oy });
      }),
    () => undefined,
  );
}

type Boxed = Parameters<typeof localRect>[0];
type Measurable = {
  getBoundingClientRect?: () => { left: number; top: number; width: number; height: number };
  measureLayout?: (relativeTo: unknown, ok: (x: number, y: number, w: number, h: number) => void, fail?: () => void) => void;
};

/** Every registered row against the column: from the page on web, by `measureLayout` on a phone. */
function measureAll(col: Measurable, els: Map<string, { el: unknown }>, then: (size: { w: number; h: number }, rects: Map<string, Rect>) => void): void {
  const rects = new Map<string, Rect>();
  if (typeof col.getBoundingClientRect === "function") {
    const c = localRect(col as Boxed);
    for (const [key, { el }] of els) {
      const r = typeof (el as Measurable).getBoundingClientRect === "function" ? localRect(el as Boxed) : undefined;
      if (r !== undefined) rects.set(key, { x: r.left - c.left, y: r.top - c.top, w: r.width, h: r.height });
    }
    then({ w: c.width, h: c.height }, rects);
    return;
  }
  let pending = els.size + 1;
  let size = { w: 0, h: 0 };
  const done = (): void => {
    pending -= 1;
    if (pending === 0) then(size, rects);
  };
  (col as Measurable).measureLayout?.(col, (_x, _y, w, h) => {
    size = { w, h };
    done();
  }, done);
  for (const [key, { el }] of els) {
    const m = el as Measurable;
    if (typeof m.measureLayout !== "function") {
      done();
      continue;
    }
    m.measureLayout(col, (x, y, w, h) => {
      rects.set(key, { x, y, w, h });
      done();
    }, done);
  }
}

function sameGeo(was: { size: { w: number; h: number }; rects: Map<string, Rect> }, size: { w: number; h: number }, rects: Map<string, Rect>): boolean {
  if (Math.abs(was.size.w - size.w) > 0.5 || Math.abs(was.size.h - size.h) > 0.5 || was.rects.size !== rects.size) return false;
  for (const [key, r] of rects) {
    const o = was.rects.get(key);
    if (o === undefined || Math.abs(o.x - r.x) > 0.5 || Math.abs(o.y - r.y) > 0.5 || Math.abs(o.w - r.w) > 0.5 || Math.abs(o.h - r.h) > 0.5) return false;
  }
  return true;
}

export function RailProvider({ ctx, children }: { ctx: RailCtx; children: ReactNode }): JSX.Element {
  return <RailContext.Provider value={ctx}>{children}</RailContext.Provider>;
}

/** Whether a row of this rail is a lane's mark — and so drawn by {@link AgentLaneRow}. */
export function useLaneMark(entry: TranscriptEntry): { lane: AgentLane; mark: LaneMark } | undefined {
  return useContext(RailContext)?.rail.marks.get(entry);
}

/** Every lane mark in a rail, for the rows a summary must keep drawn. */
export function useLaneMarks(): ReadonlyMap<TranscriptEntry, { lane: AgentLane; mark: LaneMark }> | undefined {
  return useContext(RailContext)?.rail.marks;
}

/** One of the rows that marks an agent's lane: where it started, where the conversation began to wait for it, where it came back. */
export function AgentLaneRow({ entry, mark }: { entry: TranscriptEntry; mark: { lane: AgentLane; mark: LaneMark } }): JSX.Element | null {
  const ctx = useContext(RailContext);
  const host = useContext(AgentHostContext);
  const t = useTokens();
  const lane = mark.lane;
  const call = lane.call;
  // The call that started the agent (its name, its kind), and the one that started this run of it.
  const fork = ctx?.forkOf(call);
  const own = ctx?.forkOf(lane.key);
  const whole = useMemo(() => (ctx?.sidechainOf !== undefined ? ctx.sidechainOf(call) : []), [ctx, call]);
  // Only what this run said: an agent resumed later is another lane.
  const chain = useMemo(() => (ctx !== null ? runOf(ctx, lane, whole) : whole), [ctx, lane, whole]);
  const ended = lane.back !== undefined || lane.next !== undefined;
  const running = ctx !== null && !ended && (ctx.streaming.has(call) || (ctx.working && (own?.result === undefined || lane.background)));
  const now = useNow(running);
  const local = useMemo(() => (fork !== undefined ? subagentLineOf(fork, chain, ctx?.sidechainOf, running) : undefined), [fork, chain, ctx, running]);
  // Waited for from its crossover on: what it said from that point.
  const since = entry.kind === "tool" ? entry.at : undefined;
  const files = useMemo(() => (mark.mark === "fork" ? shownInChain(chain, ctx?.sidechainOf) : undefined), [mark.mark, chain, ctx]);
  const fromCross = useMemo(() => (mark.mark !== "cross" || since === undefined ? chain : chain.filter((one) => ((one as { at?: number }).at ?? since) >= since)), [chain, mark.mark, since]);
  if (ctx === null || fork === undefined) return null;
  // Agents started together are drawn once, by the first of them (`BatchRow`).
  if (lane.inBatch !== undefined) return null;
  if (lane.batch !== undefined && mark.mark === "fork") return <BatchRow lane={lane} ctx={ctx} />;
  // What the host knows is of the agent as a whole: of one run of several, what it did is that run's own,
  // and only its latest run can be waiting or doing anything.
  const told = host?.info?.(call);
  const perRun = lane.resumed !== undefined || lane.next !== undefined;
  const known: Partial<NonNullable<typeof told>> | undefined =
    told === undefined || !perRun ? told : { name: told.name, ...(told.kind !== undefined ? { kind: told.kind } : {}), ...(ended ? { waits: [] } : { waits: told.waits, ...(told.running !== undefined ? { running: told.running } : {}) }) };
  const sub = local?.sub;
  const name = known?.name ?? sub?.name ?? "agent";
  const kind = known?.kind ?? sub?.kind ?? "agent";
  const took = known?.took ?? (sub?.startedAt === undefined ? "" : `${secondsOf(Math.max(0, (running ? now : (sub.lastAt ?? sub.startedAt)) - sub.startedAt))}${running ? " so far" : ""}`);
  const waits = known?.waits ?? local?.waits ?? [];
  const doing = known?.running ?? (waits.length === 0 && sub?.step !== undefined ? { step: sub.step.step, path: sub.step.path } : undefined);
  const steps = known?.steps ?? sub?.steps ?? 0;
  const walkIn = host?.walkIn !== undefined ? () => host.walkIn!(call, name) : ctx.onOpenSidechain !== undefined ? () => ctx.onOpenSidechain!(call, name) : undefined;
  const hue = ctx.hueOf(call);
  const key = openKey(lane.key, mark.mark);
  const isOpen = ctx.open.has(key);
  const words = { voice: "app" as const, scale: 11.5 / 12.5, color: "dim" };

  if (mark.mark === "back") {
    return (
      <View ref={ctx.register(keyOf(lane.key, "back", "head")) as never} role="note" flexDirection="row" alignItems="center" gap={8} padding={4} minHeight={30} minWidth={0}>
        <Icon name="check" size={13} color={String(t.v("ok"))} />
        <Txt spec={{ ...words, weight: 600, color: "text" }} flexShrink={1} ellip>
          {name}
        </Txt>
        <Txt spec={words} flexShrink={0}>
          returned
        </Txt>
        <Txt spec={{ voice: "data", scale: 10.5 / 12, color: "dim", tabular: true }} marginLeft="auto" paddingHorizontal={3} flexShrink={0}>
          {steps} {steps === 1 ? "step" : "steps"} · {took}
        </Txt>
      </View>
    );
  }

  const nest = isOpen ? (
    <>
      <View ref={ctx.register(keyOf(lane.key, mark.mark, "nest"), { trunk: trunkXOf() }) as never} marginLeft={NEST_LEFT} minWidth={0}>
        {ctx.nested(fromCross, running, hue, ctx.lit === lane.key)}
      </View>
      <View ref={ctx.register(keyOf(lane.key, mark.mark, "foot")) as never} role="note" flexDirection="row" alignItems="center" gap={8} padding={4} minHeight={30} minWidth={0}>
        {running ? <Pulse /> : <Icon name="check" size={13} color={String(t.v("ok"))} />}
        <Txt spec={{ voice: "data", scale: 11 / 12, color: "text" }} flexShrink={1} ellip>
          {name}
        </Txt>
        <Txt spec={words} flexShrink={0}>
          {running ? "still running" : "returned"}
        </Txt>
        <Txt spec={{ voice: "data", scale: 10.5 / 12, color: "dim", tabular: true }} marginLeft="auto" paddingHorizontal={3} flexShrink={0}>
          {took}
        </Txt>
      </View>
    </>
  ) : null;

  return (
    <View flexDirection="column" minWidth={0}>
      <View ref={ctx.register(keyOf(lane.key, mark.mark, "head")) as never} minWidth={0}>
        <ChildRunLine
          verb={mark.mark === "cross" ? "waiting for" : lane.resumed !== undefined ? "resumed" : kind}
          name={name}
          goTitle={`open ${name} as the main view`}
          waits={waits}
          running={doing}
          steps={steps}
          took={took}
          open={isOpen}
          onToggle={() => ctx.toggle(key)}
          {...(walkIn !== undefined ? { onWalkIn: walkIn } : {})}
          nest={false}
        >
          {null}
        </ChildRunLine>
      </View>
      {nest}
      {/* What it showed the person, under its line while it is folded (2026-11-13). */}
      {!isOpen && files !== undefined ? (
        <View paddingLeft={34} paddingTop={4} paddingBottom={4} minWidth={0}>
          <ShownFilesView shown={files} artifacts={ctx.artifacts} />
        </View>
      ) : null}
    </View>
  );
}

// --- the drawing --------------------------------------------------------------

/** The lit lane: brighter, the rail's own light (`Rail.tsx`). */
const LIT = "brightness(1.4) saturate(1.4)";

/** A row's middle, as the rail's knots sit: in its first 34, however tall it wrapped. */
const midOf = (r: Rect): number => r.y + Math.min(r.h, 34) / 2;

interface Hit {
  /** The lane's key. */
  key: string;
  x: number;
  top: number;
  bottom: number;
}

function RailOverlay({ ctx, geo, trunkColour, trunkLit, drawnFrom, trunk }: { ctx: RailCtx; geo: Geo; trunkColour: string | undefined; trunkLit: boolean; drawnFrom: number; trunk: boolean }): JSX.Element | null {
  const t = useTokens();
  const hovers = useCanHover();
  const host = useContext(AgentHostContext);
  const [point, setPoint] = useState<{ key: string; sx: number; sy: number } | null>(null);
  const hot = point !== null && ctx.lit === point.key ? point : null;
  const setHot = (next: { key: string; sx: number; sy: number } | null): void => {
    setPoint(next);
    ctx.setLit(next?.key ?? null);
  };
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const { rail, open } = ctx;
  const { w, h } = geo.size;
  const X = trunkXOf(rail.columns);
  const rule = cssColour(t, trunkColour ?? "var(--rule)");
  const bg = cssColour(t, "var(--bg)");
  const shapes: Shape[] = [];
  const hits: Hit[] = [];
  const knot = (cx: number, cy: number, colour: string, lit: boolean, filled = false): void => {
    shapes.push({ kind: "circle", cx, cy, r: 4.5, fill: bg, stroke: colour, strokeWidth: 2, ...(lit ? { filter: LIT } : {}) });
    if (filled) shapes.push({ kind: "circle", cx, cy, r: 2.2, fill: colour, ...(lit ? { filter: LIT } : {}) });
  };
  // Drawn flat, the trunk is the slices' own (`useRailFrame`'s `trunk`).
  if (h > 0 && trunk) shapes.push({ kind: "path", d: `M${X} 0 V ${h}`, stroke: rule, strokeWidth: 2, linecap: "butt", ...(trunkLit ? { filter: LIT } : {}) });

  /** The right side of a lane: into its nest and back out under it, or the bump of a folded one. */
  const rightOf = (lane: AgentLane, mark: LaneMark, head: Rect, colour: string, lit: boolean, from: number): void => {
    const nest = geo.rects.get(keyOf(lane.key, mark, "nest"));
    const foot = geo.rects.get(keyOf(lane.key, mark, "foot"));
    const mid = midOf(head);
    if (open.has(openKey(lane.key, mark)) && nest !== undefined) {
      const extra = geo.extras.get(keyOf(lane.key, mark, "nest"));
      const inner = nest.x + (extra?.trunk ?? 9);
      shapes.push({ kind: "path", d: `M${from} ${mid} C ${from} ${mid + 7}, ${inner} ${nest.y - 6}, ${inner} ${nest.y}`, stroke: colour, strokeWidth: 2, ...(lit ? { filter: LIT } : {}) });
      // A band has no trunk of its own: the lane runs down its side, drawn here.
      if (extra?.draw === true) shapes.push({ kind: "path", d: `M${inner} ${nest.y} V ${nest.y + nest.h}`, stroke: colour, strokeWidth: 2, linecap: "butt", ...(lit ? { filter: LIT } : {}) });
      hits.push({ key: lane.key, x: inner, top: nest.y, bottom: nest.y + nest.h });
      if (foot !== undefined) {
        const fm = midOf(foot);
        shapes.push({ kind: "path", d: `M${inner} ${nest.y + nest.h} C ${inner} ${fm - 5}, ${X} ${fm - 7}, ${X} ${fm}`, stroke: colour, strokeWidth: 2, ...(lit ? { filter: LIT } : {}) });
      }
      return;
    }
    // Folded: out and straight back in, under the knot (`rail.ts` bumpPath) — out past the columns of
    // the lanes running past its row, so it crosses none of them.
    const b = laneXOf(columnsOver(rail, mark === "cross" ? (lane.cross ?? lane.fork) : lane.fork) + 1);
    shapes.push({ kind: "path", d: `M${X} ${mid} C ${X} ${mid + 5}, ${b} ${mid + 4}, ${b} ${mid + 9} C ${b} ${mid + 14}, ${X} ${mid + 13}, ${X} ${mid + 17}`, stroke: colour, strokeWidth: 2, ...(lit ? { filter: LIT } : {}) });
    hits.push({ key: lane.key, x: b - 6, top: mid - 6, bottom: mid + 17 });
  };

  // Where each block of the conversation starts, by its time: where a wait that began then is marked.
  const blocks = [...geo.extras].flatMap(([key, extra]) => (key.startsWith("block:") && extra.at !== undefined && geo.rects.has(key) ? [{ at: extra.at, y: geo.rects.get(key)!.y }] : [])).sort((a, b) => a.y - b.y);
  const warn = cssColour(t, "var(--warn)");
  for (const lane of rail.lanes) {
    if (lane.inBatch !== undefined) continue;
    const colour = cssColour(t, ctx.hueOf(lane.call));
    const lit = hot?.key === lane.key;
    const head = geo.rects.get(keyOf(lane.key, "fork", "head"));
    // Started above what is drawn (a thread drawn from its end, `chat/earlier.ts`): its fork row is not
    // there, and what of it runs through what is — a background agent's lane, down from the top to its
    // crossover, its return or its live end; a brought-here agent's marks — is drawn without it. A lane
    // whose row simply has not been measured yet waits for it.
    const above = head === undefined && lane.fork < drawnFrom;
    if (head === undefined && !above) continue;
    const brought = lane.background && open.has(lane.key);
    if (!lane.background || brought) {
      if (head !== undefined) {
        const mid = midOf(head);
        rightOf(lane, "fork", head, colour, lit, X);
        knot(X, mid, colour, lit, brought);
        if (!brought && !open.has(lane.key)) shapes.push({ kind: "path", d: `M${X - 2.2} ${mid} H ${X + 2.2} M${X} ${mid - 2.2} V ${mid + 2.2}`, stroke: colour, strokeWidth: 1.5 });
      }
    } else if (lane.column > 0) {
      const lx = laneXOf(lane.column);
      const bottom = head !== undefined ? head.y + head.h : 0;
      const endMark: LaneMark | undefined = lane.cross !== undefined ? "cross" : lane.back !== undefined ? "back" : undefined;
      // Ended above what is drawn, too: nothing of it is here.
      const endAt = endMark === "cross" ? lane.cross : endMark === "back" ? lane.back : undefined;
      if (above && endAt !== undefined && endAt < drawnFrom) continue;
      const end = endMark !== undefined ? geo.rects.get(keyOf(lane.key, endMark, "head")) : undefined;
      if (head !== undefined) {
        const mid = midOf(head);
        shapes.push({ kind: "path", d: `M${X} ${mid} C ${X} ${mid + 7}, ${lx} ${Math.min(mid + 9, bottom - 4)}, ${lx} ${bottom}`, stroke: colour, strokeWidth: 2, ...(lit ? { filter: LIT } : {}) });
      }
      // Its end inside a stretch laid out side by side is not drawn as a row: the lane runs to the band's foot.
      const band = geo.rects.get("band:together");
      const stop = end !== undefined ? end.y : endMark === undefined ? h - 14 : band !== undefined && band.y + band.h > bottom ? band.y + band.h : undefined;
      if (stop !== undefined && stop > bottom) {
        shapes.push({ kind: "path", d: `M${lx} ${bottom} V ${stop}`, stroke: colour, strokeWidth: 2, linecap: "butt", ...(lit ? { filter: LIT } : {}) });
        hits.push({ key: lane.key, x: lx, top: bottom, bottom: stop });
      }
      if (end !== undefined) {
        const em = midOf(end);
        shapes.push({ kind: "path", d: `M${lx} ${end.y} C ${lx} ${em - 5}, ${X} ${em - 7}, ${X} ${em}`, stroke: colour, strokeWidth: 2, ...(lit ? { filter: LIT } : {}) });
        if (endMark === "cross") rightOf(lane, "cross", end, colour, lit, X);
        knot(X, em, colour, lit);
      } else if (endMark === undefined && stop !== undefined) {
        // Still running: its live end, level with the conversation's foot.
        shapes.push({ kind: "circle", cx: lx, cy: stop, r: 7, fill: colour, opacity: 0.18 });
        shapes.push({ kind: "circle", cx: lx, cy: stop, r: 3.5, fill: colour });
      }
      // Waiting on you: a warn knot with a pause, on the lane where the wait began (the first block that
      // started at or after it; the live end when none has).
      const waits = endMark === undefined && lane.next === undefined ? (host?.info?.(lane.call)?.waits ?? []) : [];
      if (waits.length > 0 && stop !== undefined) {
        const since = Math.min(...waits.map((wait) => wait.since ?? Number.POSITIVE_INFINITY));
        const at = blocks.find((block) => block.at >= since && block.y > bottom);
        const wy = Math.min(at?.y ?? stop - 16, stop - 16);
        shapes.push({ kind: "circle", cx: lx, cy: wy, r: 5.5, fill: bg, stroke: warn, strokeWidth: 2 });
        shapes.push({ kind: "path", d: `M${lx - 1.6} ${wy - 2.4} V ${wy + 2.4} M${lx + 1.6} ${wy - 2.4} V ${wy + 2.4}`, stroke: warn, strokeWidth: 1.6 });
      }
      if (head !== undefined) knot(X, midOf(head), colour, lit);
    } else if (head !== undefined) {
      knot(X, midOf(head), colour, lit);
    }
    // A brought-here agent's crossover and return still say where they were.
    if (brought) {
      for (const m of ["cross", "back"] as const) {
        const r = geo.rects.get(keyOf(lane.key, m, "head"));
        if (r !== undefined) knot(X, midOf(r), colour, lit);
        if (r !== undefined && m === "cross") rightOf(lane, "cross", r, colour, lit, X);
      }
    }
  }

  const hovered = hot !== null ? rail.lanes.find((lane) => lane.key === hot.key) : undefined;
  const leave = (): void => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setHot(null), 200);
  };
  const stay = (): void => clearTimeout(timer.current);
  if (w <= 0 || h <= 0) return null;
  return (
    <View position="absolute" left={0} top={0} width={w} height={h} pointerEvents="box-none">
      <Svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} strokeWidth={2} linecap="round" shapes={shapes} box={{ position: "absolute", left: 0, top: 0, pointerEvents: "none" }} />
      {hits.map((hit, i) => (
        <LaneHit
          key={`${hit.key}:${i}`}
          hit={hit}
          hovers={hovers}
          onPoint={(sx, sy) => {
            stay();
            setHot({ key: hit.key, sx, sy });
          }}
          onLeave={leave}
          onPress={() => {
            const lane = rail.lanes.find((one) => one.key === hit.key);
            if (lane !== undefined && hovers) ctx.toggle(lane.key);
          }}
        />
      ))}
      {hot !== null && hovered !== undefined && !hovers ? (
        <MenuLayer onClose={() => setHot(null)}>
          <LaneSheet lane={hovered} ctx={ctx} done={() => setHot(null)} />
        </MenuLayer>
      ) : null}
      {hot !== null && hovered !== undefined && hovers ? (
        <HoverFloatLayer hover={{ hovers, close: () => setHot(null) }}>
          <Float
            anchor={{ left: hot.sx - 17, right: hot.sx - 17, top: hot.sy - FIRST_BUTTON, bottom: hot.sy - FIRST_BUTTON }}
            side="right"
            align="start"
            offset={0}
            pointerEvents="auto"
            {...(hovers ? ({ onMouseEnter: stay, onMouseLeave: leave } as object) : {})}
          >
            <LaneStack lane={hovered} ctx={ctx} words={false} done={() => setHot(null)} />
          </Float>
        </HoverFloatLayer>
      ) : null}
    </View>
  );
}

/** Where a lane takes the pointer: 6 either side of it. */
function LaneHit({ hit, hovers, onPoint, onLeave, onPress }: { hit: Hit; hovers: boolean; onPoint: (sx: number, sy: number) => void; onLeave: () => void; onPress: () => void }): JSX.Element {
  const box = { position: "absolute" as const, left: hit.x - 6, top: hit.top, width: 12, height: Math.max(8, hit.bottom - hit.top) };
  const centre = (e: { currentTarget?: unknown; clientY?: number; nativeEvent?: { clientY?: number; pageX?: number; pageY?: number } }): { sx: number; sy: number } => {
    const el = e.currentTarget as { getBoundingClientRect?: () => { left: number; width: number } } | undefined;
    const r = el?.getBoundingClientRect?.();
    const y = e.clientY ?? e.nativeEvent?.clientY ?? e.nativeEvent?.pageY ?? 0;
    return { sx: r !== undefined ? r.left + r.width / 2 : (e.nativeEvent?.pageX ?? 0), sy: y };
  };
  if (hovers) {
    return (
      <View
        {...box}
        {...({
          ...(isWeb ? { style: { cursor: "pointer" } } : cursorStyle("pointer")),
          onMouseEnter: (e: never) => {
            const at = centre(e);
            onPoint(at.sx, at.sy);
          },
          // The standard event: JaiRA for Windows has no `onMouseMove`.
          onPointerMove: (e: never) => {
            const at = centre(e);
            onPoint(at.sx, at.sy);
          },
          onMouseLeave: onLeave,
          ...(isWeb ? { onClick: onPress } : { onPress }),
        } as object)}
      />
    );
  }
  return (
    <Pressable
      style={box}
      onPress={(e: GestureResponderEvent) => onPoint(e.nativeEvent.pageX, e.nativeEvent.pageY)}
      accessibilityLabel="this agent's lane"
    />
  );
}

interface LaneButton {
  icon: IconName;
  say: string;
  note?: string;
  on: boolean;
  go: (() => void) | undefined;
}

/**
 * The moves a lane offers, in their order: its own click (bring here, send back, fold, show here), the
 * main window, beside, the side panel — and for a background lane, its stretch side by side (⧉).
 * `phone`: a phone has no split.
 */
function laneButtons(lane: AgentLane, ctx: RailCtx, host: AgentHost | undefined, phone: boolean): LaneButton[] {
  const fork = ctx.forkOf(lane.call);
  const name = fork !== undefined ? (subagentNameOf(fork) ?? "agent") : "agent";
  const open = ctx.open.has(lane.key);
  const lit = host?.litOf?.(lane.call) ?? { beside: false, panel: false };
  const first: { icon: IconName; say: string } = lane.background
    ? open
      ? { icon: "flip", say: "Send back to the background" }
      : { icon: "flip", say: "Bring into this conversation" }
    : open
      ? { icon: "fold", say: "Fold it" }
      : { icon: "unfold", say: "Show it here" };
  const walkIn = host?.walkIn ?? ctx.onOpenSidechain;
  const together = ctx.sideBySide === lane.key;
  const buttons: LaneButton[] = [
    { icon: first.icon, say: first.say, ...(lane.background ? { note: open ? "its lane goes back down the gutter" : "its conversation opens here" } : {}), on: false, go: () => ctx.toggle(lane.key) },
    { icon: "placeMain", say: "Open as the main view", note: "like entering a substate", on: false, go: walkIn !== undefined ? () => walkIn(lane.call, name) : undefined },
    { icon: "placeSplit", say: "Open beside", note: "in a split pane", on: lit.beside, go: !phone && host?.beside !== undefined ? () => host.beside!(lane.call, name) : undefined },
    { icon: "placePanel", say: "Open in the side panel", on: lit.panel, go: host?.panel !== undefined ? () => host.panel!(lane.call, name) : undefined },
    ...(lane.background && lane.column > 0 && !open
      ? [{ icon: "columns" as const, say: together ? "Back to the conversation alone" : "Side by side with the conversation", note: "what it did while you talked", on: together, go: () => ctx.setSideBySide(together ? null : lane.key) }]
      : []),
  ];
  return buttons.filter((b) => b.go !== undefined);
}

/** `LaneStack`'s round buttons, its padding and its border: its first button's middle is this far down it. */
const STACK_BUTTON = 28;
const STACK_PADDING = 4;
const FIRST_BUTTON = 1 + STACK_PADDING + STACK_BUTTON / 2;

/** The buttons on a lane, out of it at the pointer (4C). */
function LaneStack({ lane, ctx, words, done }: { lane: AgentLane; ctx: RailCtx; words: boolean; done: () => void }): JSX.Element {
  const t = useTokens();
  const host = useContext(AgentHostContext);
  const buttons = laneButtons(lane, ctx, host, false);
  return (
    <View
      flexDirection="column"
      gap={2}
      padding={STACK_PADDING}
      borderRadius={words ? 12 : 18}
      borderWidth={1}
      borderStyle="solid"
      borderColor={t.v("line") as never}
      backgroundColor={t.v("panel") as never}
      {...({ boxShadow: "0px 6px 18px rgba(15, 20, 30, 0.16)" } as object)}
    >
      {buttons.map((b) => (
          <Press
            key={b.icon}
            onPress={() => {
              b.go?.();
              done();
            }}
            label={b.say}
            title={b.say}
            flexDirection="row"
            alignItems="center"
            gap={8}
            {...(words ? { paddingVertical: 7, paddingHorizontal: 10 } : { width: STACK_BUTTON, height: STACK_BUTTON, justifyContent: "center" })}
            borderRadius={words ? 8 : 14}
            box={({ hovered }) => ({ backgroundColor: b.on ? t.mix(t.v("accent"), 14, t.v("panel")) : hovered ? t.v("panel-2") : "transparent" })}
          >
            {({ hovered }) => (
              <>
                <Icon name={b.icon} size={14} color={String(t.v(b.on ? "accent" : hovered ? "text" : "dim"))} />
                {words ? <Txt spec={{ voice: "app", scale: 12.5 / 12.5, color: "text" }}>{b.say}</Txt> : null}
              </>
            )}
          </Press>
        ))}
    </View>
  );
}

function subagentNameOf(entry: ToolEntry): string | undefined {
  const args = entry.args as Record<string, unknown> | null | undefined;
  const d = args !== null && typeof args === "object" ? args["description"] : undefined;
  return typeof d === "string" && d.trim().length > 0 ? d.trim() : entry.summary.length > 0 ? entry.summary : undefined;
}

/**
 * The lane's moves under a finger: pressed, the lane opens them as a sheet from the window's foot, each
 * with its words (round 5, 5D) — a phone has no hover and no split.
 *
 *   the sheet        at the foot, --panel, radius 18 18 0 0, the lift; padding 8 14 18
 *   its grab         38 × 4, radius 4, --line, 10 under
 *   its head         the agent's name 600, what it is doing --dim
 *   a row            row, centred, gap 12, padding 11 4, a --line rule above; the icon 16 --dim, the
 *                    words app 14 --text, the note 11.5 --dim
 */
function LaneSheet({ lane, ctx, done }: { lane: AgentLane; ctx: RailCtx; done: () => void }): JSX.Element {
  const t = useTokens();
  const host = useContext(AgentHostContext);
  const fork = ctx.forkOf(lane.call);
  const known = host?.info?.(lane.call);
  const name = known?.name ?? (fork !== undefined ? subagentNameOf(fork) : undefined) ?? "agent";
  const buttons = laneButtons(lane, ctx, host, true);
  return (
    <View position="absolute" left={0} right={0} bottom={0} paddingTop={8} paddingHorizontal={14} paddingBottom={18} backgroundColor={t.v("panel") as never} borderTopLeftRadius={18} borderTopRightRadius={18} {...({ boxShadow: String(t.v("lift")) } as object)}>
      <View width={38} height={4} borderRadius={4} backgroundColor={t.v("line") as never} alignSelf="center" marginBottom={10} />
      <View flexDirection="row" alignItems="center" gap={8} marginBottom={8} minWidth={0}>
        <Txt spec={{ voice: "app", scale: 13 / 12.5, weight: 600, color: "text" }} flexShrink={1} ellip>
          {name}
        </Txt>
        {lane.background ? <Txt spec={{ voice: "app", scale: 10 / 12.5, color: "dim", upper: true, ls: 0.07 }}>background</Txt> : null}
      </View>
      {buttons.map((b) => (
        <Press
          key={b.icon}
          onPress={() => {
            b.go?.();
            done();
          }}
          label={b.say}
          flexDirection="row"
          alignItems="center"
          gap={12}
          paddingVertical={11}
          paddingHorizontal={4}
          borderTopWidth={1}
          borderStyle="solid"
          borderColor={t.v("line") as never}
        >
          <Icon name={b.icon} size={16} color={String(t.v(b.on ? "accent" : "dim"))} />
          <View flexShrink={1} minWidth={0}>
            <Txt spec={{ voice: "app", scale: 14 / 12.5, color: "text" }}>{b.say}</Txt>
            {b.note !== undefined ? <Txt spec={{ voice: "app", scale: 11.5 / 12.5, color: "dim" }}>{b.note}</Txt> : null}
          </View>
        </Press>
      ))}
    </View>
  );
}

// --- several agents at once ----------------------------------------------------

/** What one agent of a batch says of itself: its line's words, read as `AgentLaneRow` reads them. */
function useAgentSays(ctx: RailCtx, lane: AgentLane): { name: string; kind: string; steps: number; took: string; running: boolean; chain: TranscriptEntry[]; walkIn?: () => void } {
  const host = useContext(AgentHostContext);
  const fork = ctx.forkOf(lane.call);
  // This run's own stretch of the agent's conversation, and whether this run is still going.
  const chain = useMemo(() => runOf(ctx, lane, ctx.sidechainOf?.(lane.call) ?? []), [ctx, lane]);
  const own = ctx.forkOf(lane.key);
  const running = lane.back === undefined && lane.next === undefined && (ctx.streaming.has(lane.call) || (ctx.working && (own?.result === undefined || lane.background)));
  const now = useNow(running);
  const local = useMemo(() => (fork !== undefined ? subagentLineOf(fork, chain, ctx.sidechainOf, running) : undefined), [fork, chain, ctx, running]);
  const known = host?.info?.(lane.call);
  const sub = local?.sub;
  const name = known?.name ?? sub?.name ?? "agent";
  const walkIn = host?.walkIn !== undefined ? () => host.walkIn!(lane.call, name) : ctx.onOpenSidechain !== undefined ? () => ctx.onOpenSidechain!(lane.call, name) : undefined;
  return {
    name,
    kind: known?.kind ?? sub?.kind ?? "agent",
    steps: known?.steps ?? sub?.steps ?? 0,
    took: known?.took ?? (sub?.startedAt === undefined ? "" : `${secondsOf(Math.max(0, (running ? now : (sub.lastAt ?? sub.startedAt)) - sub.startedAt))}${running ? " so far" : ""}`),
    running,
    chain,
    ...(walkIn !== undefined ? { walkIn } : {}),
  };
}

/**
 * Agents one turn started together and waited for together: one lane, and opened, a concurrent band
 * under it (`SessionBands.tsx`' — round 2, D): two side by side, three or more as tabs, the switch in
 * the band's corner. Folded, its line names them all.
 *
 *   the band        margin-left so its lane (drawn by the rail down its left, 9 in) stands under the
 *                   knot's lane; padding 30 0 4 20 (the switch over its top right)
 *   the switch      absolute, top 0, right 0, a 1px --line box, radius 6, clipped; app 11, padding 2 8,
 *                   --panel --dim, chosen --panel-2 --text
 *   columns         row, gap 12, top-aligned, each flex 1
 *   tabs            row, gap 2, 60 clear at the right; a tab at most 220, data 11.5, padding 4 12, radius
 *                   8 8 0 0, a --line edge but the bottom; --bg --dim, chosen --panel --text
 *   a column        its head (go in, its kind, its name 600, steps · time, ✓ or the pulse), then its
 *                   sheet: --panel, 1px --line, radius 12 (under tabs, its top left 0)
 */
function BatchRow({ lane, ctx }: { lane: AgentLane; ctx: RailCtx }): JSX.Element {
  const t = useTokens();
  const calls = lane.batch ?? [lane.call];
  const members = calls.map((call) => ctx.rail.lanes.find((one) => one.key === call)!).filter((one) => one !== undefined);
  const says = members.map((member) => useAgentSays(ctx, member)); // eslint-disable-line react-hooks/rules-of-hooks -- a batch's members are fixed for its row
  const [tabbed, setTabbed] = useState(members.length > 2);
  const [chosen, setChosen] = useState(0);
  const isOpen = ctx.open.has(lane.call);
  const running = says.filter((one) => one.running).length;
  const steps = says.reduce((n, one) => n + one.steps, 0);
  const took = says.map((one) => one.took).sort((a, b) => b.length - a.length)[0] ?? "";
  const words = { voice: "app" as const, scale: 11.5 / 12.5, color: "dim" };
  const column = (i: number, flat: boolean): JSX.Element => {
    const one = says[i]!;
    return (
      // Side by side the columns share the row (flex 1); tabbed, the one shown stands in a column of its own, as tall as it is.
      <View key={members[i]!.call} {...(flat ? {} : { flex: 1 })} minWidth={0}>
        {flat ? null : <ColumnHead one={one} />}
        <View
          minWidth={0}
          borderWidth={1}
          borderStyle="solid"
          borderColor={t.v("line") as never}
          borderRadius={12}
          {...(flat ? { borderTopLeftRadius: 0 } : {})}
          backgroundColor={t.v("panel") as never}
          overflow="hidden"
        >
          {flat ? (
            <View paddingTop={6} paddingHorizontal={10}>
              <ColumnHead one={one} />
            </View>
          ) : null}
          {ctx.nested(one.chain, one.running, ctx.hueOf(members[i]!.call), false)}
        </View>
      </View>
    );
  };
  return (
    <View flexDirection="column" minWidth={0}>
      <View ref={ctx.register(keyOf(lane.call, "fork", "head")) as never} minWidth={0}>
        <ChildRunLine
          verb={`${members.length} agents`}
          name={says.map((one) => one.name).join(", ")}
          waits={[]}
          running={running > 0 ? { step: `${running} running`, path: [] } : undefined}
          steps={steps}
          took={took}
          open={isOpen}
          onToggle={() => ctx.toggle(lane.call)}
          nest={false}
        >
          {null}
        </ChildRunLine>
      </View>
      {isOpen ? (
        <>
          <View ref={ctx.register(keyOf(lane.call, "fork", "nest"), { trunk: 9, draw: true }) as never} marginLeft={NEST_LEFT} paddingLeft={20} paddingTop={30} paddingBottom={4} minWidth={0} position="relative">
            <View position="absolute" top={0} right={0} flexDirection="row" borderWidth={1} borderStyle="solid" borderColor={t.v("line") as never} borderRadius={6} overflow="hidden">
              {(["Side by side", "Tabbed"] as const).map((mode) => {
                const on = (mode === "Tabbed") === tabbed;
                return (
                  <Press key={mode} onPress={() => setTabbed(mode === "Tabbed")} label={mode} paddingVertical={2} paddingHorizontal={8} backgroundColor={t.v(on ? "panel-2" : "panel") as never}>
                    <Txt spec={{ voice: "app", scale: 11 / 12.5, color: on ? "text" : "dim" }}>{mode}</Txt>
                  </Press>
                );
              })}
            </View>
            {tabbed ? (
              <View minWidth={0}>
                <View flexDirection="row" gap={2} paddingRight={60} minWidth={0}>
                  {says.map((one, i) => (
                    <Press
                      key={members[i]!.call}
                      onPress={() => setChosen(i)}
                      label={one.name}
                      maxWidth={220}
                      paddingVertical={4}
                      paddingHorizontal={12}
                      borderWidth={1}
                      borderBottomWidth={0}
                      borderStyle="solid"
                      borderColor={t.v("line") as never}
                      borderTopLeftRadius={8}
                      borderTopRightRadius={8}
                      backgroundColor={t.v(i === chosen ? "panel" : "bg") as never}
                    >
                      <Txt spec={{ voice: "data", scale: 11.5 / 12, color: i === chosen ? "text" : "dim" }} numberOfLines={1}>
                        {`${one.name}${one.running ? "" : " ✓"}`}
                      </Txt>
                    </Press>
                  ))}
                </View>
                {column(Math.min(chosen, says.length - 1), true)}
              </View>
            ) : (
              <View flexDirection="row" gap={12} alignItems="flex-start" minWidth={0}>
                {says.map((_, i) => column(i, false))}
              </View>
            )}
          </View>
          <View ref={ctx.register(keyOf(lane.call, "fork", "foot")) as never} role="note" flexDirection="row" alignItems="center" gap={8} padding={4} minHeight={30} minWidth={0}>
            {running > 0 ? <Pulse /> : <Icon name="check" size={13} color={String(t.v("ok"))} />}
            <Txt spec={{ voice: "data", scale: 11 / 12, color: "text" }}>{`${members.length} agents`}</Txt>
            <Txt spec={words}>{running > 0 ? `${running} still running` : "returned"}</Txt>
            <Txt spec={{ voice: "data", scale: 10.5 / 12, color: "dim", tabular: true }} marginLeft="auto" paddingHorizontal={3}>
              {took}
            </Txt>
          </View>
        </>
      ) : null}
    </View>
  );
}

/** A band column's head: go in, its kind and name, steps and time, done or running. */
function ColumnHead({ one }: { one: ReturnType<typeof useAgentSays> }): JSX.Element {
  const t = useTokens();
  const words = { voice: "app" as const, scale: 11.5 / 12.5, color: "dim" };
  return (
    <View flexDirection="row" alignItems="center" gap={7} paddingBottom={5} minWidth={0}>
      {one.walkIn !== undefined ? (
        <Press onPress={one.walkIn} label={`go into ${one.name}`} title={`open ${one.name} as the main view`} width={22} height={22} alignItems="center" justifyContent="center" borderWidth={1} borderStyle="solid" borderColor={t.v("line") as never} borderRadius={6} backgroundColor={t.v("panel-2") as never}>
          <View transform={[{ rotate: "-90deg" }]}>
            <Icon name="chevron" size={11} color={String(t.v("dim"))} />
          </View>
        </Press>
      ) : null}
      <Txt spec={words} flexShrink={0}>
        {one.kind}
      </Txt>
      <Txt spec={{ ...words, weight: 600, color: "text" }} flexShrink={1} ellip>
        {one.name}
      </Txt>
      <View flex={1} />
      {one.running ? <Pulse /> : <Icon name="check" size={12} color={String(t.v("ok"))} />}
      <Txt spec={{ voice: "data", scale: 10.5 / 12, color: "dim", tabular: true }} flexShrink={0}>
        {`${one.steps} steps · ${one.took}`}
      </Txt>
    </View>
  );
}

// --- side by side ----------------------------------------------------------------

/** What a time-band row holds: one side's run of entries, from one moment. */
interface BandRun {
  side: "agent" | "here";
  at: number | undefined;
  entries: TranscriptEntry[];
}

/**
 * Two stretches as runs in the order they happened: each side's entries, a run per side until the other
 * spoke. An entry with no time of its own goes with the one before it on its side.
 */
export function bandRunsOf(agent: readonly TranscriptEntry[], here: readonly TranscriptEntry[]): BandRun[] {
  type Item = { side: BandRun["side"]; at: number; seq: number; entry: TranscriptEntry };
  const items: Item[] = [];
  const add = (side: BandRun["side"], entries: readonly TranscriptEntry[], offset: number): void => {
    let last = Number.NEGATIVE_INFINITY;
    entries.forEach((entry, i) => {
      const at = (entry as { at?: number }).at;
      if (typeof at === "number") last = at;
      items.push({ side, at: last, seq: offset + i, entry });
    });
  };
  add("agent", agent, 0);
  add("here", here, agent.length);
  items.sort((a, b) => a.at - b.at || a.seq - b.seq);
  const runs: BandRun[] = [];
  for (const item of items) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.side === item.side) last.entries.push(item.entry);
    else runs.push({ side: item.side, at: Number.isFinite(item.at) ? item.at : undefined, entries: [item.entry] });
  }
  return runs;
}

/**
 * A background agent's stretch laid out beside the conversation by time (⧉, round 2, G): the agent's
 * column on the left, where its lane runs, the conversation's on the right, a row per moment one of
 * them spoke, its time in the gutter before them.
 *
 *   the band      column, margin 6 0; its head row: the agent (its lane's dot, its kind, its name 600,
 *                 "background") and "This conversation", app 12 --dim, 5 under
 *   a row         grid 56 | 1fr | 1fr, gap 12; the time data 11 --dim, right, 10 down
 *   a cell        --panel, a --line edge either side; the first of a column's cells rounds its top (12),
 *                 the last its foot; a column with nothing at that moment is empty ground
 */
export function TimeBand({ lane, ctx, here, draw }: { lane: AgentLane; ctx: RailCtx; here: readonly TranscriptEntry[]; draw: (entries: TranscriptEntry[]) => ReactNode }): JSX.Element {
  const t = useTokens();
  const one = useAgentSays(ctx, lane);
  const fork = ctx.forkOf(lane.key);
  const from = fork?.at;
  const agent = useMemo(() => (from === undefined ? one.chain : one.chain.filter((entry) => ((entry as { at?: number }).at ?? from) >= from)), [one.chain, from]);
  const runs = useMemo(() => bandRunsOf(agent, here), [agent, here]);
  const clock = (at: number | undefined): string => (at === undefined ? "" : new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
  const colour = cssColour(t, ctx.hueOf(lane.call));
  const head = { voice: "app" as const, scale: 12 / 12.5, color: "dim" };
  const cell = (side: BandRun["side"], i: number): Record<string, unknown> => {
    const sideRuns = runs.map((run, k) => (run.side === side ? k : -1)).filter((k) => k >= 0);
    const first = sideRuns[0] === i;
    const last = sideRuns[sideRuns.length - 1] === i;
    return {
      flex: 1,
      minWidth: 0,
      backgroundColor: t.v("panel"),
      borderLeftWidth: 1,
      borderRightWidth: 1,
      borderStyle: "solid",
      borderColor: t.v("line"),
      ...(first ? { borderTopWidth: 1, borderTopLeftRadius: 12, borderTopRightRadius: 12 } : {}),
      ...(last ? { borderBottomWidth: 1, borderBottomLeftRadius: 12, borderBottomRightRadius: 12 } : {}),
    };
  };
  return (
    <View ref={ctx.register("band:together") as never} flexDirection="column" marginVertical={6} minWidth={0}>
      <View flexDirection="row" gap={12} paddingBottom={5} minWidth={0}>
        <View width={56} />
        <View flex={1} flexDirection="row" alignItems="center" gap={7} minWidth={0}>
          <View width={8} height={8} borderRadius={4} backgroundColor={colour as never} />
          <Txt spec={head}>{one.kind}</Txt>
          <Txt spec={{ ...head, weight: 600, color: "text" }} flexShrink={1} ellip>
            {one.name}
          </Txt>
          <Txt spec={{ voice: "app", scale: 10 / 12.5, color: "dim", upper: true, ls: 0.07 }}>background</Txt>
        </View>
        <View flex={1} flexDirection="row" alignItems="center" gap={7} minWidth={0}>
          <View width={8} height={8} borderRadius={4} backgroundColor={cssColour(t, "var(--rule)") as never} />
          <Txt spec={{ ...head, weight: 600, color: "text" }}>This conversation</Txt>
        </View>
      </View>
      {runs.map((run, i) => (
        <View key={i} flexDirection="row" gap={12} minWidth={0}>
          <Txt spec={{ voice: "data", scale: 11 / 12, color: "dim", tabular: true }} width={56} textAlign="right" paddingTop={10}>
            {clock(run.at)}
          </Txt>
          {run.side === "agent" ? (
            <>
              <View {...(cell("agent", i) as object)}>{draw(run.entries)}</View>
              <View flex={1} minWidth={0} {...(runs.slice(i + 1).some((r) => r.side === "here") && runs.slice(0, i).some((r) => r.side === "here") ? (cell("here", -1) as object) : {})} />
            </>
          ) : (
            <>
              <View flex={1} minWidth={0} {...(runs.slice(i + 1).some((r) => r.side === "agent") && runs.slice(0, i).some((r) => r.side === "agent") ? (cell("agent", -1) as object) : {})} />
              <View {...(cell("here", i) as object)}>{draw(run.entries)}</View>
            </>
          )}
        </View>
      ))}
    </View>
  );
}

/** The rail a transcript is drawn inside, for a host that lays parts of it out on its own (side by side). */
export function useRail(): RailCtx | null {
  return useContext(RailContext);
}
