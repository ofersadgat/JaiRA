/**
 * An agent's sign-in that works again takes up what stopped on it (`signedInAgain`): the message it
 * refused is sent again, and the conversation it could not name is named.
 *
 * 2026-12-18: a conversation's first message went to a claude whose sign-in had expired ("OAuth session
 * expired and could not be refreshed"). The person signed in from the conversation, the browser said it
 * worked — and nothing ran: the message stayed unanswered and the conversation "could not be named", for
 * the reason the sign-in had just fixed. The person: "jaira failed to run after signing in".
 *
 * Every model call is scripted (`fake`); a rule's `code` is the failure's, so a refused sign-in is one.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Failure } from "@declarative-ai/json";
import { initProject } from "@jaira/persistence";
import type { FakeRule } from "@jaira/runtime";
import type { ProbeResult, PushMessage } from "@jaira/shared";
import { eventually, shippedLayer, testHome } from "@jaira/testing";
import { AppService } from "@jaira/service";
import { CHAT_SESSION, titleOf } from "../src/renderer/chatWorkflow";

const REFUSED: Failure = {
  classification: "permanent",
  reason: "claude-cli: AgentError: claude-cli agent error: Failed to authenticate: OAuth session expired and could not be refreshed",
  code: "authentication_failed",
};
const MESSAGE = "Can you make it an option for how to display songs? one";

/** The private seams this reaches: what a check and a call report to, and what they set going. */
interface Internals {
  onAgentOutcome(agent: string, error: Failure | undefined): void;
  signInsBack(results: readonly ProbeResult[]): string[];
  signedInAgain(agent: string): void;
  sendRefusedAgain(open: unknown, taskId: string, agent: string, since: number): void;
  session(): {
    hub: { list(): Array<{ component: string; taskId?: string }> };
    project: { tasks: { read(taskId: string): Record<string, unknown>; write(meta: Record<string, unknown>): void } };
  };
}

let dir: string;
let service: AppService;
let internals: Internals;
let pushes: PushMessage[];

beforeEach(async () => {
  shippedLayer();
  dir = mkdtempSync(join(tmpdir(), "jaira-signed-in-"));
  initProject(dir, testHome());
  pushes = [];
  service = new AppService({ baseDir: testHome(), publish: (m) => pushes.push(m) });
  internals = service as unknown as Internals;
  await service.open(dir);
});

afterEach(async () => {
  await service.close();
  rmSync(dir, { recursive: true, force: true });
});

/** The program waits at its `input()` for the next message. */
const parked = (taskId: string): boolean => internals.session().hub.list().some((r) => r.component === "input" && r.taskId === taskId);
const titleOfTask = (taskId: string): string | undefined => service.listTasks().find((t) => t.taskId === taskId)?.title;
const said = (taskId: string): string[] => (service.chatThread({ taskId })?.session.turns ?? []).map((turn) => `${turn.role}: ${turn.text ?? ""}`);
const ok = (name: string): ProbeResult => ({ name, status: "ok", detail: "responded" });
const signedOut = (name: string): ProbeResult => ({ name, status: "needs-sign-in", detail: "not signed in" });

/**
 * A conversation whose opening message, and whose naming, a signed-out agent refused: it holds the
 * message with no reply, and waits for its next one. The rules are the run's own objects, so the test
 * signs the agent in by changing them (`signIn`).
 */
async function refused(): Promise<{ taskId: string; signIn: () => void }> {
  const name: FakeRule = { model: "simple", error: REFUSED.reason, code: REFUSED.code! };
  const reply: FakeRule = { promptIncludes: "one", error: REFUSED.reason, code: REFUSED.code! };
  const { taskId } = service.createTask({ title: titleOf(MESSAGE), workflow: CHAT_SESSION, conversation: true, inputs: { message: MESSAGE, improve: false } });
  await service.startTask({ taskId, fake: [name, reply] });
  await eventually(() => parked(taskId) && said(taskId).length === 1 && service.taskDetail(taskId).titleFailed !== undefined, "the refused opening", 20_000);
  const signIn = (): void => {
    delete name.error;
    delete name.code;
    name.output = { title: "Song display options" };
    delete reply.error;
    delete reply.code;
    reply.output = "first answer";
  };
  return { taskId, signIn };
}

