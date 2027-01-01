/**
 * Math in markdown, found: the TeX between its delimiters, as two markdown-it rules.
 *
 *   inline    `$x^2$`, `\(x^2\)`, and GitHub's `` $`x^2`$ ``
 *   display   `$$ … $$` and `\[ … \]`, over any number of lines, or inside a line of text
 *
 * Rules of the parser rather than a pass over the text before or after it, because markdown reads TeX as
 * its own: `\\` and `\,` are escapes to it (a matrix lost its rows and `\,` its backslash), `_` and `*`
 * are emphasis, and a `=` alone on a line makes the line above it a heading. A rule sees the source first,
 * and never sees a code span or a fence, which the parser has already taken. (A ```` ```math ```` fence is
 * a fence to the parser; {@link isMathFence} is what the two renderers ask of it.)
 *
 * What it finds is a `math_inline` or a `math_block` token: `content` is the TeX, `meta` a {@link MathMeta}.
 * Typesetting it is `mathTypeset.ts`'s.
 *
 * ## A dollar is usually a dollar
 *
 * `$5 and $10`, `$HOME:$PATH` and `US$5` have to stay as they are, so a `$` opens math only where it is not
 * against a word and something other than a space follows it, and closes it only after something other than a
 * space and not against a word. The FIRST `$` that could close decides: one that may not leaves the opener a
 * dollar. `\(` and `\[` are how markdown escapes a bracket, so what they hold must also look like TeX.
 */
import type MarkdownIt from "markdown-it";

/** What a math token carries besides its TeX. */
export interface MathMeta {
  /** Set on lines of its own, centred, rather than in the line of text. */
  display: boolean;
  /** The source as written, delimiters and all: what is shown when the TeX cannot be typeset. */
  source: string;
  /** The closing delimiter has not arrived (only when parsed as {@link MathEnv.streaming}). */
  open: boolean;
}

/** What `parseMarkdown` tells the rules. */
export interface MathEnv {
  /** The text is still being written: a display block with no end yet runs to the end, as a fence does. */
  streaming?: boolean;
}

/** An info string that says the fence holds TeX to typeset. `latex` and `tex` do not: they are source, quoted. */
export const isMathFence = (info: string): boolean => /^math$/i.test(info.trim().split(/\s+/)[0] ?? "");

/**
 * Whether what stands between `\(` and `\)` is TeX, not a bracket somebody escaped (`\(see below\)`): a
 * command, a script, a relation, or nothing longer than single letters and numbers (`x`, `n + 1`).
 */
function looksLikeTex(text: string): boolean {
  return /\\[a-zA-Z]|[\^=<>]|(?<!\\)_/.test(text) || (/[A-Za-z0-9]/.test(text) && !/[A-Za-z]{2}/.test(text) && !/[\\[\]`]/.test(text));
}

export interface InlineMath {
  tex: string;
  display: boolean;
  /** Where the source goes on after it. */
  end: number;
}

/** Where `closer` stands from `from` on, past TeX's own escapes (`\$`, `\\`) and outside any `{…}`. */
function closerAt(src: string, from: number, closer: string): number {
  let depth = 0;
  for (let i = from; i < src.length; i += 1) {
    // Before the escape, since `\)` and `\]` are written as one.
    if (depth === 0 && src.startsWith(closer, i)) return i;
    const ch = src[i];
    if (ch === "\\") i += 1;
    else if (ch === "{") depth += 1;
    else if (ch === "}") depth = Math.max(0, depth - 1);
    // A code span begins: the parser would have it, so the opener was not math.
    else if (ch === "`") return -1;
  }
  return -1;
}

const WORD = /[A-Za-z0-9_]/;
/** What may stand straight after a closing `$` though it is letters: `$n$th`, `$x$s`. */
const SUFFIX = /^(?:st|nd|rd|th|s)(?![A-Za-z0-9_])/;

/** The math that begins at `at`, if any does. */
export function inlineMathAt(src: string, at: number): InlineMath | undefined {
  const before = at === 0 ? "" : src[at - 1]!;
  if (src[at] === "\\") {
    const display = src[at + 1] === "[";
    if ((!display && src[at + 1] !== "(") || WORD.test(before)) return undefined;
    const close = closerAt(src, at + 2, display ? "\\]" : "\\)");
    if (close === -1) return undefined;
    const tex = src.slice(at + 2, close).trim();
    return tex !== "" && looksLikeTex(tex) ? { tex, display, end: close + 2 } : undefined;
  }
  if (src[at] !== "$" || before === "$") return undefined;
  if (src[at + 1] === "$") {
    const close = closerAt(src, at + 2, "$$");
    if (close === -1) return undefined;
    const tex = src.slice(at + 2, close).trim();
    return tex === "" ? undefined : { tex, display: true, end: close + 2 };
  }
  if (WORD.test(before)) return undefined;
  if (src[at + 1] === "`") {
    const close = src.indexOf("`$", at + 2);
    const tex = close === -1 ? "" : src.slice(at + 2, close).trim();
    return tex === "" ? undefined : { tex, display: false, end: close + 2 };
  }
  if (!/\S/.test(src[at + 1] ?? " ")) return undefined;
  const close = closerAt(src, at + 1, "$");
  if (close === -1 || /\s/.test(src[close - 1]!)) return undefined;
  const after = src.slice(close + 1, close + 5);
  if (after.startsWith("$") || (WORD.test(after[0] ?? "") && !SUFFIX.test(after))) return undefined;
  return { tex: src.slice(at + 1, close), display: false, end: close + 1 };
}

