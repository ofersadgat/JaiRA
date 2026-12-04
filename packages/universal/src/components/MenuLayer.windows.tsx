import { useEffect, useRef, type JSX, type ReactNode } from "react";
import { Pressable } from "react-native";
import { onWindowKey } from "../desktop";
import { CoverOrder, Overlay, useCoverPages } from "./floats/overlay";

/**
 * `MenuLayer.tsx` in JaiRA for Windows: the window's overlay (`floats/overlay.tsx`) rather than a
 * `Modal` — React Native for Windows sizes a modal's window to its content, and a menu layer is a
 * transparent sheet with its float placed absolutely in it, so the window came out 0 by 0 and nothing
 * showed (measured 2026-11-27). As on web (`MenuLayer.web.tsx`): a press outside closes it, and Escape
 * closes the layer on top and no other.
 */
const OPEN: { close: () => void }[] = [];

export const FLOATS: Record<string, unknown> = {};

export function MenuLayer({ onClose, z = 1100, covers = false, children }: {
  onClose: () => void;
  z?: number;
  through?: string;
  closeOnResize?: boolean;
  /**
   * The layer covers the window (a dialog on its scrim): the pages, windows of their own that draw over
   * anything React Native draws, hide while it is open, but for those inside it (`useCoverPages`).
   */
  covers?: boolean;
  children: ReactNode;
}): JSX.Element {
  const latest = useRef(onClose);
  latest.current = onClose;
  const order = useCoverPages(covers);
  useEffect(() => {
    const me = { close: () => latest.current() };
    OPEN.push(me);
    const off = onWindowKey(
      (key) => {
        if (key.key !== "Escape" || OPEN[OPEN.length - 1] !== me) return;
        key.preventDefault();
        me.close();
      },
      { capture: true },
    );
    return () => {
      off();
      const at = OPEN.indexOf(me);
      if (at >= 0) OPEN.splice(at, 1);
    };
  }, []);
  return (
    <Overlay z={z} pointerEvents="box-none">
      <Pressable onPress={() => latest.current()} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} accessibilityLabel="close the menu" />
      <CoverOrder.Provider value={order}>{children}</CoverOrder.Provider>
    </Overlay>
  ) as unknown as JSX.Element;
}