describe("a sign-in that works again", { timeout: 60_000 }, () => {
  it("is noticed once: an agent a call was refused by, or a check found signed out, that a check finds ready", () => {
    // Never known lost: a check that finds it ready is no news.
    expect(internals.signInsBack([ok("claude-cli")])).toEqual([]);
    internals.onAgentOutcome("claude-cli", REFUSED);
    expect(internals.signInsBack([signedOut("claude-cli")])).toEqual([]);
    expect(internals.signInsBack([ok("claude-cli"), ok("codex-cli")])).toEqual(["claude-cli"]);
    expect(internals.signInsBack([ok("claude-cli")])).toEqual([]);
    // Found signed out by a check alone, and then signed in.
    expect(internals.signInsBack([signedOut("codex-cli")])).toEqual([]);
    expect(internals.signInsBack([ok("codex-cli")])).toEqual(["codex-cli"]);
  });

  it("sends the opening message it refused again, and names the conversation it could not name", async () => {
    const { taskId, signIn } = await refused();
    expect(said(taskId)).toEqual([`user: ${MESSAGE}`]);
    expect(service.taskDetail(taskId).titleFailed).toMatchObject({ signIn: true });
    expect(titleOfTask(taskId)).toBe(titleOf(MESSAGE));

    signIn();
    internals.signedInAgain("claude-cli");

    await eventually(() => said(taskId).at(-1) === "assistant: first answer" && parked(taskId), "the message to be answered", 20_000);
    // The opening message has no place to go back to, so the conversation holds it refused, then answered.
    expect(said(taskId)).toEqual([`user: ${MESSAGE}`, `user: ${MESSAGE}`, "assistant: first answer"]);
    await eventually(() => titleOfTask(taskId) === "Song display options", "the conversation to be named");
    expect(service.taskDetail(taskId).titleFailed).toBeUndefined();
    // Once: a second look finds nothing refused.
    internals.signedInAgain("claude-cli");
    await new Promise((r) => setTimeout(r, 150));
    expect(said(taskId)).toHaveLength(3);
    service.cancelTask(taskId);
  });

  it("answers a later message it refused where that message stands — once, not a second copy", async () => {
    const two: FakeRule = { promptIncludes: "two", error: REFUSED.reason, code: REFUSED.code! };
    const { taskId } = service.createTask({ title: "Mine", workflow: CHAT_SESSION, conversation: true, inputs: { message: "one", improve: false } });
    await service.startTask({ taskId, fake: [two, { promptIncludes: "one", output: "first answer" }] });
    await eventually(() => said(taskId).length === 2 && parked(taskId), "the opening reply", 20_000);
    await service.sendChatMessage({ taskId, instanceId: service.chatThread({ taskId })!.instanceId, message: "two" });
    await eventually(() => said(taskId).length === 3 && parked(taskId), "the refused message", 20_000);
    expect(said(taskId)).toEqual(["user: one", "assistant: first answer", "user: two"]);

    // Signed in. The message goes back to the wait that took it, which starts the run again — on the
    // script the task keeps, so that is where the agent's answer changes.
    const tasks = internals.session().project.tasks;
    tasks.write({ ...tasks.read(taskId), scripted: [{ promptIncludes: "two", output: "second answer" }, { promptIncludes: "one", output: "first answer" }] });
    internals.signedInAgain("claude-cli");

    await eventually(() => said(taskId).at(-1) === "assistant: second answer" && parked(taskId), "the message to be answered", 20_000);
    expect(said(taskId)).toEqual(["user: one", "assistant: first answer", "user: two", "assistant: second answer"]);
    service.cancelTask(taskId);
  });

  it("leaves a message refused too long ago for the person to send", async () => {
    const { taskId, signIn } = await refused();
    signIn();
    // Refused before the time a sign-in still sends again from: the person has moved on.
    internals.sendRefusedAgain(internals.session(), taskId, "claude-cli", Date.now() + 60_000);
    await new Promise((r) => setTimeout(r, 150));
    expect(said(taskId)).toEqual([`user: ${MESSAGE}`]);
    service.cancelTask(taskId);
  });

  it("sends nothing again to a conversation the person stopped", async () => {
    const { taskId, signIn } = await refused();
    signIn();
    service.cancelTask(taskId);
    await eventually(() => !parked(taskId), "the conversation to stop");
    internals.sendRefusedAgain(internals.session(), taskId, "claude-cli", 0);
    await new Promise((r) => setTimeout(r, 150));
    expect(said(taskId)).toEqual([`user: ${MESSAGE}`]);
  });

  it("leaves a message whose reply failed for another reason", async () => {
    const reply: FakeRule = { promptIncludes: "one", error: "the model is overloaded" };
    const { taskId } = service.createTask({ title: "Mine", workflow: CHAT_SESSION, conversation: true, inputs: { message: MESSAGE, improve: false } });
    await service.startTask({ taskId, fake: [reply] });
    await eventually(() => parked(taskId) && said(taskId).length === 1, "the failed opening", 20_000);
    delete reply.error;
    reply.output = "first answer";
    internals.sendRefusedAgain(internals.session(), taskId, "claude-cli", 0);
    await new Promise((r) => setTimeout(r, 150));
    expect(said(taskId)).toEqual([`user: ${MESSAGE}`]);
    service.cancelTask(taskId);
  });
});
