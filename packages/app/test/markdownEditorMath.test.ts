/** Math in the markdown editor: what is drawn, what is source, and what the rest of the preview leaves alone. */
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { MATH_GRAMMAR, MathWidget, changedRanges, mathSpans } from "../src/renderer/editorMath";
import { fenceLanguage, marks } from "../src/renderer/markdownEditor";
import { parseMarkdown, type Token } from "../src/renderer/markdownParse";
import { fullyParsed } from "./fullyParsed";

const LANGUAGE = markdown({ base: markdownLanguage, codeLanguages: fenceLanguage, extensions: MATH_GRAMMAR });

/** The document as drawn: a formula as `⟨tex⟩`, or `⟦tex⟧` on lines of its own. */
function shown(doc: string, { caret, changed }: { caret?: number; changed?: [number, number][] } = {}): string {
  const state = fullyParsed({
    doc,
    ...(caret === undefined ? {} : { selection: { anchor: caret } }),
    extensions: [LANGUAGE, changedRanges.of(changed ?? [])],
  });
  let out = "";
  let at = 0;
  for (const cursor = marks(state, caret !== undefined).iter(); cursor.value !== null; cursor.next()) {
    const spec = cursor.value.spec as { widget?: { text?: string }; block?: boolean; class?: string };
    if (cursor.from === cursor.to || spec.class !== undefined) continue;
    // Two replacements over one character is what every case here must not have.
    expect(cursor.from).toBeGreaterThanOrEqual(at);
    const widget = spec.widget;
    const text = widget instanceof MathWidget ? (spec.block === true ? `⟦${widget.text}⟧` : `⟨${widget.text}⟩`) : spec.block === true ? "␟" : (widget?.text ?? "");
    out += doc.slice(at, cursor.from) + text;
    at = cursor.to;
  }
  return out + doc.slice(at);
}

const linesWith = (doc: string, cls: string, caret?: number): number[] => {
  const state = fullyParsed({ doc, ...(caret === undefined ? {} : { selection: { anchor: caret } }), extensions: [LANGUAGE] });
  const found: number[] = [];
  for (const c = marks(state, caret !== undefined).iter(); c.value !== null; c.next()) {
    if ((c.value.spec as { class?: string }).class?.split(" ").includes(cls) === true) found.push(state.doc.lineAt(c.from).number);
  }
  return found;
};

describe("a formula in a line", () => {
  it("is drawn in its place", () => {
    expect(shown("Euler: $e^{i\\pi} + 1 = 0$, and \\(x^2\\).")).toBe("Euler: ⟨e^{i\\pi} + 1 = 0⟩, and ⟨x^2⟩.");
  });

  it("keeps its `_` and `*` from being emphasis", () => {
    expect(shown("$a_1 * b_1$ and *then* $a_2 * b_2$")).toBe("⟨a_1 * b_1⟩ and then ⟨a_2 * b_2⟩");
  });

  it("is drawn inside bold, a heading, a list and a link", () => {
    expect(shown("**so $x$**")).toBe("so ⟨x⟩");
    expect(shown("## The $n$th")).toBe("The ⟨n⟩th");
    expect(shown("- $a$ is\n  $b$")).toBe("• ⟨a⟩ is ⟨b⟩");
    expect(shown("[the $x$ one](a.md)")).toBe("the ⟨x⟩ one");
  });

  it("leaves prices, variables and code alone", () => {
    for (const text of ["$5 and $10", "set $HOME:$PATH", "US$5 or CA$7"]) expect(shown(text)).toBe(text);
    expect(shown("`$x$` is code")).toBe("$x$ is code");
  });

  it("starts a paragraph whose lines still join", () => {
    expect(shown("$x$ is\nthe one\nwe want")).toBe("⟨x⟩ is the one we want");
  });

  it("may run over a line, in a quote too", () => {
    expect(shown("so $a +\nb$ is\nit")).toBe("so ⟨a +\nb⟩ is it");
    expect(shown("> so $a +\n> b$ is\n> it")).toBe("so ⟨a +\nb⟩ is it");
  });

  it("is source on the caret's line, and drawn on the others", () => {
    expect(shown("a $x$\n\nb $y$", { caret: 1 })).toBe("a $x$\n\nb ⟨y⟩");
  });

  it("is all source when the caret is in any line of it", () => {
    expect(shown("so $a +\n*b*$ is", { caret: 1 })).toBe("so $a +\n*b*$ is");
  });
});

