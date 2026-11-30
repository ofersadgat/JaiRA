import type { JSX, ReactNode } from "react";
import { View, type ViewProps } from "react-native";

/** `react-native-safe-area-context` on Windows: a desktop window has no notch, so every inset is 0. */
const none = { top: 0, right: 0, bottom: 0, left: 0 };

export function SafeAreaProvider({ children }: { children: ReactNode }): JSX.Element {
  return <>{children}</>;
}
export function SafeAreaView(props: ViewProps): JSX.Element {
  return <View {...props} />;
}
export function useSafeAreaInsets(): typeof none {
  return none;
}
