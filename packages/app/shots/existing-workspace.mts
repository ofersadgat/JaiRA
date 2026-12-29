/**
 * A folder already on a machine joins its project (the person, 2026-11-21: "the add workspace flow
 * should also allow adding an existing workspace … also, if you add a new project and that project has
 * the same git remote as an existing project, it should be added to the existing project"), in the real
 * window:
 *
 *   1-card         Add's card, with `Or · use a folder already on <machine>`
 *   2-folders      the dialog at Project, beside the project's workspace: each clone chipped with its project
 *   3-refused      a clone of another repository chosen: refused, saying why
 *   4-joins        a clone of the project chosen: `Add project-2 to project`
 *   5-grouped      after it: one project of two workspaces
 *   6-no-remote    a folder with no git remote chosen: Add will ask
 *   7-ask          Add pressed for it: connect it, add it without git, or cancel
 *   8-plain        added without git: one project of three workspaces
 *   9-open-joins   Open, a third clone: it says it joins, and joins
 *   11-where       Add at Where it goes: a new folder, as it opens
 *   12-offered     a folder with no git remote gone into there: `Use loose itself`
 *   13-refused     a clone of another repository gone into: why it can't be used
 *   14-in-place    a fourth clone gone into: used as it is, and `Make a new folder in it` goes back
 *   14b-inside     a new folder in that clone instead: warned that it is inside a git repository
 *   15-five        after Add: five workspaces, and nothing made in the clone
 *
 * Nothing is cloned or copied: every folder is opened where it is.
 *
 *   npm --workspace @jaira/app run build
 *   npx tsx packages/app/shots/existing-workspace.mts
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, parse, relative, sep } from "node:path";
import type { ProjectSummary } from "@jaira/shared";
import { App } from "./driver.mjs";
import { clickFirst, clickTitled, drawn, says, settle } from "./parityWorld.mjs";
import { buildWorld } from "./world.mjs";

const OUT = join(import.meta.dirname, "out", "existing-workspace");
// Not a hidden folder: Open's folder list leaves those out, and step 6 walks to it.
const WORLD = join(import.meta.dirname, "out", "existing-workspace-world");
const REMOTE = "git@gitlab.com:acme/project.git";

function clone(dir: string, remote: string): void {
  mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["remote", "add", "origin", remote], { cwd: dir });
}

/** The folder `name` in the column of the folder browsed: the row beside its own `Open <name>`. */
const rowOf = (name: string): string =>
  `[...document.querySelectorAll('[aria-label]')].find((e) => e.getAttribute('aria-label') === ${JSON.stringify(name)} && e.nextElementSibling?.getAttribute('aria-label') === ${JSON.stringify(`Open ${name}`)})`;

/** Choose the folder `name` in the folder browsed: a press on its row. */
async function choose(app: App, name: string): Promise<void> {
  await app.until(`!!${rowOf(name)}`, `${name} in the folders`, 60);
  await app.evaluate(`${rowOf(name)}.click()`);
  await settle(500);
}

/** In the open dialog, go into the folder named `name`: its `›`. */
async function goInto(app: App, name: string): Promise<void> {
  const find = `[...document.querySelectorAll('[aria-label]')].find((e) => e.getAttribute('aria-label') === ${JSON.stringify(`Open ${name}`)})`;
  await app.until(`!!${find}`, `${name} in the folder list`, 60);
  await app.evaluate(`${find}.click()`);
  await settle(700);
}

const dialogText = `(() => [...document.querySelectorAll('[role=dialog], [aria-modal=true]')].map((d) => d.innerText).join('\\n---\\n'))()`;

