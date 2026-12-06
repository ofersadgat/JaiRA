/**
 * The screen's layout, per project (the person, 2026-12-06: "the screen layout is specific per project.
 * switching projects should switch to the layout that that project had before").
 *
 * The layout is held in several places: the store holds the room (Tasks, Chat, Files), the open
 * conversation and the selection; the shell holds the split's panes (`viewState.ts`' `splitView`), the
 * side panel's stacks (`panelHost.ts`' `usePanelStacks`) and an artifact drawn over the main view. Each
 * of the shell's registers itself here as a PART: how to read it as it stands, and how to put it back.
 * The store keeps its own fields itself, because it puts them back in the same patch that moves the
 * address — a room drawn for a moment with the new project and the old layout moves its panes as
 * anything else moving would (`roomMoved`).
 *
 * Kept for the window's life, not on disk: the split itself is not kept across a reload either.
 */
import type { AppState, ChatState, View } from "./store";
import { chatOnArriving, type ArrivalPick } from "./chatArrival";

/** The rooms that stand the panes and the side panel: the ones a project's layout is about. */
const PANED: readonly View[] = ["tasks", "chat", "files"];

/** The store's half of a project's layout: the room, the open conversation and the selection. */
export interface StoreLayout {
  view: View;
  chat: Pick<ChatState, "taskId" | "project" | "walkedInto" | "walkedChain">;
  selected: string | null;
  selectedProject: string | null;
}

export function storeLayoutOf(state: Pick<AppState, "view" | "chat" | "selected" | "selectedProject">): StoreLayout {
  const { taskId, project, walkedInto, walkedChain } = state.chat;
  const chat = { taskId, project, ...(walkedInto !== undefined ? { walkedInto } : {}), ...(walkedChain !== undefined ? { walkedChain } : {}) };
  return { view: state.view, chat, selected: state.selected, selectedProject: state.selectedProject };
}

/**
 * The store's fields as the window arrives at a project: as `back`, how it was left there — its room
 * (only from one room with panes to another: a window in Settings stays in Settings), its conversation
 * (on screen by arriving, so held unseen as `chatOnArriving`'s pick is), the run or subagent walked into
 * in it, and its selection. Never left
 * there: the Chat room's `pick`, else a new conversation, as before; the selection is not touched.
 */
export function arrivedAt(
  state: Pick<AppState, "view" | "chat">,
  back: StoreLayout | undefined,
  pick: ArrivalPick | undefined,
): { view: View; chat: ChatState; select?: { taskId: string | null; project: string | undefined } } {
  if (back === undefined) {
    return { view: state.view, chat: chatOnArriving(state.chat, pick), ...(pick !== undefined ? { select: { taskId: pick.taskId, project: pick.project ?? undefined } } : {}) };
  }
  const view = PANED.includes(back.view) && PANED.includes(state.view) ? back.view : state.view;
  const opened = back.chat.taskId;
  const chat: ChatState = { ...chatOnArriving(state.chat), ...back.chat, ...(opened !== null && view === "chat" ? { unseenHold: opened } : {}) };
  const select = view === "chat" && opened !== null ? { taskId: opened, project: back.chat.project ?? undefined } : { taskId: back.selected, project: back.selectedProject ?? undefined };
  return { view, chat, select };
}

/** One part of the layout: read as it stands, and put back — `undefined` for a project never left. */
export interface LayoutPart {
  save: () => unknown;
  restore: (saved: unknown) => void;
}

const parts = new Map<string, LayoutPart>();
/** Each project's parts as they stood when it was left, by the project's key (the root is ""). */
const kept = new Map<string, Map<string, unknown>>();
/** The store's half, the same way. */
const keptStore = new Map<string, StoreLayout>();

const keyOf = (project: string | null): string => project ?? "";

/**
 * The window moves from the project it stands on to `to`: everything about the one left is kept, and
 * what was kept about `to` (undefined: never left) is handed back for the store to put back in the same
 * patch that moves the address. The shell's parts are put back by {@link restoreLayoutOf}, after it.
 */
export function leaveFor(state: Pick<AppState, "at" | "view" | "chat" | "selected" | "selectedProject">, to: string | null): StoreLayout | undefined {
  keptStore.set(keyOf(state.at), storeLayoutOf(state));
  keepLayoutOf(state.at);
  return keptStore.get(keyOf(to));
}

/** A part of the layout, kept per project while it is registered. The returned function unregisters it. */
export function registerLayoutPart(name: string, part: LayoutPart): () => void {
  parts.set(name, part);
  return () => {
    if (parts.get(name) === part) parts.delete(name);
  };
}

/** The window is leaving `project`: each part as it stands is kept for it. */
export function keepLayoutOf(project: string | null): void {
  // A part not drawn now (the side panel, while Settings is open) keeps what it was left as before.
  const saved = new Map<string, unknown>(kept.get(keyOf(project)));
  for (const [name, part] of parts) saved.set(name, part.save());
  kept.set(keyOf(project), saved);
}

/** The window arrives at `project`: each part goes back to how it stood there, or to its own start. */
export function restoreLayoutOf(project: string | null): void {
  const saved = kept.get(keyOf(project));
  for (const [name, part] of parts) part.restore(saved?.get(name));
}

/** For tests: forget every project's layout and every part. */
export function resetLayouts(): void {
  parts.clear();
  kept.clear();
  keptStore.clear();
}
