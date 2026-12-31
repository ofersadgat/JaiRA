import { createContext } from "react";

/**
 * Whether a piece of transcript is drawn inside a note row — an adopted task's history, unfolded under
 * the line that adopted it (`SessionBands.tsx`'s `MadeRow`). A message rail inside a note is drawn as the
 * note's own is (no margin above, no floor, no padding, centred, one line, pushed to the row's end), so
 * whatever draws one asks.
 */
export const InNoteContext = createContext(false);

/**
 * The gap after a message IS its rail: the row's 22, and this much over and under it, with no other margin
 * between one message and the next (2026-12-30: "that row should effectively appear in the gutter of the
 * other two rows and only have a tiny margin/space when its visible"). At rest it is only a gap, and
 * nothing moves when the rail shows. The answer being written and a message not sent yet leave the same.
 */
export const RAIL_AIR = 2;
export const RAIL_HEIGHT = 22;
