/**
 * Schedules, webhooks and a sleeping run (decision 0038), in the real window with a real engine — and,
 * with `--native`, in JaiRA for Windows beside it (what that needs: `nativeDriver.mts`).
 *
 *   npm --workspace @jaira/app run build
 *   npx tsx packages/app/shots/time-and-webhooks.mts [--native]
 *
 *   1-automations   Settings › project → Tools → Automations: a line for each, the webhook's with its address
 *   1b-webhook      …scrolled to the webhook's address
 *   2-asleep        a workflow script in `sleep("2 days")`: until when, over its composer
 *   native-1, -2    the same two, in JaiRA for Windows
 *
 * The address shown is then sent to over HTTP, and its line has to run. Fails on any check. Pictures land
 * in `shots/out/time-and-webhooks/`.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { automationStateOf, type EventsNotice, type WebhookAddress } from "@jaira/shared";
import { App } from "./driver.mjs";
import { NativeApp } from "./nativeDriver.mjs";
import { clickFirst, clickTitled, drawn, settle } from "./parityWorld.mjs";
import { buildWorld } from "./world.mjs";

const OUT = join(import.meta.dirname, "out", "time-and-webhooks");
// Not in the checkout: Metro watches it, and would hold folders the engine renames.
const WORLD = join(tmpdir(), "jaira-time-and-webhooks");
const NATIVE = process.argv.includes("--native");

let failed = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed += 1;
};
const write = (file: string, text: string): void => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, "utf8");
};

const LINES: ReadonlyArray<readonly [name: string, when: string]> = [
  ["mornings", "on_event('schedule.due', { at: ['09:00', '17:30'], days: 'mon-fri' })"],
  ["hourly", "on_event('schedule.due', { every: '1h' })"],
  ["deployed", "on_event('webhook.received', { hook: 'deploys' })"],
];

const NAP = `export const meta = { name: "Nap" };

export default async function nap() {
  await sleep("2 days");
  return { rested: true };
}
`;

/** Bring the leaf that says `words` (or a box holding it) to the middle of the page. */
const bring = (app: App, words: string): Promise<boolean> =>
  app.evaluate<boolean>(`(() => {
    const el = [...document.querySelectorAll("*")].find((e) => (e.tagName === "INPUT" ? e.value : e.children.length === 0 ? e.textContent : null) === ${JSON.stringify(words)} && e.getBoundingClientRect().left > 330);
    el?.scrollIntoView({ block: "center" });
    return el !== undefined;
  })()`);

