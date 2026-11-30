import type { JSX, ReactNode } from "react";
import { View, type ViewProps } from "react-native";

/**
 * `react-native-gesture-handler` on Windows (experiment): it has no Windows implementation. Its users
 * here are the phone's: the desktop frame's pinch (`DesktopFrame`, not used on Windows) and the long
 * press that lifts a card (`Lift`). Gestures are built and never fire; the detector draws its child.
 * A mouse drag would be the Windows way to lift a card, through the web's drag path or pointer events.
 */
type Chain = { [method: string]: (...args: unknown[]) => Chain };

function chain(): Chain {
  const target: Chain = new Proxy({} as Chain, { get: () => () => target });
  return target;
}

export const Gesture = {
  Pan: chain,
  Pinch: chain,
  Tap: chain,
  LongPress: chain,
  Fling: chain,
  Rotation: chain,
  Hover: chain,
  Native: chain,
  Manual: chain,
  Simultaneous: (..._gestures: unknown[]) => chain(),
  Race: (..._gestures: unknown[]) => chain(),
  Exclusive: (..._gestures: unknown[]) => chain(),
};

export function GestureDetector({ children }: { gesture: unknown; children: ReactNode }): JSX.Element {
  return <>{children}</>;
}

export function GestureHandlerRootView(props: ViewProps): JSX.Element {
  return <View {...props} />;
}
