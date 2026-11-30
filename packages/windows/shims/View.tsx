import { forwardRef, type ComponentType, type Ref } from "react";
// The real component, by its path: this module stands in for it wherever React Native for Windows
// imports it (`metro.config.js`), so it cannot import it by its name.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Original = require("react-native-windows/Libraries/Components/View/View.windows.js").default as ComponentType<Record<string, unknown>> & Record<string, unknown>;

/**
 * React Native for Windows' `View`, with its own keyboard focus ring off unless asked for
 * (`enableFocusRing`).
 *
 * Drawing that ring killed the app: a Tab onto a rounded control (the third or fourth in the
 * sidebar) aborted the process (`ucrtbase!abort`, from `BorderPrimitive::TryUpdateSpecialBorderLayers`
 * under `ComponentView::hostFocusVisual`). The ring's border is a visual of its own, empty, but it is
 * inserted at the index the hosting view's border would take - 1 when that view has a background - so
 * the insert throws inside a `noexcept` function (react-native-windows 0.85.2, BorderPrimitive.cpp: the
 * constructor that makes its own root visual leaves `m_ownsRootVisual` false).
 */
const View = forwardRef(function View(props: Record<string, unknown>, ref: Ref<unknown>) {
  return <Original {...props} enableFocusRing={props["enableFocusRing"] === true} ref={ref} />;
});

// What callers reach through the component itself.
for (const key of Object.keys(Original)) {
  if (!(key in View)) (View as unknown as Record<string, unknown>)[key] = Original[key];
}
View.displayName = "View";

export default View;
