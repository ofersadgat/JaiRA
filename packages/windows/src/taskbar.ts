import { DeviceEventEmitter } from "react-native";
import type { PushMessage, RunningWork } from "@jaira/shared/browser";
import { BADGE_SIZE, badgeBitmap } from "../../app/src/main/badgeIcon";
import { TaskbarWatch, workingCount } from "../../app/src/main/taskbarWatch";
import { host, log } from "./host";

/** The badge's pixels as `setTaskbar` takes them. */
function base64Of(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * The taskbar button of JaiRA for Windows, as Electron's window has it (`taskbarWatch.ts`): the badge —
 * how many sessions wait on the person, a failure, how many work, a finish — and the bar under it. The
 * same rules and the same drawing; Windows is told through `JairaHost.setTaskbar`.
 */
export function installTaskbar(ports: { invoke: (channel: string) => Promise<unknown>; subscribe: (listener: (message: PushMessage) => void) => void }): { connected: () => void } {
  const watch = new TaskbarWatch({
    pending: async () => {
      const [questions, approvals, gates] = await Promise.all([ports.invoke("question:pending"), ports.invoke("approval:pending"), ports.invoke("interaction:pending")]);
      return { questions, approvals, gates } as never;
    },
    working: async () => workingCount((await ports.invoke("engine:runningWork")) as RunningWork[]),
    show: (state) => {
      // Metro serves this script to a window built before it: that one has no such method, and no badge.
      if (typeof host.setTaskbar !== "function") return true;
      host.setTaskbar(state.badge === undefined ? "" : base64Of(badgeBitmap(state.badge)), BADGE_SIZE, state.description, state.progress);
      return true;
    },
    warn: (message) => log(message),
  });
  ports.subscribe((message) => {
    try {
      watch.push(message);
    } catch (e) {
      log(`taskbar: could not take '${message.type}'`, e);
    }
  });
  DeviceEventEmitter.addListener("jairaWindowFocus", (e: { focused: boolean }) => {
    if (e.focused) watch.looked();
  });
  return { connected: () => void watch.seed() };
}
