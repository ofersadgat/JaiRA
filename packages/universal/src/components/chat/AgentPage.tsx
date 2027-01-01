import { Fragment, isValidElement, useEffect, useMemo, useRef, useState, type JSX, type MutableRefObject, type ReactNode } from "react";
import { ScrollView, View as RNView, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance } from "react-native";
import { View, isWeb } from "@tamagui/core";
import type { InstanceNode, SessionView } from "@jaira/shared/browser";
import { ApprovalAskContext, type ApprovalAsk } from "@jaira/ui/workSummaryContext";
import { CallGateContext, CallInterruptContext } from "@jaira/ui/programCalls";
import type { LiveTail, TranscriptEntry } from "@jaira/ui/transcript";
import type { ArtifactSurface, EditMessage } from "@jaira/ui/transcriptViewTypes";
import { isDesktop, keyHandler, PLAIN_SCROLLER, scrollbarProps } from "@mist-weaver-framework/ui";
import { localRect } from "@mist-weaver-framework/ui";
import { useTokens } from "@mist-weaver-framework/ui";
import { Transcript } from "../panel/SessionTranscript";
import { DayChip, type DayChipHandle } from "../panel/TranscriptMarks";
import { dayAt } from "@jaira/ui/pageReading";
import { PageMarksProvider, usePageMarks } from "./pageMarks";
import { OutcomeHostContext, StartedTaskHostContext } from "../panel/outcomeHost";
import { SubagentHostContext } from "../panel/subagentHost";
import { AgentHostContext } from "../panel/AgentRail";
import { ScrollWindowProvider, useScrollWindow } from "@mist-weaver-framework/ui";
import { EDGE_START, UP_KEYS, dragging, pressed, readerUp, repin, resized, scrolled, settled, type EdgeState } from "./liveEdge";
import { useStepBookmarks } from "./stepBookmarks";
import { AskSpotsContext, type AskSpots } from "./askSpot";
import { EarlierContext, KEEP_WINDOW, type Earlier } from "./earlier";
import { DRAWS_SLICES, FlatPageContext, PageItemContext, type FlatPage } from "./Paper";
import type { useChildRunHost } from "./childRunHost";

/** What a page's rows reach for — the lines of the runs, tasks and subagents its agent started, and its rail. */
export type AgentPageHosts = Partial<Pick<ReturnType<typeof useChildRunHost>, "outcomeHost" | "startedHost" | "subagentHost" | "agentHost">>;

const NO_ENTRIES: readonly TranscriptEntry[] = [];

/**
 * An agent's work as a page — the ONE way an agent's conversation is drawn, whichever agent it is (a
 * conversation's own, or a subagent it started, however deep) and wherever it stands (the main view, a
 * split's pane, the side panel; the person, 2026-11-25: "a subagent should render the same way a normal
 * agent renders … no matter where it appears"). The scroller that follows the live edge while the reader
 * is on it, the day over it, the steps it marks, the thread drawn from its end with more drawn
 * above as the reader reaches it (`earlier.ts`), and the hosts its rows reach for; what is ON the page is `children` (`AgentTranscript` on a
 * `Paper`, with what the host adds around it). How it looks:
 *
 *   the scroller     flex 1, scrolls, follows the live edge while the reader is on it (`liveEdge.ts`)
 *   the day          a chip floating over the page, sticky, 0 tall (`DayChip`, web)
 *   the end          `pillSpace` left free under the page, where the pills over the box would cover it
 *
 * `page` names what the page is of: another one opens at its end. `grew` is what, read again, grows it
 * (the thread, the live tail): followed while pinned.
 */
