import { useEffect, useRef, type JSX, type KeyboardEvent, type PointerEvent } from "react";
import { androidKey, PHONE_FRAME_HEAD, type PhoneInput, type PhoneNotice } from "@jaira/shared/browser";

/**
 * A phone's screen, and the person's hands on it (decision 0039): H.264 from the engine onto a canvas,
 * touches, keys and text back over the same socket. One component in both windows: inline in Electron's
 * page, an island's page in JaiRA for Windows.
 *
 * The canvas is as large as its box lets it be at the phone's own shape. A press on it is a finger; the
 * wheel scrolls; while it has the keyboard, what is typed goes to the phone, except Tab, which leaves it.
 */
export interface PhoneScreenProps {
  /** `ws://127.0.0.1:<port>/phone/<grant>/stream`. */
  url: string;
  title: string;
  height: number;
  /** The picture alone: nothing pressed here reaches the phone. */
  look?: boolean;
  /** `live` at the first picture, `ended` when there are no more. */
  onState?: (state: { live: boolean; why?: string }) => void;
}

/** The decoder's name for a stream, from the settings it begins with (its SPS): `avc1.42c02a`. */
export function codecOf(bytes: Uint8Array): string | undefined {
  for (let i = 0; i + 6 < bytes.length; i += 1) {
    if (bytes[i] !== 0 || bytes[i + 1] !== 0 || bytes[i + 2] !== 1 || (bytes[i + 3]! & 31) !== 7) continue;
    return `avc1.${[...bytes.subarray(i + 4, i + 7)].map((each) => each.toString(16).padStart(2, "0")).join("")}`;
  }
  return undefined;
}

const NAMED: Record<string, string> = { " ": "space", Home: "linestart", "+": "=" };

