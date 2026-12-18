/**
 * A message its conversation did not take (2026-12-18): drawn under the thread as the queued message's
 * bubble, in the failure's ink, with "not sent" and its own rail — Send again, Edit, Delete — whatever
 * the failure was. The person: "if a message wasnt sent (for whatever reason) it should essentially
 * share the queued ui which allows me to resend the message manually".
 *
 * Scripted answers (`fake`), so nothing is spent: the opening message is answered, and every reply to
 * the second fails ("the model is overloaded"). Passes when the second message is drawn once, as not
 * sent, with the three verbs and the failure over the box; "Send again" sends it (the script fails it
 * again, so it is not sent again — by a new call); and "Edit" puts it in the box.
 *
 *   npm --workspace @jaira/app run build
 *   npx tsx packages/app/shots/not-sent-message.mts
 */
import { join } from "node:path";
import { App } from "./driver.mjs";
import { drawn, says, settle } from "./parityWorld.mjs";
import { buildWorld } from "./world.mjs";

const OPENING = "Plan the lighthouse rota for next week.";
const SECOND = "And a second thing: who covers the weekend?";
const TITLE = "Plan the lighthouse rota";
const WHY = "the model is overloaded";
const OUT = join(import.meta.dirname, "out", "not-sent-message");
const WORLD = join(import.meta.dirname, ".world-not-sent-message");

/** The centre of the innermost element whose own text is exactly `text`, inside the not-sent bubble when `within`. */
const centreOf = (text: string, within = false): string => `(() => {
  const root = ${within ? `document.querySelector('[data-testid="unsent-message"]')` : "document.body"};
  if (!root) return null;
  const want = ${JSON.stringify(text)};
  const e = [...root.querySelectorAll('div, span')].filter((x) => x.innerText === want && ![...x.children].some((c) => c.innerText === want)).find((x) => { const b = x.getBoundingClientRect(); return b.width > 0 && b.height > 0; });
  if (!e) return null;
  const b = e.getBoundingClientRect();
  return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
})()`;
const bubble = `(() => document.querySelector('[data-testid="unsent-message"]')?.innerText ?? null)()`;
/** How many elements say exactly `text` themselves: a message drawn twice is two. */
const drawnTimes = (text: string): string => `(() => { const want = ${JSON.stringify(text)}; return [...document.querySelectorAll('div, span')].filter((x) => x.innerText === want && ![...x.children].some((c) => c.innerText === want)).length; })()`;

interface Thread {
  unsent?: Array<{ id: string; message: string; turn?: number }>;
}

async function main(): Promise<void> {
  const world = buildWorld(WORLD);
  const app = await App.launch(world, { out: OUT, port: 9273 });
  try {
    await app.until(drawn, "the window to draw");
    await app.resize(1180, 760);
    const made = await app.ipc<{ taskId: string }>("task:create", { title: TITLE, workflow: "session", conversation: true, inputs: { message: OPENING } });
    await app.ipc("task:start", { taskId: made.taskId, fake: [{ promptIncludes: "second thing", error: WHY }, { output: "Here is a rota: Monday, Tuesday, Wednesday." }] });
    await app.clickText("Chat");
    await app.until(says(TITLE), "the conversation in the Chat room", 200);
    await app.clickText(TITLE);
    await app.until(says("Here is a rota"), "the opening answer", 400);

    // The second message: its reply fails, with nothing said back.
    await app.ipc("chat:send", { taskId: made.taskId, instanceId: "", message: SECOND });
    await app.until(`(${bubble}) !== null`, "the message to be drawn as not sent", 400);
    await settle(800);
    const said = (await app.evaluate<string | null>(bubble)) ?? "";
    for (const want of [SECOND, "not sent", "Send again", "Edit", "Delete"]) if (!said.includes(want)) throw new Error(`the not-sent bubble does not say "${want}": ${JSON.stringify(said)}`);
    const times = await app.evaluate<number>(drawnTimes(SECOND));
    if (times !== 1) throw new Error(`the message is drawn ${times} times, not once`);
    if (!(await app.evaluate<boolean>(says(`Not sent — `))) || !(await app.evaluate<boolean>(says(WHY)))) throw new Error("the failure is not said over the box");
    await app.shot("1-not-sent");

    // Send again: sent by a press — and, the script failing it again, not sent again, by a new call.
    const before = (await app.ipc<Thread>("chat:thread", { taskId: made.taskId })).unsent?.[0]?.id;
    if (before === undefined) throw new Error("the thread reports nothing unsent");
    const again = await app.evaluate<{ x: number; y: number } | null>(centreOf("Send again", true));
    if (again === null) throw new Error("no Send again to press");
    await app.clickAt(again.x, again.y);
    let after: string | undefined;
    for (let tries = 0; tries < 100 && (after === undefined || after === before); tries++) {
      await settle(200);
      after = (await app.ipc<Thread>("chat:thread", { taskId: made.taskId })).unsent?.[0]?.id;
    }
    if (after === undefined || after === before) throw new Error("Send again sent nothing: the same failed call is still the unsent one");
    await app.until(`(${bubble}) !== null`, "the message to be drawn as not sent again", 400);
    await settle(600);
    if ((await app.evaluate<number>(drawnTimes(SECOND))) !== 1) throw new Error("after Send again the message is not drawn once");
    await app.shot("2-sent-again-and-failed-again");

    // Edit: back in the box, to be changed and sent in its own place.
    const edit = await app.evaluate<{ x: number; y: number } | null>(centreOf("Edit", true));
    if (edit === null) throw new Error("no Edit to press");
    await app.clickAt(edit.x, edit.y);
    await app.until(`(() => [...document.querySelectorAll('textarea')].some((t) => t.value === ${JSON.stringify(SECOND)}))()`, "the box to hold the message", 100);
    await settle(400);
    await app.shot("3-edit");
    console.log("passed");
  } finally {
    await app.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
