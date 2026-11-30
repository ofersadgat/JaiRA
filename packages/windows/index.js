import { AppRegistry } from "react-native";
import { installDesktopBridge } from "./src/desktopBridge";

// `window.jaira` before any of the app's modules load, as Electron's preload is there before the page.
installDesktopBridge();

// Required after, not imported: an import would be hoisted above the line before.
const { WindowsApp } = require("./src/WindowsApp");

// The name the native host asks for (`windows/JaiRA/JaiRA.cpp`, `ComponentName`).
AppRegistry.registerComponent("JaiRA", () => WindowsApp);
