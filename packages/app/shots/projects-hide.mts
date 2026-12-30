/**
 * Hiding a project or a workspace in JaiRA, in the real app (the person, 2026-12-29: "every app should
 * have the ability to show/hide projects/workspaces ... That should be in the settings as well as a right
 * click menu", and "every app should show every project/workspace unless its hidden. We can optionally
 * have a setting to also filter projects/workspaces which dont have the appropriate file"). Two projects:
 * a checkout, and a folder opened with no `.jaira/`.
 *
 *   menu       the checkout's tile right-clicked: Hide in JaiRA, and Choose what JaiRA shows…
 *   hidden     Hide in JaiRA pressed: its tile gone from the rail, the project still open
 *   settings   Settings → Projects: both projects, the hidden one switched off
 *   filter     Only folders with .jaira/ on: the plain folder left out too
 *   shown      both shown again from Settings
 *
 *   npm --workspace @jaira/app run build                 the main process and the client
 *   npx tsx packages/app/shots/projects-hide.mts
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { App } from "./driver.mjs";
import { clickFirst, drawn, says, settle } from "./parityWorld.mjs";
import { buildWorld } from "./world.mjs";

const OUT = join(import.meta.dirname, "out", "projects-hide");
const WORLD = join(import.meta.dirname, ".world-projects-hide");
const git = (cwd: string, ...args: string[]): void => void execFileSync("git", args, { cwd, stdio: "ignore" });
const menuOpen = "document.querySelector('[role=menu]') !== null";
/** A tile's title is its path, then how to move it. */
const tiled = (dir: string): string => `[...document.querySelectorAll('[title]')].some((e) => e.getAttribute('title') === ${JSON.stringify(`${dir}\ndrag to reorder`)})`;

async function centreOf(app: App, title: string): Promise<{ x: number; y: number }> {
  const at = await app.evaluate<{ x: number; y: number } | null>(`(() => {
    const r = [...document.querySelectorAll('[title^=' + ${JSON.stringify(JSON.stringify(title))} + ']')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0).sort((a, b) => a.left - b.left)[0];
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
  })()`);
  if (at === null) throw new Error(`nothing titled ${title}`);
  return at;
}

async function main(): Promise<void> {
  const world = buildWorld(WORLD);
  git(world.project, "init", "-q", "-b", "main");
  git(world.project, "remote", "add", "origin", "git@github.com:ofersadgat/mist-server.git");
  const plain = join(WORLD, "notes");
  mkdirSync(plain, { recursive: true });
  writeFileSync(join(plain, "ideas.md"), "# Ideas\n");

  const app = await App.launch(world, { out: OUT, port: 9254 });
  try {
    await app.until(drawn, "the window to draw");
    await app.resize(1180, 820);
    // A folder with no .jaira/ opens as it is (2026-12-29).
    await app.ipc("project:open", { dir: plain, remember: true });
    await app.evaluate("location.reload()");
    await app.until(drawn, "the window to draw again");
    await settle(1500);
    const listed = await app.ipc<Array<{ project: string; kind: string }>>("project:list", {});
    const keyOf = (dir: string): string => listed.find((p) => p.kind === "user" && p.project.toLowerCase() === dir.toLowerCase())?.project ?? dir;
    const checkout = keyOf(world.project);
    const notes = keyOf(plain);
    if (!(await app.evaluate<boolean>(tiled(notes)))) throw new Error(`the plain folder has no tile: ${JSON.stringify(listed.map((p) => p.project))}`);

    const tile = await centreOf(app, checkout);
    await app.rightClickAt(tile.x, tile.y);
    await app.until(menuOpen + " && " + says("Hide in JaiRA") + " && " + says("Choose what JaiRA shows…"), "the project's menu");
    await settle(300);
    await app.shot("menu", undefined, false);
    await clickFirst(app, "Hide in JaiRA");
    await app.until(`!(${tiled(checkout)})`, "its tile to go");
    await settle(600);
    await app.shot("hidden");
    const open = await app.ipc<Array<{ project: string; hiddenBy?: string }>>("project:list", {});
    const mine = open.find((p) => p.project.toLowerCase() === world.project.toLowerCase());
    if (mine?.hiddenBy !== "project") throw new Error(`the checkout is not open and hidden: ${JSON.stringify(mine)}`);

    // Settings → Projects.
    await clickFirst(app, "Settings");
    await settle(800);
    await clickFirst(app, "Projects");
    await app.until(says("Open projects") + " && " + says("Only folders with .jaira/"), "Settings → Projects");
    await settle(800);
    await app.shot("settings");

    // The filter's switch, as a person turns it.
    const toggle = await app.evaluate<{ x: number; y: number } | null>(`(() => {
      const el = [...document.querySelectorAll('[role=switch]')].find((e) => (e.getAttribute('aria-label') ?? '').includes('.jaira/'));
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (toggle === null) throw new Error("no switch for the filter");
    await app.clickAt(toggle.x, toggle.y);
    await app.until(`!(${tiled(notes)})`, "the plain folder to leave the rail");
    await settle(800);
    await app.shot("filter");
    const filtered = await app.ipc<Array<{ project: string; hiddenBy?: string }>>("project:list", {});
    if (filtered.find((p) => p.project.toLowerCase() === plain.toLowerCase())?.hiddenBy !== "file") throw new Error("the plain folder is not left out by the filter");

    await app.ipc("project:filter", { onlyWithFile: false });
    await app.ipc("project:hide", { key: `id:github.com/ofersadgat/mist-server`, hidden: false });
    await app.evaluate("location.reload()");
    await app.until(drawn, "the window to draw again");
    await app.until(`${tiled(checkout)} && ${tiled(notes)}`, "both tiles back");
    await settle(1200);
    await app.shot("shown");
    if (app.complaints.length > 0) throw new Error(app.complaints.join("\n"));
    console.log("projects-hide: hidden from the tile's menu, listed in Settings → Projects, filtered by .jaira/, shown again");
  } finally {
    await app.close();
  }
}

await main();
