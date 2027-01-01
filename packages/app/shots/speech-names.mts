/**
 * Speech by name (decision 0041, step 11) in Electron's window and in JaiRA for Windows, on one scratch home whose
 * settings still say one server for each task: they are moved, reading aloud and dictation answer as before, a
 * voice is changed in Models → Library, and a family reads short words and long ones in two voices of one server.
 * The models are empty files and the server is a stand-in (`speech-standin.mjs`), so nothing is downloaded.
 *
 *   npx tsx packages/app/shots/speech-names.mts [--electron | --native] [--dark]
 *
 * Pictures are `<step>-<look>-electron` and `<step>-<look>-native`.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { App } from "./driver.mjs";
import { NativeApp } from "./nativeDriver.mjs";
import { SCENES, seed, drawn, says, settle } from "./parityWorld.mjs";
import { buildWorld } from "./world.mjs";

const RIG = "speech-names";
const OUT = join(import.meta.dirname, "out", RIG);
const LOOK = process.argv.includes("--dark") ? "dark" : "light";
const KOKORO = "Kokoro 82M (q8_0)";

type Models = { speech?: Record<string, unknown>; aliases?: Record<string, { from?: string; set?: { voice?: string; speed?: number } }>; families?: Record<string, { type: string; lines: unknown[] }> };
type Asked = { pid: number; input?: string; voice?: string; speed?: number; heard?: number };

async function main(): Promise<void> {
  const world = buildWorld(join(tmpdir(), `jaira-${RIG}-${LOOK}`));
  mkdirSync(world.home, { recursive: true });
  const hub = join(world.home, "..", "hf");
  const log = join(world.home, "..", "standin.jsonl");
  process.env["HF_HOME"] = hub;
  process.env["SPEECH_STANDIN_LOG"] = log;
  const snapshot = join(hub, "hub", "models--audio-cpp--audio.cpp-gguf", "snapshots", "s1");
  const kokoro = join(snapshot, "Kokoro-82M-GGUF", "kokoro-82m-q8_0.gguf");
  const moonshine = join(snapshot, "Moonshine-Streaming-GGUF", "moonshine-streaming-tiny-q8_0.gguf");
  for (const file of [kokoro, moonshine]) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "GGUF");
  }
  const shared = join(world.home, "settings.json");
  const failures: string[] = [];
  const check = (ok: boolean, what: string): void => {
    console.log(`${RIG}: ${ok ? "PASS" : "FAIL"} ${what}`);
    if (!ok) failures.push(what);
  };
  await seed(world, OUT, 9304);

  // As it was written before: one server for each task, the voice on the server.
  const server = (task: "tts" | "asr", entry: string, model: string, port: number, more: object): object => ({
    kind: "audiocpp",
    model,
    entry,
    baseURL: `http://127.0.0.1:${port}`,
    modelId: "was",
    serve: { command: process.execPath, args: [join(import.meta.dirname, "speech-standin.mjs"), "--config", join(world.home, "..", `${task}.json`)], config: { models: [{ name: entry, task }] } },
    ...more,
  });
  const doc = existsSync(shared) ? (JSON.parse(readFileSync(shared, "utf8")) as { models?: Record<string, unknown> }) : {};
  const { speech: _speech, aliases: _aliases, families: _families, ...others } = doc.models ?? {};
  const old = { speak: server("tts", "audiocpp:Kokoro-82M-GGUF:q8_0", kokoro, 50411, { voice: "am_adam" }), transcribe: server("asr", "audiocpp:Moonshine-Streaming-GGUF:tiny-q8_0", moonshine, 50412, {}) };
  writeFileSync(shared, JSON.stringify({ ...doc, models: { ...others, speech: old } }));
  rmSync(join(world.home, "settings.before-names.json"), { force: true });
  writeFileSync(log, "");
  const kept = (): Models => (JSON.parse(readFileSync(shared, "utf8")) as { models?: Models }).models ?? {};
  const asked = (): Asked[] => readFileSync(log, "utf8").trim().split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as Asked);

  const app = await App.launch(world, { out: OUT, port: 9303, width: 1400, height: 1000 });
  let native: NativeApp | undefined;
  const invoke = <T,>(channel: string, request?: unknown): Promise<T> => app.evaluate<T>(`window.jaira.invoke(${JSON.stringify(channel)}, ${JSON.stringify(request ?? null)} ?? undefined)`);
  const speak = async (text: string): Promise<Asked | undefined> => {
    await invoke("speech:speak", { text });
    return asked().at(-1);
  };
  /** The engine of this machine is written in as a voice is chosen; it can't serve an empty file, so the stand-in again. */
  const standIn = async (): Promise<void> => {
    const config = JSON.parse(readFileSync(shared, "utf8")) as { models: Models };
    config.models.speech = { ...config.models.speech, "kokoro-82m": old.speak };
    await invoke("config:write", { layer: "base", config });
    await settle(1000);
  };
  /** Two voices by how much there is to read: what a person writes under Families. */
  const ruled = async (): Promise<void> => {
    const config = JSON.parse(readFileSync(shared, "utf8")) as { models: Models };
    config.models.aliases = { ...config.models.aliases, reader: { from: "narrator", set: { voice: "bf_emma", speed: 1.2 } } };
    config.models.families = { ...config.models.families, speak: { type: "speak", lines: [{ when: { tokens: { over: 50 } }, then: "reader" }, { then: "narrator" }] } };
    await invoke("config:write", { layer: "base", config });
  };
  try {
    await app.until(drawn, "Electron's window to draw");
    await app.preferTheme(LOOK);
    check(JSON.stringify(Object.keys(kept().speech ?? {})) === JSON.stringify(["moonshine-streaming-tiny", "kokoro-82m"]), `the two servers go by their models' names (${Object.keys(kept().speech ?? {}).join(", ")})`);
    check(kept().aliases?.["narrator"]?.set?.voice === "am_adam" && kept().families?.["transcribe"]?.lines.length === 1, "the voice is an alias's, and each task has its family");
    check(existsSync(join(world.home, "settings.before-names.json")), "what was said before is kept beside the file");
    if (!process.argv.includes("--native")) {
      await app.navigate(await app.evaluate<string>("location.href"));
      await app.until(drawn, "the window in its look");
      const shot = (name: string): Promise<void> => app.shot(`${name}-${LOOK}-electron`, undefined, false);
      const on = (body: string): Promise<unknown> => app.evaluate(`(() => { const seen = (e) => e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().x > 320; const go = (e, what) => { if (!e) throw new Error("nothing: " + what); e.scrollIntoView({ block: "center" }); return e; }; ${body} })()`);
      const press = (text: string, last = false): Promise<unknown> => on(`go([...document.querySelectorAll("*")].filter((e) => e.children.length === 0 && e.textContent.trim() === ${JSON.stringify(text)} && seen(e)).at(${last ? -1 : 0}), ${JSON.stringify(text)}).click()`);
      const label = (text: string): Promise<unknown> => on(`go([...document.querySelectorAll("[aria-label]")].find((e) => e.getAttribute("aria-label").startsWith(${JSON.stringify(text)}) && seen(e)), ${JSON.stringify(text)}).click()`);
      const look = (text: string): Promise<unknown> => on(`go([...document.querySelectorAll("*")].find((e) => e.children.length === 0 && e.textContent.trim() === ${JSON.stringify(text)} && seen(e)), ${JSON.stringify(text)})`);
      const scene = (name: string): Promise<void> => (SCENES.find((one) => one.name === name)!.reach as (app: App) => Promise<void>)(app);

      check((await speak("Hello."))?.voice === "am_adam", "reading aloud answers as before the move");
      const wav = await app.evaluate<string>(`(() => { const b = new Uint8Array(44 + 3200); const v = new DataView(b.buffer); const s = (t, a) => [...t].forEach((c, i) => b[a + i] = c.charCodeAt(0)); s("RIFF", 0); v.setUint32(4, 3236, true); s("WAVEfmt ", 8); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); s("data", 36); v.setUint32(40, 3200, true); return btoa(String.fromCharCode(...b)); })()`);
      check((await invoke<{ text: string }>("speech:transcribe", { wav })).text === "hello from the stand-in", "dictation answers as before the move");
      await scene("chat");
      await settle(2500);
      await shot("0-chat-box");
      check(await app.evaluate<boolean>(`[...document.querySelectorAll("[aria-label]")].some((e) => /dictat/i.test(e.getAttribute("aria-label")))`), "the chat box offers dictation");

      await scene("settings-models");
      await app.until(says(KOKORO), "the speech models here", 90);
      await look(KOKORO);
      await settle(800);
      await press(KOKORO);
      await settle(800);
      await shot("1-library-model");
      check(await app.evaluate<boolean>(says("narrator")), "its alias is under it");
      await label(`The voice ${KOKORO}`);
      await settle(600);
      await shot("2-voices");
      await press("bf_emma", true);
      await settle(2000);
      check(kept().aliases?.["narrator"]?.set?.voice === "bf_emma", `a voice chosen in the library is the alias's (${JSON.stringify(kept().aliases?.["narrator"])})`);
      await standIn();
      const before = asked().length;
      await press("Read it");
      await settle(2500);
      check(asked().length === before + 1 && asked().at(-1)?.voice === "bf_emma", "Hear it reads in that voice");
      await shot("3-heard");
      await label(`The voice ${KOKORO}`);
      await settle(400);
      await press("am_adam", true);
      await settle(1500);
      await standIn();

      await ruled();
      await settle(2500);
      const [short, long] = [await speak("A short one."), await speak("A page with a good deal more to say. ".repeat(12))];
      check(short?.voice === "am_adam" && long?.voice === "bf_emma" && long.speed === 1.2, `the family reads short words and long ones in two voices (${short?.voice}, ${long?.voice})`);
      check(short?.pid === long?.pid, "by one server");
      await shot("4-ruled-model");
      await look("speak");
      await press("speak");
      await settle(800);
      await shot("5-family");
      await press("speak");
      await look("reader");
      await press("reader");
      await settle(800);
      await shot("6-alias");
      check(!(await app.evaluate<boolean>(says("audio.cpp · Q8_0"))), "a speech model is listed once");
      await press("Moonshine tiny (q8_0)");
      await settle(600);
      await shot("7-dictation");
      await label("stop dictation with");
      await settle(2000);
      check(kept().families?.["transcribe"] === undefined && kept().speech?.["moonshine-streaming-tiny"] !== undefined, "Stop takes the family out and leaves the model");
      check(!(await invoke<{ transcribe: boolean }>("speech:offer")).transcribe, "dictation is offered no more");
    }
    if (!process.argv.includes("--electron")) {
      const n = (native = await NativeApp.launch(world, { out: OUT, width: 1400, height: 1000 }));
      const shot = (name: string): Promise<void> => n.shot(`${name}-${LOOK}-native`);
      type What = { text: string } | { label: string; starts: true };
      const reach = async (what: What): Promise<void> => {
        for (let i = 0; i < 90; i++) {
          const at = (await n.find(what)).find((one) => one.x > 320);
          if (at !== undefined && at.y > 80 && at.y < 780) break;
          await n.wheel({ x: 1200, y: 600 }, at === undefined ? (i < 45 ? 3 : -3) : at.y >= 780 ? 1 : -1);
        }
        await settle(500);
      };
      const press = async (what: What): Promise<void> => {
        await reach(what);
        await n.press({ ...what, ...((await n.find(what))[0]!.x > 320 ? {} : { nth: -1 }) });
        await settle(600);
      };
      await n.says("All tasks", 60);
      await n.press({ text: "Settings" });
      await settle(1500);
      for (let i = 0; i < 4 && !(await n.shows("Families")); i++) {
        await n.press({ text: "Models" });
        await settle(2000);
      }
      await n.says("Families", 60);
      await settle(5000);
      await press({ text: KOKORO });
      await settle(600);
      await shot("1-library-model");
      check((await n.find({ text: "narrator" })).length > 0, "its alias is under it");
      await press({ label: `The voice ${KOKORO}`, starts: true });
      await shot("2-voices");
      await n.type("bf_emma");
      await settle(500);
      await n.press({ text: "bf_emma", nth: -1 } as never);
      await settle(2500);
      check(kept().aliases?.["narrator"]?.set?.voice === "bf_emma", `a voice chosen in the library is the alias's (${JSON.stringify(kept().aliases?.["narrator"])})`);
      await shot("3-chosen");
      await ruled();
      await settle(2500);
      await shot("4-ruled-model");
      await press({ text: "speak" });
      await shot("5-family");
      await press({ text: "speak" });
      await press({ text: "reader" });
      await shot("6-alias");
      await press({ label: "stop dictation with", starts: true }).catch(async () => {
        await press({ text: "Moonshine tiny (q8_0)" });
        await press({ label: "stop dictation with", starts: true });
      });
      await settle(2000);
      check(kept().families?.["transcribe"] === undefined, "Stop takes the family out");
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
