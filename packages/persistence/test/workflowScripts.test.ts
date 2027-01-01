/**
 * Workflow SCRIPTS in a project (hw SCRIPTS.md): a `.ts` under `.jaira/workflows/` is a state whose
 * structure is its code, compiled to the documents it is.
 *
 * What is defended here is JaiRA's half: the browser lists a script as the workflow it is, under the
 * file a person edits; a load finds the states its compile generates, in-tree and by id; the code it
 * IMPORTS is held to the same approval as a function module; and the run hands the engine what a
 * script needs to import it — so the import runs exactly when the module is approved.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ExecResult, JsonValue, ResolvedValue } from "@declarative-ai/exec";
import { moduleHash, validateBundle } from "@declarative-ai/hw";
import { buildPromptExecutor, executeWorkflow, namesIn, newRegistry, statusOfResult } from "@jaira/runtime";
import { withNames } from "@declarative-ai/promptop";
import { shippedLayer, testHome } from "@jaira/testing";
import { ApprovalRequired } from "@jaira/shared";
import {
  browseWorkflows,
  canonicalModulePath,
  effectiveState,
  initProject,
  loadWorkflowBundle,
  namedAnswers,
  moduleEntriesOf,
  openProject,
  prepareUserModules,
  readWorkflowFiles,
  resetUserModules,
  scriptApprovalsFor,
  scriptContextOf,
  scriptFilesOf,
  scriptModuleOptions,
  scriptModulesFor,
  scriptStateText,
  sessionStoreFor,
  snapshotWithModules,
  userModules,
  workflowLoadOptions,
  type Project,
} from "../src/index";

const SCRIPT = `import { shout } from "$/lib/shout";

export const meta = { name: "Greet", description: "Say hello, loudly." };

export default async function greet(who: string) {
  const line = await llm("Say hello to " + shout(who));
  return { line };
}
`;
const LIB = `export function shout(s: string): string { return s.toUpperCase(); }\n`;

let base: string;
let dir: string;
let project: Project | undefined;
let libFile: string;

async function open(): Promise<Project> {
  project = openProject(dir, { baseDir: testHome() });
  await prepareUserModules(project.paths, { rebuild: true });
  return project;
}

beforeEach(() => {
  resetUserModules();
  base = mkdtempSync(join(tmpdir(), "jaira-base-"));
  process.env.JAIRA_HOME = base;
  dir = mkdtempSync(join(tmpdir(), "jaira-scripts-"));
  const paths = initProject(dir, testHome());
  writeFileSync(join(paths.workflowsDir, "greet.ts"), SCRIPT, "utf8");
  // A helper sitting among the workflows: no `meta`, so it is code a script may import, not a workflow.
  writeFileSync(join(paths.workflowsDir, "helpers.ts"), `export const x = 1;\n`, "utf8");
  mkdirSync(join(dir, ".jaira", "lib"), { recursive: true });
  libFile = join(dir, ".jaira", "lib", "shout.ts");
  writeFileSync(libFile, LIB, "utf8");
});

afterEach(() => {
  project?.close();
  project = undefined;
  resetUserModules();
  delete process.env.JAIRA_HOME;
  rmSync(dir, { recursive: true, force: true });
  rmSync(base, { recursive: true, force: true });
});

/**
 * These load the TypeScript compiler and type-check real modules — a second alone, and several
 * seconds on a machine running the whole suite at once, which the default five-second budget does not
 * cover. A slower machine should make them slower, never fail them.
 */
