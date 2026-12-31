import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type JSX, type ReactNode, type RefObject } from "react";
import { Animated, type ScrollViewInstance } from "react-native";
import { View, isWeb } from "@tamagui/core";
import type { BlockSpan } from "@jaira/ui/programCalls";
import { useTokens } from "@mist-weaver-framework/ui";

/**
 * Where a conversation's messages and blocks stand on its page: each says what it is as it is drawn (a
 * message its day, a block the moments it spans), and the page asks where they are when it scrolls or
 * grows — for the day over it (`DayChip`) and the steps beside it (`stepBookmarks.ts`). Asked of the
 * views themselves, in every window: a browser's rects, and elsewhere each one's place in the scroller's
 * content (`measureLayout`), kept until the content changes, since a scroll moves none of them in it.
 */
interface Mark {
  day?: string;
  span?: BlockSpan;
  /** Light the block for a moment (a step picked landed on it). */
  light?: () => void;
}

interface Registry {
  set: (node: object, mark: { current: Mark }) => void;
  drop: (node: object) => void;
}

const PageMarksContext = createContext<Registry | null>(null);
export const PageMarksProvider = PageMarksContext.Provider;

/** Inside a block: a conversation nested in one (an agent's, under its call) has no blocks of the page's own. */
const InBlockContext = createContext(false);

export interface PlacedMark extends Mark {
  /** Its top below the view's, negative once it has passed. */
  top: number;
  height: number;
}

/** The page as it stands: its marks from the top down, how tall its view is and how far it is scrolled. */
export interface PageStand {
  marks: PlacedMark[];
  height: number;
  scrolled: number;
}

type Host = {
  getBoundingClientRect?: () => { top: number; height: number };
  measureLayout?: (to: unknown, ok: (x: number, y: number, w: number, h: number) => void, fail: () => void) => void;
};

/** The page's half: what its marks register with, `stand()`, and `moved()` for when its content changed. */
export function usePageMarks(
  scroller: RefObject<ScrollViewInstance | null>,
  /** Off the DOM: the scroller's content, how far it is scrolled and how tall its view is. */
  native: { content: () => unknown; at: () => { y: number; height: number } },
): { registry: Registry; stand: () => PageStand | null; moved: () => void } {
  const nodes = useRef(new Map<object, { current: Mark }>());
  const placed = useRef(new Map<object, { y: number; height: number }>());
  const from = useRef(native);
  from.current = native;
  const registry = useMemo<Registry>(
    () => ({
      set: (node, mark) => void nodes.current.set(node, mark),
      drop: (node) => {
        nodes.current.delete(node);
        placed.current.delete(node);
      },
    }),
    [],
  );
  const moved = useCallback(() => placed.current.clear(), []);
  const stand = useCallback((): PageStand | null => {
    const marks: PlacedMark[] = [];
    const inOrder = (height: number, scrolled: number): PageStand => ({ marks: marks.sort((a, b) => a.top - b.top), height, scrolled });
    if (isWeb) {
      const box = (scroller.current as unknown as { getScrollableNode?: () => HTMLElement | null } | null)?.getScrollableNode?.();
      if (box === null || box === undefined) return null;
      const top = box.getBoundingClientRect().top;
      for (const [node, mark] of nodes.current) {
        const rect = (node as Host).getBoundingClientRect?.();
        if (rect !== undefined) marks.push({ ...mark.current, top: rect.top - top, height: rect.height });
      }
      return inOrder(box.clientHeight, box.scrollTop);
    }
    const content = from.current.content();
    if (content === null) return null;
    const { y, height } = from.current.at();
    for (const [node, mark] of nodes.current) {
      if (!placed.current.has(node)) (node as Host).measureLayout?.(content, (_x, at, _w, tall) => void placed.current.set(node, { y: at, height: tall }), () => undefined);
      const place = placed.current.get(node);
      if (place !== undefined) marks.push({ ...mark.current, top: place.y - y, height: place.height });
    }
    return inOrder(height, y);
  }, [scroller]);
  return { registry, stand, moved };
}

/** A thing on the page saying what it is: the ref for its view. Nothing where no page asks. */
export function usePageMark(mark: Mark): ((node: unknown) => void) | undefined {
  const registry = useContext(PageMarksContext);
  const latest = useRef(mark);
  latest.current = mark;
  const held = useRef<object | null>(null);
  const ref = useCallback(
    (node: unknown) => {
      if (held.current !== null) registry?.drop(held.current);
      held.current = node as object | null;
      if (held.current !== null) registry?.set(held.current, latest);
    },
    [registry],
  );
  return registry === null ? undefined : ref;
}

/** A block of the thread, by the moments it spans; lit for a moment when a step picked lands on it. */
export function MarkedBlock({ span, children, ...box }: { span: BlockSpan | undefined; children: ReactNode } & Record<string, unknown>): JSX.Element {
  const nested = useContext(InBlockContext);
  const [lit, setLit] = useState(0);
  const ref = usePageMark(nested || span === undefined ? {} : { span, light: () => setLit((n) => n + 1) });
  return (
    <View ref={ref as never} {...(box as object)} {...(lit > 0 ? { position: "relative" } : {})}>
      <InBlockContext.Provider value={true}>{children}</InBlockContext.Provider>
      {lit > 0 ? <Ring key={lit} onGone={() => setLit(0)} /> : null}
    </View>
  );
}

/** 2px of --accent round the block for 1.2s, the last 0.5 of it fading, as a run's sheet is lit. */
function Ring({ onGone }: { onGone: () => void }): JSX.Element {
  const t = useTokens();
  const shown = useRef(new Animated.Value(1)).current;
  const gone = useRef(onGone);
  gone.current = onGone;
  useEffect(() => {
    const fade = Animated.timing(shown, { toValue: 0, delay: 720, duration: 480, useNativeDriver: !isWeb });
    fade.start();
    // By the clock, not the animation's own end: a window that draws nothing never says it.
    const timer = setTimeout(() => gone.current(), 1200);
    return () => {
      clearTimeout(timer);
      fade.stop();
    };
  }, [shown]);
  return <Animated.View style={{ position: "absolute", top: -2, right: -2, bottom: -2, left: -2, borderWidth: 2, borderColor: String(t.v("accent")), opacity: shown, pointerEvents: "none" }} />;
}
