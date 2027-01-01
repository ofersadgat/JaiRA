/**
 * A conversation drawn larger, and the buttons that stop, in JaiRA for Windows (2026-12-31): what
 * `chat-zoom.mts` checks in Electron's window. There the zoom is react-native-windows' patch (`ZoomScale.h`):
 * everything under it is laid out and drawn at a larger scale, so what is pressed, typed in, scrolled and
 * hung from it is checked at that scale too.
 *
 *   npm --workspace @jaira/app run build
 *   npm --workspace @jaira/windows run start -- --port 8099     # leave running
 *   JAIRA_METRO_PORT=8099 npx tsx packages/app/shots/chat-zoom-native.mts
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { App } from "./driver.mjs";
import { NativeApp, type Found } from "./nativeDriver.mjs";
import { drawn, settle, start } from "./parityWorld.mjs";
import { blockedAtTheGate, buildWorld } from "./world.mjs";

const OUT = join(import.meta.dirname, "out", "chat-zoom-native");
const TITLE = "Zoom this one";
const HELD = "Still answering";
const PARKED = "Waits at its gate";
const PARA = "The picker lists every lane, and a card is moved by choosing the lane it should be in. ".repeat(5);
const LAST = "The last line.";
const use = (id: string, name: string, input: unknown): unknown => ({ type: "tool_use", id, name, input });
const result = (id: string, content: string): unknown => ({ type: "tool_result", tool_use_id: id, content });
const ANSWER = `${Array.from({ length: 9 }, (_, i) => `${i + 1}. ${PARA}`).join("\n\n")}\n\n${LAST}`;
const FAKE = [{ output: ANSWER, messages: [
  { role: "assistant", content: [use("t1", "Read", { file_path: "src/a.ts" }), use("t2", "Read", { file_path: "src/b.ts" })] },
  { role: "user", content: [result("t1", "a"), result("t2", "b")] },
  { role: "assistant", content: [{ type: "text", text: ANSWER }] },
] }];
const MINUS = 189;
const PLUS = 187;
const ZERO = 48;

async function main(): Promise<void> {
  const world = buildWorld(join(tmpdir(), "jaira-chat-zoom"));
  const app = await App.launch(world, { out: OUT, port: 9284, width: 1280, height: 900 });
  const failures: string[] = [];
  const check = (ok: boolean, what: string, saw?: unknown): void => {
    console.log(`chat-zoom-native: ${ok ? "PASS" : "FAIL"} ${what}${ok || saw === undefined ? "" : ` — ${JSON.stringify(saw)}`}`);
    if (!ok) failures.push(what);
  };
  let native: NativeApp | undefined;
  try {
    await app.until(drawn, "Electron's window to draw");
    const talk = async (title: string, fake: unknown): Promise<void> => {
      const made = await app.ipc<{ taskId: string }>("task:create", { title, workflow: "session", conversation: true, inputs: { message: "How does the picker work?" } });
      await app.ipc("task:start", { taskId: made.taskId, fake });
    };
    await talk(TITLE, FAKE);
    await talk(HELD, [{ hold: "interrupt", output: "Stopped." }]);
    const n = (native = await NativeApp.launch(world, { out: OUT, width: 1500, height: 900 }));
    /** The leftmost of what says it: its row in the sidebar. */
    const row = async (title: string): Promise<void> => {
      const at = (await n.find({ text: title })).sort((a, b) => a.x - b.x)[0]!;
      await n.press({ x: at.x + at.w / 2, y: at.y + at.h / 2 });
    };
    const look = async (): Promise<{ last?: Found; box?: Found; settings?: Found; pill: boolean; said: string | undefined }> => ({
      last: (await n.find({ text: LAST }))[0],
      box: (await n.find({ box: true })).sort((a, b) => b.y - a.y)[0],
      settings: (await n.find({ text: "Settings" }))[0],
      pill: (await n.find({ label: "Zoom back to 100%" })).length > 0,
      said: (await n.find({ text: "%" })).length > 0 ? "%" : undefined,
    });
    /** What the composer holds. */
    const typed = (): Promise<string> => n.evaluate<string>(`(function () { var out = ""; __REACT_DEVTOOLS_GLOBAL_HOOK__.renderers.forEach(function (_, id) { __REACT_DEVTOOLS_GLOBAL_HOOK__.getFiberRoots(id).forEach(function (root) { var stack = [root.current]; while (stack.length) for (var f = stack.pop(); f; f = f.sibling) { if (typeof f.type === "string" && /TextInput$/.test(f.type) && String(f.memoizedProps.placeholder).indexOf("Reply") === 0) out += f.memoizedProps.text || f.memoizedProps.value || ""; if (f.child) stack.push(f.child); } }); }); return out; })()`);
    const near = (a: number | undefined, b: number, by: number): boolean => a !== undefined && Math.abs(a - b) < by;

    await n.says("Chat", 90);
    await n.press({ text: "Chat" });
    await n.says(TITLE, 40);
    await row(TITLE);
    await n.says(LAST, 40);
    await settle(1200);
    const before = await look();
    console.log("before", JSON.stringify(before));
    if (!process.argv.includes("--stop")) {
    await n.shot("0-at-100");
    check((await n.find({ label: "End" })).length === 1, "a conversation that waits offers to end it");

    await n.press({ label: "This pane's menu" });
    await n.says("Zoom", 10);
    for (let i = 0; i < 3; i++) await n.press({ label: "Zoom in" });
    await settle(900);
    await n.shot("1-menu-150");
    const big = await look();
    console.log("at 150", JSON.stringify(big));
    check(near(big.last?.h, before.last!.h * 1.5, 2), "three presses in the open menu are 150%: the text grew by as much", [before.last, big.last]);
    check(big.box !== undefined && big.box.h > before.box!.h * 1.3, "the composer grew with it", [before.box, big.box]);
    check(JSON.stringify(big.settings) === JSON.stringify(before.settings), "nothing outside the conversation moved", [before.settings, big.settings]);
    check(!big.pill, "the menu shows no pill");
    await n.key(27);
    await settle(300);

    await n.wheel({ x: 760, y: 300 }, 1, true);
    await settle(300);
    await n.shot("2-pill-125");
    const wheeled = await look();
    check(near(wheeled.last?.h, before.last!.h * 1.25, 2) && wheeled.pill, "Ctrl and a notch down is one step, with the pill", wheeled);
    check(near(wheeled.last?.y, (await look()).last?.y ?? -1, 1), "and nothing scrolled");
    await settle(2300);
    check(!(await look()).pill, "the pill goes by itself");

    // The wheel scrolls as ever, and what is under the pointer is what is pressed.
    const chipIn = async (): Promise<Found | undefined> => (await n.find({ text: "2 files" }))[0];
    for (let i = 0; i < 25 && ((await chipIn())?.y ?? -1) < 120; i++) await n.wheel({ x: 760, y: 300 }, -3);
    const chip = await chipIn();
    check(chip !== undefined, "the wheel scrolls it to its top");
    if (chip !== undefined) {
      await n.hover({ x: chip.x + chip.w / 2, y: chip.y + chip.h / 2 });
      await settle(900);
      await n.shot("3-card-125");
      const file = (await n.find({ text: "src/a.ts", starts: true })).concat(await n.find({ text: "a.ts", starts: true }))[0];
      check(file !== undefined && file.y > chip.y && file.y < chip.y + 160, "the card hangs from its chip", { chip, file });
    }

    // Selected by a drag, from one word to another under the pointer: seen in the picture.
    const line = (await n.find({ text: PARA.trim(), starts: true }))[0];
    if (line !== undefined) {
      const [from, to] = [{ x: line.x + 120, y: line.y + 14 }, { x: line.x + 420, y: line.y + 40 }];
      await n.mouse(0x0200, from);
      await n.mouse(0x0201, from, 1);
      for (let i = 1; i <= 6; i++) await n.mouse(0x0200, { x: from.x + ((to.x - from.x) * i) / 6, y: from.y + ((to.y - from.y) * i) / 6 }, 1);
      await n.mouse(0x0202, to);
      await n.shot("3b-selected-125");
    }

    // Typed where it is pressed.
    const box = (await look()).box!;
    await n.press({ x: box.x + 40, y: box.y + 14 });
    for (const c of "A message to wrap in the box, long enough that it needs a second line of it at every size it is drawn at here, and then some more.") await n.type(c).catch(() => undefined);
    await settle(500);
    await n.shot("4-typed-125");
    // A press between two words puts the caret there: a letter typed lands in the first line's middle.
    await n.press({ x: box.x + 200, y: box.y + 14 });
    await n.type("#");
    const cut = (await typed()).indexOf("#");
    check(cut > 15 && cut < 45, "a press in the text puts the caret under it", await typed());
    // The first is lost to the window helper joining the window's keyboard: F24, which is nobody's.
    await n.ctrlKey(135);
    await n.ctrlKey(PLUS);
    await settle(500);
    await n.shot("5-key-150");
    const keyed = await look();
    check(!(await typed()).includes("="), "and types nothing", await typed());
    check(keyed.pill, "Ctrl + in the box is a step up, with the pill", keyed);
    await n.ctrlKey(ZERO);
    await settle(500);
    const reset = await look();
    check(near(reset.settings?.y, before.settings!.y, 1) && reset.box !== undefined && reset.box.h < keyed.box!.h, "Ctrl 0 is 100%", [keyed.box, reset.box]);
    await n.shot("6-reset");
    for (let i = 0; i < 3; i++) await n.ctrlKey(MINUS);
    await settle(600);
    await n.shot("7-at-80");
    for (let i = 0; i < 9; i++) await n.ctrlKey(PLUS);
    await settle(900);
    await n.shot("8-at-200");
    await n.ctrlKey(ZERO);
    }

    await row(HELD);
    await settle(1500);
    await n.shot("9-stop-turn");
    check((await n.find({ label: "Stop" })).length === 1, "an agent answering offers to stop the turn");
    await start(app, PARKED, blockedAtTheGate());
    await n.press({ text: "Tasks" });
    await n.says(PARKED, 60);
    await settle(1500);
    await row(PARKED);
    await settle(2500);
    await n.shot("10-stop-step");
    check((await n.find({ label: "Stop" })).length >= 1, "a program's conversation offers to stop its step");
    // Walked into, in the middle column: a step's composer is the run's, and stops the whole of it.
    const walk = async (text: string): Promise<void> => {
      // By the card's own handler: a development build is too slow for a double press's 320 ms.
      const went = await n.evaluate<boolean>(`(function () { var go = null; __REACT_DEVTOOLS_GLOBAL_HOOK__.renderers.forEach(function (_, id) { __REACT_DEVTOOLS_GLOBAL_HOOK__.getFiberRoots(id).forEach(function (root) { var stack = [root.current]; while (stack.length) for (var f = stack.pop(); f; f = f.sibling) { var p = f.memoizedProps; if (go === null && p && typeof p.onDrill === "function" && p.card && p.card.title === ${JSON.stringify(text)}) go = p.onDrill; if (go === null && p && typeof p.onOpen === "function" && p.node && String(p.node.stateId).split("/").pop() === ${JSON.stringify(text.toLowerCase())}) go = p.onOpen; if (f.child) stack.push(f.child); } }); }); if (go) go(); return go !== null; })()`);
      if (!went) throw new Error(`no card says ${text}`);
      await settle(2500);
    };
    await walk(PARKED);
    await n.shot("11-run");
    await walk("Goals");
    await n.shot("12-stop-workflow");
    check((await n.find({ label: "Stop the workflow" })).length === 1, "a state's own conversation offers to stop the workflow");
    if (n.complaints.length > 0) console.log("complaints:", n.complaints.slice(0, 5));
  } catch (e) {
    await native?.shot("failed").catch(() => undefined);
    throw e;
  } finally {
    native?.close();
    await app.close();
  }
  if (failures.length > 0) process.exit(1);
  console.log("chat-zoom-native: all passed");
}

void main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
