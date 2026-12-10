import { useEffect, useRef } from "react";
import { DeviceEventEmitter, Dimensions, NativeModules, TextInput, TurboModuleRegistry } from "react-native";

/**
 * `desktop.ts` in JaiRA for Windows (react-native-windows): the same desktop props, in React Native for
 * Windows' own words — `tooltip` for a title, `onMouseEnter`/`onMouseLeave` (which it raises on a
 * view), a right-click as a pointer's second button, and `cursor` (a style it draws).
 */
export const isDesktop = true;

export function tip(title: string | undefined | null): Record<string, unknown> {
  return title !== undefined && title !== null && title !== "" ? { tooltip: title } : {};
}

export function hoverProps(enter: () => void, leave: () => void): Record<string, unknown> {
  return { onMouseEnter: enter, onMouseLeave: leave };
}

export interface MenuClick {
  clientX: number;
  clientY: number;
  preventDefault(): void;
  stopPropagation(): void;
  nativeEvent: unknown;
}

type PointerUp = {
  nativeEvent: { button?: number; clientX?: number; clientY?: number; pageX?: number; pageY?: number };
  stopPropagation?: () => void;
  preventDefault?: () => void;
};

/** Claimed right-clicks: a row inside a row claims one first, and the outer row then stands down, as `defaultPrevented` says on web. */
const claimed = new WeakSet<object>();

/**
 * A right-click, carried to the pressable that takes it (`useMenuPress`): React Native for Windows
 * gives a pointer's buttons only to an RN `Pressable`'s own pointer events (a Tamagui view hands on a
 * responder's touch instead), and presses a `Pressable` with any button.
 */
export const MENU_PROP = "jairaContextMenu";

export function contextMenuProps(handler: (e: MenuClick) => void): Record<string, unknown> {
  return { [MENU_PROP]: handler };
}

/** The press only for the left button, and the menu (`contextMenuProps`'s) on a right-button release. */
export function useMenuPress<E>(onPress: ((e: E) => void) | undefined, menu: Record<string, unknown>): Record<string, unknown> {
  const button = useRef(0);
  const handler = menu[MENU_PROP] as ((e: MenuClick) => void) | undefined;
  return {
    onPointerDown: (e: PointerUp) => {
      button.current = e.nativeEvent.button ?? 0;
    },
    onPointerUp: (e: PointerUp) => {
      if (e.nativeEvent.button !== 2 || handler === undefined || claimed.has(e.nativeEvent)) return;
      handler({
        clientX: e.nativeEvent.clientX ?? e.nativeEvent.pageX ?? 0,
        clientY: e.nativeEvent.clientY ?? e.nativeEvent.pageY ?? 0,
        preventDefault: () => void claimed.add(e.nativeEvent),
        stopPropagation: () => {
          claimed.add(e.nativeEvent);
          e.stopPropagation?.();
        },
        nativeEvent: e.nativeEvent,
      });
    },
    ...(onPress !== undefined
      ? {
          onPress: (e: E) => {
            // A right or middle button is not a press (it was the menu, or nothing).
            if (button.current !== 0) return;
            onPress(e);
          },
        }
      : {}),
  };
}

/** Enter without Shift ends the editing (`onSubmitEditing`), and Shift+Enter is a newline: RNW's `submitKeyEvents`. */
export function enterSubmits(onEnter: () => void): Record<string, unknown> {
  return { submitKeyEvents: [{ code: "Enter", shiftKey: false }], onSubmitEditing: () => onEnter() };
}

export const enterByKeyHandler = false;

type NativeKey = {
  nativeEvent: { key?: string; code?: string; shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean; repeat?: boolean };
  preventDefault?: () => void;
  stopPropagation?: () => void;
  isDefaultPrevented?: () => boolean;
};

/** A DOM-shaped key event over RNW's: `key`, the modifiers, and the claim methods of the original. */
export function keyHandler<E>(handler: (event: E) => void): (event: E) => void {
  return (event: E) => {
    const e = event as unknown as NativeKey;
    let prevented = false;
    const lifted = {
      key: e.nativeEvent.key ?? "",
      code: e.nativeEvent.code ?? "",
      shiftKey: e.nativeEvent.shiftKey === true,
      ctrlKey: e.nativeEvent.ctrlKey === true,
      altKey: e.nativeEvent.altKey === true,
      metaKey: e.nativeEvent.metaKey === true,
      repeat: e.nativeEvent.repeat === true,
      isComposing: false,
      nativeEvent: e.nativeEvent,
      get defaultPrevented() {
        return prevented || e.isDefaultPrevented?.() === true;
      },
      preventDefault: () => {
        prevented = true;
        e.preventDefault?.();
      },
      stopPropagation: () => e.stopPropagation?.(),
    };
    handler(lifted as unknown as E);
  };
}

