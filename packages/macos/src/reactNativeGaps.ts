/**
 * What React Native exports from 0.85 on and react-native-macos 0.83 does not yet, though it has the
 * module: installed on `react-native`'s own exports before any of the app's modules load (`index.js`).
 *
 * - `usePressability`: Tamagui 3 takes a view's presses through it
 *   (`@tamagui/web`, `mainThreadPressEvents.native.js`: `require("react-native").usePressability`), so
 *   without it the first view with a press handler ended the window's drawing ("usePressability is not
 *   a function").
 * - `EventEmitter`: exported beside it from the same release.
 *
 * When react-native-macos reaches 0.85 this file goes.
 */
export function installReactNativeGaps(): void {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const reactNative = require("react-native") as Record<string, unknown>;
  const gaps: Record<string, () => unknown> = {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    usePressability: () => (require("react-native/Libraries/Pressability/usePressability") as { default: unknown }).default,
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    EventEmitter: () => (require("react-native/Libraries/vendor/emitter/EventEmitter") as { default: unknown }).default,
  };
  for (const [name, get] of Object.entries(gaps)) {
    if (name in reactNative) continue;
    Object.defineProperty(reactNative, name, { get, enumerable: true, configurable: true });
  }
}
