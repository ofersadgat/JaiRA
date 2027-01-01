/**
 * The sandbox (decision 0036): what a permission set comes to as paths and sites, the request MXC is
 * handed, the proxy a script's sites go through — and, where this Windows has MXC, a script held to them.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, get } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { normalizePath, parsePermissionSet, sandboxOf, type JairaSandboxConfig, type SandboxLimit } from "@jaira/shared";
import { approvalReasonOf, CommandGrants, compilePolicy, projectPolicy } from "../src/policy";
import { Mxc, mxcRequestOf, mxcStatusOf, quoted, type SandboxProvider } from "../src/mxc";
import { placeJudgeOf } from "../src/resourceJudges";
import { refusedPathsOf, ShellSandbox } from "../src/sandbox";
import { isLoopback, sandboxPolicyOf, type SandboxPolicy } from "../src/sandboxPolicy";
import { startSiteProxy } from "../src/sandboxProxy";
import { mayBeAsked, requestOf } from "../src/sandboxTools";
import { SessionProcesses } from "../src/sessionProcesses";
import { NodeExec } from "../src/exec";
import { createShellTool, type ToolOptions } from "../src/tools";
import { runForMachine, withMachines } from "../src/machineTools";

/** Not in the checkout: a Metro watching it ends when a folder it has just seen is gone. */
const base = normalizePath(mkdtempSync(join(realpathSync.native(tmpdir()), "jaira-sandbox-test-")));
const root = `${base}/project`;
const home = `${base}/jaira-home`;
const outside = `${base}/outside`;
const file = (path: string, text = path): string => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
  return path;
};

