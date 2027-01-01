/**
 * What Settings → Models is told of the workflows a project has (decision 0041 §7): what each takes and
 * gives, and what a message that comes to one would start it with.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { initProject } from "@jaira/persistence";
import { shippedLayer, testHome } from "@jaira/testing";
import { AppService } from "@jaira/service";
import { misfitsOf, workflowRows, withWorkflows } from "@mist-weaver-framework/settings-ui/names/workflows";

const text = { type: "string" };
const NOTES = {
  inputs: { request: { schema: text, description: "What to write about." }, since: { schema: text, default: "the last tag" }, audience: { schema: { type: "string", enum: ["users", "developers"] } } },
  outputs: { notes: { schema: text }, version: { schema: text } },
  operation: { kind: "prompt", prompt: "WRITE NOTES on {{.inputs.request}} since {{.inputs.since}} for {{.inputs.audience}}" },
};
const ALIAS = { from: { workflow: "release/notes" }, type: "text" as const, inputs: { request: { from: "text" as const }, audience: { value: "users" } }, output: ".outputs.notes" };
let dir: string;
let service: AppService;

beforeEach(async () => {
  shippedLayer();
  dir = mkdtempSync(join(tmpdir(), "jaira-runsettings-"));
  initProject(dir, testHome());
  mkdirSync(join(dir, ".jaira", "workflows", "release"), { recursive: true });
  writeFileSync(join(dir, ".jaira", "workflows", "release", "notes.json"), JSON.stringify(NOTES));
  service = new AppService({ baseDir: testHome(), publish: () => undefined });
  await service.open(dir);
  service.writeConfig({ layer: "project", config: { models: { aliases: { release_notes: ALIAS }, families: { writer: { type: "text", lines: [{ then: "release_notes" }] } } } } } as never);
});
afterEach(async () => {
  await service.close();
  rmSync(dir, { recursive: true, force: true });
});

const option = () => {
  const one = service.chatNames({ project: dir, signatures: true }).workflows!.find((each) => each.id === "release/notes")!;
  return { id: one.id, signature: one.signature! };
};

it("gives a workflow's inputs with what each is for and is when nobody says, and only where asked", () => {
  expect(option().signature).toMatchObject({ inputs: { request: { schema: { type: "string", description: "What to write about." } }, since: { schema: { default: "the last tag" } } }, outputs: { notes: { schema: text } } });
  expect(service.chatNames({ project: dir }).workflows!.every((one) => one.signature === undefined)).toBe(true);
});

it("says what keeps it from being asked as it is, and that the alias fits", () => {
  const { signature } = option();
  expect(misfitsOf({}, "text", signature).map((one) => one.input ?? one.output)).toEqual(["audience", ""]);
  expect(misfitsOf(ALIAS, "text", signature)).toEqual([]);
});

it("tries a message that comes to one, through a family too", () => {
  for (const asked of ["release_notes", "writer"]) {
    const trial = service.tryNames({ message: `@${asked} the phone view`, project: dir } as never);
    expect(trial).toMatchObject({ asked, workflow: "release/notes", alias: "release_notes", text: "the phone view" });
    const names = withWorkflows(service.chatNames({ project: dir }) as never, [option()]);
    expect(workflowRows(trial as never, names, [option()])).toEqual([
      { label: "request", value: "the phone view", plain: "what you typed" },
      { label: "audience", value: "users", by: "release_notes" },
      { label: "since", value: "the last tag", plain: "when nobody says" },
      { label: "Answer", value: "notes, as it is", by: "release_notes" },
    ]);
  }
});
