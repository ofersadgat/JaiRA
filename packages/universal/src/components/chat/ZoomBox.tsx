import { createContext, useContext, useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from "react";
import { View as RNView, type LayoutChangeEvent } from "react-native";
import { View, isWeb } from "@tamagui/core";
import { chatZoomOf, chatZoomText, stepChatZoom, wheelSteps, zoomAskOf, type ZoomAsk } from "@jaira/ui/chatZoom";
import { browserForwardsMenus } from "@jaira/ui/store";
import { Press, Txt, Zoom, canZoom, edge, onWindowKey, onWindowZoom, useTokens } from "@mist-weaver-framework/ui";
import { usePhone } from "../../app/phone";
import { useShellOrNull } from "../../app/shell";
import { Icon } from "../panel/Icon";

/** The zoom in force: how many of the window's points one of this component's own is. */
const ZoomContext = createContext<number | null>(null);
/** What the conversation tells its box: how tall what stands under its thread is, for the pill to stand over. */
const FootContext = createContext<((e: LayoutChangeEvent) => void) | undefined>(undefined);
/** The part of the window a box stands in ({@link zoomBoxIn}): a pane's room, or what is on top of it. */
export const ZoomPlace = createContext<string | undefined>(undefined);

/**
 * The zoom this is drawn at. A length taken from the window (`useWindowDimensions`) is divided by it to
 * be one of this component's own; what a float is placed and sized by is not, floats standing outside.
 */
export function useChatZoom(): number {
  return useContext(ZoomContext) ?? 1;
}

/** `onLayout` for what stands under the thread. */
export function useZoomFoot(): ((e: LayoutChangeEvent) => void) | undefined {
  return useContext(FootContext);
}

type Rect = { left: number; top: number; right: number; bottom: number };
interface Box {
  taskId: string;
  place: string | undefined;
  node: () => (Partial<Pick<HTMLElement, "contains">> & { getBoundingClientRect?: () => Rect }) | null;
  ask: (what: ZoomAsk) => void;
}
/** The boxes on screen, the one last used (or, unused, last put up) at the end. */
const boxes: Box[] = [];

const lastOf = (is: (box: Box) => boolean): Box | undefined => [...boxes].reverse().find(is);

/** The conversation that stands in a place and can be zoomed. */
export function zoomBoxIn(place: string): string | undefined {
  return lastOf((box) => box.place === place)?.taskId;
}

const shown = (box: Box): boolean => {
  const r = box.node()?.getBoundingClientRect?.();
  return r !== undefined && r.right > r.left && r.bottom > r.top;
};
const used = (box: Box): void => {
  const at = boxes.indexOf(box);
  if (at < 0 || at === boxes.length - 1) return;
  boxes.splice(at, 1);
  boxes.push(box);
};
/** The one a key is for: the one the focus is in, else the one last used. */
const keyed = (): Box | undefined => {
  const focused = isWeb ? document.activeElement : null;
  return (focused !== null ? boxes.find((box) => box.node()?.contains?.(focused) === true) : undefined) ?? lastOf(shown);
};

/** Hear the keys and the wheel while there is a box to zoom: once for the window. */
function listen(): () => void {
  if (!isWeb) {
    const offKey = onWindowKey(
      (key) => {
        const what = zoomAskOf(key);
        const box = what === undefined ? undefined : keyed();
        if (what === undefined || box === undefined) return;
        key.preventDefault();
        box.ask(what);
      },
      { capture: true },
    );
    const offWheel = onWindowZoom((by, x, y) => {
      lastOf((box) => {
        const r = box.node()?.getBoundingClientRect?.();
        return r !== undefined && x >= r.left && x < r.right && y >= r.top && y < r.bottom;
      })?.ask(by);
    });
    return () => {
      offKey();
      offWheel();
    };
  }
  // In a browser's tab these are the browser's own zoom, and stay so; the pane's menu zooms there too.
  if (!browserForwardsMenus()) return () => undefined;
  const steps = wheelSteps();
  const onKey = (e: KeyboardEvent): void => {
    const what = zoomAskOf(e);
    const box = what === undefined || e.defaultPrevented ? undefined : keyed();
    if (what === undefined || box === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    box.ask(what);
  };
  // Typed in a conversation, a key is heard on its way down: a text box lets none of its keys out.
  const onKeyInside = (e: KeyboardEvent): void => {
    if (boxes.some((one) => one.node()?.contains?.(e.target as Node) === true)) onKey(e);
  };
  const onWheel = (e: WheelEvent): void => {
    if (!e.ctrlKey || e.defaultPrevented) return;
    const box = boxes.find((one) => one.node()?.contains?.(e.target as Node) === true);
    if (box === undefined) return;
    e.preventDefault();
    const by = steps(e.deltaMode === 0 ? e.deltaY : e.deltaY * 40, e.timeStamp);
    if (by !== 0) box.ask(by);
  };
  window.addEventListener("keydown", onKeyInside, true);
  window.addEventListener("keydown", onKey);
  window.addEventListener("wheel", onWheel, { passive: false });
  return () => {
    window.removeEventListener("keydown", onKeyInside, true);
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("wheel", onWheel);
  };
}
let unlisten: (() => void) | undefined;

/**
 * A conversation, drawn at the zoom the person gave it (`chatZoom.ts`): the thread, its composer and the
 * width it is held to all grow, and it wraps again in the room its pane has. Wherever the conversation
 * stands it has the one zoom. Set from its pane's ⋯ menu (`ZoomRow`), and by Ctrl with the wheel over it,
 * or with +, − and 0 — which show what they did for a moment (`ZoomPill`), over the composer.
 *
 * A box inside another is the outer one's. Menus and hover cards stand in the window's own layer, at the
 * window's size. A phone has neither the keys nor the menu, and draws it as it is.
 */
export function ZoomBox({ taskId, children }: { taskId: string | undefined; children: ReactNode }): JSX.Element {
  const inside = useContext(ZoomContext) !== null;
  const phone = usePhone();
  if (inside || !canZoom) return <>{children}</>;
  return (
    <ZoomBoxOf taskId={taskId ?? ""} off={phone || taskId === undefined}>
      {children}
    </ZoomBoxOf>
  );
}

const PILL_MS = 1800;

function ZoomBoxOf({ taskId, off, children }: { taskId: string; off: boolean; children: ReactNode }): JSX.Element {
  const shell = useShellOrNull();
  const place = useContext(ZoomPlace);
  const node = useRef<unknown>(null);
  const zoom = off || shell === null ? 1 : chatZoomOf(shell.state.settings.ui, taskId);
  // The zoom as last asked for: two turns of the wheel can come before one draw.
  const at = useRef(zoom);
  at.current = zoom;
  const setChatZoom = shell?.actions.setChatZoom;
  const [pill, setPill] = useState(0);
  const [held, setHeld] = useState(false);
  const [foot, setFoot] = useState(0);
  const set = useRef<(what: ZoomAsk) => void>(() => undefined);
  set.current = (what) => {
    at.current = what === "reset" ? 1 : stepChatZoom(at.current, what);
    setChatZoom?.(taskId, at.current);
  };
  const box = useMemo<Box>(
    () => ({
      taskId,
      place,
      node: () => node.current as ReturnType<Box["node"]>,
      ask: (what) => {
        set.current(what);
        used(box);
        setPill((n) => n + 1);
      },
    }),
    [taskId, place],
  );
  useEffect(() => {
    if (off) return;
    boxes.push(box);
    unlisten ??= listen();
    return () => {
      boxes.splice(boxes.indexOf(box), 1);
      if (boxes.length > 0) return;
      unlisten?.();
      unlisten = undefined;
    };
  }, [box, off]);
  // Gone a moment after the last turn, and not from under the pointer.
  useEffect(() => {
    if (pill === 0 || held) return;
    const timer = setTimeout(() => setPill(0), PILL_MS);
    return () => clearTimeout(timer);
  }, [pill, held]);
  const onFoot = useMemo(() => (e: LayoutChangeEvent) => setFoot(e.nativeEvent.layout.height), []);
  const touched = { [isWeb ? "onPointerDownCapture" : "onTouchStartCapture"]: () => used(box) };
  return (
    <RNView ref={node as never} style={{ flex: 1, minWidth: 0, minHeight: 0, flexDirection: "column", position: "relative" }} collapsable={false} {...(touched as object)}>
      <ZoomContext.Provider value={zoom}>
        <FootContext.Provider value={onFoot}>
          <Zoom zoom={zoom}>{children}</Zoom>
        </FootContext.Provider>
      </ZoomContext.Provider>
      {pill > 0 ? (
        <View position="absolute" left={0} right={0} bottom={foot * zoom + 12} alignItems="center" pointerEvents="box-none" zIndex={3}>
          <ZoomPill zoom={zoom} onAsk={box.ask} onHeld={setHeld} />
        </View>
      ) : null}
    </RNView>
  );
}

/**
 * What the keys and the wheel did, for a moment: `Zoom 125% − + Reset`. The pointer on it keeps it.
 *
 *   the pill    row, gap 2, padding 3 6 3 14, --panel, 1px --line, radius 99, --lift
 *   the words   app voice, "Zoom" --dim; the figure 44 wide, weight 600
 *   Reset       app voice, --accent; --dim at 100%
 */
function ZoomPill({ zoom, onAsk, onHeld }: { zoom: number; onAsk: (what: ZoomAsk) => void; onHeld: (on: boolean) => void }): JSX.Element {
  const t = useTokens();
  useEffect(() => () => onHeld(false), [onHeld]);
  return (
    <View
      flexDirection="row"
      alignItems="center"
      gap={2}
      paddingVertical={3}
      paddingLeft={14}
      paddingRight={6}
      borderRadius={99}
      backgroundColor={t.v("panel") as never}
      {...(edge(t, { top: 1, right: 1, bottom: 1, left: 1 }) as object)}
      {...({ boxShadow: t.v("lift") } as object)}
      onMouseEnter={() => onHeld(true)}
      onMouseLeave={() => onHeld(false)}
      {...((isWeb ? { role: "status" } : {}) as object)}
    >
      <Txt spec={{ voice: "app", scale: 1, color: "dim" }}>Zoom</Txt>
      <ZoomFigure zoom={zoom} />
      <ZoomButton by={-1} zoom={zoom} onAsk={onAsk} />
      <ZoomButton by={1} zoom={zoom} onAsk={onAsk} />
      <Press onPress={() => onAsk("reset")} disabled={zoom === 1} label="Zoom back to 100%" paddingVertical={4} paddingHorizontal={9} borderRadius={99} box={({ hovered }) => ({ backgroundColor: hovered && zoom !== 1 ? t.v("fill-ghost-hover") : "transparent" })}>
        <Txt spec={{ voice: "app", scale: 1, weight: 500, color: zoom === 1 ? "dim" : "accent" }}>Reset</Txt>
      </Press>
    </View>
  );
}

function ZoomFigure({ zoom }: { zoom: number }): JSX.Element {
  return (
    <Txt spec={{ voice: "app", scale: 1, weight: 600, color: "text" }} width={44} textAlign="center" numberOfLines={1}>
      {chatZoomText(zoom)}
    </Txt>
  );
}

function ZoomButton({ by, zoom, onAsk }: { by: 1 | -1; zoom: number; onAsk: (what: ZoomAsk) => void }): JSX.Element {
  const t = useTokens();
  const last = stepChatZoom(zoom, by) === zoom;
  const label = by === 1 ? "Zoom in" : "Zoom out";
  return (
    <Press
      onPress={() => onAsk(by)}
      disabled={last}
      label={label}
      title={`${label} (Ctrl ${by === 1 ? "+" : "−"})`}
      width={26}
      height={26}
      alignItems="center"
      justifyContent="center"
      borderRadius={6}
      box={({ hovered }) => ({ backgroundColor: hovered && !last ? t.v("fill-ghost-hover") : "transparent" })}
    >
      <Icon name={by === 1 ? "plus" : "minus"} size={15} color={String(t.v(last ? "dim" : "text"))} />
    </Press>
  );
}

/** The ⋯ menu's row for the conversation its pane shows: `Zoom − 125% +`. Pressing leaves the menu open; the figure goes back to 100%. */
export function ZoomRow({ taskId }: { taskId: string }): JSX.Element | null {
  const t = useTokens();
  const shell = useShellOrNull();
  if (shell === null) return null;
  const zoom = chatZoomOf(shell.state.settings.ui, taskId);
  const ask = (what: ZoomAsk): void => shell.actions.setChatZoom(taskId, what === "reset" ? 1 : stepChatZoom(zoom, what));
  return (
    <View flexDirection="row" alignItems="center" gap={2} paddingLeft={12} paddingRight={6}>
      <Txt spec={{ voice: "app", scale: 1, color: "text" }} flexGrow={1} flexShrink={1}>
        Zoom
      </Txt>
      <ZoomButton by={-1} zoom={zoom} onAsk={ask} />
      <Press onPress={() => ask("reset")} disabled={zoom === 1} label={`Zoom ${chatZoomText(zoom)}`} title={zoom === 1 ? "" : "Back to 100% (Ctrl 0)"} height={26} justifyContent="center" borderRadius={6} box={({ hovered }) => ({ backgroundColor: hovered && zoom !== 1 ? t.v("fill-ghost-hover") : "transparent" })}>
        <ZoomFigure zoom={zoom} />
      </Press>
      <ZoomButton by={1} zoom={zoom} onAsk={ask} />
    </View>
  );
}
