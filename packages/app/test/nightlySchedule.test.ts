/**
 * Which night a scheduled nightly belongs to (scripts/release/plan.mjs): one a night, the night starting
 * at 2am in Los Angeles, whatever hour GitHub's late schedule arrives (2026-12-04: requiring 2am itself
 * skipped every night for a week).
 */
import { describe, expect, it } from "vitest";
// @ts-expect-error -- plain ESM script with no declarations
import { hourIn, nightOf } from "../../../scripts/release/versions.mjs";

const LA = "America/Los_Angeles";
const night = (utc: string): string => nightOf(new Date(utc), LA, 2);

describe("the night a scheduled nightly belongs to", () => {
  it("starts at 2am there, in winter and in summer", () => {
    // PST is UTC-8: 2am is 10:00 UTC.
    expect(night("2026-12-04T09:59:00Z")).toBe("2026-12-03");
    expect(night("2026-12-04T10:00:00Z")).toBe("2026-12-04");
    // PDT is UTC-7: 2am is 09:00 UTC.
    expect(night("2026-07-04T08:59:00Z")).toBe("2026-07-03");
    expect(night("2026-07-04T09:00:00Z")).toBe("2026-07-04");
  });

  it("holds a late schedule's run to the night it was due, so the run still builds", () => {
    // The runs GitHub made of the 09:07/10:07 UTC schedule (2026-12-02 to 12-04), 6 to 15 hours late.
    expect(night("2026-12-02T06:47:53Z")).toBe("2026-12-01");
    expect(night("2026-12-03T11:23:17Z")).toBe("2026-12-03");
    expect(night("2026-12-04T17:53:39Z")).toBe("2026-12-04");
    expect(hourIn(LA, new Date("2026-12-04T17:53:39Z"))).toBe(9);
  });

  it("puts a nightly made by hand in the evening in that day's night", () => {
    expect(night("2026-11-28T00:50:09Z")).toBe("2026-11-27");
    expect(night("2026-12-05T07:00:00Z")).toBe("2026-12-04");
  });

  it("crosses a month and a year", () => {
    expect(night("2027-01-01T09:00:00Z")).toBe("2026-12-31");
    expect(night("2026-03-01T09:00:00Z")).toBe("2026-02-28");
  });
});
