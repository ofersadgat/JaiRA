/**
 * One message asked of several models (decision 0036), in the real app with scripted answers (it spends
 * nothing): the composer's `+`, the answers beside each other, "Reply to all", and going on with one. What
 * each piece works out is `askedModels.test.ts`'s and `askSeveralModels.test.ts`'s; this is that a press
 * does what it says, and what it looks like.
 *
 *   npm --workspace @jaira/app run build
 *   npx tsx packages/app/shots/ask-several.mts [dark]
 */
import { join } from "node:path";
import { App } from "./driver.mjs";
import { drawn, says, settle } from "./parityWorld.mjs";
import { buildWorld } from "./world.mjs";

const dark = process.argv.includes("dark");
const OUT = join(import.meta.dirname, "out", dark ? "ask-several-dark" : "ask-several");
const WORLD = join(import.meta.dirname, dark ? ".world-ask-several-dark" : ".world-ask-several");
const TITLE = "Should the sync queue retry a failed push?";
const SECOND = "And what if it keeps failing?";
const THIRD = "Write that down as a rule.";

const LONG = "Retry once at once, since most failed pushes are a dropped connection.\n\nAfter that, wait: 1 s, 2 s, 4 s, up to a minute.\n\n```ts\nconst wait = Math.min(60_000, 1000 * 2 ** tries);\n```";
/** Each model in its own words, by what its id says. */
const RULES = [
  { model: "opus", words: ["Wait first. " + LONG, "Then stop after ten tries and say so.", "Rule: back off, stop at ten."] },
  { model: "gpt", words: ["Retry right away, twice, then queue it.", "Move it to a dead-letter list and ask the person.", "Rule: two quick tries, then the list."] },
  { model: "haiku", words: ["Never retry by itself.", "It cannot keep failing: it was never retried.", "Rule: do not retry."] },
];

/** Really there to press: the composer keeps hidden copies of its chips, to measure them by. */
const SEEN = `((x) => { const b = x.getBoundingClientRect(); if (b.width === 0) return false; const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return hit !== null && (x.contains(hit) || hit.contains(x)); })`;
const at = (selector: string, text?: string): string => `(() => {
  const e = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((x) => ${text === undefined ? "true" : `x.innerText.split("\\n")[0] === ${JSON.stringify(text)}`}).find(${SEEN});
  if (!e) return null;
  const b = e.getBoundingClientRect();
  return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
})()`;

