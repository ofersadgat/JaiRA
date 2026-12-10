import { useRef, useState, type JSX } from "react";
import { TextInput, View as RNView, type HostInstance } from "react-native";
import { View, isWeb } from "@tamagui/core";
import { steppedSize } from "@jaira/ui/sizeStep";
import { PLAIN_SCROLLER, ENTER_KEEPS_FOCUS, Press, Txt, edge, font, lengthToken, placeholderColor } from "@mist-weaver-framework/ui";
import { useLook, useTokens } from "@mist-weaver-framework/ui";
import { ContextMenu, type MenuAt } from "../Menu";
import { ringWidth } from "@mist-weaver-framework/ui";
import { MenulistArrow } from "@mist-weaver-framework/ui";
import { selectKeyProps } from "@mist-weaver-framework/ui";
import { useReadingForm } from "../form/Field";

/**
 * The settings fields: `SelectInput`, `SizeStep` and `TextField`. How the first two look (the text
 * box's is at `TextField`):
 *
 *   the select           1px --line (hovered --rule), radius --control-radius, --bg, padding 6 9, app
 *                        at 12.5/12.5 in --text on a `normal` line (DM Sans: 1.3867); as wide as its
 *                        widest choice plus the menulist's arrow (`MenulistArrow`, the plain select's
 *                        too). Disabled: --dim on --panel-2, at 0.55.
 *   the size's box       row, centred, gap 5, padding 3 4 3 9, 1px --line, radius --control-radius,
 *                        --panel
 *   its number           34 wide, right-aligned, data-num (data 600 at 0.79, tabular) in --text
 *   the unit             data-faint
 *   a step's arrow       15×10, ▲ ▼ at 7px on a line of 1, --dim (hovered --text); at a limit 0.35
 */

/**
 * Chromium's menulist sets its text 4 in from the padding (measured in a 272-wide one: the text sits a
 * device pixel right of 3), and keeps room for its arrow after it: 40.6 wider than the text in all.
 * Its line is `normal` rounded UP to a whole pixel, the text centred in it.
 *
 * On web the width is Chromium's to the device pixel, as the plain select's is (`logs/Select.tsx`): the
 * widest choice rounded UP to a whole one, then 20 for the inset and the arrow — the Editor palette's
 * was a fifth of a pixel wide, and its words a device pixel to the left.
 */
const MENULIST_INSET = 4;
const MENULIST_ROOM = 40.6 - 18 - 2 - MENULIST_INSET;
const MENULIST_SNAPPED = 20 - MENULIST_INSET;

