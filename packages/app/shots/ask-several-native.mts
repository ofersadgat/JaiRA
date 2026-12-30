/**
 * `ask-several.mts` in JaiRA for Windows: the picker, one message asked of several models, "Reply to all"
 * and going on with one, pressed and typed in the native window over the same scripted engine. Beside it an
 * Electron window on the same world, which has to come to show the same.
 *
 *   npm --workspace @jaira/app run build              # the engine and Electron's page
 *   npm --workspace @jaira/windows run start          # leave running: Metro, on this checkout
 *   npx tsx packages/app/shots/ask-several-native.mts
 *
 * What `nativeDriver.mts` needs is said there.
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { App } from "./driver.mjs";
import { NativeApp } from "./nativeDriver.mjs";
import { drawn, says } from "./parityWorld.mjs";
import { buildWorld } from "./world.mjs";

const OUT = join(import.meta.dirname, "out", "ask-several-native");
const TITLE = "Should the sync queue retry a failed push?";
const SECOND = "And what if it keeps failing?";
const THIRD = "Write that down as a rule.";
const RULES = [
  { model: "opus", words: ["Wait first, then try again.", "Then stop after ten tries and say so.", "Rule: back off, stop at ten."] },
  { model: "gpt", words: ["Retry right away, twice, then queue it.", "Move it to a dead-letter list and ask the person.", "Rule: two quick tries, then the list."] },
  { model: "haiku", words: ["Never retry by itself.", "It cannot keep failing: it was never retried.", "Rule: do not retry."] },
];
/** The second answer's tab: the same words are a heading above it and a pill below. */
const TAB = { text: "GPT-5.5", nth: -2 };
const ESCAPE = 27;
const ENTER = 13;

async function main(): Promise<void> {
  // Outside the checkout: Metro watches that, and holds a folder the engine is about to rename.
  const world = buildWorld(join(tmpdir(), "jaira-ask-several-native"));
  const app = await App.launch(world, { out: OUT, port: 9285 });
  const failures: string[] = [];
  const check = (ok: boolean, what: string): void => {
    console.log(`ask-several-native: ${ok ? "PASS" : "FAIL"} ${what}`);
    if (!ok) failures.push(what);
  };
  let native: NativeApp | undefined;
  try {
    await app.until(drawn, "Electron's window to draw");
    const models = (await app.ipc<{ available: { models: Array<{ id: string }> } }>("chat:startPlan", {})).available.models.map((one) => one.id);
    const own = models.find((id) => /^anthropic\/claude-opus-/.test(id))!;
    const fake = RULES.flatMap(({ model, words }) =>
      [THIRD, SECOND, TITLE].map((said, i) => ({ promptIncludes: said, output: words[2 - i], model })),
    ).flatMap((rule) => models.filter((id) => id.includes(rule.model)).map((id) => ({ ...rule, model: id })));
    const made = await app.ipc<{ taskId: string }>("task:create", { title: TITLE, workflow: "session", conversation: true, inputs: { message: TITLE, improve: false } });
    await app.ipc("task:start", { taskId: made.taskId, overrides: { model: own }, fake });

    const n = (native = await NativeApp.launch(world, { out: OUT, width: 1400, height: 900 }));
    const count = async (label: string): Promise<number> => (await n.find({ label, starts: true })).length;
    const send = async (message: string): Promise<void> => {
      await n.typeInto("Reply", message);
      
      await n.key(ENTER);
    };
    await n.says("Chat", 90);
    await n.press({ text: "Chat" });
    await n.press({ text: TITLE });
    await n.says("Wait first", 40);
    await n.shot("1-plus");

    await n.press({ label: "Add a model" });
    await n.says("Your keys");
    await n.press({ text: "openai" });
    await n.shot("2-picker");
    await n.press({ text: "GPT" });
    await n.key(ESCAPE);
    check(!(await n.shows("Your keys")), "Escape closes the picker after a pick");
    check((await count("Do not ask ")) === 2, "two pills, each with its ×");
    await n.shot("3-pills");

    await send(SECOND);
    await n.says("Move it to a dead-letter list", 40);
    await n.says("Then stop after ten tries", 20);
    await n.until(async () => (await count("Continue with ")) === 2, "each answer to go on with", 15).then(() => check(true, "each answer can be gone on with"), () => check(false, "each answer can be gone on with"));
    check(await n.shows("Reply to all 2"), "the box says it replies to all");
    await n.shot("4-side-by-side");

    await n.press({ label: "Add a model" });
    // The route's row, not the answer's heading over it.
    await n.press({ text: "anthropic", nth: -1 });
    await n.press({ text: "Haiku" });
    await n.key(ESCAPE);
    await send(THIRD);
    await n.says("Rule: back off", 40);
    await n.shot("5-tabs");
    await n.press(TAB);
    await n.says("Rule: two quick tries", 10);
    check(!(await n.shows("Rule: back off")), "a tab shows its answer and no other");

    await n.resize(420, 860);
    await n.shot("6-narrow");
    await n.press({ label: "3 models" });
    await n.says("Asking 3");
    await n.shot("6-narrow-list");
    await n.key(ESCAPE);
    await n.resize(1400, 900);

    await n.press(TAB);
    await n.says("Rule: two quick tries", 10);
    await n.press({ label: "Continue with ", starts: true });
    await n.says("Asked 3 models", 30);
    check(!(await n.shows("Then stop after ten tries")), "the answers not chosen are folded away");
    check(await n.shows("Move it to a dead-letter list"), "the chosen model's answers are the thread");
    check((await count("Continue with ")) === 0, "nothing is left to choose");
    await n.shot("7-chosen");
    await n.press({ text: "Show" });
    await n.says("Then stop after ten tries", 15);
    await n.shot("8-shown");

    await n.press({ text: "New" });
    await n.says("What are we doing?", 15);
    await n.press({ label: "Add a model" });
    await n.press({ text: "openai" });
    await n.press({ text: "GPT" });
    await n.key(ESCAPE);
    check((await count("Do not ask ")) >= 1, "the start page asks several");
    await n.shot("9-start");

    await app.clickText("Chat");
    await app.clickText(TITLE);
    await app.until(says("Asked 3 models"), "Electron's window to show the same", 100);
    check(true, "Electron's window shows the same conversation");
    await app.shot("10-electron", undefined, false);
    failures.push(...n.complaints);
  } catch (e) {
    await native?.shot("failed").catch(() => undefined);
    failures.push(e instanceof Error ? e.message : String(e));
  } finally {
    native?.close();
    await app.close();
  }
  for (const failure of failures) console.error(`ask-several-native: ${failure}`);
  process.exit(failures.length > 0 ? 1 : 0);
}

void main();
