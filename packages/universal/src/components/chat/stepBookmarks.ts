import { useCallback, useEffect, useRef, type RefObject } from "react";
import type { ScrollViewInstance } from "react-native";
import type { InstanceNode } from "@jaira/shared/browser";
import { stepBlockOf, stepOf, stepsAt } from "@jaira/ui/programCalls";
import type { TranscriptEntry } from "@jaira/ui/transcript";
import { readingAt, type PlacedSpan } from "@jaira/ui/pageReading";
import { isDesktop } from "@mist-weaver-framework/ui";
import type { PageStand } from "./pageMarks";

/** The thread's own blocks, from the top down — not those of a conversation nested in one (an agent's, under its call). */
const blocksIn = (stand: PageStand): (PlacedSpan & { light?: (() => void) | undefined })[] =>
  stand.marks.flatMap((one) => (one.span !== undefined ? [{ ...one.span, top: one.top, height: one.height, light: one.light }] : []));

/**
 * A program's thread read as its task, beside the Steps index (decision 0033 §1): a step picked there
 * takes the thread to it — the block it happened in, scrolled to the top and lit for 1.2s, as a run's
 * sheets did (`RunTranscript.tsx`) — and as the reader scrolls, the step they are at and the steps on
 * screen are told back for the index to mark (`onHere`). A step is found by time: the thread draws its
 * messages and its calls, not its states (`stepBlockOf`, `stepsAt`). Not on a
 * phone, which has no index beside the thread.
 */
export function useStepBookmarks(
  scroller: RefObject<ScrollViewInstance | null>,
  /** Where the thread's blocks stand now (`pageMarks.tsx`). */
  stand: () => PageStand | null,
  root: InstanceNode | undefined,
  entries: readonly TranscriptEntry[],
  focus: { instance: string; at: number } | undefined,
  onHere: ((instance: string | undefined, onScreen?: ReadonlySet<string>) => void) | undefined,
  letGo: () => void,
  following: () => boolean,
  /**
   * The thread is drawn from its end (`earlier.ts`): a step above what is drawn is drawn down to first
   * (`to`, which says whether it had to), and found once it is (`at`, the moment drawn down to).
   */
  reveal?: { at: number | undefined; to: (at: number) => boolean },
): { track: () => void } {
  const rootRef = useRef(root);
  rootRef.current = root;
  const hereRef = useRef(onHere);
  hereRef.current = onHere;
  const followingRef = useRef(following);
  followingRef.current = following;

  /** Which step the reader is at: following the live edge, the last on screen; else the block over the middle line. */
  const measure = useCallback((): void => {
    const here = hereRef.current;
    const page = here === undefined ? null : stand();
    if (here === undefined || page === null) return;
    const reading = readingAt(blocksIn(page), page.height, followingRef.current());
    if (reading === undefined) return;
    const seen = stepsAt(rootRef.current, reading.at.to, reading.shown);
    here(seen.current, seen.onScreen);
  }, [stand]);

  // Coalesced to a frame: a scroll fires many times per paint.
  const frame = useRef<number | null>(null);
  const track = useCallback((): void => {
    if (!isDesktop || hereRef.current === undefined || frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      measure();
    });
  }, [measure]);
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
      hereRef.current?.(undefined);
    },
    [],
  );
  useEffect(track, [track, entries, root]);

  // A pick landing. Tried again as the thread fills in — the pick can come before the thread is drawn —
  // and `served` keeps a served pick from scrolling the reader again when the next message lands.
  const served = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!isDesktop || focus === undefined || served.current === focus.at) return;
    const node = stepOf(root, focus.instance);
    if (node === undefined) return;
    // The run's root is the thread's start: all of it drawn.
    if (reveal?.to(node === root ? -Infinity : node.startedAt) === true) return;
    if (node === root) {
      served.current = focus.at;
      letGo();
      scroller.current?.scrollTo({ y: 0, animated: true });
      return;
    }
    const page = stand();
    const blocks = page === null ? [] : blocksIn(page);
    const block = blocks[stepBlockOf(blocks, node.startedAt)];
    if (page === null || block === undefined) return;
    served.current = focus.at;
    letGo();
    scroller.current?.scrollTo({ y: Math.max(0, page.scrolled + block.top - 12), animated: true });
    // Lit for 1.2s, as a run's sheet is when a bookmark lands on it.
    block.light?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.instance, focus?.at, entries, root, reveal?.at]);

  return { track };
}