async function main(): Promise<void> {
  const world = buildWorld(WORLD);
  execFileSync("git", ["init", "-q"], { cwd: world.project });
  execFileSync("git", ["remote", "add", "origin", REMOTE], { cwd: world.project });
  clone(join(WORLD, "project-2"), REMOTE);
  clone(join(WORLD, "project-3"), "https://gitlab.com/acme/project");
  clone(join(WORLD, "other"), "git@github.com:acme/other.git");
  clone(join(WORLD, "project-4"), REMOTE);
  mkdirSync(join(WORLD, "scratch"), { recursive: true });
  mkdirSync(join(WORLD, "loose"), { recursive: true });
  const app = await App.launch(world, { out: OUT, port: 9283 });
  const workspaces = async (): Promise<ProjectSummary[]> => (await app.ipc<ProjectSummary[]>("project:list")).filter((p) => p.kind === "user");
  try {
    await app.until(drawn, "the window to draw");
    await app.resize(1280, 820);
    const self = (await app.ipc<{ self: { label: string } }>("machines:view", undefined)).self.label;

    // Add's card: the workspace half of the pill, Add a workspace…, this machine.
    await clickTitled(app, ["Workspace: all"]);
    await app.until(says("Add a workspace…"), "the workspace menu", 60);
    await clickFirst(app, "Add a workspace…");
    await app.until(says("More options…"), "which machine, asked", 60);
    await app.evaluate(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find((e) => e.getAttribute('aria-label') === ${JSON.stringify(self)}).click()`);
    await app.until(says(`use a folder already on ${self}`), "Add's card with its Or line", 80);
    // The world is inside this checkout, so where the card would make one is inside a git repository.
    await app.until(says("This would be made inside another git repository"), "the card's warning, once its plan is read", 120);
    await settle(400);
    await app.shot("1-card", undefined, false);

    await clickFirst(app, `use a folder already on ${self}`);
    await app.until(says("project-2") + " && " + says("other"), "the dialog at Project, beside the project", 80);
    await settle(1500);
    const folders = await app.evaluate<string>(dialogText);
    console.log(folders);
    if (!/project-2\s*project\b/.test(folders)) throw new Error("project-2 is not chipped with its project");
    if (!/project\s*project · open/.test(folders)) throw new Error("the project's own folder is not chipped open");
    await app.shot("2-folders");

    await choose(app, "other");
    await app.until(says("other is github.com/acme/other, not project (gitlab.com/acme/project)."), "Add refusing another repository", 40);
    await app.shot("3-refused");

    await choose(app, "project-2");
    await app.until(says("Add project-2 to project"), "the primary adding it where it is", 40);
    await app.shot("4-joins");
    await clickFirst(app, "Add project-2 to project");
    for (let i = 0; ; i++) {
      const listed = await workspaces();
      if (listed.length === 2 && listed.every((p) => p.identity === "gitlab.com/acme/project")) break;
      if (i > 60) throw new Error(`project-2 did not join: ${JSON.stringify(listed.map((p) => [p.project, p.identity]))}`);
      await settle(250);
    }
    await settle(1500);
    await app.shot("5-grouped");

    // A folder with no git remote: Add asks what to do with it.
    await clickTitled(app, ["Workspace: all"]);
    await app.until(says("Add a workspace…"), "the workspace menu", 60);
    await clickFirst(app, "Add a workspace…");
    await app.until(says("More options…"), "which machine, asked", 60);
    await app.evaluate(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find((e) => e.getAttribute('aria-label') === ${JSON.stringify(self)}).click()`);
    await app.until(says(`use a folder already on ${self}`), "Add's card again", 80);
    await clickFirst(app, `use a folder already on ${self}`);
    await choose(app, "scratch");
    await app.until(says("Add scratch to project") + " && " + says("adding it asks how"), "the primary for a folder with no remote", 40);
    await settle(600);
    await app.shot("6-no-remote");
    await clickFirst(app, "Add scratch to project");
    await app.until(says("scratch has no git remote") + " && " + says("Add it without git") + " && " + says("Connect it to gitlab.com/acme/project"), "Add asking what to do", 40);
    await settle(600);
    await app.shot("7-ask");
    await clickFirst(app, "Add it without git");
    for (let i = 0; ; i++) {
      const listed = await workspaces();
      if (listed.length === 3 && listed.every((p) => p.identity === "gitlab.com/acme/project")) break;
      if (i > 60) throw new Error(`scratch did not join: ${JSON.stringify(listed.map((p) => [p.project, p.identity]))}`);
      await settle(250);
    }
    await settle(1500);
    await app.shot("8-plain");

    // Open, a third clone of the project: walked to.
    await clickTitled(app, ["open another project"]);
    await clickFirst(app, "Open project…");
    await app.until(says("Where it goes"), "the Open dialog", 80);
    await settle(1000);
    // From the home folder when the checkout is under it, else from its root's place in the column.
    const home = homedir();
    const from = WORLD.startsWith(home + sep) ? home : parse(WORLD).root;
    if (from !== home) {
      await app.evaluate(`[...document.querySelectorAll('[aria-label]')].find((e) => e.getAttribute('aria-label') === ${JSON.stringify(from)}).click()`);
      await settle(700);
    }
    for (const part of relative(from, WORLD).split(sep)) await goInto(app, part);
    await app.until(says("project-3"), "the world's folders", 60);
    await choose(app, "project-3");
    await app.until(says("The same repository as project: it becomes another of its workspaces, where it is. Nothing is copied."), "Open saying it joins", 40);
    await app.shot("9-open-joins");
    await clickFirst(app, "Next: where it goes");
    await app.until(says("Add project-3 to project"), "the primary adding it where it is", 40);
    await clickFirst(app, "Add project-3 to project");
    for (let i = 0; ; i++) {
      const listed = await workspaces();
      if (listed.length === 4 && listed.every((p) => p.identity === "gitlab.com/acme/project")) break;
      if (i > 60) throw new Error(`project-3 did not join: ${JSON.stringify(listed.map((p) => [p.project, p.identity]))}`);
      await settle(250);
    }
    await settle(1500);
    await app.shot("10-grouped-four");

    // Add, at Where it goes: a folder already there gone into.
    await clickTitled(app, ["Workspace: all"]);
    await app.until(says("Add a workspace…"), "the workspace menu", 60);
    await clickFirst(app, "Add a workspace…");
    await app.until(says("More options…"), "which machine, asked", 60);
    await clickFirst(app, "More options…");
    await app.until(says("Choose the machine it goes to."), "the dialog at Where it goes", 80);
    const inDialog = (name: string): string =>
      `[...document.querySelectorAll('[role=dialog] [aria-label], [aria-modal=true] [aria-label]')].find((e) => e.getAttribute('aria-label') === ${JSON.stringify(name)})`;
    const press = async (name: string): Promise<void> => {
      await app.until(`!!${inDialog(name)}`, `${name} in the dialog`, 60);
      await app.evaluate(`${inDialog(name)}.click()`);
      await settle(700);
    };
    await press(self);
    await app.until(says("made here"), "the new folder", 80);
    // The world's folder: by its place in the column, which most of the workspaces are in.
    if (!(await app.evaluate<boolean>(`!!${inDialog("project-4")}`))) await press("existing-workspace-world");
    await app.until(says("project-4"), "the world's folders", 60);
    await app.shot("11-where");

    await press("loose");
    await app.until(says("Use loose itself") + " && " + says("made here"), "a folder with no remote, offered", 40);
    // The world is inside this checkout, so a new folder in it is made inside a git repository.
    await app.until(says("This would be made inside another git repository"), "the warning for a new folder in a repository", 40);
    await settle(400);
    await app.shot("12-offered");
    await clickFirst(app, "Use loose itself");
    await app.until(says("used as it is") + " && " + says("Add loose to project"), "the folder with no remote, used", 40);
    if (await app.evaluate<boolean>(says("This would be made inside"))) throw new Error("warned of a folder that is not made");
    await press("other");
    await app.until(says("other is github.com/acme/other, not project (gitlab.com/acme/project).") + " && " + says("made here"), "another repository, not used", 40);
    await app.shot("13-refused");
    await press("project-4");
    await app.until(says("used as it is") + " && " + says("Add project-4 to project"), "the clone gone into, used as it is", 40);
    await app.shot("14-in-place");
    await clickFirst(app, "Make a new folder in it");
    await app.until(says("made here") + " && " + says("Use project-4 itself"), "a new folder in it instead", 40);
    await app.until(says(`This would be made inside another git repository, ${join(WORLD, "project-4")}.`), "the clone named as the repository", 40);
    await app.shot("14b-inside");
    await clickFirst(app, "Use project-4 itself");
    await app.until(says("Add project-4 to project"), "the clone used again", 40);
    await clickFirst(app, "Add project-4 to project");
    for (let i = 0; ; i++) {
      const listed = await workspaces();
      if (listed.length === 5 && listed.every((p) => p.identity === "gitlab.com/acme/project")) break;
      if (i > 60) throw new Error(`project-4 did not join: ${JSON.stringify(listed.map((p) => [p.project, p.identity]))}`);
      await settle(250);
    }
    const inside = readdirSync(join(WORLD, "project-4")).filter((n) => n !== ".git" && n !== ".jaira" && n !== ".gitignore");
    if (inside.length > 0) throw new Error(`something was made in project-4: ${inside.join(", ")}`);
    await settle(1500);
    await app.shot("15-five");
    console.log("passed");
  } finally {
    await app.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
