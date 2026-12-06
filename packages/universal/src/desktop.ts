import { isWeb } from "@tamagui/core";

/**
 * What a DESKTOP window does that a phone does not, as props: a tooltip, a box lighting while the
 * pointer is over it, a right-click menu, the pointer's shape. Until JaiRA ran natively on Windows the
 * desktop was always a browser (Electron's window), so the universal tree wrote these as `isWeb ? … : {}`;
 * written through here instead, each is the web's own prop on web (unchanged), nothing on a phone, and
 * React Native for Windows' prop in JaiRA for Windows (`desktop.windows.ts`).
 *
 * What is the DOM itself (an element's rect, a listener on `window`, a CSS rule) stays `isWeb`.
 */

/** A window with a mouse and a keyboard: Electron's, a desktop browser's, or JaiRA for Windows'. */
export const isDesktop: boolean = isWeb;

/** A tooltip: `title` on web. */
export function tip(title: string | undefined | null): Record<string, unknown> {
  return isWeb && title !== undefined && title !== null ? { title } : {};
}

/** The pointer entering and leaving the box: the DOM's mouse events on web. */
export function hoverProps(enter: () => void, leave: () => void): Record<string, unknown> {
  return isWeb ? { onMouseEnter: enter, onMouseLeave: leave } : {};
}

/** What a right-click hands a handler: where it was, in the window, and the means to claim it. */
export interface MenuClick {
  clientX: number;
  clientY: number;
  preventDefault(): void;
  stopPropagation(): void;
  /** The platform's own event (a handler that tells clicks apart keeps it). */
  nativeEvent: unknown;
}

/** A right-click on the box: `onContextMenu` on web. */
export function contextMenuProps(handler: (e: MenuClick) => void): Record<string, unknown> {
  return isWeb ? { onContextMenu: handler } : {};
}

/**
 * The prop `contextMenuProps` carries its handler in where a pressable must take it itself
 * (`useMenuPress`): JaiRA for Windows. On web the menu is the DOM's `onContextMenu`, a prop like others.
 */
export const MENU_PROP = "jairaContextMenu";

/**
 * A pressable's press and right-click menu, for an RN `Pressable`: on web and a phone the press as it
 * is, and whatever `contextMenuProps` gave (`menu`) beside it. `desktop.windows.ts` keeps a right-click
 * from pressing and opens the menu instead.
 */
export function useMenuPress<E>(onPress: ((e: E) => void) | undefined, menu: Record<string, unknown>): Record<string, unknown> {
  return { ...(onPress !== undefined ? { onPress } : {}), ...menu };
}

/**
 * Enter (without Shift) in a MULTILINE text box, as a send: on web the box's own key handler does it,
 * cancelling the newline (`onKeyPress`'s `preventDefault`), so here it adds nothing; a phone's return is
 * a newline. `desktop.windows.ts` says it as React Native for Windows does, which cannot cancel the
 * newline from a key handler.
 */
export function enterSubmits(_onEnter: () => void): Record<string, unknown> {
  return {};
}

/** Whether a text box's key handler is where Enter's send is caught (web), rather than `enterSubmits`. */
export const enterByKeyHandler: boolean = isWeb;

/**
 * A key handler written for the DOM's `KeyboardEvent` (`key`, the modifier keys, `preventDefault`), as
 * the platform hands it: on web it is that already. `desktop.windows.ts` lifts React Native for
 * Windows' `nativeEvent` to the same shape.
 */
export function keyHandler<E>(handler: (event: E) => void): (event: E) => void {
  return handler;
}

/** A file chosen to attach: its name and size, and its text when it is small enough to read. */
export interface PickedFile {
  name: string;
  size: number;
  type: string;
  text?: string;
}

/**
 * The window's own file picker, where it has one and the DOM's `<input type="file">` is not it: JaiRA
 * for Windows' (`desktop.windows.ts`). Undefined on web (the composer makes its input) and on a phone.
 */
export const pickFiles: ((maxText: number) => Promise<PickedFile[]>) | undefined = undefined;

