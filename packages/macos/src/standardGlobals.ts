import { installStandardGlobals as installShared } from "../../windows/src/standardGlobals";

/**
 * Standard globals Hermes does not have, installed before any of the app's modules load (`index.js`):
 * what JaiRA for Windows' window installs (`structuredClone`), and what the Hermes of React Native 0.83
 * still lacks and 0.85's has: `TextDecoder`. The shared code decodes with it as its modules load (the
 * LAN pairing's messages, `@jaira/shared`), so without it nothing of the app loaded at all
 * ("Property 'TextDecoder' doesn't exist"). When react-native-macos reaches 0.85 this file goes.
 */
export function installStandardGlobals(): void {
  installShared();
  const globals = globalThis as { TextDecoder?: unknown };
  if (typeof globals.TextDecoder !== "function") globals.TextDecoder = Utf8Decoder;
}

type Bytes = ArrayBuffer | ArrayBufferView;

/** `TextDecoder` for UTF-8, the one encoding the app decodes: decoded as the standard decodes it, whole inputs only. */
class Utf8Decoder {
  readonly encoding = "utf-8";
  readonly fatal: boolean;
  readonly ignoreBOM: boolean;

  constructor(label?: string, options?: { fatal?: boolean; ignoreBOM?: boolean }) {
    const name = (label ?? "utf-8").trim().toLowerCase();
    if (name !== "utf-8" && name !== "utf8" && name !== "unicode-1-1-utf-8") throw new RangeError(`TextDecoder: the encoding ${JSON.stringify(label)} is not supported here (only utf-8)`);
    this.fatal = options?.fatal === true;
    this.ignoreBOM = options?.ignoreBOM === true;
  }

  decode(input?: Bytes, options?: { stream?: boolean }): string {
    if (options?.stream === true) throw new TypeError("TextDecoder: decoding a stream in pieces is not supported here");
    if (input === undefined) return "";
    const bytes = ArrayBuffer.isView(input) ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength) : new Uint8Array(input);
    const end = bytes.length;
    let at = !this.ignoreBOM && end >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
    const parts: string[] = [];
    let units: number[] = [];
    const bad = (): void => {
      if (this.fatal) throw new TypeError("TextDecoder: the bytes are not UTF-8");
      units.push(0xfffd);
    };
    while (at < end) {
      const lead = bytes[at]!;
      if (lead < 0x80) {
        units.push(lead);
        at += 1;
      } else {
        // How many bytes follow, and the range their first may be in (which is what refuses an
        // overlong form, a surrogate and a point past U+10FFFF).
        let more = 0;
        let low = 0x80;
        let high = 0xbf;
        let point = 0;
        if (lead >= 0xc2 && lead <= 0xdf) {
          more = 1;
          point = lead & 0x1f;
        } else if (lead >= 0xe0 && lead <= 0xef) {
          more = 2;
          point = lead & 0x0f;
          if (lead === 0xe0) low = 0xa0;
          if (lead === 0xed) high = 0x9f;
        } else if (lead >= 0xf0 && lead <= 0xf4) {
          more = 3;
          point = lead & 0x07;
          if (lead === 0xf0) low = 0x90;
          if (lead === 0xf4) high = 0x8f;
        }
        at += 1;
        if (more === 0) {
          bad();
        } else {
          let whole = true;
          for (let n = 0; n < more; n++) {
            const next = at < end ? bytes[at]! : -1;
            if (next < (n === 0 ? low : 0x80) || next > (n === 0 ? high : 0xbf)) {
              whole = false;
              break;
            }
            point = (point << 6) | (next & 0x3f);
            at += 1;
          }
          if (!whole) bad();
          else if (point > 0xffff) units.push(0xd800 + ((point - 0x10000) >> 10), 0xdc00 + ((point - 0x10000) & 0x3ff));
          else units.push(point);
        }
      }
      if (units.length >= 8192) {
        parts.push(String.fromCharCode.apply(null, units));
        units = [];
      }
    }
    if (units.length > 0) parts.push(String.fromCharCode.apply(null, units));
    return parts.join("");
  }
}