beforeAll(() => {
  file(`${root}/src/a.txt`, "a");
  file(`${root}/.env`, "SECRET");
  file(`${root}/deep/er/.env`, "SECRET");
  file(`${root}/private/p.txt`, "PRIVATE");
  file(`${root}/.jaira/settings.json`, "{}");
  file(`${outside}/o.txt`, "OUTSIDE");
  file(`${outside}/shut/s.txt`, "SHUT");
  file(`${home}/system/machine.key`, "KEY");
  file(`${home}/settings.json`, "{}");
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

const ALL_ON = sandboxOf(undefined).limits;
const PROJECT = { shell: "allow", read_file: { $PROJECT: "allow", "**/.env": "ask", "$PROJECT/private": "deny", "**": "ask" }, write_file: { $PROJECT: "allow", "$PROJECT/src": "deny", "**": "ask" }, web_fetch: "ask", other: "ask" };

const policyFor = (set: object, grants?: CommandGrants, at = root) => compilePolicy({}, { permissionSet: parsePermissionSet(set as never).permissionSet, workspaceRoot: at, ...(grants !== undefined ? { grants } : {}) });
const compiled = (set: object, over: { judged?: boolean; canAsk?: boolean; limits?: Partial<Record<SandboxLimit, boolean>>; grants?: CommandGrants; cwd?: string; at?: string; write?: string[]; sites?: string[] } = {}): Promise<SandboxPolicy> =>
  sandboxPolicyOf({
    limits: { ...ALL_ON, ...over.limits },
    judge: placeJudgeOf({ policy: policyFor(set, over.grants, over.at) }, {}),
    approved: { read: [], write: over.write ?? [], sites: over.sites ?? [] },
    judged: over.judged ?? false,
    canAsk: over.canAsk ?? false,
    root: over.at ?? root,
    cwd: over.cwd ?? over.at ?? root,
    baseDir: home,
    env: { PATH: "" },
  });

describe("what a permission set comes to", () => {
  it("opens what it allows, and keeps back what it asks about or denies inside that", async () => {
    const policy = await compiled(PROJECT);
    expect(policy.write).toEqual([root]);
    expect(policy.read).toEqual(expect.arrayContaining([`${root}/src`, `${root}/.jaira`]));
    expect(policy.blocked.filter((each) => each.startsWith(base)).sort()).toEqual([`${root}/.env`, `${root}/deep/er/.env`, `${root}/private`, home, `${home}/system`, ...[".claude", ".codex", ".mcp.json"].map((each) => `${root}/${each}`)].sort());
    // Listed on the way down to the project, by name alone — and never what is granted, which that would override.
    expect(policy.list).toContain(base);
    expect(policy.list).not.toContain(root);
    expect(policy).toMatchObject({ localhost: false, clipboard: { read: false, write: false }, sites: { any: false, none: true } });
  });

  it("keeps JaiRA's keys and settings whatever the set says, and whatever limit is off", async () => {
    for (const limits of [{}, { reading: false, writing: false }]) {
      const policy = await compiled({ shell: "allow", read_file: "allow", write_file: "allow", other: "allow" }, { limits });
      expect(policy.blocked).toContain(`${home}/system`);
      expect(policy.read).toEqual(expect.arrayContaining([home, `${root}/.jaira`]));
    }
  });

  it("opens the workspace a set leaves to JaiRA's judge to a line that was judged, and nowhere else", async () => {
    const set = { shell: "smart", read_file: { $PROJECT: "smart", "**/.env": "ask", "**": "smart" }, write_file: { "**": "smart", "**/.env": "ask" }, other: "smart" };
    const judged = await compiled(set, { judged: true });
    expect(judged.write).toEqual([root]);
    expect(judged.blocked).toEqual(expect.arrayContaining([`${root}/.env`, `${root}/deep/er/.env`]));
    expect((await compiled(set)).write).toEqual([]);
    // A function of the person's own is not JaiRA's judge.
    expect((await compiled({ ...set, read_file: { $PROJECT: "$PROJECT/functions/f.ts" }, write_file: { $PROJECT: "$PROJECT/functions/f.ts" } }, { judged: true })).write).toEqual([]);
  });

  it("reads source code a pattern about files of values names, and not the values", async () => {
    const at = `${base}/named`;
    for (const name of ["src/secrets.ts", "src/secrets.json", "src/aws-credentials", "src/keys.ts"]) file(`${at}/${name}`);
    const set = { shell: "allow", read_file: { $PROJECT: "allow", "**/*secrets.*": "ask", "**/*credentials*": "ask", "**/keys.*": "ask", "**": "ask" }, write_file: "ask", other: "ask" };
    expect((await compiled(set, { at })).blocked.filter((each) => each.startsWith(`${at}/src`)).sort()).toEqual([`${at}/src/aws-credentials`, `${at}/src/keys.ts`, `${at}/src/secrets.json`]);
    expect((await compiled({ ...set, read_file: { ...set.read_file, "**/*secrets.*": "deny" } }, { at })).blocked).toContain(`${at}/src/secrets.ts`);
  });

  it("keeps back a name before there is a file of it, and what others run commands from", async () => {
    const at = `${base}/fresh`;
    file(`${at}/package.json`, "{}");
    file(`${at}/packages/a/package.json`, "{}");
    file(`${at}/.claude/settings.json`, "{}");
    file(`${at}/.git/config`, "[core]\n\thooksPath = .husky/_\n");
    file(`${at}/.husky/pre-commit`, "x");
    const policy = await compiled(PROJECT, { at });
    expect(policy.blocked).toEqual(expect.arrayContaining(["", "/packages/a"].map((each) => `${at}${each}/.env`)));
    // The same rule said of this machine by its address (decision 0037); one of another machine is nothing here.
    const said = (host: string) => compiled({ ...PROJECT, read_file: { $PROJECT: "allow", [`jaira-machine://${host}/**/.env`]: "ask", "**": "ask" } }, { at });
    expect((await said("localhost")).blocked).toContain(`${at}/packages/a/.env`);
    expect((await said("mac")).blocked).not.toContain(`${at}/packages/a/.env`);
    expect(policy.read).toEqual(expect.arrayContaining([`${at}/.claude/settings.json`, `${at}/.husky`, `${at}/.git/config`]));
    // One in a folder that is there is kept from being made; of one that is not, the folder is.
    expect(policy.blocked).toEqual(expect.arrayContaining([`${at}/.claude/settings.local.json`, `${at}/.mcp.json`, `${at}/.codex`]));
  });

  it("says which tool's answer would open a path, where the set leaves it to be asked", async () => {
    const { asks } = await compiled(PROJECT);
    expect([`${root}/.env`, `${root}/src/a.txt`, `${root}/private/p.txt`, `${home}/system/machine.key`, `${root}/.jaira/settings.json`, `${root}/x`].map((path) => asks!(path))).toEqual(["read_file", undefined, undefined, undefined, undefined, undefined]);
    const sites = (await compiled(PROJECT, { canAsk: true })).sites;
    expect(sites).toMatchObject({ any: false, none: false });
    expect(sites.asks!("https://example.com/")).toBe(true);
    expect((await compiled({ ...PROJECT, web_fetch: "deny" }, { canAsk: true })).sites.none).toBe(true);
  });

  it("reads a script's request for a tool, and takes none for a shell", () => {
    expect(requestOf("stop_process\npid=42\nforce=true\nnote=a=b c\npath=C:/x\n")).toEqual({ tool: "stop_process", input: { pid: 42, force: true, note: "a=b c", path: "C:/x" } });
    expect(requestOf('\uFEFF{"tool":"write_file","input":{"path":"a","content":"x\\ny"}}')).toEqual({ tool: "write_file", input: { path: "a", content: "x\ny" } });
    expect(() => requestOf("x\nnothing")).toThrow("<name>=<value>");
    expect(() => requestOf('{"input":{}}')).toThrow("tool");
    expect(["stop_process", "read_file", "shell", "run_command", "mcp__x__y"].map(mayBeAsked)).toEqual([true, true, false, false, false]);
  });

  it("finds the files a command says it was refused", () => {
    const said = [
      "Error: EPERM: operation not permitted, open 'C:\\p\\.env'",
      "PermissionError: [Errno 13] Permission denied: 'sub\\\\b.txt'",
      "Get-Content : Access to the path 'C:\\p\\a long na\r\nme.txt' is denied.",
      "error: open(\"x\"): fine",
      "cat: notes/c.txt: Permission denied",
    ].join("\n");
    expect(refusedPathsOf(said, "C:/p").sort()).toEqual(["C:/p/.env", "C:/p/a long name.txt", "C:/p/notes/c.txt", "C:/p/sub/b.txt"]);
  });

  it("holds a command no set governs to the set its line is judged by", async () => {
    const policy = await sandboxPolicyOf({ limits: ALL_ON, judge: placeJudgeOf({ policy: compilePolicy(projectPolicy(), { workspaceRoot: root }) }, {}), root, cwd: root, baseDir: home, env: { PATH: "" } });
    expect(policy.blocked).toEqual(expect.arrayContaining([`${root}/.env`, `${root}/deep/er/.env`, `${home}/system`]));
    // It allows the rest of the disk, so what holds the project is granted, and the project with it.
    expect(policy.write.some((each) => root.startsWith(`${each}/`))).toBe(true);
    expect(policy.read).toContain(`${root}/.jaira`);
  });

  it("switches one limit off without the others", async () => {
    const reading = await compiled(PROJECT, { limits: { reading: false } });
    expect(reading.blocked).not.toContain(`${root}/.env`);
    expect(reading.write).toContain(root);
    expect(reading.read).toContain(`${root}/src`);
    const writing = await compiled(PROJECT, { limits: { writing: false } });
    // It may write wherever it may read: not where reading is still kept from it.
    expect(writing.read).not.toContain(`${root}/src`);
    expect(writing.blocked).toContain(`${root}/private`);
    expect(await compiled(PROJECT, { limits: { sites: false, localhost: false, clipboard: false } })).toMatchObject({ sites: { any: true }, localhost: true, clipboard: { read: true, write: true } });
  });

  it("takes in what this task's person has answered, and what the line was approved for", async () => {
    const grants = new CommandGrants();
    grants.remember("read_file", "allow", outside);
    expect((await compiled(PROJECT, { grants })).read).toContain(outside);
    expect((await compiled(PROJECT)).read).not.toContain(outside);
    const approved = await compiled(PROJECT, { write: [`${outside}/o.txt`, `${outside}/new.txt`, `${root}/.jaira/settings.json`] });
    expect(approved.write).toContain(`${outside}/o.txt`);
    expect(approved.absent).toEqual([`${outside}/new.txt`]);
    expect(approved.write).not.toContain(`${root}/.jaira/settings.json`);
  });

  it("reaches the sites the set allows, and this machine only where it says so", async () => {
    const some = await compiled({ ...PROJECT, web_fetch: { "*.npmjs.org": "allow", "github.com/mine/**": "allow", "**": "ask" } });
    expect(some.sites).toMatchObject({ any: false, none: false });
    expect(["https://registry.npmjs.org/", "https://github.com/", "https://example.com/"].map((url) => some.sites.allows(url))).toEqual([true, false, false]);
    expect(await compiled({ ...PROJECT, web_fetch: "allow" })).toMatchObject({ sites: { any: true }, localhost: true });
    expect(await compiled({ ...PROJECT, web_fetch: { "**": "allow", "evil.example": "deny", localhost: "ask" } })).toMatchObject({ sites: { any: false }, localhost: false });
    expect((await compiled(PROJECT, { sites: ["https://example.com/page"] })).sites.allows("https://example.com/other")).toBe(true);
  });

  it("opens the store a worktree commits to, and not what git runs from it", async () => {
    const main = `${base}/main`;
    const tree = `${base}/tree`;
    mkdirSync(main);
    const git = (...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: main, encoding: "utf8" });
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "a");
    git("worktree", "add", "-q", tree);
    const set = { shell: "allow", read_file: { [tree]: "allow", "**": "ask" }, write_file: { [tree]: "allow", "**": "ask" }, other: "ask" };
    const policy = await compiled(set, { at: tree });
    expect(policy.write.sort()).toEqual([`${main}/.git`, tree].sort());
    expect(policy.read).toEqual(expect.arrayContaining(["hooks", "config", "index", "HEAD"].map((each) => `${main}/.git/${each}`).filter(existsSync)));
  });
});

