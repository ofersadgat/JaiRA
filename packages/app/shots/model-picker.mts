/**
 * The model picker in the real app (the person, 2026-12-29: "It can be hard to see/find the model you're
 * looking for in the list", then "I like C2, but with single columns as a fallback when size
 * constrained"): what it shows is `modelPicker.test.ts`'s, and this is that a press does what it says.
 *
 *   wide       the picker over a conversation's composer; a family pressed is its newest version
 *   pinned     that version pinned: kept in the engine's settings, and still there after a reload
 *   chosen     another model chosen, then the pin: its model is the one in force again
 *   narrow     the same in a narrow window: one column, a route, a family, a version, and it closes
 *
 *   npm --workspace @jaira/app run build                 the main process and the client
 *   npx tsx packages/app/shots/model-picker.mts
 */
import { join } from "node:path";
import { App } from "./driver.mjs";
import { drawn, says, settle } from "./parityWorld.mjs";
import { buildWorld } from "./world.mjs";

const OUT = join(import.meta.dirname, "out", "model-picker");
const WORLD = join(import.meta.dirname, ".world-model-picker");
const TITLE = "plan the rota";

const chip = `document.querySelector('[title^="Model: "]')`;
const model = `(${chip}?.title ?? "").slice("Model: ".length)`;
/** The centre of the first thing drawn under the picker's Find that a selector and a text name. */
const at = (selector: string, text?: string): string => `(() => {
  const e = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((x) => ${text === undefined ? "true" : `x.innerText.split("\\n")[0] === ${JSON.stringify(text)}`}).find((x) => x.getBoundingClientRect().width > 0);
  if (!e) return null;
  const b = e.getBoundingClientRect();
  return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
})()`;

async function press(app: App, selector: string, text?: string): Promise<void> {
  await app.until(`${at(selector, text)} !== null`, `${text ?? selector} to press`, 100);
  const p = (await app.evaluate<{ x: number; y: number } | null>(at(selector, text)))!;
  await app.clickAt(p.x, p.y);
  await settle(350);
}

const expectModel = async (app: App, want: (id: string) => boolean, what: string): Promise<string> => {
  await settle(250);
  const id = await app.evaluate<string>(model);
  if (!want(id)) {
    await app.shot("failed", undefined, false);
    throw new Error(`${what}: the model in force is ${id}`);
  }
  return id;
};

async function main(): Promise<void> {
  const world = buildWorld(WORLD);
  const app = await App.launch(world, { out: OUT, port: 9281 });
  const pins = async (): Promise<Array<{ model: string; effort?: string }>> => (await app.ipc<{ modelPins?: Array<{ model: string }> }>("settings:read", undefined)).modelPins ?? [];
  const open = async (): Promise<void> => {
    await app.until(`${chip} !== null`, "the Model chip", 200);
    await press(app, '[title^="Model: "]');
    await app.until(says("Your keys"), "the picker's routes", 100);
  };
  try {
    await app.until(drawn, "the window to draw");
    await app.resize(1280, 820);
    const made = await app.ipc<{ taskId: string }>("task:create", { title: TITLE, workflow: "session", conversation: true, inputs: { message: "Make a rota." } });
    await app.ipc("task:start", { taskId: made.taskId, fake: [{ output: "Here is a rota: Monday, Tuesday, Wednesday." }] });
    const toChat = async (): Promise<void> => {
      await app.clickText("Chat");
      await app.until(says(TITLE), "the conversation in the Chat room", 200);
      await app.clickText(TITLE);
      await app.until(says("Here is a rota"), "the opening answer", 400);
    };
    await toChat();

    await open();
    await press(app, "button", "anthropic");
    await press(app, "button", "Opus");
    const opus = await expectModel(app, (id) => /^anthropic\/claude-opus-/.test(id), "Opus pressed under anthropic");
    await app.shot("1-wide", undefined, false);

    // The pin of the version in force: the one on the row that carries its id.
    const pin = `(() => { let row = [...document.querySelectorAll('[title="${opus}"]')].find((e) => e.getBoundingClientRect().width > 0) ?? null; while (row && !row.querySelector('[aria-label="Pin"]')) row = row.parentElement; const b = row?.querySelector('[aria-label="Pin"]').getBoundingClientRect(); return b ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null; })()`;
    const where = await app.evaluate<{ x: number; y: number } | null>(pin);
    if (where === null) throw new Error("no pin on the version in force");
    await app.clickAt(where.x, where.y);
    await settle(800);
    if ((await pins()).map((p) => p.model).join() !== opus) throw new Error(`the pin was not kept: ${JSON.stringify(await pins())}`);
    await app.shot("2-pinned", undefined, false);

    await press(app, "button", "Haiku");
    await expectModel(app, (id) => /^anthropic\/claude-haiku-/.test(id), "Haiku pressed");
    await app.evaluate("location.reload()");
    await app.until(drawn, "the window to draw again");
    await settle(1500);
    if (!(await app.evaluate<boolean>(says("Here is a rota")))) await toChat();
    await open();
    await press(app, '[aria-label*=", anthropic"]');
    await expectModel(app, (id) => id === opus, "the pin pressed after a reload");
    await app.shot("3-chosen", undefined, false);

    // One column: a window with no room for three.
    await app.resize(720, 820);
    await app.evaluate("location.reload()");
    await app.until(drawn, "the narrow window to draw");
    await settle(1500);
    await open();
    await app.until(says("Pinned"), "the pins over the routes", 50);
    await app.shot("4-narrow", undefined, false);
    await press(app, "button", "anthropic");
    await press(app, "button", "Sonnet");
    await app.shot("5-narrow-versions", undefined, false);
    await press(app, '[title^="anthropic/claude-sonnet-"]');
    await expectModel(app, (id) => /^anthropic\/claude-sonnet-/.test(id), "a Sonnet pressed");
    if (await app.evaluate<boolean>(says("Your keys"))) throw new Error("the one column stayed open after a pick");
    if (app.complaints.length > 0) throw new Error(app.complaints.join("\n"));
    console.log("passed");
  } finally {
    await app.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
