/**
 * Making a workspace folder with real git in temporary folders: a clone, a copy of a checkout as it is
 * (its unpushed commit, staged and unstaged changes and new files — and nothing git ignores), a copy of
 * a checkout with no remote, and the ignored files Bring carries.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { NodeExec } from "../src/exec";
import type { RemoteRoute } from "../src/sshAccess";
import {
  checkoutRepository,
  checkoutState,
  cloneRepository,
  collectIgnored,
  excludeFromWorkspace,
  packCheckout,
  patternTest,
  removeMatching,
  unpackCheckout,
  writeFiles,
  writeSetupFile,
} from "../src/workspaceMake";

const exec = new NodeExec();
const made: string[] = [];

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), "jaira-make-"));
  made.push(dir);
  return dir;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } }).trim();
}

/** A bare "forge" repository with one commit on main, and a working clone of it. */
function forgeAndClone(): { bare: string; work: string } {
  const root = scratch();
  const seed = join(root, "seed");
  mkdirSync(seed);
  git(seed, "init", "-q", "-b", "main");
  writeFileSync(join(seed, "README.md"), "hello\n");
  writeFileSync(join(seed, ".gitignore"), "node_modules/\n.env*.local\n");
  git(seed, "add", ".");
  git(seed, "commit", "-q", "-m", "first");
  const bare = join(root, "forge.git");
  git(root, "clone", "-q", "--bare", seed, bare);
  const work = join(root, "work");
  git(root, "clone", "-q", bare, work);
  return { bare, work };
}

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("making a workspace from a forge", () => {
  it("clones into a new folder and refuses one that is not empty", async () => {
    const { bare } = forgeAndClone();
    const target = join(scratch(), "nested", "atlas");
    const said: string[] = [];
    await cloneRepository({ url: bare, dir: target, branch: "main" }, { exec, onOutput: (t) => said.push(t) });
    expect(readFileSync(join(target, "README.md"), "utf8")).toBe("hello\n");
    expect(said.join("")).toContain("git clone --branch main");
    await expect(cloneRepository({ url: bare, dir: target }, { exec })).rejects.toThrow(/not empty/);
  });
});

// Dozens of git commands each: two seconds alone, past the suite's 30 when every worker spawns at once on
// Windows, where starting a process is the slow part.
describe("copying a checkout as it is", { timeout: 90_000 }, () => {
  it("brings the unpushed commit, staged and unstaged changes and new files — and nothing git ignores", async () => {
    const { work } = forgeAndClone();
    git(work, "checkout", "-q", "-b", "feature/maps");
    writeFileSync(join(work, "maps.ts"), "export const x = 1;\n");
    git(work, "add", "maps.ts");
    git(work, "commit", "-q", "-m", "maps");
    writeFileSync(join(work, "README.md"), "hello\nstaged\n");
    git(work, "add", "README.md");
    writeFileSync(join(work, "README.md"), "hello\nstaged\nunstaged\n");
    writeFileSync(join(work, "notes.txt"), "new\n");
    mkdirSync(join(work, "node_modules"));
    writeFileSync(join(work, "node_modules", "big.js"), "x");
    writeFileSync(join(work, ".env.local"), "SECRET=1\n");

    const state = await checkoutState(work, { exec });
    expect(state).toMatchObject({ branch: "feature/maps", ahead: 1, changed: 1, untracked: 1, remoteName: "origin" });

    const pack = await packCheckout(work, { exec });
    expect(pack.bundle).toBeDefined();
    expect(pack.untracked.map((f) => f.path)).toEqual(["notes.txt"]);
    const target = join(scratch(), "atlas-1");
    await unpackCheckout(JSON.parse(JSON.stringify(pack)), target, { exec });

    expect(git(target, "rev-parse", "HEAD")).toBe(state.head);
    expect(git(target, "symbolic-ref", "--short", "HEAD")).toBe("feature/maps");
    expect(readFileSync(join(target, "README.md"), "utf8")).toBe("hello\nstaged\nunstaged\n");
    expect(git(target, "diff", "--cached", "--name-only")).toBe("README.md");
    expect(readFileSync(join(target, "notes.txt"), "utf8")).toBe("new\n");
    expect(existsSync(join(target, "node_modules"))).toBe(false);
    expect(existsSync(join(target, ".env.local"))).toBe(false);
    expect(git(target, "remote", "get-url", "origin")).toBe(git(work, "remote", "get-url", "origin"));
  });

  it("copies a checkout with no remote whole, from its own commits", async () => {
    const dir = scratch();
    git(dir, "init", "-q", "-b", "main");
    writeFileSync(join(dir, "a.txt"), "a\n");
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "a");
    const pack = await packCheckout(dir, { exec });
    expect(pack.bundleAll).toBe(true);
    const target = join(scratch(), "copy");
    await unpackCheckout(pack, target, { exec });
    expect(git(target, "remote")).toBe("");
    expect(readFileSync(join(target, "a.txt"), "utf8")).toBe("a\n");
  });
});

