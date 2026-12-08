import { invoke } from "@jaira/ui/store";
import { evaluateUiModule, uiRequire, type UiModuleAddress } from "./uiRequire";

/**
 * Load a task's UI function in the window (decision 0035) — the WEB half.
 *
 * Under `app://jaira/` the page's policy is `script-src 'self'`, so the code is never evaluated from a
 * string: main serves the snapshot's frozen code as an ES module at `/ui-module/<task>/<name>.js`
 * (`clientProtocol.ts`), and it is imported like any chunk. Its `require` is {@link uiRequire},
 * published on `globalThis` before the import. Anywhere else (the dev server, which sets no such
 * policy) the code is read over `ui:module` and run directly, as a phone does.
 */
export async function loadUiModule(address: UiModuleAddress): Promise<Record<string, unknown>> {
  if (typeof location !== "undefined" && location.protocol === "app:") {
    (globalThis as { __jairaUiRequire?: unknown }).__jairaUiRequire = uiRequire;
    const query = new URLSearchParams();
    if (address.project !== undefined && address.project !== "") query.set("project", address.project);
    if (address.hash !== undefined) query.set("h", address.hash);
    const url = `/ui-module/${encodeURIComponent(address.taskId)}/${encodeURIComponent(address.name)}.js?${query.toString()}`;
    const loaded = (await import(/* @vite-ignore */ url)) as { default: Record<string, unknown> };
    return loaded.default;
  }
  const found = await invoke("ui:module", { taskId: address.taskId, name: address.name, ...(address.project !== undefined && address.project !== "" ? { project: address.project } : {}) });
  if (found === null) throw new Error(`'${address.name}' is not a UI function of this task`);
  return evaluateUiModule(found.code);
}
