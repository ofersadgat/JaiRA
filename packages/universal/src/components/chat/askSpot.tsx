import { createContext, useContext, useLayoutEffect, useRef, type JSX, type ReactNode } from "react";
import { View } from "@tamagui/core";

/**
 * Where a page draws the things it asks the person — an approval, a question, a gate — by request id:
 * what a wait pill's press goes to (`AgentPage`'s jump). The pill went to the page's end, and an ask
 * drawn anywhere above it (under its call's row, with a background command's live terminal kept under
 * the summary after it) was never brought into view: the press did nothing (2026-12-06).
 */
export interface AskSpots {
  place: (requestId: string, node: unknown) => void;
  drop: (requestId: string, node: unknown) => void;
}

export const AskSpotsContext = createContext<AskSpots | undefined>(undefined);

/** One ask, marked where it is drawn on the page. Off a page (a dialog, the gallery) it is just its children. */
export function AskSpot({ id, children }: { id: string; children: ReactNode }): JSX.Element {
  const spots = useContext(AskSpotsContext);
  const node = useRef<unknown>(null);
  useLayoutEffect(() => {
    const at = node.current;
    if (spots === undefined || at === null) return;
    spots.place(id, at);
    return () => spots.drop(id, at);
  }, [spots, id]);
  if (spots === undefined) return <>{children}</>;
  return (
    <View ref={node as never} flexDirection="column" minWidth={0}>
      {children}
    </View>
  );
}
