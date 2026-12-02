/**
 * Tamagui's list of web-only props a view drops off the DOM (`webPropsToSkip`), less the pointer's
 * coming and going: `onMouseEnter` and `onMouseLeave`. Tamagui 2.7.7 drops them on every native
 * platform before its own events see them, though on a native desktop (`isNativeDesktop`: Windows,
 * macOS) those events take them and hand them to the host view, which React Native for Windows raises
 * them on. So a box hovered by `hoverProps` (`useHover`) was never told the pointer came: a message's
 * rail (fork, send to another window), a tool row, a list row never lit (the person, 2026-12-01: "the
 * mouse over isnt working for a lot of things … the fork button, the send to different window buttons,
 * the tools mouse over"). A `Pressable`'s hover was not affected: it is React Native's own.
 * On a phone the two are still never handed on (Tamagui's `useEvents` passes them only on a desktop).
 */
// The original, by its path: this module stands in for it (`metro.config.js`).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const original = require("../../../node_modules/@tamagui/web/dist/esm/helpers/webPropsToSkip.native.js") as {
  webPropsToSkip: Record<string, number>;
};

const { onMouseEnter: _enter, onMouseLeave: _leave, ...rest } = original.webPropsToSkip;

export const webPropsToSkip: Record<string, number> = rest;
