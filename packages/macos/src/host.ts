import { host as shared, type JairaHostModule } from "../../windows/src/host";

/**
 * The window's own native module on the Mac (`macos/JaiRA-macOS/JairaHost.mm`): what macOS gives the
 * JaiRA window that React Native does not, by the names JaiRA for Windows' module answers to — so the
 * window's script (`packages/windows/src`) is the same script here, with this file laid over its own
 * `host.ts` (`metro.config.js`).
 */
export interface MacHostModule extends JairaHostModule {
  /** The folder for what lasts no longer than a session: the log (`jaira-macos.log`), a development switch. */
  tempDir(): string;
}

export const host = shared as MacHostModule;

export { log, mirrorConsole, onPipeClosed, onPipeFrame, type JairaHostModule } from "../../windows/src/host";
