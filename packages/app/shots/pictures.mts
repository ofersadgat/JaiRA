/**
 * Pictures in a chat (decision 0041 §9), in Electron's window and in JaiRA for Windows, against a stand-in
 * for the provider (`picture-standin.mjs`: nothing leaves this computer and nothing is spent): one made,
 * the one a change starts from, one taken out and another attached, one named again, and a refusal.
 *
 *   npx tsx packages/app/shots/pictures.mts [--electron | --native | --phone] [--dark]
 *
 * `--phone` is the phone's layout in a phone-sized headless Chrome, paired with the window (as
 * `phoneLayout.mts`): not the phone app itself.
 *
 * Built and served as `model-names.mts` says. Pictures are `<step>-<look>-<window>`.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { App } from "./driver.mjs";
import { NativeApp } from "./nativeDriver.mjs";
import { electronPane, nativePane, type Pane } from "./chatPane.mjs";
import { drawn as up, settle } from "./parityWorld.mjs";
import { serveClient } from "./serveClient.mjs";
import { buildWorld } from "./world.mjs";
import type { MachinesView } from "@jaira/shared";
// @ts-expect-error a plain script, shared with the tests
import { drawn, standIn } from "./picture-standin.mjs";

const OUT = join(import.meta.dirname, "out", "pictures");
const LOOK = process.argv.includes("--dark") ? "dark" : "light";
/** A name of its own, not its first message's: else the chat would be named by asking the person's own Claude. */
const TITLE = "The trail page";
const OPENS = "What should the trail page open with?";
const CHAT = { title: TITLE, answer: "That is done.", look: LOOK };

