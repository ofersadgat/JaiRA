/**
 * A phone shown and controlled (decision 0039), in Electron's window and in JaiRA for Windows on one world,
 * with a real Android phone or emulator: opened from the Phones tab, pressed, typed to and scrolled, what
 * it did asked of the phone itself (`adb`); the same phone through a second JaiRA on this computer, paired
 * on loopback, which carries its picture; and a real agent's System tools at its address.
 *
 *   npm --workspace @jaira/app run build && (cd packages/cli && node build.mjs)
 *   node packages/client/island/build.mjs            # the page the native window shows it in
 *   npm --workspace @jaira/windows run start         # leave running: Metro, on this checkout
 *   npx tsx packages/app/shots/phones.mts            # an unlocked phone; claude-cli/haiku: spends a little
 *   npx tsx packages/app/shots/phones.mts --electron   # or --agent, --native: that part alone
 */
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { findAndroidSdk } from "../../runtime/src/phone/adb";
import { App } from "./driver.mjs";
import { NativeApp } from "./nativeDriver.mjs";
import { pairWithServer, serverOnTailnet } from "./pairLoopback.mjs";
import { drawn, says, settle } from "./parityWorld.mjs";
import { buildWorld } from "./world.mjs";

const OUT = join(import.meta.dirname, "out", "phones");
const WORLD = join(tmpdir(), "jaira-phones");
const CLI = join(import.meta.dirname, "..", "..", "cli", "dist", "cli.mjs");
const ISLAND = join(import.meta.dirname, "..", "..", "client", "dist-island", "phone");
type Listed = Array<{ machine?: string; label: string; phones: Array<{ name: string; title: string; state: string }> }>;

/** Where the native window's web view stands, in the window's points. Run by Hermes. */
const WEB_VIEW = `(function () {
  var hook = globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__, found = null;
  hook.renderers.forEach(function (_, id) { hook.getFiberRoots(id).forEach(function (root) {
    var stack = [root.current];
    while (stack.length) { var f = stack.pop(); if (f.sibling) stack.push(f.sibling); if (f.child) stack.push(f.child);
      if (typeof f.type === "string" && /WebView/.test(f.type)) { var n = f.stateNode && (f.stateNode.node || (f.stateNode.canonical && f.stateNode.canonical.node)); var b = n && globalThis.nativeFabricUIManager.getBoundingClientRect(n, true); if (b && b[2] > 100) found = { x: b[0], y: b[1], w: b[2], h: b[3] }; } }
  }); });
  return JSON.stringify(found);
})()`;

