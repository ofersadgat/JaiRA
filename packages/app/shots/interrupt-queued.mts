/**
 * A message sent while the conversation is busy (2026-12-29): the box empties, the message is drawn once
 * under the thread as queued, and "Interrupt" is on that message — nothing over the box offers it. The
 * person: "the text wasnt removed from the composer and the interrupt box wasnt attached to the message
 * and the interrupted message should be attached to the bottom since it hasnt been sent yet".
 *
 * A real agent (claude-cli/haiku — this rig spends a little): a scripted answer settles too soon to be
 * interrupted. Passes when the press stops the reply and the queued message
 * is the conversation's next, and its answer stays in the thread once it has settled.
 *
 *   npm --workspace @jaira/app run build
 *   npx tsx packages/app/shots/interrupt-queued.mts
 */
import { join } from "node:path";
import { App } from "./driver.mjs";
import { drawn, says, settle } from "./parityWorld.mjs";
import { buildWorld } from "./world.mjs";

const TITLE = "Interrupt a queued message";
const MODEL = "claude-cli/haiku";
const SECOND = "Stop that. Reply with only the word made of zeb and ra.";
const OUT = join(import.meta.dirname, "out", "interrupt-queued");
const WORLD = join(import.meta.dirname, ".world-interrupt-queued");
const SET = { read_file: "allow", glob: "allow", grep: "allow", shell: "ask", other: "ask" };

const bubble = `(document.querySelector('[data-testid="queued-message"]')?.innerText ?? null)`;
const interruptAt = `(() => {
  const root = document.querySelector('[data-testid="queued-message"]');
  const e = root && [...root.querySelectorAll('div, span')].find((x) => x.innerText === "Interrupt" && ![...x.children].some((c) => c.innerText === "Interrupt"));
  if (!e) return null;
  const b = e.getBoundingClientRect();
  return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
})()`;
const rowAt = `(() => {
  const all = [...document.querySelectorAll('div, span')].filter((x) => x.innerText === ${JSON.stringify(TITLE)}).map((x) => x.getBoundingClientRect()).filter((b) => b.width > 0);
  const b = all.sort((a, z) => a.left - z.left || a.top - z.top)[0];
  return b ? { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) } : null;
})()`;
const boxAt = `(() => { const b = document.querySelector('textarea')?.getBoundingClientRect(); return b ? { x: Math.round(b.left + 40), y: Math.round(b.top + 24) } : null; })()`;
const boxHolds = `(document.querySelector('textarea')?.value ?? null)`;

async function main(): Promise<void> {
  const world = buildWorld(WORLD);
  const app = await App.launch(world, { out: OUT, port: 9274 });
  const failures: string[] = [];
  const check = (ok: boolean, what: string): void => {
    console.log(`interrupt-queued: ${ok ? "PASS" : "FAIL"} ${what}`);
    if (!ok) failures.push(what);
  };
  try {
    await app.until(drawn, "the window to draw");
    await app.resize(1180, 760);
    const made = await app.ipc<{ taskId: string }>("task:create", { title: TITLE, workflow: "session", conversation: true, inputs: { message: "Without any tool, write a story of 1500 words about a lighthouse." } });
    await app.ipc("task:start", { taskId: made.taskId, overrides: { model: MODEL, permissionSet: SET } });
    await app.clickText("Chat");
    await app.until(says(TITLE), "the conversation in the Chat room", 200);
    // Its row in the sidebar: the strip of what runs says the same title.
    const row = await app.evaluate<{ x: number; y: number } | null>(rowAt);
    if (row === null) throw new Error("no row for the conversation");
    await app.clickAt(row.x, row.y);
    await app.until(says("lighthouse"), "the conversation to open", 80);
    await settle(5000);

    const box = await app.evaluate<{ x: number; y: number } | null>(boxAt);
    if (box === null) throw new Error("no box to type in");
    await app.clickAt(box.x, box.y);
    await app.type(SECOND);
    await settle(400);
    check((await app.evaluate<string | null>(boxHolds)) === SECOND, "the box holds what was typed");
    check(!(await app.evaluate<boolean>(says("Interrupt with this message"))), "nothing over the box offers an interrupt");
    await app.press("Enter", 13);
    await app.until(`${bubble} !== null`, "the message to be drawn as queued", 100);
    await settle(400);
    check((await app.evaluate<string | null>(boxHolds)) === "", "the box is empty once it is sent");
    check(((await app.evaluate<string | null>(bubble)) ?? "").includes(SECOND), "the message is drawn as queued");
    const at = await app.evaluate<{ x: number; y: number } | null>(interruptAt);
    check(at !== null, "the queued message carries Interrupt");
    await app.shot("1-queued", undefined, false);
    if (at !== null) {
      await app.clickAt(at.x, at.y);
      await app.until(`${bubble} === null`, "the queued message to be taken", 100);
      // Off the run's own history: the window says it only for a moment.
      let stopped = false;
      for (let i = 0; i < 60 && !stopped; i += 1) {
        stopped = (await app.ipc<Array<{ status?: string }>>("session:history", { taskId: made.taskId }))[0]?.status === "error";
        if (!stopped) await settle(250);
      }
      check(stopped, "the reply was stopped");
      check(await app.evaluate<boolean>(says(SECOND)), "the message is in the conversation");
      check((await app.evaluate<string | null>(boxHolds)) === "", "the box is still empty");
      // The answer, and still there once the call has settled: it used to stream in and then go (2026-12-29).
      const answered = await app.until(says("ebra"), "the answer to the message", 300).then(() => true, () => false);
      check(answered, "the message is answered");
      const last = async (): Promise<boolean> => (await app.ipc<{ session: { turns: Array<{ role: string; text?: string }> } } | null>("chat:thread", { taskId: made.taskId }))?.session.turns.at(-1)?.text?.toLowerCase().includes("zebra") ?? false;
      await settle(12_000);
      check(await last(), "the answer is the conversation's last turn once it has settled");
      check(await app.evaluate<boolean>(says("ebra")), "the answer is still drawn");
      await app.shot("2-interrupted", undefined, false);
    }
  } catch (e) {
    await app.shot("failed", undefined, false).catch(() => undefined);
    throw e;
  } finally {
    await app.close();
  }
  if (failures.length > 0) process.exit(1);
  console.log("interrupt-queued: all passed");
}

void main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