describe("the request MXC is handed", () => {
  const policy: SandboxPolicy = { write: ["C:/w"], read: ["C:/r"], blocked: ["C:/w/.env"], list: ["C:/"], absent: [], sites: { any: false, none: true, allows: () => false }, localhost: false, clipboard: { read: false, write: false } };
  const request = (over: Partial<SandboxPolicy> = {}, proxy?: string) => mxcRequestOf({ argv: ["powershell.exe", "-Command", 'echo "a b"'], cwd: "C:/w", env: { PATH: "x", TEMP: "C:/t", LOCALAPPDATA: "C:/l", https_proxy: "http://old" }, policy: { ...policy, ...over }, privateDir: "C:/p", ...(proxy !== undefined ? { proxy } : {}) }) as { process: { env: string[]; commandLine: string }; network: unknown; runtimeConfig?: unknown; ui: unknown };

  it("says the paths as Windows does, and leaves the container its own folders", () => {
    expect(request()).toMatchObject({ filesystem: { readwritePaths: ["C:\\w"], readonlyPaths: ["C:\\r"], deniedPaths: ["C:\\w\\.env"] }, process: { cwd: "C:\\w", commandLine: 'powershell.exe -Command "echo \\"a b\\""' } });
    expect(request().process.env).toEqual(["PATH=x", "https_proxy=http://old"]);
  });

  it("opens the network as far as the policy, and no further", () => {
    const shut = { egress: { default: "deny" }, ingress: { default: "deny", hostLoopback: "deny" } };
    const local = { egress: { default: "deny" }, ingress: { default: "allow", hostLoopback: "allow" } };
    expect(request().network).toEqual(shut);
    expect(request({ localhost: true }).network).toEqual(local);
    expect(request({ sites: { any: true, none: false, allows: () => true } }).network).toEqual({ ...shut, egress: { default: "allow" } });
    // Some sites: everything through the proxy, which MXC holds it to unless this machine is open to it.
    expect(request({}, "http://127.0.0.1:9")).toMatchObject({ network: local, runtimeConfig: { networkProxy: "http://127.0.0.1:9" } });
    expect(request({ localhost: true }, "http://127.0.0.1:9").runtimeConfig).toBeUndefined();
    expect(request({}, "http://127.0.0.1:9").process.env).toEqual(["PATH=x", "HTTP_PROXY=http://127.0.0.1:9", "HTTPS_PROXY=http://127.0.0.1:9", "NODE_USE_ENV_PROXY=1", "NO_PROXY="]);
  });

  it("quotes an argument so that it is read back as it was", () => {
    expect(["a", "", "a b", 'say "hi"', "C:\\dir with space\\", 'end\\"'].map(quoted)).toEqual(["a", '""', '"a b"', '"say \\"hi\\""', '"C:\\dir with space\\\\"', '"end\\\\\\""']);
  });

  it("is available only where Windows holds every limit", () => {
    const all = { baseContainerApiPresent: true, baseContainerSupportsDenyPaths: true, baseContainerSupportsEnumeratePaths: true, baseContainerSupportsIngressHostLoopbackAllow: true, baseContainerSupportsIdentitylessLoopbackProxy: true };
    expect(mxcStatusOf({ probes: all })).toEqual({ id: "mxc", available: true });
    expect(mxcStatusOf({ probes: { ...all, baseContainerSupportsDenyPaths: false } })).toMatchObject({ available: false, why: expect.stringContaining("Windows 11") });
    expect(mxcStatusOf(undefined).available).toBe(false);
  });
});

