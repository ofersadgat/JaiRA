/**
 * TeX, typeset: a formula's outlines, which the page draws as one picture wherever it runs.
 *
 * MathJax's SVG output, because it is the one TeX renderer that needs no browser: it is JavaScript that
 * answers with the outlines of the glyphs. KaTeX answers with HTML, its own style sheet and twenty web
 * fonts, which a phone or JaiRA for Windows could only show in a WebView.
 *
 * MathJax draws a tree of `<g transform>`s holding a path a glyph. Drawn as it is, a formula would be a
 * hundred native views, so {@link flatten} works every transform into the outlines and joins them: one path
 * a colour, and a second for its straight rules. Units are thousandths of an em.
 *
 * Heavy (1.5 MB, two thirds of it outlines), so nothing imports this but `mathLoad.ts`, which the first
 * formula calls.
 */
import { liteAdaptor } from "mathjax-full/js/adaptors/liteAdaptor.js";
import type { LiteElement } from "mathjax-full/js/adaptors/lite/Element.js";
import { RegisterHTMLHandler } from "mathjax-full/js/handlers/html.js";
import { TeX } from "mathjax-full/js/input/tex.js";
import "mathjax-full/js/input/tex/base/BaseConfiguration.js";
import "mathjax-full/js/input/tex/ams/AmsConfiguration.js";
import "mathjax-full/js/input/tex/boldsymbol/BoldsymbolConfiguration.js";
import "mathjax-full/js/input/tex/braket/BraketConfiguration.js";
import "mathjax-full/js/input/tex/cancel/CancelConfiguration.js";
import "mathjax-full/js/input/tex/cases/CasesConfiguration.js";
import "mathjax-full/js/input/tex/color/ColorConfiguration.js";
import "mathjax-full/js/input/tex/gensymb/GensymbConfiguration.js";
import "mathjax-full/js/input/tex/mathtools/MathtoolsConfiguration.js";
import "mathjax-full/js/input/tex/mhchem/MhchemConfiguration.js";
import "mathjax-full/js/input/tex/newcommand/NewcommandConfiguration.js";
import "mathjax-full/js/input/tex/textmacros/TextMacrosConfiguration.js";
import "mathjax-full/js/input/tex/upgreek/UpgreekConfiguration.js";
import { mathjax } from "mathjax-full/js/mathjax.js";
import { SVG } from "mathjax-full/js/output/svg.js";
import type { MathDrawing, MathPath, MathText } from "./math";

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);

/**
 * What TeX may use. Not MathJax's `html` (links, classes and styles of the formula's choosing) nor `require`
 * and `autoload`, which would bring it back: a formula is no more trusted than the rest of the document.
 */
const PACKAGES = ["base", "ams", "boldsymbol", "braket", "cancel", "cases", "color", "gensymb", "mathtools", "mhchem", "newcommand", "textmacros", "upgreek"];

const typesetter = () =>
  mathjax.document("", {
    InputJax: new TeX({
      packages: PACKAGES,
      // Two formulas of one page may carry one label; nothing here links to either.
      ignoreDuplicateLabels: true,
      // Thrown rather than drawn: a formula that cannot be read is shown as its source.
      formatError: (_jax: unknown, error: Error) => {
        throw error;
      },
    }),
    OutputJax: new SVG({ fontCache: "none" }),
  });

let shared: ReturnType<typeof typesetter> | undefined;
/** A formula that defines something of its own gets a typesetter of its own, or the next would have it too. */
const DEFINES = /\\(?:def|let|(?:re)?new(?:command|environment)|DeclareMathOperator|DeclarePaired|definecolor|newtagform)/;

/** A formula's drawing. Throws where the TeX cannot be read. */
export function typeset(tex: string, display: boolean): MathDrawing {
  const doc = DEFINES.test(tex) ? typesetter() : (shared ??= typesetter());
  const container = doc.convert(tex, { display, em: 16, ex: 8, containerWidth: 1280 }) as LiteElement;
  return flatten(container.children.find((c) => c.kind === "svg") as LiteElement);
}

