/**
 * The built One client (decision 0015) as static files: which file a URL path means, and the headers it
 * goes out with. Two things serve it and must serve it alike — the desktop's `app://` protocol to its
 * own window (`clientProtocol.ts`), and the engine's loopback listener to a browser paired as a device
 * (`engineNet.ts`, decision 0013 amended 2026-09-30) — so the path rules and the content policy are
 * here once.
 *
 * Which file a path means is the framework's (`@mist-weaver-framework/desktop` client files, which
 * topodiff's window serves its client with too): read-only, files only, a path that leaves the root
 * refused, a folder never listed, and a path that is no file the SPA's page, as a static host serves
 * one. The content policy is JaiRA's own.
 */
import { createHash } from "node:crypto";
import { clientFile as frameworkClientFile, clientHeaders as frameworkClientHeaders, type ClientFile as FrameworkClientFile } from "@mist-weaver-framework/desktop/client-files";
import { FONTS, FONTS_CSS } from "@jaira/shared";

/**
 * The page's content policy, as a header.
 *
 * The page loads only its own bundle: no remote code, no inline eval, no CDN.
 * - `script-src` carries a hash per inline `<script>` in the page: One's SPA shell sets four globals
 *   inline before its modules load, and a hash admits exactly those four and nothing else, where
 *   `'unsafe-inline'` would admit anything injected.
 * - `'wasm-unsafe-eval'` is for the TextMate tokenizer (`textmate.ts`): the grammars run on an
 *   Oniguruma WASM build, and instantiating WebAssembly is compilation, which a bare `script-src
 *   'self'` refuses — silently, the app then falling back to Monaco's own tokenizer. It is the NARROW
 *   directive for exactly that: it permits WebAssembly and nothing else, and in particular not `eval()`
 *   of JavaScript, which `'unsafe-eval'` would. The module is bundled, so this admits no remote code.
 * - `worker-src` and `font-src` are for Monaco (CHANGESETS.md §7.3): its diff computation runs in a
 *   bundled worker (`'self'`; the bundler may wrap one in a `blob:` URL), and its icons are a bundled
 *   font.
 * - `frame-src` names the artifact scheme because an interactive artifact is loaded from it, and
 *   because WITHOUT the directive it falls through to `default-src 'none'` and the frame is refused
 *   before it is fetched. It admits that scheme and nothing else: a static artifact is still shown from
 *   `srcdoc`, which needs no allowance here and gets no scripts — the page's own `script-src` is
 *   inherited by such a frame, which is precisely why an interactive one cannot use `srcdoc` at all.
 * - `style-src` and `font-src` admit Google Fonts, for the static preview of an HTML artifact
 *   (`htmlFrame.tsx`): a `srcdoc` frame has no policy of its own and inherits this one, and a page
 *   written to the artifact contract links its fonts from there. Stylesheets and font files only, never
 *   code — `script-src` names no address.
 * - `connect-src 'self'` is what lets a browser's page reach the engine that served it and no other:
 *   over HTTP(S), `'self'` covers the same host's WebSocket. The desktop's window is served by no engine, and
 *   reaches its own on this machine's loopback for a phone's stream (`loopback`, decision 0039): sockets only.
 */
export function clientPolicy(html: string, { loopback = false }: { loopback?: boolean } = {}): string {
  const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash("sha256").update(m[1] ?? "").digest("base64")}'`);
  return [
    "default-src 'none'",
    `script-src 'self' 'wasm-unsafe-eval' ${hashes.join(" ")}`.trim(),
    `style-src 'self' 'unsafe-inline' ${FONTS_CSS}`,
    "img-src 'self' data:",
    "worker-src 'self' blob:",
    `font-src 'self' ${FONTS}`,
    `connect-src 'self'${loopback ? " ws://127.0.0.1:*" : ""}`,
    // http(s): a web page a link opened in context (`WebPage.tsx`) — a `<webview>` in the desktop
    // window, an `<iframe>` in a browser's — sandboxed, and of another origin than this page.
    "frame-src jaira-artifact: http: https:",
  ].join("; ");
}

/** The file a path means, or why there is none: `400` a path that cannot be read, `403` one that leaves the root, `404` no client built. */
export type ClientFile = Exclude<FrameworkClientFile, { stub: string }>;

/**
 * Which file under `root` (One's `dist/client`) a URL's path means. `path` is the URL's pathname, still
 * percent-encoded.
 *
 * - A file is itself.
 * - A route with a page of its own (`/native` → `native.html`) gets that page, with only the
 *   stylesheets it links.
 * - A missing file under `/assets/` is a `404`, never the page. Those are the bundle's own chunks, and a
 *   page asks for one it does not have only when the client was rebuilt under it: answered with
 *   `index.html`, a module script fails as "a MIME type of text/html", which names the wrong fault. One's
 *   skew protection reloads the page on either answer.
 * - Anything else — a folder too — is `index.html`.
 * - Nothing outside `root`, whatever a path carries: an encoded `..`, a backslash Windows reads as a
 *   separator, a NUL.
 */
export function clientFile(root: string, path: string): ClientFile {
  // No route assets are asked for, so there is never a stub.
  return frameworkClientFile(root, path, { notBuilt: "the One client is not built (npm --workspace @jaira/app run build:client)" }) as ClientFile;
}

/** The headers a client file goes out with: its type, no sniffing, and the content policy on a page. */
export function clientHeaders(found: { type: string; html: boolean }, body: Buffer): Record<string, string> {
  return frameworkClientHeaders(found, body, clientPolicy);
}
