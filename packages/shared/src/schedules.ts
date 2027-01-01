/**
 * When a schedule comes due (decision 0038): `on_event('schedule.due', { at: '09:00', days: 'mon-fri' })`,
 * `on_event('schedule.due', { every: '30m' })`. The filter IS the schedule — this reads it, says it in one
 * line, and works out the next moment. Times are this machine's own clock and time zone.
 *
 * What was missed is one run, however much of it there was: with JaiRA closed over ten `every: '30m'`
 * moments, the next start runs the last of them and says how many went by (`missed`). A time of day missed
 * by more than {@link CATCH_UP_MS} is let go — opening the app in the evening runs this morning's 09:00,
 * opening it tomorrow at 08:00 does not run today's an hour before tomorrow's.
 *
 * Pure and browser-safe: the hub waits by it, the lint and the Automations editor check with it.
 */
import { parseDuration } from "./forge";

/** How late a time of day still runs. */
export const CATCH_UP_MS = 12 * 3_600_000;
/** The shortest `every`. */
export const SHORTEST_EVERY_MS = 60_000;

const DAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const DAY_GROUPS: Readonly<Record<string, readonly number[]>> = { weekdays: [1, 2, 3, 4, 5], weekends: [0, 6], daily: [0, 1, 2, 3, 4, 5, 6] };

/** A schedule, read: an interval, or times of day (minutes past midnight) on some days. */
export type Schedule = { every: number; text: string } | { at: readonly number[]; weekdays?: ReadonlySet<number>; dates?: ReadonlySet<number>; text: string };

type Given = Readonly<Record<string, string | readonly string[] | undefined>>;

const listOf = (value: string | readonly string[] | undefined): string[] =>
  (value === undefined ? [] : typeof value === "string" ? value.split(",") : value.flatMap((one) => one.split(","))).map((one) => one.trim().toLowerCase()).filter((one) => one.length > 0);

const clock = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** `tue` or `tuesday` → 2. */
const dayOf = (word: string): number | undefined => {
  const at = DAY_NAMES.findIndex((name) => word === name || (word.length > 3 && ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][DAY_NAMES.indexOf(name)] === word));
  return at < 0 ? undefined : at;
};

/** Read a filter as a schedule, or say what is wrong with it. */
export function scheduleOf(filter: Given | undefined): Schedule | { error: string } {
  const every = listOf(filter?.["every"]);
  const at = listOf(filter?.["at"]);
  const days = listOf(filter?.["days"]);
  if (every.length === 0 && at.length === 0) return { error: "say when: every ('30m', '2h', '1d') or at ('09:00')" };
  if (every.length > 0) {
    if (at.length > 0 || days.length > 0) return { error: "every stands on its own; at and days go together" };
    if (every.length > 1) return { error: "every is one length of time" };
    const ms = parseDuration(every[0]!);
    if (ms === undefined) return { error: `every '${every[0]}' is not a length of time — write '30m', '2h' or '1d'` };
    if (ms < SHORTEST_EVERY_MS) return { error: "every is a minute or longer" };
    return { every: ms, text: `every ${every[0]}` };
  }
  const times: number[] = [];
  for (const one of at) {
    const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(one);
    if (match === null) return { error: `at '${one}' is not a time of day — write it as 09:00 or 17:30` };
    times.push(Number(match[1]) * 60 + Number(match[2]));
  }
  times.sort((a, b) => a - b);
  const said = [...new Set(times)];
  if (days.length === 0) return { at: said, text: said.map(clock).join(", ") };
  const weekdays = new Set<number>();
  const dates = new Set<number>();
  for (const one of days) {
    const group = DAY_GROUPS[one];
    const range = /^([a-z]+)\s*-\s*([a-z]+)$/.exec(one);
    const from = range === null ? undefined : dayOf(range[1]!);
    const to = range === null ? undefined : dayOf(range[2]!);
    const single = dayOf(one);
    if (group !== undefined) for (const day of group) weekdays.add(day);
    else if (from !== undefined && to !== undefined) for (let day = from; ; day = (day + 1) % 7) {
      weekdays.add(day);
      if (day === to) break;
    }
    else if (single !== undefined) weekdays.add(single);
    else if (/^\d{1,2}$/.test(one) && Number(one) >= 1 && Number(one) <= 31) dates.add(Number(one));
    else return { error: `days '${one}' is not a day — write mon, mon-fri, weekdays, weekends, or a day of the month like 1` };
  }
  return { at: said, ...(weekdays.size > 0 ? { weekdays } : {}), ...(dates.size > 0 ? { dates } : {}), text: `${said.map(clock).join(", ")} on ${days.map((day) => day.replace(/\s+/g, "")).join(", ")}` };
}

/** Whether a time-of-day schedule runs on a date: any of its days, or no days said. */
function runsOn(schedule: Extract<Schedule, { at: readonly number[] }>, date: Date): boolean {
  if (schedule.weekdays === undefined && schedule.dates === undefined) return true;
  return schedule.weekdays?.has(date.getDay()) === true || schedule.dates?.has(date.getDate()) === true;
}

/** A time-of-day schedule's moments on one day, in order. A time the clocks skip that day is the moment they skip to. */
const momentsOn = (schedule: Extract<Schedule, { at: readonly number[] }>, day: Date): number[] =>
  runsOn(schedule, day) ? schedule.at.map((m) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(m / 60), m % 60).getTime()) : [];

const dayAfter = (day: Date): Date => new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);

/** How far back a count of missed times looks, and how far ahead the next one can be (29 February). */
const FARTHEST_DAYS = 366 * 8;

/**
 * The moment a schedule runs next, having last run (or begun) at `last`: one already past is due now, and
 * stands for the `missed` ones before it.
 */
export function nextDue(schedule: Schedule, last: number, now: number): { due: number; missed: number } {
  if ("every" in schedule) {
    const passed = Math.floor((now - last) / schedule.every);
    return passed <= 1 ? { due: last + schedule.every, missed: 0 } : { due: last + passed * schedule.every, missed: passed - 1 };
  }
  let missed = 0;
  let late: number | undefined;
  let day = new Date(Math.max(last, now - FARTHEST_DAYS * 86_400_000));
  for (let i = 0; i < FARTHEST_DAYS * 2; i++, day = dayAfter(day)) {
    for (const moment of momentsOn(schedule, day)) {
      if (moment <= last) continue;
      if (moment > now) return late !== undefined && now - late <= CATCH_UP_MS ? { due: late, missed: missed - 1 } : { due: moment, missed };
      late = moment;
      missed += 1;
    }
  }
  // A day no month has (the 31st of nothing cannot be written; this is only for the compiler).
  return { due: Number.POSITIVE_INFINITY, missed };
}