// --- the tree, flattened ----------------------------------------------------------------------------

/** x' = a·x + c·y + e, y' = b·x + d·y + f, as SVG writes it. */
type Matrix = readonly [number, number, number, number, number, number];
type Point = readonly [number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

const times = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
const at = (m: Matrix, [x, y]: Point): Point => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

const numbers = (text: string): number[] => (text.match(/-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/gi) ?? []).map(Number);

function matrixOf(transform: string | undefined): Matrix {
  let m = IDENTITY;
  for (const [, name, args] of (transform ?? "").matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const n = numbers(args!);
    if (name === "translate") m = times(m, [1, 0, 0, 1, n[0] ?? 0, n[1] ?? 0]);
    else if (name === "scale") m = times(m, [n[0] ?? 1, 0, 0, n[1] ?? n[0] ?? 1, 0, 0]);
    else if (name === "matrix" && n.length === 6) m = times(m, n as unknown as Matrix);
    else if (name === "rotate") {
      const [r, x, y] = [((n[0] ?? 0) * Math.PI) / 180, n[1] ?? 0, n[2] ?? 0];
      m = times(times(times(m, [1, 0, 0, 1, x, y]), [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]), [1, 0, 0, 1, -x, -y]);
    } else throw new Error(`a transform this does not know: ${name}`);
  }
  return m;
}

/** A rectangle, as its left, top, right and bottom. */
type Rect = readonly [number, number, number, number];
const boundsOf = (points: readonly Point[]): Rect => [
  Math.min(...points.map((p) => p[0])),
  Math.min(...points.map((p) => p[1])),
  Math.max(...points.map((p) => p[0])),
  Math.max(...points.map((p) => p[1])),
];
const corners = ([l, t, r, b]: Rect): Point[] => [[l, t], [r, t], [r, b], [l, b]];

/** Twice a polygon's signed area: which way round it goes. */
const turn = (p: readonly Point[]): number => p.reduce((sum, [x, y], i) => sum + x * p[(i + 1) % p.length]![1] - p[(i + 1) % p.length]![0] * y, 0);

const say = ([x, y]: Point): string => `${Math.round(x)} ${Math.round(y)}`;
/** A polygon, gone round the way `like` says: overlapping outlines cancel where they go round opposite ways. */
const polygon = (points: readonly Point[], like: number): string => {
  const p = turn(points) * like < 0 ? [...points].reverse() : points;
  return `M${p.map(say).join("L")}Z`;
};

/** How many numbers each path command takes. */
const TAKES: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, Q: 4, T: 2, C: 6, S: 4, Z: 0 };

/**
 * An outline through a matrix, cut to `clip` where it has one. What MathJax clips is only ever a straight bar
 * — the piece a tall brace or a long arrow is stretched by, drawn too long — so a part that runs over the
 * edge is the rectangle of it inside.
 */
