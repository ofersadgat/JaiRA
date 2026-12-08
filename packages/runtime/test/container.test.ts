/**
 * A workspace's container (decision 0027), with no Docker: a recording Exec stands in for docker. What
 * a command run inside becomes (`docker exec`, its cwd, its variables by name), the shell and dialect it
 * is judged and run in, JaiRA's container port over @declarative-ai/workspace-setup's (its name, docker
 * on the machine) — and the machine's own programs (git, the agents, their installers) staying on the
 * machine while the workspace's commands go in.
 */
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CONTAINER_RUN, CONTAINER_STOP, containerInvocation, resolveInvocation } from "../src/exec";
import { CONTAINER_PREFIX, workspaceContainerPort } from "../src/container";
import { containerNameFor, ensureContainer } from "../src/setupRun";
import { listExecutors, probeExecutor } from "../src/executors";
import { Git } from "../src/git";
import { checkTool, placed } from "../src/install";
import { mcpServersIn } from "../src/mcpServers";
import { containerRefusal, dialectFor, interpreterFor, isContainerEnv, isWslEnv, machineEnvOf, onMachine, pathFor, hostPathFor } from "../src/paths";
import type { ExecOptions } from "../src/exec";
import { LINUX_PATH, fakeFs, machineExec } from "./installRig";

const BOX = { container: "jaira-1a2b3c4d" } as const;
/**
 * A workspace runs in a container on a Mac or a Linux machine only (Windows is refused, and runs in
 * WSL instead): what such a host does with its own paths and its own docker is not something a Windows
 * host can be asked to show, so those cases are left to the hosts they describe.
 */
const POSIX_HOST = process.platform !== "win32";
const NO_SUCH = { code: 1, stderr: "Error: No such object: jaira-1a2b3c4d\n" };

describe("a command run inside a workspace's container", () => {
  it.runIf(POSIX_HOST)("goes through docker exec, at the same path, with its variables passed by name only", () => {
    const run = resolveInvocation("pnpm", ["install", "--frozen-lockfile"], { execEnv: BOX, cwd: "/w/app", env: { TOKEN: "s3cret", CI: "1" } });
    expect(run.file).toBe("docker");
    expect(run.argv.slice(0, 9)).toEqual(["exec", "-i", "-w", "/w/app", "-e", "TOKEN", "-e", "CI", "jaira-1a2b3c4d"]);
    expect(run.argv.slice(9, 12)).toEqual(["sh", "-c", CONTAINER_RUN]);
    expect(run.argv.slice(-3)).toEqual(["pnpm", "install", "--frozen-lockfile"]);
    // The values reach docker in its own environment, never on its command line.
    expect(resolveInvocation("pnpm", [], { execEnv: BOX, env: { TOKEN: "s3cret" } }).argv.join(" ")).not.toContain("s3cret");
    // A Dev Container's remoteUser, and no cwd when none was asked.
    expect(containerInvocation({ container: "f00d", user: "node" }, "id", ["-u"], {}, "linux", "ab12")).toEqual({
      file: "docker",
      argv: ["exec", "-i", "-u", "node", "f00d", "sh", "-c", CONTAINER_RUN, "jaira", "/tmp/.jaira-exec-ab12.pid", "id", "-u"],
      stop: { file: "docker", argv: ["exec", "-u", "node", "f00d", "sh", "-c", CONTAINER_STOP, "jaira", "/tmp/.jaira-exec-ab12.pid"] },
    });
    // Each run has a file of its own, so two runs' stops never reach each other.
    expect(resolveInvocation("ls", [], { execEnv: BOX }).argv).not.toEqual(resolveInvocation("ls", [], { execEnv: BOX }).argv);
  });

  it("is refused on a Windows host, and from inside WSL", () => {
    expect(() => containerInvocation(BOX, "ls", [], {}, "win32")).toThrow(/Mac or a Linux machine only/);
    expect(containerRefusal("darwin")).toBeUndefined();
    expect(containerRefusal("linux", { wsl: "Ubuntu" })).toMatch(/not from inside WSL/);
  });

  it("is posix, run by sh -lc, wherever the host is — and paths are the machine's", () => {
    for (const platform of ["darwin", "linux", "win32"]) {
      expect(interpreterFor(BOX, platform)).toEqual(["sh", "-lc"]);
      expect(dialectFor(BOX, platform)).toBe("posix");
    }
    expect(pathFor(BOX, "/w/app/src")).toBe("/w/app/src");
    expect(hostPathFor(BOX, "/w/app/src")).toBe("/w/app/src");
  });

  it("leaves native and WSL as they were", () => {
    expect(interpreterFor({ wsl: "Ubuntu" }, "win32")).toEqual(["bash", "-lc"]);
    expect(interpreterFor("windows", "linux")).toEqual(["/bin/sh", "-c"]);
    expect(interpreterFor("windows", "win32")[0]).toBe("powershell.exe");
    expect(dialectFor("windows", "win32")).toBe("powershell");
    expect(resolveInvocation("git", ["status"], { execEnv: { wsl: "Ubuntu" }, cwd: "C:\\w\\app" })).toEqual({ file: "wsl.exe", argv: ["-d", "Ubuntu", "--cd", "/mnt/c/w/app", "--", "git", "status"] });
    expect(isWslEnv({ wsl: "Ubuntu" })).toBe(true);
    expect(isContainerEnv({ wsl: "Ubuntu" })).toBe(false);
  });

  it("is not the machine: git, the agents and their servers stay where the machine runs them", async () => {
    expect(machineEnvOf(BOX)).toBe("windows");
    expect(machineEnvOf({ wsl: "Ubuntu" })).toEqual({ wsl: "Ubuntu" });
    expect(onMachine({ execEnv: BOX, other: 1 })).toEqual({ execEnv: "windows", other: 1 });
    // A layer merge may leave a machine's distro beside a workspace's container: the container is meant.
    expect(isWslEnv({ wsl: "Ubuntu", container: "c" } as never)).toBe(false);

    const exec = machineExec(() => ({ stdout: "main\n" }));
    await new Git({ exec, repoDir: "/w/app", execEnv: BOX }).currentBranch();
    expect(exec.calls[0]).toMatchObject({ file: "git", execEnv: "windows", cwd: "/w/app" });

    const servers = { pw: { command: "npx", args: ["@playwright/mcp"], env: {} } };
    expect(mcpServersIn(servers as never, BOX)).toBe(servers);

    const agent = listExecutors({}).find((info) => info.enabled && info.command !== undefined)!;
    const probed = machineExec(() => ({ stdout: "1.2.3\n" }));
    await probeExecutor(agent, { exec: probed, execEnv: BOX });
    expect(probed.calls.length).toBeGreaterThan(0);
    expect(probed.calls.every((call) => call.execEnv === "windows")).toBe(true);
  });
});