describe("a formula on lines of its own", () => {
  const ALIGNED = "Then\n$$\n\\begin{aligned}\na &= b \\\\\n- c\n=\n# d\n\\end{aligned}\n$$\nso **it** is\ndone";

  it("is drawn whole, whatever its lines would be to markdown", () => {
    expect(shown(ALIGNED)).toBe("Then\n⟦\\begin{aligned}\na &= b \\\\\n- c\n=\n# d\n\\end{aligned}⟧\nso it is done");
  });

  it("does not make a heading of the words above it", () => {
    const names: string[] = [];
    syntaxTree(fullyParsed({ doc: ALIGNED, extensions: [LANGUAGE] })).iterate({ enter: (n) => void names.push(n.name) });
    expect(names).toContain("MathBlock");
    expect(names.filter((n) => /Heading|List/.test(n))).toEqual([]);
  });

  it("may hold a blank line, and be `\\[ … \\]`", () => {
    expect(shown("$$\na\n\n- b\n$$\nthen **c**")).toBe("⟦a\n\n- b⟧\nthen c");
    expect(shown("\\[\nx^2\n\\]")).toBe("⟦x^2⟧");
  });

  it("stands in a quote and a list item", () => {
    expect(shown("> so\n> $$\n> x\n> $$\n> **b**")).toBe("so\n⟦x⟧\nb");
    expect(linesWith("> $$\n> x\n> $$\n> after", "cm-quote-line")).toContain(4);
    expect(shown("- so\n\n  $$\n  x\n  $$\n- b")).toBe("• so\n\n⟦x⟧\n• b");
  });

  it("is banded source with the caret in it, and nothing in it is hidden", () => {
    const doc = "a\n\n$$\n**x**\n\n_y_\n$$\n\n**b**";
    expect(shown(doc, { caret: doc.indexOf("x") })).toBe(doc.replace("**b**", "b"));
    expect(linesWith(doc, "cm-math-line", doc.indexOf("x"))).toEqual([3, 4, 5, 6, 7]);
    expect(linesWith(doc, "cm-math-line")).toEqual([]);
  });

  it("is not math in a fence, or without an end", () => {
    expect(shown("```sh\n$$\nx\n$$\n```")).toBe("␟");
    expect(shown("$$ is the **pid**\nof it\n\nthen **b**")).toBe("$$ is the pid of it\n\nthen b");
  });

  it("takes a math fence, and no other", () => {
    expect(shown("```math\nx^2\n```")).toBe("⟦x^2⟧");
    expect(shown("```latex\nx^2\n```")).toBe("␟");
    expect(shown("```math\nx^2\n```", { caret: 9 })).toContain("x^2");
  });

  it("is found when its end is typed, over a parse that went before", () => {
    let state = fullyParsed({ doc: `$$\na\n\nmore\n\n${"words ".repeat(200)}\n\nb\n`, extensions: [LANGUAGE] });
    expect(mathSpans(state).spans).toEqual([]);
    state = state.update({ changes: { from: state.doc.length, insert: "$$" } }).state;
    expect(mathSpans(state).spans.map((s) => s.kind)).toEqual(["block"]);
    state = state.update({ changes: { from: state.doc.length - 2, to: state.doc.length } }).state;
    expect(mathSpans(state).spans).toEqual([]);
  });
});

describe("a change over a formula", () => {
  it("shows the formula's source, where the change is", () => {
    const doc = "a $x + y$ and $z$";
    expect(shown(doc, { changed: [[7, 8]] })).toBe(doc);
    expect(shown(`${doc}\n\nb $w$`, { changed: [[7, 8]] })).toBe(`${doc}\n\nb ⟨w⟩`);
    // A word cut at its edge leaves it drawn.
    expect(shown(doc, { changed: [[2, 2]] })).toBe("a ⟨x + y⟩ and ⟨z⟩");
  });
});

it("a table's formulas are the table's, and ask for the typesetter", () => {
  const found = mathSpans(fullyParsed({ doc: "| a | b |\n| --- | --- |\n| $x$ | 1 |", extensions: [LANGUAGE] }));
  expect(found).toEqual({ spans: [], any: true });
  expect(mathSpans(EditorState.create({ doc: "| $5 | b |\n| --- | --- |\n| 1 | 1 |", extensions: [LANGUAGE] })).any).toBe(false);
});

it("finds what the reading view finds", async () => {
  const { MATH } = (await import("../../client/src/specimens/mathText")) as { MATH: string };
  const read: string[] = [];
  const walk = (tokens: readonly Token[]): void => {
    for (const t of tokens) {
      if (t.type === "math_inline" || t.type === "math_block" || (t.type === "fence" && t.info.trim() === "math")) read.push(t.content.trim());
      if (t.children) walk(t.children);
    }
  };
  walk(parseMarkdown(MATH));
  const drawn = mathSpans(fullyParsed({ doc: MATH, extensions: [LANGUAGE] })).spans.map((s) => s.tex.trim());
  expect(read.length).toBeGreaterThan(5);
  // The table's are left out of the editor's: see above.
  const inTables = read.filter((tex) => !drawn.includes(tex));
  expect(drawn).toEqual(read.filter((tex) => drawn.includes(tex)));
  for (const tex of inTables) expect(MATH.split("\n").some((l) => l.startsWith("|") && l.includes(tex))).toBe(true);
});
