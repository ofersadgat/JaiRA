import { AppRegistry, TurboModuleRegistry } from "react-native";
import { installDesktopBridge } from "./src/desktopBridge";
import { installStandardGlobals } from "./src/standardGlobals";

// What a browser has and Hermes does not (`structuredClone`), before any of the app's modules load.
installStandardGlobals();

// `window.jaira` before any of the app's modules load, as Electron's preload is there before the page.
installDesktopBridge();

// Development: this bundle is served by Metro, not loaded from a file as a release's is.
const servedByMetro = /^https?:/.test(TurboModuleRegistry.get("SourceCode")?.getConstants?.().scriptURL ?? "");
if (servedByMetro) {
  // A production bundle from Metro (`npm run dev:native -- --prod-js`): React's production build has no
  // devtools hook, which is how the window is measured and looked into from outside (`scripts/bench/`).
  // A stand-in that only keeps the roots — before React's renderer loads, which looks for it once.
  if (!__DEV__ && global.__REACT_DEVTOOLS_GLOBAL_HOOK__ === undefined) {
    const roots = new Set();
    global.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true,
      isDisabled: false,
      renderers: new Map(),
      inject(renderer) {
        this.renderers.set(1, renderer);
        return 1;
      },
      getFiberRoots: () => roots,
      onCommitFiberRoot: (id, root) => void roots.add(root),
      onCommitFiberUnmount() {},
      onPostCommitFiberRoot() {},
      checkDCE() {},
    };
  }
  // Scripts run from a file, for when the debugger is off (`src/devScripts.ts`).
  require("./src/devScripts").watchDevScripts();
}

// Required after, not imported: an import would be hoisted above the line before.
const { WindowsApp } = require("./src/WindowsApp");

// The name the native host asks for (`windows/JaiRA/JaiRA.cpp`, `ComponentName`).
AppRegistry.registerComponent("JaiRA", () => WindowsApp);
