import { Appearance } from "react-native";

/**
 * `window.matchMedia`, for the queries the shared code asks a desktop window (Chromium answers them in
 * Electron): the system's colour scheme, which the `system` theme follows (`useSystemDark`,
 * `appearance.ts`), and a mouse's hover and fine pointer, which a desktop always has. Any other query
 * does not match.
 */
type Listener = (event: { matches: boolean; media: string }) => void;

function answer(media: string): boolean {
  const q = media.replace(/\s+/g, "");
  if (q === "(prefers-color-scheme:dark)") return Appearance.getColorScheme() === "dark";
  if (q === "(prefers-color-scheme:light)") return Appearance.getColorScheme() !== "dark";
  if (q === "(hover:hover)" || q === "(any-hover:hover)" || q === "(pointer:fine)" || q === "(any-pointer:fine)") return true;
  return false;
}

function matchMedia(media: string) {
  const listeners = new Set<Listener>();
  let sub: { remove(): void } | undefined;
  const list = {
    media,
    get matches() {
      return answer(media);
    },
    onchange: null as Listener | null,
    addEventListener(_type: "change", listener: Listener) {
      listeners.add(listener);
      sub ??= Appearance.addChangeListener(() => {
        const event = { matches: answer(media), media };
        for (const l of [...listeners]) l(event);
        list.onchange?.(event);
      });
    },
    removeEventListener(_type: "change", listener: Listener) {
      listeners.delete(listener);
      if (listeners.size === 0) {
        sub?.remove();
        sub = undefined;
      }
    },
    addListener(listener: Listener) {
      list.addEventListener("change", listener);
    },
    removeListener(listener: Listener) {
      list.removeEventListener("change", listener);
    },
    dispatchEvent: () => false,
  };
  return list;
}

export function installMatchMedia(): void {
  const w = globalThis as unknown as { matchMedia?: unknown };
  if (typeof w.matchMedia !== "function") w.matchMedia = matchMedia;
}
