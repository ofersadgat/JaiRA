/**
 * Settings → Tools → Sandbox (decision 0036), in Electron's window and in JaiRA for Windows on one world:
 * the sandbox is chosen in one, a limit switched in the other, and after each the same state runs a script
 * that reads what its permissions ask about (`.env`) — which no line says, so only the sandbox can stop it.
 * And a script that fails for it: each window asks, and once allowed there it is run again and reads it.
 * No agent: `run_command` runs in the same shell an agent's calls do.
 *
 *   npm --workspace @jaira/app run build         # the engine and Electron's page
 *   npm --workspace @jaira/windows run start     # leave running: Metro, on this checkout
 *   npx tsx packages/app/shots/sandbox.mts
 *   npx tsx packages/app/shots/sandbox.mts --electron    # without the native window
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { App } from "./driver.mjs";
import { NativeApp } from "./nativeDriver.mjs";
import { drawn, says, settle } from "./parityWorld.mjs";
import { buildWorld } from "./world.mjs";

const OUT = join(import.meta.dirname, "out", "sandbox");
const SCRIPT = `const fs=require("fs");const t=(n,f)=>{try{f();console.log(n+"=open")}catch(e){console.log(n+"=shut")}};
t("project",()=>fs.readFileSync("notes.txt"));t("env",()=>fs.readFileSync(".env"));t("key",()=>fs.readdirSync(process.argv[2]+"/system"));t("made",()=>fs.writeFileSync("made.txt","x"));`;

async function main(): Promise<void> {
  const world = buildWorld(join(tmpdir(), "jaira-sandbox"));
  writeFileSync(join(world.project, "notes.txt"), "NOTES\n");
  writeFileSync(join(world.project, ".env"), "SECRET=1\n");
  writeFileSync(join(world.project, "look.cjs"), SCRIPT);
  mkdirSync(join(world.project, ".jaira", "workflows"), { recursive: true });
  const command = `node look.cjs ${world.home.replaceAll("\\", "/")}`;
  writeFileSync(
    join(world.project, ".jaira", "workflows", "look.json"),
    JSON.stringify({ label: "look", outputs: { stdout: { schema: { type: "string" }, binding: ".operation.output.stdout" } }, operation: { kind: "function", function: "run_command", args: { command }, output: { stdout: { schema: { type: "string" } } } } }),
  );
  writeFileSync(join(world.project, "need.cjs"), 'console.log("read "+require("fs").readFileSync(".env","utf8").trim());');
  writeFileSync(
    join(world.project, ".jaira", "workflows", "need.json"),
    JSON.stringify({ label: "need", outputs: { stdout: { schema: { type: "string" }, binding: ".operation.output.stdout" } }, operation: { kind: "function", function: "run_command", args: { command: "node need.cjs" }, output: { stdout: { schema: { type: "string" } } } } }),
  );
  const app = await App.launch(world, { out: OUT, port: 9291, width: 1280, height: 1000 });
  const failures: string[] = [];
  const check = (ok: boolean, what: string): void => {
    console.log(`sandbox: ${ok ? "PASS" : "FAIL"} ${what}`);
    if (!ok) failures.push(what);
  };
  const setting = (): unknown => {
    try {
      return (JSON.parse(readFileSync(join(world.home, "settings.json"), "utf8")) as { sandbox?: unknown }).sandbox;
    } catch {
      return undefined;
    }
  };
  const wrote = async (what: string): Promise<boolean> => {
    for (let i = 0; i < 30 && JSON.stringify(setting()) !== what; i++) await settle(200);
    return JSON.stringify(setting()) === what;
  };
  /** Run the state; what its script could do. */
  const look = async (title: string): Promise<string> => {
    const { taskId } = await app.ipc<{ taskId: string }>("task:create", { title, workflow: "look", inputs: {} });
    await app.ipc("task:start", { taskId });
    for (let i = 0; i < 80; i++) {
      const text = JSON.stringify(await app.ipc<unknown>("task:detail", { taskId }));
      const found = /project=\w+[^"]*made=\w+/.exec(text);
      if (found !== null) return found[0].replace(/(\\+[rn])+/g, " ");
      if (/"status":"(failed|error)"/.test(text)) return `failed: ${text.slice(0, 600)}`;
      await settle(250);
    }
    return "nothing";
  };
  type Asked = { requestId: string; taskId?: string; reason?: string };
  /** Start the script that cannot do without `.env`, and wait for the question it ends in. */
  const need = async (title: string): Promise<{ taskId: string; asked: () => Promise<Asked[]>; read: () => Promise<boolean> }> => {
    const { taskId } = await app.ipc<{ taskId: string }>("task:create", { title, workflow: "need", inputs: {} });
    await app.ipc("task:start", { taskId });
    const asked = async (): Promise<Asked[]> => (await app.ipc<Asked[]>("approval:pending", undefined)).filter((p) => p.taskId === taskId);
    for (let i = 0; i < 60 && (await asked()).length === 0; i++) await settle(250);
    const first = await asked();
    check(first.length === 1, `the script stopped at .env is asked about (${JSON.stringify(first).slice(0, 500)})`);
    const read = async (): Promise<boolean> => {
      for (let i = 0; i < 60; i++) {
        if (JSON.stringify(await app.ipc<unknown>("task:detail", { taskId })).includes("read SECRET=1")) return true;
        await settle(250);
      }
      return false;
    };
    return { taskId, asked, read };
  };
  let native: NativeApp | undefined;
  try {
    await app.until(drawn, "Electron's window to draw");
    const status = await app.ipc<{ providers: { id: string; available: boolean; why?: string }[] }>("sandbox:status", {});
    console.log(`sandbox: ${JSON.stringify(status)}`);
    check((await look("off")) === "project=open env=open key=open made=open", "with it off, a script may do anything");

    await app.clickText("Settings");
    await settle(1200);
    await app.clickText("Tools");
    await settle(1500);
    await app.clickText("Sandbox");
    await settle(1500);
    check(await app.evaluate<boolean>(says("A script an agent runs can do anything you can.")), "Electron says what Off means");
    await app.shot("1-off-electron", undefined, false);
    // The menu is opened, then its item pressed: the closed control holds every choice's words too, unseen.
    const press = async (find: string): Promise<void> => {
      const at = await app.evaluate<{ x: number; y: number } | null>(`(() => { const e = ${find}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      if (at === null) throw new Error(`nothing to press: ${find}`);
      await app.clickAt(at.x, at.y);
      await settle(500);
    };
    await press(`[...document.querySelectorAll("*")].filter((e) => e.children.length === 0 && e.textContent === "Run commands in").pop().nextElementSibling`);
    await app.shot("2-menu-electron", undefined, false);
    await press(`[...document.querySelectorAll("[role=menuitem],[role=menuitemradio],[role=option]")].find((e) => e.textContent.includes("Microsoft MXC"))`);
    check(await wrote('{"provider":"mxc"}'), `Electron chooses MXC (${JSON.stringify(setting())})`);
    await settle(800);
    await app.shot("3-on-electron", undefined, false);
    const held = await look("held");
    check(held === "project=open env=shut key=shut made=open", `the script is held to its permissions (${held})`);

    const inElectron = await need("Needs env, Electron");
    // "Waiting on you", at the window's foot: its line opens the list, and the row's Open the task.
    await app.until(says("Waiting on you"), "Electron's window to say it waits");
    await settle(500);
    await press(`[...document.querySelectorAll("*")].filter((e) => e.children.length === 0 && e.textContent.includes("Waiting on you")).pop()`);
    await press(`[...document.querySelectorAll("*")].filter((e) => e.children.length === 0 && e.textContent.trim() === "Open").sort((a, b) => b.getBoundingClientRect().left - a.getBoundingClientRect().left)[0]`);
    await settle(2500);
    await app.shot("3b-asked-electron", undefined, false);
    check(await app.evaluate<boolean>(says("A command was stopped by the sandbox")), "Electron's card says a command was stopped");
    await press(`[...document.querySelectorAll("[aria-label]")].filter((e) => e.getAttribute("aria-label").startsWith("Allow, ")).pop()`);
    check(await inElectron.read(), "allowed in Electron, it is run again and reads the file");
    await app.shot("3c-answered-electron", undefined, false);
    // Back to the section, for what the other window changes to be seen here.
    await app.clickText("Settings");
    await app.until(says("Run commands in"), "Electron's Settings to open again");

    if (!process.argv.includes("--electron")) {
      const n = (native = await NativeApp.launch(world, { out: OUT, width: 1280, height: 1000 }));
      await n.says("Settings", 90);
      const inNative = await need("Needs env, native");
      await n.says("Waiting on you", 20);
      await n.press({ text: "Waiting on you" });
      await n.press({ text: "Open", nth: -1 });
      await n.until(async () => (await n.find({ text: "Policy: A command was stopped by the sandbox", starts: true })).length > 0, "the native card to say a command was stopped", 30);
      await n.shot("4a-asked-native");
      await n.press({ label: "Allow, ", starts: true });
      check(await inNative.read(), "allowed in the native window, it is run again and reads the file");
      await n.shot("4b-answered-native");
      await n.press({ text: "Settings" });
      await n.press({ text: "Tools" });
      await n.press({ text: "Sandbox" });
      await n.says("Windows holds each command to the limits below", 20);
      await settle(1200);
      await n.shot("4-on-native");
      await n.press({ label: "Limit: Reading files" });
      check(await wrote('{"provider":"mxc","limits":{"reading":false}}'), `the native window switches a limit off (${JSON.stringify(setting())})`);
      const since = Date.now();
      await n.says("It may read any file you can, except JaiRA’s keys.", 20);
      check(true, `and says what is open now (${Date.now() - since} ms)`);
      await n.shot("5-reading-off-native");
      check(await app.evaluate<boolean>(says("It may read any file you can, except JaiRA’s keys.")), "so does Electron's, without being opened again");
      const reading = await look("reading off");
      check(reading === "project=open env=open key=shut made=open", `only that limit is gone (${reading})`);
      await n.press({ label: "Reset sandbox" });
      check(await wrote("undefined") || setting() === undefined, "Reset takes the setting away");
      await settle(1000);
      await n.shot("6-reset-native");
      const complaints = n.complaints.filter((each) => !each.includes("ForgeRow"));
      check(complaints.length === 0, `the native window complained of nothing (${complaints.slice(0, 3).join(" | ")})`);
    }
  } catch (e) {
    await native?.shot("failed-native").catch(() => undefined);
    await app.shot("failed-electron", undefined, false).catch(() => undefined);
    throw e;
  } finally {
    native?.close();
    await app.close();
  }
  console.log(`sandbox: ${failures.length === 0 ? "every check passed" : `${failures.length} failed`}`);
  if (failures.length > 0) process.exitCode = 1;
}

await main();