export interface PickedFile {
  name: string;
  size: number;
  type: string;
  text?: string;
}

const host = (TurboModuleRegistry.get("JairaHost") ?? NativeModules["JairaHost"]) as { openFilesDialog?: (maxText: number) => Promise<string>; setNonClientRegions?: (json: string) => void } | null | undefined;

/** The system's file dialog, through the window's module (`JairaHost.openFilesDialog`). */
export const pickFiles: ((maxText: number) => Promise<PickedFile[]>) | undefined =
  host?.openFilesDialog === undefined
    ? undefined
    : async (maxText) => {
        const json = await host.openFilesDialog!(maxText);
        return (JSON.parse(json) as Array<{ name: string; size: number; text?: string }>).map((f) => ({ ...f, type: "" }));
      };

export interface WindowKey {
  key: string;
  code: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  repeat: boolean;
  readonly defaultPrevented: boolean;
  preventDefault(): void;
  typing: boolean;
}

const capturing = new Set<(key: WindowKey) => void>();
const bubbling = new Set<(key: WindowKey) => void>();

/**
 * Whether focus is moving by the keyboard (web's `:focus-visible`): a Tab says so, a press says not.
 * React Native for Windows' own focus ring is off (mist-weaver-framework `packages/windows/shims/View.tsx`: drawing it aborted
 * the app), so `Press` draws one where this says.
 */
let byKeyboard = false;
capturing.add((key) => {
  if (key.key === "Tab") byKeyboard = true;
});
export function keyboardFocusVisible(): boolean {
  return byKeyboard;
}
export function pointerPressed(): void {
  byKeyboard = false;
}

export function onWindowKey(listener: (key: WindowKey) => void, options?: { capture?: boolean }): () => void {
  const set = options?.capture === true ? capturing : bubbling;
  set.add(listener);
  return () => void set.delete(listener);
}

/**
 * What the window's root hands on (`packages/windows/src/WindowsApp.tsx`: its `onKeyDownCapture` and
 * `onKeyDown`): the key, DOM-shaped, to every listener of that phase, in the order they listened.
 */
export function dispatchWindowKey(event: NativeKey, phase: "capture" | "bubble", typing: boolean): void {
  const set = phase === "capture" ? capturing : bubbling;
  if (set.size === 0) return;
  let prevented = event.isDefaultPrevented?.() === true;
  const key: WindowKey = {
    key: event.nativeEvent.key ?? "",
    code: event.nativeEvent.code ?? "",
    shiftKey: event.nativeEvent.shiftKey === true,
    ctrlKey: event.nativeEvent.ctrlKey === true,
    altKey: event.nativeEvent.altKey === true,
    metaKey: event.nativeEvent.metaKey === true,
    repeat: event.nativeEvent.repeat === true,
    get defaultPrevented() {
      return prevented;
    },
    preventDefault: () => {
      prevented = true;
      event.preventDefault?.();
    },
    typing,
  };
  for (const listener of [...set]) {
    try {
      listener(key);
    } catch (e) {
      console.error("[jaira] a window key listener threw", e);
    }
  }
}

/**
 * A key pressed with Alt, as the window's module hears it (`jairaSystemKey`): React Native for Windows
 * hands no view a system key, so Alt+← and the like come this way, to the same listeners — capture
 * first, then bubble — wherever the focus is (none at all, after the control pressed was taken away).
 */
DeviceEventEmitter.addListener("jairaSystemKey", (e: { key: string; shiftKey: boolean; ctrlKey: boolean }) => {
  let prevented = false;
  const event: NativeKey = {
    nativeEvent: { key: e.key, code: "", shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: true, metaKey: false, repeat: false },
    preventDefault: () => void (prevented = true),
    isDefaultPrevented: () => prevented,
  };
  const typing = TextInput.State.currentlyFocusedInput() != null;
  dispatchWindowKey(event, "capture", typing);
  dispatchWindowKey(event, "bubble", typing);
});

/**
 * The mouse's own back and forward buttons (3 and 4, as web's `MouseEvent.button` numbers them), let go
 * anywhere in the window but over a web view: the window's module hears them (`jairaMouseButton`), as
 * React Native for Windows raises no pointer event for them.
 */
