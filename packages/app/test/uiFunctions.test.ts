/**
 * UI functions over the real host (decision 0035).
 *
 * `persistence/test/uiFunctions.test.ts` covers the index, the schemas and the freeze. This is the run:
 * a workflow whose `.tsx` component is approved like a module, frozen into its snapshot, drawn by name
 * as a plain function, and ASKED through `get_ui_submit_value` — parked under the component's name,
 * marked `ui` for the window, its answer held to `onSubmit`'s parameter type in main.
 *
 * And TYPED before it runs: `get_ui_submit_value(show_counter, {start: 3})` returns what
 * `show_counter`'s `onSubmit` takes — here a bare number, bound straight into an output — and its props
 * are checked against the component's when the workflow is validated, not when the person is asked.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initProject, openProject } from "@jaira/persistence";
import { writeWorkflowFiles } from "@jaira/runtime";
import type { JsonValue } from "@declarative-ai/json";
import { shippedLayer, testHome } from "@jaira/testing";
import { AppService } from "@jaira/service";

const COUNTER = `import { useState } from "react";
import { Pressable, Text, View } from "react-native";

export function show_counter(props: { start: number; label?: string; onSubmit?: (count: number) => void; submitted?: number }) {
  const [count, setCount] = useState(props.start);
  if ("submitted" in props) return <Text>{props.label ?? "Count"}: {props.submitted}</Text>;
  return (
    <View>
      <Pressable onPress={() => setCount(count + 1)}><Text>{count}</Text></Pressable>
      {props.onSubmit && <Pressable onPress={() => props.onSubmit!(count)}><Text>Done</Text></Pressable>}
    </View>
  );
}
`;

function files(ask = "get_ui_submit_value(show_counter, {start: 3})", answer: JsonValue = { type: "number" }): Record<string, JsonValue> {
  return {
    counter: {
      label: "Counter",
      outputs: { count: { schema: { type: "number" }, binding: ".children.ask.output.count" } },
      children: { show: { state: "counter/show" }, ask: { state: "counter/ask" } },
      sequence: ["show", "ask"],
    },
    "counter/show": {
      label: "show",
      outputs: {},
      operation: { kind: "function", function: "show_counter", args: { start: 3, label: "Shown" } },
    },
    "counter/ask": {
      label: "ask",
      outputs: { count: { schema: answer, binding: ".operation.output" } },
      operation: { kind: "function", function: ask },
    },
  };
}

let dir: string;
let file: string;
let workflowsDir: string;
let service: AppService;

beforeEach(async () => {
  shippedLayer();
  dir = mkdtempSync(join(tmpdir(), "jaira-uifn-"));
  const paths = initProject(dir, testHome());
  workflowsDir = paths.workflowsDir;
  writeWorkflowFiles(workflowsDir, files());
  file = join(paths.workflowsDir, "show_counter.tsx");
  writeFileSync(file, COUNTER);
  service = new AppService({ baseDir: testHome(), publish: () => undefined });
  await service.open(dir);
});

afterEach(async () => {
  await service.close().catch(() => undefined);
  rmSync(dir, { recursive: true, force: true });
});

async function until(predicate: () => boolean, label: string, budgetMs = 8000): Promise<void> {
  const deadline = Date.now() + budgetMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

const statusOf = (taskId: string): string | undefined => {
  const project = openProject(dir, { baseDir: testHome() });
  try {
    return project.runtime.get(taskId)?.status;
  } finally {
    project.close();
  }
};

async function approved(): Promise<void> {
  await service.functionsApprove({ files: [file] });
}

describe("UI functions (decision 0035)", () => {
  it("asks for approval before a run draws an unapproved component, saying it runs in the window", async () => {
    const { taskId } = service.createTask({ title: "count", workflow: "counter" });
    const refused = await service.startTask({ taskId }).then(
      () => undefined,
      (e: unknown) => e as { message: string; pending?: { file: string; runsIn?: string; symbols: string[] }[] },
    );
    expect(refused?.message).toMatch(/approv/i);
    const pending = refused?.pending ?? [];
    expect(pending.map((p) => p.runsIn)).toEqual(["window"]);
    expect(pending[0]?.symbols).toEqual(["show_counter"]);
  });

  it("draws by name, asks through get_ui_submit_value, and takes only an answer of onSubmit's type", async () => {
    await approved();
    const { taskId } = service.createTask({ title: "count", workflow: "counter" });
    await service.startTask({ taskId });

    await until(() => service.pendingInteractions().some((p) => p.taskId === taskId), "the question");
    const pending = service.pendingInteractions().find((p) => p.taskId === taskId)!;
    expect(pending.component).toBe("show_counter");
    expect(pending.ui).toBe(true);
    expect(pending.inputs).toEqual({ start: 3 });

    // What the window reads to mount it: the schemas, and the code frozen when the run began.
    const functions = service.uiFunctions({ taskId });
    expect(Object.keys(functions)).toEqual(["show_counter"]);
    expect(functions["show_counter"]!.answer).toEqual({ type: "number" });
    const module = service.uiModule({ taskId, name: "show_counter" });
    expect(module?.exportName).toBe("show_counter");
    expect(module?.code).toContain("react/jsx-runtime");
    expect(service.uiModule({ taskId, name: "nothing" })).toBeNull();

    // The window is the untrusted half: a value of the wrong type is refused and the question stays.
    expect(() => service.submitInteraction(pending.requestId, "seven")).toThrow(/invalid answer/);
    expect(() => service.submitInteraction(pending.requestId, { count: 7 })).toThrow(/invalid answer/);
    expect(service.pendingInteractions().some((p) => p.requestId === pending.requestId)).toBe(true);

    await service.submitInteraction(pending.requestId, 7);
    await until(() => statusOf(taskId) === "completed", "the run to finish");
  });

  it("is answered by a script keyed by the component's name", async () => {
    await approved();
    const { taskId } = service.createTask({ title: "count", workflow: "counter" });
    await service.startTask({ taskId, interactions: { show_counter: [4] } });
    await until(() => statusOf(taskId) === "completed", "the run to finish");
    expect(service.pendingInteractions().some((p) => p.taskId === taskId)).toBe(false);
  });

  it("types the answer as what the component submits, before the run starts", async () => {
    await approved();
    // A number bound into a string output: refused at validation, naming the type it is.
    writeWorkflowFiles(workflowsDir, files(undefined, { type: "string" }));
    const { taskId } = service.createTask({ title: "count", workflow: "counter" });
    await expect(service.startTask({ taskId })).rejects.toThrow(/validation failed[\s\S]*number/);
  });

  it("refuses props the asked component does not take, before the run starts", async () => {
    await approved();
    writeWorkflowFiles(workflowsDir, files("get_ui_submit_value(show_counter, {start: 'three'})"));
    const { taskId } = service.createTask({ title: "count", workflow: "counter" });
    await expect(service.startTask({ taskId })).rejects.toThrow(/'get_ui_submit_value' is passed 'props'/);
  });

  it("refuses props that do not fit the component's props type, at validation", async () => {
    await approved();
    writeWorkflowFiles(workflowsDir, {
      ...files(),
      "counter/show": {
        label: "show",
        outputs: {},
        operation: { kind: "function", function: "show_counter", args: { start: "three" } },
      },
    });
    const { taskId } = service.createTask({ title: "count", workflow: "counter" });
    await expect(service.startTask({ taskId, interactions: { show_counter: [4] } })).rejects.toThrow(/validation failed[\s\S]*start/);
  });
});
