import { describe, expect, it } from "vitest";
import { FIRST_BLOCKS, MORE_BLOCKS, earlierThan, firstDrawn, opening } from "../src/components/chat/earlier";

/** A thread of `n` blocks, the i-th starting at 1000 + i. */
const thread = (n: number, from = 0): number[] => Array.from({ length: n }, (_, i) => 1000 + from + i);

describe("a thread drawn from its end", () => {
  it("opens at its last blocks", () => {
    const starts = thread(100);
    expect(firstDrawn(starts, opening(starts, "p"))).toBe(100 - FIRST_BLOCKS);
  });

  it("draws all of a thread shorter than what it opens with", () => {
    const starts = thread(4);
    expect(firstDrawn(starts, opening(starts, "p"))).toBe(0);
  });

  it("keeps its start as the thread grows below", () => {
    const start = opening(thread(100), "p");
    expect(firstDrawn(thread(130), start)).toBe(100 - FIRST_BLOCKS);
  });

  it("keeps its start as the thread fills in above — a conversation that arrives in parts", () => {
    // Opened on the last 4 blocks only, then the 96 before them arrive: its last blocks, not all 100.
    const start = opening(thread(4, 96), "p");
    expect(firstDrawn(thread(100), start)).toBe(100 - FIRST_BLOCKS);  });

  it("opened on a block with no time, keeps to the end as the thread fills in above", () => {
    // Its first draw held one message with no time; the 776 blocks before it came after (2026-11-30).
    const start = opening([undefined], "p");
    const filled = [...thread(776), undefined];
    expect(firstDrawn(filled, start)).toBe(777 - FIRST_BLOCKS);
    // And loads more above from there.
    expect(firstDrawn(filled, earlierThan(filled, 777 - FIRST_BLOCKS, "p"))).toBe(777 - FIRST_BLOCKS - MORE_BLOCKS);
  });

  it("draws more above, a page at a time, down to the first", () => {
    const starts = thread(25);
    let start = opening(starts, "p");
    let from = firstDrawn(starts, start);
    expect(from).toBe(15);
    start = earlierThan(starts, from, "p");
    from = firstDrawn(starts, start);
    expect(from).toBe(15 - MORE_BLOCKS);
    start = earlierThan(starts, from, "p");
    expect(firstDrawn(starts, start)).toBe(0);
  });

  it("draws at least its last blocks after a cut shrinks it", () => {
    const start = opening(thread(100), "p");
    expect(firstDrawn(thread(50), start)).toBe(50 - FIRST_BLOCKS);
  });

  it("finds its start past blocks with no time", () => {
    const starts: (number | undefined)[] = thread(30);
    starts[20] = undefined;
    const start = opening(starts, "p");
    expect(start.at).toBe(1021);
    expect(firstDrawn(starts, start)).toBe(20);
    // Grown below by 5, it is found again by the next block's time, with the untimed one above it.
    expect(firstDrawn([...starts, ...thread(5, 30)], start)).toBe(20);
  });

  it("loads more above past a run of blocks with no time", () => {
    // Blocks 10–19 have no time: loading above 20 must not land back on 20.
    const starts: (number | undefined)[] = thread(30).map((at, i) => (i >= 10 && i < 20 ? undefined : at));
    expect(firstDrawn(starts, opening(starts, "p"))).toBe(20);
    const next = firstDrawn(starts, earlierThan(starts, 20, "p"));
    expect(next).toBe(10);
  });

  it("loads a page at a time through a long run of blocks with no time", () => {
    // Blocks 5–39 have no time: a load above 40 draws 10 of them, not all 35.
    const starts: (number | undefined)[] = thread(50).map((at, i) => (i >= 5 && i < 40 ? undefined : at));
    expect(firstDrawn(starts, earlierThan(starts, 40, "p"))).toBe(30);
  });

  it("draws down from the block a moment it was sent to happened in", () => {
    const starts = thread(100);
    const start = opening(starts, "p");
    expect(firstDrawn(starts, start, 1040.5)).toBe(40);
    expect(firstDrawn(starts, start, -Infinity)).toBe(0);
    // A moment already drawn changes nothing.
    expect(firstDrawn(starts, start, 1095)).toBe(100 - FIRST_BLOCKS);
  });
});