/** A key pressed anywhere in the window, DOM-shaped, as `onWindowKey` hands it. */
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
  /** A text box has the focus: the key is being typed. */
  typing: boolean;
}

/**
 * The pointer's moves and releases anywhere in the window, outside the DOM, in the window's points: in
 * JaiRA for Windows the window's root hears them (`desktop.windows.ts`), for a drag that leaves the box
 * it began on (`Lift.windows.tsx`). Web and a phone have their own drags, so this hears nothing there.
 */
export function onWindowPointer(_listener: (kind: "move" | "up", x: number, y: number) => void): () => void {
  return () => undefined;
}

/** Follow the pointer until its button comes up, where the window must be asked to (JaiRA for Windows). Here: nothing. */
export function trackPointer(): void {}

/**
 * Whether the press going on, or the last one, became a lift (JaiRA for Windows: `Lift.windows.tsx`),
 * which the pressed thing then does not take as a press or a long press: there the press never hears
 * the drag. Web drags and a phone's lift end the press themselves: never, here.
 */
export function pressWasLift(): boolean {
  return false;
}
export function setPressWasLift(_on: boolean): void {}

/**
 * A key anywhere in the window, outside the DOM: in JaiRA for Windows the window's root hears it
 * (`desktop.windows.ts`). On web the window's own `keydown` is listened to where it is needed, as it
 * always was, so this hears nothing there; nor on a phone.
 */
export function onWindowKey(_listener: (key: WindowKey) => void, _options?: { capture?: boolean }): () => void {
  return () => undefined;
}

/**
 * Whether focus is moving by the keyboard, for a focus ring the app draws itself (JaiRA for Windows:
 * `desktop.windows.ts`). On web the ring is the browser's (`:focus-visible`); a phone draws none.
 */
/**
 * The mouse's back and forward buttons anywhere in the window, outside the DOM (JaiRA for Windows:
 * `desktop.windows.ts`). On web they are listened for on the element that wants them; a phone has none.
 */
export function onWindowButton(_listener: (button: number) => void): () => void {
  return () => undefined;
}

export function keyboardFocusVisible(): boolean {
  return false;
}
export function pointerPressed(): void {}

/**
 * How wide the window's caption buttons are where the app draws its own title row off the DOM (JaiRA
 * for Windows); on web the gutter is CSS (`WINDOW_GUTTER`), on a phone there are none.
 */
export const CAPTION_GUTTER: number = 0;

/**
 * A control in a drag strip, off the DOM: where the window's title row is the app's own (JaiRA for
 * Windows), the control says where it stands so a press there reaches it rather than dragging the
 * window — what `-webkit-app-region: no-drag` says on web. Returns the box's `onLayout`, or nothing.
 */
export function usePassthroughOf(_box: { current: unknown }, _inStrip: boolean): (() => void) | undefined {
  return undefined;
}

/**
 * The band at the window's top that floats are kept under (`placeFloat`'s `view.top`): in JaiRA for
 * Windows the title band, where the window drags and the caption buttons stand. On web a float may
 * stand over the title row (its presses are `no-drag`); a phone has none.
 */
export const TITLE_BAND: number = 0;

/**
 * Props that let a reader select a block of text with the mouse and copy it, off the DOM (JaiRA for
 * Windows: React Native's `selectable`, one paragraph at a time). On web text is selectable as it is;
 * a phone keeps its own long press. Here: nothing.
 */
export const SELECTABLE: Record<string, unknown> = {};

/** The pointer's shape over the box (`cursor`), as a style. */
export function cursorStyle(cursor: string): Record<string, unknown> {
  return isWeb ? { cursor } : {};
}

/**
 * A box that takes files dragged onto the window, off the DOM (JaiRA for Windows: the window hears the
 * drag and the box says where it stands): props for the box (`ref`, `onLayout`), `onOver` while files
 * are over it, `onFiles` with them dropped. On web the box's own drag events do this, as they always
 * did; a phone has no drag of files. Here: nothing.
 */
export function useFileDropZone(_onOver: (over: boolean) => void, _onFiles: (files: PickedFile[]) => void, _off: boolean): Record<string, unknown> {
  return {};
}
