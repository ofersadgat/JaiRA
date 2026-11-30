import { forwardRef, useCallback, useEffect, useLayoutEffect, useRef, type ComponentType, type Ref } from "react";
// Asked for when a box is drawn, not when this module loads: it loads as part of `react-native` itself.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const flattenStyle = (style: unknown): Record<string, unknown> | undefined => require("react-native").StyleSheet.flatten(style);
// The real component, by its path: this module stands in for it wherever React Native for Windows
// imports it (`metro.config.js`), so it cannot import it by its name.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Original = require("react-native-windows/Libraries/Components/TextInput/TextInput.windows.js").default as ComponentType<Record<string, unknown>> & Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Commands = require("react-native-windows/Libraries/Components/TextInput/WindowsTextInputNativeComponent").Commands as {
  setTextAndSelection: (box: unknown, eventCount: number, text: string | null, start: number, end: number) => void;
};

/**
 * React Native for Windows' `TextInput`, mended over and over: the three below, and its face (`boxFace`),
 * a rounded fill's corners (`framed`) and `autoFocus`.
 *
 * - Its line breaks. Its box (RichEdit) ends a line with a bare carriage return (and Shift+Enter with
 *   a vertical tab, a soft break it does not even draw as one): a draft typed over
 *   three lines reached the engine as one ("line oneline twoline three"), and a file edited in a box
 *   would have been saved with CR line endings. The box keeps its own `\r` (what it is given is put in
 *   its terms, so the component's comparison of the value with the box's text still holds), and
 *   everything it says comes out with `\n`.
 * - A value that lags. A controlled box is handed back what it said a moment ago while the person has
 *   typed on (a draft kept and read back, a render behind the keys), and React Native for Windows
 *   puts that older text back in the box — a Shift+Enter typed quickly was lost. A value the box itself
 *   reported recently, which is not its latest, is such a lag: the box keeps what it has. A value it
 *   never reported (cleared on send, a mention put in) is the caller's, and goes in.
 * - A value after a submit. The box counts its submits and ends of editing among its events, and turns
 *   away a value given under an older count; the component counts only its changes. So a draft
 *   emptied on Enter stayed in the box. Here every event's count is kept, and a value the box has not
 *   got after one of those is given to it under the box's own count.
 */
/**
 * The box's face. Its text (RichEdit, drawn by DirectWrite) lays the app's bundled cut faces out with
 * lines 2.7 of the size apart (a GDI RichEdit lays the same files out at 1.3): a box of one line put
 * its text above its middle, cut off, and a box of several had a blank line under each. A cut face is
 * swapped for the system's at the cut's weight: Segoe UI for DM Sans, Consolas for JetBrains Mono.
 */
function boxFace(style: unknown): unknown {
  const flat = flattenStyle(style) as { fontFamily?: string } | undefined;
  const family = flat?.fontFamily;
  if (typeof family !== "string") return style;
  const cut = /^(DMSans|JetBrainsMono)_(\d+)/.exec(family);
  if (cut === null) return style;
  return [style, { fontFamily: cut[1] === "DMSans" ? "Segoe UI" : "Consolas", fontWeight: cut[2] }];
}

/** What of a box's style its frame keeps (`framed`): where it stands, how big, and how it is drawn. */
const FRAME = /^(margin|position|top|bottom|left|right|start|end|zIndex|flex|alignSelf|width|height|minWidth|maxWidth|minHeight|maxHeight|border|backgroundColor|opacity|transform|elevation|display)/;

/**
 * A rounded box with a fill, drawn by React Native for Windows, shows black in the corners outside its
 * rounding (its text's surface is square). Such a box is drawn as a frame - the fill, the border and the
 * rounding, cut to it - with the box inside it, clear: its style split between the two, or null.
 */
function framed(style: unknown, already: boolean): { frame: Record<string, unknown>; box: Record<string, unknown> } | null {
  const flat = flattenStyle(style);
  if (flat === undefined) return null;
  const rounded = Object.keys(flat).some((k) => /^border.*Radius$/.test(k) && Number(flat[k]) > 0);
  const filled = flat["backgroundColor"] !== undefined && flat["backgroundColor"] !== "transparent";
  // Once framed, always: the box put in or out of a frame would be a new box, and lose its focus.
  if (!already && (!rounded || !filled)) return null;
  const frame: Record<string, unknown> = { overflow: "hidden" };
  const box: Record<string, unknown> = { flexGrow: 1, backgroundColor: "transparent" };
  for (const [k, v] of Object.entries(flat)) (FRAME.test(k) ? frame : box)[k] = v;
  return { frame, box };
}

