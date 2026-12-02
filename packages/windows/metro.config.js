/**
 * Metro for JaiRA on react-native-windows (experiment).
 *
 * This package stands beside `packages/client`, not inside it: the client is on React Native 0.86, and
 * react-native-windows' newest release is 0.85, so this package carries its own React Native (0.85.3)
 * and react-native-windows (0.85.2) in its own `node_modules`. Everything the universal tree imports
 * from `react`, `react-native` (which the CLI rewrites to `react-native-windows` for the `windows`
 * platform) and their subpaths is resolved from HERE, wherever the importing file sits: otherwise a
 * file under `packages/universal` would find the root's React Native 0.86.
 *
 * - The aliases the client's Metro config carries (`@jaira/ui` is the renderer where it stands).
 * - `shims/`: what the phone build gets from Expo and from native packages that have no Windows
 *   implementation (or none for the new architecture yet), each replaced by a small module here.
 * - jsonc-parser's and mdurl's entries, and Monaco's diff computer stub, as the client's (see there).
 */
const { getDefaultConfig, mergeConfig } = require("@react-native/metro-config");
const fs = require("node:fs");
const path = require("node:path");
const { bytecodeMiddleware } = require("./scripts/bytecode");

const here = __dirname;
const root = path.resolve(here, "../..");
const client = path.join(root, "packages/client");

// On Windows, require.resolve can return a drive letter cased differently from process.cwd(), and
// Metro's file lookup is case-sensitive (react-native-windows' template does the same).
function normalizePathDrive(p) {
  if (process.platform === "win32" && p.length >= 2 && p[1] === ":") return process.cwd()[0] + p.slice(1);
  return p;
}
const rnwPath = normalizePathDrive(fs.realpathSync(path.dirname(require.resolve("react-native-windows/package.json"))));
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\\/g, "[\\\\/]");

const aliases = [
  ["@jaira/shared/browser", path.join(root, "packages/shared/src/browser.ts")],
  ["@jaira/shared", path.join(root, "packages/shared/src/index.ts")],
  ["@jaira/universal", path.join(root, "packages/universal/src/index.ts")],
  ["@jaira/ui", path.join(root, "packages/app/src/renderer")],
];
/** Resolved from this package, whoever imports them: one React, one React Native (Windows). */
const pinned = ["react", "react-native", "react-native-windows", "@react-native/virtualized-lists", "@react-native/assets-registry"];
const shims = {
  "expo-clipboard": "shims/expo-clipboard.ts",
  "expo-crypto": "shims/expo-crypto.ts",
  "expo-file-system": "shims/expo-file-system.ts",
  "expo-modules-core": "shims/expo-modules-core.ts",
  "expo-secure-store": "shims/expo-secure-store.ts",
  "react-native-gesture-handler": "shims/react-native-gesture-handler.tsx",
  "react-native-safe-area-context": "shims/react-native-safe-area-context.tsx",
  "react-native-webview": "shims/react-native-webview.tsx",
};
const entries = { "jsonc-parser": "lib/esm/main.js", mdurl: "build/index.cjs.js" };
const monacoStub = path.join(client, "native-stubs/externalLinesDiffComputer.js");

const ignored = [
  // The native project and what MSBuild writes: no JavaScript, and locked files crash the watcher.
  new RegExp(`${escape(path.join(here, "windows"))}[\\\\/].*`),
  new RegExp(`${escape(rnwPath)}[\\\\/](build|target)[\\\\/].*`),
  /.*\.ProjectImports\.zip/,
  new RegExp(`^${escape(root)}[\\\\/]packages[\\\\/]app[\\\\/](release|dist|shots)[\\\\/].*`),
  new RegExp(`^${escape(root)}[\\\\/]packages[\\\\/]client[\\\\/](dist|dist-island|\\.native-graph|android|ios|modules)[\\\\/].*`),
  new RegExp(`^${escape(root)}[\\\\/]packages[\\\\/](cli|shared|persistence|runtime|service|universal|windows)[\\\\/]dist[\\\\/].*`),
  new RegExp(`^${escape(root)}[\\\\/]\\.git[\\\\/].*`),
  new RegExp(`^${escape(root)}[\\\\/]\\.jaira[\\\\/].*`),
  new RegExp(`^${escape(root)}[\\\\/]node_modules[\\\\/].*[\\\\/]android[\\\\/](build|\\.cxx|\\.gradle)[\\\\/].*`),
];

const fromHere = (context) => ({ ...context, originModulePath: path.join(here, "package.json") });

