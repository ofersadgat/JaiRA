import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore, type JSX, type ReactNode } from "react";
import { Platform, View, type LayoutChangeEvent } from "react-native";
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

/**
 * Where the floats over the window are drawn (2026-12-05): a page, a window of its own, draws over a
 * menu as it does over a dialog — the composer's Tools panel opened under a design in the split beside
 * it. A dialog hides the pages it covers; a menu is smaller than that, so the pages cut what a float
 * covers out of themselves instead (`JairaWebView.cpp`, `Place`) and the rest of them stays drawn.
 *
 * A float says where it stands with {@link useFloatHole}, in the window's points; a page reads the holes
 * made in its own covering layer or one opened after it ({@link usePageHoles}) — a menu opened from a
 * dialog cuts the page in that dialog, one from the window under it does not reach up into the dialog.
 * Only JaiRA for Windows has pages that are windows: elsewhere nothing is kept.
 */
export interface HoleRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const KEEPS_HOLES = Platform.OS === "windows";
const holes = new Map<number, HoleRect & { order: number }>();
const holeListeners = new Set<() => void>();
let holeVersion = 0;
let holeNext = 0;

function setHole(id: number, hole: (HoleRect & { order: number }) | null): void {
  const was = holes.get(id);
  if (hole === null ? was === undefined : was !== undefined && was.x === hole.x && was.y === hole.y && was.w === hole.w && was.h === hole.h && was.order === hole.order) return;
  if (hole === null) holes.delete(id);
  else holes.set(id, hole);
  holeVersion += 1;
  for (const listener of [...holeListeners]) listener();
}

/**
 * A float's place over the window, for the pages to cut out of themselves: `known` where the float
 * knows it (`Float`, placed by its own arithmetic), else what the returned `onLayout` hears — the view it
 * is given to must be a float's own box, standing straight in a layer that covers the window (a
 * `MenuLayer`'s, a `TipLayer`'s), so that its layout is in the window's points. `null` for none (a float
 * not yet placed, drawn where it will not be seen, or one shut by a host that outlives it).
 */
export function useFloatHole(known?: HoleRect | null): (e: LayoutChangeEvent) => void {
  const order = useContext(CoverOrder);
  const id = useRef(0);
  if (id.current === 0) id.current = ++holeNext;
  const [laid, setLaid] = useState<HoleRect | null>(null);
  const rect = known !== undefined ? known : laid;
  // Shut (`null`), what was heard goes: opened again, the float is heard where it then stands.
  if (known === null && laid !== null) setLaid(null);
  useLayoutEffect(() => {
    if (!KEEPS_HOLES) return;
    setHole(id.current, rect === null ? null : { ...rect, order });
  }, [rect?.x, rect?.y, rect?.w, rect?.h, order]);
  useLayoutEffect(() => {
    const mine = id.current;
    return () => setHole(mine, null);
  }, []);
  return useCallback((e: LayoutChangeEvent) => {
    if (!KEEPS_HOLES) return;
    const { x, y, width, height } = e.nativeEvent.layout;
    setLaid((was) => (was !== null && was.x === x && was.y === y && was.w === width && was.h === height ? was : { x, y, w: width, h: height }));
  }, []);
}

/** The holes a page cuts out of itself, in the window's points: `x,y,w,h` each, `;` between, `""` for none. */
export function usePageHoles(): string {
  const mine = useContext(CoverOrder);
  useSyncExternalStore(
    (listener) => {
      holeListeners.add(listener);
      return () => void holeListeners.delete(listener);
    },
    () => holeVersion,
  );
  return [...holes.values()]
    .filter((hole) => hole.order >= mine && hole.w > 0 && hole.h > 0)
    .map((hole) => `${hole.x},${hole.y},${hole.w},${hole.h}`)
    .join(";");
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
