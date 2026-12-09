import { describe, expect, it } from "vitest";
import { filtered } from "../src/components/panel/cssFilter";

describe("a CSS filter worked into a colour", () => {
  it("brightens and saturates as a browser does, clamped at each step", () => {
    // brightness(1.4): 100,150,50 → 140,210,70; saturate(1.4) of that, by the spec's matrix.
    expect(filtered("rgb(100, 150, 50)", "brightness(1.4) saturate(1.4)")).toBe("rgb(122, 220, 24)");
    expect(filtered("#ffffff", "brightness(1.4) saturate(1.4)")).toBe("rgb(255, 255, 255)");
  });

  it("reads hex, short hex and alpha, and keeps the alpha", () => {
    expect(filtered("#646432", "brightness(2)")).toBe("rgb(200, 200, 100)");
    expect(filtered("#000", "brightness(2)")).toBe("rgb(0, 0, 0)");
    expect(filtered("rgba(10, 20, 30, 0.5)", "brightness(200%)")).toBe("rgba(20, 40, 60, 0.5)");
  });

  it("leaves alone what it cannot read", () => {
    expect(filtered("var(--rule)", "brightness(1.4)")).toBe("var(--rule)");
    expect(filtered("#123456", "blur(2px)")).toBe("#123456");
    expect(filtered("#123456", undefined)).toBe("#123456");
  });
});
