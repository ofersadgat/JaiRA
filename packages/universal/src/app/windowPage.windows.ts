import { useEffect } from "react";
import { NativeModules, TurboModuleRegistry } from "react-native";
import type { Tokens } from "@mist-weaver-framework/ui";

/**
 * `windowPage` in JaiRA for Windows (react-native-windows, `packages/windows`): a desktop window with a
 * title, named as Electron's is (`windowPage.web.ts`), and caption buttons inked for the theme as
 * Electron repaints its title bar overlay (`repaintTitleBar`), through the app's own module
 * (`JairaHost`). The page-wide rules have no page to apply to, as on a phone (`windowPage.ts`).
 */
const host = (TurboModuleRegistry.get("JairaHost") ?? NativeModules["JairaHost"]) as
  | { setWindowTitle?: (title: string) => void; setCaptionInk?: (ink: string, hover: string) => void }
  | null
  | undefined;

export function useWindowTitle(title: string): void {
  useEffect(() => {
    host?.setWindowTitle?.(title);
  }, [title]);
}

/** `#rrggbb` of a colour the tokens give (`#rgb`, `#rrggbb`, `rgb()`/`rgba()`), else undefined. */
function hexOf(value: unknown): string | undefined {
  const s = String(value).trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})([0-9a-f]{2})?$/i.exec(s);
  if (hex !== null) {
    const h = hex[1]!;
    return h.length === 3 ? `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}` : `#${h}`;
  }
  const rgb = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(s);
  if (rgb === null) return undefined;
  return `#${[rgb[1], rgb[2], rgb[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("")}`;
}

export function usePageRules(t: Tokens): void {
  const ink = hexOf(t.v("text"));
  const hover = hexOf(t.v("panel-2"));
  useEffect(() => {
    if (ink !== undefined && hover !== undefined) host?.setCaptionInk?.(ink, hover);
  }, [ink, hover]);
}

export const pageGround = (_t: Tokens): boolean => false;

export function useLayoutRest(): void {}