/** A closed set of choices. It opens a menu of them. */
export function SelectInput({
  value,
  options,
  onChange,
  disabled = false,
  fill = false,
}: {
  value: string;
  /** Each choice: its words, its value, and — for one that is listed but cannot be chosen — why. */
  options: ReadonlyArray<readonly [label: string, value: string, off?: { note: string }]>;
  onChange: (v: string) => void;
  disabled?: boolean | undefined;
  /** `width: 100%`, for one that is a field's control. */
  fill?: boolean;
}): JSX.Element {
  const t = useTokens();
  // In a reading (`useReadingForm`): no ground or ring, --text; a disabled one's 0.55 stays.
  const reading = useReadingForm();
  const box = useRef<HostInstance | null>(null);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  // The widest choice as laid out (web), rounded up to a whole device pixel below.
  const [widest, setWidest] = useState<number | null>(null);
  const device = isWeb ? ringWidth() : 1;
  const snapped = isWeb && !fill && widest !== null && widest > 0 ? Math.ceil(widest / device - 0.01) * device : undefined;
  const shown = options.find(([, v]) => v === value)?.[0] ?? "";
  const text = { voice: "app", scale: 1, lineHeight: 1.3867 } as const;
  const size = t.scaled("size-app", 1);
  const lineBox = typeof size === "number" ? size * 1.3867 : undefined;
  const open = (): void =>
    box.current?.measureInWindow((x, y, _w, h) =>
      setMenu({
        x,
        y: y + h + 3,
        items: options.map(([label, v, off]) => ({ label, checked: v === value, onSelect: () => onChange(v), ...(off !== undefined ? { disabled: true, note: off.note } : {}) })),
      }),
    );
  return (
    <RNView ref={box} collapsable={false} style={{ ...(fill ? { width: "100%", minWidth: 0 } : {}), ...PLAIN_SCROLLER } as never}>
      <Press
        onPress={open}
        disabled={disabled}
        {...({ role: "combobox" } as object)}
        // A closed `<select>`'s keys: the arrows step it, a letter finds a choice (`selectModel.ts`).
        {...(selectKeyProps(options.map(([label, v]) => ({ label, value: v })), value, onChange) as object)}
        label={shown}
        // The arrow is placed against it (`MenulistArrow`).
        position="relative"
        paddingVertical={6}
        paddingLeft={9 + MENULIST_INSET}
        paddingRight={9 + (snapped !== undefined ? MENULIST_SNAPPED : MENULIST_ROOM)}
        borderRadius={lengthToken(t, "control-radius", 7)}
        backgroundColor={(reading ? "transparent" : t.v(disabled ? "panel-2" : "bg")) as never}
        {...(disabled ? { opacity: 0.55 } : {})}
        box={({ hovered }) => edge(t, { top: 1, right: 1, bottom: 1, left: 1 }, reading ? "rgba(0, 0, 0, 0)" : hovered && !disabled ? "rule" : "line")}
      >
        {/* Every choice, laid out and not drawn: the box is as wide as the widest, as a <select> is. */}
        <View height={0} overflow="hidden" alignSelf="flex-start" aria-hidden {...(snapped !== undefined ? { width: snapped } : {})}>
          <View alignSelf="flex-start" {...(isWeb ? { onLayout: (e: { nativeEvent: { layout: { width: number } } }) => setWidest(e.nativeEvent.layout.width) } : {})}>
            {options.map(([label]) => (
              <Txt key={label} spec={text} numberOfLines={1}>
                {label}
              </Txt>
            ))}
          </View>
        </View>
        <View minHeight={typeof lineBox === "number" ? Math.ceil(lineBox) : undefined} justifyContent="center">
          <Txt spec={{ ...text, color: disabled && !reading ? "dim" : "text" }} numberOfLines={1}>
            {shown}
          </Txt>
        </View>
        <MenulistArrow color={disabled && !reading ? "dim" : "text"} />
      </Press>
      {menu !== null ? <ContextMenu anchor={menu} onClose={() => setMenu(null)} /> : null}
    </RNView>
  );
}

/** A size as a number and a stepper. */
export function SizeStep({
  value,
  limits,
  by = 0.5,
  unit = "px",
  disabled = false,
  onChange,
}: {
  value: number;
  limits: { min: number; max: number };
  by?: number;
  unit?: string;
  disabled?: boolean | undefined;
  onChange: (size: number) => void;
}): JSX.Element {
  const t = useTokens();
  const [draft, setDraft] = useState<string | null>(null);
  const step = (direction: number): void => onChange(steppedSize(value, direction, by, limits));
  const arrow = (glyph: string, direction: number, title: string, off: boolean): JSX.Element => (
    <Press onPress={() => step(direction)} disabled={off} title={title} label={title} width={15} height={10} alignItems="center" justifyContent="center" {...(off ? { opacity: 0.35 } : {})}>
      {({ hovered }) => (
        <Txt spec={{ voice: "app", scale: 1, lineHeight: { px: 7 }, color: hovered && !off ? "text" : "dim" }} fontSize={7} textAlign="center">
          {glyph}
        </Txt>
      )}
    </Press>
  );
  return (
    <View
      flexDirection="row"
      alignItems="center"
      gap={5}
      flexShrink={0}
      paddingTop={3}
      paddingRight={4}
      paddingBottom={3}
      paddingLeft={9}
      borderRadius={lengthToken(t, "control-radius", 7)}
      backgroundColor={t.v("panel") as never}
      {...(edge(t, { top: 1, right: 1, bottom: 1, left: 1 }) as object)}
      {...(disabled ? { opacity: 0.55 } : {})}
    >
      <TextInput {...(ENTER_KEEPS_FOCUS as object)}
        value={draft ?? String(value)}
        editable={!disabled}
        inputMode="decimal"
        onChangeText={(text) => {
          setDraft(text);
          const n = Number(text);
          if (text.trim() !== "" && Number.isFinite(n)) onChange(n);
        }}
        onBlur={() => setDraft(null)}
        // As in a number box, ↑ and ↓ step it, as the arrows beside it do (a keyboard's; a phone has the arrows).
        onKeyPress={(e) => {
          const key = e.nativeEvent.key;
          if (disabled || (key !== "ArrowUp" && key !== "ArrowDown")) return;
          (e as unknown as { preventDefault?: () => void }).preventDefault?.();
          setDraft(null);
          step(key === "ArrowUp" ? 1 : -1);
        }}
        style={{ ...(font(t, { voice: "data", scale: 0.79, weight: 600, tabular: true }) as object), width: 34, padding: 0, borderWidth: 0, textAlign: "right", backgroundColor: "transparent" } as never}
      />
      <Txt register="data-faint">{unit}</Txt>
      <View flexDirection="column" flexShrink={0}>
        {arrow("▲", 1, `larger (max ${limits.max})`, disabled || value >= limits.max)}
        {arrow("▼", -1, `smaller (min ${limits.min})`, disabled || value <= limits.min)}
      </View>
    </View>
  );
}

