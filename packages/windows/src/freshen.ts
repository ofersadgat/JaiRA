import { AppState } from "react-native";
import { log } from "./host";

/**
 * What a desktop window asks its engine to look at again (decision 0004; the repository watcher, decision
 * 0010 §2) at the two moments a poller's own cadence is wrong by construction, as Electron's main does
 * (`powerMonitor` "resume", and the window's focus after five minutes away, desktop.ts): the merge
 * requests somebody waits on (`engine:kickRemotes`) and the repositories (`engine:kickRepoWatch`).
 *
 * A machine that slept is told by the clock: a one-minute tick that comes late by more than a minute
 * slept through it. The window's focus is the app's state (`AppState`: `active` when it is in front).
 */
const AWAY = 5 * 60_000;
const TICK = 60_000;

export function installFreshening(kick: (channel: "engine:kickRemotes" | "engine:kickRepoWatch") => Promise<unknown>): void {
  const freshen = (why: string): void => {
    log(`engine: looking again (${why})`);
    void kick("engine:kickRemotes").catch(() => undefined);
    void kick("engine:kickRepoWatch").catch(() => undefined);
  };
  let last = Date.now();
  setInterval(() => {
    const now = Date.now();
    if (now - last > TICK * 2) freshen("the machine woke");
    last = now;
  }, TICK);
  let leftAt: number | undefined;
  AppState.addEventListener("change", (state) => {
    if (state !== "active") {
      leftAt ??= Date.now();
      return;
    }
    if (leftAt !== undefined && Date.now() - leftAt >= AWAY) freshen("the window is back after a while");
    leftAt = undefined;
  });
}
