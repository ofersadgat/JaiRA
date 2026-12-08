import { createContext, useContext, useEffect, useMemo, useRef, type JSX, type ReactNode, type RefObject } from "react";
import type { ScrollViewInstance } from "react-native";

/**
 * `Virtual.tsx` in a browser. A browser keeps no bitmap per text box, so nothing drawn is ever let go
 * here, and a piece is simply drawn. What keeps a long conversation small is drawing it from its end
 * (`chat/earlier.ts`): {@link Near} is the "Load earlier" mark's eye on the scroller.
 */
export interface ScrollWindow {
  content(): null;
  band(): { top: number; bottom: number };
  subscribe(listener: (why: "scrolled" | "moved") => void): () => void;
  /** The element that scrolls, which a mark watches its distance from. */
  scroller(): HTMLElement | null;
}

const NOTHING = (): void => undefined;
const ScrollWindowContext = createContext<ScrollWindow | null>(null);

export function useScrollWindow(scroller: RefObject<ScrollViewInstance | null>): { window: ScrollWindow; scrolled: (y: number) => void; sized: (height: number) => void; moved: (width?: number, height?: number) => void; atEnd: () => void } {
  const window = useMemo<ScrollWindow>(
    () => ({
      content: () => null,
      band: () => ({ top: -Infinity, bottom: Infinity }),
      subscribe: () => () => undefined,
      scroller: () => (scroller.current as unknown as { getScrollableNode?: () => HTMLElement | null } | null)?.getScrollableNode?.() ?? null,
    }),
    [scroller],
  );
  return { window, scrolled: NOTHING, sized: NOTHING, moved: NOTHING, atEnd: NOTHING };
}

export function ScrollWindowProvider({ window, children }: { window: ScrollWindow; children: ReactNode }): JSX.Element {
  return <ScrollWindowContext.Provider value={window}>{children}</ScrollWindowContext.Provider>;
}

/** How near the view a mark must come to be near: two screens either side. */
const NEAR = "200% 0px";

/** A piece of a long scroll: in a browser, simply drawn. */
export function Virtual({ children }: { children: ReactNode }): JSX.Element {
  return <>{children}</>;
}

/**
 * A mark that says when it comes within two screens of the scroller's view, once (`onNear`): the "Load
 * earlier" over a thread drawn from its end (`chat/earlier.ts`). Outside a scroll window, or with no
 * `IntersectionObserver`, it is near at once.
 */
export function Near({ onNear, children }: { onNear: () => void; children: ReactNode }): JSX.Element {
  const scroll = useContext(ScrollWindowContext);
  const box = useRef<HTMLDivElement>(null);
  const tell = useRef(onNear);
  tell.current = onNear;
  useEffect(() => {
    const el = box.current;
    if (el === null) return undefined;
    if (typeof IntersectionObserver === "undefined") {
      tell.current();
      return undefined;
    }
    let told = false;
    const near = new IntersectionObserver(
      (entries) => {
        if (told || !entries.some((entry) => entry.isIntersecting)) return;
        told = true;
        tell.current();
      },
      { root: scroll?.scroller() ?? null, rootMargin: NEAR },
    );
    near.observe(el);
    return () => near.disconnect();
  }, [scroll]);
  return <div ref={box}>{children}</div>;
}
