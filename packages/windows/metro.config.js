/**
 * Metro for JaiRA on react-native-windows: the framework's (`@mist-weaver-framework/windows` metro),
 * with what is JaiRA's.
 *
 * This package stands beside `packages/client`, not inside it: the client is on React Native 0.86, and
 * react-native-windows' newest release is 0.85, so this package carries its own React Native (0.85.3)
 * and react-native-windows (0.85.4) in its own `node_modules`, and the React that React Native was built
 * from (19.2.3, exactly: its old renderer, which answers `findNodeHandle`, loads beside no other). The
 * framework resolves everything the universal tree imports from `react` and `react-native` from HERE,
 * and brings React Native for Windows' own fixes and the stand-ins for packages with no Windows
 * implementation. JaiRA's own:
 *
 * - The aliases the client's Metro config carries (`@jaira/ui` is the renderer where it stands).
 * - `shims/`: JaiRA's stand-ins that reach its own code (the clipboard through the host, the file
 *   system's bundle and the WebView that hosts the island pages).
 * - jsonc-parser's and mdurl's entries, and Monaco's diff computer stub, as the client's (see there).
 */
const fs = require("node:fs");
const path = require("node:path");
const { windowsMetroConfig } = require("@mist-weaver-framework/windows/metro");

const here = __dirname;
const root = path.resolve(here, "../..");
const client = path.join(root, "packages/client");
const monacoStub = path.join(client, "native-stubs/externalLinesDiffComputer.js");
const UI_PEERS = ["@tamagui/core", "react-native-svg", "react-native-gesture-handler", "react-native-webview", "expo-clipboard"];
const frameworkFile = /[\\/]mist-weaver-framework[\\/](\.claude[\\/]worktrees[\\/][^\\/]+[\\/])?packages[\\/]/;
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\\/g, "[\\\\/]");

/**
 * Where a sibling repository's packages are linked from, and the `node_modules` that link stands in: beside
 * this checkout and its own — or, in a git worktree under `.claude/worktrees`, the main checkout's, whose
 * `node_modules` a worktree resolves up to. A worktree may link a sibling's worktree in a `node_modules` of
 * its own: everything else still comes from the main checkout's, so each one up the way is named.
 */
function linked(name) {
  const found = [];
  for (let dir = root; ; dir = path.dirname(dir)) {
    const modules = path.join(dir, "node_modules");
    const link = path.join(modules, name);
    if (fs.existsSync(link)) found.push(...(found.length === 0 ? [path.resolve(fs.realpathSync(link), "../..")] : []), modules);
    if (path.dirname(dir) === dir) return found;
  }
}

/** This package's own modules and the client's, where a worktree's are links to the main checkout's. */
const own = [path.join(here, "node_modules"), path.join(client, "node_modules")].filter((dir) => fs.existsSync(dir)).map((dir) => fs.realpathSync(dir)).filter((dir) => !dir.startsWith(root + path.sep));

module.exports = windowsMetroConfig({
  here,
  appRoot: root,
  watchFolders: [...new Set([...linked("@declarative-ai/json"), ...linked("@mist-weaver-framework/ui"), ...own])].filter((dir) => dir !== path.join(root, "node_modules")),
  nodeModulesPaths: [path.join(client, "node_modules"), ...linked("@mist-weaver-framework/ui").slice(1)],
  aliases: [
    ["@jaira/shared/browser", path.join(root, "packages/shared/src/browser.ts")],
    ["@jaira/shared", path.join(root, "packages/shared/src/index.ts")],
    ["@jaira/universal", path.join(root, "packages/universal/src/index.ts")],
    ["@jaira/ui", path.join(root, "packages/app/src/renderer")],
  ],
  shims: {
    "expo-clipboard": path.join(here, "shims/expo-clipboard.ts"),
    "expo-file-system": path.join(here, "shims/expo-file-system.ts"),
    "react-native-webview": path.join(here, "shims/react-native-webview.tsx"),
  },
  entries: { "jsonc-parser": "lib/esm/main.js", mdurl: "build/index.cjs.js" },
  empty: ["react-native-reanimated"],
  resolve: (context, name, platform) => {
    // The shared look (`@mist-weaver-framework/ui`) is linked by path: what it imports is the app's, not
    // the framework's own copies (`react` and `react-native` are pinned by the framework's config).
    if (UI_PEERS.some((p) => name === p || name.startsWith(`${p}/`)) && frameworkFile.test(context.originModulePath)) {
      return context.resolveRequest({ ...context, originModulePath: path.join(client, "package.json") }, name, platform);
    }
    if (name.endsWith("externalLinesDiffComputer.js") && /[\\/]monaco-editor[\\/]/.test(context.originModulePath)) {
      return { type: "sourceFile", filePath: monacoStub };
    }
    return undefined;
  },
  blockList: [
    new RegExp(`^${escape(root)}[\\\\/]packages[\\\\/]app[\\\\/](release|dist|shots)[\\\\/].*`),
    new RegExp(`^${escape(root)}[\\\\/]packages[\\\\/]client[\\\\/](dist|dist-island|\\.native-graph|android|ios|modules)[\\\\/].*`),
    new RegExp(`^${escape(root)}[\\\\/]packages[\\\\/](cli|shared|persistence|runtime|service|universal|windows)[\\\\/]dist[\\\\/].*`),
    new RegExp(`^${escape(root)}[\\\\/]\\.jaira[\\\\/].*`),
    new RegExp(`^${escape(root)}[\\\\/]node_modules[\\\\/].*[\\\\/]android[\\\\/](build|\\.cxx|\\.gradle)[\\\\/].*`),
  ],
  // `JAIRA_BYTECODE=0` serves a production bundle as Metro made it.
  bytecode: { enabled: process.env.JAIRA_BYTECODE !== "0", cacheName: "jaira-hermes-bytecode" },
});
