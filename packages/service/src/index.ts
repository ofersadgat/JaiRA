/**
 * JaiRA's engine as a service (decision 0012 §1): `AppService` and what it is made of, with no Electron
 * in it. The desktop app's main process constructs it today and hands it the few things only Electron
 * has (`publish` to the window, the keychain, `reveal`, `openExternal`, a directory dialog); a local
 * server and the CLI are the next hosts. A module's internals are reached as `@jaira/service/<module>`.
 */
export * from "./service";
export { stackDetail } from "./diagnostics";
export * from "./handlers";
export * from "./enginePipe";
export * from "./engineHost";
export * from "./engineClient";
export * from "./engineDiscovery";
export * from "./connections";
export * from "./hostEngine";
export * from "./engineChannel";
export * from "./engineNet";
export * from "./clientFiles";
export * from "./machine";
export * from "./machineTokens";
export * from "./fleet";
export * from "./tailscale";
export * from "./federation";
export * from "./placement";
export * from "./settingsSync";
// Where each agent keeps its sign-in, read and written for settings sync: the framework's.
export * from "@mist-weaver-framework/connections/agent-logins";
export * from "./resources";
export * from "./tailnetHelper";
export * from "./lazy";
export * from "./tailnet";
