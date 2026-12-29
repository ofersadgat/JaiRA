/**
 * A canvas open in the main view while its conversation is still filling it in (2026-12-29: "the entire
 * canvas reloads and you lose your position/zoom"). The model is a script on this machine, reached as the
 * `local` route: it publishes through the real `show_artifact`, one version each time the rig lets it go
 * on, so nothing is spent. A `local` run keeps its calls to itself until it ends, where an agent's stream
 * tells each as it lands: the rig tells the window of each publish the way that stream does (`session:turn`,
 * `saysPublishes`), and everything after that is the app's own. Passes when, with the canvas zoomed and panned by the person:
 *   - an artboard added leaves the view where it is and the first artboard's frame the same frame, not
 *     loaded again, and the new artboard draws;
 *   - an artboard changed is drawn with its new text in the frame it has;
 *   - an artboard whose imported card changed is loaded again, alone;
 *   - versions published in quick succession leave the editor open, and the view where it is;
 *   - the person's own move of an artboard is kept, and the next version taken after it;
 *   - the tabs beside Artifact are JSON and Source, and each has every artboard, not the first alone.
 *
 *   npm run app:build
 *   npx tsx packages/app/shots/canvas-keeps-place.mts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { DESIGN_TYPE_URL } from "@jaira/runtime";
import { PUSH_CHANNEL } from "@jaira/shared";
import { App } from "./driver.mjs";
import { drawn, says, settle } from "./parityWorld.mjs";
import { buildWorld } from "./world.mjs";

const TITLE = "Fill in a canvas";
const OUT = join(import.meta.dirname, "out", "canvas-keeps-place");
const FULL = Object.fromEntries(["read_file", "glob", "grep", "edit", "write_file", "show_artifact", "shell", "web_fetch", "web_search", "other"].map((line) => [line, "allow"]));

const artboard = (words: string, colour: string, extra = ""): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${words}</title><script src="./support.js"></script></head><body>
<x-dc><div style="width: 400px; height: 300px; box-sizing: border-box; padding: 32px; background: ${colour}; font: 28px sans-serif"><p>${words}</p>${extra}</div></x-dc>
<script type="text/x-dc" data-dc-script>class Component extends DCLogic { renderVals() { return {}; } }</script></body></html>`;
const index = (...files: string[]): string => JSON.stringify({ v: 3, title: "Filling", boards: Object.fromEntries(files.map((f, i) => [f, { x: i * 480, y: 0, w: 400, h: 300, title: f.replace(".dc.html", "") }])), order: files, notes: {} });
const IMPORT = `<dc-import name="Card" hint-size="200,60"></dc-import>`;

/** What the model publishes, one version after another; `null` waits for the rig to let it go on. A run takes eight calls at most. */
const STEPS: Array<Record<string, string> | null> = [
  null,
  { "project/canvas.json": index("One.dc.html", "Two.dc.html"), "project/One.dc.html": artboard("One, first", "#fde3c8"), "project/Card.dc.html": artboard("card, first", "#ffffff"), "project/Two.dc.html": artboard("Two", "#d8e6fb", IMPORT) },
  null,
  { "project/canvas.json": index("One.dc.html", "Two.dc.html", "Three.dc.html"), "project/Three.dc.html": artboard("Three", "#d9f0d3") },
  null,
  { "project/One.dc.html": artboard("One, second", "#fbd9d6"), "project/Card.dc.html": artboard("card, second", "#ffffff") },
  null,
  { "project/canvas.json": index("One.dc.html", "Two.dc.html", "Three.dc.html", "Four.dc.html"), "project/Four.dc.html": artboard("Four", "#e6dcf8") },
  { "project/canvas.json": index("One.dc.html", "Two.dc.html", "Three.dc.html", "Four.dc.html", "Five.dc.html"), "project/Five.dc.html": artboard("Five", "#d2efec"), "project/One.dc.html": artboard("One, third", "#fde3c8") },
  null,
  { "project/Three.dc.html": artboard("Three, second", "#d9f0d3") },
];

