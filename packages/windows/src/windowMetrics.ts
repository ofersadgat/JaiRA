import { DeviceEventEmitter, Dimensions, TurboModuleRegistry, type TurboModule } from "react-native";

/**
 * The window's size as the app reads it (`Dimensions`, `useWindowDimensions`), in the window's DIPs.
 *
 * React Native for Windows 0.85 says the window's OUTER rectangle in physical pixels, at a scale of 1
 * (`DeviceInfoModule.cpp` never sets its scale): at 150% a 1440×900 window read as 2160×1350, and
 * everything sized from it — the app's root, a pane, the composer's limit — came out half as large
 * again as the window and was cut off at its edges. What is right is the root's own layout (it fills
 * the window by flex, in DIPs) and the DPI the module does send (`densityDpi`): put back into
 * `Dimensions` each time either moves, and each time the module says its own again.
 */
let root: { width: number; height: number } | undefined;
let scale = 1;

function apply(): void {
  if (root === undefined) return;
  const was = Dimensions.get("window");
  if (was.width === root.width && was.height === root.height && was.scale === scale) return;
  const window = { width: root.width, height: root.height, scale, fontScale: was.fontScale };
  Dimensions.set({ window, screen: window });
}

/** What the module sends with every change: its DPI is the one figure in it that is right. */
DeviceEventEmitter.addListener("didUpdateDimensions", (dims: { windowPhysicalPixels?: { densityDpi?: number } }) => {
  const dpi = dims.windowPhysicalPixels?.densityDpi;
  if (typeof dpi === "number" && dpi > 0) scale = dpi / 96;
});
// After React Native's own listener has written the module's figures: written over again.
Dimensions.addEventListener("change", apply);

// The DPI at start, from the module's constants (`densityDpi`, as the change events carry it).
{
  const info = TurboModuleRegistry.get<TurboModule>("DeviceInfo") as { getConstants?: () => { Dimensions?: { windowPhysicalPixels?: { densityDpi?: number } } } } | null;
  const dpi = info?.getConstants?.().Dimensions?.windowPhysicalPixels?.densityDpi;
  if (typeof dpi === "number" && dpi > 0) scale = dpi / 96;
}

/** The root's layout: the window's true size. */
export function rootLaidOut(width: number, height: number): void {
  root = { width, height };
  apply();
}
