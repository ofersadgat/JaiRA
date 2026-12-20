/**
 * Metro for JaiRA on react-native-macos, as `packages/windows/metro.config.js` is for
 * react-native-windows.
 *
 * This package stands beside `packages/client` and `packages/windows`: react-native-macos' newest
 * release is 0.83, so this package carries its own React Native (0.83.10) and react-native-macos
 * (0.83.2) in its own `node_modules`, and the React that React Native was built from (19.2.0).
 * Everything the universal tree imports from `react` and `react-native` is resolved from HERE.
 *
 * What is the Mac's:
 *
 * - **A native desktop's files.** The shared tree keeps what a native desktop window does differently
 *   from a phone in `*.windows.ts(x)` (hovering, right-clicks, the window's keys, floats). A Mac window
 *   is that desktop too: a file's `.macos` variant comes first, then its `.windows` one, then what any
 *   native platform gets.
 * - **The window's script is Windows' with the Mac's laid over it.** `packages/windows/src` is the
 *   script of a native window (the bridge, the engine's pipe, the quit guard); a file of the same name
 *   in this package's `src/` stands in for it there (`host`, `localEngine`, `updates`).
 * - The stand-ins for packages with no macOS implementation here (Expo's, the gesture handler,
 *   safe-area context) are the framework's Windows ones: plain modules that name no platform.
 */
const fs = require("node:fs");
const path = require("node:path");
const { getDefaultConfig, mergeConfig } = require("@react-native/metro-config");

const here = __dirname;
const root = path.resolve(here, "../..");
const client = path.join(root, "packages/client");
const windows = path.join(root, "packages/windows");
const framework = fs.realpathSync(path.dirname(require.resolve("@mist-weaver-framework/windows/package.json")));
const frameworkShims = path.join(framework, "shims");
const monacoStub = path.join(client, "native-stubs/externalLinesDiffComputer.js");

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const frameworkFile = /[\\/]mist-weaver-framework[\\/]packages[\\/]/;
const UI_PEERS = ["@tamagui/core", "react-native-svg", "react-native-gesture-handler", "react-native-webview", "expo-clipboard"];

/** Resolved from this package, whoever imports them: one React, one React Native (macOS). */
const PINNED = ["react", "react-native", "react-native-macos", "@react-native/virtualized-lists", "@react-native-macos/virtualized-lists", "@react-native/assets-registry"];

const SHIMS = {
  "expo-crypto": path.join(frameworkShims, "expo-crypto.ts"),
  "expo-modules-core": path.join(frameworkShims, "expo-modules-core.ts"),
  "expo-secure-store": path.join(frameworkShims, "expo-secure-store.ts"),
  "react-native-gesture-handler": path.join(frameworkShims, "react-native-gesture-handler.tsx"),
  "react-native-safe-area-context": path.join(frameworkShims, "react-native-safe-area-context.tsx"),
  "expo-clipboard": path.join(windows, "shims/expo-clipboard.ts"),
  "expo-file-system": path.join(here, "shims/expo-file-system.ts"),
};

const ALIASES = [
  ["@jaira/shared/browser", path.join(root, "packages/shared/src/browser.ts")],
  ["@jaira/shared", path.join(root, "packages/shared/src/index.ts")],
  ["@jaira/universal", path.join(root, "packages/universal/src/index.ts")],
  ["@jaira/ui", path.join(root, "packages/app/src/renderer")],
];

const ENTRIES = { "jsonc-parser": "lib/esm/main.js", mdurl: "build/index.cjs.js" };
const EMPTY = ["react-native-reanimated"];

const modulePaths = [path.join(here, "node_modules"), path.join(client, "node_modules"), path.join(root, "node_modules")];
const fromHere = (context) => ({ ...context, originModulePath: path.join(here, "package.json") });

/** A file of the app's own (not a dependency's): where the desktop's variants and the overlay apply. */
const ownFile = (file) => !/[\\/]node_modules[\\/]/.test(file);

/** `file.windows.ts(x)` beside a file that has no `.macos` variant: the native desktop's. */
const desktopVariants = new Map();
function desktopVariant(file) {
  if (desktopVariants.has(file)) return desktopVariants.get(file);
  let found;
  const m = /^(.*?)(\.(?:macos|native|ios|android|web|windows))?(\.[cm]?[jt]sx?)$/.exec(file);
  if (m !== null && m[2] !== ".macos" && m[2] !== ".windows") {
    for (const ext of [".ts", ".tsx", ".js", ".jsx"]) {
      const candidate = `${m[1]}.windows${ext}`;
      if (fs.existsSync(candidate)) {
        found = candidate;
        break;
      }
    }
  }
  desktopVariants.set(file, found);
  return found;
}