export function AgentPage({
  page,
  grew,
  ask,
  gateAt,
  interrupt,
  hosts,
  pillSpace = 0,
  steps,
  jumpRef,
  onAway,
  children,
}: {
  page: string;
  grew: readonly unknown[];
  /** The approval asked at its call's row (`askDrawnAtItsCall`); asked anywhere else, the host draws it on the page. */
  ask?: ApprovalAsk | undefined;
  /** A gate a call asked, under that call's row. */
  gateAt?: ((callId: string) => ReactNode | undefined) | undefined;
  /** Interrupting one call of the program. */
  interrupt?: ((instanceId: string) => void) | undefined;
  hosts?: AgentPageHosts | undefined;
  pillSpace?: number | undefined;
  /** The steps marked on the page (`useStepBookmarks`): the run's root, what is on the page, a step to go to, where the reader is. */
  steps?: { root: InstanceNode | undefined; entries: readonly TranscriptEntry[]; focus?: { instance: string; at: number } | undefined; onHere?: ((instance: string | undefined, onScreen?: ReadonlySet<string>) => void) | undefined } | undefined;
  /** Where the host's "to the live edge" is handed (a send, a pill's jump); given an ask's request id, to that ask. */
  jumpRef?: MutableRefObject<(to?: string) => void> | undefined;
  /** The reader let go of the live edge, or came back to it. */
  onAway?: ((away: boolean) => void) | undefined;
  /** What is on the page, given the scroller's height (the sheet is at least that tall). */
  children: (viewport: number | undefined) => ReactNode;
}): JSX.Element {
  const t = useTokens();
  const scroller = useRef<ScrollViewInstance | null>(null);
  // What a phone keeps drawn of the page: what shows and three screens either side (`Virtual`).
  const scrollWindow = useScrollWindow(scroller);
  /** Whether the reader is pinned to the live edge, and what lets go of it (`liveEdge.ts`). */
  const edge = useRef<EdgeState>(EDGE_START);
  const away = useRef(false);
  const tellAway = useRef(onAway);
  tellAway.current = onAway;
  const [viewport, setViewport] = useState<number | undefined>(undefined);
  const viewportOf = useRef<number | undefined>(undefined);
  viewportOf.current = viewport;
  /**
   * Whether the page is taller than its view: its scroll bar is shown from then on. Windows' scroll view
   * hides its bar while the content is no taller than the view and never looks again as it grows — a
   * thread drawn from its end begins one view tall (its `Paper`), so the bar was never seen
   * (2026-12-01). Turning the prop on is what makes it look again.
   */
  const [overflows, setOverflows] = useState(false);
  // Where the thread's blocks begin among the content's children (`Earlier.head`): kept in place from there.
  const [head, setHead] = useState(0);
  const headsOf = useRef(new Map<string, { index: number; first: { current: unknown } }>());
  /**
   * Which thread's head the scroll view keeps from: the last on the page whose first block drawn starts
   * above the view's bottom — the one in view, its mark showing or not — else the first. The scroll view
   * keeps the first child from that index whose bottom is below the view's top, wherever it is: a thread
   * further down filling in, its head chosen, moved the view down the page to it; and one in view, not
   * chosen, kept its mark, which never moves, while its blocks were drawn above what showed (2026-12-01).
   */
  const chooseHead = (): void => {
    const heads = [...headsOf.current.values()].sort((a, b) => a.index - b.index);
    if (heads.length === 0) return;
    const bottom = edge.current.y + (viewportOf.current ?? 0);
    let chosen = heads[0]!.index;
    let left = heads.length;
    const decide = (): void => setHead((was) => (was === chosen ? was : chosen));
    for (const one of heads) {
      // (Measured at once on a phone and this window; told again as each answers, should one not be.)
      whereIs(one.first.current, (y) => {
        if (y < bottom && one.index > chosen) chosen = one.index;
        if (left === 0) decide();
      });
      left -= 1;
    }
    decide();
  };
  // How many content children each of the page's items draws (`PageItemContext`), by its key.
  const [itemCounts, setItemCounts] = useState<ReadonlyMap<string, number>>(() => new Map());
  const counters = useRef(new Map<string, (children: number) => void>());
  const counterOf = (key: string): ((children: number) => void) => {
    let counter = counters.current.get(key);
    if (counter === undefined) {
      counter = (children) => setItemCounts((was) => (was.get(key) === children ? was : new Map(was).set(key, children)));
      counters.current.set(key, counter);
    }
    return counter;
  };
  /** The page's items, each told how many of the content's children come before it. */
  const laidOut = (content: ReactNode): ReactNode => {
    let offset = 0;
    return itemsOf(content).map((item, i) => {
      const key = isValidElement(item) && item.key !== null ? `k${String(item.key)}` : `i${i}`;
      const value = { offset, count: counterOf(key) };
      offset += itemCounts.get(key) ?? 1;
      return (
        <PageItemContext.Provider key={key} value={value}>
          {item}
        </PageItemContext.Provider>
      );
    });
  };
  const keepVisible = useMemo(() => ({ minIndexForVisible: head }), [head]);
  // The page drawn flat (`FlatPaper`): its content, what a thread's rail measures its rows against.
  const flatPage = useMemo<FlatPage>(() => ({ content: () => (scroller.current as unknown as { getInnerViewRef?: () => unknown } | null)?.getInnerViewRef?.() ?? null }), []);
  const content = useRef(0);
  const measured = (height: number | undefined, laid: number): void => {
    const over = height !== undefined && laid > height + 1;
    setOverflows((was) => (was === over ? was : over));
  };
  const settle = (next: EdgeState): void => {
    edge.current = next;
    if (away.current !== !next.pinned) {
      away.current = !next.pinned;
      tellAway.current?.(away.current);
    }
  };
  const toEnd = (): void => {
    // To the very end: `scrollToEnd` stops a fraction short on web.
    scroller.current?.scrollTo({ y: 1e9, animated: false });
    scrollWindow.atEnd();
  };
  // Where the page draws what it asks (`AskSpot`), by request id.
  const asks = useRef(new Map<string, unknown>());
  const askSpots = useMemo<AskSpots>(
    () => ({
      place: (id, node) => void asks.current.set(id, node),
      drop: (id, node) => {
        if (asks.current.get(id) === node) asks.current.delete(id);
      },
    }),
    [],
  );
  /**
   * The ask `id` brought into view, false when the page does not draw it: its bottom just above the pills
   * over the box, or its top at the view's top when it is taller than the view. Left of the live edge
   * unless that is where it is (`scrolled` pins again there).
   */
  const toAsk = (id: string): boolean => {
    const node = asks.current.get(id);
    if (node === undefined) return false;
    const go = (top: number, height: number, view: number): void => {
      const room = view - pillSpace;
      const to = height + 32 <= room ? top + height - room + 16 : top - 16;
      settle(readerUp(edge.current));
      scroller.current?.scrollTo({ y: Math.max(0, to), animated: true });
    };
    if (isWeb) {
      const box = scrollNode();
      if (box === null || !(node instanceof Element) || !node.isConnected) return false;
      const rect = localRect(node);
      go(rect.top - localRect(box).top + box.scrollTop, rect.height, box.clientHeight);
      return true;
    }
    const inside = scrollWindow.window.content();
    const view = node as { measureLayout?: (to: unknown, ok: (x: number, y: number, w: number, h: number) => void, fail: () => void) => void };
    if (inside === null || typeof view.measureLayout !== "function") return false;
    view.measureLayout(inside, (_x, y, _w, h) => go(y, h, viewportOf.current ?? edge.current.viewport), () => toEnd());
    return true;
  };
  /** To the live edge — or, given an ask's request id, to that ask where the page draws it. */
  const jump = (to?: string): void => {
    if (to !== undefined && toAsk(to)) return;
    settle(repin(edge.current));
    toEnd();
  };
  if (jumpRef !== undefined) jumpRef.current = jump;
  // Another page opens at its end, keeping nothing of the last one in place.
  useEffect(() => {
    kept.current = null;
    settle(repin(edge.current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);
  useEffect(() => {
    if (edge.current.pinned) toEnd();
    const settleTimer = setTimeout(() => {
      // Which day the page stands on once it has settled where it opened: a page opened at its end, that
      // nothing then scrolls or grows, had no day over it (2026-11-13, two panes on one conversation drew
      // the chip in one and not the other).
      readDay();
    }, 400);
    return () => clearTimeout(settleTimer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...grew, page]);
  // Where the messages and blocks stand (`pageMarks.tsx`): what the day over the page and the steps
  // beside it are read off. Not on a phone, which draws neither.
  const pageMarks = usePageMarks(scroller, { content: () => scrollWindow.window.content(), at: () => ({ y: edge.current.y, height: viewportOf.current ?? edge.current.viewport }) });
  const chip = useRef<DayChipHandle>(null);
  const readDay = (): void => {
    if (!isDesktop) return;
    const stand = pageMarks.stand();
    if (stand !== null) chip.current?.say(dayAt(stand.marks.flatMap((one) => (one.day !== undefined ? [{ day: one.day, top: one.top }] : []))));
  };
  // The thread on the page is drawn from its end (`earlier.ts`). What shows when blocks are drawn above
  // it is kept where it stands, while the reader is off the live edge: as the page grows, it scrolls as
  // far as the thread's anchor moved (`Earlier.keep`), every growth until the drawing settles — a page
  // of blocks lays out over several, slowly in a development build. What grows below (a reply streaming
  // in) does not move the anchor, and the reader's own scrolling, still going as the blocks come, is
  // theirs: in a browser the anchor is read where it shows, again after every scroll (so the browser's
  // own scroll anchoring, having moved it back already, leaves nothing to do); elsewhere where it stands
  // in the content, which a scroll does not change, and the page goes from the scroll it last asked for
  // until the scroll view reports it.
  const kept = useRef<{ anchor: unknown; last: number; until: number; asked: number | null } | null>(null);
  const scrollNode = (): HTMLElement | null => (scroller.current as unknown as { getScrollableNode?: () => HTMLElement | null } | null)?.getScrollableNode?.() ?? null;
  /** Where `anchor` is: in a browser, below the scroller's top as it shows; elsewhere, down the page's content. */
  const whereIs = (anchor: unknown, found: (y: number) => void): void => {
    if (isWeb) {
      const node = scrollNode();
      // An anchor gone from the page (another conversation opened in it) stands nowhere: not at its top.
      if (node === null || !(anchor instanceof Element) || !anchor.isConnected) return;
      found(localRect(anchor).top - localRect(node).top);
      return;
    }
    const content = scrollWindow.window.content();
    const view = anchor as { measureLayout?: (to: unknown, ok: (x: number, y: number) => void, fail: () => void) => void } | null;
    if (content === null || typeof view?.measureLayout !== "function") return;
    view.measureLayout(content, (_x, y) => found(y), () => undefined);
  };
  const keepInPlace = (): void => {
    const keep = kept.current;
    if (keep === null) return;
    if (Date.now() > keep.until || edge.current.pinned) {
      kept.current = null;
      return;
    }
    whereIs(keep.anchor, (y) => {
      if (kept.current !== keep) return;
      const moved = y - keep.last;
      if (Math.abs(moved) <= 0.5) return;
      // Kept until the drawing has settled: however long the first growth takes to come, then a while
      // after the last.
      keep.until = Date.now() + KEEP_WINDOW;
      if (isWeb) {
        const node = scrollNode();
        if (node !== null) node.scrollTop += moved;
        return;
      }
      keep.last = y;
      const to = Math.max(0, (keep.asked ?? edge.current.y) + moved);
      keep.asked = to;
      scroller.current?.scrollTo({ y: to, animated: false });
    });
  };
  /** A scroll, the reader's or the page's: in a browser, the anchor is read again where it now shows. */
  const keptScrolled = (y: number): void => {
    const keep = kept.current;
    if (keep === null) return;
    if (isWeb) whereIs(keep.anchor, (at) => void (keep.last = at));
    else if (keep.asked !== null && Math.abs(y - keep.asked) < 1) keep.asked = null;
  };
  // A moment the page was sent to (a step picked): drawn down from the block it happened in, on this page.
  const [revealed, setRevealed] = useState<{ page: string; at: number } | null>(null);
  const revealAt = revealed !== null && revealed.page === page ? revealed.at : undefined;
  const earlier = useMemo<Earlier>(
    () => ({
      page,
      revealAt,
      placed: () => {
        if (edge.current.pinned) toEnd();
        else keepInPlace();
      },
      head: (from, index, first) => {
        headsOf.current.set(from, { index, first });
        chooseHead();
      },
      drop: (from) => {
        headsOf.current.delete(from);
        chooseHead();
      },
      keep: (anchor) => {
        kept.current = null;
        if (edge.current.pinned || anchor === null || anchor === undefined) return;
        whereIs(anchor, (last) => {
          kept.current = { anchor, last, until: Infinity, asked: null };
        });
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [page, revealAt],
  );
  const reveal = (at: number): boolean => {
    if (revealAt !== undefined && revealAt <= at) return false;
    setRevealed({ page, at });
    return true;
  };
  const marks = useStepBookmarks(scroller, pageMarks.stand, steps?.root, steps?.entries ?? NO_ENTRIES, steps?.focus, steps?.onHere, () => settle(readerUp(edge.current)), () => edge.current.pinned, { at: revealAt, to: reveal });
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>): void => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    keptScrolled(contentOffset.y);
    scrollWindow.scrolled(contentOffset.y);
    settle(scrolled(edge.current, { y: contentOffset.y, content: contentSize.height, viewport: layoutMeasurement.height }, Date.now()));
    chip.current?.moving();
    readDay();
    marks.track();
    // A page with more than one thread keeps from the one the view is on now.
    if (!isWeb && headsOf.current.size > 1) chooseHead();
  };
  // What only the reader does, in JaiRA for Windows: a key upward, and a press that may unfold what it is
  // on — one nothing on the page took (its text) is not; the page is asked again on the way back up.
  const unpressed = useRef<EdgeState | null>(null);
  const reader = {
    onKeyDown: keyHandler((e: { key: string; shiftKey: boolean }) => {
      if ((UP_KEYS.has(e.key) || (e.key === " " && e.shiftKey)) && edge.current.y > 0) settle(readerUp(edge.current));
    }),
    onStartShouldSetResponderCapture: () => {
      unpressed.current = edge.current;
      edge.current = pressed(edge.current, Date.now());
      return false;
    },
    onStartShouldSetResponder: () => {
      if (unpressed.current !== null) edge.current = unpressed.current;
      return false;
    },
  };
  // What only the reader does (web): a wheel or a key upward lets go at once, before the scroll it makes
  // is reported (a word arriving in between would otherwise be followed back down); a drag of the
  // scrollbar or a finger makes the scrolls up during it the reader's; a press on something on the page
  // that can be pressed may unfold it (`resized`).
  useEffect(() => {
    if (!isWeb) return;
    const node = (scroller.current as unknown as { getScrollableNode?: () => HTMLElement | null } | null)?.getScrollableNode?.();
    if (node === null || node === undefined || typeof node.addEventListener !== "function") return;
    const onWheel = (e: WheelEvent): void => {
      if (e.deltaY < 0 && node.scrollTop > 0) settle(readerUp(edge.current));
    };
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      if (target !== null && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      if ((UP_KEYS.has(e.key) || (e.key === " " && e.shiftKey)) && node.scrollTop > 0) settle(readerUp(edge.current));
    };
    const onDown = (e: PointerEvent): void => {
      // The scroller itself under the pointer is its scrollbar.
      if (e.target === node) edge.current = dragging(edge.current, true, Date.now());
      else if (e.target instanceof Element) {
        const hit = e.target.closest('button, a, [role="button"], [tabindex]');
        if (hit !== null && hit !== node && node.contains(hit)) edge.current = pressed(edge.current, Date.now());
      }
    };
    const onTouch = (): void => {
      edge.current = dragging(edge.current, true, Date.now());
    };
    const onRelease = (): void => {
      if (edge.current.drivingUntil === Infinity) edge.current = dragging(edge.current, false, Date.now());
    };
    node.addEventListener("wheel", onWheel, { passive: true });
    node.addEventListener("keydown", onKey);
    node.addEventListener("pointerdown", onDown);
    node.addEventListener("touchstart", onTouch, { passive: true });
    window.addEventListener("pointerup", onRelease);
    window.addEventListener("touchend", onRelease);
    window.addEventListener("touchcancel", onRelease);
    return () => {
      node.removeEventListener("wheel", onWheel);
      node.removeEventListener("keydown", onKey);
      node.removeEventListener("pointerdown", onDown);
      node.removeEventListener("touchstart", onTouch);
      window.removeEventListener("pointerup", onRelease);
      window.removeEventListener("touchend", onRelease);
      window.removeEventListener("touchcancel", onRelease);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const dayChip = isDesktop ? <DayChip ref={chip} /> : null;
  const scrolling = (
    <ScrollView
      ref={scroller}
      {...(scrollbarProps(t) as object)}
      style={{ flex: 1, minHeight: 0, ...PLAIN_SCROLLER } as never}
      // The page's padding and grey: its sheet is drawn in slices, each a child of this (`FlatPaper`).
      // Positioned in a browser too (no stacking context: `NO_STACK`), as every box is on a phone: what is
      // placed on the page is placed against it — a thread's rail, measured against it (`measureFlat`).
      // Left static (`PLAIN_SCROLLER`), the rail stood against a box further out, and its agents' marks
      // missed the trunk the thread's slices draw (2026-12-04).
      contentContainerStyle={{ flexDirection: "column", flexGrow: 1, paddingHorizontal: 16, backgroundColor: t.v("bg"), ...PLAIN_SCROLLER, ...(isWeb ? { position: "relative" } : {}) } as never}
      // What shows stays where it stands as blocks are drawn above it (`chat/earlier.ts`): the first child
      // of the content showing, kept in place by the scroll view itself in the same frame — iOS, Android,
      // and Windows as this app builds it (mist-weaver-framework `patches/windows`). A browser does the same by itself
      // (CSS scroll anchoring).
      {...(isWeb ? {} : { maintainVisibleContentPosition: keepVisible })}
      showsVerticalScrollIndicator={isWeb || overflows}
      onLayout={(e) => {
        setViewport(e.nativeEvent.layout.height);
        measured(e.nativeEvent.layout.height, content.current);
        scrollWindow.sized(e.nativeEvent.layout.height);
        // A viewport that shrank (the composer grew a line, a wait came over the box) keeps the end.
        if (edge.current.pinned) toEnd();
      }}
      onScroll={onScroll}
      scrollEventThrottle={32}
      // A phone's drag and fling (web reads its own events above).
      onScrollBeginDrag={() => {
        edge.current = dragging(edge.current, true, Date.now());
      }}
      onScrollEndDrag={() => {
        edge.current = dragging(edge.current, false, Date.now());
      }}
      onMomentumScrollEnd={() => {
        edge.current = settled(edge.current);
      }}
      // Follow the live edge while pinned to it: everything that grows the page, but a row the reader
      // just opened (`resized`).
      onContentSizeChange={(width, height) => {
        content.current = height;
        measured(viewport, height);
        // Whatever grew moved what is under it: a phone measures its pieces again (`Virtual`).
        scrollWindow.moved(width, height);
        const { state, follow } = resized(edge.current, height, Date.now());
        settle(state);
        if (follow) toEnd();
        // Blocks drawn above what shows: what shows stays where it stood.
        else keepInPlace();
        pageMarks.moved();
        readDay();
        marks.track();
      }}
    >
      <ScrollWindowProvider window={scrollWindow.window}>
      <PageMarksProvider value={pageMarks.registry}>
       <EarlierContext.Provider value={earlier}>
       <FlatPageContext.Provider value={flatPage}>
        {/* Which day you are reading, floating over the page (sticky, 0 tall; over the scroller where nothing sticks). */}
        {isWeb ? dayChip : null}
        <OutcomeHostContext.Provider value={hosts?.outcomeHost}>
          <StartedTaskHostContext.Provider value={hosts?.startedHost}>
            <SubagentHostContext.Provider value={hosts?.subagentHost}>
              <AgentHostContext.Provider value={hosts?.agentHost}>
                <ApprovalAskContext.Provider value={ask}>
                  <AskSpotsContext.Provider value={askSpots}>
                    <CallInterruptContext.Provider value={interrupt}>
                      <CallGateContext.Provider value={gateAt}>{laidOut(children(viewport))}</CallGateContext.Provider>
                    </CallInterruptContext.Provider>
                  </AskSpotsContext.Provider>
                </ApprovalAskContext.Provider>
              </AgentHostContext.Provider>
            </SubagentHostContext.Provider>
          </StartedTaskHostContext.Provider>
        </OutcomeHostContext.Provider>
        {/* The end the pills over the box would cover, left free while they show. */}
        {pillSpace > 0 ? <View height={pillSpace} flexShrink={0} /> : null}
       </FlatPageContext.Provider>
       </EarlierContext.Provider>
      </PageMarksProvider>
      </ScrollWindowProvider>
    </ScrollView>
  );
  if (isWeb || dayChip === null) return scrolling;
  return (
    <RNView {...(reader as object)} style={{ flex: 1, minHeight: 0 }}>
      {scrolling}
      {dayChip}
    </RNView>
  );
}

/**
 * An agent's conversation as the page draws it — the same rows for every agent: each message's rail and
 * its controls, the agents it started on a rail beside it, what is far above drawn as it comes near.
 * `scope` is what a reader's type corrections are kept under: the conversation's, or a subagent's own.
 */

/** A page's items: what it was handed, fragments opened, nothing left out that draws. */
function itemsOf(content: ReactNode): ReactNode[] {
  const out: ReactNode[] = [];
  const walk = (node: ReactNode): void => {
    if (node === null || node === undefined || typeof node === "boolean") return;
    if (Array.isArray(node)) {
      for (const one of node) walk(one);
      return;
    }
    if (isValidElement(node) && node.type === Fragment) {
      walk((node.props as { children?: ReactNode }).children);
      return;
    }
    out.push(node);
  };
  walk(content);
  return out;
}

export function AgentTranscript({
  session,
  entries,
  live,
  working,
  empty,
  artifacts,
  onEdit,
  scope,
  narrated,
  doomedFrom,
  onOpenSidechain,
  onEarlier,
}: {
  session: SessionView | null;
  entries: TranscriptEntry[];
  live?: LiveTail | null | undefined;
  working?: boolean | undefined;
  empty?: string | undefined;
  artifacts?: ArtifactSurface | undefined;
  onEdit?: EditMessage | undefined;
  scope?: string | undefined;
  narrated?: boolean | undefined;
  doomedFrom?: number | undefined;
  onOpenSidechain?: ((call: string, name: string) => void) | undefined;
  /** More of the thread above what it holds (`Transcript`'s `onEarlier`). */
  onEarlier?: (() => void) | undefined;
}): JSX.Element {
  return (
    <Transcript
      session={session}
      entries={entries}
      {...(live !== undefined ? { live } : {})}
      {...(working !== undefined ? { working } : {})}
      {...(empty !== undefined ? { empty } : {})}
      {...(artifacts !== undefined ? { artifacts } : {})}
      {...(onEdit !== undefined ? { onEdit } : {})}
      {...(scope !== undefined ? { scope } : {})}
      {...(narrated === true ? { narrated: true } : {})}
      {...(doomedFrom !== undefined ? { doomedFrom } : {})}
      {...(onOpenSidechain !== undefined ? { onOpenSidechain } : {})}
      {...(onEarlier !== undefined ? { onEarlier } : {})}
      rails
      agentRail
      // Opened at its end: what is far above waits until it is scrolled near (web).
      deferFar
    />
  );
}

// On a page's sheet it draws its own slices (`FlatPaper`): each block one, a child of the page itself.
(AgentTranscript as unknown as Record<symbol, unknown>)[DRAWS_SLICES] = true;