describe("the way out for a script's sites", () => {
  const closing: Array<() => void> = [];
  afterEach(() => closing.splice(0).forEach((each) => each()));
  const proxied = async (localhost: boolean, allowed: string): Promise<{ status: (url: string) => Promise<number>; tunnel: (host: string) => Promise<string>; refused: string[] }> => {
    const refused: string[] = [];
    const proxy = await startSiteProxy({ sites: { allows: (url) => url.includes(allowed) }, localhost, onRefused: (address) => refused.push(address) });
    closing.push(proxy.close);
    const at = new URL(proxy.url);
    return {
      refused,
      status: (url) => new Promise((resolve, reject) => get({ host: at.hostname, port: at.port, path: url, headers: { host: new URL(url).host } }, (answer) => (answer.resume(), resolve(answer.statusCode!))).on("error", reject)),
      tunnel: (host) =>
        new Promise((resolve, reject) => {
          const socket = connect(Number(at.port), at.hostname, () => socket.write(`CONNECT ${host} HTTP/1.1\r\n\r\n`));
          socket.once("data", (data) => (resolve(data.toString().split("\r\n")[0]!), socket.destroy())).once("error", reject);
        }),
    };
  };
  const site = async (): Promise<number> => {
    const server = createServer((_from, to) => to.end("hello"));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    closing.push(() => server.close());
    return (server.address() as AddressInfo).port;
  };

  it("lets through what the set allows and refuses the rest", async () => {
    const port = await site();
    const { status, tunnel, refused } = await proxied(true, "localhost");
    expect(await status(`http://localhost:${port}/x`)).toBe(200);
    expect(await tunnel(`localhost:${port}`)).toContain("200");
    expect(await status("http://example.invalid/")).toBe(403);
    expect(await tunnel("example.invalid:443")).toContain("403");
    expect(refused).toEqual(["http://example.invalid/", "https://example.invalid/"]);
  });

  it("refuses an allowed name that leads to this machine", async () => {
    const port = await site();
    const { status, tunnel } = await proxied(false, "localhost");
    expect(await status(`http://localhost:${port}/x`)).toBe(403);
    expect(await tunnel(`localhost:${port}`)).toContain("403");
    expect(["localhost:3000", "[::1]:80", "::1", "::", "127.9.9.9", "::ffff:127.0.0.1", "2606:4700::1", "fe80::1", "example.com"].map(isLoopback)).toEqual([true, true, true, true, true, true, false, false, false]);
  });
});

