/**
 * A project's setup run the way JaiRA runs commands. The runner is @declarative-ai/workspace-setup's,
 * and tested there; what is JaiRA's is its shell — the interpreter of each place, PowerShell's `>`
 * writing UTF-8, the folders a tool was installed in put first on the PATH natively only — and the
 * places a setup speaks of read as JaiRA's ExecEnvs.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { planSetupTarget, readSetupValue, type PlannedStep } from "@jaira/shared";
import { NodeExec } from "../src/exec";
import { execEnvOfPlace, execShell, placeOfExecEnv, runSetup } from "../src/setupRun";
import { machineExec } from "./installRig";

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function plan(value: unknown): PlannedStep[] {
  const read = readSetupValue(value);
  if (!read.ok) throw new Error(JSON.stringify(read.problems));
  const planned = planSetupTarget(read.file, "default", { name: "build-01", tags: ["linux", "mac"] });
  if (!planned.ok) throw new Error(JSON.stringify(planned.problems));
  return planned.steps;
}

const BOX = { container: "jaira-1a2b3c4d", user: "node", from: "devcontainer" as const };

describe("a setup run through JaiRA's shell", () => {
  it("runs each line on this machine, a file `>` writes reading as UTF-8, and says how a failing one exited", async () => {
    const dir = mkdtempSync(join(tmpdir(), "jaira-setup-"));
    made.push(dir);
    const log: string[] = [];
    const result = await runSetup(plan({ version: 1, default: [{ run: "echo made > made.txt" }, { run: "exit 4" }] }), {
      dir,
      shell: execShell(new NodeExec(), "windows"),
      exec: new NodeExec(),
      os: "linux",
      readFile: async () => undefined,
      tools: { check: async () => ({ known: false, satisfied: false }), ensure: async () => ({ ok: true, already: true }) },
      bring: async () => 0,
      checkout: async () => "",
      onOutput: (text) => log.push(text),
    });
    expect(readFileSync(join(dir, "made.txt"), "utf8").trim()).toBe("made");
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/exited 4/);
    expect(log.join("")).toContain("$ echo made > made.txt");
  });

  it("runs a line by the interpreter of its place, the folders off the PATH put first natively only", async () => {
    const exec = machineExec(() => ({}));
    const at = { cwd: "/w/app", pathFirst: ["/opt/x/bin"] };
    await execShell(exec, "windows", "linux")("make", { ...at, place: "machine" });
    await execShell(exec, { wsl: "Ubuntu" }, "linux")("make", { ...at, place: "machine" });
    await execShell(exec, "windows", "linux")("make", { ...at, place: BOX, env: { CI: "1" } });
    await execShell(exec, "windows", "win32")("echo x > x.txt", { ...at, cwd: "C:\\w\\app", place: "machine" });
    const [native, wsl, box, windows] = exec.calls;
    expect(native).toMatchObject({ file: "/bin/sh", args: ["-c", "make"], cwd: "/w/app", execEnv: "windows" });
    expect(native!.env!["PATH"]).toMatch(/^\/opt\/x\/bin:/);
    expect(wsl).toMatchObject({ file: "bash", args: ["-lc", "make"], execEnv: { wsl: "Ubuntu" } });
    expect(wsl!.env).toEqual({});
    expect(box).toMatchObject({ file: "sh", args: ["-lc", "make"], cwd: "/w/app", execEnv: BOX, env: { CI: "1" } });
    expect(windows).toMatchObject({ file: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-Command", "$PSDefaultParameterValues['Out-File:Encoding']='utf8';", "echo x > x.txt"] });
    expect(windows!.env!["PATH"]).toMatch(/^\/opt\/x\/bin;/);
  });

  it("reads a setup's place as an ExecEnv and back: the machine is whichever env its programs run in", () => {
    expect(execEnvOfPlace("machine", { wsl: "Ubuntu" })).toEqual({ wsl: "Ubuntu" });
    expect(execEnvOfPlace(BOX, "windows")).toBe(BOX);
    expect(placeOfExecEnv({ wsl: "Ubuntu" })).toBe("machine");
    expect(placeOfExecEnv("windows")).toBe("machine");
    expect(placeOfExecEnv(BOX)).toBe(BOX);
  });
});
