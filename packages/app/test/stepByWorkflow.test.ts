/**
 * A step whose model name comes to a workflow (decision 0041 §8), through the real service: the workflow runs as
 * the step's own child, its answer is the step's, and a run stopped and taken up again makes no second one.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { moduleHash } from "@declarative-ai/hw";
import { canonicalModulePath, initProject, userModules } from "@jaira/persistence";
import type { TaskSummary } from "@jaira/shared";
import { eventually, shippedLayer, testHome } from "@jaira/testing";
import { AppService } from "@jaira/service";

const text = { type: "string" };
const asks = (model: string, prompt: string) => ({ environment: { model }, operation: { kind: "prompt", prompt } });
const FILES: Record<string, unknown> = {
  "release/notes": {
    inputs: { request: { schema: text }, audience: { schema: { type: "string", enum: ["users", "developers"] } } },
    outputs: { notes: { schema: text }, version: { schema: { type: "number" } } },
    operation: { kind: "prompt", prompt: "WRITE NOTES on {{.inputs.request}} for {{.inputs.audience}}" },
  },
  "release/cover": { inputs: { request: { schema: text } }, outputs: { decision: { schema: text } }, operation: { kind: "function", function: "choose_option", args: { prompt: "Which cover?", options: ["left", "right"] } } },
  "release/broken": { inputs: { request: { schema: text } }, outputs: { notes: { schema: text } }, operation: { kind: "prompt", prompt: "BREAK on {{.inputs.request}}" } },
  "release/again": { inputs: { request: { schema: text } }, outputs: { notes: { schema: text } }, ...asks("circle", "AGAIN {{.inputs.request}}") },
  // One step alone, and one inside a workflow with another after it.
  ask_writer: { inputs: { about: { schema: text } }, outputs: { answer: { schema: text } }, ...asks("writer", "Write about {{.inputs.about}}") },
  ask_broken: { inputs: { about: { schema: text } }, outputs: { answer: { schema: text } }, ...asks("release/broken", "Write about {{.inputs.about}}") },
  ask_circle: { inputs: { about: { schema: text } }, outputs: { answer: { schema: text } }, ...asks("circle", "Write about {{.inputs.about}}") },
  book: {
    inputs: { about: { schema: text } },
    outputs: { said: { schema: text, binding: ".children.tell.output.said" } },
    sequence: ["cover", "tell"],
    children: { cover: { state: "book/cover", inputs: { about: ".inputs.about" } }, tell: { state: "book/tell", inputs: { cover: ".children.cover.output.cover" } } },
  },
  "book/cover": { inputs: { about: { schema: text } }, outputs: { cover: { schema: text } }, ...asks("artist", "A cover for {{.inputs.about}}") },
  "book/tell": { inputs: { cover: { schema: text } }, outputs: { said: { schema: text } }, operation: { kind: "prompt", prompt: "TELL which: {{.inputs.cover}}" } },
};
const ALIASES = {
  release_notes: { from: { workflow: "release/notes" }, type: "text", inputs: { request: { from: "text" }, audience: { value: "users" } }, output: ".outputs.notes" },
  cover_by_hand: { from: { workflow: "release/cover" }, type: "text", output: ".outputs.decision" },
  again: { from: { workflow: "release/again" }, type: "text" },
};
const FAMILIES = {
  writer: { type: "text", lines: [{ then: "release_notes" }] },
  artist: { type: "text", lines: [{ then: "cover_by_hand" }] },
  circle: { type: "text", lines: [{ then: "again" }] },
};
const RULES = [
  { promptIncludes: "WRITE NOTES on Write about the phone view for users", output: { notes: "Phones show in the side panel.", version: 3 } },
  { promptIncludes: "BREAK", error: "it broke" },
  { promptIncludes: "TELL which: left", output: { said: "the left one" } },
];

let dir: string;
let service: AppService;
const openService = async (): Promise<void> => {
  service = new AppService({ baseDir: testHome(), publish: () => undefined });
  await service.open(dir);
};

beforeEach(async () => {
  shippedLayer();
  dir = mkdtempSync(join(tmpdir(), "jaira-stepnamed-"));
  initProject(dir, testHome());
  for (const [id, state] of Object.entries(FILES)) {
    const file = join(dir, ".jaira", "workflows", `${id}.json`);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, JSON.stringify(state));
  }
  await openService();
  service.writeConfig({ layer: "project", config: { models: { aliases: ALIASES, families: FAMILIES } } } as never);
});
afterEach(async () => {
  await service.close();
  rmSync(dir, { recursive: true, force: true });
});

const runs = (workflow: string): TaskSummary[] => service.listTasks(dir).filter((task) => task.workflow === workflow);
const status = (taskId: string): string | undefined => service.listTasks(dir).find((task) => task.taskId === taskId)?.status;
const reaches = (taskId: string, wanted: string): Promise<void> => eventually(() => status(taskId) === wanted, `${taskId} ${wanted}, not ${status(taskId)}`, 20_000);
const asking = () => service.pendingInteractions().filter((one) => one.component === "choose_option");
const outputs = (taskId: string): unknown => JSON.parse((service as unknown as { session(): { project: { runtime: { get(id: string): { outputsJson?: string } } } } }).session().project.runtime.get(taskId).outputsJson ?? "null");
const failure = (taskId: string): string => JSON.stringify(service.taskDetail(taskId));
async function start(workflow: string): Promise<string> {
  const { taskId } = service.createTask({ title: workflow, workflow, inputs: { about: "the phone view" } });
  await service.startTask({ taskId, fake: RULES as never });
  return taskId;
}

describe("a step that asks a name a workflow answers", { timeout: 60_000 }, () => {
  it("is answered by it, as its child", async () => {
    const taskId = await start("ask_writer");
    await reaches(taskId, "completed");
    expect(outputs(taskId)).toEqual({ answer: "Phones show in the side panel." });
    // The run's tree says which call the task answers, so a page draws it under that call.
    const root = service.taskDetail(taskId).instances[0]!;
    expect(root.children.map((node) => node.made)).toEqual([{ taskId: runs("release/notes")[0]!.taskId, kind: "started", call: root.calls![0]!.operationId }]);
    const [child] = runs("release/notes");
    expect(service.taskDetail(child!.taskId)).toMatchObject({ status: "completed", inputs: { request: "Write about the phone view", audience: "users" }, origin: { kind: "started", taskId } });
  });

  it("waits for it, stops it when it is stopped, and takes the same one up again", async () => {
    const taskId = await start("book");
    await eventually(() => asking().length === 1, "its question", 20_000);
    const [child] = runs("release/cover");
    expect(status(taskId)).toBe("running");

    service.cancelTask(taskId);
    await reaches(taskId, "canceled");
    await reaches(child!.taskId, "canceled");
    expect(asking()).toHaveLength(0);

    await service.resumeTask({ taskId, fake: RULES as never });
    await eventually(() => asking().length === 1, "its question again", 20_000);
    expect(runs("release/cover").map((task) => task.taskId)).toEqual([child!.taskId]);
    service.submitInteraction(asking()[0]!.requestId, { decision: "left" });
    await reaches(taskId, "completed");
    expect(outputs(taskId)).toEqual({ said: "the left one" });
    expect(runs("release/cover")).toHaveLength(1);
  });

  it("goes on after the app was closed while it waited", async () => {
    const taskId = await start("book");
    await eventually(() => asking().length === 1, "its question", 20_000);
    const child = runs("release/cover")[0]!.taskId;
    await service.close();
    await openService();
    if (status(taskId) !== "running") await service.resumeTask({ taskId, fake: RULES as never });
    await eventually(() => asking().length === 1, "its question again", 20_000);
    service.submitInteraction(asking()[0]!.requestId, { decision: "left" });
    await reaches(taskId, "completed");
    expect(runs("release/cover").map((task) => task.taskId)).toEqual([child]);
  });

  it("reads the answer of one that ended while it was away", async () => {
    const taskId = await start("book");
    await eventually(() => asking().length === 1, "its question", 20_000);
    const child = runs("release/cover")[0]!.taskId;
    service.cancelTask(taskId);
    await reaches(taskId, "canceled");
    await reaches(child, "canceled");
    await service.resumeTask({ taskId: child, fake: RULES as never });
    await eventually(() => asking().length === 1, "the child's question", 20_000);
    service.submitInteraction(asking()[0]!.requestId, { decision: "left" });
    await reaches(child, "completed");
    await service.resumeTask({ taskId, fake: RULES as never });
    await reaches(taskId, "completed");
    expect(outputs(taskId)).toEqual({ said: "the left one" });
    expect(runs("release/cover")).toHaveLength(1);
  });

  it("answers a script's calls the same way, each with a run of its own", async () => {
    const code = `import { llm } from "@declarative-ai/hw/script";
export default async function twice(): Promise<string[]> {
  const ask = (): Promise<string> => llm("Write about the phone view", { model: "writer" });
  const both = await Promise.all([ask(), ask()]);
  return [...both, await ask()];
}
`;
    const file = join(dir, ".jaira", "workflows", "twice.ts");
    writeFileSync(file, code, "utf8");
    userModules()!.approvals.approve(canonicalModulePath(file), moduleHash(code));
    const { taskId } = service.createTask({ title: "twice", workflow: "twice" });
    await service.startTask({ taskId, fake: RULES as never });
    await eventually(() => ["completed", "failed"].includes(status(taskId)!), "its end", 20_000);
    expect(failure(taskId)).not.toContain('"classification"');
    const said = "Phones show in the side panel.";
    expect(Object.values(outputs(taskId) as Record<string, unknown>)).toEqual([[said, said, said]]);
    expect(runs("release/notes")).toHaveLength(3);
  });

  it("fails with what it failed of", async () => {
    const taskId = await start("ask_broken");
    await reaches(taskId, "failed");
    expect(failure(taskId)).toContain("release/broken failed: ");
    expect(failure(taskId)).toContain("it broke");
  });

  it("is refused where it comes back to itself", async () => {
    const taskId = await start("ask_circle");
    await reaches(taskId, "failed");
    expect(runs("release/again")).toHaveLength(5);
    expect(failure(taskId)).toContain("'circle' is asked inside itself");
  });
});
