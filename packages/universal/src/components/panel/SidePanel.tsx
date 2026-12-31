import { createContext, useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from "react";
import { steadyMemo, useSteadyHandlers } from "@mist-weaver-framework/ui";
import { View, isWeb } from "@tamagui/core";
import { ScrollView, type GestureResponderEvent, type LayoutChangeEvent } from "react-native";
import type { PanelTabSpec, PanelVerb } from "@jaira/ui/panelFaceModel";
import { acceptOffer, close, crumbOf, forward, historyButton, historyKey, kindWordOf, pin, pop, popTo, setKey, setPlaceOf, setTab, topOf, type PanelEntry, type PanelStack } from "@jaira/ui/panelStack";
import { labelPlan } from "@jaira/ui/panelTabs";
import { DRAG_REGION, DragStrip, PLAIN_SCROLLER, Press, Txt, WINDOW_GUTTER, edge, scrollbarProps } from "@mist-weaver-framework/ui";
import { useTokens, type Tokens } from "@mist-weaver-framework/ui";
import { RingEdge, shadowOf } from "@mist-weaver-framework/ui";
import { Icon } from "./Icon";
import { bodyMotion } from "./panelMotion";
import { isDesktop, tip, onWindowButton, onWindowKey } from "@mist-weaver-framework/ui";

/**
 * The frame every panel entry is drawn in — the head, the offer bar, the tabs, the body, and the folded
 * rail. What each entry says is its FACE, handed in (`faces.tsx` builds it over `panelFaceModel.ts`).
 * How it looks:
 *
 *   the frame            column, the column's height
 *   the head             row, centred, gap 8, at least 44 tall, padding 7 8 7 12, a --line under
 *   its glyph            --dim at 15px
 *   the titles           column, gap 1, flex 1; the name's line row, baseline, gap 8
 *   the name             600, --size-app × 1.08, line 1.3, --text, ellipsed
 *   the kind, the sub    --size-app × 0.92, --dim (the body's 1.5 line)
 *   the sub, pushed      padding 4 12, a --line under
 *   the trail            row, baseline, gap 3, --size-app × 0.9; crumbs --dim (--accent underlined on
 *                        hover), at most 140, padding 0 2; the › --tok-hint
 *   the verbs            row, gap 1; pin, fold and close the same after a --line, padding-left 6,
 *                        margin-left 2
 *   an icon button       26 square, radius --control-radius-sm (5), --dim; the glyph 15. Hover:
 *                        --fill-ghost-hover, --text. On: --accent over --tint-accent; primary:
 *                        --on-accent over --accent (hover --fill-accent-hover); disabled at 0.4
 *   the offer bar        row, gap 8, padding 6 8 6 12, --tint-accent, a --line under, --size-app × 0.95
 *   the guard            padding 6 12, --tint-warn, a --line under
 *   the tabs             row, stretch, gap 2, padding 0 8, a --line under, clipped
 *   a tab                row, centred, gap 6, padding 8 8 7, 2px transparent under (--accent when
 *                        open), margin-bottom -1; 500 --size-app × 0.98 / 1.2, --dim (--text open or
 *                        hovered). The icon 15.
 *   a tab's count        at least 16, padding 0 5, radius 8, --panel-2; 600 10px/16px data, centred,
 *                        --dim; amber --warn on --tint-warn, accent --accent on --tint-accent, red
 *                        --bad on --tint-bad
 *   the body             flex 1, column; scrolling, it pads 12 12 18; filling, it clips; it comes in as
 *                        the stack moved (`data-spmotion`, `panelMotion.web.ts`)
 *   the folded rail      column, spaced, padding 10 6, --panel-2; its tabs 17px icons over 9.5px names
 */

/** What an entry says: the frame asks for it and draws the rest. */
export interface PanelFace {
  glyph?: ReactNode;
  title: ReactNode;
  titleText: string;
  sub?: ReactNode;
  verbs?: readonly PanelVerb[] | undefined;
  tabs?: readonly PanelTabSpec[] | undefined;
  tab?: string | undefined;
  body: ReactNode;
  scroll?: boolean;
  guard?: ReactNode;
  /**
   * The entry has the whole panel: the tabs of the entry under it are not drawn over it, and it goes back
   * by the head's Back and crumbs alone. An artifact opened on its own, which is a place on the path and
   * not one more view under those tabs.
   */
  full?: boolean;
  /** A control of the entry's own in the head, after the titles and before the verbs: a shown set's stepper and its view menu. */
  control?: ReactNode;
}

type OnStack = (next: (stack: PanelStack) => PanelStack) => void;

/** Whether a key went to a text box, a select or the editor, which has it (as `MenuLayer.web.tsx` asks). */
const typedInBox = (target: EventTarget | null): boolean => {
  const el = target as HTMLElement | null;
  return el !== null && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable === true);
};

