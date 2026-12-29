/**
 * A design canvas read as a value: what its tabs beside Artifact show (decision 0020 §3). The canvas is
 * every file of its version, so each tab reads all of them. They read its first artboard alone until
 * 2026-12-29 (the person: "all the buttons should be different views of the canvas itself, not an item in
 * the canvas").
 */
import { readCanvasIndex } from "./canvasIndex";

const INDEX = "project/canvas.json";

export interface CanvasReading {
  /** JSON: every file by its path, `canvas.json` as the object it is and any other as its text. */
  value: Record<string, unknown>;
  /** Source: every file as it was written, each under its path. An uploaded picture or font is its type alone. */
  source: string;
}

/** The canvas's files in reading order: `canvas.json`, the artboards as it orders them, then the rest by path. */
function pathsOf(files: Readonly<Record<string, string>>): string[] {
  const index = readCanvasIndex(files[INDEX]);
  const order = Array.isArray(index.order) ? index.order : [];
  const named = [INDEX, ...[...order, ...Object.keys(index.boards)].map((file) => `project/${file}`)];
  return [...new Set([...named, ...Object.keys(files).sort()])].filter((path) => files[path] !== undefined);
}

export function canvasReading(files: Readonly<Record<string, string>>): CanvasReading {
  const paths = pathsOf(files);
  return {
    value: Object.fromEntries(paths.map((path) => [path, path === INDEX ? parsedOr(files[path]!) : files[path]!])),
    source: paths.map((path) => `──── ${path} ────\n${asWritten(path, files[path]!)}`).join("\n\n"),
  };
}

/** A `canvas.json` that does not parse is shown as the text it is. */
function parsedOr(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/** An asset is kept as a data URI, which nobody wrote and nobody can read. */
function asWritten(path: string, text: string): string {
  const type = path.startsWith("_blob/") ? /^data:([^;,]+)/.exec(text)?.[1] : undefined;
  return type !== undefined ? `(${type})` : text;
}