/**
 * Whether math begins at `at` whose end has not come yet, in a line still being written: an opener with
 * something only TeX has after it. `$5` is not one, and is drawn as it arrives.
 */
export function unfinishedMathAt(src: string, at: number): boolean {
  const before = at === 0 ? "" : src[at - 1]!;
  if (before === "$" || WORD.test(before)) return false;
  const opener = /^(?:\$\$?|\\[([])/.exec(src.slice(at, at + 2))?.[0];
  if (opener === undefined) return false;
  const rest = src.slice(at + opener.length);
  // Long past where an inline formula ends, it was never one: the words are not held back for it.
  if (rest.length > 240 || rest.includes("`") || (opener === "$" && !/^\S/.test(rest))) return false;
  return closerAt(rest, 0, opener === "\\(" ? "\\)" : opener === "\\[" ? "\\]" : opener) === -1 && /\\[a-zA-Z]|[\^_{]/.test(rest);
}

/** The delimiter that ends the display block this line begins, if it begins one. */
export function mathBlockCloser(line: string): "$$" | "\\]" | undefined {
  const text = line.trimStart();
  return text.startsWith("$$") ? "$$" : text.startsWith("\\[") ? "\\]" : undefined;
}

/**
 * A line's text up to the `closer` it ends with, or undefined when it does not end with it. A full stop or
 * comma after the closer belongs to the sentence the formula ends, and is set at the formula's end.
 */
export function mathLineEnd(line: string, closer: "$$" | "\\]"): string | undefined {
  const text = line.trimEnd();
  const mark = /[.,;:]$/.exec(text)?.[0] ?? "";
  const bare = mark === "" ? text : text.slice(0, -1).trimEnd();
  return bare.endsWith(closer) ? bare.slice(0, -closer.length) + mark : undefined;
}

/** A display block, read from its first line on. */
export interface MathBlockLines {
  tex: string;
  /** The line after its last. */
  next: number;
  /** The lines ran out before its closer came. */
  open: boolean;
}

/**
 * The display block that begins on line `start`, if one does. `lineAt` gives a line's text without what its
 * container puts before it, and undefined past the container's end. An `open` block is for the caller to
 * judge: text still arriving, or two dollars that were never math.
 */
export function mathBlockAt(lineAt: (n: number) => string | undefined, start: number): MathBlockLines | undefined {
  const first = (lineAt(start) ?? "").trimStart();
  const closer = mathBlockCloser(first);
  if (closer === undefined) return undefined;
  const lines: string[] = [];
  let next = start + 1;
  let open = false;
  const alone = mathLineEnd(first.slice(2), closer);
  if (alone !== undefined) {
    // `$$a$$ and $$b$$`: two formulas in a line, not one.
    if (alone.includes(closer)) return undefined;
    lines.push(alone);
  } else {
    // Closed in the middle of its line, with words after: a paragraph, and the inline rule's.
    if (first.slice(2).includes(closer)) return undefined;
    lines.push(first.slice(2));
    for (; ; next += 1) {
      const line = lineAt(next);
      if (line === undefined) {
        open = true;
        break;
      }
      const end = mathLineEnd(line, closer);
      if (end !== undefined) {
        lines.push(end);
        next += 1;
        break;
      }
      if (line.includes(closer)) return undefined;
      lines.push(line);
    }
  }
  const tex = lines.join("\n").trim();
  if ((tex === "" && !open) || (closer === "\\]" && !looksLikeTex(tex))) return undefined;
  return { tex, next, open };
}

/** Teach a parser the two rules. */
export function mathRules(md: InstanceType<typeof MarkdownIt>): void {
  md.inline.ruler.before("escape", "math_inline", (state, silent) => {
    const ch = state.src[state.pos];
    if (ch !== "$" && ch !== "\\") return false;
    const found = inlineMathAt(state.src.slice(0, state.posMax), state.pos);
    if (found === undefined) return false;
    if (!silent) {
      const token = state.push("math_inline", "math", 0);
      token.content = found.tex;
      token.meta = { display: found.display, source: state.src.slice(state.pos, found.end), open: false } satisfies MathMeta;
    }
    state.pos = found.end;
    return true;
  });

  md.block.ruler.before(
    "fence",
    "math_block",
    (state, startLine, endLine, silent) => {
      if (state.sCount[startLine]! - state.blkIndent >= 4) return false;
      const found = mathBlockAt((n) => {
        // The document's end, or the end of the list item or quote it stands in.
        if (n >= endLine || (n > startLine && state.sCount[n]! < state.blkIndent && !state.isEmpty(n))) return undefined;
        return state.src.slice(state.bMarks[n]! + state.tShift[n]!, state.eMarks[n]!);
      }, startLine);
      if (found === undefined) return false;
      const { tex, next, open } = found;
      if (open && (next < state.lineMax || (state.env as MathEnv).streaming !== true)) return false;
      if (silent) return true;

      const token = state.push("math_block", "math", 0);
      token.block = true;
      token.content = tex;
      token.map = [startLine, next];
      token.meta = { display: true, source: state.getLines(startLine, next, state.sCount[startLine]!, false), open } satisfies MathMeta;
      state.line = next;
      return true;
    },
    // What it may interrupt: a paragraph runs straight into its formula with no blank line between.
    { alt: ["paragraph", "reference", "blockquote", "list"] },
  );
}
