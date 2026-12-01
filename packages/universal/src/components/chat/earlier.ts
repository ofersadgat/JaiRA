import { createContext } from "react";

/**
 * A conversation's page draws its thread from the end (the person, 2026-11-30: "the scroll bar should
 * contain just the contents that was loaded. then, when the user scrolls up to the top, there should be
 * a placeholder 'load more' button which disappears when it comes into view and then more elements are
 * loaded above"). The thread (`Transcript` with `deferFar`) draws its last {@link FIRST_BLOCKS} blocks
 * and a "Load earlier" mark over them; the mark coming near the view draws {@link MORE_BLOCKS} more above.
 * Nothing above the mark is drawn, measured or stood in for: the scroll is what is drawn.
 *
 * What it replaced: every block drawn as a box of a guessed height, swapped for the block as it came
 * near (`Virtual`'s `lazy`). The scroll stood for the whole conversation, and on Windows a long one
 * mounted all of it — 777 blocks, 31,000 views and a 12-second first draw (2026-11-30).
 *
 * The page's half (`AgentPage`), handed to the thread on it.
 */
export interface Earlier {
  /** What the page is of: another page draws from its end again. */
  page: string;
  /**
   * Blocks are about to be drawn above what shows: what shows stays where it stands. `anchor` is a
   * mark drawn in a block already there (a host view: an element on web), which stays drawn as the
   * blocks above it come — how far it moves down the page is how far the page scrolls with it.
   */
  keep: (anchor: unknown) => void;
  /** A moment the page was asked to go to (a step picked in the Steps index): drawn down from the block it happened in. */
  revealAt: number | undefined;
}

export const EarlierContext = createContext<Earlier | null>(null);

/** The blocks at a thread's end drawn when it opens: enough to fill the view. */
export const FIRST_BLOCKS = 10;
/** The blocks drawn above at a time, as the "Load earlier" mark comes near. */
export const MORE_BLOCKS = 10;
/** How long after `keep`, or after the last growth it answered, the page's growth may be the drawing above's doing. */
export const KEEP_WINDOW = 3000;

/**
 * Where a thread drawn from its end starts: the block chosen, found again by its time (`at`) — the
 * thread grows below it, and may fill in above it (a conversation arrives in parts: its first draw on
 * Windows held one message with no time, and the 776 blocks before it came after, 2026-11-30), and
 * neither moves what the reader has in front of them. With no time to find it by, it is as many blocks
 * from the end as it was (`fromEnd`). The thread is read here as its blocks' start times
 * (`startOfBlock`), `undefined` for a block with none.
 */
export interface Start {
  page: string;
  fromEnd: number;
  at: number | undefined;
  /** The blocks with no time between the one chosen and the one `at` is the time of: drawn with it. */
  untimed: number;
}

/** Where a thread of `starts` opens on `page`: its last {@link FIRST_BLOCKS}. */
export function opening(starts: readonly (number | undefined)[], page: string): Start {
  return startAt(starts, Math.max(0, starts.length - FIRST_BLOCKS), page);
}

/** {@link MORE_BLOCKS} above `from`. */
export function earlierThan(starts: readonly (number | undefined)[], from: number, page: string): Start {
  return startAt(starts, Math.max(0, from - MORE_BLOCKS), page);
}

function startAt(starts: readonly (number | undefined)[], index: number, page: string): Start {
  // The first block at or after `index` that has a time.
  let timed = index;
  while (timed < starts.length && starts[timed] === undefined) timed++;
  return { page, fromEnd: starts.length - index, at: starts[timed], untimed: timed - index };
}

/**
 * The first block drawn: where `start` is in the thread as it is now, never fewer than the last
 * {@link FIRST_BLOCKS} (a cut that shrank the thread), and down from the block `revealAt` happened in.
 */
export function firstDrawn(starts: readonly (number | undefined)[], start: Start, revealAt?: number): number {
  const at = start.at;
  let found = at === undefined ? -1 : starts.findIndex((began) => (began ?? -Infinity) >= at);
  // The time was the first one at or after the block chosen: the blocks with none just above it, down to
  // that one, were chosen too.
  for (let back = start.untimed; back > 0 && found > 0 && starts[found - 1] === undefined; back--) found--;
  let from = Math.min(found === -1 ? Math.max(0, starts.length - start.fromEnd) : found, Math.max(0, starts.length - FIRST_BLOCKS));
  if (revealAt !== undefined) from = Math.min(from, blockAt(starts, revealAt));
  return from;
}

/** The block a moment happened in: the last that started at or before it (the first, for one before them all). */
function blockAt(starts: readonly (number | undefined)[], at: number): number {
  let found = 0;
  starts.forEach((began, i) => {
    if (began !== undefined && began <= at) found = i;
  });
  return found;
}