async function main(): Promise<void> {
  const world = buildWorld(WORLD);
  const app = await App.launch(world, { out: OUT, port: dark ? 9284 : 9283 });
  const failures: string[] = [];
  const check = (ok: boolean, what: string): void => {
    console.log(`ask-several: ${ok ? "PASS" : "FAIL"} ${what}`);
    if (!ok) failures.push(what);
  };
  const shows = (text: string): Promise<boolean> => app.evaluate<boolean>(says(text));
  const press = async (selector: string, text?: string): Promise<void> => {
    await app.until(`${at(selector, text)} !== null`, `${text ?? selector} to press`, 60);
    const p = (await app.evaluate<{ x: number; y: number } | null>(at(selector, text)))!;
    await app.clickAt(p.x, p.y);
    await settle(350);
  };
  const send = async (message: string): Promise<void> => {
    await press("textarea");
    await app.type(message);
    await settle(200);
    await app.press("Enter", 13);
  };
  /** The first version a family's press gives, under a route. */
  const pick = async (route: string, family: string): Promise<void> => {
    await press("button", route);
    await press("button", family);
  };
  const count = (selector: string): Promise<number> => app.evaluate<number>(`[...document.querySelectorAll(${JSON.stringify(selector)})].filter(${SEEN}).length`);
  try {
    await app.until(drawn, "the window to draw");
    await app.preferTheme(dark ? "dark" : "light");
    await app.resize(1400, 900);
    const models = (await app.ipc<{ available: { models: Array<{ id: string }> } }>("chat:startPlan", {})).available.models.map((one) => one.id);
    const own = models.find((id) => /^anthropic\/claude-opus-/.test(id))!;
    const fake = RULES.flatMap(({ model, words }) =>
      [THIRD, SECOND, TITLE].map((said, i) => ({ promptIncludes: said, output: words[2 - i], model })),
    ).flatMap((rule) => models.filter((id) => id.includes(rule.model)).map((id) => ({ ...rule, model: id })));
    const made = await app.ipc<{ taskId: string }>("task:create", { title: TITLE, workflow: "session", conversation: true, inputs: { message: TITLE, improve: false } });
    await app.ipc("task:start", { taskId: made.taskId, overrides: { model: own }, fake });
    await app.clickText("Chat");
    await app.until(says(TITLE), "the conversation in the Chat room", 200);
    await app.clickText(TITLE);
    await app.until(says("Wait first."), "the opening answer", 200);
    await app.shot("1-plus", undefined, false);

    await press('[aria-label="Add a model"]');
    await app.until(says("Your keys"), "the picker", 50);
    await pick("openai", "GPT");
    await app.shot("2-added", undefined, false);
    await app.press("Escape", 27);
    await settle(300);
    check((await count('[aria-label^="Do not ask "]')) === 2, "two pills, each with its ×");
    await app.shot("3-pills", undefined, false);

    await send(SECOND);
    await app.until(says("Move it to a dead-letter list"), "the other model's answer", 200);
    await app.until(says("Then stop after ten tries"), "the conversation's own answer", 100);
    await settle(1500);
    check((await count('[aria-label^="Continue with "]')) === 2, "each answer can be gone on with");
    check((await app.evaluate<string>(`document.querySelector("textarea")?.placeholder ?? ""`)) === "Reply to all 2", "the box says it replies to all");
    await app.shot("4-side-by-side", undefined, false);

    await press('[aria-label="Add a model"]');
    await pick("anthropic", "Haiku");
    await app.press("Escape", 27);
    await send(THIRD);
    await app.until(says("Rule: back off"), "the third round", 200);
    await settle(1500);
    check((await count('[role="tab"] [title*=" · "]')) === 3, "three answers are tabs");
    await app.shot("5-tabs", undefined, false);
    await press('[role="tab"] [title^="openai/"]');
    await app.until(says("Rule: two quick tries"), "the second tab's answer", 40);

    await app.resize(420, 860);
    await settle(1200);
    await app.shot("6-narrow", undefined, false);
    await press('[aria-label="3 models"]');
    await app.until(says("Asking 3"), "the list of who is asked", 40);
    await app.shot("6-narrow-list", undefined, false);
    await press('[title^="openai/"]');
    await app.shot("6-narrow-change", undefined, false);
    await app.press("Escape", 27);
    await app.resize(1400, 900);
    await settle(800);
    // The narrow window is another page, and the wide one is made again: its tab is the first.
    await press('[role="tab"] [title^="openai/"]');
    await app.until(says("Rule: two quick tries"), "the second tab's answer again", 40);

    await press('[aria-label^="Continue with "]');
    await app.until(says("Asked 3 models"), "the mark after a choice", 100);
    await settle(1500);
    check(!(await shows("Then stop after ten tries")), "the answers not chosen are folded away");
    check(await shows("Move it to a dead-letter list"), "the chosen model's answers are the thread");
    check((await count('[aria-label^="Continue with "]')) === 0, "nothing is left to choose");
    check((await app.evaluate<string>(`document.querySelector("textarea")?.placeholder ?? ""`)) === "Reply…", "the box replies to one again");
    check(/gpt/.test(await app.evaluate<string>(`document.querySelector('[title^="Model: "]')?.title ?? ""`)), "the chosen model is the one in force");
    check((await count('[aria-label="Back"]:not([aria-disabled="true"]):not([disabled])')) === 0, "Back does not lead to the copy not chosen");
    await app.shot("7-chosen", undefined, false);

    await press("button", "Asked 3 models");
    await app.until(says("Then stop after ten tries"), "the others brought back", 60);
    await settle(800);
    await app.shot("8-shown", undefined, false);

    // The start page takes several too. Not sent: only a start made over IPC is scripted.
    await app.clickText("New");
    await press('[aria-label="Add a model"]');
    await pick("openai", "GPT");
    await app.press("Escape", 27);
    await settle(300);
    check((await count('[aria-label^="Do not ask "]')) >= 1, "the start page asks several");
    await app.shot("9-start", undefined, false);
    if (app.complaints.length > 0) failures.push(app.complaints.join("\n"));
  } catch (error) {
    await app.shot("failed", undefined, false).catch(() => undefined);
    throw error;
  } finally {
    await app.close();
  }
  if (failures.length > 0) throw new Error(failures.join("\n"));
  console.log("ask-several: all passed");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