const toBox = (text: unknown): unknown => (typeof text === "string" ? text.replace(/\r\n|\n/g, "\r") : text);
// Shift+Enter in RichEdit is a soft break (U+000B, a vertical tab) where Enter is `\r`: the same new
// line to everyone else. Said back as `\n`, the box is then given its own `\r` in its place.
const fromBox = (text: string): string => text.replace(/\r\n?|\v/g, "\n");
const RECENT = 32;

type TextEvent = { nativeEvent: { text?: string; eventCount?: number } & Record<string, unknown> } & Record<string, unknown>;
const eventFromBox = (event: TextEvent): TextEvent =>
  typeof event?.nativeEvent?.text === "string" ? { ...event, nativeEvent: { ...event.nativeEvent, text: fromBox(event.nativeEvent.text) } } : event;

const TextInput = forwardRef(function TextInput(props: Record<string, unknown>, ref: Ref<unknown>) {
  /** What the box said, newest last. */
  const said = useRef<string[]>([]);
  /** The box's text as it last said it, in its own terms. */
  const raw = useRef<string | undefined>(undefined);
  /** The box's newest event count, and the newest of its changes (the one the component knows). */
  const count = useRef(0);
  const changeCount = useRef(0);
  const box = useRef<unknown>(null);
  const outward: Record<string, unknown> = {};
  let boxed: unknown = undefined;
  if ("value" in props) {
    let value = props["value"];
    const latest = said.current.at(-1);
    // Emptying it is always the caller's (a draft sent), whatever the box once said.
    if (typeof value === "string" && value !== "" && latest !== undefined && value !== latest && said.current.includes(value)) value = latest;
    boxed = toBox(value);
    outward["value"] = boxed;
  }
  if ("defaultValue" in props) outward["defaultValue"] = toBox(props["defaultValue"]);
  const onChangeText = props["onChangeText"] as ((text: string) => void) | undefined;
  outward["onChangeText"] = (text: string) => {
    raw.current = text;
    const said1 = fromBox(text);
    said.current = [...said.current.filter((t) => t !== said1).slice(-(RECENT - 1)), said1];
    onChangeText?.(said1);
  };
  for (const name of ["onChange", "onEndEditing", "onSubmitEditing"] as const) {
    const handler = props[name] as ((event: TextEvent) => void) | undefined;
    outward[name] = (event: TextEvent) => {
      const n = event?.nativeEvent?.eventCount;
      if (typeof n === "number") {
        count.current = Math.max(count.current, n);
        if (name === "onChange") changeCount.current = Math.max(changeCount.current, n);
      }
      handler?.(eventFromBox(event));
    };
  }

  // After a submit or an end of editing, the component's own `setTextAndSelection` is a count behind.
  useLayoutEffect(() => {
    if (typeof boxed !== "string" || box.current === null) return;
    if (count.current <= changeCount.current || raw.current === undefined || boxed === raw.current) return;
    Commands.setTextAndSelection(box.current, count.current, boxed, boxed.length, boxed.length);
    raw.current = boxed;
  });

  const setRef = useCallback(
    (instance: unknown) => {
      box.current = instance;
      if (typeof ref === "function") ref(instance);
      else if (ref !== null && ref !== undefined) (ref as { current: unknown }).current = instance;
    },
    [ref],
  );
  // `autoFocus` is not acted on here (a find field opened and typed into at once lost the keys).
  const autoFocus = props["autoFocus"] === true;
  useEffect(() => {
    if (!autoFocus) return undefined;
    const soon = setTimeout(() => (box.current as { focus?: () => void } | null)?.focus?.(), 0);
    return () => clearTimeout(soon);
  }, [autoFocus]);

  const wasFramed = useRef(false);
  const split = "style" in props ? framed(props["style"], wasFramed.current) : null;
  if (split !== null) wasFramed.current = true;
  if ("style" in props) outward["style"] = boxFace(split === null ? props["style"] : split.box);
  // Its focus ring off, as every view's is (`shims/View.tsx`: drawing one can abort the app).
  const input = <Original {...props} {...outward} enableFocusRing={props["enableFocusRing"] === true} ref={setRef} />;
  if (split === null) return input;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const View = require("react-native").View as ComponentType<Record<string, unknown>>;
  return <View style={split.frame}>{input}</View>;
});

// What callers reach through the component itself (`TextInput.State`, …).
for (const key of Object.keys(Original)) {
  if (!(key in TextInput)) (TextInput as unknown as Record<string, unknown>)[key] = Original[key];
}

export default TextInput;
