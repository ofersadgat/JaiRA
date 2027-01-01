import type { Typeset } from "./math";

/**
 * On a phone and in JaiRA for Windows there is one bundle and no chunks: a `require` where it is first
 * needed leaves the module unread until then, and has it at once.
 */
export function loadTypesetter(ready: (typeset: Typeset) => void): void {
  ready((require("./mathTypeset") as typeof import("./mathTypeset")).typeset);
}