async function main(): Promise<void> {
  const failures: string[] = [];
  const asked: { path: string; body: { prompt?: string } }[] = [];
  const server = (await standIn({ slow: 1500, asked: (what: (typeof asked)[number]) => asked.push(what) })) as { url: string; close(): Promise<void> };
  process.env["OPENROUTER_API_KEY"] = "not-a-key";
  delete process.env["OPENAI_API_KEY"];
  const world = buildWorld(join(tmpdir(), `jaira-pictures-${LOOK}${process.argv.includes("--phone") ? "-phone" : ""}`));
  const photo = join(tmpdir(), `jaira-pictures-${LOOK}${process.argv.includes("--phone") ? "-phone" : ""}`, "ridge at noon.png");
  mkdirSync(join(photo, ".."), { recursive: true });
  const bytes = drawn(900, 500, { shade: 30 }) as Buffer;
  writeFileSync(photo, bytes);
  const app = await App.launch(world, { out: OUT, port: process.argv.includes("--phone") ? 9286 : LOOK === "dark" ? 9299 : 9298, width: 1640, height: 1000 });
  let native: NativeApp | undefined;
  const check = (pane: Pane, ok: boolean, what: string): void => {
    console.log(`pictures: ${ok ? "PASS" : "FAIL"} ${pane.name}: ${what}`);
    if (!ok) failures.push(what);
  };
  const images = (): typeof asked => asked.filter((one) => one.path.endsWith("/images"));
  try {
    await app.until(up, "Electron's window to draw");
    await app.preferTheme(LOOK);
    await app.ipc("config:write", { layer: "project", config: { models: { aliases: { chatty: { from: "openrouter/openai/gpt-5-mini" } }, routes: { openrouter: { baseURL: server.url } } } } });
    const run = async (pane: Pane, attach: () => Promise<void>): Promise<void> => {
      asked.length = 0;
      const made = await app.ipc<{ taskId: string }>("task:create", { title: TITLE, workflow: "session", conversation: true, inputs: { message: OPENS, improve: false } });
      await app.ipc("task:start", { taskId: made.taskId, overrides: { model: "chatty" } });
      await pane.open();
      // 1: one is made.
      await pane.type("@image");
      await pane.until("Families");
      await settle(600);
      check(pane, await pane.shows("google/gemini-nano-banana-3") && !(await pane.shows("this asks for")), "the menu says what makes the picture");
      await pane.shot("1-menu");
      await pane.type(" a red fox on a ridge at dawn");
      await settle(900);
      await pane.shot("2-ready");
      await pane.enter();
      await settle(900);
      await pane.shot("3-being-made");
      await pane.until("a-red-fox-on-a.png");
      await settle(2500);
      check(pane, await pane.shows("gemini-nano-banana-3 · $0.04") || await pane.shows("google/gemini-nano-banana-3 · $0.04"), "what made it and what it cost are under it");
      check(pane, images().length === 1, "it was asked for one time");
      check(pane, await pane.labelled("a-red-fox-on-a.png"), "the picture is drawn");
      await pane.shot("4-made");
      // 2: a change starts from it, unless it is taken out.
      await pane.type("@image_edit make it night");
      for (let i = 0; i < 20 && !(await pane.labelled("Remove a-red-fox-on-a.png")); i++) await settle(300);
      check(pane, await pane.labelled("Remove a-red-fox-on-a.png"), "the chat's last picture stands as attached");
      await pane.shot("5-starts-from");
      await pane.pressLabel("Remove a-red-fox-on-a.png");
      await pane.until("Attach the picture to change.");
      await pane.shot("6-taken-out");
      await attach();
      await settle(2500);
      check(pane, await pane.labelled("Remove ridge at noon.png"), "a picture of the person's own is attached");
      check(pane, !(await pane.shows("Attach the picture to change.")), "and nothing is missing any more");
      await pane.shot("7-attached");
      await pane.pressLabel("Send");
      await pane.until("make-it-night.png");
      await settle(2500);
      check(pane, JSON.stringify(images()[1]?.body).includes(bytes.toString("base64").slice(0, 400)), "the attached picture was the one sent");
      check(pane, (await pane.labelled("make-it-night.png")) && (await pane.labelled("ridge at noon.png")), "the one sent and the one made are both drawn");
      await pane.shot("8-changed");
      // 3: one of the chat's pictures is named.
      await pane.type("what is in @a-red");
      await pane.until("Pictures in this chat");
      await pane.shot("9-name-one");
      await pane.enter();
      await settle(900);
      await pane.type("?");
      await pane.enter();
      await pane.until("I can see the picture");
      await settle(1500);
      await pane.shot("10-seen");
      // 4: refused.
      await pane.type("@image something forbidden");
      await settle(900);
      await pane.enter();
      const refused = await pane.until("HTTP 400: This request was refused").then(() => true, () => false);
      await settle(1500);
      await pane.shot("11-refused");
      check(pane, refused, "a refusal is said in the provider's words");
      check(pane, images().length === 3, `a refusal is not asked again (${images().length} pictures asked for, of 3)`);
      if ((!refused || images().length !== 3) && native !== undefined) console.log(`asked: ${JSON.stringify(images().map((one) => one.body.prompt))}`);
      if ((!refused || images().length !== 3) && native !== undefined) console.log(`the window says: ${await native.words()}`);
      await app.ipc("task:stop", { taskId: made.taskId }).catch(() => undefined);
    };
    if (process.argv.includes("--phone")) return void (await onPhone(app, OUT, (ok, what) => check({ name: "phone" } as Pane, ok, what)));
    if (!process.argv.includes("--native"))
      await run(electronPane(app, CHAT), () =>
        app.evaluate(`(() => {
          const bytes = Uint8Array.from(atob(${JSON.stringify(bytes.toString("base64"))}), (c) => c.charCodeAt(0));
          const files = new DataTransfer();
          files.items.add(new File([bytes], "ridge at noon.png", { type: "image/png" }));
          document.querySelector("textarea").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: files }));
        })()`),
      );
    if (!process.argv.includes("--electron")) {
      const n = (native = await NativeApp.launch(world, { out: OUT, width: 1640, height: 1400 }));
      await run(nativePane(n, CHAT), async () => {
        await n.press({ label: "Attach files" });
        await n.pickFile(photo);
      });
    }
  } catch (error) {
    await app.shot(`failed-${LOOK}-electron`, undefined, false).catch(() => undefined);
    await native?.shot(`failed-${LOOK}-native`).catch(() => undefined);
    if (native !== undefined) console.log(`asked ${images().length} pictures; the window says: ${await native.words().catch(String)}`);
    throw error;
  } finally {
    native?.close();
    await app.close();
    await server.close();
  }
  if (failures.length > 0) process.exitCode = 1;
}

