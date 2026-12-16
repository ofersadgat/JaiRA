/**
 * Which agent an executor is, and its check asked about the install (`agentInstall.ts`, `executors.ts`).
 * How each agent is installed and updated is the framework's, and tested there
 * (`@mist-weaver-framework/connections`' `agentInstall`, `installChain` and `gitClis` tests); what is
 * pinned here is JaiRA's part: a built-in kind or a generic CLI's program names the agent, and an
 * executor's probe carries what the framework's check found. A table of file systems stands in for the
 * machine.
 */
import { posix, win32 } from "node:path";
import { describe, expect, it } from "vitest";
import type { ExecutorInfo } from "@jaira/shared";
import type { Exec } from "../src/exec";
import { agentPackageOf, installAgent } from "../src/agentInstall";
import type { InstallDeps } from "../src/install";
import { probeExecutor } from "../src/executors";

const HOME = "/Users/me";

/** A file system as a table: a path is a file, or a link to another path (which may be gone). */
function fakeFs(options: { platform?: NodeJS.Platform; home?: string; path: string[]; files: Record<string, "file" | { link: string }>; env?: Record<string, string> }): InstallDeps {
  const platform = options.platform ?? "darwin";
  const path = platform === "win32" ? win32 : posix;
  const resolve = (p: string, depth = 0): string | undefined => {
    const entry = options.files[p];
    if (entry === undefined || depth > 20) return undefined;
    return entry === "file" ? p : resolve(path.resolve(path.dirname(p), entry.link), depth + 1);
  };
  return {
    platform,
    home: options.home ?? HOME,
    pathDirs: options.path,
    env: options.env ?? {},
    lexists: (p) => options.files[p] !== undefined,
    realpath: (p) => resolve(p),
    readlink: (p) => {
      const entry = options.files[p];
      return entry !== undefined && entry !== "file" ? entry.link : undefined;
    },
    isFile: (p) => resolve(p) !== undefined,
  };
}

/** The usual Mac: curl and bash where the system keeps them. */
const SYSTEM = { "/usr/bin/curl": "file", "/bin/bash": "file" } as const;

const CLAUDE_CLI: ExecutorInfo = { name: "claude-cli", kind: "cli", enabled: true, command: "claude", credentialUse: "none", policyEnforcement: "callback" };

describe("which agent an executor is", () => {
  it("knows a generic CLI by its program, whatever it is called", () => {
    const generic = (command: string): ExecutorInfo => ({ name: "my-agent", kind: "generic", enabled: true, command, credentialUse: "optional", policyEnforcement: "none" });
    expect(agentPackageOf(generic("opencode"))?.binary).toBe("opencode");
    expect(agentPackageOf(generic("/opt/homebrew/bin/gemini"))?.binary).toBe("gemini");
    expect(agentPackageOf(generic("C:\\Users\\me\\.local\\bin\\muse.exe"))?.binary).toBe("muse");
    expect(agentPackageOf(generic("agy"))?.binary).toBe("agy");
    expect(agentPackageOf(generic("aider"))).toBeUndefined();
    expect(agentPackageOf(CLAUDE_CLI)?.binary).toBe("claude");
  });

  it("refuses to install one it does not know, by its name here", async () => {
    const exec: Exec = { run: () => Promise.reject(new Error("not run")) };
    const aider: ExecutorInfo = { name: "aider", kind: "generic", enabled: true, command: "aider", credentialUse: "optional", policyEnforcement: "none" };
    expect(await installAgent(aider, "npm", { exec, deps: fakeFs({ path: [], files: {} }) })).toEqual({ ok: false, reason: "JaiRA does not know how to install aider" });
  });
});

describe("the probe, asked about the install", () => {
  it("offers the install for a claude that is not here, and says where to do it", async () => {
    const deps = fakeFs({ path: ["/usr/bin", "/bin"], files: { ...SYSTEM } });
    const exec: Exec = { run: () => Promise.reject(new Error("spawn claude ENOENT")) };
    const result = await probeExecutor(CLAUDE_CLI, { exec, install: deps });
    expect(result.status).toBe("failed");
    expect(result.fix).toBe("install it from Settings → Connections → Agents, or point JaiRA at its full path");
    expect(result.install?.install?.[0]?.method).toBe("native");
    // The install menu's steps call it what its row does.
    expect(JSON.stringify(result.install?.choices)).toContain("Claude (cli)");
  });

  it("names the path a claude is installed at when this app's PATH does not reach it", async () => {
    const deps = fakeFs({
      path: ["/usr/bin", "/bin"],
      files: { ...SYSTEM, [`${HOME}/.local/bin/claude`]: { link: `${HOME}/.local/share/claude/versions/2.1.150` }, [`${HOME}/.local/share/claude/versions/2.1.150`]: "file" },
    });
    const exec: Exec = { run: () => Promise.reject(new Error("spawn claude ENOENT")) };
    const result = await probeExecutor(CLAUDE_CLI, { exec, install: deps });
    expect(result.detail).toBe(`'claude' is installed at ${HOME}/.local/bin/claude, which JaiRA's PATH does not reach`);
    expect(result.install).toMatchObject({ onPath: false, method: "native" });
  });

  it("carries how a working claude was installed, beside its version and login", async () => {
    const deps = fakeFs({
      path: [`${HOME}/.local/bin`, "/usr/bin", "/bin"],
      files: { ...SYSTEM, [`${HOME}/.local/bin/claude`]: { link: `${HOME}/.local/share/claude/versions/2.1.150` }, [`${HOME}/.local/share/claude/versions/2.1.150`]: "file" },
    });
    const exec: Exec = {
      run: (_file, args) =>
        Promise.resolve({
          code: 0,
          signal: null,
          stdout: args[0] === "--version" ? "2.1.150 (Claude Code)\n" : JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "me@example.com" }),
          stderr: "",
          command: "claude",
          timedOut: false,
          aborted: false,
        }),
    };
    const result = await probeExecutor(CLAUDE_CLI, { exec, install: deps });
    expect(result).toMatchObject({ name: "claude-cli", status: "ok", version: "2.1.150 (Claude Code)", install: { method: "native", update: { display: "claude update" } } });
  });

  it("looks nothing up unless asked — every probe without it is as it was", async () => {
    const exec: Exec = { run: () => Promise.reject(new Error("spawn claude ENOENT")) };
    expect((await probeExecutor(CLAUDE_CLI, { exec })).install).toBeUndefined();
  });

  it("looks nothing up for a generic CLI JaiRA cannot install, and asks only its version", async () => {
    const asked: string[][] = [];
    const exec: Exec = {
      run: (file, args) => {
        asked.push([file, ...args]);
        return Promise.resolve({ code: 0, signal: null, stdout: "aider 0.9\n", stderr: "", command: file, timedOut: false, aborted: false });
      },
    };
    const aider: ExecutorInfo = { name: "aider", kind: "generic", enabled: true, command: "aider", credentialUse: "optional", policyEnforcement: "none" };
    const result = await probeExecutor(aider, { exec, install: fakeFs({ path: ["/usr/bin"], files: { "/usr/bin/aider": "file" } }) });
    expect(result).toEqual({ name: "aider", status: "ok", detail: "'aider' responded", version: "aider 0.9" });
    expect(asked).toEqual([["aider", "--version"]]);
  });
});