/** @type {import('metro-config').MetroConfig} */
const config = {
  projectRoot: here,
  watchFolders: [root, path.resolve(root, "../declarative-ai")].filter((dir) => fs.existsSync(dir)),
  resolver: {
    blockList: ignored,
    nodeModulesPaths: [path.join(here, "node_modules"), path.join(client, "node_modules"), path.join(root, "node_modules")],
    resolveRequest: (context, name, platform) => {
      if (name in shims) return { type: "sourceFile", filePath: path.join(here, shims[name]) };
      if (name.endsWith("externalLinesDiffComputer.js") && /[\\/]monaco-editor[\\/]/.test(context.originModulePath)) {
        return { type: "sourceFile", filePath: monacoStub };
      }
      if (name === "react-native-reanimated") return { type: "empty" };
      // Its text box's line breaks, which are bare carriage returns (`shims/TextInput.tsx`).
      if (/Components[\\/]TextInput[\\/]TextInput$/.test(name) && !context.originModulePath.endsWith(path.join("shims", "TextInput.tsx"))) {
        return { type: "sourceFile", filePath: path.join(here, "shims/TextInput.tsx") };
      }
      // Its keyboard focus ring, whose drawing aborts the app (`shims/View.tsx`).
      if (/(^|[\\/])View$/.test(name) && !context.originModulePath.endsWith(path.join("shims", "View.tsx"))) {
        // By where it leads, not only by its words: `Pressable` imports it as `../View/View`.
        if (/Components[\\/]View[\\/]View$/.test(name)) return { type: "sourceFile", filePath: path.join(here, "shims/View.tsx") };
        if (name.startsWith(".")) {
          const found = context.resolveRequest(context, name, platform);
          if (found.type === "sourceFile" && /Components[\\/]View[\\/]View(\.windows)?\.js$/.test(found.filePath)) return { type: "sourceFile", filePath: path.join(here, "shims/View.tsx") };
          return found;
        }
      }
      // The same ring on Tamagui's views, which skip `View` (`shims/tamagui-optimized-view.ts`).
      if (/createOptimizedView\.native\.js$/.test(name) && !context.originModulePath.endsWith(path.join("shims", "tamagui-optimized-view.ts"))) {
        return { type: "sourceFile", filePath: path.join(here, "shims/tamagui-optimized-view.ts") };
      }
      // The pointer's coming and going, which Tamagui drops off the DOM before its desktop events take
      // them (`shims/tamagui-web-props-to-skip.ts`).
      if (/webPropsToSkip\.native\.js$/.test(name) && !context.originModulePath.endsWith(path.join("shims", "tamagui-web-props-to-skip.ts"))) {
        return { type: "sourceFile", filePath: path.join(here, "shims/tamagui-web-props-to-skip.ts") };
      }
      // Inset shadows, which React Native for Windows draws as a fill (`shims/processBoxShadow.ts`).
      if (/StyleSheet[\\/]processBoxShadow$/.test(name) && !context.originModulePath.endsWith(path.join("shims", "processBoxShadow.ts"))) {
        return { type: "sourceFile", filePath: path.join(here, "shims/processBoxShadow.ts") };
      }
      for (const [alias, target] of aliases) {
        if (name === alias) return context.resolveRequest(context, target, platform);
        if (name.startsWith(`${alias}/`) && !/\.tsx?$/.test(target)) return context.resolveRequest(context, path.join(target, name.slice(alias.length + 1)), platform);
      }
      // What the CLI's platform resolver does for out-of-tree platforms, done here because this resolver
      // answers first: `react-native` on Windows is `react-native-windows`, which mirrors its paths.
      if (platform === "windows" && (name === "react-native" || name.startsWith("react-native/"))) {
        return context.resolveRequest(fromHere(context), `react-native-windows${name.slice("react-native".length)}`, platform);
      }
      if (pinned.some((p) => name === p || name.startsWith(`${p}/`))) return context.resolveRequest(fromHere(context), name, platform);
      if (name in entries) {
        const dir = path.dirname(require.resolve(`${name}/package.json`, { paths: [root] }));
        return { type: "sourceFile", filePath: path.join(dir, entries[name]) };
      }
      return context.resolveRequest(context, name, platform);
    },
  },
  transformer: {
    getTransformOptions: async () => ({ transform: { experimentalImportSupport: false, inlineRequires: true } }),
  },
  server: {
    // The production bundle a window asks for (`npm run dev:native -- --prod-js`: `dev=false`) is made
    // unminified: Metro minifies whatever is not a development bundle unless told, which is most of that
    // bundle's build time, and leaves an error's stack and a profile with one-letter names.
    rewriteRequestUrl: (url) => (/[?&]dev=false\b/.test(url) && !/[?&]minify=/.test(url) ? `${url}&minify=false` : url),
    // That production bundle is answered as Hermes bytecode, compiled as a release's is (`scripts/bytecode.js`).
    enhanceMiddleware: (metro) => bytecodeMiddleware(metro, rnwPath),
  },
};

module.exports = mergeConfig(getDefaultConfig(here), config);
