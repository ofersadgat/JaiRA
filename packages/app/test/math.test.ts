/**
 * Math in markdown: what is taken for a formula and what is left alone (`mathParse.ts`), what a formula is
 * drawn as (`mathTypeset.ts`), and what half of one shows while an answer streams (`markdownStream.ts`).
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import { Markdown } from "../src/renderer/markdown";
import { mathOf, parseMarkdown, type Token } from "../src/renderer/markdownParse";
import { StreamParse, closeInline, streamingText } from "../src/renderer/markdownStream";
import { typeset } from "../src/renderer/mathTypeset";

const flat = (tokens: readonly Token[]): Token[] => tokens.flatMap((t) => [t, ...flat(t.children ?? [])]);
/** Every formula a text holds: `[inline] x`, `[display] x`. */
const math = (text: string): string[] =>
  flat(parseMarkdown(text))
    .filter((t) => t.type === "math_inline" || t.type === "math_block")
    .map((t) => `[${mathOf(t).display ? "display" : "inline"}] ${t.content}`);

describe("what is math", () => {
  it("finds every way of writing it", () => {
    expect(math("Euler: $e^{i\\pi} + 1 = 0$, and \\(x_1\\).")).toEqual(["[inline] e^{i\\pi} + 1 = 0", "[inline] x_1"]);
    expect(math("$$\nx = 1\n$$")).toEqual(["[display] x = 1"]);
    expect(math("\\[\nx = 1\n\\]")).toEqual(["[display] x = 1"]);
    expect(math("$$x = 1$$")).toEqual(["[display] x = 1"]);
    expect(math("so $$x = 1$$ holds")).toEqual(["[display] x = 1"]);
    expect(math("$$a$$ and $$b$$")).toEqual(["[display] a", "[display] b"]);
    expect(math("$`a_b`$")).toEqual(["[inline] a_b"]);
    expect(math("公式$x$是, the $n$th, ($y$)")).toEqual(["[inline] x", "[inline] n", "[inline] y"]);
  });

  it("keeps the TeX whole, where markdown reads escapes, emphasis and headings", () => {
    expect(math("$$\n\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}\n$$")).toEqual(["[display] \\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}"]);
    expect(math("$a_1 * b_2 * c\\,d$")).toEqual(["[inline] a_1 * b_2 * c\\,d"]);
    expect(math("$$\nx\n=\ny\n$$")).toEqual(["[display] x\n=\ny"]);
    expect(math("$\\text{if $x$}$")).toEqual(["[inline] \\text{if $x$}"]);
  });

  it("stands in a list, a quote, a table, and straight after a line of text", () => {
    expect(math("- one\n\n  $$\n  x\n  $$\n- two")).toEqual(["[display] x"]);
    expect(math("> $$\n> x\n> y\n> $$")).toEqual(["[display] x\ny"]);
    expect(math("| a |\n| - |\n| $x^2$ |")).toEqual(["[inline] x^2"]);
    expect(math("we get\n$$\nx\n$$\nand so on")).toEqual(["[display] x"]);
  });

  it("puts the sentence's full stop at the formula's end", () => {
    expect(math("$$x = 1$$.")).toEqual(["[display] x = 1."]);
  });
});

describe("what is not", () => {
  it.each([
    "It costs $5 and $10.",
    "from $5-$10, or ($6)",
    "between $5k/mo (was $9) and US$5",
    "$HOME:$PATH and $HOME/bin",
    "a lone $ sign, $ 5 $",
    "\\$x^2\\$",
    "`$x^2$`",
    "```sh\necho $A_B$\n```",
    "$a `code` b$",
    "\\(see below\\) and \\[a note\\]",
    "\\[ \\] todo",
    "$$ never closed\n\nand a paragraph",
  ])("leaves %j alone", (text) => {
    expect(math(text)).toEqual([]);
  });

  it("does not let an unclosed $$ take the document", () => {
    const types = parseMarkdown("$$\nx\n\n# Heading\n").map((t) => t.type);
    expect(types).toContain("heading_open");
  });
});

