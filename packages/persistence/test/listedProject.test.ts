/**
 * A folder in the list of open workspaces is a project whether or not it has a `.jaira/` (the person,
 * 2026-12-29: "if the project/workspace is defined but no jaira folder exists, jaira should create it
 * when it needs to do a write to a file in that folder"). Opened, nothing is written into it; the first
 * thing JaiRA keeps there makes `.jaira/` with its `.gitignore`, so the machine's files stay out of git.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTask, openProject, type Project } from "../src/index";

const WORKFLOW = {
  label: "Wf",
  inputs: { x: { schema: { type: "string" } } },
  outputs: { y: { schema: { type: "string" } } },
  operation: { kind: "prompt", prompt: "do {{.inputs.x}}", model: "p" },
};

const made: string[] = [];
let project: Project | undefined;
const scratch = (name: string): string => {
  const dir = mkdtempSync(join(tmpdir(), name));
  made.push(dir);
  return dir;
};
afterEach(() => {
  project?.close();
  project = undefined;
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("a listed folder with no .jaira/", () => {
  it("opens without anything written into it, and its first task makes .jaira/ with its .gitignore", () => {
    const home = scratch("jaira-home-");
    mkdirSync(join(home, "workflows"), { recursive: true });
    writeFileSync(join(home, "workflows", "wf.json"), JSON.stringify(WORKFLOW), "utf8");
    const dir = scratch("jaira-listed-");
    writeFileSync(join(dir, "README.md"), "hello\n", "utf8");

    project = openProject(dir, { baseDir: home, listed: true });
    expect(readdirSync(dir)).toEqual(["README.md"]);

    const meta = createTask(project, { title: "T", workflow: "wf", inputs: { x: "hi" } });
    expect(existsSync(join(dir, ".jaira", "system", "tasks", `${meta.id}.json`))).toBe(true);
    const ignore = readFileSync(join(dir, ".jaira", ".gitignore"), "utf8");
    expect(ignore).toContain("system/workspace.id");
    expect(ignore).toContain("settings.local.json");
  });

  it("is refused when not listed, and when it is not there at all", () => {
    const dir = scratch("jaira-plain-");
    expect(() => openProject(dir, { baseDir: scratch("jaira-home-") })).toThrow(/not a JaiRA project/);
    expect(() => openProject(join(dir, "gone"), { baseDir: scratch("jaira-home-"), listed: true })).toThrow(/does not exist/);
  });

  it("keeps its workspace id from one open to the next before .jaira/ exists", () => {
    const home = scratch("jaira-home-");
    const dir = scratch("jaira-listed-");
    project = openProject(dir, { baseDir: home, listed: true });
    const id = project.workspace;
    project.close();
    project = openProject(dir, { baseDir: home, listed: true });
    expect(project.workspace).toBe(id);
    expect(existsSync(join(dir, ".jaira"))).toBe(false);
  });
});
