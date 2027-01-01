/**
 * A conversation drawn larger (`ZoomBox`, 2026-12-31), and the three looks of the button that stops:
 * its pane's ⋯ menu zooms it and stays open; Ctrl with the wheel, + − and 0 do too, with a pill over the
 * composer that goes by itself; the boxes grow with the text; nothing outside the conversation moves; the
 * thread stays at its end; hover cards still hang from what they are about; a reload keeps it.
 *
 * Scripted answers (`fake`), so nothing is spent.
 *
 *   npm --workspace @jaira/app run build
 *   npx tsx packages/app/shots/chat-zoom.mts
 */
import { join } from "node:path";
import { App } from "./driver.mjs";
import { clickTitled, drawn, says, settle, start } from "./parityWorld.mjs";
import { blockedAtTheGate, buildWorld } from "./world.mjs";

const OUT = join(import.meta.dirname, "out", "chat-zoom");
const TITLE = "Zoom this one";
const HELD = "Still answering";
const PARKED = "Waits at its gate";
const PARA = "The picker lists every lane, and a card is moved by choosing the lane it should be in. ".repeat(5);
const use = (id: string, name: string, input: unknown): unknown => ({ type: "tool_use", id, name, input });
const result = (id: string, content: string): unknown => ({ type: "tool_result", tool_use_id: id, content });
const ANSWER = `${Array.from({ length: 9 }, (_, i) => `${i + 1}. ${PARA}`).join("\n\n")}\n\nThe last line.`;
const FAKE = [{ output: ANSWER, messages: [
  { role: "assistant", content: [use("t1", "Read", { file_path: "src/a.ts" }), use("t2", "Read", { file_path: "src/b.ts" })] },
  { role: "user", content: [result("t1", "a"), result("t2", "b")] },
  { role: "assistant", content: [{ type: "text", text: ANSWER }] },
] }];

interface Look { zoom: number; title: number; column: number; bar: number; below: number; box: number; sidebar: string; pill: string | null }
const LOOK = `(() => {
  const leaf = (t) => [...document.querySelectorAll("*")].filter((e) => e.children.length === 0 && e.textContent === t).at(-1);
  const area = document.querySelector("textarea");
  const last = leaf("The last line.");
  const s = [...document.querySelectorAll("div")].filter((e) => e.scrollHeight > e.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.contains(last)).at(-1);
  const pill = document.querySelector('[aria-label="Zoom back to 100%"]')?.parentElement;
  return {
    zoom: area.currentCSSZoom, title: last.getBoundingClientRect().height, column: last.getBoundingClientRect().width, bar: s?.getBoundingClientRect().bottom ?? 0,
    below: s ? Math.round(s.scrollHeight - s.scrollTop - s.clientHeight) : 0, box: area.getBoundingClientRect().height,
    sidebar: [...document.querySelectorAll("*")].filter((e) => e.children.length === 0 && e.textContent === "Settings").map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(); })[0],
    pill: pill ? pill.innerText.replace(/\\s+/g, " ") : null,
  };
})()`;
const stopLook = `(() => { const e = document.querySelector('[aria-label="Stop"], [aria-label="Stop the workflow"], [aria-label="End"]'); if (!e) return null; const c = getComputedStyle(e); const r = e.getBoundingClientRect(); return { label: e.getAttribute("aria-label"), title: e.getAttribute("title"), ground: c.backgroundColor, w: r.width, h: r.height, x: r.left, y: r.top }; })()`;

