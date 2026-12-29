/**
 * An open canvas going on to a newer version in place (2026-12-29). The person: "the entire canvas reloads
 * and you lose your position/zoom". A canvas Claude fills in call by call is a new version each time, and
 * each was a new view of it. The view stays now, and what changed is what is drawn again: these say what
 * changed, for the editor (`canvasEditor.tsx`) and the board (`canvasBoard.tsx`).
 */

/** Where the person has the canvas, kept by its host: the editor and the board hand it to one another. */
export interface CanvasPlace {
  /** Null until the person pans or zooms: the canvas is then fitted. */
  view: { x: number; y: number; z: number } | null;
  page?: string | undefined;
}

const INDEX = "project/canvas.json";
const isArtboard = (path: string): boolean => path.endsWith(".dc.html");
const stemOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.dc\.html$/, "");

/** A text's mark: two texts of one mark are taken as the same (FNV-1a, twice over, and the length). */
function markOf(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x1000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
  }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}.${text.length.toString(36)}`;
}

/**
 * What an artboard draws from besides its own text: the artboards it may `dc-import` (every one its text
 * names, and what those name in turn — a name too many costs one frame drawn again, a name missed shows an
 * old card), and the assets it names (`/_blob/<id>`), by whether the version holds them.
 */
function neededBy(files: Readonly<Record<string, string>>, path: string): string[] {
  const seen = new Set<string>([path]);
  const queue = [path];
  for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
    const text = files[at] ?? "";
    for (const [id] of text.matchAll(/_blob\/[0-9a-f]+/g)) seen.add(id);
    if (!/dc-import/i.test(text)) continue;
    for (const other of Object.keys(files)) {
      if (!isArtboard(other) || seen.has(other) || !text.includes(stemOf(other))) continue;
      seen.add(other);
      queue.push(other);
    }
  }
  seen.delete(path);
  return [...seen].sort();
}

/**
 * Each artboard's mark, by its file as `canvas.json` names it: the same in two versions when it draws the
 * same in both. `own` false leaves its own text out — for the editor, which hands a frame its new text.
 */
export function artboardStamps(files: Readonly<Record<string, string>>, own = true): Record<string, string> {
  const marks = new Map<string, string>();
  const mark = (path: string): string => {
    const text = files[path];
    if (text === undefined) return "-";
    // An asset's id is its content's: that it is there is all there is to say of it.
    if (!isArtboard(path)) return "+";
    const had = marks.get(path) ?? markOf(text);
    marks.set(path, had);
    return had;
  };
  const out: Record<string, string> = {};
  for (const path of Object.keys(files)) {
    if (!isArtboard(path)) continue;
    out[path.replace(/^project\//, "")] = [...(own ? [mark(path)] : []), ...neededBy(files, path).map((p) => `${p}=${mark(p)}`)].join(" ");
  }
  return out;
}

/** A version as the editor holds or is given one: its number and every file in it, by path. */
export interface CanvasVersion {
  version: number;
  files: Readonly<Record<string, string>>;
}

/**
 * The files an editor takes from a version it is given (`given`): its index and the artboards that somebody
 * else changed — or null when one of them has edits here not yet saved (`dirty`). Nothing is taken then: the
 * save is refused and says so, and the person chooses (Reload), rather than either's work being written over.
 *
 * `opened` is the version last taken, `here` the one the editor's saves have brought it to. A save can be
 * numbered past a version of Claude's the editor had not been told of (the store lets it be, when they
 * changed different files), so one older than `here` is read against `opened`, and the person's saved
 * files, which it does not have, are not taken back to what they were.
 */
export function filesToTake(opened: CanvasVersion, here: CanvasVersion, given: CanvasVersion, dirty: ReadonlySet<string>): string[] | null {
  const paths = new Set([...Object.keys(opened.files), ...Object.keys(here.files), ...Object.keys(given.files)]);
  const changed = [...paths]
    .filter((p) => (p === INDEX || isArtboard(p)) && given.files[p] !== here.files[p] && (given.version > here.version || given.files[p] !== opened.files[p]))
    .sort();
  return changed.some((p) => dirty.has(p)) ? null : changed;
}

/** The page to stand on once the canvas's pages are `pages`: the one it was on while that is there. */
export function pageOn(pages: ReadonlyArray<{ id: string }> | undefined, was: string | undefined, launch?: string): string | undefined {
  if (pages === undefined || pages.length === 0) return was;
  if (was !== undefined && pages.some((p) => p.id === was)) return was;
  return launch !== undefined && pages.some((p) => p.id === launch) ? launch : pages[0]!.id;
}
