import { forwardRef, useImperativeHandle, useRef, type JSX } from "react";
import { Platform } from "react-native";
import { WebView } from "react-native-webview";
import type { WebPageHandle, WebPageState } from "./WebPage";

export type { WebPageHandle, WebPageState } from "./WebPage";

/**
 * A live web page (`WebPage.tsx` says what it is for): on a phone `react-native-webview`, in JaiRA for
 * Windows the app's WebView2 behind the same name (`windows/shims/react-native-webview.tsx`).
 *
 * The page's own history is gone through by the page (`history.back()`), which both understand; what
 * it is at now comes from the phone's navigation state, and on Windows from each load's end (its
 * address only: WebView2 says no title, and whether there is a way back is not asked of it, so both
 * buttons stand enabled there). A page's message is never listened to: this is someone else's page,
 * not an island. New windows load here on a phone (`setSupportMultipleWindows` off) and go to the
 * person's browser on Windows (`JairaWebView.cpp`, `NewWindowRequested`).
 */
export const WebPage = forwardRef<WebPageHandle, { url: string; onState?: (state: WebPageState) => void }>(function WebPage({ url, onState }, ref): JSX.Element {
  // `WebView<object>`: see `Island.native.tsx`.
  const view = useRef<WebView<object>>(null);
  useImperativeHandle(
    ref,
    () => ({
      back: () => view.current?.injectJavaScript("history.back(); true;"),
      forward: () => view.current?.injectJavaScript("history.forward(); true;"),
      reload: () => view.current?.injectJavaScript("location.reload(); true;"),
    }),
    [],
  );
  return (
    <WebView<object>
      ref={view}
      key={url}
      source={{ uri: url }}
      style={{ flex: 1 }}
      originWhitelist={["http://*", "https://*"]}
      setSupportMultipleWindows={false}
      {...(Platform.OS === "windows"
        ? { onLoadEnd: (e: { nativeEvent: { url: string } }) => onState?.({ url: e.nativeEvent.url || url, canBack: true, canForward: true, loading: false }) }
        : {
            onNavigationStateChange: (s: { url: string; title?: string; canGoBack: boolean; canGoForward: boolean; loading?: boolean }) =>
              onState?.({ url: s.url, ...(s.title !== undefined && s.title !== "" ? { title: s.title } : {}), canBack: s.canGoBack, canForward: s.canGoForward, loading: s.loading === true }),
          })}
    />
  );
});
