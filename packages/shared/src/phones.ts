/**
 * PHONES: an Android phone or emulator a machine holds, shown and controlled in JaiRA (decision 0039).
 *
 * A phone is a point of the addresses decision 0037 made (`jaira-machine://pixel-9.mac`), and what may be
 * done on it is what the existing System tools do. Its picture is a stream of H.264 to a page
 * (`/device/<grant>/stream`), and the person's touches come back over the same socket ({@link PhoneInput}).
 *
 * "Phone" here is always one that is SHOWN. A phone JaiRA itself runs on is a paired device (`machines.ts`).
 *
 * Pure: the page, the engine and the agents' tools read the same shapes and the same keys.
 */

/** `ready`: it can be shown. `refusing`: it has not allowed this computer. */
export type PhoneState = "ready" | "starting" | "off" | "refusing" | "offline";

export interface PhoneView {
  /** What an address calls it: `pixel-9`. The same each time it is connected. */
  name: string;
  /** What a person calls it: `Pixel 9`. */
  title: string;
  kind: "phone" | "emulator";
  state: PhoneState;
  /** Its Android version, once it has said. */
  android?: string;
  /** Why it cannot be shown, or why it did not start. */
  why?: string;
}

/** The phones one machine holds. */
export interface MachinePhones {
  /** The machine's id; absent: this one. */
  machine?: string;
  /** What the person calls the machine. */
  label: string;
  phones: PhoneView[];
  /** Why it can show none: no Android tools there, an older JaiRA. */
  why?: string;
}

/** Where a page watches a phone: a path on the engine's own listener, and its port on this machine. */
export interface PhoneStream {
  path: string;
  port: number;
  /** The whole address, where the page reached the engine over the network: its bridge says it. */
  url?: string;
}

/** The phone's own buttons. */
export type PhoneButton = "back" | "home" | "recents" | "power";

/** A touch, a key or some text on its way to a phone. A place is a fraction of the picture, from its top left. */
export type PhoneInput =
  | { type: "touch"; action: "down" | "move" | "up"; x: number; y: number; id: number }
  | { type: "scroll"; x: number; y: number; dx: number; dy: number }
  | { type: "key"; keys: string; action?: "down" | "up" }
  | { type: "text"; text: string };

/** What the engine tells the page beside the picture. */
export type PhoneNotice = { type: "size"; width: number; height: number } | { type: "ended"; why: string };

/** Before each picture: one byte, 1 for one that stands on its own, then its time in microseconds (a double). */
export const PHONE_FRAME_HEAD = 9;
export const PHONE_TEXT_MAX = 5000;

const unit = (value: unknown): value is number => typeof value === "number" && value >= 0 && value <= 1;
const amount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 100;

/** A page's message, checked; undefined for anything else. */
export function phoneInputOf(value: unknown): PhoneInput | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const v = value as Record<string, unknown>;
  switch (v["type"]) {
    case "touch": {
      const { action, x, y, id } = v;
      if ((action !== "down" && action !== "move" && action !== "up") || !unit(x) || !unit(y) || !Number.isInteger(id) || (id as number) < 0 || (id as number) > 31) return undefined;
      return { type: "touch", action, x, y, id: id as number };
    }
    case "scroll":
      return unit(v["x"]) && unit(v["y"]) && amount(v["dx"]) && amount(v["dy"]) ? { type: "scroll", x: v["x"], y: v["y"], dx: v["dx"], dy: v["dy"] } : undefined;
    case "key": {
      const { keys, action } = v;
      if (typeof keys !== "string" || androidKey(keys) === undefined || (action !== undefined && action !== "down" && action !== "up")) return undefined;
      return { type: "key", keys, ...(action !== undefined ? { action } : {}) };
    }
    case "text":
      return typeof v["text"] === "string" && v["text"] !== "" && v["text"].length <= PHONE_TEXT_MAX ? { type: "text", text: v["text"] } : undefined;
    default:
      return undefined;
  }
}

/** A title as an address writes it: `sdk_gphone64 (Pixel)` → `sdk-gphone64-pixel`. */
export const phoneNameOf = (title: string): string => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "phone";

/** The tools that act on a phone. The rest are a computer's: a phone has no services, no registry, no shell of ours. */
export const PHONE_TOOLS: readonly string[] = ["screenshot", "control_input", "open_app", "list_windows", "list_programs", "read_system"];

// --- keys --------------------------------------------------------------------------------------------

/** Android's codes (`KeyEvent.KEYCODE_*`) by the names `control_input` and a page use. */
const KEY_CODES: Record<string, number> = {
  home: 3, back: 4, volumeup: 24, volumedown: 25, power: 26, menu: 82, search: 84, recents: 187, wakeup: 224, sleep: 223,
  up: 19, down: 20, left: 21, right: 22, comma: 55, period: 56, tab: 61, space: 62, enter: 66, return: 66, backspace: 67,
  "`": 68, "-": 69, "=": 70, "[": 71, "]": 72, "\\": 73, ";": 74, "'": 75, "/": 76, ",": 55, ".": 56,
  pageup: 92, pagedown: 93, escape: 111, esc: 111, delete: 112, del: 112, linestart: 122, lineend: 123, end: 123, insert: 124,
};
for (let i = 0; i < 26; i += 1) KEY_CODES[String.fromCharCode(97 + i)] = 29 + i;
for (let i = 0; i < 10; i += 1) KEY_CODES[String(i)] = 7 + i;
for (let i = 1; i <= 12; i += 1) KEY_CODES[`f${i}`] = 130 + i;

/** Each held key's bits in the meta state, its own side's included, which apps look at. */
const META: Record<string, number> = { shift: 0x41, alt: 0x12, option: 0x12, ctrl: 0x3000, control: 0x3000, meta: 0x30000, cmd: 0x30000, win: 0x30000 };

/** A key or a combination (`enter`, `ctrl+a`) as Android's code and meta state. */
export function androidKey(keys: string): { code: number; meta: number } | undefined {
  const parts = keys.trim().toLowerCase().split("+").map((part) => part.trim());
  const last = parts.pop();
  const code = last === undefined ? undefined : KEY_CODES[last.replace(/^(arrow|page)[ _-]?/, (_all, start: string) => (start === "page" ? "page" : ""))];
  if (code === undefined) return undefined;
  let meta = 0;
  for (const part of parts) {
    const bits = META[part];
    if (bits === undefined) return undefined;
    meta |= bits;
  }
  return { code, meta };
}
