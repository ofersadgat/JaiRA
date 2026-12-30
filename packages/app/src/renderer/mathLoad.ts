import type { Typeset } from "./math";

/** The typesetter, in a chunk of its own on web. A failed load leaves formulas as their source. */
export function loadTypesetter(ready: (typeset: Typeset) => void): void {
  void import("./mathTypeset").then(
    (m) => ready(m.typeset),
    (error: unknown) => console.error("the math typesetter did not load", error),
  );
}
