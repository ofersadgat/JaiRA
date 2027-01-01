/**
 * A formula's drawing, for whatever draws it: `mathSvg.tsx` in a browser, the universal tree's
 * `MathShape.tsx` on a phone and in JaiRA for Windows. The typesetter behind it is large, so it is loaded
 * by the first formula there is ({@link useTypesetter}); until it is here a formula is its source.
 */
import { useSyncExternalStore } from "react";
import { loadTypesetter } from "./mathLoad";

/** An outline, in thousandths of an em, y down, 0 at the baseline. `color` only where TeX asked for one. */
export interface MathPath {
  d: string;
  color?: string;
}
/** Letters the math font has none of, set in the page's. `size` and place as {@link MathPath}. */
export interface MathText {
  text: string;
  x: number;
  y: number;
  size: number;
  color?: string;
}
/** A formula, typeset. The box is in em of the MATH's size, which is {@link MATH_SCALE} of the text's. */
export interface MathDrawing {
  width: number;
  /** How far it stands above the baseline, and hangs below it. */
  ascent: number;
  depth: number;
  paths: readonly MathPath[];
  texts: readonly MathText[];
}
export type Typeset = (tex: string, display: boolean) => MathDrawing;

/**
 * The math's size against the text it stands in. Its letters are Computer Modern's, whose x is 0.431 em
 * tall where DM Sans' is 0.508: set at one size it reads as smaller print. This is short of evening the two
 * (1.18), where its capitals and digits begin to stand over the words'.
 */
export const MATH_SCALE = 1.15;

/** What a formula is on the clipboard: its source, and a ``` ```math ``` fence's, which is bare TeX, between `$$`s. */
export const copiedMath = (tex: string, source: string): string => (source === tex ? `$$\n${tex}\n$$` : source);

/**
 * What a view in a selectable text is copied as, in JaiRA for Windows (the framework's patch to its
 * `ParagraphComponentView`), where it is selected whole as one letter is. Its `nativeID`, which nothing reads
 * out: as an accessibility value, a formula would be read twice.
 */
export function copiedAs(tex: string, source: string): string {
  return `copy:${copiedMath(tex, source)}`;
}

/** The drawing's `viewBox`. */
export const viewBoxOf = ({ width, ascent, depth }: MathDrawing): string => `0 ${-ascent * 1000} ${width * 1000} ${(ascent + depth) * 1000}`;

// --- the typesetter, once it is here ----------------------------------------------------------------

let typesetter: Typeset | undefined;
let loading = false;
const waiting = new Set<() => void>();

/** The typesetter has come: every formula waiting for it is drawn again. */
export function holdTypesetter(typeset: Typeset): void {
  typesetter = typeset;
  for (const tell of waiting) tell();
}

function begin(): void {
  if (loading || typesetter !== undefined) return;
  loading = true;
  loadTypesetter(holdTypesetter);
}

const never = (): (() => void) => () => {};
const listen = (tell: () => void): (() => void) => {
  waiting.add(tell);
  begin();
  // It may have arrived within that call.
  if (typesetter !== undefined) tell();
  return () => waiting.delete(tell);
};
const current = (): Typeset | undefined => typesetter;

/** The same outside React (the markdown editor): whether it is here, and word of when it comes. */
export const typesetterHere = (): boolean => typesetter !== undefined;
export const whenTypesetter = listen;

/** Whether the typesetter is here, asking for it if not. `wanted` false asks for nothing (no math to draw). */
export function useTypesetter(wanted = true): boolean {
  return useSyncExternalStore(wanted ? listen : never, current, current) !== undefined;
}

/** Drawings already made: a transcript is drawn again far more often than its formulas change. */
const KEPT = new Map<string, MathDrawing | null>();
const KEEP = 500;

/** A formula's drawing: `null` where its TeX cannot be read, `undefined` while the typesetter is not here. */
export function drawingOf(tex: string, display: boolean): MathDrawing | null | undefined {
  if (typesetter === undefined) return undefined;
  const key = `${display ? "d" : "i"}${tex}`;
  const kept = KEPT.get(key);
  if (kept !== undefined) return kept;
  let made: MathDrawing | null;
  try {
    made = typesetter(tex, display);
  } catch {
    made = null;
  }
  if (KEPT.size >= KEEP) KEPT.delete(KEPT.keys().next().value!);
  KEPT.set(key, made);
  return made;
}
