/**
 * Math in the markdown editor: found in the document, and drawn over it.
 *
 * What counts as math is `mathParse.ts`'s, the reading view's own rule, so the two cannot disagree about a
 * dollar. It is asked in two ways, because the editor's parser is incremental:
 *
 *  - **In a line** ({@link MATH_GRAMMAR}'s `MathInline`), as part of the grammar, which is what keeps the `_`
 *    and `*` of a formula from being emphasis.
 *  - **On lines of its own**, by {@link mathSpans}, from the document's text. Whether `$$` opens a block
 *    depends on a closer that may be any number of lines below, and the parser keeps the blocks above an
 *    edit as they were: one decided there would stay a paragraph after its closer was typed. The grammar's
 *    `MathBlock` reaches only to a blank line, and is there so that a `=` or a `-` starting a line of TeX is
 *    no heading and no list. Nothing asks it what is math.
 */
import { syntaxTree } from "@codemirror/language";
import { Facet, StateEffect, type EditorState } from "@codemirror/state";
import { ViewPlugin, WidgetType, type EditorView } from "@codemirror/view";
import type { SyntaxNode, Tree } from "@lezer/common";
import type { Element, Line, MarkdownConfig } from "@lezer/markdown";
import { drawingOf, typesetterHere, whenTypesetter } from "./math";
import { inlineMathAt, isMathFence, mathBlockAt, mathBlockCloser } from "./mathParse";
import { mathNode } from "./mathSvg";

const DOLLAR = 36;
const BACKSLASH = 92;

/** The markdown grammar's math. */
export const MATH_GRAMMAR: MarkdownConfig = {
  defineNodes: ["MathInline", { name: "MathBlock", block: true }],
  parseInline: [
    {
      name: "MathInline",
      before: "Escape",
      parse(cx, next, pos) {
        if (next !== DOLLAR && next !== BACKSLASH) return -1;
        const found = inlineMathAt(cx.text, pos - cx.offset);
        return found === undefined ? -1 : cx.addElement(cx.elt("MathInline", pos, cx.offset + found.end));
      },
    },
  ],
  parseBlock: [
    {
      name: "MathBlock",
      before: "FencedCode",
      endLeaf: (_cx, line) => opensBlock(line.text.slice(line.pos)),
      parse(cx, line) {
        if (!opensBlock(line.text.slice(line.pos))) return false;
        const from = cx.lineStart + line.pos;
        const start = cx.lineStart;
        const texts = [line.text.slice(line.pos)];
        // The same text with every container's marks blanked, so an offset in it is one in the document.
        let blanked = " ".repeat(line.pos) + texts[0]!;
        const marks: Element[] = [];
        const closed = (): boolean => mathBlockAt((n) => texts[n], 0)?.open === false;
        let done = closed();
        while (cx.nextLine() && !done && depthOf(line) >= cx.depth && line.text.slice(line.basePos).trim() !== "") {
          marks.push(...line.markers);
          texts.push(line.text.slice(line.basePos));
          blanked += `\n${" ".repeat(line.basePos)}${texts[texts.length - 1]!}`;
          done = closed();
        }
        const to = cx.prevLineEnd();
        if (done) {
          cx.addElement(cx.elt("MathBlock", from, to, marks));
          return true;
        }
        // Not math as far as this can see: the paragraph it would have been.
        const words = cx.parser.parseInline(blanked, start).filter((el) => !marks.some((m) => m.from < el.to && m.to > el.from));
        cx.addElement(cx.elt("Paragraph", from, to, [...marks, ...words].sort((a, b) => a.from - b.from)));
        return true;
      },
    },
  ],
};

/** How many of the open containers a line is still in. The package's own blocks end by it; its types leave it out. */
const depthOf = (line: Line): number => (line as Line & { depth: number }).depth;

/** Whether a line may open a block: it starts with an opener, and does not close it with words after. */
function opensBlock(text: string): boolean {
  return mathBlockCloser(text) !== undefined && mathBlockAt((n) => (n === 0 ? text : undefined), 0) !== undefined;
}

