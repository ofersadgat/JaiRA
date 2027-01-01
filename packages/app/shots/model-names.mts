/**
 * Settings → Models by name (decision 0041, step 5) in Electron's window and in JaiRA for Windows, on one
 * world whose shared settings still say presets: they are moved as the engine opens, then Families and
 * Aliases are read, edited, tried and added to, a workflow is fitted from a family's line and on its alias's
 * own page (step 7), and the files say what was done.
 *
 *   npm --workspace @jaira/app run build              # the engine and Electron's page
 *   npm --workspace @jaira/windows run start          # leave running: Metro, on this checkout
 *   npx tsx packages/app/shots/model-names.mts [--electron | --native] [--dark]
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
import { writeWorkflowFiles } from "@jaira/runtime";

const OUT = join(import.meta.dirname, "out", "model-names");
const LOOK = process.argv.includes("--dark") ? "dark" : "light";
const OLD = {
  presets: {
    coder: { model: { candidates: ["claude-opus-5-5", "gpt-5.6-terra"], choose: "most-left" }, reasoning: { effort: "high" } },
    at_home: { model: "local/qwen3-coder-30b", maxOutputTokens: 8000 },
  },
};

const text = { type: "string" };
const WORKFLOWS = {
  "release/notes": {
    label: "Release notes",
    inputs: { request: { schema: text, description: "What the notes are about." }, since: { schema: text, default: "the last tag", description: "Where the changes start." }, audience: { schema: { type: "string", enum: ["users", "developers"] }, description: "Who reads them." } },
    outputs: { notes: { schema: text }, version: { schema: text } },
    operation: { kind: "prompt", prompt: "WRITE NOTES on {{.inputs.request}} since {{.inputs.since}} for {{.inputs.audience}}" },
  },
  "release/summary": { label: "Release summary", inputs: { request: { schema: text } }, outputs: { summary: { schema: text } }, operation: { kind: "prompt", prompt: "SUM UP {{.inputs.request}}" } },
};
/** What fitting `release/notes` in the page comes to: who it is for always the first choice, its answer chosen. */
const FITTED = JSON.stringify({ from: { workflow: "release/notes" }, type: "text", inputs: { request: { from: "text" }, audience: { value: "users" } }, output: ".outputs.notes" });

/** Press what says exactly this, in Electron: `coder` is inside `qwen3-coder-30b` too. */
const press = (app: App, text: string): Promise<unknown> =>
  app.evaluate(`(() => {
    const el = [...document.querySelectorAll("*")].find((e) => e.children.length === 0 && e.textContent.trim() === ${JSON.stringify(text)} && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().x > 320);
    if (!el) throw new Error("nothing says " + ${JSON.stringify(text)});
    el.scrollIntoView({ block: "center" });
    el.click();
  })()`);

/** Press what is called this, its label's start: a button that opens a menu says what it holds after it. */
const pressLabel = (app: App, label: string): Promise<unknown> =>
  app.evaluate(`(() => {
    const el = [...document.querySelectorAll("[aria-label]")].find((e) => e.getAttribute("aria-label").startsWith(${JSON.stringify(label)}) && e.getBoundingClientRect().width > 0);
    if (!el) throw new Error("nothing is called " + ${JSON.stringify(label)});
    el.scrollIntoView({ block: "center" });
    el.click();
  })()`);

