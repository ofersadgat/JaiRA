import { useEffect, type CSSProperties, type JSX } from "react";
import { MATH_SCALE, copiedMath, viewBoxOf, type MathDrawing } from "./math";
import { MATH_MARK, watchMathSelection } from "./mathSelection";

/**
 * There to be copied and searched, not seen: a selection over an outline copies nothing, and the formula
 * would be missing from what was pasted.
 */
const SOURCE: CSSProperties = { position: "absolute", left: 0, bottom: 0, width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)", whiteSpace: "pre" };

const em = (n: number): string => `${(n * MATH_SCALE).toFixed(4)}em`;

/**
 * A formula as an `<svg>` in its line of text: as large as the text (`em`), on its baseline, in its colour.
 * Both the islands' markdown and the universal tree's on web draw this.
 *
 * It is selected whole, as one letter is (`mathSelection.ts`): by a click, or by a selection that ends in it.
 */
export function MathSvg({ drawing, tex, source }: { drawing: MathDrawing; tex: string; source: string }): JSX.Element {
  const { width, ascent, depth, paths, texts } = drawing;
  useEffect(watchMathSelection, []);
  return (
    <span {...{ [MATH_MARK]: "" }} style={{ position: "relative", display: "inline-block", verticalAlign: em(-depth), lineHeight: 0, textTransform: "none", letterSpacing: "normal" }}>
      <svg role="img" aria-label={tex} viewBox={viewBoxOf(drawing)} style={{ display: "block", width: em(width), height: em(ascent + depth), overflow: "visible" }} fill="currentColor">
        {paths.map((p, i) => (
          <path key={i} d={p.d} {...(p.color !== undefined ? { fill: p.color } : {})} />
        ))}
        {texts.map((t, i) => (
          <text key={`t${i}`} x={t.x} y={t.y} fontSize={t.size} {...(t.color !== undefined ? { fill: t.color } : {})}>
            {t.text}
          </text>
        ))}
      </svg>
      <span aria-hidden style={SOURCE}>
        {copiedMath(tex, source)}
      </span>
    </span>
  );
}

const SVG = "http://www.w3.org/2000/svg";

/**
 * The same drawing as a DOM node, for the markdown editor's widgets, which must be whole when they are
 * measured and so cannot wait for React. No source beside it: the editor copies its document's own text.
 */
export function mathNode(drawing: MathDrawing, tex: string): SVGSVGElement {
  const { width, ascent, depth, paths, texts } = drawing;
  const svg = document.createElementNS(SVG, "svg");
  const set = (el: Element, attrs: Record<string, string | number | undefined>): void => {
    for (const [name, value] of Object.entries(attrs)) if (value !== undefined) el.setAttribute(name, String(value));
  };
  set(svg, { role: "img", "aria-label": tex, viewBox: viewBoxOf(drawing), fill: "currentColor" });
  Object.assign(svg.style, { display: "inline-block", width: em(width), height: em(ascent + depth), verticalAlign: em(-depth), overflow: "visible" });
  for (const p of paths) {
    const path = document.createElementNS(SVG, "path");
    set(path, { d: p.d, fill: p.color });
    svg.appendChild(path);
  }
  for (const t of texts) {
    const text = document.createElementNS(SVG, "text");
    set(text, { x: t.x, y: t.y, "font-size": t.size, fill: t.color });
    text.textContent = t.text;
    svg.appendChild(text);
  }
  svg.setAttribute(MATH_MARK, "");
  watchMathSelection();
  return svg;
}
