/**
 * A project's icon, as the engine finds it: looked for in the places one conventionally lives, never
 * searched for through the tree, and overridden by the project's own setting.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ICON_MAX_BYTES, findProjectIcon, iconSrcOf } from "../src/projectIcon";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0h24v24H0z" fill="#B3431C"/></svg>';

/** A checkout holding these files, each with a little content unless given its own. */
function checkout(files: Record<string, string | Buffer>): string {
  const root = mkdtempSync(join(tmpdir(), "jaira-icon-"));
  dirs.push(root);
  for (const [path, content] of Object.entries(files)) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  return root;
}

describe("findProjectIcon", () => {
  it("finds nothing in a checkout without one", () => {
    expect(findProjectIcon(checkout({ "README.md": "# x", "src/index.ts": "" }))).toBeUndefined();
  });

  it("finds a web app's favicon, the drawing before the bitmap", () => {
    const icon = findProjectIcon(checkout({ "public/favicon.png": "png", "public/favicon.svg": SVG }));
    expect(icon?.path).toBe("public/favicon.svg");
    expect(icon?.mime).toBe("image/svg+xml");
  });

  it("prefers the app's icon to its logo, and the bare name to a variant", () => {
    expect(findProjectIcon(checkout({ "assets/logo.png": "l", "assets/icon-mac.png": "m", "assets/icon.png": "i" }))?.path).toBe("assets/icon.png");
  });

  it("puts a picture in .jaira before any found elsewhere", () => {
    expect(findProjectIcon(checkout({ "public/favicon.svg": SVG, ".jaira/icon.png": "mine" }))?.path).toBe(".jaira/icon.png");
  });

  it("looks in a monorepo's packages after the project's own places", () => {
    expect(findProjectIcon(checkout({ "packages/client/assets/icon.png": "c", "packages/app/icons/icon.png": "a" }))?.path).toBe("packages/app/icons/icon.png");
    expect(findProjectIcon(checkout({ "packages/app/icons/icon.png": "a", "docs/logo.svg": SVG }))?.path).toBe("docs/logo.svg");
  });

  it("does not take a picture from deep in the tree, a .ico, or one too large", () => {
    expect(findProjectIcon(checkout({ "src/ui/sqlbrowser/public/favicon.svg": SVG, "spikes/tauri/src-tauri/icons/icon.png": "t" }))).toBeUndefined();
    expect(findProjectIcon(checkout({ "public/favicon.ico": "ico" }))).toBeUndefined();
    expect(findProjectIcon(checkout({ "icon.png": Buffer.alloc(ICON_MAX_BYTES + 1, 1), "logo.png": "small" }))?.path).toBe("logo.png");
  });

  it("takes the file the settings name, wherever in the project it is", () => {
    const root = checkout({ "public/favicon.svg": SVG, "assets/shared/images/logo.svg": SVG });
    expect(findProjectIcon(root, "assets/shared/images/logo.svg")?.path).toBe("assets/shared/images/logo.svg");
    expect(findProjectIcon(root, "./assets/shared/images/logo.svg")?.path).toBe("assets/shared/images/logo.svg");
  });

  it("has no icon when the settings say none, name a missing file, or name one outside the project", () => {
    const root = checkout({ "public/favicon.svg": SVG, "notes.txt": "x" });
    expect(findProjectIcon(root, false)).toBeUndefined();
    expect(findProjectIcon(root, "assets/gone.svg")).toBeUndefined();
    expect(findProjectIcon(root, "notes.txt")).toBeUndefined();
    expect(findProjectIcon(root, "../elsewhere/icon.png")).toBeUndefined();
    expect(findProjectIcon(root, join(root, "public/favicon.svg"))).toBeUndefined();
  });

  it("gives a changed picture another version, and the same picture the same one", () => {
    const root = checkout({ "icon.svg": SVG });
    const first = findProjectIcon(root);
    expect(findProjectIcon(root)?.version).toBe(first?.version);
    writeFileSync(join(root, "icon.svg"), `${SVG}\n<!-- changed -->`);
    expect(findProjectIcon(root)?.version).not.toBe(first?.version);
  });
});

describe("iconSrcOf", () => {
  it("sends a drawing as its own source and a bitmap as base64", () => {
    const root = checkout({ "icon.svg": SVG });
    expect(iconSrcOf(findProjectIcon(root)!)).toBe(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(SVG)}`);
    const bitmap = checkout({ "icon.png": Buffer.from([1, 2, 3]) });
    expect(iconSrcOf(findProjectIcon(bitmap)!)).toBe("data:image/png;base64,AQID");
  });
});