const windowsSrc = path.join(windows, "src") + path.sep;
const macSrc = path.join(here, "src");
/** This package's file of the same name, for a file the Windows window script imports from beside itself. */
function overlay(from, name) {
  if (!from.startsWith(windowsSrc) || !name.startsWith("./") || name.includes("/", 2)) return undefined;
  for (const ext of [".ts", ".tsx"]) {
    const candidate = path.join(macSrc, `${name.slice(2)}${ext}`);
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

function resolveRequest(context, name, platform) {
  const from = context.originModulePath;
  if (name in SHIMS) return { type: "sourceFile", filePath: SHIMS[name] };
  // The shared look (`@mist-weaver-framework/ui`) is linked by path: what it imports is the app's.
  if (UI_PEERS.some((p) => name === p || name.startsWith(`${p}/`)) && frameworkFile.test(from)) {
    return context.resolveRequest({ ...context, originModulePath: path.join(client, "package.json") }, name, platform);
  }
  if (name.endsWith("externalLinesDiffComputer.js") && /[\\/]monaco-editor[\\/]/.test(from)) return { type: "sourceFile", filePath: monacoStub };
  if (EMPTY.includes(name)) return { type: "empty" };
  const laidOver = overlay(from, name);
  if (laidOver !== undefined) return { type: "sourceFile", filePath: laidOver };
  for (const [alias, target] of ALIASES) {
    if (name === alias) return context.resolveRequest(context, target, platform);
    if (name.startsWith(`${alias}/`) && !/\.tsx?$/.test(target)) return own(context.resolveRequest(context, path.join(target, name.slice(alias.length + 1)), platform));
  }
  // What the CLI's platform resolver does for out-of-tree platforms, done here because this resolver
  // answers first: `react-native` on macOS is `react-native-macos`, which mirrors its paths.
  if (platform === "macos" && (name === "react-native" || name.startsWith("react-native/"))) {
    return context.resolveRequest(fromHere(context), `react-native-macos${name.slice("react-native".length)}`, platform);
  }
  if (PINNED.some((p) => name === p || name.startsWith(`${p}/`))) return context.resolveRequest(fromHere(context), name, platform);
  if (name in ENTRIES) {
    const dir = path.dirname(require.resolve(`${name}/package.json`, { paths: [root] }));
    return { type: "sourceFile", filePath: path.join(dir, ENTRIES[name]) };
  }
  // The framework's stand-ins sit outside the app: what they import is the app's.
  if (from.startsWith(frameworkShims + path.sep) && !name.startsWith(".")) return context.resolveRequest(fromHere(context), name, platform);
  return own(context.resolveRequest(context, name, platform));
}

/** A file of the app's own, as a native desktop has it (`desktopVariant`). */
function own(found) {
  if (found.type !== "sourceFile" || !ownFile(found.filePath)) return found;
  const variant = desktopVariant(found.filePath);
  return variant === undefined ? found : { type: "sourceFile", filePath: variant };
}

const ignored = [
  // The native project and what Xcode and CocoaPods write: no JavaScript of the app's.
  new RegExp(`^${escape(path.join(here, "macos"))}/.*`),
  new RegExp(`^${escape(path.join(windows, "windows"))}/.*`),
  new RegExp(`^${escape(root)}/\\.git/.*`),
  new RegExp(`^${escape(root)}/packages/app/(release|dist|shots)/.*`),
  new RegExp(`^${escape(root)}/packages/client/(dist|dist-island|\\.native-graph|android|ios|modules)/.*`),
  new RegExp(`^${escape(root)}/packages/(cli|shared|persistence|runtime|service|universal|windows|macos)/dist/.*`),
  new RegExp(`^${escape(root)}/\\.jaira/.*`),
  new RegExp(`^${escape(root)}/node_modules/.*/android/(build|\\.cxx|\\.gradle)/.*`),
];

module.exports = mergeConfig(getDefaultConfig(here), {
  projectRoot: here,
  watchFolders: [root, frameworkShims, path.resolve(root, "../declarative-ai"), path.resolve(root, "../mist-weaver-framework")].filter((dir) => fs.existsSync(dir)),
  resolver: { blockList: ignored, nodeModulesPaths: modulePaths, resolveRequest },
  transformer: {
    getTransformOptions: async () => ({ transform: { experimentalImportSupport: false, inlineRequires: true } }),
  },
  server: {
    // A production bundle (`dev=false`) is made unminified, as Windows' is: minifying is most of its
    // build time, and leaves an error's stack with one-letter names.
    rewriteRequestUrl: (url) => (/[?&]dev=false\b/.test(url) && !/[?&]minify=/.test(url) ? `${url}&minify=false` : url),
  },
});
