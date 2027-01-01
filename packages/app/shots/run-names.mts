/**
 * A chat message that names a workflow (decision 0041 §7), in Electron's window and in JaiRA for Windows,
 * with scripted answers (it spends nothing): the menu, an alias that has its inputs set, what one named
 * directly still needs, its run in the chat, one that waits for the person, one that fails, and the next
 * reply told of them.
 *
 *   npx tsx packages/app/shots/run-names.mts [--electron | --native] [--dark]
 *
 * Built and served as `model-names.mts` says. Pictures are `<step>-<look>-<window>`.
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeWorkflowFiles } from "@jaira/runtime";
import { electronPane, nativePane, type Pane } from "./chatPane.mjs";
import { App } from "./driver.mjs";
import { NativeApp } from "./nativeDriver.mjs";
import { drawn, settle } from "./parityWorld.mjs";
import { buildWorld } from "./world.mjs";

const OUT = join(import.meta.dirname, "out", "run-names");
const LOOK = process.argv.includes("--dark") ? "dark" : "light";
const CHAT = { title: "Is the phone view finished?", answer: "Yes. It was merged this morning.", look: LOOK };
const NOTES = "Phones show in the side panel, and an agent reaches one at its address.";

const text = { type: "string" };
const WORKFLOWS = {
  "release/notes": {
    label: "Release notes",
    inputs: { request: { schema: text, description: "What the notes are about." }, since: { schema: text, default: "the last tag", description: "Where the changes start." }, audience: { schema: { type: "string", enum: ["users", "developers"] }, description: "Who reads them." } },
    outputs: { notes: { schema: text } },
    operation: { kind: "prompt", prompt: "WRITE NOTES on {{.inputs.request}} since {{.inputs.since}} for {{.inputs.audience}}" },
  },
  "release/cover": {
    label: "Release cover",
    inputs: { request: { schema: text } },
    outputs: { decision: { schema: text } },
    operation: { kind: "function", function: "choose_option", args: { prompt: "Which cover?", options: ["The phone", "The side panel"] } },
  },
  "release/check": { label: "Release check", inputs: { request: { schema: text } }, outputs: { notes: { schema: text } }, operation: { kind: "prompt", prompt: "CHECK {{.inputs.request}}" } },
};

async function main(): Promise<void> {
  const failures: string[] = [];
  const world = buildWorld(join(tmpdir(), `jaira-run-names-${LOOK}`));
  writeWorkflowFiles(join(world.project, ".jaira", "workflows"), WORKFLOWS);
  const app = await App.launch(world, { out: OUT, port: LOOK === "dark" ? 9299 : 9298, width: 1640, height: 900 });
  let native: NativeApp | undefined;
  const check = (pane: Pane, ok: boolean, what: string): void => {
    console.log(`run-names: ${ok ? "PASS" : "FAIL"} ${pane.name}: ${what}`);
    if (!ok) failures.push(what);
  };
  try {
    await app.until(drawn, "Electron's window to draw");
    await app.preferTheme(LOOK);
    const models = (await app.ipc<{ available: { models: Array<{ id: string }> } }>("chat:startPlan", {})).available.models.map((one) => one.id);
    await app.ipc("config:write", {
      layer: "project",
      config: {
        models: {
          aliases: {
            daily: { from: models.find((id) => /^anthropic\/claude-sonnet-/.test(id))! },
            release_notes: { from: { workflow: "release/notes" }, type: "text", inputs: { request: { from: "text" }, audience: { value: "users" } }, output: ".outputs.notes" },
          },
        },
      },
    });
    const fake = [
      { promptIncludes: "WRITE NOTES", output: { notes: NOTES } },
      { promptIncludes: "CHECK", error: "the tag is missing" },
      { promptIncludes: "what did they say", output: "The notes are ready; the check failed for want of a tag." },
      { promptIncludes: CHAT.title, output: "Yes. It was merged this morning." },
    ];
    const run = async (pane: Pane): Promise<void> => {
      const made = await app.ipc<{ taskId: string }>("task:create", { title: CHAT.title, workflow: "session", conversation: true, inputs: { message: CHAT.title, improve: false } });
      await app.ipc("task:start", { taskId: made.taskId, overrides: { model: "daily" }, fake });
      await pane.open();
      await pane.type("@rel");
      await pane.until("Workflows");
      check(pane, (await pane.shows("runs release/notes")) && (await pane.shows("3 inputs")), "the menu lists workflows, and the alias that runs one");
      await pane.shot("1-menu");
      await pane.type("ease_notes the phone view");
      await pane.until("Starts release/notes in this chat.");
      await pane.shot("2-alias");
      await pane.clear();
      await pane.type("@release/notes the phone view");
      await pane.until("release/notes also needs audience.");
      await pane.shot("3-needs");
      await pane.enter();
      await settle(800);
      check(pane, await pane.shows("release/notes also needs audience."), "it is not sent while it needs something");
      await pane.press("All its inputs…");
      await pane.until("What release/notes is given");
      await pane.shot("4-all-inputs");
      await pane.press("Cancel");
      await pane.press("developers");
      await settle(600);
      check(pane, !(await pane.shows("release/notes also needs audience.")), "a choice pressed fills it");
      await pane.shot("5-filled");
      await pane.enter();
      await settle(4000);
      await pane.shot("6-finished");
      check(pane, !(await pane.shows("From here:")), "the chat did not move");
      await pane.type("@release/cover the phone view");
      await pane.until("Starts release/cover in this chat.");
      await pane.enter();
      await pane.until("Which cover?");
      await settle(1000);
      await pane.shot("7-waits");
      await pane.type("@release/check the phone view");
      await pane.until("Starts release/check in this chat.");
      await pane.enter();
      await settle(4000);
      await pane.shot("8-failed");
      await pane.type("what did they say?");
      await pane.enter();
      await pane.until("The notes are ready; the check failed");
      await settle(1500);
      check(pane, await pane.shows("Sent with what release/notes, release/cover and release/check came to"), "the next reply was told of all three");
      await pane.shot("9-told");
      check(pane, await pane.once("@release/check the phone view"), "each message that started one is drawn once");
      await app.ipc("task:stop", { taskId: made.taskId }).catch(() => undefined);
    };
    if (!process.argv.includes("--native")) await run(electronPane(app, CHAT));
    if (!process.argv.includes("--electron")) await run(nativePane((native = await NativeApp.launch(world, { out: OUT, width: 1640, height: 900 })), CHAT));
  } catch (error) {
    await app.shot(`failed-${LOOK}-electron`, undefined, false).catch(() => undefined);
    await native?.shot(`failed-${LOOK}-native`).catch(() => undefined);
    throw error;
  } finally {
    native?.close();
    await app.close();
  }
  if (failures.length > 0) process.exitCode = 1;
}

await main();
