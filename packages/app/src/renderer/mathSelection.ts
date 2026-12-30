/**
 * A formula in the browser's selection, shown as selected.
 *
 * A formula is outlines, and a browser paints a selection over text only: dragged across, a formula was
 * copied (its TeX stands beside the drawing, `mathSvg.tsx`) and looked passed over. So each one a selection
 * reaches is given the selection's colour behind it, and is selected whole, as one letter is.
 *
 * `user-select: all` says the latter in a word, and is not used: in Chromium a drag that starts in such an
 * element and goes UP selects nothing at all (2026-12-30).
 */

/** What marks a formula's element, in the reading and in the markdown editor alike. */
export const MATH_MARK = "data-math";

/** The formulas now shown as selected. */
let shown = new Set<HTMLElement>();
let waiting = false;
let watching = false;

/** Which of `formulas` a selection reaches. */
export function selectedMath<T>(formulas: Iterable<T>, selection: { isCollapsed: boolean; rangeCount: number; getRangeAt(i: number): { intersectsNode(node: T): boolean } } | null): Set<T> {
  const found = new Set<T>();
  if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return found;
  const range = selection.getRangeAt(0);
  for (const el of formulas) if (range.intersectsNode(el)) found.add(el);
  return found;
}

/**
 * Behind a selection and on it, in a window that is in front and in one that is not, where the page names no
 * colour of its own: Chromium's, which on Windows and Linux are fixed ones and not the system's `Highlight`.
 */
const CHROMIUM = { front: ["#3367d1", "#ffffff"], back: ["#c8c8c8", "#323232"] } as const;
const SYSTEM = { front: ["Highlight", "HighlightText"], back: ["color-mix(in srgb, Highlight 35%, transparent)", ""] } as const;

/** Paint `el` as the text round it is when selected: in the page's own colour (`::selection`), else the browser's. */
function paint(el: HTMLElement): void {
  const own = getComputedStyle(el, "::selection").backgroundColor;
  const plain = own === "" || own === "transparent" || own === "rgba(0, 0, 0, 0)";
  const agent = navigator.userAgent;
  const colours = /Chrome\//.test(agent) && /Windows|Linux/.test(agent) && !/Android/.test(agent) ? CHROMIUM : SYSTEM;
  const [behind, on] = colours[document.hasFocus() ? "front" : "back"];
  el.style.backgroundColor = plain ? behind : own;
  el.style.color = plain ? on : "";
}

function show(): void {
  waiting = false;
  const selection = document.getSelection();
  if (shown.size === 0 && (selection === null || selection.isCollapsed)) return;
  const now = selectedMath(document.querySelectorAll<HTMLElement>(`[${MATH_MARK}]`), selection as Parameters<typeof selectedMath<HTMLElement>>[1]);
  for (const el of shown) if (!now.has(el)) el.style.backgroundColor = el.style.color = "";
  for (const el of now) paint(el);
  shown = now;
}

/** Look again, once a frame at most: a drag changes the selection with every move of the pointer. */
function ask(): void {
  if (waiting) return;
  waiting = true;
  requestAnimationFrame(show);
}

/** The formula `node` is in. Not one in the markdown editor, whose selection is the editor's own. */
function mathOver(node: Node | null): Element | null {
  const el = node instanceof Element ? node : (node?.parentElement ?? null);
  const math = el?.closest(`[${MATH_MARK}]`) ?? null;
  return math === null || math.closest(".cm-editor") !== null ? null : math;
}

/** A selection that ends inside a formula takes all of it: its TeX is one thing, and half of it is nothing. */
function widen(): void {
  const selection = document.getSelection();
  if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return;
  const range = selection.getRangeAt(0);
  const [first, last] = [mathOver(range.startContainer), mathOver(range.endContainer)];
  if (first === null && last === null) return;
  // Which way it was dragged is kept, for a shift-click that carries it on.
  const back = selection.anchorNode === range.endContainer && selection.anchorOffset === range.endOffset;
  const whole = range.cloneRange();
  if (first !== null) whole.setStartBefore(first);
  if (last !== null) whole.setEndAfter(last);
  const start = [whole.startContainer, whole.startOffset] as const;
  const end = [whole.endContainer, whole.endOffset] as const;
  if (back) selection.setBaseAndExtent(...end, ...start);
  else selection.setBaseAndExtent(...start, ...end);
}

/** A click on a formula selects it, where the click is not something else's: a link's, or the end of a drag. */
function pick(e: MouseEvent): void {
  const math = e.button === 0 && !e.shiftKey ? mathOver(e.target as Node) : null;
  const selection = document.getSelection();
  if (math === null || selection === null || !selection.isCollapsed || math.closest("a, button, [role=link], [role=button]") !== null) return;
  selection.selectAllChildren(math);
  widen();
}

/** Called for every formula drawn: the first one starts the watch, and one drawn inside a selection joins it. */
export function watchMathSelection(): void {
  if (typeof document === "undefined") return;
  if (!watching) {
    watching = true;
    document.addEventListener("selectionchange", ask);
    // After the browser has settled the drag's own end. A copy widens too, for a selection made with the keyboard.
    document.addEventListener("pointerup", () => setTimeout(widen));
    document.addEventListener("copy", widen, true);
    document.addEventListener("click", pick);
    window.addEventListener("focus", ask);
    window.addEventListener("blur", ask);
  }
  ask();
}