/** What a key press means to the phone; undefined for one that stays here. */
export function inputOfKey(e: { key: string; ctrlKey: boolean; altKey: boolean; metaKey: boolean; shiftKey: boolean; getModifierState?: (key: string) => boolean }): PhoneInput | undefined {
  // Tab leaves the phone, and a paste comes as the text it is (`onPaste`).
  if (e.key === "Tab" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v")) return undefined;
  // AltGr writes a letter, and says it is Ctrl and Alt.
  const written = e.getModifierState?.("AltGraph") === true;
  if ([...e.key].length === 1 && (written || !(e.ctrlKey || e.altKey || e.metaKey))) return { type: "text", text: e.key };
  const keys = [...(e.ctrlKey ? ["ctrl"] : []), ...(e.altKey ? ["alt"] : []), ...(e.metaKey ? ["meta"] : []), ...(e.shiftKey ? ["shift"] : []), NAMED[e.key] ?? e.key].join("+");
  return androidKey(keys) === undefined ? undefined : { type: "key", keys };
}

export function PhoneScreen({ url, title, height, look = false, onState }: PhoneScreenProps): JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null);
  const socket = useRef<WebSocket | undefined>(undefined);
  /** Each finger that is down, by the browser's id: the phone counts from 0. */
  const fingers = useRef(new Map<number, number>());
  const say = useRef(onState);
  say.current = onState;

  useEffect(() => {
    let over = false;
    let live = false;
    let decoder: VideoDecoder | undefined;
    const link = new WebSocket(url);
    link.binaryType = "arraybuffer";
    socket.current = link;
    fingers.current.clear();
    const end = (why: string): void => {
      if (over) return;
      over = true;
      say.current?.({ live: false, why });
      if (decoder !== undefined && decoder.state !== "closed") decoder.close();
      link.close();
    };
    const draw = (frame: VideoFrame): void => {
      const at = canvas.current;
      if (at !== null && !over) {
        if (at.width !== frame.displayWidth || at.height !== frame.displayHeight) {
          at.width = frame.displayWidth;
          at.height = frame.displayHeight;
        }
        at.getContext("2d", { alpha: false })?.drawImage(frame, 0, 0);
        if (!live) {
          live = true;
          say.current?.({ live: true });
        }
      }
      frame.close();
    };
    link.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
      if (over) return;
      if (typeof data === "string") {
        const notice = JSON.parse(data) as PhoneNotice;
        if (notice.type === "ended") end(notice.why);
        return;
      }
      const head = new DataView(data, 0, PHONE_FRAME_HEAD);
      const key = head.getUint8(0) === 1;
      const bytes = new Uint8Array(data, PHONE_FRAME_HEAD);
      if (decoder === undefined || decoder.state === "closed") {
        const codec = key ? codecOf(bytes) : undefined;
        if (codec === undefined) return;
        if (typeof VideoDecoder === "undefined") return end("this window cannot show video from an address that is not secure");
        decoder = new VideoDecoder({ output: draw, error: (e) => end(`the picture could not be read: ${e.message}`) });
        decoder.configure({ codec, optimizeForLatency: true });
      }
      decoder.decode(new EncodedVideoChunk({ type: key ? "key" : "delta", timestamp: head.getFloat64(1), data: bytes }));
    };
    link.onclose = () => end("the connection to the phone was lost");
    return () => {
      over = true;
      link.close();
      if (decoder !== undefined && decoder.state !== "closed") decoder.close();
    };
  }, [url]);

  const tell = (input: PhoneInput): void => {
    if (!look && socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(input));
  };
  const placeOf = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const box = canvas.current!.getBoundingClientRect();
    const part = (at: number, size: number): number => Math.min(1, Math.max(0, size > 0 ? at / size : 0));
    return { x: part(e.clientX - box.left, box.width), y: part(e.clientY - box.top, box.height) };
  };
  const press = (e: PointerEvent<HTMLCanvasElement>): void => {
    if (e.button !== 0) return;
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    let id = 0;
    while ([...fingers.current.values()].includes(id)) id += 1;
    fingers.current.set(e.pointerId, id);
    tell({ type: "touch", action: "down", id, ...placeOf(e) });
  };
  const move = (e: PointerEvent<HTMLCanvasElement>): void => {
    const id = fingers.current.get(e.pointerId);
    if (id !== undefined) tell({ type: "touch", action: "move", id, ...placeOf(e) });
  };
  const lift = (e: PointerEvent<HTMLCanvasElement>): void => {
    const id = fingers.current.get(e.pointerId);
    if (id === undefined) return;
    fingers.current.delete(e.pointerId);
    tell({ type: "touch", action: "up", id, ...placeOf(e) });
  };
  const type = (e: KeyboardEvent<HTMLCanvasElement>): void => {
    if (look) return;
    const input = inputOfKey(e.nativeEvent);
    if (input === undefined) return;
    // Typed to the phone, and so no shortcut of the window's.
    e.preventDefault();
    e.stopPropagation();
    tell(input);
  };

  // By hand: React's own wheel listener cannot keep the page from scrolling.
  useEffect(() => {
    const at = canvas.current;
    if (at === null) return;
    const wheel = (e: WheelEvent): void => {
      if (look) return;
      e.preventDefault();
      const steps = (by: number): number => Math.max(-4, Math.min(4, -by / (e.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 100 : 3)));
      tell({ type: "scroll", ...placeOf(e), dx: steps(e.deltaX), dy: steps(e.deltaY) });
    };
    at.addEventListener("wheel", wheel, { passive: false });
    return () => at.removeEventListener("wheel", wheel);
  });

  return (
    <div style={{ height, display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
      <canvas
        ref={canvas}
        width={9}
        height={20}
        tabIndex={0}
        role="application"
        aria-label={`${title}'s screen${look ? "" : ": press it as you would the phone, and type to it"}`}
        style={{ display: "block", maxWidth: "100%", maxHeight: "100%", height, width: "auto", objectFit: "contain", borderRadius: 14, background: "#000", touchAction: "none", outlineOffset: -2, cursor: look ? "default" : "pointer" }}
        onPointerDown={press}
        onPointerMove={move}
        onPointerUp={lift}
        onPointerCancel={lift}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={type}
        onPaste={(e) => {
          const text = e.clipboardData.getData("text/plain");
          if (text !== "") tell({ type: "text", text: text.slice(0, 5000) });
          e.preventDefault();
        }}
      />
    </div>
  );
}
