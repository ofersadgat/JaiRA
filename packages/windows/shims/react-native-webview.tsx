import { forwardRef, useContext, useEffect, useImperativeHandle, useRef, type JSX } from "react";
import { TextInput, View, type NativeSyntheticEvent, type StyleProp, type ViewStyle } from "react-native";
import { usePageCovered, usePageHoles } from "../../universal/src/components/floats/overlay";
import { PagePress } from "../../universal/src/components/pagePress";
import JairaWebView, { Commands } from "../src/native/JairaWebViewNativeComponent";
import { log } from "../src/host";

/**
 * `react-native-webview` on Windows: the part of its API the islands use (`Island.native.tsx`), on the
 * app's own WebView2 component (`JairaWebView`; react-native-webview has no Windows implementation for
 * the new architecture).
 *
 * The page is a window of its own over the component (`JairaWebViewNativeComponent.ts` says why), and
 * the component keeps it there itself (`JairaWebView.cpp`, `Follow`): it hears the layout of what holds
 * it and the scrolling of the scroll views round it, and moves its window then. Nothing here measures
 * anything: this once looked at where the component stood from a loop of its own — every frame while
 * anything moved, on a timer while nothing did — and with one page in a conversation that loop was most
 * of what the window's script did at rest (2026-12-02).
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

/**
 * A press on the page (`JairaWebView.cpp`, `Mouse`), which React Native never hears, and after which the
 * keys are the page's. What React Native had focused lets go: a composer kept its caret and took no
 * keys, and a press on it changed nothing (React Native gives the window's keys back to itself only when
 * what it has focused changes); let go, a press there is a focus again, and brings them back. The split
 * pane the page stands in is focused, as a press on its own content focuses it (`PagePress`).
 */
function pagePressed(pane: (() => void) | null): void {
  const focused = TextInput.State.currentlyFocusedInput();
  if (focused != null) TextInput.State.blurTextInput(focused);
  pane?.();
}

/** How many web views stand at once: each is a browser page and a window, so the log says it. */
let live = 0;

export const WebView = forwardRef<WebViewHandle, WebViewProps>(function WebView({ source, onMessage, onLoadEnd, scrollEnabled, style }, ref): JSX.Element {
  const native = useRef<React.ComponentRef<typeof JairaWebView>>(null);
  const pane = useContext(PagePress);
  // A window of its own, the page draws over a dialog: under one it hides (`useCoverPages`).
  const covered = usePageCovered();
  // A menu over it, the page cuts the menu out of itself rather than drawing over it (`useFloatHole`).
  const holes = usePageHoles();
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
    <View collapsable={false} style={style}>
      <JairaWebView
        ref={native}
        source={addressOf(source)}
        scrollEnabled={scrollEnabled ?? true}
        shown={!covered}
        holes={holes}
        {...(onMessage !== undefined ? { onMessage: onMessage as never } : {})}
        {...(onLoadEnd !== undefined ? { onLoadEnd: onLoadEnd as never } : {})}
        onPagePress={() => pagePressed(pane)}
        style={{ flex: 1 }}
      />
    </View>
  );
});

// What `useRef<WebView>` names in the islands: the handle.
export type WebView = WebViewHandle;

export default WebView;