describe("a copy whose source names its remote in a way this machine cannot use", () => {
  /** A ladder that hands out these routes in order, recording each failure it was told about. */
  function ladderOf(...routes: (RemoteRoute | undefined)[]): { told: string[]; routes: (remote: string) => { next(failure: string): Promise<RemoteRoute | undefined> } } {
    const told: string[] = [];
    return { told, routes: () => ({ next: (failure) => (told.push(failure), Promise.resolve(routes.shift())) }) };
  }

  // Opening a Mac's checkout on Windows cloned `git@gitlab.com:org/repo.git` there, and Windows had
  // never trusted gitlab.com's host key: "Cloning failed: and the repository exists."
  it("walks the routes it is given until one clones, and keeps that one's remote and config in the copy", async () => {
    const { bare, work } = forgeAndClone();
    writeFileSync(join(work, "notes.txt"), "new\n");
    const pack = await packCheckout(work, { exec });
    const unreachable = join(scratch(), "only-on-the-source.git");
    pack.state.remote = unreachable;
    const ladder = ladderOf({ url: join(scratch(), "nor-this.git"), how: "a second way" }, { url: bare, how: "a third way", config: { "core.sshCommand": "ssh -i key" } });
    const said: string[] = [];
    const target = join(scratch(), "copy");
    await unpackCheckout(pack, target, { exec, onOutput: (t) => said.push(t), routes: ladder.routes });
    expect(ladder.told).toHaveLength(2);
    expect(git(target, "remote", "get-url", "origin")).toBe(bare);
    expect(git(target, "config", "core.sshCommand")).toBe("ssh -i key");
    expect(git(target, "rev-parse", "HEAD")).toBe(pack.state.head);
    expect(readFileSync(join(target, "notes.txt"), "utf8")).toBe("new\n");
    expect(said.join("")).toContain(`${unreachable} cannot be reached from this machine as the source names it`);
    expect(said.join("")).toContain(`Cloning ${bare} a third way instead.`);
  });

  it("says every reason when no route clones, and the first alone when there is no other route", async () => {
    const { work } = forgeAndClone();
    const pack = await packCheckout(work, { exec });
    pack.state.remote = join(scratch(), "gone.git");
    const second = join(scratch(), "also-gone.git");
    const failed = unpackCheckout(pack, join(scratch(), "copy"), { exec, routes: ladderOf({ url: second, how: "a second way" }).routes });
    await expect(failed).rejects.toThrow(/^Cloning failed: .*gone\.git.*\n.* a second way failed too: /);
    await expect(unpackCheckout(pack, join(scratch(), "copy"), { exec, routes: ladderOf().routes })).rejects.toThrow(/^Cloning failed: (?!.*failed too)/);
  });
});

describe("a copy of a branch the remote no longer has", () => {
  // mist-server's task/01-ios-build-and-platform followed origin/task/01-…, deleted on GitLab after its
  // merge; the Mac's own origin/… was never pruned. Every route was tried and each failed "Remote branch
  // task/01-ios-build-and-platform not found in upstream origin".
  it("bounds the commits it packs by the branches the remote has now, not the source's stale copy of them", async () => {
    const { bare, work } = forgeAndClone();
    git(work, "checkout", "-q", "-b", "task/01");
    writeFileSync(join(work, "one.txt"), "1\n");
    git(work, "add", ".");
    git(work, "commit", "-q", "-m", "one");
    git(work, "push", "-q", "-u", "origin", "task/01");
    writeFileSync(join(work, "two.txt"), "2\n");
    git(work, "add", ".");
    git(work, "commit", "-q", "-m", "two");
    git(bare, "branch", "-D", "task/01");
    expect(git(work, "rev-parse", "--abbrev-ref", "@{u}")).toBe("origin/task/01");

    const pack = await packCheckout(work, { exec });
    expect(pack.upstreamGone).toBe("origin/task/01");
    expect(pack.state.upstream).toBeUndefined();
    expect(pack.state.ahead).toBe(2);
    const said: string[] = [];
    const told: string[] = [];
    const target = join(scratch(), "copy");
    await unpackCheckout(JSON.parse(JSON.stringify(pack)), target, { exec, onOutput: (t) => said.push(t), routes: () => ({ next: (failure) => (told.push(failure), Promise.resolve(undefined)) }) });
    expect(told).toEqual([]);
    expect(said.join("")).not.toContain("--branch");
    expect(git(target, "symbolic-ref", "--short", "HEAD")).toBe("task/01");
    expect(git(target, "rev-parse", "HEAD")).toBe(git(work, "rev-parse", "HEAD"));
    expect(readFileSync(join(target, "one.txt"), "utf8")).toBe("1\n");
  });

  it("clones the default branch on the same route when the remote answers it has no such branch", async () => {
    const { bare, work } = forgeAndClone();
    git(work, "checkout", "-q", "-b", "task/02");
    writeFileSync(join(work, "two.txt"), "2\n");
    git(work, "add", ".");
    git(work, "commit", "-q", "-m", "two");
    git(work, "push", "-q", "-u", "origin", "task/02");
    const pack = await packCheckout(work, { exec });
    expect(pack.state.upstream).toBe("origin/task/02");
    expect(pack.bundle).toBeUndefined();
    // Merged and deleted on the forge after the pack was made.
    git(work, "push", "-q", "origin", "task/02:main", ":task/02");

    const said: string[] = [];
    const told: string[] = [];
    const target = join(scratch(), "copy");
    await unpackCheckout(pack, target, { exec, onOutput: (t) => said.push(t), routes: () => ({ next: (failure) => (told.push(failure), Promise.resolve(undefined)) }) });
    expect(told).toEqual([]);
    expect(said.join("")).toContain(`${bare} has no branch task/02; cloning its default branch instead.`);
    expect(git(target, "symbolic-ref", "--short", "HEAD")).toBe("task/02");
    expect(git(target, "rev-parse", "HEAD")).toBe(pack.state.head);
  });
});