describe("a workflow script in a project", { timeout: 30_000 }, () => {
  it("is listed as the workflow it is, under the script a person edits — and a helper beside it is not", async () => {
    const p = await open();
    const browser = browseWorkflows(p);
    const roots = browser.workflows.map((w) => w.rootId);
    expect(roots).toContain("greet");
    expect(roots.some((id) => id.startsWith("greet/"))).toBe(false);
    expect(roots).not.toContain("helpers");
    expect(browser.files.find((f) => f.stateId === "greet")).toMatchObject({ file: "greet.ts", label: "Greet" });
  });

  it("shows, as its configuration, the document it compiles to for the state it is — not its code (2026-11-24)", async () => {
    const p = await open();
    const found = effectiveState(p, "greet", browseWorkflows(p));
    expect(found.source).toMatchObject({ stateId: "greet", file: join(p.paths.workflowsDir, "greet.ts"), script: {} });
    expect(JSON.parse(found.source!.text)).toMatchObject({ label: "Greet", description: "Say hello, loudly." });
    // The same reading the panel's `workflow:read { compiled }` makes, asked directly.
    const text = scriptStateText(join(p.paths.workflowsDir, "greet.ts"), "greet", p.paths.workflowsDir, scriptContextOf(p.paths)).text;
    expect(text).toBe(found.source!.text);
  });

  it("loads with the states its compile generates, in-tree and by id, and validates", async () => {
    const p = await open();
    const files = readWorkflowFiles(p.paths.workflowsDir);
    expect(Object.keys(files).sort()).toEqual(["greet.json", "greet/call_0.json"]);
    const bundle = loadWorkflowBundle(files, "greet", workflowLoadOptions(p.paths));
    expect(Object.keys(bundle.states).sort()).toEqual(["greet", "greet/call_0"]);
    expect(validateBundle(bundle).errors).toEqual([]);
    // A state its compile generates is found by id too — how a base or built-in layer's script loads.
    expect(workflowLoadOptions(p.paths).loadState!("greet/call_0")).toMatchObject({ label: expect.stringMatching(/^llm: Say hello to/) });
  });

  it("holds the code it imports to the approval a function module needs — it runs only once approved", async () => {
    const p = await open();
    const bundle = loadWorkflowBundle(readWorkflowFiles(p.paths.workflowsDir), "greet", workflowLoadOptions(p.paths));
    expect(moduleEntriesOf(bundle)).toEqual([canonicalModulePath(libFile)]);
    const run = async () =>
      executeWorkflow({
        bundle,
        inputs: { who: "ada" },
        registry: newRegistry(),
        prompt: buildPromptExecutor({ fakeRules: [{ promptIncludes: "ADA", output: "hello, ADA" }] }),
        scripts: scriptModuleOptions()!,
      });
    const refused = await run();
    expect(statusOfResult(refused)).toBe("failed");
    expect(JSON.stringify(refused)).toMatch(/shout\.ts/);

    userModules()!.approvals.approve(canonicalModulePath(libFile), moduleHash(LIB));
    const ran = await run();
    expect(statusOfResult(ran)).toBe("completed");
    expect((ran as { value?: unknown }).value).toEqual({ line: "hello, ADA" });
  });

  it("asks before the script's OWN code runs, by its content — and asks again once it changes (decision 0029 §1)", async () => {
    const p = await open();
    const scriptFile = canonicalModulePath(join(p.paths.workflowsDir, "greet.ts"));
    const bundle = loadWorkflowBundle(readWorkflowFiles(p.paths.workflowsDir), "greet", workflowLoadOptions(p.paths));
    expect(scriptFilesOf(bundle)).toEqual([scriptFile]);
    // Its import is agreed to; the script itself is not, so the run is a question, with the source shown.
    userModules()!.approvals.approve(canonicalModulePath(libFile), moduleHash(LIB));
    const refused = await snapshotWithModules(p, bundle).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(ApprovalRequired);
    expect((refused as ApprovalRequired).pending).toEqual([{ file: scriptFile, hash: moduleHash(SCRIPT), source: SCRIPT }]);

    userModules()!.approvals.approve(scriptFile, moduleHash(SCRIPT));
    await expect(snapshotWithModules(p, bundle)).resolves.toMatchObject({ hash: expect.any(String) });

    // An edit — by a person, or by an improver — is a new question, and says what was agreed before.
    const edited = SCRIPT.replace("Say hello to", "Greet");
    writeFileSync(join(p.paths.workflowsDir, "greet.ts"), edited, "utf8");
    expect(scriptApprovalsFor(userModules()!, [scriptFile])).toEqual([{ file: scriptFile, hash: moduleHash(edited), source: edited, previousHash: moduleHash(SCRIPT) }]);
  });

  it("runs agent() under the built-in agent preset — the first coding agent this machine has", async () => {
    // The presets JaiRA really ships, not the empty built-in layer every other test runs on.
    shippedLayer();
    const p = await open();
    writeFileSync(join(p.paths.workflowsDir, "fix.ts"), `export const meta = { name: "Fix" };
export default async function fix() { return await agent("fix the build"); }
`, "utf8");
    const bundle = loadWorkflowBundle(readWorkflowFiles(p.paths.workflowsDir), "fix", workflowLoadOptions(p.paths));
    // The model each call reached the executor with — after the preset chose.
    const seen: string[] = [];
    const leaf = {
      capabilities: { memoizable: true },
      metrics: { merge: (a: unknown) => a },
      start: (op: { config?: { model?: string } }) => {
        seen.push(op.config?.model ?? "");
        const record = { value: "fixed", model: "gpt-5.6-terra", messages: [] };
        return { events: [], result: Promise.resolve({ value: "fixed", metrics: { durationMs: 0 }, record } as unknown as ExecResult<ResolvedValue>), cancel: async () => undefined };
      },
    };
    const store = sessionStoreFor(p, { taskId: "t-1" });
    // A machine with Codex and nothing else: both Claude Code routes are passed over.
    const available = (model: string) => (model === "codex-cli/default" ? { available: true as const, route: "codex-cli" } : { available: false as const, why: "not set up here" });
    const result = await executeWorkflow({
      bundle,
      inputs: {},
      registry: newRegistry(),
      prompt: withNames({ names: () => namesIn(p.config), facts: () => ({ canAnswer: available }) }, leaf as never) as never,
      scripts: scriptModuleOptions()!,
      session: { sessions: store, records: store } as never,
    });
    expect(statusOfResult(result)).toBe("completed");
    expect(seen).toEqual(["codex-cli/default"]);
    // The call's record keeps the name it asked and why each line before the one that held did not.
    const [named] = [...namedAnswers(p, "t-1").values()];
    expect(named).toMatchObject({ asked: "agent", model: "gpt-5.6-terra" });
    expect(named!.picks[0]!.passed.map((line) => line.why)).toEqual([expect.stringContaining("not set up here"), expect.stringContaining("not set up here")]);
  });

  it("recompiles when a file it read changes, and reuses the compile while none has", async () => {
    const p = await open();
    const first = readWorkflowFiles(p.paths.workflowsDir)["greet.json"];
    expect(readWorkflowFiles(p.paths.workflowsDir)["greet.json"]).toBe(first);
    writeFileSync(join(p.paths.workflowsDir, "greet.ts"), SCRIPT.replace('"Greet"', '"Greet loudly"'), "utf8");
    expect(readWorkflowFiles(p.paths.workflowsDir)["greet.json"]).toMatchObject({ label: "Greet loudly" });
  });
});

