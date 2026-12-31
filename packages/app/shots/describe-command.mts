/**
 * Describing a command from its approval, and what Settings → Tools says of it and of protected branches
 * (decision 0007 §4, amended 2026-12-30), in Electron's window and in JaiRA for Windows on one world: a real
 * agent runs `pandoc`, which JaiRA does not know. Electron opens the window and lets go of it; the native
 * one describes the command, and both cards then ask about its files. Nothing runs: the call is refused.
 *
 *   npm --workspace @jaira/app run build              # the engine and Electron's page
 *   npm --workspace @jaira/windows run start          # leave running: Metro, on this checkout
 *   npx tsx packages/app/shots/describe-command.mts   # claude-cli/haiku: this rig spends a little
 *   npx tsx packages/app/shots/describe-command.mts --settings   # the Settings half alone: no agent
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { App } from "./driver.mjs";
import { NativeApp } from "./nativeDriver.mjs";
import { clickTitled, drawn, says, settle } from "./parityWorld.mjs";
import { buildWorld } from "./world.mjs";

const OUT = join(import.meta.dirname, "out", "describe-command");
const TITLE = "Make a page";
const LINE = "pandoc notes.txt -o build/notes.html";
const SETTINGS_ONLY = process.argv.includes("--settings");
const overrides = { model: "claude-cli/haiku", permissionSet: { layers: ["$/permission-sets/ask-first"] } };

async function main(): Promise<void> {
  const world = buildWorld(join(tmpdir(), "jaira-describe-command"));
  mkdirSync(join(world.project, "build"), { recursive: true });
  writeFileSync(join(world.project, "notes.txt"), "NOTES-OK\n");
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: world.project });
  execFileSync("git", ["-c", "user.name=rig", "-c", "user.email=rig@example.com", "commit", "-q", "--allow-empty", "-m", "start"], { cwd: world.project });
  const settingsFile = join(world.project, ".jaira", "settings.json");
  const settings = JSON.parse(readFileSync(settingsFile, "utf8")) as Record<string, unknown>;
  settings["permissions"] = { ...(settings["permissions"] as object | undefined), protectedBranches: { also: ["develop"] }, commands: { wkhtmltopdf: { first: "read", last: "write" } } };
  writeFileSync(settingsFile, `${JSON.stringify(settings, null, 2)}\n`);
  const app = await App.launch(world, { out: OUT, port: 9289, width: 1280, height: 900 });
  const failures: string[] = [];
  const check = (ok: boolean, what: string): void => {
    console.log(`describe-command: ${ok ? "PASS" : "FAIL"} ${what}`);
    if (!ok) failures.push(what);
  };
  const inElectron = (text: string): Promise<boolean> => app.evaluate<boolean>(says(text));
  let native: NativeApp | undefined;
  try {
    await app.until(drawn, "Electron's window to draw");
    const n = (native = await NativeApp.launch(world, { out: OUT, width: 1280, height: 900 }));
    if (!SETTINGS_ONLY) {
    const message = `Use your shell tool to run exactly this line, once, and nothing else: ${LINE}\nDo not pass a cwd. Then reply with the single word DONE. Do not use any other tool, and do not try again.`;
    const made = await app.ipc<{ taskId: string }>("task:create", { title: TITLE, workflow: "session", inputs: { message, improve: false }, conversation: true });
    await app.ipc("task:start", { taskId: made.taskId, overrides });
    type Asked = { requestId: string; taskId?: string; parts?: { parts: { subject: string; paths?: string[]; verdict: string }[] } };
    const pending = async (): Promise<Asked[]> => (await app.ipc<Asked[]>("approval:pending", undefined)).filter((p) => p.taskId === made.taskId);
    await n.until(async () => (await pending()).length > 0, "the agent to ask", 120);

    await n.says("Chat", 90);
    await n.press({ text: "Chat" });
    await n.press({ text: TITLE });
    await n.says("JaiRA does not know which files pandoc uses.", 40);
    await n.shot("1-card-native");
    await app.clickText("Chat");
    for (let i = 0; !(await inElectron("Describe pandoc…")); i++) {
      if (i > 15) throw new Error("Electron's window does not open the conversation");
      const at = await app.evaluate<{ x: number; y: number } | null>(`(() => { const hit = [...document.querySelectorAll("*")].filter((e) => e.children.length === 0 && (e.textContent || "").trim() === ${JSON.stringify(TITLE)}).map((e) => e.getBoundingClientRect()).find((r) => r.width > 0); return hit ? { x: hit.left + 12, y: hit.top + hit.height / 2 } : null; })()`);
      if (at !== null) await app.clickAt(at.x, at.y);
      await settle(1000);
    }
    await app.clickText("Describe pandoc…");
    await settle(700);
    check((await inElectron("What pandoc does with its files")) && (await inElectron("These are guesses.")), "Electron's window opens it, from guesses");
    await app.shot("2-describe-electron", undefined, false);
    await app.clickText("Cancel");

    // The native window describes it: one use changed, so what is saved is what was chosen and not the guess.
    await n.press({ text: "Describe pandoc…" });
    await n.says("What pandoc does with its files");
    await n.shot("2-describe-native");
    await n.press({ text: "a file it writes" });
    check(await n.shows("takes no value"), "a flag's choices open over the window");
    await n.shot("3-choices-native");
    await n.press({ text: "a file it reads and writes", nth: -1 });
    await n.press({ text: "Save description" });
    await n.says("Files as you described pandoc, for this conversation", 20);
    await settle(1000);
    const asked = (await pending())[0]?.parts?.parts.map((p) => `${p.subject} ${(p.paths ?? []).join(",")} ${p.verdict}`) ?? [];
    console.log(`describe-command: the call now asks ${JSON.stringify(asked)}`);
    check(asked.includes("write_file build/notes.html asks") && asked.some((each) => each.startsWith("read_file") && each.includes("build/notes.html") && each.includes("notes.txt")), "the call is asked about by the files it was said to use");
    check((await n.shows("Write files")) && (await n.shows("Read files")), "the native card asks about them");
    check((await inElectron("Write files")) && (await inElectron("Read files")), "so does Electron's, without being opened again");
    await n.shot("4-described-native");
    await app.shot("4-described-electron", undefined, false);
    await n.press({ label: "Deny, ", starts: true });
    await n.until(async () => (await pending()).length === 0, "the answer to reach the engine", 20);
    }

    // Settings, on the project: what it protects, and what was described.
    await app.clickText("Settings");
    await settle(1200);
    await app.clickText("Tools");
    await settle(1200);
    await clickTitled(app, ["Narrow these settings"]);
    await app.evaluate(`[...document.querySelectorAll('[role=menuitem], [role=menuitemcheckbox], [role=menuitemradio]')].find((e) => (e.textContent ?? "").trim().startsWith("project"))?.click()`);
    await settle(1500);
    await app.clickText("Protected branches");
    await settle(1500);
    for (const text of ["The default branch", "main", "no remote on GitLab or GitHub", "develop", "wkhtmltopdf", "reads its first word · writes its last word"]) check(await inElectron(text), `Electron's Settings say "${text}"`);
    await app.shot("5-settings-electron", undefined, false);

    await n.says("Settings", 90);
    await n.press({ text: "Settings" });
    await n.press({ text: "Tools" });
    // On Shared: its own file is written, and the open project's word stays.
    const alsoIn = (file: string): string[] => {
      try {
        return (JSON.parse(readFileSync(file, "utf8")) as { permissions?: { protectedBranches?: { also?: string[] } } }).permissions?.protectedBranches?.also ?? [];
      } catch {
        return [];
      }
    };
    await n.press({ text: "Protected branches" });
    await n.typeInto("develop or release/**", "trunk/**");
    // The page is still loading and takes the letters late; the button is off until it has them.
    await settle(1500);
    await n.press({ label: "Protect the branch" });
    const sharedFile = join(world.home, "settings.json");
    await n.until(async () => alsoIn(sharedFile).length > 0, "Shared to be written", 15).catch(() => undefined);
    await settle(800);
    check(alsoIn(sharedFile).join() === "trunk/**" && alsoIn(settingsFile).join() === "develop", `a write on Shared leaves the project's (${alsoIn(sharedFile).join()} / ${alsoIn(settingsFile).join()})`);
    await n.press({ label: "Narrow these settings", starts: true });
    await settle(500);
    await n.shot("5-narrow-menu-native");
    await n.press({ text: "project" });
    await settle(1500);
    await n.press({ text: "Protected branches" });
    await n.says("The default branch", 20);
    await settle(1500);
    await n.shot("5-settings-native");
    await n.typeInto("develop or release/**", "release/**");
    await settle(1500);
    await n.shot("6-typed-native");
    await n.press({ label: "Protect the branch" });
    const also = (): string[] => alsoIn(settingsFile);
    await n.until(async () => also().length === 2, "the branch to be written", 15).catch(() => undefined);
    check(also().join() === "develop,release/**", `the native window adds a branch (${also().join()})`);
    await settle(1200);
    await n.shot("6-added-native");
    const view = await app.ipc<{ protected?: string[] }>("permissions:protectedBranches", { project: world.project });
    check(view.protected?.join() === "main,develop,release/**", `the engine protects them all (${view.protected?.join()})`);
    // Settings opens on Connections, whose `ForgeRow` has a list without keys: nothing of these screens.
    const complaints = n.complaints.filter((each) => !each.includes("ForgeRow"));
    check(complaints.length === 0, `the native window complained of nothing (${complaints.slice(0, 3).join(" | ")})`);
  } catch (e) {
    await native?.shot("failed-native").catch(() => undefined);
    await app.shot("failed-electron", undefined, false).catch(() => undefined);
    throw e;
  } finally {
    native?.close();
    await app.close();
  }
  console.log(`describe-command: ${failures.length === 0 ? "every check passed" : `${failures.length} failed`}`);
  if (failures.length > 0) process.exitCode = 1;
}

await main();
