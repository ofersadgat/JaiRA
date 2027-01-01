/**
 * A chat message that names a workflow (decision 0041 §7), through the real service: the workflow is started
 * as the conversation's own, no model is asked, and the next reply is told what it came to.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initProject } from "@jaira/persistence";
import { withoutNamedRuns, type ChatSettings, type TaskSummary } from "@jaira/shared";
import { eventually, shippedLayer, testHome } from "@jaira/testing";
import { AppService } from "@jaira/service";
import { CHAT_SESSION } from "../src/renderer/chatWorkflow";

const text = { type: "string" };
const NOTES = {
  inputs: { request: { schema: text }, since: { schema: text, default: "the last tag" }, audience: { schema: { type: "string", enum: ["users", "developers"] } } },
  outputs: { notes: { schema: text }, version: { schema: { type: "number" } } },
  operation: { kind: "prompt", prompt: "WRITE NOTES on {{.inputs.request}} since {{.inputs.since}} for {{.inputs.audience}}" },
};
const BROKEN = { inputs: { request: { schema: text } }, outputs: { notes: { schema: text } }, operation: { kind: "prompt", prompt: "BREAK on {{.inputs.request}}" } };
const COVER = { inputs: { request: { schema: text } }, outputs: { decision: { schema: text } }, operation: { kind: "function", function: "choose_option", args: { prompt: "Which cover?", options: ["left", "right"] } } };
const ALIASES = {
  one: { from: "openrouter/one/first" },
  release_notes: { from: { workflow: "release/notes" }, type: "text", inputs: { request: { from: "text" }, audience: { value: "users" } }, output: ".outputs.notes" },
  held: { from: { type: "text" }, set: { permissions: "read-only" } },
};
const FAMILIES = { writer: { type: "text", lines: [{ then: "release_notes" }] } };
const RULES = [
  { promptIncludes: "WRITE NOTES", output: { notes: "Phones show in the side panel.", version: 3 } },
  { promptIncludes: "BREAK", error: "it broke" },
  { promptIncludes: "", output: "answered" },
];

let dir: string;
let service: AppService;

beforeEach(async () => {
  shippedLayer();
  dir = mkdtempSync(join(tmpdir(), "jaira-runnamed-"));
  initProject(dir, testHome());
  mkdirSync(join(dir, ".jaira", "workflows", "release"), { recursive: true });
  writeFileSync(join(dir, ".jaira", "workflows", "release", "notes.json"), JSON.stringify(NOTES));
  writeFileSync(join(dir, ".jaira", "workflows", "release", "broken.json"), JSON.stringify(BROKEN));
  writeFileSync(join(dir, ".jaira", "workflows", "release", "cover.json"), JSON.stringify(COVER));
  service = new AppService({ baseDir: testHome(), publish: () => undefined });
  await service.open(dir);
  service.writeConfig({ layer: "project", config: { models: { aliases: ALIASES, families: FAMILIES } } } as never);
});
afterEach(async () => {
  await service.close();
  rmSync(dir, { recursive: true, force: true });
});

const parked = (taskId: string): boolean =>
  (service as unknown as { session(): { hub: { list(): Array<{ component: string; taskId?: string }> } } }).session().hub.list().some((r) => r.component === "input" && r.taskId === taskId);
const asking = () => service.pendingInteractions().filter((one) => one.component === "choose_option");
const turns = (taskId: string) => service.chatThread({ taskId })?.session.turns ?? [];
const settled = (taskId: string, count: number): Promise<void> => eventually(() => turns(taskId).length >= count && parked(taskId), `${count} turns`, 20_000);
const runs = (workflow: string): TaskSummary[] => service.listTasks(dir).filter((task) => task.workflow === workflow);
const ended = (workflow: string, status: string, count = 1): Promise<void> => eventually(() => runs(workflow).filter((task) => task.status === status).length >= count, `${workflow} ${status}`, 20_000);

async function start(message: string, overrides?: ChatSettings): Promise<string> {
  const { taskId } = service.createTask({ title: "A chat", workflow: CHAT_SESSION, inputs: { message, improve: false }, conversation: true });
  await service.placeAndStart({ taskId, project: dir, fake: RULES as never, ...(overrides !== undefined ? { overrides } : {}) });
  return taskId;
}
const say = (taskId: string, message: string, overrides?: ChatSettings) => service.sendChatMessage({ taskId, instanceId: "", message, ...(overrides !== undefined ? { overrides } : {}) });

describe("a message that names a workflow", { timeout: 60_000 }, () => {
  it("starts it under the conversation, asks no model, and the next reply is told what it answered", async () => {
    const taskId = await start("hello", { model: "one" });
    await settled(taskId, 2);
    await say(taskId, "@release_notes the phone view");
    await ended("release/notes", "completed");
    const [run] = runs("release/notes");
    const detail = service.taskDetail(run!.taskId);
    expect(detail.inputs).toMatchObject({ request: "the phone view", audience: "users" });
    expect(detail.origin).toMatchObject({ kind: "started", taskId });
    expect(turns(taskId)).toHaveLength(2);
    await eventually(() => parked(taskId), "waiting again", 10_000);
    expect(service.taskDetail(taskId).chatSettings).toEqual({ model: "one" });

    await say(taskId, "and for iOS?");
    await settled(taskId, 4);
    const told = turns(taskId)[2]!.text!;
    expect(withoutNamedRuns(told)).toEqual({ said: "and for iOS?", told: ["release/notes"] });
    expect(told).toContain('started by my message "@release_notes the phone view": Phones show in the side panel.');
    // Told once.
    await say(taskId, "thanks");
    await settled(taskId, 6);
    expect(turns(taskId)[4]!.text).toBe("thanks");
  });

  it("may be the first message of a conversation", async () => {
    const taskId = await start("@release_notes the phone view", { model: "one" });
    await ended("release/notes", "completed");
    await eventually(() => parked(taskId), "waiting", 10_000);
    expect(turns(taskId)).toHaveLength(0);
    await say(taskId, "what did it say?");
    await settled(taskId, 2);
    expect(turns(taskId)[0]!.text).toContain("Phones show in the side panel.");
  });

  it("named by its own id, needs what its inputs do, and takes it from the box", async () => {
    const taskId = await start("hello");
    await settled(taskId, 2);
    await expect(say(taskId, "@release/notes the phone view")).rejects.toThrow("release/notes also needs audience");
    await say(taskId, "@release/notes the phone view", { run: { workflow: "release/notes", inputs: { audience: "developers" } } });
    await ended("release/notes", "completed");
    expect(service.taskDetail(runs("release/notes")[0]!.taskId).inputs).toMatchObject({ request: "the phone view", audience: "developers" });
    expect(service.taskDetail(taskId).chatSettings?.run).toBeUndefined();
  });

  it("that fails says so, to the next reply too", async () => {
    const taskId = await start("hello");
    await settled(taskId, 2);
    await say(taskId, "@release/broken the phone view");
    await ended("release/broken", "failed");
    await eventually(() => parked(taskId), "waiting again", 10_000);
    await say(taskId, "what happened?");
    await settled(taskId, 4);
    expect(turns(taskId)[2]!.text).toMatch(/The workflow release\/broken \(task \S+\) failed, started by my message .*it broke/s);
  });

  it("that is stopped and then finished is told of each time, and once", async () => {
    const taskId = await start("hello");
    await settled(taskId, 2);
    await say(taskId, "@release/cover the phone view");
    await eventually(() => asking().length === 1, "its question", 20_000);
    const run = runs("release/cover")[0]!.taskId;
    await say(taskId, "how is it going?");
    await settled(taskId, 4);
    expect(turns(taskId)[2]!.text).toContain(`The workflow release/cover (task ${run}) is still running`);
    service.cancelTask(run, dir);
    await ended("release/cover", "canceled");
    await say(taskId, "and now?");
    await settled(taskId, 6);
    expect(turns(taskId)[4]!.text).toContain("was stopped");
    await service.resumeTask({ taskId: run, project: dir });
    await eventually(() => asking().length === 1, "its question again", 20_000);
    await service.submitInteraction(asking()[0]!.requestId, { decision: "left" });
    await ended("release/cover", "completed");
    await say(taskId, "and then?");
    await settled(taskId, 8);
    expect(turns(taskId)[6]!.text).toMatch(/has finished, started by my message .*left/s);
    await say(taskId, "thanks");
    await settled(taskId, 10);
    expect(turns(taskId)[8]!.text).toBe("thanks");
  });

  it("is what a family may come to: the conversation goes on asking the family", async () => {
    const taskId = await start("hello", { model: "one" });
    await settled(taskId, 2);
    await say(taskId, "@writer the phone view");
    await ended("release/notes", "completed");
    await eventually(() => parked(taskId), "waiting again", 10_000);
    expect(service.taskDetail(taskId).chatSettings).toMatchObject({ model: "writer" });
    await say(taskId, "and iOS");
    await ended("release/notes", "completed", 2);
    expect(turns(taskId)).toHaveLength(2);
  });

  it("is asked by itself, and holds to no permission set", async () => {
    const taskId = await start("hello", { model: "one" });
    await settled(taskId, 2);
    await expect(say(taskId, "@one @release_notes x")).rejects.toThrow("take the other names out");
    await expect(say(taskId, "@release_notes/held x")).rejects.toThrow("its own steps say that");
  });
});

describe("before it is sent", () => {
  const ask = (message: string, overrides: ChatSettings = {}) => service.chatAsked({ message, project: dir, stateId: CHAT_SESSION, overrides });
  it("the composer is told what starts, and what it still needs", () => {
    expect(ask("@release_notes ", { model: "one" })).toMatchObject({ settings: { model: "one" }, line: "Starts release/notes in this chat. The chat stays on one.", run: { workflow: "release/notes" } });
    const open = ask("@release/notes ")!.run!.inputs.filter((input) => input.required && input.from === undefined);
    expect(open.map((input) => input.name)).toEqual(["audience"]);
    expect(ask("@release/notes ")!.run!.inputs.find((input) => input.name === "since")!.schema).toMatchObject({ default: "the last tag" });
    expect(ask("@release/notes ", { run: { workflow: "release/notes", inputs: { audience: "users" } } })!.run!.inputs.find((input) => input.name === "audience")).toMatchObject({ from: "given", value: "users" });
  });
  it("its menu lists the workflows a person may start", () => {
    const view = service.chatNames({ project: dir });
    expect(view.workflows).toEqual(expect.arrayContaining([expect.objectContaining({ id: "release/notes", inputs: 3 })]));
    expect(view.workflows!.some((one) => one.id === "session" || one.id.startsWith("improve/"))).toBe(false);
    expect(view.now["release_notes"]).toMatchObject({ workflow: "release/notes" });
  });
});
