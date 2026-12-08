import type { ReactNode } from "react";
import type { StyleProp, HostInstance, ViewStyle } from "react-native";

/** What Lift takes, on a phone and on Windows alike (Lift.tsx, Lift.windows.tsx). */
export interface LiftProps {
  /** Whether it can be picked up at all. */
  enabled: boolean;
  /** Picked up: the view that was, and where the finger is. */
  onLift: (node: HostInstance | null, x: number, y: number) => void;
  onMove: (x: number, y: number) => void;
  /** Let go after moving, at this point. */
  onLand: (x: number, y: number) => void;
  /** Let go without moving: the long press it stood in for, at this point. */
  onHold?: ((x: number, y: number) => void) | undefined;
  /** The lift ended some other way (a second finger, the system): nothing lands. */
  onCancel: () => void;
  /** The box it puts round what it holds, where that box must keep to its place (a chip in a cell: `maxWidth`). */
  style?: StyleProp<ViewStyle> | undefined;
  children: ReactNode;
}
