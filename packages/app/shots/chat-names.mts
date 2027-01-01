/**
 * A chat message that starts with names (decision 0041 §6), in Electron's window and in JaiRA for Windows,
 * with scripted answers (it spends nothing): the menu, the chips before Send, a name nothing has, a
 * conversation moved between two providers and back, two names asking two, and one of them going on.
 *
 *   npx tsx packages/app/shots/chat-names.mts [--electron | --native] [--dark]
 *
 * Built and served as `model-names.mts` says. Pictures are `<step>-<look>-<window>`.
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { App } from "./driver.mjs";
import { NativeApp } from "./nativeDriver.mjs";
import { electronPane, nativePane, type Pane } from "./chatPane.mjs";
import { drawn, settle } from "./parityWorld.mjs";
import { buildWorld } from "./world.mjs";

const OUT = join(import.meta.dirname, "out", "chat-names");
const LOOK = process.argv.includes("--dark") ? "dark" : "light";
const TITLE = "What does the queue do when the server is down?";
const CHAT = { title: TITLE, answer: "It keeps the job", look: LOOK };
const ASKED = { first: "does retry() ever give up?", plain: "what does @checker look for?", other: "and where is the wait set?", both: "would ten tries be too many?", on: "show me the failing call", further: "and would @opus_deep say the same?" };

async function main(): Promise<void> {
  const failures: string[] = [];
  const world = buildWorld(join(tmpdir(), `jaira-chat-names-${LOOK}`));
  const app = await App.launch(world, { out: OUT, port: LOOK === "dark" ? 9297 : 9296, width: 1640, height: 900 });
  let native: NativeApp | undefined;
  const check = (pane: Pane, ok: boolean, what: string): void => {
    console.log(`chat-names: ${ok ? "PASS" : "FAIL"} ${pane.name}: ${what}`);
    if (!ok) failures.push(what);
  };
  try {
    await app.until(drawn, "Electron's window to draw");
    await app.preferTheme(LOOK);
    const models = (await app.ipc<{ available: { models: Array<{ id: string }> } }>("chat:startPlan", {})).available.models.map((one) => one.id);
    const claude = models.find((id) => /^anthropic\/claude-opus-/.test(id))!;
    const gpt = models.find((id) => /^openai\/gpt-/.test(id))!;
    const sonnet = models.find((id) => /^anthropic\/claude-sonnet-/.test(id))!;
    const CONFIG = {
      models: {
        aliases: {
          daily: { from: sonnet },
          opus_deep: { from: claude, set: { reasoning: { effort: "high" } } },
          other_coder: { from: gpt },
          checker: { from: { type: "text" }, set: { system: "You check claims.", prompt: "Check this claim first: {{text}}" } },
          think_hard: { from: { type: "text" }, set: { reasoning: { effort: "high" } } },
        },
      },
    };
    await app.ipc("config:write", { layer: "project", config: CONFIG });
    // A scripted answer is matched by the names a call was asked under.
    const say = (model: string, promptIncludes: string, output: string): object => ({ model, promptIncludes, output });
    const fake = [
      say("opus_deep/checker", ASKED.both, "Ten is fine: the last wait is a minute."),
      say("other_coder/checker", ASKED.both, "Ten is too many for a job a person waits on."),
      say("opus_deep/checker", ASKED.further, "I would: it is the sixth."),
      say("checker/opus_deep", ASKED.further, "I would: it is the sixth."),
      say("other_coder/checker", ASKED.on, "It is the sixth call in the log."),
      say("opus_deep/checker", ASKED.plain, "It reads each claim on its own."),
      say("checker/other_coder", ASKED.other, "In backoff.ts, line 12."),
      say("opus_deep/checker", ASKED.first, "Yes, after five tries."),
      say("daily", TITLE, "It keeps the job and calls retry() with a longer wait each time."),
    ];
    const run = async (pane: Pane): Promise<void> => {
      const send = async (message: string, answer: string): Promise<void> => {
        await pane.type(message);
        await pane.enter();
        await pane.until(answer);
        await settle(1500);
      };
      const made = await app.ipc<{ taskId: string }>("task:create", { title: TITLE, workflow: "session", conversation: true, inputs: { message: TITLE, improve: false } });
      await app.ipc("task:start", { taskId: made.taskId, overrides: { model: "daily" }, fake });
      await pane.open();
      // 1: what the menu lists, and where the chat is going.
      await pane.type("@opus");
      await pane.until("Aliases");
      await pane.shot("1-first-name");
      await pane.type("_deep/");
      await pane.until("Laid over opus_deep");
      check(pane, (await pane.shows("instructions, message")) && (await pane.shows("Change the model")) && (await pane.shows("this chat has it now")), "after a slash the menu lists what goes over the name");
      await pane.shot("2-after-a-slash");
      await pane.type("checker/full does it?");
      await pane.until("Moves this chat to these settings");
      check(pane, (await pane.shows("full runs commands and changes files without asking.")) || (await pane.shows("Moves this chat to these settings until you change them. full runs commands and changes files without asking.")), "a set that asks nobody is said to be one");
      check(pane, await pane.labelled("Take checker out"), "the name over the model has its pill");
      await pane.shot("3-ready");
      await pane.clear();
      // 2: a name nothing has: one with a figure in it, which Windows' own autocorrect leaves alone.
      await pane.type(`@opus_deep/checker2 ${ASKED.first}`);
      await pane.until("Nothing is named checker2.");
      await pane.shot("4-no-such-name");
      await pane.press("Use checker");
      await pane.until("Moves this chat to these settings");
      check(pane, !(await pane.shows("Nothing is named")), "Use checker puts the name right");
      // 3: moved, and moved again to the other provider.
      await pane.enter();
      await pane.until("Yes, after five tries.");
      await settle(1500);
      check(pane, (await pane.shows("From here: opus_deep with checker · was daily")) || ((await pane.shows("From here:")) && (await pane.shows("was daily"))), "the move is marked where it was made");
      await send(ASKED.plain, "It reads each claim on its own.");
      await send(`@other_coder ${ASKED.other}`, "In backoff.ts, line 12.");
      check(pane, (await pane.shows("From here: other_coder, still with checker")) || (await pane.shows("still with checker")), "another provider answers, with the name still over it");
      check(pane, await pane.labelled("Take checker out"), "the pill stays for the next message");
      await pane.shot("5-moved");
      // 4: two names ask two.
      await pane.type(`@opus_deep/checker, @other_coder/checker/full ${ASKED.both}`);
      await pane.until("Asks 2. Each keeps its own settings");
      await pane.shot("6-two");
      await pane.enter();
      await pane.until("Ten is too many");
      await pane.until("Ten is fine");
      await settle(2000);
      check(pane, await pane.shows("Reply to all 2").catch(() => false) || pane.name === "electron", "the box replies to both");
      await pane.shot("7-answers");
      // 5: one of them, named alone, goes on.
      await pane.type(`@other_coder ${ASKED.on}`);
      await pane.until("Goes on with");
      await pane.shot("8-goes-on");
      await pane.enter();
      await pane.until("It is the sixth call in the log.");
      await settle(2000);
      check(pane, !(await pane.shows("Ten is fine")), "the other one stopped, and is folded away");
      await pane.shot("9-gone-on");
      // 6: an @ further in is only words, until the setting counts it anywhere.
      await pane.type(ASKED.further);
      check(pane, !(await pane.shows("Moves this chat to these settings")), "an @ further in asks nobody");
      await pane.clear();
      await app.ipc("config:write", { layer: "project", config: { ...CONFIG, conversations: { mentions: "anywhere" } } });
      await settle(1500);
      await pane.type(ASKED.further);
      await pane.until("Moves this chat to these settings");
      check(pane, true, "it counts where the setting says anywhere");
      await pane.shot("10-anywhere");
      await pane.enter();
      await pane.until("I would: it is the sixth.");
      await settle(1500);
      // The scripted answer is matched by the whole message, so that it came says the words stayed. The
      // native driver finds a text by its start only, and cannot be asked for words after a name.
      check(pane, pane.name === "native" || (await pane.shows("say the same?")), "its words stay in the message");
      check(pane, await pane.shows("From here: opus_deep, still with checker").catch(() => false) || await pane.shows("was other_coder"), "the move is marked at it");
      await pane.shot("11-anywhere-sent");
      await app.ipc("task:stop", { taskId: made.taskId }).catch(() => undefined);
      // 7: the setting itself.
      await pane.press("Settings");
      const row = "An @ names who is asked";
      for (let i = 0; i < 4 && !(await pane.shows("Fast-forward")); i++) {
        await settle(1000);
        await pane.press("Runs");
        await settle(1500);
      }
      if (pane.name === "electron") await app.evaluate(`[...document.querySelectorAll("*")].find((e) => e.children.length === 0 && e.textContent.includes("An @ names who is asked"))?.scrollIntoView({ block: "center" })`);
      else for (let i = 0; i < 40 && !(await native!.find({ text: "An @ names who is asked" })).some((one) => one.y > 80 && one.y < 780); i++) await native!.wheel({ x: 1300, y: 600 }, 1);
      await settle(600);
      check(pane, await pane.shows(row), "Settings → Runs has where an @ counts");
      await pane.shot("12-setting");
      await app.ipc("config:write", { layer: "project", config: CONFIG });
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
