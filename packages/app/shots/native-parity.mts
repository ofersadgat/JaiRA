/**
 * What a mouse and a keyboard do, in JaiRA for Windows and in Electron's window on one world: the day a
 * conversation stands on, what comes on hover, tooltips, a second press on a card, the permission board
 * and a conversation dragged to a place. Every one of these worked in Electron alone until 2026-12-30.
 *
 *   npm --workspace @jaira/app run build              # the engine and Electron's page
 *   npm --workspace @jaira/windows run start          # leave running: Metro, on this checkout
 *   npx tsx packages/app/shots/native-parity.mts
 *
 * Pictures are in pairs, `<step>-electron` and `<step>-native`. What `nativeDriver.mts` needs is said there.
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { App } from "./driver.mjs";
import { NativeApp } from "./nativeDriver.mjs";
import { drawn, says, settle } from "./parityWorld.mjs";
import { buildWorld } from "./world.mjs";

const OUT = join(import.meta.dirname, "out", "native-parity");
const TITLE = "What does the sync lint check?";
const OTHER = "explain the sync lint";
/** Longer than the window, so there is something to scroll and a day to say over it. */
const ANSWER = Array.from({ length: 30 }, (_, i) => `Paragraph ${i + 1}: the lint walks each file, reads the states it names, and says which are missing.`).join("\n\n");
const ESCAPE = 27;

async function main(): Promise<void> {
  // Outside the checkout: Metro watches that, and holds a folder the engine is about to rename.
  const world = buildWorld(join(tmpdir(), "jaira-native-parity"));
  const app = await App.launch(world, { out: OUT, port: 9287, width: 1400, height: 900 });
  const failures: string[] = [];
  const check = (ok: boolean, what: string): void => {
    console.log(`native-parity: ${ok ? "PASS" : "FAIL"} ${what}`);
    if (!ok) failures.push(what);
  };
  let native: NativeApp | undefined;
  try {
    await app.until(drawn, "Electron's window to draw");
    for (const title of [OTHER, TITLE]) {
      const made = await app.ipc<{ taskId: string }>("task:create", { title, workflow: "session", conversation: true, inputs: { message: title, improve: false } });
      await app.ipc("task:start", { taskId: made.taskId, fake: [{ promptIncludes: title, output: ANSWER }] });
    }
    const n = (native = await NativeApp.launch(world, { out: OUT, width: 1400, height: 900 }));
    const pair = async (name: string): Promise<void> => {
      await app.shot(`${name}-electron`, undefined, false);
      await n.shot(`${name}-native`);
    };

    await n.says("Chat", 90);
    await n.press({ text: "Chat" });
    await n.press({ text: TITLE });
    await n.says("Paragraph 30", 40);
    await app.clickText("Chat");
    await app.clickText(TITLE);
    await app.until(says("Paragraph 30"), "the answer in Electron's window");
    await n.wheel({ x: 640, y: 400 }, -4);
    await app.wheel({ x: 640, y: 400 }, -480);
    await settle(500);
    check((await n.find({ text: "Today", hidden: true })).length > 0, "the day is said over the conversation");
    await pair("1-day");

    const row = await n.place({ text: OTHER });
    await n.hover({ x: row.x + 20, y: row.y + row.h / 2 });
    check((await n.find({ label: "More", starts: true })).length > 0, "a conversation's ⋯ comes on hover");
    await n.hover({ label: "Hide the sidebar" });
    check((await n.tooltip()) !== null, "a button says its tooltip");

    await n.press({ label: "Permissions", nth: 1 });
    await n.says("Layers and sets", 15);
    await n.hover({ text: "This conversation" });
    await n.press({ label: "Add a layer before This conversation" });
    await n.until(async () => (await n.find({ label: "Swap Layer 1" })).length === 1, "the layer added", 15);
    check(true, "a layer is added from the + that comes on hover");
    await n.shot("2-permissions-native");
    await n.key(ESCAPE);
    // The + that was pressed is gone, and the focus with it: a key is still heard.
    check(!(await n.shows("Layers and sets")), "Escape closes the permission board");

    await n.drag({ text: OTHER }, [{ x: 700, y: 300 }, { x: 640, y: 420 }], () => n.shot("3-dragged-native"));
    await settle(800);
    check((await n.find({ text: OTHER })).filter((one) => one.x > 330).length > 0, "a conversation dragged off the list opens where it is let go");
    await n.shot("4-placed-native");

    await n.resize(420, 860);
    await n.shot("5-narrow-native");
    failures.push(...n.complaints);
  } catch (e) {
    await native?.shot("failed").catch(() => undefined);
    failures.push(e instanceof Error ? e.message : String(e));
  } finally {
    native?.close();
    await app.close();
  }
  for (const failure of failures) console.error(`native-parity: ${failure}`);
  process.exit(failures.length > 0 ? 1 : 0);
}

void main();