describe("the installer inside a container", () => {
  it("looks inside it with one sh, as it does inside WSL, and a root container needs no sudo", async () => {
    const exec = machineExec((file, args, options?: ExecOptions) => {
      if (file === "sh" && args[0] === "-c") return { stdout: "home\t/root\nuid\t0\ntool\tapt-get\t/usr/bin/apt-get\n" };
      return undefined;
    });
    const check = await checkTool({ tool: "jq" }, { ...placed({ exec, execEnv: BOX }), deps: fakeFs({ platform: "darwin", path: LINUX_PATH, files: {} }) });
    expect(exec.calls[0]).toMatchObject({ file: "sh", execEnv: BOX });
    expect(check.satisfied).toBe(false);
    expect(check.plan).toMatchObject({ method: "apt" });
    expect(check.plan?.needsPassword).not.toBe(true);
  });
});

describe("JaiRA's workspace container", () => {
  // Making one is @declarative-ai/workspace-setup's, and tested there; what is JaiRA's is its name, where
  // docker runs, and what the port hands back.
  it("is named jaira-<hash> as JaiRA's always were, docker run natively, and its installer asked by ExecEnv", async () => {
    const recorded: unknown[] = [];
    const toolsFor: unknown[] = [];
    const exec = machineExec((_file, args) => (args[0] === "inspect" ? NO_SUCH : {}));
    const port = workspaceContainerPort({
      dir: "/w/app",
      mounts: ["/w/.jaira-worktrees/app"],
      exec,
      machine: "windows",
      platform: "linux",
      makeDir: () => undefined,
      record: (env) => void recorded.push(env),
      tools: (env) => (toolsFor.push(env), { check: async () => ({ known: true, satisfied: true }), ensure: async () => ({ ok: true, already: true }) }),
    });
    const up = await port.up({ kind: "docker", image: "node:22" }, { onOutput: () => undefined });
    if (!up.ok) throw new Error(up.reason);
    expect(up.place).toEqual({ container: containerNameFor("/w/app", CONTAINER_PREFIX), from: "docker" });
    expect(up.place.container).toMatch(/^jaira-[0-9a-f]{8}$/);
    expect(exec.calls.every((call) => call.file === "docker" && call.execEnv === "windows")).toBe(true);
    expect(exec.calls.at(-1)!.args).toContain("/w/.jaira-worktrees/app:/w/.jaira-worktrees/app");
    await port.use(up.place);
    expect(recorded).toEqual([up.place]);
    port.tools(up.place);
    port.tools("machine");
    expect(toolsFor).toEqual([up.place, "windows"]);
  });

  it("is refused from inside WSL, and the machine's installer is WSL's", async () => {
    const exec = machineExec(() => ({}));
    const toolsFor: unknown[] = [];
    const port = workspaceContainerPort({
      dir: "/w/app",
      exec,
      machine: { wsl: "Ubuntu" },
      platform: "linux",
      record: () => undefined,
      tools: (env) => (toolsFor.push(env), { check: async () => ({ known: false, satisfied: false }), ensure: async () => ({ ok: true, already: true }) }),
    });
    expect(await port.up({ kind: "docker", image: "node:22" }, { onOutput: () => undefined })).toMatchObject({ ok: false, reason: expect.stringMatching(/WSL/) });
    expect(exec.calls).toHaveLength(0);
    port.tools("machine");
    expect(toolsFor).toEqual([{ wsl: "Ubuntu" }]);
  });

  it("is kept up by the package's ensureContainer, through JaiRA's Exec", async () => {
    const stopped = machineExec((_file, args) => (args[0] === "inspect" ? { stdout: "false\tnode:22\t/jaira-1a2b3c4d\n" } : {}));
    expect(await ensureContainer(BOX, { exec: stopped, platform: "linux" })).toEqual({ ok: true, started: true });
    expect(stopped.calls.at(-1)!.args).toEqual(["start", "jaira-1a2b3c4d"]);
  });
});

