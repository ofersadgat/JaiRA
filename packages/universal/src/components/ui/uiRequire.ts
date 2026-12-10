import * as React from "react";
import * as JsxRuntime from "react/jsx-runtime";
import * as ReactNative from "react-native";
import { asRequired, evaluateUiModule as evaluateWith } from "@declarative-ai/hw-ui/react";

/**
 * The modules a UI function may import (decision 0035, "Chosen, not ruled": `react`,
 * `react/jsx-runtime`, `react-native`) — the window's own copies, so a component shares this React and
 * renders with this renderer (react-native-web here, react-native-windows on Windows). The freeze
 * refused any other import before the run began; asking for one here is still an error, said plainly.
 */
const MODULES: Record<string, unknown> = {
  react: asRequired(React),
  "react/jsx-runtime": asRequired(JsxRuntime),
  "react-native": asRequired(ReactNative),
};

export function uiRequire(name: string): unknown {
  const found = MODULES[name];
  if (found === undefined) throw new Error(`a UI function cannot import '${name}' — only react, react/jsx-runtime and react-native`);
  return found;
}

/** Run a UI function's frozen CommonJS code and hand back what it exports (hw-ui's, with the window's modules). */
export function evaluateUiModule(code: string): Record<string, unknown> {
  return evaluateWith(code, MODULES);
}

export interface UiModuleAddress {
  taskId: string;
  name: string;
  project?: string | undefined;
  /** The frozen code's hash, when known — part of the cache key, so a re-run that froze new code loads it. */
  hash?: string | undefined;
}