const setting = (config: JairaSandboxConfig) => () => sandboxOf({ sandbox: config });

describe("a command that cannot be held", () => {
  const absent: SandboxProvider = { id: "mxc", status: () => Promise.resolve({ id: "mxc", available: false, why: "Too old." }), hold: () => { throw new Error("held"); } };
  const run = async (options: ToolOptions, input: object = { command: "echo hi" }): Promise<Record<string, unknown>> => (await createShellTool(options).run(input as never, { workspace: { root } } as never)) as Record<string, unknown>;
  const never = { run: () => { throw new Error("a command was started"); } };

  it("is refused, and never run without the sandbox", async () => {
    const sandbox = new ShellSandbox({ setting: setting({ provider: "mxc" }), baseDir: home, provider: absent });
    expect(await run({ sandbox, exec: never })).toEqual({ error: expect.stringMatching(/not run.*Too old\./) });
    const shown: string[] = [];
    const ends: unknown[] = [];
    const terminals = { open: () => ({ output: (text: string) => shown.push(text), attach: () => undefined, ended: (end: unknown) => ends.push(end) }) };
    expect(await run({ sandbox, exec: never, terminals })).toHaveProperty("error");
    expect(await run({ sandbox, exec: never, terminals, processes: new SessionProcesses(never) }, { command: "echo hi", run_in_background: true })).toHaveProperty("error");
    expect([shown.length, ends.length]).toEqual([2, 2]);
    expect(await run({ sandbox, exec: never, execEnv: { wsl: "Ubuntu" } })).toEqual({ error: expect.stringContaining("WSL") });
  });

  it("runs as it always did where the setting is off", async () => {
    const seen: unknown[] = [];
    const exec = { run: (...args: unknown[]) => (seen.push(args), Promise.resolve({ code: 0, signal: null, stdout: "ok", stderr: "", command: "", timedOut: false, aborted: false })) };
    const off = new ShellSandbox({ setting: setting({ provider: "off" }), baseDir: home, provider: absent });
    expect(await run({ sandbox: off, exec })).toEqual(await run({ exec }));
    expect(seen[0]).toEqual(seen[1]);
  });
});

const mxc = new Mxc();
const available = (await mxc.status()).available;

