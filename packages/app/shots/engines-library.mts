/**
 * Settings → Connections → Engines and Settings → Models → Sources, Folders and Library (decision 0041,
 * step 10) in Electron's window and in JaiRA for Windows, on one scratch home: what is installed on this
 * machine is read, a folder is added and its model found, an alias of it made and edited, and its serving
 * set. Nothing is downloaded or installed.
 *
 *   npx tsx packages/app/shots/engines-library.mts [--electron | --native] [--dark]
 *
 * Pictures are `<step>-<look>-electron` and `<step>-<look>-native`.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { App } from "./driver.mjs";
import { NativeApp } from "./nativeDriver.mjs";
import { SCENES, seed, drawn, says, settle } from "./parityWorld.mjs";
import { buildWorld } from "./world.mjs";

const RIG = "engines-library";
const OUT = join(import.meta.dirname, "out", RIG);
const LOOK = process.argv.includes("--dark") ? "dark" : "light";
const MODEL = "Tiny-Check-1B · Q4_K_M";

type Models = { aliases?: Record<string, { from?: string }>; folders?: { load?: string[]; install?: string }; routes?: { local?: { serve?: unknown } } };

async function main(): Promise<void> {
  const world = buildWorld(join(tmpdir(), `jaira-${RIG}-${LOOK}`));
  mkdirSync(world.home, { recursive: true });
  const models = join(world.home, "..", "my-models");
  mkdirSync(models, { recursive: true });
  writeFileSync(join(models, "Tiny-Check-1B-Q4_K_M.gguf"), Buffer.concat([Buffer.from("GGUF"), Buffer.alloc(4096)]));
  const shared = join(world.home, "settings.json");
  const failures: string[] = [];
  const check = (ok: boolean, what: string): void => {
    console.log(`${RIG}: ${ok ? "PASS" : "FAIL"} ${what}`);
    if (!ok) failures.push(what);
  };
  await seed(world, OUT, 9294);
  const kept = (): Models => (existsSync(shared) ? ((JSON.parse(readFileSync(shared, "utf8")) as { models?: Models }).models ?? {}) : {});
  const reset = (): void => {
    const doc = existsSync(shared) ? (JSON.parse(readFileSync(shared, "utf8")) as { models?: Models }) : {};
    delete doc.models?.folders;
    for (const name of Object.keys(doc.models?.aliases ?? {})) if (name.startsWith("tiny_check")) delete doc.models!.aliases![name];
    writeFileSync(shared, JSON.stringify(doc));
  };
  reset();

  const app = await App.launch(world, { out: OUT, port: 9293, width: 1400, height: 1000 });
  let native: NativeApp | undefined;
  try {
    await app.until(drawn, "Electron's window to draw");
    await app.preferTheme(LOOK);
    if (!process.argv.includes("--native")) {
      await app.navigate(await app.evaluate<string>("location.href"));
      await app.until(drawn, "the window in its look");
      const shot = (name: string): Promise<void> => app.shot(`${name}-${LOOK}-electron`, undefined, false);
      const on = (body: string): Promise<unknown> => app.evaluate(`(() => { const seen = (e) => e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().x > 320; const go = (e, what) => { if (!e) throw new Error("nothing: " + what); e.scrollIntoView({ block: "center" }); return e; }; ${body} })()`);
      const press = (text: string): Promise<unknown> => on(`go([...document.querySelectorAll("*")].find((e) => e.children.length === 0 && e.textContent.trim() === ${JSON.stringify(text)} && seen(e)), ${JSON.stringify(text)}).click()`);
      const label = (text: string): Promise<unknown> => on(`go([...document.querySelectorAll("[aria-label]")].find((e) => e.getAttribute("aria-label").startsWith(${JSON.stringify(text)}) && seen(e)), ${JSON.stringify(text)}).click()`);
      const look = (text: string): Promise<unknown> => on(`go([...document.querySelectorAll("*")].find((e) => e.children.length === 0 && e.textContent.trim() === ${JSON.stringify(text)} && seen(e)), ${JSON.stringify(text)})`);
      const scene = (name: string): Promise<void> => (SCENES.find((one) => one.name === name)!.reach as (app: App) => Promise<void>)(app);
      await scene("settings");
      await settle(1500);
      await app.until(says("More engines"), "the engines", 90);
      check(!(await app.evaluate<boolean>(says("Model APIs"))) && !(await app.evaluate<boolean>(says("Local models"))), "Connections has no models and no keys of theirs");
      await look("Engines");
      await settle(800);
      await shot("1-engines");
      await label("open llama.cpp");
      await settle(800);
      await shot("2-engine-open");
      await press("Another engine");
      await settle(500);
      await app.evaluate(`[...document.querySelectorAll("input")].find((e) => e.placeholder.includes("llama-server"))?.focus()`);
      await app.type("D:\\nowhere\\ollama.exe");
      await settle(500);
      await shot("3-another-engine");
      check(await app.evaluate<boolean>(says("those are the programs JaiRA can start")), "a program it cannot start is said to be one");
      await press("Cancel");
      await scene("settings-models");
      await app.until(says("Model folders"), "the sources", 90);
      await look("Sources");
      await settle(1000);
      await shot("4-sources");
      await label("Anthropic");
      await settle(700);
      await shot("5-source-key");
      await label("Anthropic");
      await label("Hugging Face");
      await settle(600);
      await shot("6-hub-token");
      await label("Hugging Face");
      await press("Add a folder…");
      await settle(500);
      await app.type(models);
      await settle(300);
      await shot("7-add-folder");
      await press("Add it");
      await app.until(says(MODEL), "the model in the folder added", 60);
      check(kept().folders?.load?.[0] === models, `a folder added is kept (${JSON.stringify(kept().folders)})`);
      await look(MODEL);
      await settle(800);
      await shot("8-library");
      await press(MODEL);
      await settle(700);
      await shot("9-model");
      await press("Make an alias");
      await settle(500);
      await shot("10-name-it");
      await press("Add it");
      await settle(1800);
      const made = Object.entries(kept().aliases ?? {}).find(([name]) => name.startsWith("tiny_check"));
      check(made?.[1].from === "local/Tiny-Check-1B-Q4_K_M", `an alias of it is made from the library (${JSON.stringify(made)})`);
      await press("Edit");
      await settle(1500);
      await shot("11-edit-alias");
      await label("Speech to text, ");
      await settle(700);
      await shot("12-speech");
      await label("Everything, ");
      await settle(300);
      reset();
    }
    if (!process.argv.includes("--electron")) {
      const n = (native = await NativeApp.launch(world, { out: OUT, width: 1400, height: 1000 }));
      const shot = (name: string): Promise<void> => n.shot(`${name}-${LOOK}-native`);
      type What = { text: string } | { label: string; starts: true };
      const reach = async (what: What): Promise<void> => {
        for (let i = 0; i < 60; i++) {
          const at = (await n.find(what)).find((one) => one.x > 320);
          if (at !== undefined && at.y > 80 && at.y < 780) break;
          await n.wheel({ x: 1200, y: 600 }, at === undefined ? (i < 32 ? 3 : -3) : at.y >= 780 ? 1 : -1);
        }
        await settle(500);
      };
      const press = async (what: What): Promise<void> => {
        await reach(what);
        await n.press({ ...what, ...((await n.find(what))[0]!.x > 320 ? {} : { nth: -1 }) });
        await settle(600);
      };
      const open = async (page: string, first: string): Promise<void> => {
        for (let i = 0; i < 4 && !(await n.shows(first)); i++) {
          await n.press({ text: page });
          await settle(2000);
        }
        await n.says(first, 60);
      };
      await n.says("All tasks", 60);
      await n.press({ text: "Settings" });
      await settle(1500);
      await open("Connections", "Agents");
      await settle(6000);
      await reach({ text: "More engines" });
      await shot("1-engines");
      await press({ label: "open llama.cpp", starts: true });
      await shot("2-engine-open");
      await press({ text: "Another engine" });
      await n.type("D:\\nowhere\\ollama.exe");
      await settle(600);
      await shot("3-another-engine");
      await press({ text: "Cancel" });
      await open("Models", "Families");
      await settle(4000);
      await reach({ text: "Model folders" });
      await shot("4-sources");
      await press({ label: "Anthropic", starts: true });
      await shot("5-source-key");
      await press({ label: "Anthropic", starts: true });
      await press({ text: "Add a folder…" });
      await n.type(models);
      await settle(400);
      await shot("7-add-folder");
      await press({ text: "Add it" });
      await settle(5000);
      check(kept().folders?.load?.[0] === models, `a folder added is kept (${JSON.stringify(kept().folders)})`);
      await reach({ text: MODEL });
      await shot("8-library");
      await press({ text: MODEL });
      await shot("9-model");
      await press({ text: "Make an alias" });
      await shot("10-name-it");
      await press({ text: "Add it" });
      await settle(2500);
      const made = Object.entries(kept().aliases ?? {}).find(([name]) => name.startsWith("tiny_check"));
      check(made?.[1].from === "local/Tiny-Check-1B-Q4_K_M", `an alias of it is made from the library (${JSON.stringify(made)})`);
      await press({ text: "Edit" });
      await settle(1500);
      await shot("11-edit-alias");
      await press({ label: "Speech to text, ", starts: true });
      await shot("12-speech");
      reset();
    }
  } catch (error) {
    await app.shot("failed-electron", undefined, false).catch(() => undefined);
    await native?.shot("failed-native").catch(() => undefined);
    throw error;
  } finally {
    native?.close();
    await app.close();
  }
  console.log(failures.length === 0 ? `${RIG}: all pass` : `${RIG}: ${failures.length} failed`);
  if (failures.length > 0) process.exitCode = 1;
}

await main();
