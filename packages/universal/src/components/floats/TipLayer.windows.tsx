import type { JSX, ReactNode } from "react";
import { Overlay } from "./overlay";

/** The Windows half of `TipLayer.tsx`: the window's overlay, taking no pointer (web's is `TipLayer.web.tsx`). */
export function TipLayer({ children }: { children: ReactNode }): JSX.Element {
  return (
    <Overlay z={1000} pointerEvents="none">
      {children}
    </Overlay>
  ) as unknown as JSX.Element;
}
