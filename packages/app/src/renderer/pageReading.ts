import type { BlockSpan } from "./programCalls";

/**
 * Where a reader is on a conversation's page, from where its messages and blocks stand (`top`: below the
 * view's top, negative once passed). The page says where they stand (`chat/pageMarks.tsx`), whatever draws
 * it; this says what that means.
 */

/** How far under the view's top a message's top still counts as passed under the day chip. */
const CHIP_REACH = 30;

/**
 * The day the reader is looking at: the last message's whose top has passed under the chip — none yet, the
 * first one's under it: a function of where the page stands alone, not of where it stood before.
 */
export function dayAt(messages: readonly { day: string; top: number }[]): string | null {
  let found: string | null = null;
  for (const one of messages) {
    if (one.top > CHIP_REACH) break;
    found = one.day;
  }
  return found ?? messages[0]?.day ?? null;
}

export interface PlacedSpan extends BlockSpan {
  top: number;
  height: number;
}

/**
 * The block the reader is at — following the live edge, the last on screen; else the one over the middle
 * line — and the moments the screen spans. Undefined with no blocks.
 */
export function readingAt(blocks: readonly PlacedSpan[], view: number, following: boolean): { at: BlockSpan; shown: BlockSpan | undefined } | undefined {
  let at: PlacedSpan | undefined;
  let first: PlacedSpan | undefined;
  let last: PlacedSpan | undefined;
  for (const block of blocks) {
    if (block.top <= view / 2) at = block;
    if (block.top + block.height >= 0 && block.top <= view) {
      first ??= block;
      last = block;
    }
  }
  const reading = following ? (last ?? at) : (at ?? first ?? blocks[0]);
  if (reading === undefined) return undefined;
  return { at: reading, shown: first !== undefined && last !== undefined ? { from: first.from, to: last.to } : undefined };
}
