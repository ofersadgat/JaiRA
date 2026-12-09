import { createElement, forwardRef, useEffect, useImperativeHandle, useRef, type JSX } from "react";

/**
 * A live web page, filling what holds it (`WebPageView`) — on web. `WebPage.native.tsx` is the phone's
 * and JaiRA for Windows' (a WebView; WebView2 on Windows).
 *
 * In the desktop window it is Electron's `<webview>`: a page of its own in a process of its own, which
 * a site that refuses to be framed (`X-Frame-Options`, `frame-ancestors`) still loads in, with its own
 * history to go back and forward through. Main hardens every one as it attaches (`desktop.ts`,
 * `will-attach-webview`): no preload, no Node, sandboxed, http(s) only, and a page's new windows open
 * in it rather than in a window of their own. In a browser there is no `<webview>`: the page is an
 * `<iframe>`, which a site that refuses framing leaves empty — the head's "open in your browser" is
 * the way to it there — and whose history a frame of another origin does not show.
 */
export interface WebPageState {
  url: string;
  title?: string | undefined;
  canBack: boolean;
  canForward: boolean;
  loading: boolean;
}

export interface WebPageHandle {
  back(): void;
  forward(): void;
  reload(): void;
}

/** What Electron's `<webview>` element offers, as far as this uses it. */
interface WebviewElement extends HTMLElement {
  goBack(): void;
  goForward(): void;
  reload(): void;
  canGoBack(): boolean;
  canGoForward(): boolean;
  getURL(): string;
  getTitle(): string;
}

/** The desktop window: the preload's bridge is there, and so is `<webview>`. */
const inDesktop = (): boolean => typeof window !== "undefined" && (window as { jaira?: unknown }).jaira !== undefined && /Electron\//.test(navigator.userAgent);

export const WebPage = forwardRef<WebPageHandle, { url: string; onState?: (state: WebPageState) => void }>(function WebPage({ url, onState }, ref): JSX.Element {
  const element = useRef<HTMLElement | null>(null);
  const said = useRef(onState);
  said.current = onState;
  const desktop = inDesktop();

  useImperativeHandle(
    ref,
    () => ({
      back: () => (desktop ? (element.current as WebviewElement | null)?.goBack() : undefined),
      forward: () => (desktop ? (element.current as WebviewElement | null)?.goForward() : undefined),
      reload: () => {
        const el = element.current;
        if (el === null) return;
        if (desktop) (el as WebviewElement).reload();
        else (el as HTMLIFrameElement).src = (el as HTMLIFrameElement).src;
      },
    }),
    [desktop],
  );

  useEffect(() => {
    const el = element.current;
    if (el === null) return undefined;
    if (!desktop) {
      said.current?.({ url, canBack: false, canForward: false, loading: true });
      const loaded = (): void => said.current?.({ url, canBack: false, canForward: false, loading: false });
      el.addEventListener("load", loaded);
      return () => el.removeEventListener("load", loaded);
    }
    const view = el as WebviewElement;
    let loading = true;
    // Asked of the page only once it is attached: before `dom-ready`, a webview's methods throw.
    let ready = false;
    const tell = (): void => {
      if (!ready) return said.current?.({ url, canBack: false, canForward: false, loading });
      const title = view.getTitle();
      said.current?.({ url: view.getURL() || url, ...(title !== "" ? { title } : {}), canBack: view.canGoBack(), canForward: view.canGoForward(), loading });
    };
    const onReady = (): void => {
      ready = true;
      tell();
    };
    const onStart = (): void => {
      loading = true;
      tell();
    };
    const onStop = (): void => {
      loading = false;
      tell();
    };
    const events: Array<[string, () => void]> = [
      ["dom-ready", onReady],
      ["did-start-loading", onStart],
      ["did-stop-loading", onStop],
      ["did-navigate", tell],
      ["did-navigate-in-page", tell],
      ["page-title-updated", tell],
    ];
    for (const [name, on] of events) view.addEventListener(name, on);
    tell();
    return () => {
      for (const [name, on] of events) view.removeEventListener(name, on);
    };
  }, [desktop, url]);

  const style = { display: "flex", flex: "1 1 auto", width: "100%", height: "100%", border: "none", background: "#fff" };
  if (desktop) {
    // `partition`: the pages a link opens keep their sign-ins apart from the app's own session.
    return createElement("webview", { ref: element, src: url, partition: "persist:jaira-web", style, key: url });
  }
  return (
    <iframe
      ref={element as never}
      key={url}
      src={url}
      title={url}
      style={style}
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer"
    />
  );
});
