import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const local = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));

/**
 * Monaco's workers, inlined as `blob:` URLs (`?worker` → `?worker&inline`).
 *
 * On native the island page loads from `file://`, and a page there cannot start a worker from a file
 * (Android refuses it outright). A blob worker needs no file. `ISLAND_WORKERS=file` builds them as
 * files instead, to measure the other side: Monaco then falls back to the main thread.
 */
function inlineWorkers(): Plugin {
  return {
    name: "jaira-island-inline-workers",
    enforce: "pre",
    transform(code, id) {
      // Monaco's workers are started from the document editor's setup, which JaiRA shares with topodiff.
      if (process.env["ISLAND_WORKERS"] === "file" || !id.replaceAll("\\", "/").endsWith("/documenteditor/src/monaco/setup.ts")) return null;
      return code.replace(/\?worker"/g, '?worker&inline"');
    },
  };
}

/**
 * Classic scripts, not modules. A page on `file://` is an opaque origin, and the browser refuses it
 * module scripts, `crossorigin` stylesheets and web fonts from other files unless the WebView is told
 * to allow file access from file URLs (`allowFileAccessFromFileURLs`, deprecated on Android). Measured
 * in Chrome (`shots/islands.mts --strict`): as modules, nothing loads at all. So the island is one
 * IIFE with its lazy chunks inlined, a `defer`red plain script, no `crossorigin`, and its fonts in
 * the stylesheet as data URIs; Monaco's workers are blobs already (above).
 */
function classicPage(): Plugin {
  return {
    name: "jaira-island-classic-page",
    enforce: "post",
    transformIndexHtml: {
      order: "post",
      handler: (html) => html.replace(/<script type="module" crossorigin/g, "<script defer").replace(/ crossorigin/g, ""),
    },
  };
}

/** Which island this build is: `ISLAND=markdown|diff|markdownEditor|code|schemaText|artifact|canvas|phone` (`build.mjs` runs them all). */
const ISLAND = process.env["ISLAND"] ?? "markdown";

/**
 * The islands that frame a grant at the engine's HTTP route (decision 0020 §4): a published page, and a
 * canvas's artboards. The engine is wherever the phone reaches it - its tailnet name, or the loopback
 * port of the phone's own proxy - so these two pages may frame any http(s) address; every other island
 * frames nothing (`index.html`'s `default-src 'none'`).
 */
const FRAMING = new Set(["artifact", "canvas"]);

/** The island that plays a phone's stream (decision 0039) opens a socket to the engine, wherever that is reached. No other page may. */
const LISTENING = new Set(["phone"]);

/** The page's one script names this build's island (`%ISLAND%` in `index.html`), and what it may frame (`%FRAMES%`) and connect to (`%SOCKETS%`). */
function whichIsland(): Plugin {
  return {
    name: "jaira-island-entry",
    transformIndexHtml: { order: "pre", handler: (html) => html.replace("%ISLAND%", ISLAND).replace("%FRAMES%", FRAMING.has(ISLAND) ? "; frame-src http: https:" : "").replace("%SOCKETS%", LISTENING.has(ISLAND) ? " ws: wss:" : "") },
  };
}

/**
 * The document editor (the framework's, linked by path) imports these, and would find the framework's
 * own copies beside it: a second React, Monaco or `@codemirror/state` breaks the editors. Always the app's.
 */
const EDITOR_PEERS = ["react", "react-dom", "monaco-editor", "shiki", "@shikijs/monaco", "@codemirror/commands", "@codemirror/language", "@codemirror/language-data", "@codemirror/lint", "@codemirror/merge", "@codemirror/state", "@codemirror/view", "@lezer/highlight"];

/**
 * The shared look (`@mist-weaver-framework/ui`, linked by path the same way) imports these: a second Tamagui
 * would draw with no config, and a second React Native library registers its views twice. Always the app's.
 */
const UI_PEERS = ["@tamagui/core", "react-native-svg", "react-native-gesture-handler", "react-native-webview", "expo-clipboard"];

/**
 * An island page (decision 0015, S5), built on its own: `base: "./"` so every asset resolves beside
 * `index.html`, which is how a WebView loads it from the app bundle's asset folder. One page per
 * component, in `dist-island/<component>/`.
 */
export default defineConfig({
  root: local("."),
  base: "./",
  plugins: [whichIsland(), inlineWorkers(), react(), classicPage()],
  // The document editor, shared with topodiff, ships its source, and its Monaco workers are `?worker`
  // imports, which only Vite's own pipeline understands: it is compiled with the page rather than
  // pre-bundled. What it imports is then not scanned, so react-dom, which is CommonJS, is named here.
  // One also scans for packages to pre-bundle and matches an exclusion as a path: "**/documenteditor/**".
  optimizeDeps: { exclude: ["@mist-weaver-framework/documenteditor", "**/documenteditor/**", "@mist-weaver-framework/ui", "**/mist-weaver-framework/packages/ui/**"], include: ["react-dom"] },
  resolve: {
    dedupe: [...EDITOR_PEERS, ...UI_PEERS],
    alias: [
      { find: "@jaira/ui", replacement: local("../../app/src/renderer") },
      { find: "@jaira/shared/browser", replacement: local("../../shared/src/browser.ts") },
      { find: "@jaira/shared", replacement: local("../../shared/src/index.ts") },
    ],
  },
  build: {
    outDir: local(`../dist-island/${ISLAND}`),
    emptyOutDir: true,
    target: "chrome111",
    chunkSizeWarningLimit: 65536,
    // Fonts (and every other asset) inlined: a web font from another file is a cross-origin fetch.
    assetsInlineLimit: 16 * 1024 * 1024,
    modulePreload: false,
    rollupOptions: { output: { format: "iife", inlineDynamicImports: true } },
  },
});
