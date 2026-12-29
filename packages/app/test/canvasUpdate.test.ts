/**
 * An open canvas going on to a newer version in place (2026-12-29: "the entire canvas reloads and you lose
 * your position/zoom"): which artboards are drawn again, and what an editor takes from a version it is given.
 */
import { describe, expect, it } from "vitest";
import { artboardStamps, filesToTake, pageOn } from "../src/renderer/canvasUpdate";

const INDEX = "project/canvas.json";
const A = "project/A.dc.html";
const B = "project/B.dc.html";
const NONE: ReadonlySet<string> = new Set();

describe("an artboard's mark", () => {
  const files = { [INDEX]: "{}", [A]: "a", [B]: `<dc-import name="Card"></dc-import>`, "project/Card.dc.html": `<img src="/_blob/ab12">` };

  it("stays while another artboard comes, or the index changes", () => {
    const now = artboardStamps({ ...files, [INDEX]: "{ }", "project/New.dc.html": "n" });
    const was = artboardStamps(files);
    expect(now["A.dc.html"]).toBe(was["A.dc.html"]);
    expect(now["B.dc.html"]).toBe(was["B.dc.html"]);
  });

  it("moves with its own text, unless that is left out", () => {
    const next = { ...files, [A]: "b" };
    expect(artboardStamps(next)["A.dc.html"]).not.toBe(artboardStamps(files)["A.dc.html"]);
    expect(artboardStamps(next, false)["A.dc.html"]).toBe(artboardStamps(files, false)["A.dc.html"]);
  });

  it("moves with an artboard it imports, and with an asset that one names once it is there", () => {
    const was = artboardStamps(files, false);
    expect(artboardStamps({ ...files, "project/Card.dc.html": "other" }, false)["B.dc.html"]).not.toBe(was["B.dc.html"]);
    expect(artboardStamps({ ...files, "_blob/ab12": "data:image/png;base64,AA" }, false)["B.dc.html"]).not.toBe(was["B.dc.html"]);
  });

  it("is made of artboards that import one another without end", () => {
    const loop = { [A]: `<dc-import name="B">`, [B]: `<dc-import name="A">` };
    expect(Object.keys(artboardStamps(loop))).toEqual(["A.dc.html", "B.dc.html"]);
  });
});

describe("what an editor takes from a version", () => {
  const v = (version: number, files: Record<string, string>) => ({ version, files });
  const v1 = v(1, { [INDEX]: "1", [A]: "a" });

  it("takes the index and the artboards that changed, came or went", () => {
    expect(filesToTake(v1, v1, v(2, { [INDEX]: "2", [A]: "a", [B]: "b" }), NONE)).toEqual([B, INDEX].sort());
    expect(filesToTake(v1, v1, v(2, { [INDEX]: "1" }), NONE)).toEqual([A]);
    expect(filesToTake(v1, v1, v(2, { ...v1.files, "_blob/1": "x" }), NONE)).toEqual([]);
  });

  it("takes a file beside the person's unsaved one, and nothing when it is the same file", () => {
    const next = v(2, { [INDEX]: "2", [A]: "a" });
    expect(filesToTake(v1, v1, next, new Set([A]))).toEqual([INDEX]);
    expect(filesToTake(v1, v1, next, new Set([INDEX]))).toBeNull();
  });

  it("takes nothing from the person's own save, even with the file edited again since", () => {
    const saved = v(2, { [INDEX]: "1", [A]: "mine" });
    expect(filesToTake(v1, saved, saved, new Set([A]))).toEqual([]);
  });

  it("keeps the person's save when Claude's version was numbered before it", () => {
    // Opened at 1; Claude published 2 (the index), unseen here; the person's save of A became 3.
    const here = v(3, { [INDEX]: "1", [A]: "mine" });
    expect(filesToTake(v1, here, v(2, { [INDEX]: "2", [A]: "a" }), NONE)).toEqual([INDEX]);
  });

  it("takes a file Claude put back as it was before the person's save", () => {
    const here = v(2, { [INDEX]: "1", [A]: "mine" });
    expect(filesToTake(v1, here, v(3, { [INDEX]: "1", [A]: "a" }), NONE)).toEqual([A]);
  });
});

describe("the page stood on", () => {
  const pages = [{ id: "one" }, { id: "two" }];
  it("is kept while the canvas has it", () => expect(pageOn(pages, "two")).toBe("two"));
  it("is the canvas's first when it has none of it, or the first pages came", () => {
    expect(pageOn(pages, "gone")).toBe("one");
    expect(pageOn(pages, undefined, "two")).toBe("two");
  });
  it("is left alone on a canvas with no pages", () => expect(pageOn([], undefined)).toBeUndefined());
});