async function main(): Promise<void> {
  const world = buildWorld(join(import.meta.dirname, ".world-chat-zoom"));
  const app = await App.launch(world, { out: OUT, port: 9283 });
  const failures: string[] = [];
  const check = (ok: boolean, what: string, saw?: unknown): void => {
    console.log(`chat-zoom: ${ok ? "PASS" : "FAIL"} ${what}${ok || saw === undefined ? "" : ` — ${JSON.stringify(saw)}`}`);
    if (!ok) failures.push(what);
  };
  const look = (): Promise<Look> => app.evaluate<Look>(LOOK);
  const middle = (label: string): Promise<{ x: number; y: number }> => app.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(`[aria-label=${JSON.stringify(label)}]`)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const press = async (label: string): Promise<void> => { const at = await middle(label); await app.clickAt(at.x, at.y); await settle(350); };
  /** Its row in the sidebar: the strip of what runs says the same title. */
  const row = async (title: string): Promise<void> => {
    const at = await app.evaluate<{ x: number; y: number }>(`(() => { const r = [...document.querySelectorAll("*")].filter((e) => e.children.length === 0 && e.textContent === ${JSON.stringify(title)}).map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0).sort((a, b) => a.left - b.left)[0]; return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await app.clickAt(at.x, at.y);
  };
  const stopShot = async (name: string): Promise<{ label: string; title: string; ground: string } | null> => {
    const s = await app.evaluate<{ label: string; title: string; ground: string; x: number; y: number } | null>(stopLook);
    console.log(name, JSON.stringify(s));
    await app.shot(name, undefined, false);
    return s;
  };
  const talk = async (title: string, fake: unknown): Promise<void> => {
    const made = await app.ipc<{ taskId: string }>("task:create", { title, workflow: "session", conversation: true, inputs: { message: "How does the picker work?" } });
    await app.ipc("task:start", { taskId: made.taskId, fake });
  };
  try {
    await app.until(drawn, "the window to draw");
    await app.resize(1500, 900);
    await talk(TITLE, FAKE);
    await talk(HELD, [{ hold: "interrupt", output: "Stopped." }]);
    await app.clickText("Chat");
    await app.until(says(TITLE), "the conversation to be listed", 200);
    await row(TITLE);
    await app.until(says("The last line."), "the answer", 200);
    await settle(1200);
    const before = await look();
    check(before.zoom === 1 && before.below < 3, "opens at 100%, at its end", before);
    const ended = await stopShot("stop-end");
    check(ended?.label === "End", "a conversation that waits offers to end it", ended);

    await press("This pane's menu");
    await app.until(says("Zoom"), "the menu's Zoom row");
    for (let i = 0; i < 3; i++) await press("Zoom in");
    await settle(600);
    const big = await look();
    await app.shot("menu-150", undefined, false);
    check(big.zoom === 1.5, "three presses in the open menu are 150%", big);
    check(Math.abs(big.title / before.title - 1.5) < 0.05, "the text grew by as much", [before.title, big.title]);
    check(big.box > before.box * 1.4, "the composer grew with it", [before.box, big.box]);
    check(big.sidebar === before.sidebar, "nothing outside the conversation moved", [before.sidebar, big.sidebar]);
    check(big.below < 3, "the thread is still at its end", big.below);
    check(big.pill === null, "the menu shows no pill");
    await app.press("Escape", 27);
    await settle(300);

    // The wheel, over the thread.
    await app.wheel({ x: 760, y: 300 }, 100, true);
    await settle(300);
    const wheeled = await look();
    await app.shot("pill-125", undefined, false);
    check(wheeled.zoom === 1.25 && /^Zoom 125% ?Reset$/.test(wheeled.pill ?? ""), "Ctrl and a notch down is one step, with the pill", wheeled);
    check(wheeled.below < 3, "still at its end", wheeled.below);
    await settle(2200);
    check((await look()).pill === null, "the pill goes by itself");

    // A card on the work summary hangs from its chip.
    await app.evaluate(`document.querySelector("textarea") && [...document.querySelectorAll("*")].find((e) => e.children.length === 0 && e.textContent === "2 files")?.scrollIntoView({ block: "center" })`);
    await settle(500);
    const chip = await app.evaluate<{ x: number; y: number; bottom: number; left: number } | null>(`(() => { const e = [...document.querySelectorAll("*")].find((e) => e.children.length === 0 && e.textContent === "2 files"); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, bottom: r.bottom, left: r.left }; })()`);
    if (chip !== null) {
      await app.hover(chip.x, chip.y);
      await settle(900);
      await app.shot("card-125", undefined, false);
      const card = await app.evaluate<{ top: number; left: number } | null>(`(() => { const e = [...document.querySelectorAll("div")].filter((e) => { const r = e.getBoundingClientRect(); return Math.round(r.width) === 560 && /src\\/a\\.ts|a\\.ts/.test(e.innerText); })[0]; if (!e) return null; const r = e.getBoundingClientRect(); return { top: r.top, left: r.left }; })()`);
      check(card !== null && Math.abs(card.top - chip.bottom) < 24 && Math.abs(card.left - chip.left) < 40, "the card hangs from its chip", { chip, card });
    } else check(false, "the summary has its chip");

    // The keys, typed in the composer.
    const area = await app.evaluate<{ x: number; y: number }>(`(() => { const r = document.querySelector("textarea").getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2 }; })()`);
    await app.clickAt(area.x, area.y);
    await app.press("=", 187, { ctrl: true });
    await settle(300);
    check((await look()).zoom === 1.5, "Ctrl + is a step up", await look());
    await app.press("0", 48, { ctrl: true });
    await settle(300);
    const reset = await look();
    check(reset.zoom === 1, "Ctrl 0 is 100%", reset);
    for (let i = 0; i < 3; i++) await app.press("-", 189, { ctrl: true });
    await settle(400);
    const small = await look();
    await app.shot("pill-80", undefined, false);
    check(Math.abs(small.zoom - 0.8) < 0.001 && small.column >= 0, "Ctrl − stops at 80%", small);
    for (let i = 0; i < 12; i++) await app.press("=", 187, { ctrl: true });
    await settle(600);
    await app.shot("at-200", undefined, false);
    check((await look()).zoom === 2, "and Ctrl + at 200%");
    await app.press("-", 189, { ctrl: true });
    await app.type("A message long enough to wrap in the box when everything in it is drawn at three quarters more than it was. ".repeat(3));
    await settle(900);
    await app.shot("typed-175", undefined, false);

    // Another conversation is its own size; answering, its button is the turn's.
    await row(HELD);
    await settle(1200);
    check((await app.evaluate<number>(`document.querySelector("textarea").currentCSSZoom`)) === 1, "another conversation is at 100%");
    const turn = await stopShot("stop-turn");
    check(turn?.label === "Stop", "an agent answering offers to stop the turn", turn);

    await settle(1500);
    await app.evaluate("location.reload()");
    await settle(1500);
    await app.until(drawn, "the window again");
    await app.clickText("Chat");
    await app.until(says(TITLE), "the list again", 200);
    await row(TITLE);
    await app.until(says("The last line."), "the answer again", 200);
    await settle(1200);
    check((await look()).zoom === 1.75, "a reload keeps it", await look());

    // A workflow at its gate, in the side panel.
    await start(app, PARKED, blockedAtTheGate());
    await app.clickText("Tasks");
    await app.until(says("Waiting on you"), "the run to park", 200);
    await row(PARKED);
    await app.until(`!!document.querySelector('[aria-label="Stop"]')`, "the task in the panel", 200);
    await settle(1200);
    // Its conversation's button stops the step being made, and the panel's head the whole of it.
    const step = await stopShot("stop-step");
    check(step?.label === "Stop", "a program's conversation offers to stop its step", step);
    // A state walked into, in the middle column: its composer is the run's, and stops the whole of it.
    const walk = async (text: string): Promise<void> => {
      const hit = await app.evaluate<boolean>(`(() => {
        const card = [...document.querySelectorAll("*")].filter((e) => e.children.length === 0 && e.textContent === ${JSON.stringify(text)}).find((e) => { const r = e.getBoundingClientRect(); return r.left > 330 && r.top > 60 && r.right < innerWidth - 420 && r.bottom < innerHeight - 60; });
        card?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2 }));
        return card !== undefined;
      })()`);
      if (!hit) throw new Error(`no card says ${text}`);
      await settle(1500);
    };
    await walk(PARKED);
    await app.shot("steps", undefined, false);
    await walk("Goals");
    const flow = await stopShot("stop-workflow");
    check(flow?.label === "Stop the workflow", "a state's own conversation offers to stop the workflow", flow);
    if (app.complaints.length > 0) console.log("complaints:", app.complaints.slice(0, 5));
  } catch (e) {
    await app.shot("failed", undefined, false).catch(() => undefined);
    throw e;
  } finally {
    await app.close();
  }
  if (failures.length > 0) process.exit(1);
  console.log("chat-zoom: all passed");
}

void main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
