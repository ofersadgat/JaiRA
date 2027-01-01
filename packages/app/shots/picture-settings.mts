/**
 * What makes a picture, in Settings → Models (decision 0041 §9): the two families that ship, an alias's
 * image form, and OpenAI's row in Sources. Nothing is asked of a provider. Electron's window, and with
 * `--native` JaiRA for Windows.
 *
 *   npx tsx packages/app/shots/picture-settings.mts [--native] [--dark]
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { App } from "./driver.mjs";
import { NativeApp } from "./nativeDriver.mjs";
import { SCENES, drawn, says, settle } from "./parityWorld.mjs";
import { buildWorld } from "./world.mjs";

const OUT = join(import.meta.dirname, "out", "picture-settings");
const LOOK = process.argv.includes("--dark") ? "dark" : "light";

async function main(): Promise<void> {
  process.env["OPENROUTER_API_KEY"] = "not-a-key";
  delete process.env["OPENAI_API_KEY"];
  const world = buildWorld(join(tmpdir(), `jaira-picture-settings-${LOOK}`));
  const app = await App.launch(world, { out: OUT, port: 9301, width: 1400, height: 1000 });
  let native: NativeApp | undefined;
  const failures: string[] = [];
  const check = (ok: boolean, what: string): void => {
    console.log(`picture-settings: ${ok ? "PASS" : "FAIL"} ${what}`);
    if (!ok) failures.push(what);
  };
  const press = (text: string): Promise<unknown> =>
    app.evaluate(`(() => {
      const el = [...document.querySelectorAll("*")].find((e) => e.children.length === 0 && e.textContent.trim() === ${JSON.stringify(text)} && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().x > 320);
      if (!el) throw new Error("nothing says " + ${JSON.stringify(text)});
      el.scrollIntoView({ block: "center" });
      el.click();
    })()`);
  try {
    await app.until(drawn, "Electron's window to draw");
    await app.preferTheme(LOOK);
    await app.ipc("config:write", { layer: "project", config: { models: { aliases: { poster: { from: "openrouter/google/gemini-3-pro-image", set: { aspectRatio: "16:9" } } } } } });
    await (SCENES.find((one) => one.name === "settings-models")!.reach as (app: App) => Promise<void>)(app);
    await app.until(says("Families"), "the families");
    await settle(1500);
    if (!process.argv.includes("--native")) {
      const shot = (name: string): Promise<void> => app.shot(`${name}-${LOOK}-electron`, undefined, false);
      await press("image");
      await settle(1200);
      check(await app.evaluate<boolean>(says("gemini-nano-banana-3")), "the image family says what it asks");
      await shot("1-family");
      await press("image");
      await press("poster");
      await settle(1500);
      check(await app.evaluate<boolean>(says("16:9")), "the alias's shape is in its form");
      await shot("2-alias");
      await app.evaluate(`[...document.querySelectorAll("*")].filter((e) => e.children.length === 0 && e.textContent.trim() === "OpenAI" && e.getBoundingClientRect().width > 0).at(-1)?.scrollIntoView({ block: "center" })`);
      await settle(600);
      check(await app.evaluate<boolean>(says("OpenAI")), "OpenAI is among the sources");
      await shot("3-sources");
      await app.evaluate(`[...document.querySelectorAll("button, [role=button], a")].find((e) => e.textContent.trim() === "Add a key")?.click()`);
      await settle(900);
      await shot("4-openai-key");
    } else {
      native = await NativeApp.launch(world, { out: OUT, width: 1400, height: 1400 });
      await native.says("Settings", 90);
      await native.press({ text: "Settings" });
      await native.press({ text: "Models" });
      await native.says("Families");
      await native.press({ text: "image", nth: 0 });
      await native.until(async () => (await native!.words()).includes("gemini-nano-banana-3"), "what the image family asks");
      check(true, "native: the image family says what it asks");
      await native.press({ text: "image", nth: 0 });
      await native.press({ text: "poster", nth: 0 });
      await settle(1500);
      check((await native.words()).includes("16:9"), "native: the alias's shape is in its form");
      check((await native.words()).includes("OpenAI"), "native: OpenAI is among the sources");
      await native.shot(`2-alias-${LOOK}-native`);
    }
  } catch (error) {
    await app.shot("failed-electron", undefined, false).catch(() => undefined);
    if (native !== undefined) console.log(`the window says: ${await native.words().catch(String)}`);
    throw error;
  } finally {
    native?.close();
    await app.close();
  }
  if (failures.length > 0) process.exitCode = 1;
}

await main();
