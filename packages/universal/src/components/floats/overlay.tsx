import { useContext, useLayoutEffect, useRef, useSyncExternalStore, type JSX, type ReactNode } from "react";
import { View } from "react-native";
import { AppContext } from "../../app/shell";
import { PhoneContext } from "../../app/phone";
import { ReplayWhereProvider, useReplayWhere } from "../../tokensReplay";

/**
 * A layer over the whole window, for what web portals into `<body>` (a tooltip, a hover card): JaiRA
 * for Windows has no portal, so what an {@link Overlay} holds is drawn by the {@link OverlayHost} the app
 * puts over everything (`packages/windows/src/WindowsApp.tsx`), in the window's coordinates.
 *
 * Drawn away from where it is declared, it would lose the context it was declared in: what it needs of
 * that is carried across — where it stands in the token cascade, the shell, whether it is a phone's.
 * Used by the Windows halves of `TipLayer` and `HoverLayer` only.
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
            <ReplayWhereProvider where={where}>{children}</ReplayWhereProvider>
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