/**
 * The same script in a process that has built no module pair — one that opened no project: a window on
 * an empty address, `jaira serve` (2026-11-20: "'session' cannot be a conversation: it does not take
 * one text input"). Nothing is prepared beforehand: needing the script compiles it, in this project's
 * context, and its code and what it imports are asked about and run as they are in a project.
 */
describe("a workflow script in a process that built no module pair", { timeout: 30_000 }, () => {
  const bare = (): Project => (project = openProject(dir, { baseDir: testHome() }));

  it("is compiled when it is needed — listed, loaded and validated — and the compile is reused", () => {
    const p = bare();
    expect(userModules()).toBeUndefined();
    expect(browseWorkflows(p).workflows.find((w) => w.rootId === "greet")).toMatchObject({ label: "Greet" });
    const files = readWorkflowFiles(p.paths.workflowsDir, { scripts: scriptContextOf(p.paths) });
    expect(Object.keys(files).sort()).toEqual(["greet.json", "greet/call_0.json"]);
    const bundle = loadWorkflowBundle(files, "greet", workflowLoadOptions(p.paths));
    expect(Object.keys(bundle.states).sort()).toEqual(["greet", "greet/call_0"]);
    expect(validateBundle(bundle).errors).toEqual([]);
    expect(readWorkflowFiles(p.paths.workflowsDir, { scripts: scriptContextOf(p.paths) })["greet.json"]).toBe(files["greet.json"]);
    // Nothing was built to get here.
    expect(userModules()).toBeUndefined();
  });

  it("asks before its own code and what it imports run, and runs once both are approved", async () => {
    const p = bare();
    const scriptFile = canonicalModulePath(join(p.paths.workflowsDir, "greet.ts"));
    const bundle = loadWorkflowBundle(readWorkflowFiles(p.paths.workflowsDir, { scripts: scriptContextOf(p.paths) }), "greet", workflowLoadOptions(p.paths));
    const asked = async (): Promise<string[]> => {
      const refused = await snapshotWithModules(p, bundle).catch((e: unknown) => e);
      return refused instanceof ApprovalRequired ? refused.pending.map((one) => one.file) : [];
    };
    expect(await asked()).toEqual([scriptFile]);
    scriptModulesFor(p.paths).approvals.approve(scriptFile, moduleHash(SCRIPT));
    expect(await asked()).toEqual([canonicalModulePath(libFile)]);
    scriptModulesFor(p.paths).approvals.approve(canonicalModulePath(libFile), moduleHash(LIB));
    await expect(snapshotWithModules(p, bundle)).resolves.toMatchObject({ hash: expect.any(String) });
    const ran = await executeWorkflow({
      bundle,
      inputs: { who: "ada" },
      registry: newRegistry(),
      prompt: buildPromptExecutor({ fakeRules: [{ promptIncludes: "ADA", output: "hello, ADA" }] }),
      scripts: scriptModuleOptions(p.paths)!,
    });
    expect(statusOfResult(ran)).toBe("completed");
    expect((ran as { value?: unknown }).value).toEqual({ line: "hello, ADA" });
  });
});

