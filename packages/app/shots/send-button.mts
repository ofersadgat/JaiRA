/**
 * The composer's Send button, and the banner that says what broke, in JaiRA for Windows and in Electron's
 * window on one world (2026-12-30, the person: "Why does hitting the send button in native windows jaira
 * produce a popup asking to copy or dismiss?", then "It isnt properly showing the error").
 *
 * The button handed its press's event to the send as the words to send, which threw. The banner that said
 * so natively stood as wide as its two buttons, its words given no room. Scripted answers: nothing is spent.
 *
 *   npm --workspace @jaira/app run build         # the engine and Electron's page
 *   npm --workspace @jaira/windows run start     # leave running: Metro, on this checkout
 *   npx tsx packages/app/shots/send-button.mts
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { App } from "./driver.mjs";
import { NativeApp } from "./nativeDriver.mjs";
import { drawn, says, settle } from "./parityWorld.mjs";
import { buildWorld } from "./world.mjs";

const OUT = join(import.meta.dirname, "out", "send-button");
const TITLE = "Plan the lighthouse rota";
const WORDS = "Something failed in the interface: ";
const LOST = "TypeError: a failure raised by the check";
const LONG = `${LOST}, ${"with a great deal to say about itself, ".repeat(6)}and an end`;

async function main(): Promise<void> {
  // Outside the checkout: Metro watches that, and holds a folder the engine is about to rename.
  const world = buildWorld(join(tmpdir(), "jaira-send-button"));
  const app = await App.launch(world, { out: OUT, port: 9294, width: 1280, height: 900 });
  const failures: string[] = [];
  const check = (ok: boolean, what: string): void => {
    console.log(`send-button: ${ok ? "PASS" : "FAIL"} ${what}`);
    if (!ok) failures.push(what);
  };
  let native: NativeApp | undefined;
  try {
    await app.until(drawn, "Electron's window to draw");
    const made = await app.ipc<{ taskId: string }>("task:create", { title: TITLE, workflow: "session", conversation: true, inputs: { message: "Plan the lighthouse rota for next week." } });
    await app.ipc("task:start", { taskId: made.taskId, fake: [{ promptIncludes: "weekend", output: "Wren covers the weekend." }, { promptIncludes: "Monday", output: "Tern covers Monday." }, { output: "Here is a rota." }] });

    const n = (native = await NativeApp.launch(world, { out: OUT, width: 1280, height: 900 }));
    await n.says("Chat", 90);
    await n.press({ text: "Chat" });
    await n.press({ text: TITLE });
    await n.says("Here is a rota", 40);
    await settle(1000);
    // A letter at a time, as a person types: a line posted all at once can lose letters while the page is busy.
    await n.typeInto("Reply", "w");
    for (const letter of "eekend") await n.type(letter);
    await settle(800);
    await n.shot("1-typed-native");
    const held = await n.evaluate<string[]>(`(function () { var out = []; __REACT_DEVTOOLS_GLOBAL_HOOK__.renderers.forEach(function (_, id) { __REACT_DEVTOOLS_GLOBAL_HOOK__.getFiberRoots(id).forEach(function (root) { var stack = [root.current]; while (stack.length) for (var f = stack.pop(); f; f = f.sibling) { if (typeof f.type === "string" && /TextInput$/.test(f.type) && String(f.memoizedProps.placeholder).indexOf("Reply") === 0) out.push(f.memoizedProps.text || f.memoizedProps.value || ""); if (f.child) stack.push(f.child); } }); }); return out; })()`);
    check(held.includes("weekend"), `the box holds what was typed (${JSON.stringify(held)})`);
    await n.press({ label: "Send" });
    await n.says("Wren covers the weekend", 20).catch(() => undefined);
    await n.shot("2-sent-native");
    check(await n.shows("Wren covers the weekend"), "the native Send button sends what is typed");
    const complaints = n.complaints.filter((each) => each.includes("uncaught in the interface"));
    check(complaints.length === 0, `and nothing was thrown (${complaints.join(" | ").slice(0, 300)})`);

    // The banner, for a short failure and for one longer than the window.
    for (const [name, text] of [["short", LOST], ["long", LONG]] as const) {
      // Handed to the banner itself: a development build's own overlay stands over it for an error really thrown.
      await n.evaluate(`__r.getModules().forEach(function (m) { if (m.isInitialized && /renderer.crashReport\\.ts$/.test(m.verboseName || "")) m.publicModule.exports.reportLooseError({ at: Date.now(), text: ${JSON.stringify(`${text}\n    at send (address at index.windows:1:4962861)`)} }); })`);
      await settle(1200);
      await n.shot(`3-banner-${name}-native`);
      const words = (await n.find({ text: WORDS, starts: true }))[0];
      const copy = (await n.find({ text: "Copy" })).at(-1);
      const dismiss = (await n.find({ text: "Dismiss" })).at(-1);
      console.log(`send-button: ${name} ${JSON.stringify({ words, copy, dismiss })}`);
      check(words !== undefined && words.w > 300 && words.h < 30, `the native banner says a ${name} failure, on one line`);
      check(words !== undefined && copy !== undefined && dismiss !== undefined && words.x + words.w <= copy.x && copy.x + copy.w < dismiss.x && dismiss.x + dismiss.w < 1280, `with both its buttons whole beside a ${name} one`);
      if (dismiss !== undefined) await n.press({ text: "Dismiss", nth: -1 });
      check((await n.find({ text: "Dismiss" })).length === 0, "and Dismiss puts it away");
    }

    // Electron's.
    await app.clickText("Chat");
    await settle(1500);
    await app.clickText(TITLE);
    await app.until(says("Here is a rota"), "the conversation in Electron's window", 200);
    await app.evaluate(`(() => { const b = [...document.querySelectorAll("textarea")].filter((e) => e.getBoundingClientRect().width > 0).pop(); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(b, "And who covers Monday?"); b.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await settle(500);
    const at = await app.evaluate<{ x: number; y: number }>(`(() => { const r = [...document.querySelectorAll('[aria-label="Send"]')].map((e) => e.getBoundingClientRect()).find((b) => b.width > 0); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await app.clickAt(at.x, at.y);
    await app.until(says("Tern covers Monday"), "the answer in Electron's window", 100).catch(() => undefined);
    await app.shot("4-sent-electron", undefined, false);
    check(await app.evaluate<boolean>(says("Tern covers Monday")), "Electron's Send button sends what is typed");
    for (const [name, text] of [["short", LOST], ["long", LONG]] as const) {
      await app.evaluate(`(window.dispatchEvent(new ErrorEvent("error", { error: new TypeError(${JSON.stringify(text.slice("TypeError: ".length))}), message: "x" })), true)`);
      await settle(600);
      await app.shot(`5-banner-${name}-electron`, undefined, false);
      const box = await app.evaluate<{ w: number; words: number } | null>(`(() => { const e = [...document.querySelectorAll('[role="alert"]')].find((x) => x.textContent.startsWith(${JSON.stringify(WORDS)})); return e ? { w: e.getBoundingClientRect().width, words: e.firstElementChild.getBoundingClientRect().width } : null; })()`);
      check(box !== null && box.words > 300 && box.w <= 720.5, `Electron's banner says a ${name} failure (${JSON.stringify(box)})`);
    }
  } finally {
    native?.close();
    await app.close();
  }
  console.log(`send-button: ${failures.length === 0 ? "every check passed" : `${failures.length} failed`}`);
  if (failures.length > 0) process.exitCode = 1;
}

await main();