/**
 * The size a face's glyph is drawn at: 15px in the head; the folded rail sets none, so a badge there is
 * the page's 13 on its 1.5 line, and an icon (1em) 13 square.
 */
export const GlyphSizeContext = createContext(15);

/** A length token with a fallback, as CSS writes `var(--name, fallback)`. */
export function lengthOf(t: Tokens, name: string, fallback: number): number | string {
  if (!t.replayed) return `var(--${name}, ${fallback}px)`;
  const v = t.v(name);
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : fallback;
}

/** A colour token with a fallback, as CSS writes `var(--name, var(--other))`. */
export function colourOr(t: Tokens, name: string, fallback: string): string {
  if (!t.replayed) return `var(--${name}, var(--${fallback}))`;
  const v = t.v(name);
  return v === "" || v === undefined ? String(t.v(fallback)) : String(v);
}

/** The panel's icon button: a 26px target, the glyph at 15. */
export function SpIcon({ icon, label, onPress, onLongPress, on = false, toggle = false, primary = false, danger = false, disabled = false, flip = false }: { icon: PanelVerb["icon"]; label: string; onPress: () => void; /** Held: a split pane's ‹ lists its path (decision 0025). */ onLongPress?: ((e: GestureResponderEvent) => void) | undefined; on?: boolean; /** A toggle (the pin): says `aria-pressed`. */ toggle?: boolean; primary?: boolean; danger?: boolean; disabled?: boolean; flip?: boolean }): JSX.Element {
  const t = useTokens();
  return (
    <Press
      onPress={onPress}
      {...(onLongPress !== undefined ? { onLongPress } : {})}
      disabled={disabled}
      label={label}
      title={label}
      {...((toggle ? { "aria-pressed": on } : {}) as object)}
      width={26}
      height={26}
      flexShrink={0}
      alignItems="center"
      justifyContent="center"
      borderRadius={lengthOf(t, "control-radius-sm", 5)}
      {...(disabled ? { opacity: 0.4 } : {})}
      box={({ hovered }) => {
        const hot = hovered && !disabled;
        if (primary) return { backgroundColor: hot ? colourOr(t, "fill-accent-hover", "accent") : t.v("accent") };
        if (on) return { backgroundColor: colourOr(t, "tint-accent", "fill-ghost-selected") };
        return hot ? { backgroundColor: t.v("fill-ghost-hover") } : {};
      }}
    >
      {({ hovered }) => {
        const hot = hovered && !disabled;
        const color = primary ? colourOr(t, "on-accent", "text") : on ? t.v("accent") : hot ? (danger ? t.v("bad") : t.v("text")) : t.v("dim");
        return <Icon name={icon} size={15} color={String(color)} {...(flip ? { box: { transform: [{ scaleX: -1 }] } } : {})} />;
      }}
    </Press>
  );
}