/** The scripted model: an OpenAI-shaped chat server whose every answer is the next publish. */
async function scriptedModel(): Promise<{ baseURL: string; goOn: () => void; close: () => void }> {
  let at = 0;
  let made = false;
  let release: (() => void) | null = null;
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString()));
    req.on("end", () => {
      void (async () => {
        if (!(req.url ?? "").includes("chat/completions")) {
          res.setHeader("content-type", "application/json").end(JSON.stringify({ object: "list", data: [{ id: "script", object: "model" }] }));
          return;
        }
        const asked = JSON.parse(body) as { stream?: boolean; messages: Array<{ role: string }>; tools?: Array<{ function: { name: string } }> };
        const tool = asked.tools?.find((t) => t.function.name.endsWith("show_artifact"))?.function.name;
        let args: unknown = null;
        if (tool !== undefined && !made) {
          made = true;
          args = { type_url: DESIGN_TYPE_URL, title: "Filling" };
        } else if (tool !== undefined) {
          while (STEPS[at] === null) {
            at++;
            await new Promise<void>((resolve) => (release = resolve));
          }
          const files = STEPS[at++];
          const url = /artifact:\/\/[A-Za-z0-9_-]+\/@[A-Za-z0-9_-]+/.exec(body)?.[0];
          if (files !== undefined && files !== null) args = { url, files: Object.fromEntries(Object.entries(files).map(([p, content]) => [p, { content }])) };
        }
        const call = args === null ? undefined : [{ index: 0, id: `call_${String(at)}`, type: "function", function: { name: tool, arguments: JSON.stringify(args) } }];
        const finish = call === undefined ? "stop" : "tool_calls";
        const message = { role: "assistant", content: call === undefined ? "Done." : null, ...(call !== undefined ? { tool_calls: call } : {}) };
        const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };
        const head = { id: `c${String(at)}`, created: 1, model: "script" };
        if (asked.stream !== true) {
          res.setHeader("content-type", "application/json").end(JSON.stringify({ ...head, object: "chat.completion", choices: [{ index: 0, message, finish_reason: finish }], usage }));
          return;
        }
        res.setHeader("content-type", "text/event-stream");
        res.write(`data: ${JSON.stringify({ ...head, object: "chat.completion.chunk", choices: [{ index: 0, delta: message, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ ...head, object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: finish }], usage })}\n\n`);
        res.end("data: [DONE]\n\n");
      })();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return {
    baseURL: `http://127.0.0.1:${String(port)}/v1`,
    goOn: () => {
      if (release === null) throw new Error("the model is not waiting");
      const go = release;
      release = null;
      go();
    },
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

interface Seen {
  editors: number;
  view: string;
  frames: Record<string, { mark: number; src: string; x: number }>;
}

async function main(): Promise<void> {
  const model = await scriptedModel();
  const world = buildWorld(join(import.meta.dirname, ".world-canvas-keeps-place"));
  mkdirSync(world.home, { recursive: true });
  writeFileSync(join(world.home, "settings.json"), JSON.stringify({ models: { routes: { local: { baseURL: model.baseURL } } } }, null, 2));
  const app = await App.launch(world, { out: OUT, port: 9287, mainInspect: 9288 });
  const failures: string[] = [];
  const check = (ok: boolean, what: string): void => {
    console.log(`canvas-keeps-place: ${ok ? "PASS" : "FAIL"} ${what}`);
    if (!ok) failures.push(what);
  };
  try {
    await app.until(drawn, "the window to draw");
    await app.resize(1400, 980);
    const made = await app.ipc<{ taskId: string }>("task:create", { title: TITLE, workflow: "session", conversation: true, inputs: { message: "Fill in a canvas." } });
    await app.ipc("task:start", { taskId: made.taskId, overrides: { model: "local/script", permissionSet: FULL } });
    const latest = async (): Promise<{ id: string; version: number } | undefined> => (await app.ipc<Array<{ id: string; version: number }>>("artifact:published", { taskId: made.taskId }))[0];
    /** Every version the model published so far, said to the window as an agent's stream would have said it. */
    let turn = 0;
    const saysPublishes = async (upTo = Infinity): Promise<void> => {
      const canvas = (await app.ipc<Array<Record<string, unknown>>>("artifact:published", { taskId: made.taskId }))[0]!;
      const versions = await app.ipc<Array<{ version: number; author: string }>>("artifact:versions", { taskId: made.taskId, artifact: canvas["id"] });
      const entries = versions
        .filter((v) => v.author === "model" && v.version <= upTo)
        .flatMap((v) => {
          const id = `call_v${String(v.version)}`;
          const result = JSON.stringify({ answer: "Published.", artifact: { url: canvas["url"], version: v.version, kind: "canvas", entry: "project/canvas.json", title: "Filling" } });
          return [
            { kind: "message", role: "assistant", content: { role: "assistant", content: [{ type: "tool_use", id, name: "mcp__jaira__show_artifact", input: { url: canvas["url"], files: {} } }] } },
            { kind: "message", role: "user", content: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text: result }] }] } },
          ];
        });
      turn++;
      const pushes = entries.map((entry, n) => ({ type: "session:turn", taskId: made.taskId, sessionId: "rig", seq: turn, n: n + 1, entry }));
      await app.evaluateMain(9288, `(() => { const { BrowserWindow } = require("electron"); for (const m of ${JSON.stringify(pushes)}) for (const w of BrowserWindow.getAllWindows()) w.webContents.send(${JSON.stringify(PUSH_CHANNEL)}, m); return true; })()`);
    };
    /** Wait for the canvas to reach a version, and for the window to have drawn it. */
    const reaches = async (version: number, told = version): Promise<void> => {
      for (let i = 0; ((await latest())?.version ?? 0) < version; i++) {
        if (i > 150) throw new Error(`the canvas never reached v${String(version)}: ${JSON.stringify(await latest())} ${await app.evaluate<string>("document.body.innerText.slice(-1500)")}`);
        await settle(200);
      }
      await saysPublishes(told);
      await settle(1500);
    };
    await app.until(says(TITLE), "the conversation to be listed", 200);
    await app.clickText("Chat");
    const row = await app.evaluate<{ x: number; y: number }>(`(() => { const r = document.querySelector('[data-drag-task="${made.taskId}"] button').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await app.clickAt(row.x, row.y);
    // The conversation is on screen before the first artboards are published: it draws the calls as they come.
    await reaches(1);
    model.goOn();
    await reaches(2);
    await app.until(`!!document.querySelector('[aria-label="Open in the main view"]')`, "the canvas's card", 25);
    await app.evaluate(`(() => { const all = [...document.querySelectorAll('[aria-label="Open in the main view"]')]; all[all.length - 1].click(); return true; })()`);
    await settle(2500);

    // The editor filling the main view: the largest one drawn.
    const EDITOR = `[...document.querySelectorAll('[data-island="canvasEditor"]')].sort((a, b) => b.getBoundingClientRect().height - a.getBoundingClientRect().height)[0]`;
    const look = (): Promise<Seen> =>
      app.evaluate<Seen>(`(() => { const e = ${EDITOR}; window.__marks ??= 0; const frames = {}; for (const f of e?.querySelectorAll("iframe") ?? []) { f.__mark ??= ++window.__marks; frames[f.title] = { mark: f.__mark, src: f.src, x: Math.round(f.getBoundingClientRect().left) }; } const layer = e?.querySelector("[data-canvas-ground]")?.nextElementSibling; return { editors: e ? 1 : 0, view: layer?.style.transform ?? "", frames }; })()`);
    /** The words an artboard's runtime has in its source now: what it draws. */
    const words = (title: string): Promise<string> =>
      app.evaluate<string>(`new Promise((resolve) => { const f = [...${EDITOR}.querySelectorAll("iframe")].find((x) => x.title === ${JSON.stringify(title)}); const hear = (e) => { if (e.source !== f?.contentWindow || e.data?.req !== "rig") return; removeEventListener("message", hear); resolve(e.data.elements.map((x) => x.text).filter(Boolean).join("|")); }; addEventListener("message", hear); f?.contentWindow.postMessage({ type: "dc:measure", req: "rig" }, "*"); setTimeout(() => resolve("(no answer)"), 3000); })`);
    const opened = await look();
    check(opened.editors === 1 && Object.keys(opened.frames).join() === "One,Two", `the canvas opens in its editor (${JSON.stringify(opened)})`);

    // The person zooms in on the first artboard, and pans.
    const at = await app.evaluate<{ x: number; y: number }>(`(() => { const r = [...${EDITOR}.querySelectorAll("iframe")][0].getBoundingClientRect(); return { x: r.left + 60, y: r.top + 60 }; })()`);
    await app.wheel(at, -300, true);
    await settle(300);
    await app.wheel(at, 70);
    await settle(600);
    const zoomed = await look();
    check(zoomed.view !== opened.view, `the person's zoom and pan (${opened.view} -> ${zoomed.view})`);
    await app.shot("1-zoomed");

    model.goOn();
    await reaches(3);
    const added = await look();
    check(added.view === zoomed.view, `an artboard added: the view stays (${added.view})`);
    check(added.frames["One"]?.mark === zoomed.frames["One"]?.mark && added.frames["One"]?.src === zoomed.frames["One"]?.src, "an artboard added: the first one's frame is the same, not loaded again");
    check((await words("Three")) === "Three", `an artboard added: it draws (${await words("Three")})`);
    await app.shot("2-added");

    model.goOn();
    await reaches(4);
    const changed = await look();
    check(changed.view === zoomed.view && changed.frames["One"]?.mark === zoomed.frames["One"]?.mark, "an artboard changed: the view and its frame stay");
    check((await words("One")) === "One, second", `an artboard changed: its new text is drawn (${await words("One")})`);
    await app.shot("3-changed");

    check(changed.frames["Two"]?.src !== added.frames["Two"]?.src, "a card changed: the artboard that imports it is loaded again");

    // Told of the first while the store already has both: the version list is ahead of the conversation.
    model.goOn();
    await reaches(6, 5);
    const ahead = await look();
    check(ahead.editors === 1 && ahead.view === zoomed.view && ahead.frames["One"]?.mark === zoomed.frames["One"]?.mark, "the store ahead of the conversation: the editor stays, and the view");
    await reaches(6);
    const quick = await look();
    check(quick.editors === 1 && quick.view === zoomed.view, `two versions at once: the editor and the view stay (${quick.view})`);
    check(quick.frames["One"]?.mark === zoomed.frames["One"]?.mark && (await words("One")) === "One, third", `two versions at once: the last is drawn (${await words("One")}; ${Object.keys(quick.frames).join()})`);
    check(Object.keys(quick.frames).length === 5, "two versions at once: every artboard is there");

    // The person drags the first artboard by its name, and the model publishes after it.
    const label = await app.evaluate<{ x: number; y: number }>(`(() => { const r = [...${EDITOR}.querySelectorAll("iframe")][0].parentElement.firstElementChild.getBoundingClientRect(); return { x: r.left + 15, y: r.top + r.height / 2 }; })()`);
    await app.drag(label, { x: label.x + 40, y: label.y + 30 });
    await reaches(7);
    const dragged = await look();
    check(dragged.frames["One"]!.x - quick.frames["One"]!.x > 20, "the person's move of an artboard shows");
    model.goOn();
    await reaches(8);
    const after = await look();
    check(after.view === dragged.view && after.frames["One"]?.x === dragged.frames["One"]?.x, "a version after the person's save: their move and the view stay");
    check((await words("Three")) === "Three, second", `a version after the person's save: it is drawn (${await words("Three")})`);
    await app.shot("4-after");

    // The canvas's other views (2026-12-29: "different views of the canvas itself, not an item in the canvas").
    const TABS = `[...document.querySelectorAll('[aria-label="How to show this"]')].sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)[0]`;
    const press = async (tab: string): Promise<string> => {
      const at = await app.evaluate<{ x: number; y: number }>(`(() => { const r = [...${TABS}.querySelectorAll("button, [role='button']")].find((b) => b.textContent === ${JSON.stringify(tab)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await app.clickAt(at.x, at.y);
      await settle(800);
      return app.evaluate<string>(`${TABS}.parentElement.parentElement.innerText`);
    };
    const tabs = await app.evaluate<string[]>(`[...${TABS}.querySelectorAll("[aria-pressed]")].map((b) => b.textContent)`);
    check(tabs.join() === "Artifact,JSON,Source", `the canvas's views (${tabs.join()})`);
    const FILES = ["canvas.json", "One.dc.html", "Two.dc.html", "Three.dc.html", "Four.dc.html", "Five.dc.html", "Card.dc.html"].map((f) => `project/${f}`);
    const source = await press("Source");
    check(FILES.every((f) => source.includes(`──── ${f} ────`)), `Source has every file (${FILES.filter((f) => !source.includes(`──── ${f} ────`)).join() || "all"})`);
    await app.shot("5-source");
    const json = await press("JSON");
    check(FILES.every((f) => json.includes(`"${f}"`)), `JSON has every file (${FILES.filter((f) => !json.includes(`"${f}"`)).join() || "all"})`);
    await app.shot("6-json");
    await press("Artifact");
    await settle(1500);
    check(Object.keys((await look()).frames).length === 5, "back on Artifact, the canvas is there");
    if (failures.length > 0) throw new Error(`${String(failures.length)} failed`);
    console.log("canvas-keeps-place: passed");
  } catch (e) {
    await app.shot("failed").catch(() => undefined);
    throw e;
  } finally {
    await app.close();
    model.close();
  }
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