describe("bringing files git ignores", () => {
  it("reads the ignored files the patterns name, and writes them under a new folder", async () => {
    const { work } = forgeAndClone();
    writeFileSync(join(work, ".env.local"), "A=1\n");
    writeFileSync(join(work, ".env.development.local"), "B=2\n");
    mkdirSync(join(work, "node_modules"));
    writeFileSync(join(work, "node_modules", ".env.local"), "no\n");
    const files = await collectIgnored(work, [".env*.local"], { exec });
    expect(files.map((f) => f.path)).toEqual([".env.development.local", ".env.local"]);
    const target = scratch();
    await writeFiles(target, files);
    expect(readFileSync(join(target, ".env.local"), "utf8")).toBe("A=1\n");
    await expect(writeFiles(target, [{ path: "../escape", data: "", mode: 0o644 }])).rejects.toThrow(/outside/);
  });

  it("matches patterns the way .gitignore does", () => {
    expect(patternTest(".env*.local")("apps/web/.env.local")).toBe(true);
    expect(patternTest("/config/*.json")("config/a.json")).toBe(true);
    expect(patternTest("/config/*.json")("x/config/a.json")).toBe(false);
    expect(patternTest("secrets/**")("secrets/a/b.pem")).toBe(true);
  });
});

/** A bare repository with two commits on main, the first tagged v1, the second v2; and their commits. */
function sdkForge(): { bare: string; first: string; second: string } {
  const root = scratch();
  const seed = join(root, "sdk");
  mkdirSync(seed);
  git(seed, "init", "-q", "-b", "main");
  writeFileSync(join(seed, "sdk.txt"), "one\n");
  mkdirSync(join(seed, "lib"));
  writeFileSync(join(seed, "lib", "a.js"), "a\n");
  git(seed, "add", ".");
  git(seed, "commit", "-q", "-m", "one");
  git(seed, "tag", "v1");
  const first = git(seed, "rev-parse", "HEAD");
  writeFileSync(join(seed, "sdk.txt"), "two\n");
  git(seed, "commit", "-q", "-am", "two");
  git(seed, "tag", "v2");
  const second = git(seed, "rev-parse", "HEAD");
  const bare = join(root, "sdk.git");
  git(root, "clone", "-q", "--bare", seed, bare);
  return { bare, first, second };
}

