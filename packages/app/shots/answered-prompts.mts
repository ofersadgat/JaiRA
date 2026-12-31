/**
 * What a prompt becomes once it is answered, the room between messages, the unsent text a row tells of, and
 * the sessions the taskbar button counts (2026-12-30, five things the person asked for at once) — in
 * Electron's window and, with `--native`, in JaiRA for Windows on the same world and engine (what that
 * needs: `nativeDriver.mts`).
 *
 *   npm --workspace @jaira/app run build
 *   npx tsx packages/app/shots/answered-prompts.mts [--native]     # claude-cli/haiku: this rig spends a little
 *
 *   0-taskbar       the taskbar's strip while two conversations work: the badge's count
 *   1-asked         an agent's command waits to be approved
 *   2-pressed       the picture right after Allow: the prompt gone, no settled copy of it in its place
 *   3-answered      its row in the work, opened: the same card, answered
 *   4-rail          the pointer over a message: its rail in the gap, nothing moved
 *   5-drafted       a conversation with words not sent, in the list
 *   6-choice-asked, 7-choice-answered   a workflow's question, asked and then opened again from its row
 *
 * Fails on any check. Pictures land in `shots/out/answered-prompts/`.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { App } from "./driver.mjs";
import { NativeApp } from "./nativeDriver.mjs";
import { clickFirst, drawn, says, settle } from "./parityWorld.mjs";
import { buildWorld } from "./world.mjs";

const OUT = join(import.meta.dirname, "out", "answered-prompts");
const NATIVE = process.argv.includes("--native");
const TITLE = "Copy the notes";
const LATER = "Think about lanes";
const CHOICE = "Pick a colour";
const MODEL = "claude-cli/haiku";
const overrides = { model: MODEL, permissionSet: { layers: ["$/permission-sets/ask-first"] } };

const ASK = `import { choose_option } from "$REGISTRY";

export const meta = { name: "Ask" };

export default async function ask() {
  return await choose_option({ prompt: "Which colour should the lane be?", options: ["Amber", "Blue", "Green"], comments: true });
}
`;

let failed = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`answered-prompts: ${ok ? "PASS" : "FAIL"} ${what}`);
  if (!ok) failed += 1;
};

/** The taskbar's strip in a picture, and the words of the badge on each of JaiRA's buttons. */
const taskbar = (name: string): string => {
  const said = execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(import.meta.dirname, "taskbar.ps1"), join(OUT, `${name}.png`)], { encoding: "utf8" }).trim();
  console.log(`answered-prompts: ${name}: ${said.split(/\r?\n/).join("  //  ")}`);
  return said;
};
/** Tried again until the badge says so: it is counted a moment after things move. */
const badgeSays = async (name: string, words: RegExp, tries = 8): Promise<boolean> => {
  for (let i = 0; i < tries; i++) {
    if (words.test(taskbar(name))) return true;
    await settle(700);
  }
  return false;
};
const AGAIN = "Copy them again";
const STORY = "Without any tool, write a story of 900 words about a lighthouse.";

/** Where the leaf saying exactly `words` stands, right of the sidebar unless `anywhere`. */
const leafAt = (app: App, words: string, anywhere = false): Promise<{ x: number; y: number } | null> =>
  app.evaluate(`(() => {
    const b = [...document.querySelectorAll("*")].filter((e) => e.children.length === 0 && (e.textContent || "").trim() === ${JSON.stringify(words)}).map((e) => e.getBoundingClientRect())
      .filter((b) => b.width > 0 && b.height > 0 && ${anywhere ? "b.left < 330" : "b.left > 330"}).at(-1);
    return b ? { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) } : null;
  })()`);

