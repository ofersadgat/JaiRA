/**
 * JaiRA for Mac's app icon: the asset catalog's `AppIcon` set, made from the icon the Electron app ships
 * on the Mac (`packages/app/icons/icon-mac.png`, the margined one `scripts/appIcon.ps1` draws), so the
 * Dock and the Finder show the two apps with one icon.
 *
 *   node scripts/icon.mjs      # after scripts/appIcon.ps1 has drawn a new icon
 *
 * Each size is that picture scaled by `sips`, as electron-builder scales it for Electron's `.icns`. The
 * set is committed: the build reads it as any asset.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "darwin") throw new Error("icon.mjs scales with sips, which is the Mac's");

const here = dirname(fileURLToPath(import.meta.url));
const source = join(here, "..", "..", "app", "icons", "icon-mac.png");
const set = join(here, "..", "macos", "JaiRA-macOS", "Assets.xcassets", "AppIcon.appiconset");

/** The sizes a Mac app's icon is asked for, in points, each at 1x and 2x. */
const POINTS = [16, 32, 128, 256, 512];

mkdirSync(set, { recursive: true });
for (const file of readdirSync(set)) if (file.endsWith(".png")) rmSync(join(set, file));

const made = new Set();
const images = POINTS.flatMap((points) =>
  [1, 2].map((scale) => {
    const pixels = points * scale;
    const filename = `icon-${pixels}.png`;
    if (!made.has(pixels)) {
      execFileSync("sips", ["-s", "format", "png", "-z", String(pixels), String(pixels), source, "--out", join(set, filename)], { stdio: "ignore" });
      made.add(pixels);
    }
    return { filename, idiom: "mac", scale: `${scale}x`, size: `${points}x${points}` };
  }),
);
writeFileSync(join(set, "Contents.json"), `${JSON.stringify({ images, info: { author: "xcode", version: 1 } }, null, 2)}\n`);
console.log(`icon: ${made.size} sizes from ${source}`);