async function main(): Promise<void> {
  const world = buildWorld(join(tmpdir(), `jaira-model-names-${LOOK}`));
  mkdirSync(world.home, { recursive: true });
  writeWorkflowFiles(join(world.project, ".jaira", "workflows"), WORKFLOWS);
  const shared = join(world.home, "settings.json");
  const had = existsSync(shared) ? (JSON.parse(readFileSync(shared, "utf8")) as Record<string, unknown>) : {};
  writeFileSync(shared, JSON.stringify({ ...had, models: { ...(had["models"] as object | undefined), ...OLD }, executors: { default: { prompt: { kind: "router", defaults: { model: "coder", temperature: 0.2 } } } } }));
  const failures: string[] = [];
  const check = (ok: boolean, what: string): void => {
    console.log(`model-names: ${ok ? "PASS" : "FAIL"} ${what}`);
    if (!ok) failures.push(what);
  };
  await seed(world, OUT, 9294);
  type Models = { aliases?: Record<string, { from?: unknown; set?: Record<string, unknown> }>; families?: Record<string, { lines: Array<{ then: unknown }> }> };
  const kept = (): Models => (JSON.parse(readFileSync(shared, "utf8")) as { models?: Models }).models ?? {};
  check(kept().families?.["coder"]?.lines.length === 2 && kept().aliases?.["everyday"]?.from === "coder" && !readFileSync(shared, "utf8").includes("presets"), "presets and default settings are moved as the engine opens");
  check(existsSync(join(world.home, "settings.before-names.json")), "what they said is kept beside the file");

  const app = await App.launch(world, { out: OUT, port: 9293, width: 1400, height: 1000 });
  let native: NativeApp | undefined;
  try {
    await app.until(drawn, "Electron's window to draw");
    await app.preferTheme(LOOK);
    if (!process.argv.includes("--native")) {
      await app.navigate(await app.evaluate<string>("location.href"));
      await app.until(drawn, "the window in its look");
      const shot = (name: string): Promise<void> => app.shot(`${name}-${LOOK}-electron`, undefined, false);
      await (SCENES.find((one) => one.name === "settings-models")!.reach as (app: App) => Promise<void>)(app);
      await app.until(says("Families"), "the families");
      await settle(1500);
      await shot("1-page");
      await press(app, "coder");
      await app.until(says("Right now"), "what answers now");
      await settle(800);
      await shot("2-family");
      await press(app, "Try it…");
      await app.until(says("What would be sent"), "the trial");
      await settle(600);
      await shot("3-family-tried");
      await press(app, "Hide the trial");
      await press(app, "coder");
      await press(app, "at_home");
      await settle(600);
      await app.evaluate(`[...document.querySelectorAll('[role="tab"]')].find((e) => e.textContent.trim().startsWith("Reasoning"))?.click()`);
      await settle(500);
      await shot("4-alias");
      await app.evaluate(`[...document.querySelectorAll('[aria-label="Effort"] *')].find((e) => e.children.length === 0 && e.textContent === "high")?.click()`);
      await settle(1800);
      check(JSON.stringify(kept().aliases?.["at_home"]?.set?.["reasoning"]) === `{"effort":"high"}`, `a level pressed in an alias is saved by itself (${JSON.stringify(kept().aliases?.["at_home"])})`);
      await press(app, "at_home");
      await press(app, "Add an alias");
      await settle(500);
      await app.evaluate(`[...document.querySelectorAll('input')].find((e) => e.getAttribute("aria-label") === "Name")?.focus()`);
      await app.type("brief");
      await press(app, "Any model of a type");
      await settle(400);
      await shot("5-new-alias");
      await press(app, "Cancel");
      await press(app, "Add a family");
      await settle(500);
      await shot("6-new-family");
      await press(app, "Cancel");
      await press(app, "coder");
      await settle(500);
      await pressLabel(app, "Then: ");
      await settle(500);
      await app.type("release");
      await settle(500);
      await shot("7-then-workflows");
      await pressLabel(app, "release/notes: ");
      await settle(600);
      await shot("8-fit");
      await pressLabel(app, "What audience gets");
      await settle(400);
      await pressLabel(app, "Always");
      await settle(600);
      await pressLabel(app, "The answer: ");
      await settle(400);
      await pressLabel(app, "notes: ");
      await settle(600);
      await shot("9-fitted");
      await press(app, "Use it");
      await settle(1800);
      const made = kept().aliases?.["notes"];
      check(JSON.stringify(made) === FITTED && kept().families?.["coder"]?.lines[0]?.then === "notes", `a workflow fitted from a family's line is kept as an alias (${JSON.stringify(made)})`);
      await press(app, "coder");
      await press(app, "notes");
      await settle(600);
      await press(app, "Try it…");
      await app.until(says("the phone view"), "the trial of a workflow");
      await settle(1200);
      await shot("10-workflow-alias");
      check(await app.evaluate<boolean>(says("@notes runs release/notes")), "the trial says which workflow runs, and with what");
      await press(app, "Hide the trial");
      await pressLabel(app, "The answer: ");
      await settle(400);
      await pressLabel(app, "version");
      await settle(1500);
      check((kept().aliases?.["notes"] as { output?: string }).output === ".outputs.version", "another of its outputs can be the answer");
      await press(app, "What its steps use when they don’t say…");
      await settle(600);
      await shot("11-steps");
      await press(app, "notes");
    }
    if (!process.argv.includes("--electron")) {
      const n = (native = await NativeApp.launch(world, { out: OUT, width: 1400, height: 1000 }));
      const shot = (name: string): Promise<void> => n.shot(`${name}-${LOOK}-native`);
      // Into the middle of the page first: what is under its edge can't be pressed.
      const pressed = async (text: string): Promise<void> => {
        for (let i = 0; i < 40; i++) {
          const at = (await n.find({ text })).find((one) => one.x > 320);
          if (at !== undefined && at.y > 80 && at.y < 820) break;
          await n.wheel({ x: 1200, y: 600 }, at === undefined ? (i < 20 ? 2 : -2) : at.y >= 820 ? 1 : -1);
        }
        await settle(400);
        await n.press({ text, ...((await n.find({ text }))[0]!.x > 320 ? {} : { nth: -1 }) });
      };
      await n.says("All tasks", 60);
      await n.press({ text: "Settings" });
      // The list unfolds the page it is on, which moves the rows under it: pressed again if the press fell on another.
      for (let i = 0; i < 4 && !(await n.shows("Families")); i++) {
        await settle(1000);
        await n.press({ text: "Models" });
        await settle(1500);
      }
      await n.says("Families", 30);
      await settle(2500);
      await shot("1-page");
      await pressed("coder");
      await n.says("Right now", 15);
      await settle(1000);
      await shot("2-family");
      await pressed("Try it…");
      await n.says("What would be sent", 15);
      await shot("3-family-tried");
      await pressed("Hide the trial");
      await pressed("coder");
      await pressed("at_home");
      await pressed("Reasoning");
      await shot("4-alias");
      await pressed("low");
      await n.until(async () => JSON.stringify(kept().aliases?.["at_home"]?.set?.["reasoning"]) === `{"effort":"low"}`, "a level pressed in JaiRA for Windows to be saved", 10).then(() => check(true, "a level pressed in JaiRA for Windows is saved by itself"), (e: Error) => check(false, e.message));
      await n.typeInto("—", "2000");
      await n.until(async () => JSON.stringify(kept().aliases?.["at_home"]?.set).includes("2000"), "a number typed in JaiRA for Windows to be saved", 10).then(() => check(true, `a number typed there is saved (${JSON.stringify(kept().aliases?.["at_home"]?.set)})`), (e: Error) => check(false, e.message));
      await pressed("at_home");
      await pressed("Add an alias");
      await settle(600);
      await shot("5-new-alias");
      await pressed("Cancel");
      await pressed("Add a family");
      await settle(600);
      await shot("6-new-family");
      await pressed("Cancel");
      await pressed("coder");
      await settle(800);
      await n.press({ label: "Then: ", starts: true });
      await settle(600);
      await n.type("release");
      await settle(600);
      await shot("7-then-workflows");
      await n.press({ label: "release/notes: ", starts: true });
      await settle(800);
      await shot("8-fit");
      await pressed("audience");
      await n.press({ label: "What audience gets", starts: true });
      await settle(500);
      await n.press({ label: "Always", starts: true });
      await settle(600);
      await pressed("The text");
      await n.press({ label: "The answer: ", starts: true });
      await settle(500);
      await n.press({ label: "notes: ", starts: true });
      await settle(600);
      await shot("9-fitted");
      await pressed("Use it");
      await n.until(async () => JSON.stringify(kept().aliases?.["notes"]) === FITTED, "a workflow fitted from a family's line to be kept as an alias", 10).then(() => check(true, "a workflow fitted from a family's line is kept as an alias"), (e: Error) => check(false, `${e.message} (${JSON.stringify(kept().aliases?.["notes"])})`));
      await pressed("coder");
      await pressed("notes");
      await settle(800);
      await pressed("Try it…");
      await settle(1500);
      await shot("10-workflow-alias");
      check(await n.shows("@notes runs release/notes"), "the trial says which workflow runs, and with what");
      await pressed("Hide the trial");
    }
  } catch (error) {
    await app.shot("failed-electron", undefined, false).catch(() => undefined);
    await native?.shot("failed-native").catch(() => undefined);
    throw error;
  } finally {
    native?.close();
    await app.close();
  }
  console.log(failures.length === 0 ? "model-names: all pass" : `model-names: ${failures.length} failed`);
  if (failures.length > 0) process.exitCode = 1;
}

await main();