/** A count or a short figure after a tab's label. */
function TabCount({ tab }: { tab: PanelTabSpec }): JSX.Element | null {
  const t = useTokens();
  if (tab.count === undefined || tab.count === 0 || tab.count === "") return null;
  const ground = tab.tone === "amber" ? colourOr(t, "tint-warn", "panel-2") : tab.tone === "accent" ? colourOr(t, "tint-accent", "panel-2") : tab.tone === "red" ? colourOr(t, "tint-bad", "panel-2") : t.v("panel-2");
  const ink = tab.tone === "amber" ? "warn" : tab.tone === "accent" ? "accent" : tab.tone === "red" ? "bad" : "dim";
  return (
    <View minWidth={16} paddingHorizontal={5} borderRadius={8} backgroundColor={ground as never} flexShrink={0}>
      <Txt spec={{ voice: "data", scale: 1, weight: 600, color: ink, lineHeight: { px: 16 } }} fontSize={10} textAlign="center">
        {String(tab.count)}
      </Txt>
    </View>
  );
}

/** One tab's insides: icon, label while it fits, count. */
function TabInside({ tab, labelled, color }: { tab: PanelTabSpec; labelled: boolean; color: string }): JSX.Element {
  return (
    <>
      <Icon name={tab.icon} size={15} color={color} />
      {labelled ? (
        <Txt spec={{ voice: "app", scale: 0.98, weight: 500, color, lineHeight: 1.2 }} numberOfLines={1} flexShrink={0}>
          {tab.label}
        </Txt>
      ) : null}
      <TabCount tab={tab} />
    </>
  );
}

/** A tab's box, for the strip and the ruler alike. */
const TAB_BOX = { flexDirection: "row", alignItems: "center", gap: 6, paddingTop: 8, paddingHorizontal: 8, paddingBottom: 7, flexShrink: 0 } as const;

/**
 * The tab strip, labelled as far as the width allows ({@link labelPlan}). Measured: a hidden ruler
 * draws each tab bare and labelled, and the strip's own width decides. Widths are rounded to whole
 * pixels, as `offsetWidth` and `clientWidth` are — what the plan in the reference pictures was made from.
 * The ruler stands only while a tab as it now reads has no width yet: a tab's width is kept by what it
 * says (its label and count) and the text's size, so a measured strip mounts no ruler.
 *
 * Drawn again only when its tabs move in content or another is open: a face makes its tabs and the
 * handler again on every draw of the panel (`steady.ts`).
 */
function PanelTabs({ tabs, open, onTab }: { tabs: readonly PanelTabSpec[]; open: string | undefined; onTab: (id: string) => void }): JSX.Element {
  const steady = useSteadyHandlers({ onTab });
  return <PanelTabsDrawn tabs={tabs} open={open} onTab={steady.onTab} />;
}