describe("what runs around a command inside the container, run by a shell here", () => {
  // Docker is not needed to try the two scripts: they are sh, run here as they run in the container.
  // This machine may have no `setsid` (a Mac): a stand-in that does what util-linux's does is put first.
  const shell = (): { dir: string; env: NodeJS.ProcessEnv } => {
    const dir = mkdtempSync(join(tmpdir(), "jaira-box-"));
    const has = spawnSync("sh", ["-c", "command -v setsid"]).status === 0;
    if (!has) {
      writeFileSync(join(dir, "setsid"), "#!/usr/bin/perl\nuse POSIX;\nPOSIX::setsid();\nexec @ARGV or die;\n");
      chmodSync(join(dir, "setsid"), 0o755);
    }
    return { dir, env: { ...process.env, PATH: `${dir}:${process.env.PATH ?? ""}` } };
  };

  it.skipIf(process.platform === "win32")("hands the command its stdin and gives back its exit code, leaving no file behind", () => {
    const { dir, env } = shell();
    const pid = join(dir, "run.pid");
    const done = spawnSync("sh", ["-c", CONTAINER_RUN, "jaira", pid, "sh", "-c", "cat; exit 3"], { input: "hello", env, encoding: "utf8" });
    expect(done.stdout).toBe("hello");
    expect(done.status).toBe(3);
    expect(existsSync(pid)).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });

  it.skipIf(process.platform === "win32")("is ended by the stop with everything it started, and the stop after it has ended does nothing", async () => {
    const { dir, env } = shell();
    const pid = join(dir, "run.pid");
    const inner = join(dir, "inner.pid");
    const run = spawn("sh", ["-c", CONTAINER_RUN, "jaira", pid, "sh", "-c", `sleep 30 & echo $! > ${inner}; wait`], { env, stdio: "ignore" });
    const ended = new Promise<number | null>((resolve) => run.on("exit", (code, signal) => resolve(code ?? (signal !== null ? -1 : null))));
    const started = Date.now();
    while (!(existsSync(pid) && existsSync(inner) && readFileSync(inner, "utf8").trim() !== "")) {
      if (Date.now() - started > 5000) throw new Error("the command never started");
      await new Promise((r) => setTimeout(r, 25));
    }
    const sleeper = Number(readFileSync(inner, "utf8").trim());
    expect(spawnSync("sh", ["-c", CONTAINER_STOP, "jaira", pid], { env }).status).toBe(0);
    expect(await ended).toBe(143);
    const alive = (p: number): boolean => {
      try {
        process.kill(p, 0);
        return true;
      } catch {
        return false;
      }
    };
    expect(alive(sleeper)).toBe(false);
    expect(existsSync(pid)).toBe(false);
    // Stopped twice, or once it has ended: nothing to stop, and no error.
    expect(spawnSync("sh", ["-c", CONTAINER_STOP, "jaira", pid], { env }).status).toBe(0);
    rmSync(dir, { recursive: true, force: true });
  }, 15_000);
});