async function main(): Promise<void> {
  process.env["JAIRA_REACH"] = "loopback";
  const { adb } = findAndroidSdk(process.env, homedir())!;
  const phone = (line: string): string => execFileSync(adb, ["shell", line], { encoding: "utf8" });
  // By `exec-out`: over `shell` the dump comes back empty.
  const dump = (): string => {
    for (let i = 0; i < 4; i++) {
      const said = execFileSync(adb, ["exec-out", "uiautomator dump /dev/tty"], { encoding: "utf8" });
      if (said.includes("<hierarchy")) return said;
    }
    throw new Error("the phone does not say what its screen shows");
  };
  /** The words on it, without the clock's. */
  const words = (): string => [...dump().matchAll(/text="([^"]+)"[^>]*bounds="([^"]*)"/g)].map((m) => `${m[1]}${m[2]}`).filter((each) => !/^\d+:\d\d/.test(each)).join("|");
  /** Its Settings, at the top of the first page, whatever was left open there. */
  const settings = (): void => void phone("am force-stop com.google.android.settings.intelligence; am force-stop com.android.settings; am start -a android.settings.SETTINGS");
  const front = (): string => /topResumedActivity=.*? (\S+\/\S+)/.exec(phone("dumpsys activity activities"))?.[1] ?? "";
  const boxes = (): string[] => [...dump().matchAll(/text="([^"]*)"[^>]*class="android\.widget\.EditText"/g)].map((m) => m[1]!);
  const world = buildWorld(WORLD);
  const other = join(WORLD, "other-home");
  mkdirSync(other, { recursive: true });
  const jaira = (...args: string[]): string => execFileSync(process.execPath, [CLI, "--home", other, ...args], { encoding: "utf8", env: process.env });
  const server = spawn(process.execPath, [CLI, "--home", other, "serve"], { env: process.env, stdio: "ignore" });
  const failures: string[] = [];
  const check = (ok: boolean, what: string): void => {
    console.log(`phones: ${ok ? "PASS" : "FAIL"} ${what}`);
    if (!ok) failures.push(what);
  };
  const soon = async (what: string, ok: () => boolean | Promise<boolean>, seconds = 12): Promise<void> => {
    let good = false;
    for (let i = 0; i < seconds * 2 && !(good = await ok()); i++) await settle(500);
    check(good, what);
  };
  let e: App | undefined;
  let n: NativeApp | undefined;
  try {
    for (let i = 0; i < 60; i += 1) {
      try {
        if ((JSON.parse(jaira("server", "status")) as { running?: boolean }).running === true) break;
      } catch {
        // Not up yet.
      }
      await settle(500);
    }
    jaira("machine", "rename", "mac-mini");
    // Before the window starts: it is told then who is on the tailnet.
    serverOnTailnet(jaira);
    const connected = execFileSync(adb, ["devices"], { encoding: "utf8" }).includes("\tdevice");
    if (connected) phone("input keyevent 3");
    e = await App.launch(world, { out: OUT, port: 9294, width: 1360, height: 900 });
    const page = e;
    await page.until(drawn, "Electron's window to draw");
    await page.ipc("machines:rename", { label: "desk" });
    const { taskId } = await page.ipc<{ taskId: string }>("task:create", { title: "Look at the phone", workflow: "session", inputs: { message: "hello", improve: false }, conversation: true });

    const spot = async (find: string): Promise<{ x: number; y: number; w: number; h: number }> => {
      let at: { x: number; y: number; w: number; h: number } | null = null;
      for (let i = 0; i < 40 && at === null; i++) {
        at = await page.evaluate(`(() => { const n = ${find}; if (!n) return null; const r = n.getBoundingClientRect(); return r.width > 0 ? { x: r.left, y: r.top, w: r.width, h: r.height } : null; })()`);
        if (at === null) await settle(250);
      }
      if (at === null) throw new Error(`nothing there: ${find}`);
      return at;
    };
    const press = async (find: string): Promise<void> => {
      const { x, y, w, h } = await spot(find);
      await page.hover(x + w / 2, y + h / 2);
      await page.clickAt(x + w / 2, y + h / 2);
      await settle(400);
    };
    const labelled = (start: string): string => `[...document.querySelectorAll("[aria-label]")].find((n) => n.getAttribute("aria-label").startsWith(${JSON.stringify(start)}))`;
    const SCREEN = `document.querySelector("canvas[role=application]")`;
    /** The canvas has a picture: not one colour, and at the phone's size. */
    const showing = (): Promise<boolean> =>
      page.evaluate<boolean>(`(() => { const c = ${SCREEN}; if (!c || c.width < 100) return false; const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; const seen = new Set(); for (let i = 0; i < d.length; i += 4004) seen.add(d[i] + "," + d[i+1] + "," + d[i+2]); return seen.size > 8; })()`);
    const at = async (x: number, y: number): Promise<{ x: number; y: number }> => {
      const s = await spot(SCREEN);
      return { x: s.x + s.w * x, y: s.y + s.h * y };
    };

    const only = ["--electron", "--agent", "--native"].filter((each) => process.argv.includes(each));
    const doing = (part: string): boolean => only.length === 0 || only.includes(part);
    // --- Electron ---------------------------------------------------------------------------------------
    await page.clickText("Chat");
    await settle(1000);
    // Again if it moved from under the pointer: a list just drawn is still finding its places.
    for (let i = 0; i < 5 && !(await page.evaluate<boolean>(`${labelled("Phones")} !== undefined`)); i++) {
      await press(`[...document.querySelectorAll("*")].filter((n) => n.children.length === 0 && (n.textContent || "").trim() === "Look at the phone")[0]`);
      await settle(1500);
    }
    await press(labelled("Phones"));
    let list = await page.ipc<Listed>("phone:list", undefined);
    const off = list[0]!.phones.find((each) => each.state === "off");
    if (!connected && off !== undefined) {
      await press(labelled(`Start ${off.title}`));
      await soon("Start starts an emulator", async () => (list = await page.ipc<Listed>("phone:list", undefined))[0]!.phones.some((each) => each.state === "ready"), 90);
      await settle(3000);
      phone("input keyevent 3");
    }
    const ready = list[0]!.phones.find((each) => each.state === "ready");
    if (ready === undefined) throw new Error(`no phone is ready: ${JSON.stringify(list)}`);
    const { name, title } = ready;
    await page.until(says(title), "the Phones tab to list it", 20);
    await page.shot("1-list-electron", undefined, false);
    if (doing("--electron")) {
    const began = Date.now();
    await press(labelled(`Show ${title}`));
    await soon("Electron shows the phone's screen", showing, 20);
    console.log(`phones: the picture came ${Date.now() - began} ms after the press`);
    await page.shot("2-shown-electron", undefined, false);
    const s = await spot(SCREEN);
    const shape = await page.evaluate<number>(`${SCREEN}.width / ${SCREEN}.height`);
    check(Math.abs(s.w / s.h - shape) < 0.01, `it keeps the phone's shape (${s.w.toFixed(0)}×${s.h.toFixed(0)})`);
    settings();
    await settle(1500);
    // A swipe up opens nothing and scrolls; the wheel back down returns.
    const before = words();
    await page.drag(await at(0.5, 0.8), await at(0.5, 0.3), 14);
    await soon("a swipe there scrolls the phone", () => words() !== before, 6);
    for (let i = 0; i < 12; i++) await page.wheel(await at(0.5, 0.5), -300);
    await settle(800);
    const search = /text="Search[^"]*"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(dump());
    check(search !== null, "the wheel scrolls it back to the top");
    if (search !== null) {
      const [w, h] = /(\d+)x(\d+)/.exec(phone("wm size"))!.slice(1).map(Number) as [number, number];
      const [l, t, r, b] = search.slice(1).map(Number) as [number, number, number, number];
      const where = await at((l + r) / 2 / w, (t + b) / 2 / h);
      await page.pointer(where.x, where.y);
      await page.clickAt(where.x, where.y);
      await soon("a press lands on what is under it", () => boxes().length > 0, 8);
      for (const letter of "display") await page.press(letter, letter.toUpperCase().charCodeAt(0));
      await soon("what is typed goes to the phone", () => boxes().includes("display"), 8);
      await page.press("Backspace", 8);
      await soon("and so does Backspace", () => boxes().includes("displa"), 6);
      await page.shot("3-typed-electron", undefined, false);
    }
    await press(labelled("Home"));
    await soon("Home goes to its home screen", () => /launcher/i.test(front()), 8);

    // Look only.
    settings();
    await settle(1500);
    await press(labelled("Look only"));
    await soon("Look only shows it again", showing, 15);
    const still = words();
    await page.drag(await at(0.5, 0.8), await at(0.5, 0.3), 14);
    await settle(1200);
    check(words() === still, "and a swipe there reaches nothing");
    await press(labelled("Look only"));

    // --- another machine's ------------------------------------------------------------------------------
    await pairWithServer(page, jaira);
    await press(labelled("Back to the phones"));
    await soon("a paired machine's phones are listed under its name", () => page.evaluate<boolean>(`document.body.innerText.toLowerCase().includes("mac-mini")`), 20);
    await page.shot("4-two-machines-electron", undefined, false);
    await press(`[...document.querySelectorAll("[aria-label]")].filter((n) => n.getAttribute("aria-label") === ${JSON.stringify(`Show ${title}`)}).pop()`);
    await soon("its phone is shown through this one", showing, 20);
    check(await page.evaluate<boolean>(says(`jaira-machine://${name}.mac-mini`)), "with the address an agent uses");
    await press(labelled("Home"));
    await soon("and pressed through this one", () => /launcher/i.test(front()), 8);
    await page.shot("5-through-electron", undefined, false);
    await press(labelled("Back to the phones"));
    if (!connected) {
      await press(labelled(`Show ${title}`));
      await soon("shown once more", showing, 20);
      await press(labelled(`Stop ${title}`));
      await soon("Stop stops it", async () => (await page.ipc<Listed>("phone:list", undefined))[0]!.phones.every((each) => each.state === "off"), 40);
    }

    }
    if (doing("--agent")) {
    // --- an agent ---------------------------------------------------------------------------------------
    const overrides = { model: "claude-cli/haiku", permissionSet: { layers: ["$/permission-sets/ask-first"] } };
    const agent = await page.ipc<{ taskId: string }>("task:create", { title: "Agent on the phone", workflow: "session", inputs: { message: `There is an Android phone at jaira-machine://${name}.localhost. With the jaira server's tools and that address as their machine argument: open the app 'settings' on it with open_app, then take a screenshot of it with text true. Then reply with three of the words on its screen.`, improve: false }, conversation: true });
    await page.ipc("task:start", { taskId: agent.taskId, overrides });
    type Asked = { requestId: string; taskId?: string };
    /** The reply, under the message that asked for it: words that are on the screen it opened. */
    const finished = (said: string): boolean => /Network|Notifications|Google|Apps|Display|Connected|Search/.test(said.slice(said.lastIndexOf("its screen.")));
    const answered = new Set<string>();
    const asks: string[] = [];
    let detail = "";
    for (let i = 0; i < 120; i++) {
      for (const one of await page.ipc<Asked[]>("approval:pending", undefined)) {
        if (one.taskId !== agent.taskId || answered.has(one.requestId)) continue;
        answered.add(one.requestId);
        asks.push(JSON.stringify(one));
        if (answered.size === 1) {
          await press(`[...document.querySelectorAll("*")].filter((n) => n.children.length === 0 && (n.textContent || "").trim() === "Agent on the phone")[0]`);
          await settle(1500);
          await page.shot("6-asked-electron", undefined, false);
        }
        await press(`[...document.querySelectorAll("[aria-label]")].filter((n) => n.getAttribute("aria-label").startsWith("Allow, ")).pop()`);
      }
      detail = await page.evaluate<string>("document.body.innerText");
      if (answered.size > 1 && finished(detail)) break;
      await settle(500);
    }
    console.log(`phones: the agent asked ${asks.length} times; the first: ${asks[0]?.slice(0, 900)}`);
    check(asks.length > 0 && asks[0]!.includes(name), "the agent's call is asked about, naming the phone");
    check(/settings/i.test(front()), "allowed, it opens the app on the phone");
    check(finished(detail), "and it tells what the phone's screen says");
    await settle(1500);
    await page.shot("7-agent-electron", undefined, false);
    }

    // --- JaiRA for Windows --------------------------------------------------------------------------------
    if (doing("--native")) {
      await press(`[...document.querySelectorAll("*")].filter((n) => n.children.length === 0 && (n.textContent || "").trim() === "Look at the phone")[0]`);
      // The island pages are laid beside the exe by its own build; this one may be newer than that.
      const port = process.env["JAIRA_METRO_PORT"] ?? "8081";
      const copy = join(tmpdir(), port === "8081" ? "jaira-native-check" : `jaira-native-check-${port}`);
      if (existsSync(copy)) cpSync(ISLAND, join(copy, "island", "phone"), { recursive: true });
      n = await NativeApp.launch(world, { out: OUT, width: 1360, height: 1000 });
      const native = n;
      phone("input keyevent 3");
      await native.says("Chat", 90);
      await native.press({ text: "Chat" });
      await native.press({ text: "Look at the phone" });
      await settle(1500);
      await native.press({ label: "Phones", starts: true });
      await native.says(title, 30);
      await settle(1000);
      await native.shot("8-list-native");
      await native.press({ label: `Show ${title}`, nth: 0 });
      await settle(6000);
      await native.shot("9-shown-native");
      check(!(await native.find({ text: `Connecting to ${title}…` })).length, "the native window says the picture has come");
      // Its own web view is given the pointer as any window is; the page then speaks to the engine itself.
      settings();
      await settle(1500);
      const screen = JSON.parse(await native.evaluate<string>(WEB_VIEW)) as { x: number; y: number; w: number; h: number };
      const [pw, ph] = /(\d+)x(\d+)/.exec(phone("wm size"))!.slice(1).map(Number) as [number, number];
      const wide = Math.min(screen.w, (screen.h * pw) / ph);
      const there = (x: number, y: number): { x: number; y: number } => ({ x: screen.x + (screen.w - wide) / 2 + wide * x, y: screen.y + screen.h * y });
      const was = words();
      await native.pagePress(there(0.5, 0.8), [there(0.5, 0.5), there(0.5, 0.35)]);
      await soon("a swipe on the native window's phone scrolls it", () => words() !== was, 8);
      await native.pageWheel(there(0.5, 0.5), -20);
      await settle(800);
      const box = /text="Search[^"]*"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(dump());
      check(box !== null, "the wheel scrolls it back to the top");
      if (box !== null) {
        const [l, t, r, b] = box.slice(1).map(Number) as [number, number, number, number];
        await native.pagePress(there((l + r) / 2 / pw, (t + b) / 2 / ph));
        await soon("a press lands on what is under it", () => boxes().length > 0, 8);
        await native.pageType("display");
        await soon("what is typed goes to the phone", () => boxes().includes("display"), 8);
        await native.shot("10-typed-native");
      }
      await native.press({ label: "Home" });
      await soon("its Home button goes home", () => /launcher/i.test(front()), 8);
      await native.shot("11-home-native");
      check(native.complaints.length === 0, `it complained of nothing (${native.complaints.slice(0, 3).join(" | ")})`);
    }
    void taskId;
  } catch (error) {
    await n?.shot("failed-native").catch(() => undefined);
    await e?.shot("failed-electron", undefined, false).catch(() => undefined);
    throw error;
  } finally {
    n?.close();
    await e?.close();
    try {
      jaira("server", "stop");
    } catch {
      server.kill();
    }
  }
  await settle(1500);
  check(execFileSync(adb, ["forward", "--list"], { encoding: "utf8" }).trim() === "", "closed, no connection to the phone is left");
  console.log(`phones: ${failures.length === 0 ? "every check passed" : `${failures.length} failed`}`);
  if (failures.length > 0) process.exitCode = 1;
}

await main();