function outline(d: string, m: Matrix, clip: Rect | undefined): string {
  let out = "";
  let part = "";
  let points: Point[] = [];
  const done = (): void => {
    if (points.length > 0) {
      const [l, t, r, b] = boundsOf(points);
      if (clip === undefined || (l >= clip[0] - 1 && t >= clip[1] - 1 && r <= clip[2] + 1 && b <= clip[3] + 1)) out += part;
      else {
        const inside: Rect = [Math.max(l, clip[0]), Math.max(t, clip[1]), Math.min(r, clip[2]), Math.min(b, clip[3])];
        if (inside[2] > inside[0] && inside[3] > inside[1]) out += polygon(corners(inside), turn(points));
      }
    }
    part = "";
    points = [];
  };
  let [x, y] = [0, 0];
  for (const [, written, args] of d.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) {
    const command = written!.toUpperCase();
    // Lower case counts from where the pen is (an arrow's head; the glyphs are all upper).
    const relative = command !== written;
    const take = TAKES[command];
    if (take === undefined) throw new Error(`a path command this does not know: ${written}`);
    if (take === 0) {
      part += "Z";
      continue;
    }
    const n = numbers(args!);
    for (let i = 0; i + take <= n.length; i += take) {
      const a = n.slice(i, i + take);
      if (command === "M" && i === 0) done();
      const [ox, oy] = relative ? [x, y] : [0, 0];
      const local: Point[] = command === "H" ? [[ox + a[0]!, y]] : command === "V" ? [[x, oy + a[0]!]] : a.flatMap((v, k) => (k % 2 === 0 ? [[ox + v, oy + a[k + 1]!] as Point] : []));
      [x, y] = local[local.length - 1]!;
      const moved = local.map((p) => at(m, p));
      points.push(...moved);
      part += `${command === "H" || command === "V" || (command === "M" && i > 0) ? "L" : command}${moved.map(say).join(" ")}`;
    }
  }
  done();
  return out;
}

/** The straight line from `p` to `q`, `width` wide, as the rectangles it fills: one, or a dash's worth each. */
function rule(p: Point, q: Point, width: number, dash: readonly [number, number] | undefined): Point[][] {
  const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
  if (length === 0) return [];
  const [ux, uy] = [(q[0] - p[0]) / length, (q[1] - p[1]) / length];
  const [nx, ny] = [(-uy * width) / 2, (ux * width) / 2];
  const piece = (from: number, to: number): Point[] => {
    const [a, b]: [Point, Point] = [[p[0] + ux * from, p[1] + uy * from], [p[0] + ux * to, p[1] + uy * to]];
    return [[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]];
  };
  if (dash === undefined) return [piece(0, length)];
  const pieces: Point[][] = [];
  for (let from = 0; from < length; from += dash[0] + dash[1]) pieces.push(piece(from, Math.min(length, from + dash[0])));
  return pieces;
}

/** A table's rules take their width and dashes from MathJax's style sheet, which is not here: 70 wide, dashes of 140. */
const TABLE_RULE = 70;
const DASHES: Record<string, readonly [number, number]> = { "mjx-dashed": [140, 140], "mjx-dotted": [70, 140] };