const buttonListeners = new Set<(button: number) => void>();
export function onWindowButton(listener: (button: number) => void): () => void {
  buttonListeners.add(listener);
  return () => void buttonListeners.delete(listener);
}
DeviceEventEmitter.addListener("jairaMouseButton", (e: { button: number }) => {
  for (const listener of [...buttonListeners]) listener(e.button);
});

const pointerListeners = new Set<(kind: "move" | "up", x: number, y: number) => void>();

export function onWindowPointer(listener: (kind: "move" | "up", x: number, y: number) => void): () => void {
  pointerListeners.add(listener);
  return () => void pointerListeners.delete(listener);
}

/** What the window's root hears of the pointer (`WindowsApp.tsx`'s `onPointerMove`/`onPointerUp`), to every listener. */
/**
 * The pointer while a drag is held, as the window's module reads it (`JairaHost.trackMouse`, begun by
 * {@link trackPointer}): React Native for Windows hands no JavaScript handler a mouse drag's moves.
 */
DeviceEventEmitter.addListener("jairaMouseTrack", (e: { phase: "move" | "up"; x: number; y: number }) => {
  for (const listener of [...pointerListeners]) listener(e.phase, e.x, e.y);
});

/** Follow the pointer until its button comes up (`onWindowPointer` hears it): a press that may become a drag. */
export function trackPointer(): void {
  (host as { trackMouse?: () => void } | null | undefined)?.trackMouse?.();
}

/** The press became a lift (`Lift.windows.tsx` says so), until the next press begins. */
let lifted = false;
export function pressWasLift(): boolean {
  return lifted;
}
export function setPressWasLift(on: boolean): void {
  lifted = on;
}

/** Minimise, maximise and close: three 46-wide buttons in the standard 32-tall bar. */
export const CAPTION_GUTTER = 138;

/**
 * The window's non-client regions (`JairaHost.setNonClientRegions`): the top band, the height of
 * Electron's own title row (34, `TITLE_BAR_HEIGHT` in desktop.ts), drags the window; every control
 * standing in a drag strip there takes its presses (`usePassthroughOf`). Said again a moment after
 * anything moves, and when the window is resized.
 */
const BAND = 34;

/**
 * Floats are placed under the band (`placeFloat`'s `view.top`): one drawn up into it was pressed in
 * vain, the band dragging the window there and the caption buttons standing over it (2026-12-05, the
 * person: "trying to toggle between the resources tab and tools tab and nothing is happening" — the
 * Tools panel, grown up to the window's top, had its Resources/Tools switch in the band, under the
 * minimise and maximise buttons).
 */
export const TITLE_BAND = BAND;
type Box = [number, number, number, number];
const passthrough = new Map<number, Box>();
let nextPass = 0;
let pending: ReturnType<typeof setTimeout> | undefined;

function regionsChanged(): void {
  if (pending !== undefined) return;
  pending = setTimeout(() => {
    pending = undefined;
    const width = Dimensions.get("window").width;
    const regions = host as { setNonClientRegions?: (json: string) => void } | null | undefined;
    regions?.setNonClientRegions?.(JSON.stringify({ caption: [[0, 0, width, BAND]], passthrough: [...passthrough.values()] }));
  }, 50);
}
Dimensions.addEventListener("change", regionsChanged);
regionsChanged();

type Measurable = { measureInWindow?: (then: (x: number, y: number, w: number, h: number) => void) => void };

/**
 * Every control standing in a strip, measured again together: a control's own `onLayout` says only
 * that IT moved in its parent, not that something around it did (a pane resized, a crumb replaced
 * beside it), so any one moving has them all measured again — twice, the second time once the
 * layout has settled.
 */
const measurers = new Map<number, () => void>();
let remeasure: ReturnType<typeof setTimeout> | undefined;
let settle: ReturnType<typeof setTimeout> | undefined;

function measureAll(): void {
  if (remeasure !== undefined) clearTimeout(remeasure);
  if (settle !== undefined) clearTimeout(settle);
  remeasure = setTimeout(() => {
    remeasure = undefined;
    for (const measure of measurers.values()) measure();
  }, 30);
  settle = setTimeout(() => {
    settle = undefined;
    for (const measure of measurers.values()) measure();
  }, 400);
}
Dimensions.addEventListener("change", measureAll);

