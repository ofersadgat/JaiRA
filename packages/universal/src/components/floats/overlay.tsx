import { createContext, useContext, useLayoutEffect, useRef, useSyncExternalStore, type JSX, type ReactNode } from "react";
import { View } from "react-native";
import { AppContext } from "../../app/shell";
import { PhoneContext } from "../../app/phone";
import { ReplayWhereProvider, useReplayWhere } from "../../tokensReplay";

/** The covering layer a page stands in, 0 for none (`useCoverPages`). */
export const CoverOrder = createContext(0);

/**
 * A layer over the whole window, for what web portals into `<body>` (a tooltip, a hover card): JaiRA
 * for Windows has no portal, so what an {@link Overlay} holds is drawn by the {@link OverlayHost} the app
 * puts over everything (`packages/windows/src/WindowsApp.tsx`), in the window's coordinates.
 *
 * Drawn away from where it is declared, it would lose the context it was declared in: what it needs of
 * that is carried across — where it stands in the token cascade, the shell, whether it is a phone's, the
 * covering layer it is in. Used by the Windows halves of `TipLayer`, `HoverLayer` and `MenuLayer`.
 */
interface Entry {
  id: number;
  z: number;
  pointerEvents: "none" | "box-none";
  node: ReactNode;
}

const entries = new Map<number, Entry>();
const listeners = new Set<() => void>();
let version = 0;
let next = 0;

function changed(): void {
  version += 1;
  for (const listener of [...listeners]) listener();
}

export function Overlay({ z = 1000, pointerEvents = "none", children }: { z?: number; pointerEvents?: "none" | "box-none"; children: ReactNode }): null {
  const where = useReplayWhere();
  const shell = useContext(AppContext);
  const phone = useContext(PhoneContext);
  const cover = useContext(CoverOrder);
  const id = useRef(0);
  if (id.current === 0) id.current = ++next;
  useLayoutEffect(() => {
    entries.set(id.current, {
      id: id.current,
      z,
      pointerEvents,
      node: (
        <AppContext.Provider value={shell}>
          <PhoneContext.Provider value={phone}>
            <ReplayWhereProvider where={where}>
              <CoverOrder.Provider value={cover}>{children}</CoverOrder.Provider>
            </ReplayWhereProvider>
          </PhoneContext.Provider>
        </AppContext.Provider>
      ),
    });
    changed();
  });
  useLayoutEffect(() => {
    const mine = id.current;
    return () => {
      entries.delete(mine);
      changed();
    };
  }, []);
  return null;
}

/**
 * The layers that cover the window (a dialog on its scrim), in the order they opened. A page is a window
 * of its own over the app (`JairaWebViewNativeComponent.ts`) and draws over anything React Native draws,
 * a dialog too: while a layer covers the window, the pages under it are hidden. A page inside a layer
 * (a code view in a dialog) is under only the layers opened after it: {@link CoverOrder} says which
 * layer it is in.
 */
const covering = new Set<number>();
const coverListeners = new Set<() => void>();
let coverNext = 0;

/**
 * A covering layer: its order, for {@link CoverOrder}, given once as it is first drawn; it covers the
 * window from the layout after, until it goes.
 */
export function useCoverPages(covers: boolean): number {
  const around = useContext(CoverOrder);
  const order = useRef(0);
  if (covers && order.current === 0) order.current = ++coverNext;
  useLayoutEffect(() => {
    if (!covers) return undefined;
    const mine = order.current;
    covering.add(mine);
    for (const listener of [...coverListeners]) listener();
    return () => {
      covering.delete(mine);
      for (const listener of [...coverListeners]) listener();
    };
  }, [covers]);
  // A layer that does not cover (a menu) stands where it was opened: in the layer it was opened from.
  return covers ? order.current : around;
}

/** Whether a layer opened after the one this page stands in covers the window: then the page hides. */
export function usePageCovered(): boolean {
  const mine = useContext(CoverOrder);
  return useSyncExternalStore(
    (listener) => {
      coverListeners.add(listener);
      return () => void coverListeners.delete(listener);
    },
    () => [...covering].some((order) => order > mine),
  );
}

export function OverlayHost(): JSX.Element {
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => version,
  );
  const layers = [...entries.values()].sort((a, b) => a.z - b.z || a.id - b.id);
  return (
    <View pointerEvents="box-none" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 1000 }}>
      {layers.map((layer) => (
        <View key={layer.id} pointerEvents={layer.pointerEvents} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: layer.z }}>
          {layer.node}
        </View>
      ))}
    </View>
  );
}
