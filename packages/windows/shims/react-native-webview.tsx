import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type JSX } from "react";
import { View, type NativeSyntheticEvent, type StyleProp, type ViewStyle } from "react-native";
import JairaWebView, { Commands } from "../src/native/JairaWebViewNativeComponent";
import { log } from "../src/host";

/**
 * `react-native-webview` on Windows: the part of its API the islands use (`Island.native.tsx`), on the
 * app's own WebView2 component (`JairaWebView`; react-native-webview has no Windows implementation for
 * the new architecture).
 *
 * The page is a window of its own over the component (`JairaWebViewNativeComponent.ts` says why), so
 * the component says where it stands: measured in the window at every frame while it is mounted, and
 * passed on only when it moved â€” a scroller round it, a panel resized.
 *
 * An island page's address is the app bundle's (`Paths.bundle.uri`, `expo-file-system`'s shim:
 * `https://jaira.bundle/`) + `island/<component>/index.html`; WebView2 serves the island pages at
 * `https://island.jaira/` (`JairaWebView.cpp`).
 */
export type WebViewMessageEvent = NativeSyntheticEvent<{ data: string }>;

export interface WebViewProps {
  source: { uri: string } | { html: string };
  onMessage?: (event: WebViewMessageEvent) => void;
  onLoadEnd?: (event: NativeSyntheticEvent<{ url: string }>) => void;
  scrollEnabled?: boolean;
  style?: StyleProp<ViewStyle>;
  // Accepted and not needed here: WebView2 is given the island folder, and opens what it is told to.
  originWhitelist?: string[];
  allowFileAccess?: boolean;
  allowingReadAccessToURL?: string;
  nestedScrollEnabled?: boolean;
}

export interface WebViewHandle {
  postMessage(data: string): void;
  injectJavaScript(script: string): void;
}

function addressOf(source: WebViewProps["source"]): string {
  if ("html" in source) return `data:text/html;charset=utf-8,${encodeURIComponent(source.html)}`;
  return source.uri.replace(/^https:\/\/jaira\.bundle\/island\//, "https://island.jaira/");
}

type Frame = { x: number; y: number; width: number; height: number };
type Placed = Frame & { clip?: Frame };
type Measurable = { measureInWindow: (then: (x: number, y: number, width: number, height: number) => void) => void };
type HostNode = Partial<Measurable> & { parentElement?: HostNode | null; nodeName?: string };

/** How many web views stand at once: each is a browser page and a window, so the log says it. */
let live = 0;

/** The scrollers round a host view, nearest first: what of the page they let be seen is all of it that shows. */
function scrollersOf(node: HostNode | null): Measurable[] {
  const found: Measurable[] = [];
  for (let at = node?.parentElement ?? null; at !== null && at !== undefined; at = at.parentElement ?? null) {
    if (at.nodeName === "RN:ScrollView" && typeof at.measureInWindow === "function") found.push(at as Measurable);
  }
  return found;
}

function intersect(a: Frame, b: Frame): Frame {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return { x, y, width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x), height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y) };
}

/**
 * Where `box` stands in the window, followed frame by frame while mounted, and the part of the window
 * its scrollers let it show in (`clip`): the page is a window over the app, which no scroller clips.
 */
function useWindowFrame(box: React.RefObject<View | null>): Placed | undefined {
  const [frame, setFrame] = useState<Placed | undefined>(undefined);
  useEffect(() => {
    const watched: Watched = { box, last: "", pending: false, scrollers: null, set: setFrame };
    watching.add(watched);
    wake();
    return () => void watching.delete(watched);
  }, [box]);
  return frame;
}

/**
 * Every web view's place, looked at from one loop. While any of them has moved in the last half second
 * (a scroll, a panel opening) each is measured every frame, so a page keeps up with what it sits on; at
 * rest, every fourth frame (a long conversation holds many: measured every frame, ten of them kept the
 * script busy for a sixth of its time doing nothing).
 */
