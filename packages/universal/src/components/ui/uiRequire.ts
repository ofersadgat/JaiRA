import * as React from "react";
import * as JsxRuntime from "react/jsx-runtime";
import * as ReactNative from "react-native";

/**
 * The modules a UI function may import (decision 0035, "Chosen, not ruled": `react`,
 * `react/jsx-runtime`, `react-native`) — the window's own copies, so a component shares this React and
 * renders with this renderer (react-native-web here, react-native-windows on Windows). The freeze
 * refused any other import before the run began; asking for one here is still an error, said plainly.
 */
const MODULES: Record<string, unknown> = {
  react: { ...React, default: React, __esModule: true },
  "react/jsx-runtime": { ...JsxRuntime, default: JsxRuntime, __esModule: true },
  "react-native": { ...ReactNative, default: ReactNative, __esModule: true },
};

export function uiRequire(name: string): unknown {
  const found = MODULES[name];
  if (found === undefined) throw new Error(`a UI function cannot import '${name}' — only react, react/jsx-runtime and react-native`);
  return found;
}

/** Run a UI function's frozen CommonJS code and hand back what it exports. */
export function evaluateUiModule(code: string): Record<string, unknown> {
  const module = { exports: {} as Record<string, unknown> };
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  new Function("require", "module", "exports", code)(uiRequire, module, module.exports);
  return module.exports;
}

export interface UiModuleAddress {
  taskId: string;
  name: string;
  project?: string | undefined;
  /** The frozen code's hash, when known — part of the cache key, so a re-run that froze new code loads it. */
  hash?: string | undefined;
}