export function usePassthroughOf(box: { current: unknown }, inStrip: boolean): (() => void) | undefined {
  const id = useRef(0);
  if (id.current === 0) id.current = ++nextPass;
  useEffect(() => {
    const mine = id.current;
    if (!inStrip) {
      measurers.delete(mine);
      if (passthrough.delete(mine)) regionsChanged();
      return;
    }
    measurers.set(mine, () =>
      (box.current as Measurable | null)?.measureInWindow?.((x, y, w, h) => {
        // Only what stands in the band matters: a strip lower down drags nothing.
        if (y >= BAND || w <= 0 || h <= 0) {
          if (passthrough.delete(mine)) regionsChanged();
          return;
        }
        const was = passthrough.get(mine);
        if (was !== undefined && was[0] === x && was[1] === y && was[2] === w && was[3] === h) return;
        passthrough.set(mine, [x, y, w, h]);
        regionsChanged();
      }),
    );
    measureAll();
    return () => {
      measurers.delete(mine);
      if (passthrough.delete(mine)) regionsChanged();
      // What stood beside it may have moved into its place.
      measureAll();
    };
  }, [inStrip, box]);
  return inStrip ? measureAll : undefined;
}

export function cursorStyle(cursor: string): Record<string, unknown> {
  return { cursor };
}

/** Text a reader can select and copy, as on web: React Native for Windows' `selectable` (a paragraph at a time). */
export const SELECTABLE: Record<string, unknown> = { selectable: true };

/**
 * Files dragged onto the window (`JairaHost`'s drop target: `jairaFileDrag`, `jairaFileDrop`, at points
 * in the window's DIPs), taken by the box they are over: the smallest registered box holding the point,
 * measured when a drag comes in, since what scrolled or moved since its layout says nothing.
 */
interface Zone {
  box: Box | undefined;
  measure: () => void;
  latest: { current: { onOver: (over: boolean) => void; onFiles: (files: PickedFile[]) => void; off: boolean } };
}
const zones = new Map<number, Zone>();
let nextZone = 0;
let overZone: number | undefined;

function zoneAt(x: number, y: number): number | undefined {
  let found: number | undefined;
  let area = Infinity;
  for (const [id, zone] of zones) {
    const b = zone.box;
    if (b === undefined || zone.latest.current.off) continue;
    if (x >= b[0] && x <= b[0] + b[2] && y >= b[1] && y <= b[1] + b[3] && b[2] * b[3] < area) {
      found = id;
      area = b[2] * b[3];
    }
  }
  return found;
}

function setOver(id: number | undefined): void {
  if (id === overZone) return;
  if (overZone !== undefined) zones.get(overZone)?.latest.current.onOver(false);
  overZone = id;
  if (id !== undefined) zones.get(id)?.latest.current.onOver(true);
}

let dragging = false;
DeviceEventEmitter.addListener("jairaFileDrag", (e: { phase: "over" | "leave"; x: number; y: number }) => {
  if (e.phase === "leave") {
    dragging = false;
    setOver(undefined);
    return;
  }
  if (!dragging) {
    dragging = true;
    for (const zone of zones.values()) zone.measure();
  }
  setOver(zoneAt(e.x, e.y));
});
DeviceEventEmitter.addListener("jairaFileDrop", (e: { x: number; y: number; files: string }) => {
  dragging = false;
  const id = zoneAt(e.x, e.y) ?? overZone;
  setOver(undefined);
  if (id === undefined) return;
  const files = (JSON.parse(e.files) as Array<{ name: string; size: number; text?: string }>).map((f) => ({ ...f, type: "" }));
  if (files.length > 0) zones.get(id)?.latest.current.onFiles(files);
});
(host as { enableFileDrop?: () => void } | null | undefined)?.enableFileDrop?.();

export function useFileDropZone(onOver: (over: boolean) => void, onFiles: (files: PickedFile[]) => void, off: boolean): Record<string, unknown> {
  const box = useRef<Measurable | null>(null);
  const id = useRef(0);
  if (id.current === 0) id.current = ++nextZone;
  const latest = useRef({ onOver, onFiles, off });
  latest.current = { onOver, onFiles, off };
  useEffect(() => {
    const mine = id.current;
    const zone: Zone = {
      box: undefined,
      latest,
      measure: () =>
        box.current?.measureInWindow?.((x, y, w, h) => {
          zone.box = [x, y, w, h];
        }),
    };
    zones.set(mine, zone);
    zone.measure();
    return () => {
      if (overZone === mine) overZone = undefined;
      zones.delete(mine);
    };
  }, []);
  return { ref: box, onLayout: () => zones.get(id.current)?.measure() };
}