interface Watched {
  box: React.RefObject<View | null>;
  last: string;
  pending: boolean;
  scrollers: Measurable[] | null;
  set: (frame: Placed) => void;
}
const watching = new Set<Watched>();
let running = false;
let frameNo = 0;
/** The frame at which something last moved. */
let movedAt = 0;

function wake(): void {
  movedAt = frameNo;
  if (running) return;
  running = true;
  requestAnimationFrame(loop);
}

function loop(): void {
  if (watching.size === 0) {
    running = false;
    return;
  }
  frameNo++;
  const hot = frameNo - movedAt < 30;
  if (hot || frameNo % 4 === 0) for (const one of watching) look(one);
  requestAnimationFrame(loop);
}

// A view that never answers (one being taken down) must not hold every later frame back.
function measure(node: Measurable, done: (frame: Frame | undefined) => void): void {
  let answered = false;
  const late = setTimeout(() => {
    answered = true;
    done(undefined);
  }, 250);
  node.measureInWindow((x, y, width, height) => {
    if (answered) return;
    answered = true;
    clearTimeout(late);
    done({ x, y, width, height });
  });
}

function look(one: Watched): void {
  const node = one.box.current;
  if (one.pending || node === null) return;
  one.pending = true;
  one.scrollers ??= scrollersOf(node as unknown as HostNode);
  const around: (Frame | undefined)[] = [];
  let at: Frame | undefined;
  let left = 1 + one.scrollers.length;
  const settle = (): void => {
    if (--left > 0) return;
    one.pending = false;
    if (at === undefined || !watching.has(one)) return;
    const seen = around.filter((f): f is Frame => f !== undefined);
    const clip = seen.length > 0 ? seen.reduce(intersect) : undefined;
    const round = (f: Frame): string => `${Math.round(f.x)},${Math.round(f.y)},${Math.round(f.width)},${Math.round(f.height)}`;
    const key = `${round(at)}|${clip === undefined ? "" : round(clip)}`;
    if (key === one.last) return;
    one.last = key;
    movedAt = frameNo;
    one.set({ ...at, ...(clip !== undefined ? { clip } : {}) });
  };
  measure(node as unknown as Measurable, (f) => {
    at = f;
    settle();
  });
  for (const scroller of one.scrollers) {
    measure(scroller, (f) => {
      around.push(f);
      settle();
    });
  }
}

export const WebView = forwardRef<WebViewHandle, WebViewProps>(function WebView({ source, onMessage, onLoadEnd, scrollEnabled, style }, ref): JSX.Element {
  const native = useRef<React.ComponentRef<typeof JairaWebView>>(null);
  const box = useRef<View>(null);
  const frame = useWindowFrame(box);
  const address = addressOf(source);
  useEffect(() => {
    live += 1;
    log(`webview +1 (${live} live): ${address.slice(0, 80)}`);
    return () => {
      live -= 1;
      log(`webview -1 (${live} live)`);
    };
  }, [address]);
  useImperativeHandle(
    ref,
    () => ({
      postMessage: (data) => {
        if (native.current !== null) Commands.postMessage(native.current, data);
      },
      injectJavaScript: (script) => {
        if (native.current !== null) Commands.injectJavaScript(native.current, script);
      },
    }),
    [],
  );
  return (
    <View ref={box} collapsable={false} style={style}>
      <JairaWebView
        ref={native}
        source={addressOf(source)}
        scrollEnabled={scrollEnabled ?? true}
        frameX={frame?.x ?? 0}
        frameY={frame?.y ?? 0}
        frameWidth={frame?.width ?? 0}
        frameHeight={frame?.height ?? 0}
        {...(frame?.clip !== undefined ? { clipX: frame.clip.x, clipY: frame.clip.y, clipWidth: frame.clip.width, clipHeight: frame.clip.height } : {})}
        shown={frame !== undefined}
        {...(onMessage !== undefined ? { onMessage: onMessage as never } : {})}
        {...(onLoadEnd !== undefined ? { onLoadEnd: onLoadEnd as never } : {})}
        style={{ flex: 1 }}
      />
    </View>
  );
});

// What `useRef<WebView>` names in the islands: the handle.
export type WebView = WebViewHandle;

export default WebView;