describe("a setup's bring from a repository", () => {
  const same = (bare: string) => (remote: string) => remote === bare;

  it("clones a missing folder at a commit, moves it to a tag, and leaves it where it already stands", async () => {
    const { bare, first, second } = sdkForge();
    const dir = join(scratch(), "vendor", "sdk");
    const cloned = await checkoutRepository({ url: bare, ref: first, dir, sameRepository: same(bare) }, { exec });
    expect(cloned).toEqual({ made: "cloned", head: first });
    expect(readFileSync(join(dir, "sdk.txt"), "utf8")).toBe("one\n");
    const moved = await checkoutRepository({ url: bare, ref: "v2", dir, sameRepository: same(bare) }, { exec });
    expect(moved).toEqual({ made: "moved", head: second });
    expect(readFileSync(join(dir, "sdk.txt"), "utf8")).toBe("two\n");
    expect(await checkoutRepository({ url: bare, ref: "v2", dir, sameRepository: same(bare) }, { exec })).toEqual({ made: "already", head: second });
  });

  it("refuses to move a checkout that has changes of its own", async () => {
    const { bare, first } = sdkForge();
    const dir = join(scratch(), "sdk");
    await checkoutRepository({ url: bare, dir, sameRepository: same(bare) }, { exec });
    writeFileSync(join(dir, "sdk.txt"), "mine\n");
    await expect(checkoutRepository({ url: bare, ref: first, dir, sameRepository: same(bare) }, { exec })).rejects.toThrow(/changes of its own/);
    expect(readFileSync(join(dir, "sdk.txt"), "utf8")).toBe("mine\n");
  });

  it("writes the repository's files at the ref into a folder that is already there — the workspace itself — leaving its own git alone", async () => {
    const { bare, first } = sdkForge();
    const { work } = forgeAndClone();
    const head = git(work, "rev-parse", "HEAD");
    const remote = git(work, "remote", "get-url", "origin");
    writeFileSync(join(work, "sdk.txt"), "the workspace's\n");
    const written = await checkoutRepository({ url: bare, ref: first, dir: work, sameRepository: same(bare) }, { exec });
    expect(written).toEqual({ made: "written", head: first, files: 2 });
    expect(readFileSync(join(work, "sdk.txt"), "utf8")).toBe("one\n");
    expect(readFileSync(join(work, "lib", "a.js"), "utf8")).toBe("a\n");
    expect(readFileSync(join(work, "README.md"), "utf8")).toBe("hello\n");
    expect(git(work, "rev-parse", "HEAD")).toBe(head);
    expect(git(work, "remote", "get-url", "origin")).toBe(remote);
  });

  it("keeps a checkout made inside the workspace out of the workspace's changes, on this machine only", async () => {
    const { bare } = sdkForge();
    const { work } = forgeAndClone();
    await checkoutRepository({ url: bare, dir: join(work, "vendor", "sdk"), sameRepository: same(bare) }, { exec });
    expect(git(work, "status", "--porcelain")).toContain("vendor/");
    await excludeFromWorkspace(work, "vendor/sdk", { exec });
    await excludeFromWorkspace(work, "vendor/sdk", { exec });
    expect(git(work, "status", "--porcelain")).toBe("");
    expect(readFileSync(join(work, ".git", "info", "exclude"), "utf8").match(/\/vendor\/sdk\//g)).toHaveLength(1);
    expect(git(work, "ls-files", ".gitignore")).toBe(".gitignore");
    expect(readFileSync(join(work, ".gitignore"), "utf8")).not.toContain("vendor");
  });
});

describe("a setup's remove", () => {
  it("removes what the patterns match — a folder whole, a name at any depth, an anchored path — and never .git", async () => {
    const dir = scratch();
    git(dir, "init", "-q");
    const files = ["dist/app.js", "dist/deep/x.js", "a.log", "src/b.log", "src/keep.ts", "build/out", "src/build/out", "notes/.git/keep"];
    for (const file of files) {
      mkdirSync(join(dir, ...file.split("/").slice(0, -1)), { recursive: true });
      writeFileSync(join(dir, ...file.split("/")), "x");
    }
    const removed = await removeMatching(dir, ["dist", "*.log", "./build"]);
    expect(removed).toEqual(["a.log", "build", "dist", "src/b.log"]);
    expect(existsSync(join(dir, "src", "keep.ts"))).toBe(true);
    expect(existsSync(join(dir, "src", "build", "out"))).toBe(true);
    expect(existsSync(join(dir, ".git", "HEAD"))).toBe(true);
    expect(await removeMatching(dir, ["*.log"])).toEqual([]);
    expect(await removeMatching(dir, [".git", "HEAD"])).toEqual([]);
  });
});

describe("a setup's bring that writes a file", () => {
  it("keeps a file holding a secret out of the workspace's changes, and leaves a plain one as a change", async () => {
    const { work } = forgeAndClone();
    await writeSetupFile(work, "config/.npmrc", "token", { exec, secret: true });
    await writeSetupFile(work, "./notes.txt", "plain", { exec, secret: false });
    expect(readFileSync(join(work, "config", ".npmrc"), "utf8")).toBe("token");
    expect(git(work, "status", "--porcelain")).toBe("?? notes.txt");
    expect(readFileSync(join(work, ".git", "info", "exclude"), "utf8")).toContain("/config/.npmrc\n");
    await expect(writeSetupFile(work, ".git/config", "x", { exec, secret: false })).rejects.toThrow(/Refusing/);
  });
});
