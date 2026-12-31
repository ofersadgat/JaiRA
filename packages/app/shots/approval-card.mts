/**
 * The approval card (decision 0007 §4, the card of 2026-12-30) in JaiRA for Windows and in Electron's
 * window on one world: a real agent's `Copy-Item`, which reads one file and writes another. A row's menus are
 * opened in both; the native window sets one row, widens its place and presses Allow, and the engine's
 * own word is taken for what that kept.
 *
 *   npm --workspace @jaira/app run build              # the engine and Electron's page
 *   npm --workspace @jaira/windows run start          # leave running: Metro, on this checkout
 *   npx tsx packages/app/shots/approval-card.mts      # claude-cli/haiku: this rig spends a little
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { App } from "./driver.mjs";
import { NativeApp } from "./nativeDriver.mjs";
import { drawn, says, settle } from "./parityWorld.mjs";
import { buildWorld } from "./world.mjs";

const OUT = join(import.meta.dirname, "out", "approval-card");
const TITLE = "Copy a file";
const LINE = "Copy-Item notes.txt build/copy.txt";
const overrides = { model: "claude-cli/haiku", permissionSet: { layers: ["$/permission-sets/ask-first"] } };
const ESCAPE = 27;

async function main(): Promise<void> {
  // Outside the checkout: Metro watches that, and holds a folder the engine is about to rename.
  const world = buildWorld(join(tmpdir(), "jaira-approval-card"));
  mkdirSync(join(world.project, "build"), { recursive: true });
  writeFileSync(join(world.project, "notes.txt"), "NOTES-OK\n");
  const app = await App.launch(world, { out: OUT, port: 9288, width: 1280, height: 900 });
  const failures: string[] = [];
  const check = (ok: boolean, what: string): void => {
    console.log(`approval-card: ${ok ? "PASS" : "FAIL"} ${what}`);
    if (!ok) failures.push(what);
  };
  let native: NativeApp | undefined;
  try {
    await app.until(drawn, "Electron's window to draw");
    const message = `Use your shell tool to run exactly this line, once, and nothing else: ${LINE}\nDo not pass a cwd. Then reply with the single word DONE. Do not use any other tool, and do not try again.`;
    const made = await app.ipc<{ taskId: string }>("task:create", { title: TITLE, workflow: "session", inputs: { message, improve: false }, conversation: true });
    await app.ipc("task:start", { taskId: made.taskId, overrides });
    const n = (native = await NativeApp.launch(world, { out: OUT, width: 1280, height: 900 }));
    const pending = async (): Promise<unknown[]> => (await app.ipc<{ taskId?: string }[]>("approval:pending", undefined)).filter((p) => p.taskId === made.taskId);
    await n.until(async () => (await pending()).length > 0, "the agent to ask", 120);

    await n.says("Chat", 90);
    await n.press({ text: "Chat" });
    await n.press({ text: TITLE });
    await n.says("Write files", 40);
    await app.clickText("Chat");
    // Its row in the list, by where it stands: the heading and the bar at the foot say the title too.
    for (let i = 0; !(await app.evaluate<boolean>(says("Write files"))); i++) {
      if (i > 15) throw new Error("Electron's window does not open the conversation");
      const at = await app.evaluate<{ x: number; y: number } | null>(`(() => { const hit = [...document.querySelectorAll("*")].filter((e) => e.children.length === 0 && (e.textContent || "").trim() === ${JSON.stringify(TITLE)}).map((e) => e.getBoundingClientRect()).find((r) => r.width > 0); return hit ? { x: hit.left + 12, y: hit.top + hit.height / 2 } : null; })()`);
      if (at !== null) await app.clickAt(at.x, at.y);
      await settle(1000);
    }
    await settle(1500);
    await app.shot("1-card-electron", undefined, false);
    await n.shot("1-card-native");
    for (const text of ["Read files", "Write files", "this conversation", "Show rules"]) check(await n.shows(text), `the native card says "${text}"`);

    // What the row's words offer, and what its button does.
    await n.press({ text: "Write files", nth: -1 });
    check(await n.shows("All file access"), "the permission can be widened");
    await n.shot("2-permission-native");
    await n.key(ESCAPE);
    await n.press({ text: "build/copy.txt", nth: -1 });
    check(await n.shows("anywhere"), "the place can be widened");
    await n.shot("3-place-native");
    await n.press({ text: "build", nth: -1 });
    await n.press({ label: "Permission: asks", nth: -1 });
    check((await n.shows("allow")) && (await n.shows("Keep this row for")), "the row's button opens its menu");
    await n.shot("4-row-menu-native");
    await n.press({ text: "Permission set" });
    check(await n.shows("Change ask-first"), "a permission set can be picked for the row alone");
    await n.shot("5-sets-native");
    await n.press({ text: "Back" });
    await n.press({ text: "allow" });
    check(await n.shows("Goes ahead"), "the row says it goes ahead");
    await n.press({ text: "Show rules" });
    await n.shot("6-set-native");
    // A button's arrow: how long, or which permission set. Its menu stands by it, not at the window's foot.
    await n.press({ label: "Deny:", starts: true });
    check(await n.shows("Once"), "Deny has its own length");
    const once = (await n.find({ text: "Once" }))[0];
    check(once !== undefined && once.x > 380 && once.w < 340, `the menu stands by its button (${JSON.stringify(once)})`);
    await n.shot("6-deny-length-native");
    await n.key(ESCAPE);
    await n.press({ label: "Allow, ", starts: true });
    await n.until(async () => (await pending()).length === 0, "the answer to reach the engine", 20);
    await n.until(async () => (await app.ipc<{ status: string } | null>("task:detail", { taskId: made.taskId }))?.status !== "running", "the agent to finish", 90);
    await settle(1500);
    await n.shot("7-answered-native");
    await app.shot("7-answered-electron", undefined, false);
    const kept = (await app.ipc<{ runtime?: Record<string, string> }>("permissionSets:stack", { taskId: made.taskId, permissionSet: overrides.permissionSet })).runtime ?? {};
    console.log(`approval-card: this conversation keeps ${JSON.stringify(kept)}`);
    check(kept["write_file @ build"] === "allow", "the conversation keeps writing in build, not one file or one command");
    check(n.complaints.length === 0, `the native window complained of nothing (${n.complaints.slice(0, 3).join(" | ")})`);
  } finally {
    native?.close();
    await app.close();
  }
  console.log(`approval-card: ${failures.length === 0 ? "every check passed" : `${failures.length} failed`}`);
  if (failures.length > 0) process.exitCode = 1;
}

await main();
