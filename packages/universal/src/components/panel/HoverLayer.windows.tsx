import type { JSX, ReactNode } from "react";
import { Overlay } from "../floats/overlay";

/** The Windows half of `HoverLayer.tsx`: the window's overlay, taking the pointer only where the card is (web's is `HoverLayer.web.tsx`). */
export function HoverLayer({ children }: { children: ReactNode }): JSX.Element {
  return (
    <Overlay z={1000} pointerEvents="box-none">
      {children}
    </Overlay>
  ) as unknown as JSX.Element;
}