describe("a formula, typeset", () => {
  it("is outlines in a box on the baseline", () => {
    const x = typeset("x", false);
    expect(x.paths).toHaveLength(1);
    expect(x.paths[0]!.d).toMatch(/^M[-\d]/);
    expect(x.width).toBeCloseTo(0.572, 2);
    expect(x.ascent).toBeGreaterThan(0.4);
    expect(x.depth).toBeLessThan(0.05);
  });

  it.each([
    "x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}",
    "\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}",
    "\\sum_{n=1}^{\\infty} \\frac{1}{n^2} = \\frac{\\pi^2}{6}\n\\qquad\n\\det\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix} = ad - bc",
    "\\begin{aligned}\n\\nabla \\cdot \\mathbf{E} &= \\frac{\\rho}{\\varepsilon_0} \\\\\n\\nabla \\times \\mathbf{B} &= \\mu_0 \\mathbf{J}\n\\end{aligned}",
    "\\begin{cases} 1 & x > 0 \\\\ 0 & \\text{otherwise} \\end{cases}",
    "\\left\\{\\begin{matrix}a\\\\b\\\\c\\\\d\\\\e\\\\f\\end{matrix}\\right.",
    "\\begin{array}{|c:c|}\\hline a&b\\\\\\hline\\end{array}",
    "\\xrightarrow{\\text{long label over it}} \\overbrace{a+b+c+d+e+f+g}^{n}",
    "\\cancel{x} \\boxed{y} \\cancelto{0}{z}",
    "\\ce{2H2 + O2 -> 2H2O}",
    "\\operatorname{argmax}_x \\mathbb{R} \\mathcal{L} \\mathfrak{g} \\hat{x} \\vec{v} \\widetilde{abc}",
  ])("reads %j, and draws nothing far outside its box", (tex) => {
    for (const display of [true, false]) {
      const { width, ascent, depth, paths } = typeset(tex, display);
      expect(paths.length).toBeGreaterThan(0);
      const n = paths.flatMap((p) => (p.d.match(/-?\d+/g) ?? []).map(Number));
      expect(n.some(Number.isNaN)).toBe(false);
      const [xs, ys] = [n.filter((_, i) => i % 2 === 0), n.filter((_, i) => i % 2 === 1)];
      expect(Math.min(...xs)).toBeGreaterThan(-150);
      expect(Math.max(...xs)).toBeLessThan(width * 1000 + 150);
      expect(Math.min(...ys)).toBeGreaterThan(-ascent * 1000 - 150);
      expect(Math.max(...ys)).toBeLessThan(depth * 1000 + 150);
    }
  });

  it("keeps a colour, and takes none that is not a colour", () => {
    expect(typeset("a \\color{red}{b}", false).paths.map((p) => p.color)).toEqual([undefined, "red"]);
    expect(typeset("\\color{url(https://example.com/a)}{b}", false).paths.map((p) => p.color)).toEqual([undefined]);
  });

  it("leaves letters the math font has none of to the page's font", () => {
    expect(typeset("\\text{日本}", false).texts.map((t) => t.text).join("")).toBe("日本");
  });

  it("sets a numbered formula in the middle, its number at the end", () => {
    const { width, paths } = typeset("x\\tag{1}", true);
    const xs = paths.flatMap((p) => (p.d.match(/-?\d+/g) ?? []).map(Number)).filter((_, i) => i % 2 === 0);
    expect(Math.min(...xs)).toBeGreaterThan(width * 300);
    expect(Math.max(...xs)).toBeGreaterThan(width * 900);
    expect(Math.max(...xs)).toBeLessThanOrEqual(width * 1000 + 1);
  });

  it("refuses what it cannot read, and what could reach the page", () => {
    for (const tex of ["\\frac{1}", "\\nosuchthing", "\\href{https://example.com}{x}", "\\require{html}x", "\\class{a}{x}"]) expect(() => typeset(tex, false)).toThrow();
  });

  it("keeps one formula's definitions from the next", () => {
    expect(typeset("\\newcommand{\\foo}{x}\\foo", false).paths).toHaveLength(1);
    expect(() => typeset("\\foo", false)).toThrow();
  });
});

describe("math while an answer streams", () => {
  it("holds a formula back until it is closed, and a price not at all", () => {
    expect(closeInline("so $x = \\frac{1")).toBe("so");
    expect(closeInline("so \\(x_1 + ")).toBe("so");
    expect(closeInline("so $a_1 * b$ is")).toBe("so $a_1 * b$ is");
    expect(closeInline("it costs $5 or")).toBe("it costs $5 or");
    expect(closeInline("**so $a_1$ is")).toBe("**so $a_1$ is**");
  });

  it("shows a display formula's source until it is closed, and tidies nothing in it", () => {
    const text = "Then\n\n$$\n\\frac{a_1";
    expect(streamingText(text)).toBe(text);
    const half = new StreamParse().parse(text);
    expect(half.open?.type).toBe("math_block");
    expect(half.open?.content).toBe("\\frac{a_1");
  });

  it("comes to the whole text's own formulas, however it is cut", () => {
    const text = "One $a_1$ and:\n\n$$\nx\n\n= y\n$$\n\nthen \\(b^2\\), for $5.\n\n\\[\nz = 1\n\\]\n\nEnd.\n";
    const stream = new StreamParse();
    let last = stream.parse("");
    for (let i = 1; i <= text.length; i += 1) last = stream.parse(streamingText(text.slice(0, i)));
    const seen = flat([...last.settled.flat(), ...last.tail]).filter((t) => t.type.startsWith("math_"));
    expect(seen.map((t) => t.content)).toEqual(flat(parseMarkdown(text)).filter((t) => t.type.startsWith("math_")).map((t) => t.content));
    expect(seen.map((t) => t.content)).toEqual(["a_1", "x\n\n= y", "b^2", "z = 1"]);
  });
});

describe("the reading", () => {
  const render = (text: string): string => renderToStaticMarkup(createElement(Markdown, { text }));

  it("is the source until the typesetter is here", () => {
    expect(render("so $x_1$ is")).toContain("<p>so $x_1$ is</p>");
  });

  describe("with it", () => {
    beforeAll(async () => {
      // The first formula drawn in a page asks for it; static markup runs no effects, so it is asked for here.
      const { loadTypesetter } = await import("../src/renderer/mathLoad");
      const { holdTypesetter } = await import("../src/renderer/math");
      await new Promise<void>((done) => loadTypesetter((t) => (holdTypesetter(t), done())));
    });

    it("is a picture that says its TeX, with the source there to copy", () => {
      const html = render("so $x_1$ is");
      expect(html).toContain('aria-label="x_1"');
      expect(html).toContain("<path d=");
      expect(html).toContain("$x_1$</span>");
    });

    it("draws a ```math fence, and leaves a ```latex one its source", () => {
      expect(render("```math\nx^2\n```")).toContain('class="md-math"');
      expect(render("```latex\nx^2\n```")).toContain('<pre class="language-latex">');
    });

    it("shows the source of TeX it cannot read", () => {
      expect(render("so $\\nosuchthing$ is")).toContain("<code>$\\nosuchthing$</code>");
    });
  });
});