describe.skipIf(!available)("a script held by MXC", () => {
  const shell = (set: object, config: JairaSandboxConfig["limits"] = {}, options: ToolOptions = {}, at = root, gate?: { check(tool: { name: string }, input: unknown): Promise<{ allow: boolean }> }) => {
    const policy = policyFor(set, undefined, at);
    const tool = createShellTool({ sandbox: new ShellSandbox({ setting: setting({ provider: "mxc", limits: config }), baseDir: home }), ...options });
    return async (command: string, more: object = {}): Promise<Record<string, unknown> & { stdout: string; stderr: string }> => {
      const input = { command, ...more };
      // Judged first, as the gate judges it: what the line is approved for is read off its decision.
      policy.scopeOf!({ name: "shell" } as never, input as never, undefined as never);
      return (await tool.run(input as never, { workspace: { root: at }, policy, ...(gate !== undefined ? { gate } : {}) } as never)) as never;
    };
  };
  /** Reads and writes from inside a program, where no line says what it does. */
  const script = (body: string, name = "t"): string => {
    file(`${root}/${name}.cjs`, `const fs=require("fs"),net=require("net");const t=(n,f)=>{try{console.log(n,"ok",String(f()).trim())}catch(e){console.log(n,"no",e.code)}};${body}`);
    return `& "${process.execPath}" ${name}.cjs`;
  };

  it("reads and writes what the set allows, and nothing else", async () => {
    // The names of what is outside can be listed, and nothing of it read; what the set names and denies, neither.
    const run = shell({ ...PROJECT, read_file: { ...PROJECT.read_file, [`${outside}/shut`]: "deny" } });
    const { stdout, note } = await run(
      script(
        `t("a",()=>fs.readFileSync("src/a.txt"));t("env",()=>fs.readFileSync(".env"));t("deep",()=>fs.readFileSync("deep/er/.env"));t("private",()=>fs.readFileSync("private/p.txt"));t("outside",()=>fs.readFileSync("${outside}/o.txt"));` +
          `t("key",()=>fs.readFileSync("${home}/system/machine.key"));t("write",()=>fs.writeFileSync("made.txt","x"));t("src",()=>fs.writeFileSync("src/a.txt","x"));t("settings",()=>fs.writeFileSync(".jaira/settings.json","x"));t("out",()=>fs.writeFileSync("${outside}/o.txt","x"));t("temp",()=>{const f=require("os").tmpdir()+"/x.txt";fs.writeFileSync(f,"x");return fs.readFileSync(f)});t("names",()=>fs.readdirSync("${outside}"));t("shut",()=>fs.readdirSync("${outside}/shut"));process.exitCode=3;console.error("EPERM")`,
      ),
    );
    expect(stdout.trim().split(/\r?\n/).map((line) => line.split(" ").slice(0, 2).join(" "))).toEqual(["a ok", "env no", "deep no", "private no", "outside no", "key no", "write ok", "src no", "settings no", "out no", "temp ok", "names ok", "shut no"]);
    expect(note).toContain("sandbox");
    expect(readFileSync(`${outside}/o.txt`, "utf8")).toBe("OUTSIDE");
  }, 60_000);

  it("passes the exit code, both streams and a long command through, and leaves nothing behind", async () => {
    const run = shell(PROJECT);
    expect(await run("[Console]::Error.WriteLine('err'); 'out'; exit 5")).toMatchObject({ exitCode: 5, stdout: expect.stringContaining("out"), stderr: expect.stringContaining("err") });
    expect((await run(`'${"x".repeat(28_000)}'.Length`)).stdout.trim()).toBe("28000");
    expect(existsSync(`${home}/system/sandbox`) ? execFileSync("cmd.exe", ["/d", "/c", "dir", "/b", join(home, "system", "sandbox")], { encoding: "utf8" }).trim() : "").toBe("");
  }, 60_000);

  it("runs what a project is worked on with: git, npm, a PowerShell script", async () => {
    const at = `${base}/repo`;
    mkdirSync(at);
    execFileSync("git", ["init", "-q", at]);
    file(`${at}/package.json`, JSON.stringify({ name: "x", version: "1.0.0", scripts: { hi: "node -e \"console.log(40+2)\"" } }));
    const run = shell(PROJECT, {}, {}, at);
    // `npm` is `npm.ps1`: whether it runs is the person's own script rule, the same in here as outside.
    const outside = execFileSync("powershell.exe", ["-NoProfile", "-Command", "Get-ExecutionPolicy"], { encoding: "utf8" }).trim();
    expect((await run("Get-ExecutionPolicy")).stdout.trim()).toBe(outside);
    expect(await run(outside === "Restricted" ? "npm.cmd run hi" : "npm run hi")).toMatchObject({ exitCode: 0, stdout: expect.stringContaining("42") });
    expect(await run("git add -A; git -c user.name=t -c user.email=t@example.invalid commit -q -m made; git log --format=%s")).toMatchObject({ exitCode: 0, stdout: expect.stringContaining("made") });
  }, 60_000);

  it("says why git did nothing where a hook of the repository's cannot start, and why Git Bash did not", async () => {
    const at = `${base}/hooked`;
    mkdirSync(at);
    execFileSync("git", ["init", "-q", at]);
    file(`${at}/.git/hooks/pre-commit`, "#!/bin/sh\nexit 0\n");
    const run = shell(PROJECT, {}, {}, at);
    expect(await run("git -c user.name=t -c user.email=t@example.invalid commit -q --allow-empty -m made")).toMatchObject({ exitCode: 1, note: expect.stringContaining("git hooks (pre-commit)") });
    expect((await run("git status --short"))["note"]).toBeUndefined();
    const bash = "C:/Program Files/Git/usr/bin/bash.exe";
    if (existsSync(bash)) expect(await run(`& '${bash}' -c 'echo hi'; $LASTEXITCODE`)).toMatchObject({ note: expect.stringContaining("Git Bash and the programs") });
  }, 60_000);

  it("writes a file its line was approved to write, though the script may not write there", async () => {
    const run = shell(PROJECT);
    expect(await run(`'made' > ${outside}/made.txt`)).toMatchObject({ exitCode: 0 });
    expect(readFileSync(`${outside}/made.txt`, "utf16le")).toContain("made");
    expect(await run(`if ($false) { 'x' > ${outside}/not.txt }`)).toMatchObject({ exitCode: 0 });
    expect(existsSync(`${outside}/not.txt`)).toBe(false);
  }, 60_000);

  it("reaches this machine, and a site its set does not name, only when that limit is off", async () => {
    const server = createServer((_from, to) => to.end("hello"));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const some = { ...PROJECT, web_fetch: { "example.invalid": "allow", "**": "ask" } };
    const ask = script(`const say=(n,p)=>p.then((r)=>r.text().then((t)=>console.log(n,r.status,t)),(e)=>console.log(n,"no",e.cause?.code));(async()=>{await say("local",fetch("http://127.0.0.1:${port}/"));await say("site",fetch("http://example.com/"));})()`, "net");
    try {
      const [none, held, open, line] = await Promise.all([shell(PROJECT)(ask), shell(some)(ask), shell(PROJECT, { localhost: false })(ask), shell(PROJECT)(`(Invoke-WebRequest -UseBasicParsing http://127.0.0.1:${port}/).StatusCode`)]);
      expect(none.stdout).not.toMatch(/200|hello/);
      // Through the proxy, which answers for itself — and MXC keeps the script from going round it.
      expect(held.stdout).toMatch(/local 403[^]*site 403/);
      expect(open.stdout).toContain("local 200 hello");
      expect(open.stdout).not.toMatch(/site 2/);
      // What the line itself says it fetches, it was approved for.
      expect(line.stdout.trim()).toBe("200");
    } finally {
      server.close();
    }
  }, 60_000);

  it("lets a line JaiRA's judge was asked about work in the project, under a set that judges everything", async () => {
    const run = shell({ shell: "smart", script: "smart", "runner:*": "smart", read_file: { $PROJECT: "smart", "**/.env": "ask", "**": "ask" }, write_file: { "**": "smart", "**/.env": "ask" }, other: "smart" });
    const { stdout } = await run(script(`t("a",()=>fs.readFileSync("src/a.txt"));t("write",()=>fs.writeFileSync("made2.txt","x"));t("env",()=>fs.readFileSync(".env"));t("outside",()=>fs.writeFileSync("${outside}/o.txt","x"))`, "judged"));
    expect(stdout.trim().split(/\r?\n/).map((each) => each.split(" ").slice(0, 2).join(" "))).toEqual(["a ok", "write ok", "env no", "outside no"]);
  }, 60_000);

  it("asks about a file it was stopped at, and runs again with what was allowed", async () => {
    const asked: unknown[] = [];
    const gate = (allow: boolean) => ({ check: (tool: { name: string }, input: unknown) => (asked.push([tool.name, input, approvalReasonOf(input)]), Promise.resolve({ allow })) });
    const shown: string[] = [];
    const ends: unknown[] = [];
    const terminals = { open: () => ({ output: (text: string) => shown.push(text), attach: () => undefined, ended: (end: unknown) => ends.push(end) }) };
    const read = script('fs.appendFileSync("runs.txt","x");console.log(fs.readFileSync(".env","utf8"))', "ask");
    const yes = await shell(PROJECT, {}, { terminals }, root, gate(true))(read);
    expect(yes).toMatchObject({ exitCode: 0, stdout: expect.stringContaining("SECRET"), note: expect.stringContaining("run again") });
    expect(asked).toEqual([["read_file", { path: `${root}/.env` }, expect.stringContaining("runs again from the start")]]);
    expect(readFileSync(`${root}/runs.txt`, "utf8")).toBe("xx");
    // One terminal, ended once.
    expect(ends).toEqual([expect.objectContaining({ exitCode: 0 })]);
    const no = await shell(PROJECT, {}, {}, root, gate(false))(read);
    expect(no.stdout).not.toContain("SECRET");
    expect(no).toMatchObject({ exitCode: 1, note: expect.stringContaining("did not allow") });
    // What the set denies is not asked about.
    asked.length = 0;
    await shell(PROJECT, {}, {}, root, gate(true))(script('fs.readFileSync("private/p.txt")', "deny"));
    expect(asked).toEqual([]);
  }, 60_000);

  it("runs a tool of JaiRA's a script asks for, where the gate lets it", async () => {
    const ran: unknown[] = [];
    const asked: unknown[] = [];
    const tools = (name: string): unknown => (name === "stop_process" || name === "read_file" ? { readOnly: name === "read_file", run: (input: unknown) => (ran.push([name, input]), Promise.resolve({ stopped: 'say "é"' })) } : undefined);
    const gate = { check: (tool: { name: string }, input: unknown) => (asked.push([tool.name, input, approvalReasonOf(input)]), Promise.resolve(tool.name === "stop_process" ? { allow: true } : { allow: false, reason: "you said no" })) };
    const run = shell(PROJECT, {}, { tools: tools as never }, root, gate as never);
    const line = script(
      `const {execSync}=require("child_process");const j=(a,input)=>{try{return "yes "+execSync("jaira-tool "+a,{encoding:"utf8",input}).trim()}catch(e){return "no "+e.status+" "+e.stderr.trim()}};` +
        `console.log(j("stop_process pid=4242"));console.log(j("stop_process json",JSON.stringify({pid:7,why:"a \\"b\\""})));console.log(j("read_file path=C:/x"));console.log(j("shell command=dir"));t("door",()=>fs.writeFileSync(process.env.JAIRA_TOOLS+"/answer/x","x"));t("client",()=>fs.writeFileSync(process.env.JAIRA_TOOLS+"/client.ps1","x"));console.log(process.env.JAIRA_TOOLS)`,
      "door",
    );
    const { stdout } = await run(line);
    const [first, second, third, fourth, answer, client, folder] = stdout.trim().split(/\r?\n/);
    expect(first).toBe('yes {"stopped":"say \\"é\\""}');
    expect(second).toMatch(/^yes/);
    expect(third).toBe("no 1 you said no");
    expect(fourth).toContain("no 1 JaiRA has no tool 'shell'");
    expect([answer, client]).toEqual([expect.stringContaining("no"), expect.stringContaining("no")]);
    expect(ran).toEqual([["stop_process", { pid: 4242 }], ["stop_process", { pid: 7, why: 'a "b"' }]]);
    expect(asked[0]).toEqual(["stop_process", { pid: 4242 }, expect.stringContaining("asks for this")]);
    expect(existsSync(folder!)).toBe(false);
  }, 60_000);

  it("carries a tool a script asks for to the machine its address names, after the same gate (decision 0037)", async () => {
    const self = { id: "id-desk", name: "desk", here: true as const };
    const mac = { id: "id-mac", name: "Mac", folders: { "~": "/Users/me" } };
    const carried: unknown[] = [];
    const asked: unknown[] = [];
    const wrapped = withMachines("read_file", { readOnly: true, run: () => Promise.reject(new Error("tried here")) } as never, { machines: { self, all: () => [self, mac] }, task: "t", run: (machine, call) => (carried.push([machine.id, call.tool, call.input]), Promise.resolve({ content: "theirs" })) });
    const gate = { check: (tool: { name: string }, input: { path: string }) => (asked.push([tool.name, input.path]), Promise.resolve({ allow: input.path.endsWith("yes.txt") })) };
    const run = shell(PROJECT, {}, { tools: ((name: string) => (name === "read_file" ? wrapped : undefined)) as never }, root, gate as never);
    const { stdout } = await run(script(`const {execSync}=require("child_process");for(const f of ["yes","no"])try{console.log(execSync("jaira-tool read_file path=jaira-machine://mac/~/"+f+".txt",{encoding:"utf8",stdio:"pipe"}).trim())}catch(e){console.log("no",e.status)}`, "machine"));
    expect(stdout.trim().split(/\r?\n/)).toEqual(['{"content":"theirs"}', "no 1"]);
    expect(asked).toEqual([["read_file", "jaira-machine://mac/~/yes.txt"], ["read_file", "jaira-machine://mac/~/no.txt"]]);
    expect(carried).toEqual([["id-mac", "read_file", { path: "/Users/me/yes.txt" }]]);
  }, 60_000);

  it("holds a command another machine asked for by this machine's setting, with nobody asked (decision 0037)", async () => {
    const line = script(`try{fs.writeFileSync(${JSON.stringify(`${root}/theirs.txt`)},"x");console.log("wrote")}catch(e){console.log(e.code)};try{fs.readFileSync(${JSON.stringify(`${home}/system/machine.key`)});console.log("read")}catch(e){console.log("kept")};try{fs.writeFileSync(${JSON.stringify(`${outside}/theirs.txt`)},"x");console.log("wrote")}catch(e){console.log("kept")}`, "theirs");
    const answer = (await runForMachine({ tool: "shell", input: { command: line, cwd: root }, task: "t" }, { baseDir: home, from: "id-mac", sandbox: new ShellSandbox({ setting: () => ({ provider: "mxc", limits: ALL_ON }), baseDir: home }) })) as { stdout: string };
    expect(answer.stdout?.trim().split(/\r?\n/), JSON.stringify(answer)).toEqual(["wrote", "kept", "kept"]);
  }, 60_000);

  it("holds a script's connection while the person is asked about the site, its time limit standing still", async () => {
    const server = createServer((_from, to) => to.end("hello"));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    const asked: string[] = [];
    const gate = (allow: boolean) => ({ check: async (tool: { name: string }) => (asked.push(tool.name), await new Promise((resolve) => setTimeout(resolve, 5000)), { allow }) });
    const set = { ...PROJECT, web_fetch: { "127.0.0.1": "ask", "**": "deny" } };
    const line = script(`(async()=>{for(const n of [1,2]){const r=await fetch("${url}");console.log(n,r.status)}})()`, "site");
    const terminals = { open: () => ({ output: () => undefined, attach: () => undefined, ended: () => undefined }) };
    try {
      const [yes, no] = await Promise.all([true, false].map((allow) => shell(set, {}, { terminals, timeoutMs: 4000 }, root, gate(allow))(line)));
      expect(yes).toMatchObject({ exitCode: 0, stdout: expect.stringMatching(/1 200\s+2 200/) });
      expect(no!.stdout).toMatch(/1 403\s+2 403/);
      // Once for the command, however many connections.
      expect(asked).toEqual(["web_fetch", "web_fetch"]);
    } finally {
      server.close();
    }
  }, 60_000);

  it("holds a background command for as long as it runs", async () => {
    const processes = new SessionProcesses(new NodeExec());
    const run = shell(PROJECT, {}, { processes });
    const started = await run(script(`setInterval(()=>t("env",()=>fs.readFileSync(".env")),200)`, "bg"), { run_in_background: true });
    expect(started).toMatchObject({ running: true });
    const pid = started["pid"] as number;
    try {
      await expect.poll(() => processes.read(pid, { tail: 50 }).output, { timeout: 15_000 }).toContain("env no");
      expect(processes.read(pid, { tail: 500 }).output).not.toContain("SECRET");
    } finally {
      processes.stop(pid);
    }
    await expect.poll(() => processes.get(pid)?.running, { timeout: 15_000 }).toBe(false);
  }, 60_000);
});
