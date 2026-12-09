/**
 * Where a markdown link goes (`linkTargetOf`): a web page, a mail, or a file — a path's `:42` is a line,
 * not a scheme, and nothing a link may not open (`javascript:`) becomes a target.
 */
import { describe, expect, it } from "vitest";
import { linkTargetOf, parseMarkdown } from "../src/renderer/markdownParse";

describe("linkTargetOf", () => {
  it("reads web and mail addresses as they are", () => {
    expect(linkTargetOf("https://example.com/a?b=1#c")).toEqual({ kind: "web", url: "https://example.com/a?b=1#c" });
    expect(linkTargetOf("http://localhost:3000")).toEqual({ kind: "web", url: "http://localhost:3000" });
    expect(linkTargetOf("mailto:someone@example.com")).toEqual({ kind: "mail", url: "mailto:someone@example.com" });
  });

  it("reads a relative path, with its line and column", () => {
    expect(linkTargetOf("src/foo.ts")).toEqual({ kind: "file", path: "src/foo.ts", href: "src/foo.ts" });
    expect(linkTargetOf("src/foo.ts:42")).toMatchObject({ kind: "file", path: "src/foo.ts", line: 42 });
    expect(linkTargetOf("foo.ts:42:7")).toMatchObject({ kind: "file", path: "foo.ts", line: 42, column: 7 });
    expect(linkTargetOf("src/foo.ts#L12")).toMatchObject({ kind: "file", path: "src/foo.ts", line: 12 });
    expect(linkTargetOf("../docs/a%20b.md")).toMatchObject({ kind: "file", path: "../docs/a b.md" });
  });

  it("reads absolute paths: a drive, a root, a file: URL, a backslash", () => {
    expect(linkTargetOf("C:/work/x.md")).toMatchObject({ kind: "file", path: "C:/work/x.md" });
    expect(linkTargetOf("C:%5Cwork%5Cx.md:3")).toMatchObject({ kind: "file", path: "C:/work/x.md", line: 3 });
    expect(linkTargetOf("/home/me/x.md")).toMatchObject({ kind: "file", path: "/home/me/x.md" });
    expect(linkTargetOf("file:///C:/work/x.md")).toMatchObject({ kind: "file", path: "C:/work/x.md" });
    expect(linkTargetOf("file:///home/me/x.md")).toMatchObject({ kind: "file", path: "/home/me/x.md" });
  });

  it("gives nothing a link may not open, and nothing for an anchor in the page", () => {
    expect(linkTargetOf("javascript:alert(1)")).toBeUndefined();
    expect(linkTargetOf("java\tscript:alert(1)")).toBeUndefined();
    expect(linkTargetOf("vbscript:x")).toBeUndefined();
    expect(linkTargetOf("#heading")).toBeUndefined();
    expect(linkTargetOf("")).toBeUndefined();
    expect(linkTargetOf(null)).toBeUndefined();
  });

  it("lets a file: link through the parser, and still refuses javascript:", () => {
    const hrefs = (text: string): Array<string | null> =>
      parseMarkdown(text)
        .flatMap((t) => t.children ?? [])
        .filter((t) => t.type === "link_open")
        .map((t) => t.attrGet("href") as string | null);
    expect(hrefs("[a](file:///C:/x.md)")).toEqual(["file:///C:/x.md"]);
    expect(hrefs("[a](javascript:alert(1))")).toEqual([]);
  });
});