/** A formula in the document. */
export interface MathSpan {
  from: number;
  to: number;
  tex: string;
  display: boolean;
  /** What was written, for TeX that cannot be typeset. */
  source: string;
  /** In a line of text; or whole lines, between `$$`s or in a ```` ```math ```` fence. */
  kind: "inline" | "block" | "fence";
}

interface FoundMath {
  /** In document order, none within another. A table's are not here: the table draws its own cells. */
  spans: readonly MathSpan[];
  /** Whether there is any math at all, a table's included. */
  any: boolean;
}

const QUOTED = /^[ \t]*(?:>[ \t]?)*/;
const OPENER = /^([ \t]*(?:>[ \t]*)*)(?:\$\$|\\\[)/;
/** Where two dollars at the start of a line are not markdown's to read. */
const VERBATIM = new Set(["FencedCode", "CodeBlock", "HTMLBlock", "CommentBlock", "ProcessingInstructionBlock", "LinkReference", "Table"]);

function within(node: SyntaxNode | null, names: { has(name: string): boolean }): boolean {
  for (let at = node; at !== null; at = at.parent) if (names.has(at.name)) return true;
  return false;
}
const QUOTE = new Set(["Blockquote"]);
const TABLE = new Set(["Table"]);

/** A line without its first `depth` quote marks; undefined where it has fewer, and so is outside the quote. */
function unquoted(text: string, depth: number): string | undefined {
  let rest = text;
  for (let i = 0; i < depth; i += 1) {
    const mark = /^[ \t]*>[ \t]?/.exec(rest);
    if (mark === null) return undefined;
    rest = rest.slice(mark[0].length);
  }
  return rest;
}

/** Kept per tree: a caret that moves asks again, and only an edit or more parsing changes the answer. */
const FOUND = new WeakMap<Tree, { doc: EditorState["doc"]; found: FoundMath }>();

/** The document's formulas, as far as it is parsed. */
export function mathSpans(state: EditorState): FoundMath {
  const tree = syntaxTree(state);
  const kept = FOUND.get(tree);
  if (kept !== undefined && kept.doc === state.doc) return kept.found;
  const found = findMath(state, tree);
  FOUND.set(tree, { doc: state.doc, found });
  return found;
}

function findMath({ doc }: EditorState, tree: Tree): FoundMath {
  const blocks: MathSpan[] = [];
  let n = 0;
  let past = 0;
  for (const text of doc.iterLines()) {
    n += 1;
    const opener = n <= past ? null : OPENER.exec(text);
    if (opener === null) continue;
    const line = doc.line(n);
    const at = line.from + opener[1]!.length;
    if (at >= tree.length) break;
    if (within(tree.resolveInner(at, 1), VERBATIM)) continue;
    const depth = opener[1]!.split(">").length - 1;
    const block = mathBlockAt((k) => (k > doc.lines ? undefined : unquoted(doc.line(k).text, depth)), n);
    if (block === undefined || block.open) continue;
    past = block.next - 1;
    const to = doc.line(past).to;
    blocks.push({ from: line.from, to, tex: block.tex, display: true, source: doc.sliceString(line.from, to), kind: "block" });
  }

  const spans: MathSpan[] = [];
  let any = blocks.length > 0;
  let next = 0;
  tree.iterate({
    enter: (node) => {
      while (next < blocks.length && blocks[next]!.to < node.from) spans.push(blocks[next++]!);
      const block = blocks[next];
      if (block !== undefined && node.from >= block.from && node.to <= block.to) return false;
      if (node.name === "Image") return false;
      if (node.name === "FencedCode") {
        const info = node.node.getChild("CodeInfo");
        const body = node.node.getChild("CodeText");
        if (info === null || body === null || !isMathFence(doc.sliceString(info.from, info.to))) return false;
        const from = doc.lineAt(node.from).from;
        const to = doc.lineAt(node.to).to;
        const text = doc.sliceString(body.from, body.to);
        const tex = (within(node.node, QUOTE) ? text.replace(/\n[ \t]*(?:>[ \t]?)*/g, "\n") : text).trim();
        if (tex === "") return false;
        any = true;
        spans.push({ from, to, tex, display: true, source: doc.sliceString(from, to), kind: "fence" });
        return false;
      }
      if (node.name !== "MathInline") return undefined;
      any = true;
      if (within(node.node, TABLE)) return false;
      const written = doc.sliceString(node.from, node.to);
      // A formula over two lines of a quote has the second line's `>` in it.
      const source = written.includes("\n") && within(node.node, QUOTE) ? written.split("\n").map((l, i) => (i === 0 ? l : l.replace(QUOTED, ""))).join("\n") : written;
      const math = inlineMathAt(source, 0);
      if (math !== undefined) spans.push({ from: node.from, to: node.to, tex: math.tex, display: math.display, source, kind: "inline" });
      return false;
    },
  });
  spans.push(...blocks.slice(next));
  // Blocks are put in as the walk passes them, a step after an inline formula that starts beyond one may be.
  return { spans: spans.sort((a, b) => a.from - b.from), any };
}

// --- drawn ------------------------------------------------------------------

/**
 * A formula in the editor's place for its source.
 *
 * Typeset in {@link toDOM}, which is asked only for what is near the viewport: a long document's formulas are
 * not all set to show its first screen. TeX that cannot be read is its source, as in the reading view, and so
 * is all of it until the typesetter is here, when `ready` makes every one of these another widget.
 */
export class MathWidget extends WidgetType {
  private readonly ready = typesetterHere();
  /** What it stands for, read by the reading tests as the other widgets' `text` is. */
  readonly text: string;

  constructor(private readonly span: Pick<MathSpan, "tex" | "display" | "source" | "kind">) {
    super();
    this.text = span.tex;
  }

  eq(other: MathWidget): boolean {
    return other.ready === this.ready && other.span.source === this.span.source && other.span.kind === this.span.kind;
  }

  /** Before it is drawn: a line of text for each line of TeX, which is near for a matrix or an `aligned`. */
  override get estimatedHeight(): number {
    return this.span.kind === "inline" ? -1 : this.span.tex.split("\n").length * 22 + 16;
  }

  toDOM(): HTMLElement {
    const { tex, display, source, kind } = this.span;
    const el = document.createElement(kind === "inline" ? "span" : "div");
    el.className = kind === "inline" ? "cm-math" : "cm-math-block";
    el.appendChild(formula(tex, display, kind === "fence" ? tex : source));
    return el;
  }

  /** The editor's own: a click puts the caret there, and the source comes back, as for a table. */
  ignoreEvent(): boolean {
    return false;
  }
}

/** A formula's drawing, or its source where there is none. */
export function formula(tex: string, display: boolean, source: string): Node {
  const drawing = drawingOf(tex, display);
  return drawing == null ? document.createTextNode(source) : mathNode(drawing, tex);
}

/** The typesetter has come, so formulas can be drawn. */
export const mathReady = StateEffect.define<null>();

/** Asks for the typesetter once the document has a formula in it, and redraws when it is here. */
export const MATH_LOADER = ViewPlugin.define((view: EditorView) => {
  let stop: (() => void) | undefined;
  const ask = (): void => {
    if (stop !== undefined || typesetterHere() || !mathSpans(view.state).any) return;
    stop = whenTypesetter(() => view.dispatch({ effects: mathReady.of(null) }));
  };
  ask();
  return { update: ask, destroy: () => stop?.() };
});

/**
 * Where a change is being shown over the document (see `diffDecorations`). A formula changed is shown as
 * its source: the words struck and added are inside it, where a drawing would cover them.
 */
export const changedRanges = Facet.define<readonly (readonly [number, number])[], readonly (readonly [number, number])[]>({
  combine: (values) => values.flat(),
});
