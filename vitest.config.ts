import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/** This checkout's own packages, by name. */
const local = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));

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

export default defineConfig({
  resolve: {
    dedupe: [...EDITOR_PEERS, ...UI_PEERS],
    // `@jaira/*` must resolve to THIS checkout's sources, not through `node_modules`. The workspace
    // junctions live in the repository root's `node_modules` and point at the MAIN checkout's
    // packages — so inside a git worktree, a bare import crossed into another checkout's code and a
    // cross-package change tested everything except itself. Order matters: the subpath entry must
    // precede its package, or the package alias swallows it.
    alias: [
      { find: "@jaira/shared/browser", replacement: local("./packages/shared/src/browser.ts") },
      { find: "@jaira/shared", replacement: local("./packages/shared/src/index.ts") },
      { find: "@jaira/runtime", replacement: local("./packages/runtime/src/index.ts") },
      { find: "@jaira/persistence", replacement: local("./packages/persistence/src/index.ts") },
      // The engine's modules by name (`@jaira/service/session`), before the package itself.
      { find: /^@jaira\/service\/(.+)$/, replacement: `${local("./packages/service/src/")}$1` },
      { find: "@jaira/service", replacement: local("./packages/service/src/index.ts") },
      // Test-only, and outside every package on purpose: a home per test is infrastructure the
      // whole suite shares, not a thing any one package exports. See `test/testing.ts`.
      { find: "@jaira/testing", replacement: local("./test/testing.ts") },
    ],
  },
  test: {
    include: ["packages/*/test/**/*.test.ts", "test/**/*.test.ts"],
    environment: "node",
    // Redirects the shared base root away from the developer's real `~/.jaira` — see test/setup.ts.
    setupFiles: ["./test/setup.ts"],
    // The document editor and the shared look, shared with topodiff, ship TypeScript source, so they are compiled here
    // rather than handed to Node as it is.
    server: { deps: { inline: ["@mist-weaver-framework/canvas", "@mist-weaver-framework/documenteditor", "@mist-weaver-framework/git", "@mist-weaver-framework/ui"] } },
    // Vitest's 5 s default is a unit-test budget, and most of this suite is not unit tests: a service
    // test opens a real project, runs whole tasks through the engine and closes it again — 1-2 s
    // alone, and 4 s or more for 139 passing tests when all 345 files share the machine. The default
    // failed a different one of them on almost every full run (2026-09-26: ten timeouts over three
    // runs, nine tests, every one passing alone). A hang still fails; it just fails at 30 s.
    // Windows gets four times that: starting a process there costs ~90 ms and does not scale across
    // cores, and this suite starts thousands (git, shells, the engine's own children), so with ~30
    // workers spawning at once a test that takes 8 s alone took over 30 s (2026-12-08: 40 timeouts in
    // 20 files, every one passing alone, each followed by an EPERM from the next test's cleanup of
    // folders the timed-out test's children still held). A hang still fails, at 2 minutes.
    testTimeout: process.platform === "win32" ? 120_000 : 30_000,
    hookTimeout: process.platform === "win32" ? 120_000 : 30_000,
  },
});
