import { useEffect, useRef, useSyncExternalStore } from "react";
import type { GestureResponderEvent } from "react-native";
import { isWeb } from "@tamagui/core";
import { isDesktop, onWindowKey, onWindowPointer, setPressWasLift, trackPointer } from "@mist-weaver-framework/ui";
import type { PanelEntry } from "@jaira/ui/panelStack";
import { dropZonesOf, zoneAt, type DropZone, type Place, type ZoneRect } from "@jaira/ui/splitModel";

/**
 * Dragging something to a place (decision 0025, boards 08 and 09): an artifact by its card's title bar,
 * a conversation or a task by its row in the sidebar. On a desktop only — a phone has no split, and
 * its press is its drag. Heard as the board's card drag is (`Lift`): in a browser by the element's pointer
 * events, in JaiRA for Windows by the press as it begins and the window's own pointer from there
 * (`trackPointer`), which hands a mouse drag's moves to no view. A press that moves
 * 6px is a drag (less is still the press it was), the drop zones stand over the room while it goes on
 * (`DropZones.tsx`, which also does what a drop asks), and the click a drag ends in is swallowed, so a
 * row dropped is not also a row pressed.
 */

/** A drag going on: what is dragged, what it is called, where the pointer is, and the zones it can land in. */
export interface PlaceDragState {
  entry: PanelEntry;
  label: string;
  /** `place`: an artifact, to any of the three places; `pane`: a sidebar row, onto a pane's path (board 09). */
  kind: DragKind;
  x: number;
  y: number;
  zones: DropZone[];
}

let current: PlaceDragState | null = null;
const listeners = new Set<() => void>();
const set = (next: PlaceDragState | null): void => {
  current = next;
  for (const on of listeners) on();
};
const subscribe = (on: () => void): (() => void) => {
  listeners.add(on);
  return () => void listeners.delete(on);
};

/** The drag going on, read as it moves. */
export function usePlaceDrag(): PlaceDragState | null {
  return useSyncExternalStore(subscribe, () => current, () => current);
}

export type DragKind = "place" | "pane";

/** What a drop does: `DropZones` sets it while it is drawn. */
let dropper: ((place: Place, entry: PanelEntry, kind: DragKind) => void) | null = null;
export function setDropper(next: ((place: Place, entry: PanelEntry, kind: DragKind) => void) | null): void {
  dropper = next;
}

type Host = { getBoundingClientRect?: () => { left: number; top: number; width: number; height: number } };
const standing = new Map<Place, Host>();

/**
 * The box a place stands in (each `Pane`, by its place, and `PanelColumn` while it is open), for a drag
 * to find it: the ref for its view. `undefined` is a box no place stands in now.
 */
export function usePlaceBox(place: Place | undefined): (node: unknown) => void {
  const node = useRef<Host | null>(null);
  useEffect(() => {
    const here = node.current;
    if (place === undefined || here === null) return undefined;
    standing.set(place, here);
    return () => {
      if (standing.get(place) === here) standing.delete(place);
    };
  }, [place]);
  return useRef((next: unknown) => void (node.current = next as Host | null)).current;
}

/** Where the panes and the panel stand now. */
function placeRects(): { main?: ZoneRect; split?: ZoneRect; panel?: ZoneRect } {
  const out: { main?: ZoneRect; split?: ZoneRect; panel?: ZoneRect } = {};
  for (const [place, el] of standing) {
    const r = el.getBoundingClientRect?.();
    if (r === undefined) continue;
    if (r.width > 0 && r.height > 0) out[place] = { left: r.left, top: r.top, width: r.width, height: r.height };
  }
  return out;
}

const MOVED = 6;

/**
 * Whether the press going on — or the last one — became a drag. A row's long press opens its menu; one
 * the person dragged away is not a long press, and the row's own press never hears it let go (the
 * release lands on the drag's sheet), so the row asks here before it opens anything.
 */
let spent = false;
export function pressWasDrag(): boolean {
  return spent;
}

/** What a press here would drag. */
export interface Picked {
  entry: PanelEntry;
  label: string;
  kind: DragKind;
}

