/**
 * One conversation asked of several models (decision 0040), driven through the real service: each other
 * model answers in a copy of the conversation, which is listed nowhere of its own, is sent every message
 * until one answer is chosen, and becomes the conversation when it is the one chosen.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initProject } from "@jaira/persistence";
import type { FakeRule } from "@jaira/runtime";
import { askedNow, isConversation, type AlsoModel, type AskedModel, type ChatSettings } from "@jaira/shared";
import { eventually, shippedLayer, testHome } from "@jaira/testing";
import { AppService } from "@jaira/service";
import { CHAT_SESSION, titleOf } from "../src/renderer/chatWorkflow";

const OWN = "openrouter/one/first";
const B: AlsoModel = { id: "b", model: "openrouter/two/second" };
const C: AlsoModel = { id: "c", model: "openrouter/three/third", reasoning: { effort: "high" } };

/** Every model answers each message in its own words, so whose answer a turn holds can be read. */
const RULES: FakeRule[] = [OWN, B.model, C.model].flatMap((model, i) =>
  ["three", "two", "one"].map((word) => ({ model, promptIncludes: `message ${word}`, output: `${"abc"[i]} on ${word}` })),
);

let dir: string;
let service: AppService;

beforeEach(async () => {
  shippedLayer();
  dir = mkdtempSync(join(tmpdir(), "jaira-several-"));
  initProject(dir, testHome());
  service = new AppService({ baseDir: testHome(), publish: () => undefined });
  await service.open(dir);
});

afterEach(async () => {
  await service.close();
  rmSync(dir, { recursive: true, force: true });
});

const parked = (taskId: string): boolean =>
  (service as unknown as { session(): { hub: { list(): Array<{ component: string; taskId?: string }> } } })
    .session()
    .hub.list()
    .some((r) => r.component === "input" && r.taskId === taskId);

const said = (taskId: string): string[] => (service.chatThread({ taskId })?.session.turns ?? []).map((turn) => `${turn.role}: ${turn.text ?? ""}`);
const askedOf = (taskId: string): readonly AskedModel[] => service.taskDetail(taskId).asked ?? [];
const settled = (taskId: string, turns: number, what: string): Promise<void> => eventually(() => said(taskId).length >= turns && parked(taskId), what, 20_000);
const listed = (taskId: string) => service.listTasks().find((t) => t.taskId === taskId);

async function started(also?: AlsoModel[]): Promise<string> {
  const message = "message one";
  const { taskId } = service.createTask({ title: titleOf(message), workflow: CHAT_SESSION, inputs: { message, improve: false }, conversation: true });
  await service.startTask({ taskId, fake: RULES, overrides: { model: OWN, ...(also !== undefined ? { also } : {}) } });
  await settled(taskId, 2, "the opening reply");
  for (const one of askedNow(askedOf(taskId))) await settled(one.task, 2, `${one.id}'s opening reply`);
  return taskId;
}

/** A message, answered by the conversation and by every model it is asked of. */
async function send(taskId: string, message: string, turns: number, overrides?: ChatSettings): Promise<void> {
  await service.sendChatMessage({ taskId, instanceId: "", message, ...(overrides !== undefined ? { overrides } : {}) });
  await settled(taskId, turns, `the reply to '${message}'`);
  for (const one of askedNow(askedOf(taskId))) await settled(one.task, turns, `${one.id}'s reply to '${message}'`);
}