async function main(): Promise<void> {
  // Outside the checkout: Metro watches that, and holds a folder the engine is about to rename.
  const world = buildWorld(join(tmpdir(), "jaira-answered-prompts"));
  mkdirSync(join(world.project, "build"), { recursive: true });
  writeFileSync(join(world.project, "notes.txt"), "NOTES-OK\n");
  writeFileSync(join(world.project, ".jaira", "workflows", "ask.ts"), ASK);
  const app = await App.launch(world, { out: OUT, port: 9291, width: 1280, height: 900 });
  let native: NativeApp | undefined;
  try {
    await app.until(drawn, "Electron's window to draw");
    const { taskId } = await app.ipc<{ taskId: string }>("task:create", {
      title: TITLE,
      workflow: "session",
      conversation: true,
      inputs: { message: "Run exactly this one PowerShell command and no other: Copy-Item notes.txt build/copy.txt\nThen say in one short sentence that it is done.", improve: false },
    });
    await app.ipc("task:start", { taskId, overrides });
    const pending = async (): Promise<unknown[]> => (await app.ipc<{ taskId?: string }[]>("approval:pending", undefined)).filter((p) => p.taskId === taskId);
    await app.clickText("Chat");
    await app.until(says(TITLE), "the conversation in the list", 200);
    const row = (await leafAt(app, TITLE, true))!;
    await app.clickAt(row.x, row.y);
    for (let i = 0; (await pending()).length === 0; i++) {
      if (i > 240) throw new Error("the agent did not ask");
      await settle(500);
    }
    await app.until(`document.querySelector('[data-testid="approval"]') !== null`, "the prompt", 60);
    await settle(1200);
    await app.shot("1-asked", undefined, false);

    // Every frame from the press on, for a second and a half: a prompt drawn again as settled is the flash.
    await app.evaluate(`(() => {
      const seen = (globalThis.__seen = []);
      const until = performance.now() + 60000;
      const look = () => {
        const all = [...document.querySelectorAll('[data-testid="approval"]')];
        const said = all.length + ":" + all.map((e) => /Allow/.test(e.innerText) ? "asks" : "settled").join();
        if (seen.at(-1)?.said !== said) seen.push({ at: Math.round(performance.now()), said });
        if (performance.now() < until) requestAnimationFrame(look);
      };
      look();
    })(), true`);
    await app.clickText("Allow");
    await app.shot("2-pressed", undefined, false);
    await settle(2500);
    const frames = await app.evaluate<{ at: number; said: string }[]>("globalThis.__seen");
    console.log(`answered-prompts: the prompt's frames ${JSON.stringify(frames)}`);
    check(frames.length === 2 && frames[1]!.said === "0:", "the prompt goes in one step, with nothing in between");
    for (let i = 0; i < 120 && (await app.ipc<{ status: string } | null>("task:detail", { taskId }))?.status === "running"; i++) await settle(500);
    await settle(3000);
    await app.shot("3a-done", undefined, false);
    console.log(`answered-prompts: the thread says ${JSON.stringify((await app.evaluate<string>("document.body.innerText")).slice(-700))}`);

    // The pointer over the message: its rail stands in the gap, and nothing moves for it.
    const tops = (): Promise<string> => app.evaluate<string>(`JSON.stringify([...document.querySelectorAll('[data-testid="ws-phase-steps"], [aria-label="Show steps"]')].map((e) => Math.round(e.getBoundingClientRect().top * 10) / 10))`);
    const before = await tops();
    const message = (await leafAt(app, "Then say in one short sentence that it is done."))! ?? (await app.evaluate<{ x: number; y: number }>(`(() => { const b = [...document.querySelectorAll("*")].filter((e) => e.textContent.startsWith("Run exactly") && e.getBoundingClientRect().left > 330).at(-1).getBoundingClientRect(); return { x: b.left + 40, y: b.top + 20 }; })()`));
    await app.hover(message.x, message.y);
    await settle(500);
    await app.shot("4-rail", undefined, false);
    check((await tops()) === before, `nothing moves for the rail (${before})`);

    // The work opened, then the approval's own row in it.
    await app.evaluate(`document.querySelector('[aria-label="Show steps"]').click()`);
    await settle(1000);
    const row3 = await leafAt(app, "Approved");
    await app.shot("3b-work", undefined, false);
    console.log(`answered-prompts: the work says ${JSON.stringify((await app.evaluate<string>("document.body.innerText")).slice(300, 1100))}`);
    if (row3 !== null) await app.clickAt(row3.x, row3.y);
    await settle(1000);
    check(await app.evaluate<boolean>(`document.querySelectorAll('[data-testid="approval"]').length === 1 || (document.body.innerText.includes("Judged by") && document.body.innerText.includes("Deny"))`), "the approval's row opens as the card it was");
    await app.shot("3-answered", undefined, false);

    // Another conversation, with words left in its box.
    const later = await app.ipc<{ taskId: string }>("task:create", { title: LATER, workflow: "session", conversation: true, inputs: { message: STORY, improve: false } });
    await app.ipc("task:start", { taskId: later.taskId, overrides: { model: MODEL } });
    const other = await app.ipc<{ taskId: string }>("task:create", { title: "A second story", workflow: "session", conversation: true, inputs: { message: STORY, improve: false } });
    await app.ipc("task:start", { taskId: other.taskId, overrides: { model: MODEL } });
    check(await badgeSays("0-taskbar", /JaiRA \(checkout\).*JaiRA: .*2 working/), "the taskbar counts the two sessions at work");
    await app.ipc("draft:put", { key: `chat:${later.taskId}`, taskId: later.taskId, text: "half a thought" });
    await app.until(`document.querySelectorAll('[data-testid="row-drafted"]').length === 1`, "the row to be marked", 40).catch((e: Error) => console.log(`  ${e.message}`));
    check((await app.evaluate<number>(`document.querySelectorAll('[data-testid="row-drafted"]').length`)) === 1, "the row of the conversation with unsent words is marked");
    await app.shot("5-drafted", undefined, false);

    const picked = await app.ipc<{ taskId: string }>("task:create", { project: world.project, title: CHOICE, workflow: "ask" });
    await app.ipc("functions:approve", { project: world.project, files: [join(world.project, ".jaira", "workflows", "ask.ts")] });
    await app.ipc("task:start", { project: world.project, taskId: picked.taskId });
    await clickFirst(app, "All tasks");
    await settle(1500);
    await clickFirst(app, CHOICE);
    await app.until(`document.body.textContent.includes("Which colour should the lane be?") && document.body.textContent.includes("Amber")`, "the question", 400);
    await settle(800);
    await app.shot("6-choice-asked", undefined, false);
    check(await badgeSays("0b-taskbar", /JaiRA \(checkout\).*JaiRA: 1 asking/), "what waits on the person comes before what works");

    if (NATIVE) {
      const n = (native = await NativeApp.launch(world, { out: OUT, width: 1280, height: 900 }));
      // It opens where the last window stood: All tasks, where the sidebar has no Chat of a project's.
      await n.says("All tasks", 90);
      await n.press({ text: "project" });
      await settle(1000);
      await n.press({ text: "Chat" });
      await n.says(TITLE, 40);
      await settle(2000);
      await n.shot("native-5-drafted");
      check(await badgeSays("native-0b-taskbar", /JaiRA\.exe.*JaiRA: 1 asking/), "native: the taskbar counts what waits");
      await n.press({ text: TITLE });
      await n.says("Then say in one short", 30).catch(() => undefined);
      await settle(2000);
      await n.hover({ text: "Run exactly", starts: true });
      await settle(500);
      await n.shot("native-4-rail");
      await n.press({ label: "Show steps", nth: 0 });
      await settle(800);
      await n.press({ text: "Approved" });
      await settle(1000);
      await n.shot("native-3-answered");
      check(await n.shows("Judged by"), "native: the approval's row opens as the card it was");

      // The question, answered in the native window with a word of its own, then opened again.
      await n.press({ text: "All tasks" });
      await settle(1500);
      await n.press({ text: CHOICE });
      await n.says("Amber", 30);
      await settle(800);
      const comments = (await n.find({ text: "Comments (optional)" }))[0]!;
      await n.press({ x: comments.x + 60, y: comments.y + comments.h + 30 });
      await n.type("Easy on the eye");
      await n.shot("native-6-choice-asked");
      await n.press({ text: "Blue" });
      await n.until(async () => !(await n.shows("Amber")), "native: the question to go", 20);
      await settle(1500);
      // The list has shortened under its scroll, and what React Native measures in it stays off by that
      // much until the face is laid out again: the window is right, only this script's aim is not.
      await n.press({ text: "Steps" });
      await settle(700);
      await n.press({ text: "Conversation" });
      await settle(700);
      await n.press({ text: "Choose option" });
      await settle(1000);
      await n.shot("native-7-choice-answered");
      check((await n.shows("Amber")) && (await n.shows("Comments (optional)")), "native: the question's row opens as it was asked");

      // A prompt answered in the native window, looked at in every drawing the script makes from the press on.
      const asks = await app.ipc<{ taskId: string }>("task:create", { title: AGAIN, workflow: "session", conversation: true, inputs: { message: "Run exactly this one PowerShell command and no other: Copy-Item notes.txt build/again.txt\nThen say in one short sentence that it is done.", improve: false } });
      await app.ipc("task:start", { taskId: asks.taskId, overrides });
      await n.press({ text: "project" });
      await settle(800);
      await n.press({ text: "Chat" });
      await n.press({ text: AGAIN });
      await n.until(async () => (await n.find({ text: "Allow" })).length > 0, "native: the prompt", 90);
      await settle(1200);
      await n.shot("native-1-asked");
      await n.evaluate(`(function () {
        var hook = globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__, was = hook.onCommitFiberRoot, seen = globalThis.__seen = [], start = Date.now();
        var look = function () {
          var all = [];
          hook.renderers.forEach(function (_, id) { hook.getFiberRoots(id).forEach(function (root) {
            var stack = [{ f: root.current, card: -1 }];
            while (stack.length) { var top = stack.pop(); for (var f = top.f; f; f = f.sibling) {
              var card = top.card, p = f.memoizedProps;
              if (typeof f.type === "string" && p && p.testID === "approval") card = all.push("settled") - 1;
              if (card >= 0 && (f.tag === 6 ? p : p && p.children) === "Allow") all[card] = "asks";
              if (f.child) stack.push({ f: f.child, card: card });
            } }
          }); });
          var said = all.length + ":" + all.join();
          if (!seen.length || seen[seen.length - 1].said !== said) seen.push({ at: Date.now() - start, said: said });
        };
        look();
        hook.onCommitFiberRoot = function () { var out = was.apply(this, arguments); look(); return out; };
        return true;
      })()`);
      await n.press({ text: "Allow" });
      await n.shot("native-2-pressed");
      await settle(3000);
      const drew = JSON.parse(await n.evaluate<string>("JSON.stringify(globalThis.__seen)")) as { at: number; said: string }[];
      console.log(`answered-prompts: native: the prompt's drawings ${JSON.stringify(drew)}`);
      check(drew.length === 2 && drew[0]!.said === "1:asks" && drew[1]!.said === "0:", "native: the prompt goes in one step, with nothing in between");

      for (const title of ["Third story", "Fourth story"]) {
        const made = await app.ipc<{ taskId: string }>("task:create", { title, workflow: "session", conversation: true, inputs: { message: STORY, improve: false } });
        await app.ipc("task:start", { taskId: made.taskId, overrides: { model: MODEL } });
      }
      check(await badgeSays("native-0-taskbar", /JaiRA\.exe.*JaiRA: .*2 working/), "native: the taskbar counts the two sessions at work");
      check(n.complaints.length === 0, `the native window complained of nothing (${n.complaints.slice(0, 3).join(" | ")})`);
    }
  } catch (e) {
    await app.shot("failed", undefined, false).catch(() => undefined);
    await native?.shot("native-failed").catch(() => undefined);
    throw e;
  } finally {
    native?.close();
    await app.close();
  }
  console.log(`answered-prompts: ${failed === 0 ? "every check passed" : `${failed} failed`}`);
  if (failed > 0) process.exitCode = 1;
}

await main();
