/**
 * How large a conversation is drawn: the steps, a conversation's own (`ui.zoom`, by task id), and what a
 * key or a turn of the wheel asks for. Everything in it grows, its boxes with its text. Kept on the
 * device, as its pane widths are; 100% is not kept.
 */
import type { JairaUiState } from "@jaira/shared/browser";
import { CHAT_ZOOM_LIMIT } from "@jaira/shared/browser";

export const CHAT_ZOOMS = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const;

/** The zoom a conversation is drawn at: one of {@link CHAT_ZOOMS}, 1 where nothing was picked. */
export function chatZoomOf(ui: Pick<JairaUiState, "zoom">, taskId: string): number {
  const kept = ui.zoom?.[taskId];
  if (kept === undefined) return 1;
  // A step this version has no longer: the nearest one.
  return CHAT_ZOOMS.reduce<number>((best, z) => (Math.abs(z - kept) < Math.abs(best - kept) ? z : best), 1);
}

/** The next step up or down, or the last one again. */
export function stepChatZoom(zoom: number, by: 1 | -1): number {
  const next = by === 1 ? CHAT_ZOOMS.find((z) => z > zoom + 0.001) : [...CHAT_ZOOMS].reverse().find((z) => z < zoom - 0.001);
  return next ?? zoom;
}

/** Keep a conversation's zoom, the latest picked last: past the limit the ones longest untouched go. */
export function withChatZoom(ui: JairaUiState, taskId: string, zoom: number): JairaUiState {
  if (chatZoomOf(ui, taskId) === zoom) return ui;
  const { [taskId]: _was, ...others } = ui.zoom ?? {};
  const kept = zoom === 1 ? others : { ...others, [taskId]: zoom };
  const entries = Object.entries(kept);
  const { zoom: _all, ...rest } = ui;
  return entries.length === 0 ? rest : { ...rest, zoom: Object.fromEntries(entries.slice(-CHAT_ZOOM_LIMIT)) };
}

export function chatZoomText(zoom: number): string {
  return `${Math.round(zoom * 100)}%`;
}

export type ZoomAsk = 1 | -1 | "reset";

/** What a key asks of the zoom: Ctrl (or ⌘) with +, − or 0, on the row of digits or the number pad. */
export function zoomAskOf(key: { key: string; code?: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): ZoomAsk | undefined {
  if (!(key.ctrlKey || key.metaKey) || key.altKey) return undefined;
  if (key.key === "+" || key.key === "=" || key.code === "Equal" || key.code === "NumpadAdd") return 1;
  if (key.key === "-" || key.key === "_" || key.code === "Minus" || key.code === "NumpadSubtract") return -1;
  if (key.key === "0" || key.code === "Digit0" || key.code === "Numpad0") return "reset";
  return undefined;
}

/** A wheel's turn as steps: a notch is one; a trackpad's pinch, many small turns, adds up to one. */
export function wheelSteps(): (deltaY: number, at: number) => 1 | -1 | 0 {
  let sum = 0;
  let last = 0;
  return (deltaY, at) => {
    if (at - last > 400 || Math.sign(deltaY) !== Math.sign(sum)) sum = 0;
    last = at;
    sum += deltaY;
    if (Math.abs(sum) < 30) return 0;
    const by = sum < 0 ? 1 : -1;
    sum = 0;
    return by;
  };
}
