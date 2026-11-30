import { DeviceEventEmitter } from "react-native";
import type { PushMessage, QuitChoice, QuitState, RunningWork } from "@jaira/shared/browser";
import { QuitGuard } from "../../app/src/main/quitGuard";
import { nativeQuitWords } from "../../app/src/renderer/quitModel";
import { host, log } from "./host";

/**
 * Closing the window with work going, as Electron's (`quitGuard.ts`, the person 2026-11-12: "pop up a
 * dialog if there are still running workflows/sessions asking me what I want to do"): the same guard,
 * with Windows behind its options. The close is held by the native window while this guards it
 * (`JairaHost.setCloseGuard`), and each attempt arrives as `jairaCloseRequested`; the window's own
 * dialog (`QuitDialog`) is drawn from the `quit:changed` push and answers on the `quit:*` channels.
 *
 * What counts is what closing would cut (Electron's `quitStopsRemote`): the work of a server this window
 * started and stops on closing (`stopsOnClose`). Closing a window on anything else cuts nothing, and
 * goes at once.
 */
export interface QuitPorts {
  /** Whether closing this window stops the engine it is on (`settleQuit`'s answer). */
  stopsOnClose: () => boolean;
  /** The engine's running work (`engine:runningWork`). */
  runningWork: () => Promise<RunningWork[]>;
  /** A push to the window's listeners, as the engine's are. */
  push: (message: PushMessage) => void;
}

let guard: QuitGuard | undefined;

export function installQuitGuard(ports: QuitPorts): void {
  guard = new QuitGuard({
    work: async () => (ports.stopsOnClose() ? await ports.runningWork() : []),
    quit: () => host.closeWindow(),
    publish: (state) => ports.push({ type: "quit:changed", state } as PushMessage),
    canDraw: () => true,
    askNatively: async (work, signal) => {
      const words = nativeQuitWords(work);
      signal.addEventListener("abort", () => host.dismissChoice());
      const cancel = Math.max(0, words.choices.indexOf("cancel"));
      const index = await host.askChoice("JaiRA", words.message, words.detail, JSON.stringify(words.buttons), cancel);
      return words.choices[index] ?? "cancel";
    },
    focus: () => host.focusWindow(),
    log: (level, message) => log(`[${level}] ${message}`),
  });
  DeviceEventEmitter.addListener("jairaCloseRequested", () => {
    host.closeRequestSeen();
    void guard?.request();
  });
  host.setCloseGuard(true);
}

/** The `quit:*` host channels, on the guard. */
export const quitAnswers = {
  state: (): QuitState => guard?.current() ?? { phase: "idle", work: [] },
  answer: (choice: QuitChoice): Promise<QuitState> | QuitState => guard?.answer(choice) ?? { phase: "idle", work: [] },
  shown: (): void => guard?.shown(),
};