/** A press that may become a drag, from where it began: told of each move, the release, and Escape. */
function follow(picked: Picked, x0: number, y0: number): { move: (x: number, y: number) => boolean; up: (x: number, y: number) => boolean; end: () => void } {
  let zones: DropZone[] | null = null;
  let over = false;
  const end = (): void => {
    over = true;
    if (current !== null) set(null);
  };
  return {
    end,
    move: (x, y) => {
      if (over) return false;
      if (zones === null) {
        if (Math.abs(x - x0) < MOVED && Math.abs(y - y0) < MOVED) return false;
        zones = dropZonesOf(placeRects(), picked.kind === "pane");
        // From here a sheet over the window takes the pointer (`DropZones`): a page in its frame under
        // it would otherwise take the moves and the release, and the drag would never hear it let go.
        if (zones.length === 0) {
          end();
          return false;
        }
        spent = true;
        setPressWasLift(true);
      }
      set({ ...picked, x, y, zones });
      return true;
    },
    up: (x, y) => {
      if (over) return false;
      const dragged = zones !== null;
      const zone = zones === null ? undefined : zoneAt(zones, x, y);
      end();
      if (zone !== undefined) dropper?.(zone.place, picked.entry, picked.kind);
      return dragged;
    },
  };
}

/** The mouse in a browser: a finger scrolls what it is on, a mouse or a pen drags. */
function onPointerDown(down: PointerEvent, pick: () => Picked | null, buttons: boolean): void {
  if (down.button !== 0 || down.pointerType === "touch" || !(down.target instanceof Element)) return;
  spent = false;
  if (buttons && down.target.closest("button, [role='button'], [role='group']") !== null) return;
  const picked = pick();
  if (picked === null) return;
  const drag = follow(picked, down.clientX, down.clientY);
  const move = (e: PointerEvent): void => {
    if (drag.move(e.clientX, e.clientY)) e.preventDefault();
  };
  const up = (e: PointerEvent): void => {
    const dragged = drag.up(e.clientX, e.clientY);
    stop();
    if (!dragged) return;
    // The click this press ends in is the drag's, not the row's or the card's.
    const swallow = (click: Event): void => {
      click.stopPropagation();
      click.preventDefault();
    };
    window.addEventListener("click", swallow, true);
    setTimeout(() => window.removeEventListener("click", swallow, true), 0);
  };
  const key = (e: KeyboardEvent): void => {
    if (e.key !== "Escape") return;
    drag.end();
    stop();
  };
  const stop = (): void => {
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", up, true);
    window.removeEventListener("keydown", key, true);
  };
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("keydown", key, true);
}

/** The mouse in JaiRA for Windows: the window's module follows it until the button comes up. */
function onPressBegan(e: GestureResponderEvent, pick: () => Picked | null): false {
  spent = false;
  setPressWasLift(false);
  const picked = pick();
  // Heard, not taken: the press of what was pressed goes on.
  if (picked === null) return false;
  const drag = follow(picked, e.nativeEvent.pageX, e.nativeEvent.pageY);
  const stop = (): void => {
    offPointer();
    offKey();
  };
  const offPointer = onWindowPointer((kind, x, y) => {
    if (kind === "move") return void drag.move(x, y);
    drag.up(x, y);
    stop();
  });
  const offKey = onWindowKey((key) => {
    if (key.key !== "Escape") return;
    drag.end();
    stop();
  });
  trackPointer();
  return false;
}

/**
 * What makes a box a place to drag from, spread on it. `pick` says what a press on it would drag, null
 * where nothing is; `buttons` where the buttons on it keep their press (an artifact's title bar) — a
 * sidebar row is one button, and is dragged by it. Nothing on a phone.
 */
export function dragProps(pick: (() => Picked | null) | undefined, buttons = false): Record<string, unknown> {
  if (!isDesktop || pick === undefined) return {};
  if (isWeb) return { onPointerDown: (e: { nativeEvent?: unknown }) => onPointerDown((e.nativeEvent ?? e) as PointerEvent, pick, buttons) };
  // Asked on the way down, before what is in it — or on the way up, where a button in it took the press first.
  return { [buttons ? "onStartShouldSetResponder" : "onStartShouldSetResponderCapture"]: (e: GestureResponderEvent) => onPressBegan(e, pick) };
}
