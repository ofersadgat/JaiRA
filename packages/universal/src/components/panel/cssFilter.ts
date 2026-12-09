/**
 * A CSS `filter` of `brightness()` and `saturate()` worked into a colour, for a drawing that has no
 * filters of its own: `react-native-svg` off the web (`Svg.tsx`). A browser filters what a shape drew;
 * here the shape's paint is the filtered colour, which for a shape of flat colours draws the same. The
 * rail's lane lit under the pointer is one (`AgentRail.tsx`, `brightness(1.4) saturate(1.4)`).
 *
 * The functions are the Filter Effects spec's, applied in their order, each clamped to the colour's
 * range as a browser's are. A colour it cannot read (a name, `transparent`, a `var()`), and a filter
 * with anything else in it, come back as they were.
 */
export function filtered(colour: string, filter: string | undefined): string {
  if (filter === undefined) return colour;
  const steps = stepsOf(filter);
  const rgba = steps === null ? null : rgbaOf(colour);
  if (steps === null || rgba === null) return colour;
  let [r, g, b] = rgba;
  const clamp = (v: number): number => Math.min(255, Math.max(0, v));
  for (const { fn, amount } of steps) {
    if (fn === "brightness") {
      [r, g, b] = [clamp(r * amount), clamp(g * amount), clamp(b * amount)];
    } else {
      const s = amount;
      [r, g, b] = [
        clamp((0.213 + 0.787 * s) * r + (0.715 - 0.715 * s) * g + (0.072 - 0.072 * s) * b),
        clamp((0.213 - 0.213 * s) * r + (0.715 + 0.285 * s) * g + (0.072 - 0.072 * s) * b),
        clamp((0.213 - 0.213 * s) * r + (0.715 - 0.715 * s) * g + (0.072 + 0.928 * s) * b),
      ];
    }
  }
  const a = rgba[3];
  const [R, G, B] = [r, g, b].map(Math.round);
  return a === 1 ? `rgb(${R}, ${G}, ${B})` : `rgba(${R}, ${G}, ${B}, ${a})`;
}

type Step = { fn: "brightness" | "saturate"; amount: number };

function stepsOf(filter: string): Step[] | null {
  const steps: Step[] = [];
  const rest = filter.replace(/\b(brightness|saturate)\(\s*([\d.]+)(%?)\s*\)/g, (_all, fn: string, n: string, percent: string) => {
    steps.push({ fn: fn as Step["fn"], amount: Number(n) / (percent === "%" ? 100 : 1) });
    return "";
  });
  return rest.trim() === "" && steps.every((step) => Number.isFinite(step.amount)) ? steps : null;
}

function rgbaOf(colour: string): [number, number, number, number] | null {
  const c = colour.trim();
  const hex = /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.exec(c);
  if (hex !== null) {
    const h = hex[1]!;
    const full = h.length <= 4 ? [...h].map((d) => d + d).join("") : h;
    const n = (i: number): number => parseInt(full.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), full.length === 8 ? n(6) / 255 : 1];
  }
  const fn = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/i.exec(c);
  if (fn !== null) {
    const alpha = fn[4] === undefined ? 1 : Number(fn[4]) / (fn[5] === "%" ? 100 : 1);
    return [Number(fn[1]), Number(fn[2]), Number(fn[3]), alpha];
  }
  return null;
}