const PanelTabsDrawn = steadyMemo(function PanelTabsDrawn({ tabs, open, onTab }: { tabs: readonly PanelTabSpec[]; open: string | undefined; onTab: (id: string) => void }): JSX.Element {
  const t = useTokens();
  const [strip, setStrip] = useState(0);
  const [widths, setWidths] = useState<Record<string, number>>({});
  const openAt = tabs.findIndex((tab) => tab.id === open);
  const size = String(t.v("size-app"));
  const keyOf = (tab: PanelTabSpec): string => JSON.stringify([tab.id, tab.label, tab.icon, tab.count ?? null, size]);
  const unmeasured = tabs.filter((tab) => widths[`${keyOf(tab)}:bare`] === undefined || widths[`${keyOf(tab)}:full`] === undefined);
  const plan = useMemo(() => {
    const all = tabs.map((tab) => ({ bare: widths[`${keyOf(tab)}:bare`], full: widths[`${keyOf(tab)}:full`] }));
    if (strip === 0 || all.some((w) => w.bare === undefined || w.full === undefined)) return tabs.map(() => true);
    return labelPlan(
      all.map((w) => ({ bare: w.bare!, label: Math.max(0, w.full! - w.bare!) })),
      openAt,
      strip - 2,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabs, widths, strip, openAt, size]);
  const measure = (key: string) => (e: LayoutChangeEvent) => {
    const w = Math.round(e.nativeEvent.layout.width);
    setWidths((was) => (was[key] === w ? was : { ...was, [key]: w }));
  };
  return (
    <View
      role="tablist"
      flexDirection="row"
      alignItems="stretch"
      gap={2}
      paddingHorizontal={8}
      flexShrink={0}
      overflow="hidden"
      // Positioned, and no more: painted after the conversation's scroller, which it touches, Chromium
      // gives it a layer by overlap (greyscale text), as the reference pictures show.
      position="relative"
      {...(edge(t, { bottom: 1 }) as object)}
      onLayout={(e: LayoutChangeEvent) => setStrip(Math.round(e.nativeEvent.layout.width))}
    >
      {tabs.map((tab, i) => {
        const on = tab.id === open;
        return (
          <Press
            key={tab.id}
            onPress={() => onTab(tab.id)}
            title={tab.label}
            label={tab.label}
            marginBottom={-1}
            role="tab"
            aria-selected={on}
            {...TAB_BOX}
            {...(edge(t, { bottom: 2 }, on ? String(t.v("accent")) : "rgba(0, 0, 0, 0)") as object)}
          >
            {({ hovered }) => <TabInside tab={tab} labelled={plan[i] ?? true} color={String(on || hovered ? t.v("text") : t.v("dim"))} />}
          </Press>
        );
      })}
      {/* The ruler: each tab not yet measured as it reads, twice, bare and labelled, out of sight. */}
      {unmeasured.length > 0 ? (
        <View position="absolute" left={0} top={0} flexDirection="row" opacity={0} pointerEvents="none" aria-hidden>
          {unmeasured.map((tab) => (
            <View key={keyOf(tab)} flexDirection="row">
              <View {...TAB_BOX} onLayout={measure(`${keyOf(tab)}:bare`)}>
                <TabInside tab={tab} labelled={false} color={String(t.v("dim"))} />
              </View>
              <View {...TAB_BOX} onLayout={measure(`${keyOf(tab)}:full`)}>
                <TabInside tab={tab} labelled color={String(t.v("dim"))} />
              </View>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}, ["tabs"]);

/** pin, fold, close — or pin and ✕-that-folds beside a conversation. */
function FrameControls({ stack, onStack, onFold, closeFolds }: { stack: PanelStack; onStack: OnStack; onFold: () => void; closeFolds: boolean }): JSX.Element {
  const t = useTokens();
  return (
    <View flexDirection="row" alignItems="center" gap={1} flexShrink={0} paddingLeft={6} marginLeft={2} {...(edge(t, { left: 1 }) as object)}>
      <SpIcon
        icon="pin"
        on={stack.pinned}
        toggle
        label={stack.pinned ? "Unpin — let a new selection replace this" : "Pin — keep this while you select other things"}
        onPress={() => onStack((was) => pin(was, !was.pinned))}
      />
      {closeFolds ? (
        <SpIcon icon="cross" label="Collapse the panel to a rail" onPress={onFold} />
      ) : (
        <>
          <SpIcon icon="fold" label="Fold the panel to a rail" onPress={onFold} />
          <SpIcon icon="cross" label="Close the panel" onPress={() => onStack(close)} />
        </>
      )}
    </View>
  );
}

/** The folded rail: the root's tabs as a column of icons, each named, and pin and unfold at the foot. */
function PanelRail({ stack, face, onStack, onUnfold, top = false }: { stack: PanelStack; face: PanelFace | undefined; onStack: OnStack; onUnfold: () => void; top?: boolean }): JSX.Element {
  const t = useTokens();
  return (
    <View flex={1} flexDirection="column" justifyContent="space-between" paddingTop={top ? 44 : 10} paddingBottom={10} paddingHorizontal={6} backgroundColor={t.v("panel-2") as never} aria-label="Side panel, folded">
      <View flexDirection="column" alignItems="center" gap={4}>
        {face?.glyph !== undefined ? (
          // What the panel is of, named on hover: folded, the glyph is all there is of its head.
          <View paddingTop={4} paddingBottom={8} {...((tip(face.titleText)) as object)}>
            <GlyphSizeContext.Provider value={13}>{face.glyph}</GlyphSizeContext.Provider>
          </View>
        ) : null}
        {(face?.tabs ?? []).map((tab) => {
          const on = tab.id === face?.tab;
          const shown = tab.count !== undefined && tab.count !== 0 && tab.count !== "";
          return (
            <Press
              key={tab.id}
              title={tab.label}
              alignSelf="stretch"
              flexDirection="column"
              alignItems="center"
              gap={3}
              paddingTop={7}
              paddingBottom={5}
              borderRadius={7}
              onPress={() => {
                onStack((was) => setTab(was, tab.id));
                onUnfold();
              }}
              box={({ hovered }) => (on ? { backgroundColor: t.v("fill-ghost-selected") } : hovered ? { backgroundColor: t.v("fill-ghost-hover") } : {})}
            >
              <View position="relative">
                <Icon name={tab.icon} size={17} color={String(on ? t.v("accent") : t.v("text"))} />
                {shown ? (
                  <View position="absolute" top={-5} right={-9} minWidth={14} paddingHorizontal={3} borderRadius={7} backgroundColor={colourOr(t, "panel-3", "panel") as never} {...(shadowOf(`0 0 0 1px ${String(t.v("line"))}`) as object)}>
                    <RingEdge shadow={`0 0 0 1px ${String(t.v("line"))}`} radius={7} />
                    <Txt spec={{ voice: "data", scale: 1, weight: 600, color: tab.tone === "amber" ? "warn" : tab.tone === "accent" ? "accent" : tab.tone === "red" ? "bad" : "dim", lineHeight: { px: 14 } }} fontSize={9} textAlign="center">
                      {String(tab.count)}
                    </Txt>
                  </View>
                ) : null}
              </View>
              <Txt spec={{ voice: "app", scale: 1, weight: 500, lineHeight: { px: 11.4 }, color: t.mix(t.v("text"), 80, "transparent") }} fontSize={9.5} ellip maxWidth="100%">
                {tab.label}
              </Txt>
            </Press>
          );
        })}
      </View>
      <View flexDirection="column" alignItems="center" gap={4}>
        <SpIcon icon="pin" on={stack.pinned} toggle label={stack.pinned ? "Unpin" : "Pin"} onPress={() => onStack((was) => pin(was, !was.pinned))} />
        <SpIcon icon="unfold" label="Unfold the panel" onPress={onUnfold} />
      </View>
    </View>
  );
}

/**
 * One side panel. `face` answers for any entry in the stack; the frame asks for the top one, the
 * nearest tabbed one (whose tabs are drawn), and the root (which the rail draws).
 */
export function SidePanel({
  stack,
  onStack,
  face,
  folded,
  onFold,
  closeFolds = false,
  top: atTop = false,
}: {
  stack: PanelStack;
  onStack: OnStack;
  face: (entry: PanelEntry) => PanelFace;
  folded: boolean;
  onFold: (folded: boolean) => void;
  closeFolds?: boolean;
  /**
   * The panel stands at the window's top, its head in the row the OS draws the window's buttons over (a
   * room with panes has no title bar, decision 0025): the head keeps them clear at its end, a stretch
   * the window is moved by; folded, the rail starts under them.
   */
  top?: boolean;
}): JSX.Element | null {
  const t = useTokens();
  /**
   * The mouse's own back and forward buttons, and Alt+← / Alt+→, while the pointer or the focus is in the
   * panel (`panelStack.ts`' `historyButton` and `historyKey`). Listened for on the element itself:
   * react-native-web's text boxes stop a key from reaching a React handler above them, and Alt+← in a
   * box in the panel has to go back too.
   */
  const frame = useRef<unknown>(null);
  const live = useRef(onStack);
  live.current = onStack;
  const framed = !folded && topOf(stack) !== undefined;
  useEffect(() => {
    // Off the DOM (JaiRA for Windows) the window's root hears the keys and the buttons, wherever the
    // pointer or the focus is: there they walk the panel's history while it shows something.
    if (!isWeb) {
      if (!framed) return undefined;
      const offKey = onWindowKey((key) => {
        if (key.defaultPrevented) return;
        const step = historyKey(key);
        if (step === undefined) return;
        key.preventDefault();
        live.current(step);
      });
      const offButton = onWindowButton((button) => {
        const step = historyButton(button);
        if (step !== undefined) live.current(step);
      });
      return () => {
        offKey();
        offButton();
      };
    }
    const el = frame.current as HTMLElement | null;
    if (el === null || typeof el.addEventListener !== "function") return undefined;
    const take = (event: Event, step: ((stack: PanelStack) => PanelStack) | undefined): void => {
      if (step === undefined) return;
      event.preventDefault();
      live.current(step);
    };
    const onMouseUp = (event: MouseEvent): void => take(event, historyButton(event.button));
    const onKeyDown = (event: KeyboardEvent): void => take(event, historyKey(event));
    el.addEventListener("mouseup", onMouseUp);
    el.addEventListener("keydown", onKeyDown);
    return () => {
      el.removeEventListener("mouseup", onMouseUp);
      el.removeEventListener("keydown", onKeyDown);
    };
    // Attached again when the frame is drawn again (unfolded, or a stack that was empty).
  }, [framed]);
  /**
   * ← → Home End and Escape, while an item of a shown set is on top (`panelStack.ts`' `setKey`). Heard on
   * the whole window, not the frame: the item was opened by a press in the conversation, which keeps the
   * focus, and the person steps on from there. Not while a key goes to a text box or the editor, nor
   * while a menu or a dialog is open (Escape is its), nor once something else took the key.
   */
  const shownNow = useRef(stack);
  shownNow.current = stack;
  const inSet = framed && setPlaceOf(stack) !== undefined;
  useEffect(() => {
    if (!inSet) return undefined;
    // Off the DOM (JaiRA for Windows) the window's root hears the keys (`onWindowKey`); a key typed in a
    // box is the box's there too.
    if (!isWeb) {
      return onWindowKey((key) => {
        if (key.defaultPrevented || key.typing) return;
        const step = setKey(key as unknown as KeyboardEvent, shownNow.current);
        if (step === undefined) return;
        key.preventDefault();
        live.current(step);
      });
    }
    if (typeof document === "undefined") return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || typedInBox(event.target)) return;
      if (document.querySelector('[role="menu"], [role="dialog"]') !== null) return;
      const step = setKey(event, shownNow.current);
      if (step === undefined) return;
      event.preventDefault();
      live.current(step);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [inSet]);
  const offerName = stack.offer === null ? undefined : face(stack.offer).titleText;
  const top = topOf(stack);
  const root = stack.entries[0];
  const topFace = useMemo(() => (top === undefined ? undefined : face(top)), [top, face]);
  const tabbedAt = useMemo(() => {
    for (let i = stack.entries.length - 1; i >= 0; i--) if ("tab" in stack.entries[i]!) return i;
    return -1;
  }, [stack.entries]);
  const tabbed = tabbedAt < 0 ? undefined : tabbedAt === stack.entries.length - 1 ? topFace : face(stack.entries[tabbedAt]!);
  const rootFace = root === undefined ? undefined : root === top ? topFace : face(root);

  if (top === undefined || topFace === undefined) return null;
  if (folded) return <PanelRail stack={stack} face={rootFace} onStack={onStack} onUnfold={() => onFold(false)} top={atTop} />;

  const pushed = stack.entries.length > 1;
  const verbs = topFace.verbs ?? [];
  const next = stack.ahead[0];
  const ahead = next !== undefined ? <SpIcon icon="back" flip label={`Forward to ${crumbOf(next)}`} onPress={() => onStack(forward)} /> : null;
  const sub = (words: ReactNode, extra: Record<string, unknown> = {}): JSX.Element => (
    <Txt spec={{ voice: "app", scale: 0.92, color: "dim" }} ellip {...extra}>
      {words}
    </Txt>
  );
  const name = (
    <View flexDirection="row" alignItems="baseline" gap={8} minWidth={0}>
      <Txt spec={{ voice: "app", scale: 1.08, weight: 600, lineHeight: 1.3 }} ellip minWidth={0} flexShrink={1} {...(tip(topFace.titleText) as object)}>
        {topFace.title}
      </Txt>
      {pushed ? (
        <Txt spec={{ voice: "app", scale: 0.92, color: "dim" }} flexShrink={0}>
          {kindWordOf(top)}
        </Txt>
      ) : null}
    </View>
  );
  return (
    <View ref={frame as never} flex={1} flexDirection="column" minHeight={0}>
      {/*
        At the window's top the head stands in the band the window is moved by: a window that draws its
        own title row (JaiRA for Windows) moves by the whole band but for the controls a strip names, so
        its buttons say they stand in one (`DragStrip`); on web they say `no-drag`, which changes nothing.
      */}
      <DragStrip on={atTop && isDesktop}>
      <View flexDirection="row" alignItems="center" gap={8} minHeight={44} paddingTop={7} paddingRight={8} paddingBottom={7} paddingLeft={12} flexShrink={0} {...(edge(t, { bottom: 1 }) as object)}>
        {pushed ? (
          <>
            <SpIcon icon="back" label="Back" onPress={() => onStack(pop)} />
            {ahead}
            <View flex={1} minWidth={0} flexDirection="column" gap={1}>
              <View flexDirection="row" alignItems="baseline" gap={3} minWidth={0} overflow="hidden">
                {stack.entries.slice(0, -1).map((entry, i) => (
                  <View key={entry.key} flexDirection="row" alignItems="baseline" gap={3} minWidth={0}>
                    {i > 0 ? <Txt spec={{ voice: "app", scale: 0.9, color: "tok-hint" }}>›</Txt> : null}
                    <Press title={`Back to ${crumbOf(entry)}`} onPress={() => onStack((was) => popTo(was, i))} maxWidth={140} paddingHorizontal={2} borderRadius={3}>
                      {({ hovered }) => (
                        <Txt spec={{ voice: "app", scale: 0.9, color: hovered ? "accent" : "dim" }} ellip {...(hovered ? { textDecorationLine: "underline" } : {})}>
                          {i === 0 ? (rootFace?.titleText ?? crumbOf(entry)) : crumbOf(entry)}
                        </Txt>
                      )}
                    </Press>
                  </View>
                ))}
              </View>
              {name}
            </View>
          </>
        ) : (
          <>
            {ahead}
            {topFace.glyph !== undefined ? <View flexShrink={0}>{topFace.glyph}</View> : null}
            <View flex={1} minWidth={0} flexDirection="column" gap={1}>
              {name}
              {topFace.sub !== undefined ? sub(topFace.sub) : null}
            </View>
          </>
        )}
        {topFace.control !== undefined ? (
          <View flexDirection="row" alignItems="center" gap={4} flexShrink={0}>
            {topFace.control}
          </View>
        ) : null}
        {verbs.length > 0 ? (
          <View flexDirection="row" alignItems="center" gap={1} flexShrink={0}>
            {verbs.map((verb) => (
              <SpIcon key={verb.label} icon={verb.icon} label={verb.label} primary={verb.primary === true} danger={verb.danger === true} disabled={verb.disabled === true} onPress={verb.onClick} />
            ))}
          </View>
        ) : null}
        <FrameControls stack={stack} onStack={onStack} onFold={() => onFold(true)} closeFolds={closeFolds} />
        {atTop && isDesktop ? <View width={WINDOW_GUTTER.right(0) as never} alignSelf="stretch" flexShrink={0} marginVertical={-7} marginRight={-8} style={DRAG_REGION as never} /> : null}
      </View>
      </DragStrip>

      {pushed && topFace.sub !== undefined ? sub(topFace.sub, { flexShrink: 0, paddingVertical: 4, paddingHorizontal: 12, ...edge(t, { bottom: 1 }) }) : null}

      {stack.offer !== null ? (
        <View role="status" flexDirection="row" alignItems="center" gap={8} paddingTop={6} paddingRight={8} paddingBottom={6} paddingLeft={12} flexShrink={0} backgroundColor={colourOr(t, "tint-accent", "panel-2") as never} {...(edge(t, { bottom: 1 }) as object)}>
          <Icon name="pin" size={t.replayed ? Number(t.scaled("size-app", 0.95)) : 12} color={String(t.v("accent"))} />
          <Txt spec={{ voice: "app", scale: 0.95 }} ellip flex={1} minWidth={0}>
            <Txt spec={{ voice: "app", scale: 0.95, weight: 700 }}>{offerName ?? crumbOf(stack.offer)}</Txt> is selected
          </Txt>
          {/* A link: data at --size-data × 11/12, --accent, underlined under the pointer. */}
          <Press onPress={() => onStack(acceptOffer)} flexShrink={0}>
            {({ hovered }) => (
              <Txt spec={{ voice: "data", scale: 11 / 12, color: "accent" }} numberOfLines={1} {...(hovered ? { textDecorationLine: "underline" } : {})}>
                Show it here
              </Txt>
            )}
          </Press>
          <SpIcon icon="cross" label="Dismiss" onPress={() => onStack((was) => ({ ...was, offer: null, motion: "none" }))} />
        </View>
      ) : null}

      {topFace.guard !== undefined ? (
        <View flexShrink={0} paddingVertical={6} paddingHorizontal={12} backgroundColor={colourOr(t, "tint-warn", "panel-2") as never} {...(edge(t, { bottom: 1 }) as object)}>
          {topFace.guard}
        </View>
      ) : null}

      {topFace.full !== true && tabbed?.tabs !== undefined && tabbed.tabs.length > 0 ? (
        <PanelTabs tabs={tabbed.tabs} open={tabbedAt === stack.entries.length - 1 ? tabbed.tab : undefined} onTab={(id) => onStack((was) => setTab(was, id))} />
      ) : null}

      {topFace.scroll === false ? (
        <View key={`${top.key}|${"tab" in top ? top.tab : ""}`} flex={1} minHeight={0} flexDirection="column" overflow="hidden" {...((isWeb ? { "data-spmotion": bodyMotion(stack.motion) } : {}) as object)}>
          {topFace.body}
        </View>
      ) : (
        <ScrollView
          key={`${top.key}|${"tab" in top ? top.tab : ""}`}
          {...(scrollbarProps(t) as object)}
          {...((isWeb ? { dataSet: { ...(scrollbarProps(t) as { dataSet?: object }).dataSet, spmotion: bodyMotion(stack.motion) } } : {}) as object)}
          // `PLAIN_SCROLLER`: the body's scroller is not composited, so its text stays subpixel.
          style={{ flex: 1, minHeight: 0, ...PLAIN_SCROLLER } as never}
          // The scrolling body: a column the scroller's height at least (a body that fills it, as Changes
          // does, grows into it), padded 12 12 18, 14 between its blocks.
          contentContainerStyle={{ flexGrow: 1, flexDirection: "column", gap: 14, paddingTop: 12, paddingHorizontal: 12, paddingBottom: 18, ...PLAIN_SCROLLER } as never}
        >
          {topFace.body}
        </ScrollView>
      )}
    </View>
  );
}
