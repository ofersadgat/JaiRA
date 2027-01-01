/**
 * A step whose model name comes to a workflow (decision 0041 §8), in Electron's window and in JaiRA for Windows,
 * with scripted answers (it spends nothing): the step while the workflow waits for the person, the workflow's own
 * task, and the step answered, with who answered it.
 *
 *   npx tsx packages/app/shots/step-names.mts [--electron | --native] [--dark]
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

const OUT = join(import.meta.dirname, "out", "step-names");
const LOOK = process.argv.includes("--dark") ? "dark" : "light";

const text = { type: "string" };
const WORKFLOWS = {
  "release/cover": {
    label: "Release cover",
    inputs: { request: { schema: text } },
    outputs: { decision: { schema: text } },
    operation: { kind: "function", function: "choose_option", args: { prompt: "Which cover?", options: ["The phone", "The side panel"] } },
  },
  booklet: {
    label: "Booklet",
    inputs: { about: { schema: text } },
    outputs: { said: { schema: text, binding: ".children.tell.output.said" } },
    sequence: ["cover", "tell"],
    children: { cover: { state: "booklet/cover", inputs: { about: ".inputs.about" } }, tell: { state: "booklet/tell", inputs: { cover: ".children.cover.output.cover" } } },
  },
  "booklet/cover": { label: "Cover", inputs: { about: { schema: text } }, outputs: { cover: { schema: text } }, environment: { model: "artist" }, operation: { kind: "prompt", prompt: "A cover for {{.inputs.about}}" } },
  "booklet/tell": { label: "Tell", inputs: { cover: { schema: text } }, outputs: { said: { schema: text } }, operation: { kind: "prompt", prompt: "TELL which cover: {{.inputs.cover}}" } },
};

async function main(): Promise<void> {
  const failures: string[] = [];
  const world = buildWorld(join(tmpdir(), `jaira-step-names-${LOOK}`));
  writeWorkflowFiles(join(world.project, ".jaira", "workflows"), WORKFLOWS);
  const app = await App.launch(world, { out: OUT, port: LOOK === "dark" ? 9303 : 9302, width: 1640, height: 900 });
  let native: NativeApp | undefined;
  const check = (pane: Pane, ok: boolean, what: string): void => {
    console.log(`step-names: ${ok ? "PASS" : "FAIL"} ${pane.name}: ${what}`);
    if (!ok) failures.push(what);
  };
  try {
    await app.until(drawn, "Electron's window to draw");
    await app.preferTheme(LOOK);
    await app.ipc("config:write", {
      layer: "project",
      config: { models: { aliases: { cover_by_hand: { from: { workflow: "release/cover" }, type: "text", output: ".outputs.decision" } }, families: { artist: { type: "text", lines: [{ then: "cover_by_hand" }] } } } },
    });
    const fake = [{ promptIncludes: "TELL which cover", output: { said: "The booklet has the phone on its cover." } }];
    type Row = { taskId: string; title: string; workflow: string; status: string };
    const tasks = (): Promise<Row[]> => app.ipc<Row[]>("task:list", {});
    const wait = async (ok: () => Promise<boolean>, what: string): Promise<void> => {
      for (let i = 0; i < 80; i++) {
        if (await ok()) return;
        await settle(250);
      }
      throw new Error(`waited for ${what}: ${JSON.stringify((await tasks()).filter((task) => /booklet|cover/i.test(task.workflow)))}`);
    };
    const run = async (make: (chat: { title: string; answer: string; look: string }) => Pane): Promise<void> => {
      const title = process.argv.includes("--native") ? "Booklet for Windows" : "Booklet for the phone view";
      const pane = make({ title, answer: "", look: LOOK });
      const { taskId } = await app.ipc<{ taskId: string }>("task:create", { title, workflow: "booklet", inputs: { about: "the phone view" } });
      await app.ipc("task:start", { taskId, fake });
      await wait(async () => (await tasks()).some((task) => task.workflow === "release/cover"), "the workflow to start");
      await pane.until("All tasks");
      await pane.press("All tasks");
      await pane.until("Which cover?");
      await settle(1500);
      check(pane, await pane.shows("release/cover"), "the step shows the workflow that is answering it");
      await pane.shot("1-board");
      await pane.pressFirst(title);
      await pane.until("waiting for");
      await settle(1000);
      await pane.shot("2-step");
      await pane.press("waiting for");
      await pane.until("The side panel");
      await settle(2000);
      await pane.shot("3-question");
      await pane.press("The phone");
      await settle(500);
      await pane.shot("4-chosen");
      for (const sure of ["Submit", "Continue", "Choose", "Send"]) if (await pane.shows(sure)) { await pane.press(sure); break; }
      await wait(async () => (await tasks()).find((task) => task.taskId === taskId)?.status === "completed", "the booklet to finish");
      await settle(1500);
      check(pane, await pane.shows('{"cover":"The phone"}'), "the step's answer went on to the next one");
      await pane.shot("5-finished");
      await pane.pressLabel("Outputs");
      await settle(800);
      check(pane, await pane.shows("the workflow release/cover"), "Who answered names the workflow");
      await pane.shot("6-outputs");
    };
    if (!process.argv.includes("--native")) await run((chat) => electronPane(app, chat));
    if (!process.argv.includes("--electron")) {
      native = await NativeApp.launch(world, { out: OUT, width: 1640, height: 900 });
      const n = native;
      await run((chat) => nativePane(n, chat));
    }
  } catch (error) {
    await app.shot(`failed-${LOOK}-electron`, undefined, false).catch(() => undefined);
    await native?.shot(`failed-${LOOK}-native`).catch(() => undefined);
    throw error;
  } finally {
    native?.close();
    await app.close();
  }
  if (failures.length > 0) throw new Error(`${failures.length} failed`);
  console.log("step-names: all pass");
}

await main();
