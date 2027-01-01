/**
 * The one form for a call (decision 0041, step 4) in Electron's window and in JaiRA for Windows, on one
 * world: under the default model and in an alias (Settings, Models), and in a workflow's step (Files),
 * each section opened, edited and read back. Then a run that asked an alias, and who answered it.
 *
 *   npm --workspace @jaira/app run build              # the engine and Electron's page
 *   npm --workspace @jaira/windows run start          # leave running: Metro, on this checkout
 *   npx tsx packages/app/shots/call-form.mts [--electron | --native]
 *
 * Pictures are in pairs, `<step>-electron` and `<step>-native`. What `nativeDriver.mts` needs is said there.
 */
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { App } from "./driver.mjs";
import { NativeApp } from "./nativeDriver.mjs";
import { PARKED, SCENES, seed, drawn, says, settle } from "./parityWorld.mjs";
import { buildWorld } from "./world.mjs";

const OUT = join(import.meta.dirname, "out", "call-form");
const scene = (name: string): ((app: App) => Promise<void>) => SCENES.find((one) => one.name === name)!.reach as (app: App) => Promise<void>;

/** Press the nth tab of a name, in Electron. */
const tab = (app: App, name: string, nth = 0): Promise<unknown> =>
  app.evaluate(`(() => {
    const found = [...document.querySelectorAll('[role="tab"]')].filter((e) => e.textContent.trim().startsWith(${JSON.stringify(name)}) && e.getBoundingClientRect().width > 0);
    const el = found.at(${nth});
    if (!el) throw new Error("no tab " + ${JSON.stringify(name)});
    el.scrollIntoView({ block: "center" });
    el.click();
  })()`);

