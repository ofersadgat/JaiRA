import { useEffect, useRef, type JSX } from "react";
import { View, type GestureResponderEvent, type View as HostView } from "react-native";
import { onWindowPointer, setPressWasLift, trackPointer } from "../desktop";
import type { LiftProps } from "./liftProps";

/**
 * Picking something up in JaiRA for Windows (`Lift.tsx` says what a lift is): with the mouse, as a
 * desktop does — the button held and the pointer moved past a few pixels lifts it, with no long press
 * (a finger's way of telling a drag from a scroll, which a mouse's wheel already tells).
 *
 * React Native for Windows hands a mouse drag's moves to no JavaScript handler — no responder, no
 * pointer event — so the press is heard as it begins (the responder system's capture, without taking
 * it) and the window's module follows the pointer from there until the button comes up
 * (`trackPointer`, heard through `onWindowPointer`), wherever it goes. A press that became a lift is
 * not then a press or a long press of what was pressed (`pressWasLift`). Let go: it lands where the
 * pointer is (`onLand`). The points are the window's, as `liftTargets.ts` measures the places against.
 */
const MOVED = 6;

export function Lift(props: LiftProps): JSX.Element {
  const latest = useRef(props);
  latest.current = props;
  const node = useRef<HostView>(null);
  /** Where the press began on this box, until the button comes up. */
  const down = useRef<{ x: number; y: number } | null>(null);
  const lifted = useRef(false);
  useEffect(
    () =>
      onWindowPointer((kind, x, y) => {
        const from = down.current;
        if (from === null) return;
        if (kind === "up") {
          down.current = null;
          if (lifted.current) {
            lifted.current = false;
            latest.current.onLand(x, y);
          }
          return;
        }
        if (!lifted.current) {
          if (!latest.current.enabled || Math.hypot(x - from.x, y - from.y) <= MOVED) return;
          lifted.current = true;
          setPressWasLift(true);
          latest.current.onLift(node.current, from.x, from.y);
        }
        latest.current.onMove(x, y);
      }),
    [],
  );
  return (
    <View
      ref={node}
      collapsable={false}
      style={props.style}
      onStartShouldSetResponderCapture={(e: GestureResponderEvent) => {
        // Heard, not taken: the card's own press goes on.
        down.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
        lifted.current = false;
        setPressWasLift(false);
        trackPointer();
        return false;
      }}
    >
      {props.children}
    </View>
  );
}
