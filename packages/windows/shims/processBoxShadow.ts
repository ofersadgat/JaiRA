// The real processor, by its path: this module stands in for it wherever React Native for Windows
// imports it (`metro.config.js`), so it cannot import it by its name.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const original = require("react-native-windows/Libraries/StyleSheet/processBoxShadow.js").default as (raw: unknown) => Array<{ inset?: boolean }> | null | undefined;

/**
 * `boxShadow` for React Native for Windows, without its INSET shadows. The shared tree rings a chip, a
 * chosen row or a selected choice with `inset 0 0 0 1px <colour>` (a border inside the box, on web);
 * React Native for Windows draws no inset shadow, and drew each as a square fill under the box — under a
 * see-through chip, a solid block of the ring's colour. Here the rings go, and every outer shadow stays.
 */
export default function processBoxShadow(raw: unknown): Array<{ inset?: boolean }> | null | undefined {
  const shadows = original(raw);
  return shadows == null ? shadows : shadows.filter((shadow) => shadow.inset !== true);
}
