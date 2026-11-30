/**
 * Tamagui's fast path for a plain view on native (`createOptimizedView`), which renders React Native's
 * host view (`RCTView`) directly rather than through `View` - so `shims/View.tsx` never sees it. Its
 * views get the same keyboard focus ring off (`enableFocusRing`), unless asked for: drawing that ring
 * aborts the app on React Native for Windows 0.85.2 (`shims/View.tsx` says why).
 */
// The original, by its path: this module stands in for it (`metro.config.js`).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const original = require("../../../node_modules/@tamagui/core/dist/esm/createOptimizedView.native.js") as {
  createOptimizedView: (children: unknown, viewProps: Record<string, unknown>, baseViews: unknown) => unknown;
  getAccessibilityRoleFromRole: unknown;
};

export function createOptimizedView(children: unknown, viewProps: Record<string, unknown>, baseViews: unknown): unknown {
  return original.createOptimizedView(children, { ...viewProps, enableFocusRing: viewProps["enableFocusRing"] === true }, baseViews);
}

export const getAccessibilityRoleFromRole = original.getAccessibilityRoleFromRole;
