/**
 * Timing marks, for measuring the window from outside it — a benchmark driving the desktop's window
 * over the browser's debugger and JaiRA for Windows over Metro's, the same script for both
 * (`scripts/bench/`). Nothing is kept, and nothing is computed, unless a list hangs on
 * `globalThis.__jairaMarks`: each mark is then pushed to it as `[name, performance.now(), detail]`.
 *
 * What is marked is what the person waits for, in the app's own words — a thread's blocks drawn — not
 * a renderer's internals, so the same mark means the same thing on the DOM and on a native tree, in a
 * development build and a production one.
 */
export function mark(name: string, detail?: () => unknown): void {
  const list = (globalThis as { __jairaMarks?: unknown[] }).__jairaMarks;
  if (list === undefined) return;
  list.push([name, performance.now(), detail?.()]);
}
