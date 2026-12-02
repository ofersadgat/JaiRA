import { useCallback, useRef, useState, useSyncExternalStore } from "react";

/**
 * Now, for the window's clocks: one per period, read by every component that ticks at it.
 *
 * Each clock used to be a component's own `setInterval`, and every interval fires in its own task, so
 * React drew each one alone: a window with six conversations working — a ring and a clock on each row,
 * a ring on each project — drew about seven times a second while nothing else happened, and the native
 * window spent half a core on it (2026-12-01). Every reader of a clock here is told in the same task,
 * and React draws them together, once a period.
 */
interface Clock {
  now: number;
  readonly listeners: Set<() => void>;
  timer: ReturnType<typeof setInterval> | undefined;
}

const clocks = new Map<number, Clock>();

function clockOf(every: number): Clock {
  let clock = clocks.get(every);
  if (clock === undefined) {
    clock = { now: Date.now(), listeners: new Set(), timer: undefined };
    clocks.set(every, clock);
  }
  return clock;
}

function subscribe(every: number, listener: () => void): () => void {
  const clock = clockOf(every);
  clock.listeners.add(listener);
  if (clock.timer === undefined) {
    clock.timer = setInterval(() => {
      clock.now = Date.now();
      for (const one of [...clock.listeners]) one();
    }, every);
  }
  return () => {
    clock.listeners.delete(listener);
    if (clock.listeners.size === 0 && clock.timer !== undefined) {
      clearInterval(clock.timer);
      clock.timer = undefined;
    }
  };
}

/**
 * What the clock of `every` milliseconds reads. While it is not running (no one reads it yet), the
 * time to the period: the same however often it is asked within one, so the first draw and the check
 * after subscribing agree, and starting the clock draws nothing again.
 */
function readingOf(every: number): number {
  const clock = clockOf(every);
  if (clock.timer === undefined) clock.now = Math.max(clock.now, Math.floor(Date.now() / every) * every);
  return clock.now;
}

const still = (): (() => void) => () => undefined;

/**
 * Now, moving every `every` milliseconds while `every` is more than 0, together with every other reader
 * of that period; at 0, still at what it last read (the time it was first drawn, if it never ran).
 */
export function useClock(every: number): number {
  const on = every > 0;
  const [drawn] = useState(Date.now);
  const last = useRef<number | undefined>(undefined);
  const listen = useCallback((listener: () => void) => (on ? subscribe(every, listener) : still()), [on, every]);
  const read = useCallback(() => (on ? readingOf(every) : (last.current ?? drawn)), [on, every, drawn]);
  const now = useSyncExternalStore(listen, read, read);
  if (on) last.current = now;
  return now;
}
