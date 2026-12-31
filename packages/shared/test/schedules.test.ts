/** When a schedule comes due (decision 0038), and reading `on_event(…)` back out of a guard's text. */
import { describe, expect, it } from "vitest";
import { CATCH_UP_MS, eventFilterProblem, isEventEnabled, nextDue, onEventCallsOf, parseWhen, scheduleOf, type Schedule } from "../src/index";

const read = (filter: Record<string, string | string[]>): Schedule => {
  const schedule = scheduleOf(filter);
  if ("error" in schedule) throw new Error(schedule.error);
  return schedule;
};
/** Local time, as a schedule reads it. 2026-12-28 is a Monday. */
const at = (day: number, time: string, month = 12, year = 2026): number => new Date(year, month - 1, day, Number(time.slice(0, 2)), Number(time.slice(3))).getTime();
const HOUR = 3_600_000;

describe("reading a schedule", () => {
  it("says each in one line, the same line however it was written", () => {
    expect(read({ every: "30m" }).text).toBe("every 30m");
    expect(read({ at: "9:00" }).text).toBe("09:00");
    expect(read({ at: ["17:30", "09:00"], days: "Mon-Fri" }).text).toBe("09:00, 17:30 on mon-fri");
    expect(read({ at: "09:00, 17:30", days: ["mon - fri"] }).text).toBe("09:00, 17:30 on mon-fri");
  });

  it("says what is wrong with what is not one", () => {
    const wrong = (filter: Record<string, string | string[]>): string | undefined => eventFilterProblem("schedule.due", filter);
    expect(wrong({})).toContain("say when");
    expect(wrong({ every: "30" })).toContain("not a length of time");
    expect(wrong({ every: "10s" })).toContain("a minute or longer");
    expect(wrong({ every: "1h", at: "09:00" })).toContain("stands on its own");
    expect(wrong({ at: "25:00" })).toContain("not a time of day");
    expect(wrong({ at: "09:00", days: "someday" })).toContain("not a day");
    expect(wrong({ days: "mon" })).toContain("say when");
    expect(wrong({ at: "09:00", days: ["weekdays", "1"] })).toBeUndefined();
  });

  it("asks a webhook's filter for its name", () => {
    expect(eventFilterProblem("webhook.received", undefined)).toContain("name the webhook");
    expect(eventFilterProblem("webhook.received", { hook: "a/b" })).toContain("one name");
    expect(eventFilterProblem("webhook.received", { hook: ["a", "b"] })).toContain("one name");
    expect(eventFilterProblem("webhook.received", { hook: "deploys" })).toBeUndefined();
    expect(eventFilterProblem("git.pushed", undefined)).toBeUndefined();
  });

  it("is on without a switch, until settings say off", () => {
    expect(isEventEnabled({ events: {} }, "schedule.due")).toBe(true);
    expect(isEventEnabled({ events: {} }, "webhook.received")).toBe(true);
    expect(isEventEnabled({ events: { "webhook.received": { enabled: false } } }, "webhook.received")).toBe(false);
    expect(isEventEnabled({ events: {} }, "task.finished")).toBe(false);
  });
});

describe("the next moment", () => {
  it("of an interval is counted from the last, with what was missed made one", () => {
    const every = read({ every: "1h" });
    const began = at(28, "10:00");
    expect(nextDue(every, began, began + 60_000)).toEqual({ due: began + HOUR, missed: 0 });
    expect(nextDue(every, began, began + HOUR)).toEqual({ due: began + HOUR, missed: 0 });
    expect(nextDue(every, began, began + 5.5 * HOUR)).toEqual({ due: began + 5 * HOUR, missed: 4 });
  });

  it("of a time of day is today's or the next day's it runs on", () => {
    const mornings = read({ at: "09:00", days: "mon-fri" });
    expect(nextDue(mornings, at(28, "08:00"), at(28, "08:00"))).toEqual({ due: at(28, "09:00"), missed: 0 });
    expect(nextDue(mornings, at(28, "09:00"), at(28, "09:00"))).toEqual({ due: at(29, "09:00"), missed: 0 });
    // Friday's done: over the weekend, to Monday — into the next year.
    expect(nextDue(mornings, at(1, "09:00", 1, 2027), at(1, "09:01", 1, 2027))).toEqual({ due: at(4, "09:00", 1, 2027), missed: 0 });
    const twice = read({ at: ["09:00", "17:30"] });
    expect(nextDue(twice, at(28, "09:00"), at(28, "12:00")).due).toBe(at(28, "17:30"));
  });

  it("missed by hours is run now, missed by longer than the catch-up is let go", () => {
    const mornings = read({ at: "09:00" });
    expect(nextDue(mornings, at(27, "09:00"), at(28, "18:00"))).toEqual({ due: at(28, "09:00"), missed: 0 });
    expect(nextDue(mornings, at(24, "09:00"), at(28, "18:00"))).toEqual({ due: at(28, "09:00"), missed: 3 });
    expect(at(29, "08:00") - at(28, "09:00")).toBeGreaterThan(CATCH_UP_MS);
    expect(nextDue(mornings, at(27, "09:00"), at(29, "08:00"))).toEqual({ due: at(29, "09:00"), missed: 1 });
  });

  it("of a day of the month skips the months without it, and a week that wraps is a week", () => {
    expect(nextDue(read({ at: "00:00", days: "31" }), at(31, "00:00", 1, 2027), at(31, "00:00", 1, 2027)).due).toBe(at(31, "00:00", 3, 2027));
    expect(nextDue(read({ at: "00:00", days: "sat-mon" }), at(28, "00:00"), at(28, "00:00")).due).toBe(at(2, "00:00", 1, 2027));
  });
});

describe("on_event as text", () => {
  it("is read out of a guard that is one, and out of a longer one", () => {
    expect(parseWhen("on_event('schedule.due', { at: ['09:00', '17:30'], days: 'mon-fri' })")).toEqual({ event: "schedule.due", filter: { at: ["09:00", "17:30"], days: "mon-fri" } });
    expect(parseWhen("x && on_event('git.pushed')")).toBeUndefined();
    expect(onEventCallsOf("x && on_event('git.pushed').payload.after === 'a' || on_event(\"webhook.received\", { hook: 'd' })")).toEqual([
      { event: "git.pushed", filter: {} },
      { event: "webhook.received", filter: { hook: "d" } },
    ]);
    expect(onEventCallsOf("on_event('git.pushed', { branch: .inputs.branch })")).toEqual([]);
  });
});
