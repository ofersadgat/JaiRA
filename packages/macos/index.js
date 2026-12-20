import { AppRegistry } from "react-native";
import { installStandardGlobals } from "./src/standardGlobals";
import { installReactNativeGaps } from "./src/reactNativeGaps";
import { installDesktopBridge } from "./src/desktopBridge";

// What a browser has and this Hermes does not (`structuredClone`, `TextDecoder`), before any of the app's modules load.
installStandardGlobals();

// What newer React Natives export and this one does not (`usePressability`, which Tamagui presses through).
installReactNativeGaps();

// `window.jaira` before any of the app's modules load, as Electron's preload is there before the page.
installDesktopBridge();

// Required after, not imported: an import would be hoisted above the line before.
const { MacApp } = require("./src/MacApp");

// The name the native host asks for (`macos/JaiRA-macOS/AppDelegate.mm`).
AppRegistry.registerComponent("JaiRA", () => MacApp);