/** One made before the phone looks, and the next asked for on it. */
async function onPhone(desktop: App, out: string, check: (ok: boolean, what: string) => void): Promise<void> {
  const chrome = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find(existsSync);
  if (chrome === undefined) throw new Error("no Chrome to stand in for the phone");
  const made = await desktop.ipc<{ taskId: string }>("task:create", { title: TITLE, workflow: "session", conversation: true, inputs: { message: "@image a red fox on a ridge at dawn", improve: false } });
  await desktop.ipc("task:start", { taskId: made.taskId, overrides: { model: "chatty" } });
  await settle(6000);
  const { self, pairing } = await desktop.ipc<MachinesView>("machines:pairCode", undefined);
  if (self.port === undefined || pairing === undefined) throw new Error("the engine is not listening for devices, or showed no code");
  const served = await serveClient();
  const phone = await App.browse(chrome, `http://127.0.0.1:${served.port}/native?address=${encodeURIComponent(`127.0.0.1:${self.port}`)}`, { out, port: 9287, phone: { width: 390, height: 844, scale: 3 } });
  const named = (label: string): string => `[...document.querySelectorAll('[aria-label]')].find((e) => e.getAttribute('aria-label') === ${JSON.stringify(label)} && e.getBoundingClientRect().width > 0)`;
  const press = async (label: string): Promise<void> => {
    await phone.until(`${named(label)} !== undefined`, label);
    await phone.evaluate(`${named(label)}.click()`);
    await settle(900);
  };
  const shot = (name: string): Promise<void> => phone.shot(`${name}-${LOOK}-phone`, undefined, false);
  try {
    await press("No machine connected. Connect");
    await phone.until(`document.querySelector('input[aria-label="Code"]') !== null`, "the Connect screen");
    await phone.evaluate(`document.querySelector('input[aria-label="Code"]').focus()`);
    await phone.type(pairing.code);
    await phone.evaluate(`[...document.querySelectorAll("button, [role=button]")].find((e) => e.textContent === "Pair").click()`);
    await phone.until(`${named("Open the sidebar")} !== undefined && !document.body.innerText.includes("No machine connected") && !document.body.innerText.includes("Connect to a JaiRA machine")`, "the phone to pair", 60);
    await settle(1500);
    await press("Open the sidebar");
    await phone.clickText("All chats");
    await settle(1500);
    await shot("p1-chats");
    await phone.evaluate(`[...document.querySelectorAll('*')].filter((e) => e.childElementCount === 0 && e.getBoundingClientRect().width > 0 && e.textContent === ${JSON.stringify(TITLE)}).at(0)?.click()`);
    await settle(2500);
    check(await phone.evaluate<boolean>(`${named("a-red-fox-on-a.png")} !== undefined`), "the picture is drawn");
    await shot("p2-picture");
    await phone.evaluate(`document.querySelector("textarea").focus()`);
    await phone.type("@image_edit make it night");
    await phone.until(`${named("Remove a-red-fox-on-a.png")} !== undefined`, "the chat's last picture to stand as attached");
    await settle(600);
    await shot("p3-starts-from");
    await press("Send");
    await phone.until(`${named("make-it-night.png")} !== undefined`, "the changed picture", 30);
    await settle(1500);
    check(await phone.evaluate<boolean>("document.documentElement.scrollWidth <= innerWidth"), "nothing is wider than the phone");
    await shot("p4-changed");
  } catch (error) {
    await shot("p-failed").catch(() => undefined);
    throw error;
  } finally {
    await phone.close();
    served.server.close();
  }
}

await main();
