import { invoke } from "@jaira/ui/store";
import { evaluateUiModule, type UiModuleAddress } from "./uiRequire";

/**
 * Load a task's UI function in the window (decision 0035) — the NATIVE half (a phone, JaiRA for
 * Windows). The snapshot's frozen code is read over `ui:module` and run by the JS engine; there is no
 * page policy here to keep it to a URL.
 */
export async function loadUiModule(address: UiModuleAddress): Promise<Record<string, unknown>> {
  const found = await invoke("ui:module", { taskId: address.taskId, name: address.name, ...(address.project !== undefined && address.project !== "" ? { project: address.project } : {}) });
  if (found === null) throw new Error(`'${address.name}' is not a UI function of this task`);
  return evaluateUiModule(found.code);
}
