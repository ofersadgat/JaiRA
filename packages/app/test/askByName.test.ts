/**
 * A chat message that starts with @s (decision 0041 §6), through the real service: its names become the
 * conversation's settings, several ask several, and one of several named alone goes on.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initProject } from "@jaira/persistence";
import { askedNow, type ChatSettings } from "@jaira/shared";
import { eventually, shippedLayer, testHome } from "@jaira/testing";
import { AppService } from "@jaira/service";
import { CHAT_SESSION } from "../src/renderer/chatWorkflow";

const RULES = [{ promptIncludes: "", output: "answered" }];
const ALIASES = {
  one: { from: "openrouter/one/first" },
  two: { from: "openrouter/two/second", set: { reasoning: { effort: "high" } } },
  checker: { from: { type: "text" }, set: { system: "You check.", prompt: "Check: {{text}}" } },
  careful: { from: { type: "text" }, set: { permissions: "read-only" } },
};

let dir: string;
let service: AppService;

beforeEach(async () => {
  shippedLayer();
  dir = mkdtempSync(join(tmpdir(), "jaira-named-"));
  initProject(dir, testHome());
  service = new AppService({ baseDir: testHome(), publish: () => undefined });
  await service.open(dir);
  service.writeConfig({ layer: "project", config: { models: { aliases: ALIASES } } } as never);
});
afterEach(async () => {
  await service.close();
  rmSync(dir, { recursive: true, force: true });
});

const parked = (taskId: string): boolean =>
  (service as unknown as { session(): { hub: { list(): Array<{ component: string; taskId?: string }> } } }).session().hub.list().some((r) => r.component === "input" && r.taskId === taskId);
const turns = (taskId: string) => service.chatThread({ taskId })?.session.turns ?? [];
const settingsOf = (taskId: string): ChatSettings => service.taskDetail(taskId).chatSettings ?? {};
const settled = (taskId: string, count: number): Promise<void> => eventually(() => turns(taskId).length >= count && parked(taskId), `${count} turns`, 20_000);

async function started(message: string, overrides?: ChatSettings): Promise<string> {
  const { taskId } = service.createTask({ title: "A chat", workflow: CHAT_SESSION, inputs: { message, improve: false }, conversation: true });
  await service.placeAndStart({ taskId, project: dir, fake: RULES as never, ...(overrides !== undefined ? { overrides } : {}) });
  await settled(taskId, 2);
  return taskId;
}
const say = (taskId: string, message: string) => service.sendChatMessage({ taskId, instanceId: "", message });
const layers = (id: string) => ({ layers: [`$/permission-sets/${id}`] });

describe("a message that starts with an @", { timeout: 60_000 }, () => {
  it("moves the conversation, from its first message on, and is kept as it was typed", async () => {
    const taskId = await started("@one/checker is it?");
    expect(settingsOf(taskId)).toMatchObject({ model: "one/checker" });
    expect(turns(taskId)[0]).toMatchObject({ role: "user", text: "@one/checker is it?" });
    await say(taskId, "@two and this?");
    await settled(taskId, 4);
    expect(settingsOf(taskId)).toMatchObject({ model: "checker/two" });
    await say(taskId, "and with no name");
    await settled(taskId, 6);
    expect(settingsOf(taskId)).toMatchObject({ model: "checker/two" });
  });

  it("brings its permission set with it", async () => {
    const taskId = await started("hello", { model: "one" });
    await say(taskId, "@careful look");
    await settled(taskId, 4);
    expect(settingsOf(taskId)).toMatchObject({ model: "one/careful", permissionSet: layers("read-only") });
  });

  it("asks several, each under its own settings, and goes on with one named alone", async () => {
    const taskId = await started("hello", { model: "one" });
    await say(taskId, "@one @two/full is it?");
    await settled(taskId, 4);
    const [copy] = askedNow(service.taskDetail(taskId).asked);
    expect(copy).toMatchObject({ model: "two", permissions: "full" });
    await settled(copy!.task, 4);
    expect(settingsOf(copy!.task)).toMatchObject({ model: "two", permissionSet: layers("full") });
    expect(settingsOf(taskId)).not.toHaveProperty("permissionSet");

    const sent = await say(taskId, "@two go on");
    expect(sent).toMatchObject({ goesOn: copy!.task });
    await settled(copy!.task, 6);
    expect(askedNow(service.taskDetail(copy!.task).asked)).toEqual([]);
    expect(turns(taskId)).toHaveLength(4);
  });

  it("counts one further in only where the setting says anywhere", async () => {
    const taskId = await started("is @two right?", { model: "one" });
    expect(settingsOf(taskId)).toMatchObject({ model: "one" });
    await say(taskId, "would @two say so?");
    await settled(taskId, 4);
    expect(settingsOf(taskId)).toMatchObject({ model: "one" });
    service.writeConfig({ layer: "project", config: { models: { aliases: ALIASES }, conversations: { mentions: "anywhere" } } } as never);
    await say(taskId, "would @two say so?");
    await settled(taskId, 6);
    expect(settingsOf(taskId)).toMatchObject({ model: "two" });
    expect(turns(taskId)[4]).toMatchObject({ role: "user", text: "would @two say so?" });
    expect(settingsOf(await started("is @one/checker right?"))).toMatchObject({ model: "one/checker" });
  });

  it("is refused where it says nothing but names, and is plain words where it is no name", async () => {
    const taskId = await started("hello", { model: "one" });
    await expect(say(taskId, "@two")).rejects.toThrow("write something after the names");
    await say(taskId, "@chekcer is it?");
    await settled(taskId, 4);
    expect(settingsOf(taskId)).toMatchObject({ model: "one" });
  });
});

describe("before it is sent", () => {
  const ask = (message: string, overrides?: ChatSettings) => service.chatAsked({ message, project: dir, stateId: CHAT_SESSION, ...(overrides !== undefined ? { overrides } : {}) });
  it("the composer is told where it goes", () => {
    const view = ask("@two/checker ", { model: "one" });
    expect(view).toMatchObject({ settings: { model: "two/checker" }, says: ["model", "reasoning", "system", "prompt"], line: "Moves this chat to these settings until you change them." });
    expect(view?.plan?.effective).toMatchObject({ reasoning: "high", names: { "two/checker": { model: "openrouter/two/second", route: "openrouter", over: ["checker"] } } });
  });
  it("what each of several comes to", () => {
    expect(ask("@one @two/checker ")?.plan?.effective.names).toMatchObject({ one: { route: "openrouter" }, "two/checker": { model: "openrouter/two/second" } });
  });
  it("and what it may do without asking", () => {
    expect(ask("@full ")?.warns).toContain("full runs commands and changes files without asking.");
    expect(ask("@careful ")?.warns).toBeUndefined();
    expect(ask("@one @two/full ")).toMatchObject({ line: "Asks 2. Each keeps its own settings, and both work in this chat's folder.", warns: expect.stringContaining("full runs") });
  });
  it("and which goes on", () => {
    expect(ask("@two ", { model: "one", also: [{ id: "b", model: "two" }] })).toMatchObject({ settings: { model: "two" }, line: "Goes on with two. one stops, and its answers stay here to read." });
  });
  it("and every name there is", () => {
    const names = service.chatNames({ project: dir });
    expect(names.now["two"]).toMatchObject({ effort: "high" });
    expect(names.permissionSets).toContain("full");
    expect(names.loose).toContain("full");
    expect(names.loose).not.toContain("ask-first");
    expect(ask("@nobody ")).toBeNull();
  });
});