/**
 * The same script in one of the settings' newer layers (decision 0023, amended 2026-11-18): Just you's
 * `~/.jaira/personal/workflows/` is read as a project's `workflows/` is — compiled through the same
 * compiler and cache — and stands in front of the project's.
 */
describe("a workflow script in Just you", { timeout: 30_000 }, () => {
  const PLAIN = `export const meta = { name: "Hello", description: "Say hello." };

export default async function hello(who: string) {
  const line = await llm("Say hello to " + who);
  return { line };
}
`;

  it("is compiled, listed under its file in Just you, loaded in front of the project's, and runs", async () => {
    const personal = join(testHome(), "personal", "workflows");
    mkdirSync(personal, { recursive: true });
    writeFileSync(join(personal, "hello.ts"), PLAIN, "utf8");
    const p = await open();
    // The browser lists it as the workflow it is, under the file a person edits, in Just you.
    const browser = browseWorkflows(p);
    expect(browser.workflows.find((w) => w.rootId === "hello")).toMatchObject({ layer: "you", label: "Hello" });
    expect(browser.files.find((f) => f.stateId === "hello")).toMatchObject({ file: "hello.ts", layer: "you" });
    // A run loads its compiled states by id, from the project's own files and Just you's laid over them.
    const bundle = loadWorkflowBundle(readWorkflowFiles(p.paths.workflowsDir), "hello", workflowLoadOptions(p.paths));
    expect(Object.keys(bundle.states).sort()).toEqual(["hello", "hello/call_0"]);
    expect(validateBundle(bundle).errors).toEqual([]);
    const ran = await executeWorkflow({
      bundle,
      inputs: { who: "ada" },
      registry: newRegistry(),
      prompt: buildPromptExecutor({ fakeRules: [{ promptIncludes: "ada", output: "hello, ada" }] }),
      scripts: scriptModuleOptions()!,
    });
    expect(statusOfResult(ran)).toBe("completed");
    expect((ran as { value?: unknown }).value).toEqual({ line: "hello, ada" });
    // A project's state file of the same id is behind it.
    writeFileSync(join(p.paths.workflowsDir, "hello.json"), JSON.stringify({ label: "the project's" }), "utf8");
    const again = loadWorkflowBundle(readWorkflowFiles(p.paths.workflowsDir), "hello", workflowLoadOptions(p.paths));
    expect(again.states["hello"]?.label).toBe("Hello");
  });

  it("is refused, as in a project, beside a state file of the same id in the same layer", async () => {
    const personal = join(testHome(), "personal", "workflows");
    mkdirSync(personal, { recursive: true });
    writeFileSync(join(personal, "hello.ts"), PLAIN, "utf8");
    writeFileSync(join(personal, "hello.json"), JSON.stringify({ label: "a file too" }), "utf8");
    const p = await open();
    expect(() => loadWorkflowBundle(readWorkflowFiles(p.paths.workflowsDir), "hello", workflowLoadOptions(p.paths))).toThrow(/both define this state/);
  });
});
