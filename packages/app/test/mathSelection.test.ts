/**
 * A formula in a selection: which ones a selection reaches (`mathSelection.ts`), and what each is on the
 * clipboard (`math.ts`). That a drag in a page shows and copies them is the browser's to show, not this file's.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { copiedAs, copiedMath } from "../src/renderer/math";
import { selectedMath } from "../src/renderer/mathSelection";
import { MathSvg } from "../src/renderer/mathSvg";
import { typeset } from "../src/renderer/mathTypeset";

describe("what a formula is on the clipboard", () => {
  it("is what was written, its dollars or brackets with it", () => {
    expect(copiedMath("x^2", "$x^2$")).toBe("$x^2$");
    expect(copiedMath("x^2", "\\(x^2\\)")).toBe("\\(x^2\\)");
    expect(copiedMath("x^2", "$$\nx^2\n$$")).toBe("$$\nx^2\n$$");
  });

  it("is a formula still when it came from a ```math fence, whose source is bare TeX", () => {
    expect(copiedMath("x^2", "x^2")).toBe("$$\nx^2\n$$");
  });

  it("is said to JaiRA for Windows by the drawing's id, which its patched text view looks for", () => {
    expect(copiedAs("x^2", "$x^2$")).toBe("copy:$x^2$");
  });

  it("stands beside the drawing on web, where a selection finds it", () => {
    const html = renderToStaticMarkup(createElement(MathSvg, { drawing: typeset("x^2", false)!, tex: "x^2", source: "x^2" }));
    expect(html).toContain("data-math");
    expect(html).toContain("$$\nx^2\n$$");
    // Chromium selects nothing when a drag starts in such an element and goes up.
    expect(html).not.toContain("user-select");
  });
});

describe("which formulas a selection reaches", () => {
  const formulas = ["above", "first", "second", "below"];
  const over = (...reached: string[]) => ({ isCollapsed: false, rangeCount: 1, getRangeAt: () => ({ intersectsNode: (f: string) => reached.includes(f) }) });

  it("is every one it runs over, and no other", () => {
    expect([...selectedMath(formulas, over("first", "second"))]).toEqual(["first", "second"]);
  });

  it("is none with nothing selected", () => {
    expect(selectedMath(formulas, null).size).toBe(0);
    expect(selectedMath(formulas, { ...over("first"), isCollapsed: true }).size).toBe(0);
    expect(selectedMath(formulas, { ...over("first"), rangeCount: 0 }).size).toBe(0);
  });
});