describe("asking several models", { timeout: 60_000 }, () => {
  it("asks a conversation's first message of each, every one in its own words", async () => {
    const taskId = await started([B, C]);
    const asked = askedOf(taskId);
    expect(asked.map(({ id, from, until, model }) => ({ id, from, until, model }))).toEqual([
      { id: "b", from: 0, until: undefined, model: B.model },
      { id: "c", from: 0, until: undefined, model: C.model },
    ]);
    expect(said(taskId)).toEqual(["user: message one", "assistant: a on one"]);
    expect(said(asked[0]!.task)).toEqual(["user: message one", "assistant: b on one"]);
    expect(said(asked[1]!.task)).toEqual(["user: message one", "assistant: c on one"]);
  });

  it("asks one added later from where the conversation stands, and then every message", async () => {
    const taskId = await started();
    await send(taskId, "message two", 4, { model: OWN, also: [B] });
    const [b] = askedOf(taskId);
    expect(b).toMatchObject({ id: "b", from: 1 });
    expect(said(b!.task)).toEqual(["user: message one", "assistant: a on one", "user: message two", "assistant: b on two"]);
    await send(taskId, "message three", 6, { model: OWN, also: [B] });
    expect(askedOf(taskId)).toHaveLength(1);
    expect(said(b!.task).slice(4)).toEqual(["user: message three", "assistant: b on three"]);
    expect(said(taskId).slice(2)).toEqual(["user: message two", "assistant: a on two", "user: message three", "assistant: a on three"]);
  });

  it("keeps the copies out of every list, inside the conversation they belong to", async () => {
    const taskId = await started([B]);
    const [b] = askedOf(taskId);
    const copy = listed(b!.task)!;
    expect(isConversation(copy)).toBe(false);
    expect(copy.origin).toMatchObject({ kind: "compare", taskId });
    expect(listed(taskId)!.controls).toBeUndefined();
    const board = service.boardRoots({ project: dir });
    const cards = [...board.columns.flatMap((c) => c.cards), ...board.atLevel, ...board.finished].map((c) => c.taskId);
    expect(cards).toContain(taskId);
    expect(cards).not.toContain(b!.task);
  });

  it("hands the program one model, and never the others", async () => {
    const taskId = await started([B]);
    await send(taskId, "message two", 4, { model: OWN, also: [B] });
    expect(JSON.stringify(service.taskDetail(taskId).inputs)).not.toContain("also");
    const inputs = service.taskDetail(taskId).timeline.filter((t) => t.type === "script.call.settled").map((t) => JSON.stringify(t.event));
    expect(inputs.some((t) => t.includes("message two"))).toBe(true);
    expect(inputs.join()).not.toContain('"also"');
    // The conversation remembers whom it is asking, for its composer.
    expect(service.taskDetail(taskId).chatSettings?.also).toEqual([B]);
  });

  it("stops asking a model that is taken out, and keeps what it said", async () => {
    const taskId = await started([B, C]);
    await send(taskId, "message two", 4, { model: OWN, also: [C] });
    const [b, c] = askedOf(taskId);
    expect(b).toMatchObject({ id: "b", from: 0, until: 1 });
    expect(c!.until).toBeUndefined();
    await eventually(() => service.taskDetail(b!.task).status === "canceled", "the copy to stop", 20_000);
    expect(said(b!.task)).toEqual(["user: message one", "assistant: b on one"]);
  });

  it("goes on with the conversation's own answer: the others stop, and the next message is its alone", async () => {
    const taskId = await started([B]);
    expect(await service.continueWith({ taskId, with: taskId })).toEqual({ taskId });
    expect(askedOf(taskId)).toMatchObject([{ id: "b", from: 0, until: 1 }]);
    expect(service.taskDetail(taskId).chatSettings).toEqual({ model: OWN });
    await send(taskId, "message two", 4);
    expect(said(askedOf(taskId)[0]!.task)).toHaveLength(2);
  });

  it("goes on with another model's answer: that copy is the conversation from there", async () => {
    const taskId = await started();
    await send(taskId, "message two", 4, { model: OWN, also: [B, C] });
    service.renameTask({ taskId, title: "Which colour" });
    const [b, c] = askedOf(taskId);
    expect(await service.continueWith({ taskId, with: b!.task })).toEqual({ taskId: b!.task });

    const now = listed(b!.task)!;
    expect(now.title).toBe("Which colour");
    expect(isConversation(now)).toBe(true);
    // It is the conversation, not a fork of one.
    expect(now.origin).toBeUndefined();
    expect(now.parentTaskId).toBeUndefined();
    expect(isConversation(listed(taskId)!)).toBe(false);
    expect(listed(taskId)!.origin).toMatchObject({ kind: "compare", taskId: b!.task });
    expect(listed(c!.task)!.origin).toMatchObject({ kind: "compare", taskId: b!.task });
    // What the others said is still read beside it.
    expect(askedOf(b!.task).map(({ id, task, from, until, model }) => ({ id, task, from, until, model }))).toEqual([
      { id: "own", task: taskId, from: 1, until: 2, model: OWN },
      { id: "c", task: c!.task, from: 1, until: 2, model: C.model },
    ]);
    expect(service.taskDetail(b!.task).chatSettings).toEqual({ model: B.model });

    await send(b!.task, "message three", 6);
    expect(said(b!.task).slice(-2)).toEqual(["user: message three", "assistant: b on three"]);
    expect(said(taskId)).toHaveLength(4);
  });

  it("keeps every message the person's, in the copies and in the one gone on with", async () => {
    const authors = (id: string) => (service.chatThread({ taskId: id })?.session.turns ?? []).filter((turn) => turn.role === "user").map((turn) => turn.by);
    const taskId = await started([B]);
    await send(taskId, "message two", 4, { model: OWN, also: [B, C] });
    const [b, c] = askedOf(taskId);
    await service.continueWith({ taskId, with: b!.task });
    await send(b!.task, "message three", 6);
    expect(authors(b!.task)).toEqual([undefined, undefined, undefined]);
    expect(authors(c!.task)).toEqual([undefined, undefined]);
    expect(authors(taskId)).toEqual([undefined, undefined]);
  });

  it("leaves the copies out of the lists when the project is opened again", async () => {
    const taskId = await started([B]);
    const copy = askedOf(taskId)[0]!.task;
    await service.close();
    service = new AppService({ baseDir: testHome(), publish: () => undefined });
    await service.open(dir);
    expect(isConversation(listed(taskId)!)).toBe(true);
    expect(isConversation(listed(copy)!)).toBe(false);
  });

  it("makes an ordinary fork of a conversation a conversation too", async () => {
    const taskId = await started();
    await send(taskId, "message two", 4);
    const at = service.chatThread({ taskId })!.points[0]!.seq!;
    const fork = await service.forkTask({ taskId, at, message: "message three", fake: RULES as never });
    await settled(fork.taskId, 4, "the fork's reply");
    expect(isConversation(listed(fork.taskId)!)).toBe(true);
    expect((service.chatThread({ taskId: fork.taskId })?.session.turns ?? []).filter((t) => t.role === "user").map((t) => t.by)).toEqual([undefined, undefined]);
  });

  it("deletes the copies with their conversation", async () => {
    const taskId = await started([B, C]);
    const copies = askedOf(taskId).map((one) => one.task);
    await service.deleteTask(taskId);
    for (const id of [taskId, ...copies]) expect(listed(id)).toBeUndefined();
  });

  it("forgets, with the messages taken back, a model asked only those", async () => {
    const taskId = await started();
    await send(taskId, "message two", 4, { model: OWN, also: [B] });
    const copy = askedOf(taskId)[0]!.task;
    await service.rewindTask({ taskId, at: service.chatThread({ taskId })!.points[0]!.seq!, fake: RULES as never });
    await eventually(() => parked(taskId), "the conversation to wait again", 20_000);
    expect(askedOf(taskId)).toEqual([]);
    expect(listed(copy)).toBeUndefined();
  });

  it("asks at most four, the conversation's own model among them", async () => {
    const more = ["b", "c", "d", "e", "f"].map((id) => ({ id, model: B.model }));
    const taskId = await started(more);
    expect(askedOf(taskId).map((one) => one.id)).toEqual(["b", "c", "d"]);
  });

  it("stops every model's reply with the one button, and asks a message held behind a reply of each as it is taken", async () => {
    const message = "message one";
    const held: FakeRule[] = [OWN, B.model].map((model) => ({ model, promptIncludes: "message two", output: "cut short", hold: "interrupt" as const }));
    const { taskId } = service.createTask({ title: titleOf(message), workflow: CHAT_SESSION, inputs: { message, improve: false }, conversation: true });
    await service.startTask({ taskId, fake: [...held, ...RULES] as never, overrides: { model: OWN } });
    await settled(taskId, 2, "the opening reply");
    const answering = (id: string): boolean => listed(id)?.answering === true;

    await service.sendChatMessage({ taskId, instanceId: "", message: "message two", overrides: { model: OWN, also: [B] } });
    const [b] = askedOf(taskId);
    await eventually(() => answering(taskId) && answering(b!.task), "both to be answering", 20_000);
    // Held for the conversation's own next wait: C is not asked of it until then.
    const sent = await service.sendChatMessage({ taskId, instanceId: "", message: "message three", overrides: { model: OWN, also: [B, C] } });
    expect(sent.queued).toBeDefined();
    expect(askedOf(taskId)).toHaveLength(1);

    expect(service.cancelChatTurn({ taskId })).toEqual({ canceled: true });
    await settled(taskId, 6, "the held message's reply");
    const c = askedOf(taskId)[1]!;
    expect(c).toMatchObject({ id: "c", from: 2 });
    await settled(b!.task, 6, "b's reply to the held message");
    await settled(c.task, 6, "c's reply to the held message");
    expect(said(b!.task).slice(2)).toEqual(["user: message two", "assistant: cut short", "user: message three", "assistant: b on three"]);
    expect(said(c.task).slice(4)).toEqual(["user: message three", "assistant: c on three"]);
  });
});
