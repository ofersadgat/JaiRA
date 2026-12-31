import { describe, expect, it } from "vitest";
import { dayAt, readingAt } from "../src/renderer/pageReading.js";

describe("the day a page stands on", () => {
  const page = [
    { day: "Mon 24 Aug", top: -900 },
    { day: "Tue 25 Aug", top: -40 },
    { day: "Today", top: 400 },
  ];
  it("is the last message's to pass under the chip", () => {
    expect(dayAt(page)).toBe("Tue 25 Aug");
    expect(dayAt(page.map((one) => ({ ...one, top: one.top - 371 })))).toBe("Today");
  });
  it("is the first message's when none has passed", () => {
    expect(dayAt(page.map((one) => ({ ...one, top: one.top + 1000 })))).toBe("Mon 24 Aug");
    expect(dayAt([])).toBeNull();
  });
});

describe("the block a reader is at", () => {
  const blocks = [
    { from: 1, to: 2, top: -500, height: 400 },
    { from: 3, to: 4, top: -100, height: 300 },
    { from: 5, to: 6, top: 200, height: 300 },
    { from: 7, to: 8, top: 500, height: 900 },
  ];
  it("is the one over the middle line, with the moments on screen", () => {
    const seen = readingAt(blocks, 800, false)!;
    expect(seen.at.from).toBe(5);
    expect(seen.shown).toEqual({ from: 3, to: 8 });
  });
  it("is the last on screen while the live edge is followed", () => {
    expect(readingAt(blocks, 800, true)!.at.from).toBe(7);
  });
  it("is the first while the thread begins under the middle, and none with no blocks", () => {
    expect(readingAt(blocks.map((b) => ({ ...b, top: b.top + 950 })), 800, false)!.at.from).toBe(1);
    expect(readingAt([], 800, false)).toBeUndefined();
  });
});
