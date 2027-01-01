/** A run the CLI starts is held as the app holds one (decision 0036), where this machine has a sandbox. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { testHome } from "@jaira/testing";
import { initProject } from "@jaira/persistence";
import { sandboxStatuses } from "@jaira/runtime";
import { runCli } from "../src/cli";

const available = (await sandboxStatuses()).some((each) => each.available);
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** What a script that reads `.env`, which no line says, comes to under a `sandbox` block. */
async function envRead(sandbox: object): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "jaira-cli-sandbox-"));
  dirs.push(dir);
  initProject(dir, testHome());
  writeFileSync(join(dir, ".env"), "SECRET");
  writeFileSync(join(dir, "look.cjs"), 'try{require("fs").readFileSync(".env");console.log("open")}catch{console.log("shut")}');
  writeFileSync(join(dir, ".jaira", "settings.json"), JSON.stringify({ sandbox }));
  const state = { label: "look", outputs: { stdout: { schema: { type: "string" }, binding: ".operation.output.stdout" } }, operation: { kind: "function", function: "run_command", args: { command: "node look.cjs" }, output: { stdout: { schema: { type: "string" } } } } };
  writeFileSync(join(dir, ".jaira", "workflows", "look.json"), JSON.stringify(state));
  let out = "";
  let err = "";
  await runCli(["--home", testHome(), "run", "--root", "look"], { cwd: dir, stdout: (t) => (out += t), stderr: (t) => (err += t) });
  return /open|shut/.exec(out)?.[0] ?? `${out}\n${err}`;
}

describe.skipIf(!available)("a command jaira runs", () => {
  it("is held by the project's sandbox, and not where a limit or the whole of it is off", async () => {
    // One after another: runs on one home share an engine.
    expect(await envRead({ provider: "mxc" })).toBe("shut");
    expect(await envRead({ provider: "mxc", limits: { reading: false } })).toBe("open");
    expect(await envRead({ provider: "off" })).toBe("open");
  });
});