/**
 * A plain text box — app at 12.5/12.5 on the body's 1.5 line, --text on --bg, 1px --line (hovered
 * --rule), radius --control-radius, padding 6 9. With no width it is an <input>'s own: 20 characters,
 * 152 wide at 12.5px (10.56 × the size, and the padding and border). Disabled: 0.55 opacity, --dim on
 * --panel-2.
 */
export function TextField({
  value,
  onChange,
  placeholder,
  disabled = false,
  mono = false,
  label,
  width,
  onBlur,
  onSubmit,
  secure = false,
  autoFocus = false,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string | undefined;
  disabled?: boolean | undefined;
  mono?: boolean;
  label?: string | undefined;
  width?: number | string | undefined;
  onBlur?: (() => void) | undefined;
  onSubmit?: (() => void) | undefined;
  /** `type="password"`, as a secret's value box is: dots, and nothing for the browser to remember. */
  secure?: boolean;
  /** Takes the caret when it first draws: a field shown by pressing something that edits it. */
  autoFocus?: boolean;
}): JSX.Element {
  const t = useTokens();
  const look = useLook();
  const [hovered, setHovered] = useState(false);
  const spec = mono ? ({ voice: "data", scale: 1 } as const) : ({ voice: "app", scale: 1 } as const);
  const size = t.scaled(`size-${spec.voice}`, 1);
  // An <input>'s own width in Chromium: 152 at 12.5px, whatever the device's pixel ratio.
  const own = typeof size === "number" ? 10.56 * size + 20 : undefined;
  return (
    <TextInput {...(ENTER_KEEPS_FOCUS as object)}
      value={value}
      onChangeText={onChange}
      {...(placeholder !== undefined ? { placeholder, placeholderTextColor: placeholderColor("light") /* Chromium draws a placeholder #757575 under dark too, measured */ } : {})}
      editable={!disabled}
      {...(secure ? { secureTextEntry: true, autoComplete: "off" as const } : {})}
      {...(label !== undefined ? { accessibilityLabel: label } : {})}
      {...(onBlur !== undefined ? { onBlur } : {})}
      {...(onSubmit !== undefined ? { onSubmitEditing: onSubmit } : {})}
      {...(autoFocus ? { autoFocus: true } : {})}
      {...({ onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false) } as object)}
      style={
        {
          ...(font(t, { ...spec, color: disabled ? "dim" : "text" }) as object),
          ...(width !== undefined ? { width } : own !== undefined ? { width: own } : {}),
          minWidth: 0,
          paddingVertical: 6,
          paddingHorizontal: 9,
          borderWidth: 1,
          borderStyle: "solid",
          borderColor: t.v(hovered && !disabled ? "rule" : "line"),
          borderRadius: lengthToken(t, "control-radius", 7),
          backgroundColor: t.v(disabled ? "panel-2" : "bg"),
          ...(disabled ? { opacity: 0.55 } : {}),
        } as never
      }
    />
  );
}
