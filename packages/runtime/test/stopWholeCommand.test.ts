/**
 * A command line nobody watches, ended by a stop or by its time limit: what its shell started ends too. On
 * Linux `sh -c` forks even a single program, so it outlived its shell.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { NodeExec } from "../src/exec";
import { execShell } from "../src/setupRun";
import { createShellTool } from "../src/tools";

const made: string[] = [];
// After all of them, as they run at once: a folder gone early would hide what lived on.
afterAll(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

/** A folder with a program that says it has started, and 5 s later writes a file unless it was ended. */
function place(): { dir: string; line: string; started: () => Promise<void>; livedOn: () => Promise<boolean> } {
  const dir = mkdtempSync(join(tmpdir(), "jaira-stop-"));
  made.push(dir);
  writeFileSync(join(dir, "slow.cjs"), `const fs = require("fs"); fs.writeFileSync("started", ""); setTimeout(() => fs.writeFileSync("lived-on", ""), 5000);`);
  return {
    dir,
    line: "node slow.cjs",
    started: () => expect.poll(() => existsSync(join(dir, "started")), { timeout: 15_000 }).toBe(true),
    livedOn: async () => {
      await new Promise((done) => setTimeout(done, 5500));
      return existsSync(join(dir, "lived-on"));
    },
  };
}

describe.concurrent("a command line nobody watches", () => {
  it("is ended whole by a stop", async () => {
    const { dir, line, started, livedOn } = place();
    const abort = new AbortController();
    const running = createShellTool({ cwd: dir }).run({ command: line }, { abortSignal: abort.signal } as never);
    await started();
    abort.abort();
    await running;
    expect(await livedOn()).toBe(false);
  }, 40_000);

  it("is ended whole by its time limit", async () => {
    const { dir, line, started, livedOn } = place();
    const running = createShellTool({ cwd: dir, timeoutMs: 4000 }).run({ command: line }, {} as never);
    await started();
    expect(await running).toMatchObject({ timedOut: true });
    expect(await livedOn()).toBe(false);
  }, 40_000);

  it("is ended whole as a step of a workspace's setup", async () => {
    const { dir, line, started, livedOn } = place();
    const abort = new AbortController();
    const running = execShell(new NodeExec(), { execEnv: "windows" } as never)(line, { cwd: dir, place: "machine", pathFirst: [], abortSignal: abort.signal } as never);
    await started();
    abort.abort();
    expect(await running).toEqual({ ok: false, reason: "stopped" });
    expect(await livedOn()).toBe(false);
  }, 40_000);
});
