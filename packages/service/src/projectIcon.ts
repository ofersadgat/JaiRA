/**
 * The picture that stands for a project (the person, 2026-12-19: "can we use project icons/logos when
 * identifying a project?"): found in its checkout, or named by its settings (`project.icon`).
 *
 * LOOKED FOR in a short list of places, never searched for. A checkout holds many pictures called
 * `icon` or `logo` that are not the project's — a sub-app's favicon, a spike's template icon, a
 * vendored library's — and a wrong picture is worse than the two letters it would replace: of twelve
 * checkouts read when this was written, five held such a file and two of the five were the wrong one,
 * both deep in the tree. So the places are the ones a project's own icon conventionally lives in, at
 * its root and at the root of each package of a monorepo, and a project whose icon is elsewhere says
 * where (`project.icon`).
 *
 * No `.ico`: a phone's image view does not draw one, and a picture that shows on one machine's window
 * and is a blank on another's is not a mark for the project.
 */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

/** The picture's type by its extension — what an `<img>` and a phone's image view both draw. */
const MIME: Readonly<Record<string, string>> = {
  svg: "image/svg+xml",
  png: "image/png",
  webp: "image/webp",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
};

/** Preferred first: a drawing is sharp at 12 px and at 34. */
const EXTENSIONS = ["svg", "png", "webp", "jpg", "jpeg", "gif"];

/** What an icon's file is called, preferred first: the app's icon, then its logo, then what a browser tab shows. */
const NAMES = ["icon", "app-icon", "appicon", "logo", "apple-touch-icon", "favicon"];

/**
 * Where a project keeps its own icon, preferred first. `.jaira` leads: a picture put there is put
 * there for this.
 */
const PLACES = [".jaira", "", "assets", "assets/images", "public", "static", "resources", "icons", "build", "electron", "src-tauri/icons", "app", "src/app", "src/assets", "docs", ".github"];

/** A monorepo's packages: each one's root is looked in as the project's is, after the project's own. */
const WORKSPACE_DIRS = ["packages", "apps"];

/** A picture over this is not an icon, and would be sent to every window that draws the project. */
export const ICON_MAX_BYTES = 256 * 1024;

/** How long a look is good for: an icon added, changed or removed shows within this. */
export const ICON_LOOK_GAP_MS = 15_000;

/** A project's icon, as found: where it is, and what tells one version of it from the next. */
export interface FoundIcon {
  /** From the project's root, with `/`. */
  path: string;
  file: string;
  mime: string;
  /** Changes when the file, or which file it is, does — what a window keeps the picture under. */
  version: string;
}

const extensionOf = (name: string): string => name.slice(name.lastIndexOf(".") + 1).toLowerCase();

/**
 * How good a file name is as an icon's, lower better; `undefined` for a name that is not one. The
 * bare name leads its variants (`icon.png` before `icon-mac.png`, `logo.svg` before `logo-dark.svg`).
 */
function nameRank(name: string): number | undefined {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return undefined;
  const ext = EXTENSIONS.indexOf(extensionOf(name));
  if (ext === -1) return undefined;
  const stem = name.slice(0, dot).toLowerCase();
  const which = NAMES.findIndex((n) => stem === n || stem.startsWith(`${n}-`) || stem.startsWith(`${n}_`) || stem.startsWith(`${n}.`) || stem.startsWith(`${n}@`));
  if (which === -1) return undefined;
  const variant = stem === NAMES[which] ? 0 : 1;
  return which * 100 + variant * 50 + ext;
}

function entriesOf(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function found(root: string, path: string): FoundIcon | undefined {
  const file = join(root, path);
  const mime = MIME[extensionOf(path)];
  if (mime === undefined) return undefined;
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size === 0 || stat.size > ICON_MAX_BYTES) return undefined;
    const version = createHash("sha1").update(`${path}\u0000${stat.size}\u0000${stat.mtimeMs}`).digest("hex").slice(0, 12);
    return { path, file, mime, version };
  } catch {
    return undefined;
  }
}

/** The best icon in one root's places, if it has one. */
function lookIn(root: string, under: string): FoundIcon | undefined {
  for (const place of PLACES) {
    const at = [under, place].filter((part) => part !== "").join("/");
    const ranked = entriesOf(join(root, at))
      .flatMap((name) => {
        const rank = nameRank(name);
        return rank === undefined ? [] : [{ name, rank }];
      })
      .sort((a, b) => a.rank - b.rank || a.name.length - b.name.length || a.name.localeCompare(b.name));
    for (const { name } of ranked) {
      const icon = found(root, at === "" ? name : `${at}/${name}`);
      if (icon !== undefined) return icon;
    }
  }
  return undefined;
}

/**
 * The project's icon: the file its settings name (`setting`, a path from its root), none when they
 * say `false`, and otherwise the first found — the project's own places, then each package's.
 *
 * A named file that is missing, outside the project, too large or not a picture is NO icon rather
 * than the one that would have been found: the person said which, and another in its place would
 * read as their choice.
 */
export function findProjectIcon(root: string, setting?: string | false): FoundIcon | undefined {
  if (setting === false) return undefined;
  if (setting !== undefined) {
    if (isAbsolute(setting)) return undefined;
    const inside = relative(resolve(root), resolve(root, setting));
    if (inside === "" || inside.startsWith("..") || isAbsolute(inside)) return undefined;
    return found(root, inside.split(sep).join("/"));
  }
  const own = lookIn(root, "");
  if (own !== undefined) return own;
  for (const workspaces of WORKSPACE_DIRS) {
    for (const name of entriesOf(join(root, workspaces)).sort()) {
      if (name.startsWith(".") || name === "node_modules") continue;
      const icon = lookIn(root, `${workspaces}/${name}`);
      if (icon !== undefined) return icon;
    }
  }
  return undefined;
}

/**
 * The picture as an `<img>`'s `src`. An SVG travels as its own source, percent-encoded, as
 * `mediaSrcOf` sends one — which is also what a phone's `Img` reads the drawing back out of.
 */
export function iconSrcOf(icon: FoundIcon): string | undefined {
  try {
    const bytes = readFileSync(icon.file);
    if (bytes.length === 0 || bytes.length > ICON_MAX_BYTES) return undefined;
    if (icon.mime === "image/svg+xml") return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(bytes.toString("utf8"))}`;
    return `data:${icon.mime};base64,${bytes.toString("base64")}`;
  } catch {
    return undefined;
  }
}