async function main(): Promise<void> {
  // Outside the checkout: Metro watches that, and holds a folder the engine is about to rename.
  const world = buildWorld(join(tmpdir(), "jaira-call-form"));
  await seed(world, OUT, 9292);
  const app = await App.launch(world, { out: OUT, port: 9291, width: 1400, height: 950 });
  const failures: string[] = [];
  const check = (ok: boolean, what: string): void => {
    console.log(`call-form: ${ok ? "PASS" : "FAIL"} ${what}`);
    if (!ok) failures.push(what);
  };
  let native: NativeApp | undefined;
  try {
    await app.until(drawn, "Electron's window to draw");

    // Who answered: a scripted run asks no name, so the parked task's first call is given the record one leaves.
    const parked = (await app.ipc<Array<{ title: string; taskId: string }>>("task:list")).find((one) => one.title === PARKED)!.taskId;
    const db = new DatabaseSync(join(world.home, "system", "jaira.db"));
    const row = db.prepare("SELECT id, result_json FROM operation_records WHERE session_id IS NOT NULL AND result_json LIKE '%\"messages\"%' AND task_id = ? ORDER BY id LIMIT 1").get(parked) as { id: string; result_json: string };
    const told = JSON.parse(row.result_json) as { value: unknown; messages: { role: string; content: unknown }[] };
    const named = {
      asked: "coder",
      from: { model: "coder_gpt", reasoning: "coder_gpt" },
      picks: [{ family: "coder", line: [2], then: "coder_gpt", passed: [{ line: [1], why: "claude-opus-5-5 can't answer here: signed out", cannot: true }] }],
    };
    db.prepare("UPDATE operation_records SET result_json = ? WHERE id = ?").run(JSON.stringify({ value: { value: told.value, finishReason: "stop", model: "gpt-5.6-terra", named, entries: told.messages.map((one) => ({ kind: "message", ...one })) } }), row.id);
    db.close();
    const goals = join(world.project, ".jaira", "workflows", "feature", "plan", "goals.json");
    if (!process.argv.includes("--native")) {
    await scene("task-outputs")(app);
    await app.clickText("gpt-5.6-terra");
    await settle(800);
    check(await app.evaluate<boolean>(says("signed out")), "the Outputs tab says which line of a family answered");
    await app.shot("4-who-answered-electron", undefined, false);

    await scene("files-state-operation")(app);
    await app.shot("3-step-prompts-electron", undefined, false);
    const before = readFileSync(goals, "utf8");
    for (const name of ["Tools", "Sampling", "Reasoning", "Output limits", "Advanced"]) {
      await tab(app, name);
      await settle(300);
      await app.shot(`3-step-${name.toLowerCase().replace(" ", "-")}-electron`, undefined, false);
    }
    await tab(app, "Reasoning");
    await app.evaluate(`[...document.querySelectorAll('[aria-label="Effort"] *')].find((e) => e.children.length === 0 && e.textContent === "high").click()`);
    await app.clickText("Save");
    await app.until(`true`, "the save");
    await settle(1500);
    const was = JSON.parse(before) as { operation: Record<string, unknown> };
    const now = JSON.parse(readFileSync(goals, "utf8")) as typeof was;
    check(JSON.stringify(now) === JSON.stringify({ ...was, operation: { ...was.operation, reasoning: { effort: "high" } } }), `a level pressed in a step is all its file gains (${JSON.stringify(now.operation)})`);

    await scene("settings-models")(app);
    await app.until(says("Call settings"), "the default model's settings");
    for (const name of ["Sampling", "Reasoning", "Output limits", "Advanced"]) {
      await tab(app, name);
      await settle(300);
      await app.shot(`1-default-${name.toLowerCase().replace(" ", "-")}-electron`, undefined, false);
    }
    await tab(app, "Model", -1);
    await settle(300);
    await app.shot("2-alias-model-electron", undefined, false);
    await tab(app, "Reasoning", -1);
    await settle(300);
    await app.shot("2-alias-reasoning-electron", undefined, false);

    }

    if (!process.argv.includes("--electron")) {
      const n = (native = await NativeApp.launch(world, { out: OUT, width: 1400, height: 950 }));
      await n.says("All tasks", 60);
      if (!(await n.shows("Files"))) await n.press({ text: "project" });
      await n.press({ text: "Files" });
      const path = [".jaira", "workflows", "feature", "plan", "goals.json"];
      // By the whole name: `plan_doc.md` starts as the folder does.
      for (const [at, step] of path.entries()) if (path[at + 1] === undefined || (await n.find({ text: path[at + 1]! })).length === 0) await n.press({ text: step });
      await n.says("Model", 30);
      await n.shot("3-step-opened-native");
      const inPane = async (): Promise<boolean> => (await n.find({ text: "Output limits" })).some((one) => one.y > 420 && one.y < 820);
      for (let i = 0; i < 12 && !(await inPane()); i++) await n.wheel({ x: 345, y: 700 }, 2);
      await settle(1500);
      check(!(await n.shows("unsaved changes")), "a step opened in JaiRA for Windows is not a step changed");
      await n.shot("3-step-prompts-native");
      for (const name of ["Tools", "Reasoning", "Output limits", "Advanced"]) {
        await n.press({ text: name, nth: name === "Tools" ? -1 : 0 });
        await n.shot(`3-step-${name.toLowerCase().replace(" ", "-")}-native`);
      }
      const had = JSON.parse(readFileSync(goals, "utf8")) as { operation: Record<string, unknown> };
      await n.press({ text: "Reasoning" });
      await n.press({ text: "low" });
      await n.press({ text: "Save" });
      await settle(1500);
      const has = JSON.parse(readFileSync(goals, "utf8")) as typeof had;
      check(JSON.stringify(has) === JSON.stringify({ ...had, operation: { ...had.operation, reasoning: { effort: "low" } } }), `and a level pressed there is all its file gains (${JSON.stringify(has.operation)})`);
      await n.press({ text: "Tasks" });
      await n.press({ text: PARKED });
      await n.press({ label: "Outputs" }).catch(() => n.press({ text: "Outputs" }));
      await n.press({ text: "gpt-5.6-terra" });
      // The reasons are a page's words, in the picture; the panel's title is the window's.
      await n.until(() => n.shows("coder · why gpt-5.6-terra"), "why it answered", 15).then(() => check(true, "and in JaiRA for Windows"), (e: Error) => check(false, e.message));
      await n.shot("4-who-answered-native");
      await n.press({ text: "Settings" });
      await n.press({ text: "Models" });
      await n.says("Call settings", 30);
      for (const name of ["Reasoning", "Output limits", "Sampling"]) {
        await n.press({ text: name });
        await n.shot(`1-default-${name.toLowerCase().replace(" ", "-")}-native`);
      }
      await n.typeInto("—", "0.7");
      await n.shot("1-default-typed-native");
      await n.until(async () => readFileSync(join(world.home, "settings.json"), "utf8").includes("0.7"), "the number typed in JaiRA for Windows to be saved", 10).then(() => check(true, "a number typed in JaiRA for Windows is saved"), (e: Error) => check(false, e.message));
    }
  } catch (error) {
    await app.shot("failed-electron", undefined, false).catch(() => undefined);
    await native?.shot("failed-native").catch(() => undefined);
    throw error;
  } finally {
    native?.close();
    await app.close();
  }
  if (failures.length > 0) throw new Error(`${failures.length} failed: ${failures.join("; ")}`);
}

await main();
