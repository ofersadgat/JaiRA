/**
 * What a canvas's tabs read (2026-12-29: "all the buttons should be different views of the canvas itself,
 * not an item in the canvas"): every file of it, never one artboard.
 */
import { describe, expect, it } from "vitest";
import { viewsFor } from "@jaira/shared";
import { canvasReading } from "../src/renderer/canvasReading";

const index = { v: 3, boards: { "A.dc.html": { x: 0, y: 0, w: 1, h: 1 }, "B.dc.html": { x: 2, y: 0, w: 1, h: 1 } }, order: ["B.dc.html", "A.dc.html"] };
const files = {
  "_blob/ab12": "data:image/png;base64,AAAA",
  "project/A.dc.html": "<p>a</p>",
  "project/B.dc.html": "<p>b</p>",
  "project/Card.dc.html": "<p>card</p>",
  "project/canvas.json": JSON.stringify(index),
};

describe("a canvas's reading", () => {
  it("is every file: the index, the artboards in the canvas's order, then the rest", () => {
    const { value } = canvasReading(files);
    expect(Object.keys(value)).toEqual(["project/canvas.json", "project/B.dc.html", "project/A.dc.html", "_blob/ab12", "project/Card.dc.html"]);
    expect(value["project/canvas.json"]).toEqual(index);
    expect(value["project/A.dc.html"]).toBe("<p>a</p>");
  });

  it("has every file as written in its source, an asset as its type", () => {
    const { source } = canvasReading(files);
    expect(source.startsWith(`──── project/canvas.json ────\n${JSON.stringify(index)}\n\n──── project/B.dc.html ────\n<p>b</p>`)).toBe(true);
    expect(source).toContain("──── _blob/ab12 ────\n(image/png)");
    expect(source).not.toContain("base64");
  });

  it("offers JSON and Source, and no reading of one page", () => {
    expect(viewsFor(canvasReading(files).value)).toEqual(["json", "text"]);
    // One file is still a canvas, not the file.
    expect(viewsFor(canvasReading({ "project/canvas.json": files["project/canvas.json"] }).value)).toEqual(["json", "text"]);
  });

  it("reads an index that does not parse as its text, and a canvas with nothing on it", () => {
    expect(canvasReading({ "project/canvas.json": "{" }).value).toEqual({ "project/canvas.json": "{" });
    expect(canvasReading({})).toEqual({ value: {}, source: "" });
  });
});