async function main(): Promise<void> {
  const world = buildWorld(WORLD);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: world.project, stdio: "ignore" });
  const workflows = join(world.project, ".jaira", "workflows");
  write(
    join(workflows, "system", "events.json"),
    JSON.stringify({
      $ref: "$SYSTEM/workflows/system/events",
      transitions: LINES.map(([name, when]) => ({ name, when, to: name, inputs: { event: ".event" } })),
      children: Object.fromEntries(LINES.map(([name]) => [name, { async: true }])),
    }),
  );
  for (const [name] of LINES) write(join(workflows, "system", "events", `${name}.json`), JSON.stringify(automationStateOf(name, [{ kind: "notify", text: `${name} ran` }])));
  write(join(workflows, "nap.ts"), NAP);

  const app = await App.launch(world, { out: OUT, port: 9297 });
  let native: NativeApp | undefined;
  // Beside the first window's checks: Metro takes its time over the page it serves.
  const opening = NATIVE ? NativeApp.launch(world, { out: OUT }) : undefined;
  opening?.then((it) => (native = it), () => undefined);
  try {
    await app.until(drawn, "the window to draw");
    await app.resize(1300, 950);
    await app.clickText("Settings");
    await settle(800);
    await clickFirst(app, "Tools");
    await settle(1500);
    await clickTitled(app, ["Shared: every project, every machine, everyone"]).catch(() => undefined);
    await clickTitled(app, ["Narrow these settings"]);
    await app.evaluate(`[...document.querySelectorAll('[role=menuitem], [role=menuitemradio]')].find((e) => (e.textContent ?? '').trim().startsWith('project'))?.click()`);
    await settle(1500);
    await app.until(`[...document.querySelectorAll("input")].some((e) => e.value === "deployed")`, "the automations to be read", 160);
    await bring(app, "hourly");
    await app.until(`/\\/hook\\/[^/]+\\/deploys\\//.test(document.body.textContent ?? "")`, "the webhook's address", 80);
    await settle(600);
    await bring(app, "hourly");
    await app.shot("1-automations", undefined, false);
    await bring(app, "deployed ran");
    await settle(400);
    await app.shot("1b-webhook", undefined, false);
    const said = await app.evaluate<string>("document.body.textContent ?? ''");
    check(said.includes("Its address on this machine:"), "the webhook's line says where it is reached");
    check(!/Never reached|Not reached when|switched off/.test(said), "no line is flagged: two schedules do not stand in each other's way, and neither has a switch");

    const at = await app.ipc<WebhookAddress>("events:webhook", { project: world.project, hook: "deploys" });
    check(at.local !== undefined && said.includes(at.local), "the address drawn is the engine's");
    const post = (): Promise<number> => fetch(at.local!, { method: "POST", headers: { "content-type": "application/json" }, body: '{"env":"live"}' }).then((r) => r.status);
    let status = 0;
    for (let i = 0; i < 40 && status !== 202; i += 1) {
      status = await post();
      if (status !== 202) await settle(250);
    }
    check(status === 202, `a request there is taken (${status})`);
    let ran = false;
    for (let i = 0; i < 60 && !ran; i += 1) {
      ran = (await app.ipc<EventsNotice[]>("notices:list", undefined)).some((n) => n.text === "deployed ran");
      if (!ran) await settle(250);
    }
    check(ran, "its line ran");

    // The world's own script, on the world's own home: approved as a person would before its first run.
    await app.ipc("functions:approve", { project: world.project, files: [join(workflows, "nap.ts")] });
    const { taskId } = await app.ipc<{ taskId: string }>("task:create", { project: world.project, title: "Take a nap", workflow: "nap" });
    await app.ipc("task:start", { project: world.project, taskId });
    await settle(1500);
    await clickFirst(app, "All tasks");
    await settle(1500);
    await clickFirst(app, "Take a nap");
    await app.until(`(document.body.textContent ?? "").includes("Asleep until")`, "the run to say it is asleep", 60).catch((e: Error) => console.log(`  ${e.message}`));
    await settle(500);
    await app.shot("2-asleep", undefined, false);
    check((await app.evaluate<string>("document.body.textContent ?? ''")).includes("Asleep until"), "the sleeping run says until when");

    if (NATIVE) {
      native = await opening!;
      await native.resize(1300, 950);
      await native.says("Take a nap", 90);
      await native.press({ text: "All tasks" });
      await settle(1500);
      // By the card's own select: a card that can be lifted does not take this script's press.
      const asleep = async (): Promise<boolean> => (await native!.find({ text: "Asleep until", starts: true })).length > 0;
      await native.evaluate(`(function () {
        var hook = globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__, card = null;
        hook.renderers.forEach(function (_, id) { hook.getFiberRoots(id).forEach(function (root) {
          var stack = [root.current];
          while (stack.length) {
            var f = stack.pop(), p = f.memoizedProps;
            if (f.sibling) stack.push(f.sibling);
            if (f.child) stack.push(f.child);
            if (!card && p && typeof p.onSelect === "function" && p.card && p.card.title === "Take a nap") card = p;
          }
        }); });
        card.onSelect(undefined);
      })()`);
      await native.until(asleep, "native: the run to say it is asleep", 8).catch((e: Error) => console.log(`  ${e.message}`));
      await native.shot("native-2-asleep");
      check((await native.find({ text: "Asleep until", starts: true })).length > 0, "native: the sleeping run says until when");
      await native.press({ text: "Settings" });
      await native.press({ text: "Tools" });
      // The page of permission sets is long: finding anything on it takes seconds.
      const toAutomations = async (): Promise<void> => {
        for (let i = 0; i < 3; i += 1) if (await native!.press({ text: "Automations" }).then(() => true, () => false)) return;
      };
      await toAutomations();
      await settle(1500);
      // On Shared until it is narrowed, and the page stays.
      await native.press({ label: "Narrow these settings", starts: true });
      await settle(500);
      await native.press({ text: "project" });
      await settle(4000);
      // The page grew as it was drawn: to the section again.
      await toAutomations();
      await settle(1500);
      await native.shot("native-1-automations");
      const address = async (): Promise<boolean> => (await native!.find({ text: "http://127.0.0.1:", starts: true })).length > 0;
      for (let i = 0; i < 8 && !(await address()); i += 1) await native.wheel({ x: 800, y: 500 }, 3);
      await native.wheel({ x: 800, y: 500 }, 2);
      await settle(500);
      await native.shot("native-1b-webhook");
      check((await native.find({ text: "http://127.0.0.1:", starts: true })).length > 0, "native: the webhook's line says where it is reached");
      const complaints = native.complaints.filter((each) => !each.includes("ForgeRow"));
      check(complaints.length === 0, `native: the window complained of nothing (${complaints.slice(0, 3).join(" | ")})`);
    }
  } catch (e) {
    await native?.shot("native-failed").catch(() => undefined);
    throw e;
  } finally {
    native?.close();
    await app.close();
  }
  process.exitCode = failed > 0 ? 1 : 0;
}

await main();
