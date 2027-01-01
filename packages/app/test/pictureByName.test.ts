/**
 * A chat message answered with a picture (decision 0041 §9), through the real service and a stand-in for the
 * provider: what is sent, what the conversation and its record hold, and what stays as it was.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initProject } from "@jaira/persistence";
import { splitPictures, withAttached, type ChatSettings } from "@jaira/shared";
import { eventually, shippedLayer, testHome } from "@jaira/testing";
import { AppService } from "@jaira/service";
import { CHAT_SESSION } from "../src/renderer/chatWorkflow";
// @ts-expect-error a plain script, shared with the shots
import { drawn, standIn } from "../shots/picture-standin.mjs";

const IMAGE = "openrouter/google/gemini-3-pro-image";
const SEES = "openrouter/openai/gpt-5-mini";
const ALIASES = {
  chatty: { from: SEES },
  blind: { from: "openrouter/openai/gpt-oss-120b" },
  cover: { from: { workflow: "art/cover" }, type: "image", output: ".outputs.cover" },
};
const FAMILIES = {
  image: { type: "image", lines: [{ then: IMAGE }] },
  image_edit: { type: "image_edit", lines: [{ then: IMAGE }] },
};
const picture = { type: "string", contentMediaType: "image/*" };
const COVER = { inputs: { request: { schema: { type: "string" } } }, outputs: { cover: { schema: picture } }, operation: { kind: "prompt", prompt: "a cover for {{.inputs.request}}" } };

let dir: string;
let service: AppService;
let server: { url: string; close: () => Promise<void> };
let asked: Array<{ path: string; body: Record<string, any> }>;

beforeEach(async () => {
  shippedLayer();
  asked = [];
  server = await standIn({ asked: (what: (typeof asked)[number]) => asked.push(what) });
  dir = mkdtempSync(join(tmpdir(), "jaira-picture-"));
  initProject(dir, testHome());
  mkdirSync(join(dir, ".jaira", "workflows", "art"), { recursive: true });
  writeFileSync(join(dir, ".jaira", "workflows", "art", "cover.json"), JSON.stringify(COVER));
  process.env["OPENROUTER_API_KEY"] = "not-a-key";
  service = new AppService({ baseDir: testHome(), publish: () => undefined });
  await service.open(dir);
  service.writeConfig({ layer: "project", config: { models: { aliases: ALIASES, families: FAMILIES, routes: { openrouter: { baseURL: server.url } } } } } as never);
});
afterEach(async () => {
  await service.close();
  await server.close();
  rmSync(dir, { recursive: true, force: true });
});

const parked = (taskId: string): boolean =>
  (service as unknown as { session(): { hub: { list(): Array<{ component: string; taskId?: string }> } } }).session().hub.list().some((r) => r.component === "input" && r.taskId === taskId);
const turns = (taskId: string) => service.chatThread({ taskId })?.session.turns ?? [];
const settled = (taskId: string, count: number): Promise<void> => eventually(() => turns(taskId).length >= count && parked(taskId), `${count} turns: ${JSON.stringify(turns(taskId).map((t) => t.text))}`, 20_000);
const images = () => asked.filter((one) => one.path.endsWith("/images"));

async function started(message: string, overrides?: ChatSettings): Promise<string> {
  const { taskId } = service.createTask({ title: "A chat", workflow: CHAT_SESSION, inputs: { message, improve: false }, conversation: true });
  await service.placeAndStart({ taskId, project: dir, ...(overrides !== undefined ? { overrides } : {}) });
  await settled(taskId, 2);
  return taskId;
}
const say = (taskId: string, message: string) => service.sendChatMessage({ taskId, instanceId: "", message });
const attached = () => service.keepPicture({ name: "my photo.png", data: drawn(64, 48).toString("base64") });

describe("a message answered with a picture", { timeout: 60_000 }, () => {
  it("is asked alone, kept as a file, and leaves the chat on its own model", async () => {
    const taskId = await started("hello", { model: "chatty" });
    await say(taskId, "@image a red fox in snow");
    await settled(taskId, 4);
    expect(images()).toHaveLength(1);
    expect(images()[0]!.body).toMatchObject({ model: "google/gemini-3-pro-image", prompt: "a red fox in snow" });
    expect(turns(taskId)[2]).toMatchObject({ role: "user", text: "@image a red fox in snow" });
    const { text, pictures } = splitPictures(turns(taskId)[3]!.text!);
    expect(text).toBe("");
    expect(service.chatThread({ taskId })).toMatchObject({ made: [{ turn: 3, model: IMAGE, costUsd: 0.039 }], costUsd: expect.closeTo(0.0392, 6) });
    expect(pictures).toMatchObject([{ name: "a-red-fox-in-snow.png" }]);
    expect(existsSync(pictures[0]!.path)).toBe(true);
    expect(service.readPicture({ path: pictures[0]!.path })).toMatchObject({ mediaType: "image/png" });
    expect(service.taskDetail(taskId).chatSettings).toMatchObject({ model: "chatty" });
    await say(taskId, "thanks");
    await settled(taskId, 6);
    // The chat's model is told there is a picture, and is not given it.
    const last = JSON.stringify(asked.at(-1)!.body);
    expect(asked.at(-1)!.body["model"]).toBe("openai/gpt-5-mini");
    expect(last).toContain("a-red-fox-in-snow.png");
    expect(last).not.toContain("image_url");
  });

  it("changes the chat's last picture when none goes with it, and the message's own when one does", async () => {
    const taskId = await started("@image a red fox", { model: "chatty" });
    const fox = splitPictures(turns(taskId)[1]!.text!).pictures[0]!;
    await say(taskId, "@image_edit make it night");
    await settled(taskId, 4);
    const sent = (at: number): string => JSON.stringify(images()[at]!.body);
    expect(sent(1)).toContain(readFileSync(fox.path).toString("base64"));
    const own = attached();
    await say(taskId, withAttached("@image_edit make it night", [{ name: own.name, picture: own.path }]));
    await settled(taskId, 6);
    expect(sent(2)).toContain(readFileSync(own.path).toString("base64"));
    expect(images()[2]!.body["prompt"]).toBe("make it night");
  });

  it("says what is missing where there is no picture to change, and the chat goes on", async () => {
    const taskId = await started("hello", { model: "chatty" });
    await say(taskId, "@image_edit make it night");
    await eventually(() => parked(taskId) && JSON.stringify(service.chatThread({ taskId })).includes("there is none to change"), "said", 20_000);
    expect(images()).toHaveLength(0);
  });

  it("says a provider's refusal in its words", async () => {
    const taskId = await started("hello", { model: "chatty" });
    await say(taskId, "@image something forbidden");
    await eventually(() => parked(taskId) && JSON.stringify(service.chatThread({ taskId })).includes("refused by the provider's safety system"), "said", 20_000);
    expect(images()).toHaveLength(1);
  });

  it("is given to a model that sees when it is attached or named, whatever the chat asks", async () => {
    const own = attached();
    const taskId = await started(withAttached("what is this?", [{ name: own.name, picture: own.path }]), { model: "chatty" });
    expect(turns(taskId)[1]!.text).toContain("I can see the picture");
    await say(taskId, "and now?");
    await settled(taskId, 4);
    expect(turns(taskId)[3]!.text).toBe("That is done.");
    await say(taskId, `look at @${own.name.replaceAll(" ", " ")} again`);
    await settled(taskId, 6);
    expect(turns(taskId)[5]!.text).toContain("I can see the picture");
  });

  it("fails the message where the model can't see it", async () => {
    const own = attached();
    const { taskId } = service.createTask({ title: "A chat", workflow: CHAT_SESSION, inputs: { message: withAttached("what is this?", [{ name: own.name, picture: own.path }]), improve: false }, conversation: true });
    await service.placeAndStart({ taskId, project: dir, overrides: { model: "blind" } });
    await eventually(() => parked(taskId) && JSON.stringify(service.chatThread({ taskId })).includes("can't see pictures"), "said", 20_000);
    expect(asked).toHaveLength(0);
  });

  it("sends no file that is not kept here", async () => {
    const taskId = await started("hello", { model: "chatty" });
    const elsewhere = join(dir, "secret.png");
    writeFileSync(elsewhere, drawn(8, 8));
    await expect(say(taskId, withAttached("look", [{ name: "secret.png", picture: elsewhere }]))).rejects.toThrow("Attach it again");
    expect(() => service.readPicture({ path: elsewhere })).toThrow();
    expect(() => service.keepPicture({ name: "notes.png", data: Buffer.from("words").toString("base64") })).toThrow("not a picture");
  });

  it("is made by the workflow that ships for it, as an agent starts it", async () => {
    const { taskId } = service.createTask({ title: "A hero", workflow: "picture", inputs: { request: "a trail at first light" } });
    await service.placeAndStart({ taskId, project: dir });
    await eventually(() => service.listTasks(dir).some((task) => task.taskId === taskId && task.status === "completed"), "the picture", 20_000);
    expect(images().map((one) => one.body["prompt"])).toEqual(["a trail at first light"]);
    const made = /[^"]+a-trail-at-first-light\.png/.exec(JSON.stringify(service.taskDetail(taskId)).replaceAll("\\\\", "/"))?.[0];
    expect(made !== undefined && existsSync(made)).toBe(true);
  });

  it("is what a workflow came to, and the next edit starts from it", async () => {
    const taskId = await started("hello", { model: "chatty" });
    await say(taskId, "@cover the phone view");
    await eventually(() => service.listTasks(dir).some((task) => task.workflow === "art/cover" && task.status === "completed"), "the cover", 20_000);
    expect(images()).toHaveLength(1);
    const view = service.chatAsked({ message: "@image_edit ", taskId, project: dir });
    expect(view?.picture).toMatchObject({ needed: true, from: [{ name: expect.stringContaining("a-cover-for-the-phone") }] });
    await say(taskId, "@image_edit make it night");
    await settled(taskId, 4);
    expect(JSON.stringify(images()[1]!.body)).toContain(readFileSync(view!.picture!.from[0]!.path).toString("base64"));
  });
});

describe("before it is sent", () => {
  const ask = (message: string) => service.chatAsked({ message, project: dir, stateId: CHAT_SESSION, overrides: { model: "chatty" } });
  it("the composer is told what makes it, what it needs, and that the chat stays", () => {
    expect(ask("@image ")).toMatchObject({ settings: { model: "chatty" }, says: [], line: "Answers this message with a picture by google/gemini-3-pro-image. The chat stays on chatty.", picture: { from: [], needed: false } });
    expect(ask("@image_edit ")).toMatchObject({ picture: { from: [], needed: true } });
    expect(ask("@image @chatty ")?.refused).toContain("is asked by itself");
    const names = service.chatNames({ project: dir });
    expect(names.other).not.toContain("image");
    expect(names.now["image"]).toEqual({ over: [], model: "openrouter/google/gemini-3-pro-image", route: "openrouter" });
    expect(names.now["image_edit"]?.refused).toBeUndefined();
  });
});