/** A colour TeX may ask for by name or in hex; anything else (`url(…)`) is the text's own. */
const COLOR = /^(?:#[0-9a-f]{3,8}|[a-z]+)$/i;

/** What a drawing is made of so far, one entry a run of one colour, in the order it is painted. */
interface Run {
  color: string | undefined;
  glyphs: string;
  rules: string;
}

function flatten(svg: LiteElement): MathDrawing {
  const runs: Run[] = [];
  const texts: MathText[] = [];
  const run = (color: string | undefined): Run => {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.color === color) return last;
    const next: Run = { color, glyphs: "", rules: "" };
    runs.push(next);
    return next;
  };

  const box = numbers(String(svg.attributes["viewBox"] ?? ""));
  // A numbered formula (`\tag`) is as wide as its page in MathJax, and says the least it needs: that is
  // its width here, the formula in the middle and the number at the end.
  const numbered = box.length !== 4;
  const ex = (text: unknown): number => (numbers(String(text ?? ""))[0] ?? 0) * 442;
  const height = numbered ? ex(svg.attributes["height"]) : box[3]!;
  const width = numbered ? ex(/min-width:\s*([\d.]+)ex/.exec(String(svg.attributes["style"] ?? ""))?.[1]) : box[2]!;
  const outer = svg.children[0] as LiteElement;
  const ascent = numbered ? -matrixOf(/translate\([^)]*\)$/.exec(String(outer.attributes["transform"] ?? ""))?.[0])[5] : -box[1]!;

  const walk = (node: LiteElement, above: Matrix, inherited: string | undefined, clip: Rect | undefined): void => {
    if (node.kind.startsWith("#")) return;
    const own = (name: string): string | undefined => (node.attributes[name] === undefined ? undefined : String(node.attributes[name]));
    const num = (name: string): number => Number.parseFloat(own(name) ?? "0") || 0;
    const m = times(above, matrixOf(own("transform")));
    const fill = own("fill");
    const color = fill === undefined || fill === "none" ? inherited : fill === "currentColor" || !COLOR.test(fill) ? undefined : fill;
    const into = (kind: LiteElement["children"]): void => kind.forEach((c) => walk(c as LiteElement, m, color, clip));
    const draw = (shapes: readonly Point[][]): void => {
      for (const shape of shapes) run(color).rules += polygon(shape.map((p) => at(m, p)), 1);
    };
    switch (node.kind) {
      case "g":
        return into(node.children);
      case "path":
        run(color).glyphs += outline(own("d") ?? "", m, clip);
        return;
      case "rect": {
        const sides = corners([num("x"), num("y"), num("x") + num("width"), num("y") + num("height")]);
        const framed = own("data-frame") !== undefined;
        if (fill !== "none" && !framed) return draw([sides]);
        // A frame: its four sides, each run on to the corners' outsides.
        const wide = framed ? TABLE_RULE : num("stroke-width");
        const [l, t, r, b] = boundsOf(sides);
        const h = wide / 2;
        const dash = DASHES[own("class") ?? ""];
        return draw([rule([l - h, t], [r + h, t], wide, dash), rule([l - h, b], [r + h, b], wide, dash), rule([l, t - h], [l, b + h], wide, dash), rule([r, t - h], [r, b + h], wide, dash)].flat());
      }
      case "line":
        return draw(rule([num("x1"), num("y1")], [num("x2"), num("y2")], own("data-line") !== undefined ? TABLE_RULE : num("stroke-width"), DASHES[own("class") ?? ""]));
      case "polygon": {
        const n = numbers(own("points") ?? "");
        return draw([n.flatMap((v, i) => (i % 2 === 0 ? [[v, n[i + 1]!] as Point] : []))]);
      }
      // A letter MathJax has no outline for (`\text{日本}`): the page's own font draws it.
      case "text": {
        const [x, y] = at(m, [0, 0]);
        const text = node.children.map((c) => String((c as unknown as { value?: string }).value ?? "")).join("");
        texts.push({ text, x: Math.round(x), y: Math.round(y), size: Math.round(num("font-size") * Math.hypot(m[0], m[1])), ...(color !== undefined ? { color } : {}) });
        return;
      }
      case "svg": {
        const [vx, vy, vw, vh] = numbers(own("viewBox") ?? "") as [number, number, number, number];
        // A numbered formula's two halves, each in a box one unit wide that MathJax lets the page place.
        if (own("data-table") !== undefined || own("data-labels") !== undefined) {
          const x = own("data-table") !== undefined ? width / 2 - (vx + vw / 2) : width - (vx + vw);
          return node.children.forEach((c) => walk(c as LiteElement, [1, 0, 0, 1, x, 0], color, undefined));
        }
        const inner = times(m, [1, 0, 0, 1, num("x") - vx, num("y") - vy]);
        const window = boundsOf(corners([vx, vy, vx + vw, vy + vh]).map((p) => at(inner, p)));
        return node.children.forEach((c) => walk(c as LiteElement, inner, color, window));
      }
      default:
        throw new Error(`an element this does not know: ${node.kind}`);
    }
  };
  walk(outer, IDENTITY, undefined, undefined);

  const paths = runs.flatMap(({ color, glyphs, rules }): MathPath[] => [glyphs, rules].filter((d) => d !== "").map((d) => ({ d, ...(color !== undefined ? { color } : {}) })));
  return { width: width / 1000, ascent: ascent / 1000, depth: (height - ascent) / 1000, paths, texts };
}
