/**
 * Making a workspace's folder on this machine — the git half of Open's "how it gets there".
 *
 * - **From a forge:** {@link cloneRepository}, a `git clone` with the forge connection's credentials
 *   handed to git in its environment (never written into the remote URL or the config).
 * - **From a folder on another machine:** everything git does not ignore comes over AS IT IS — the
 *   branch, its commits whether pushed or not, the changes not committed (staged and not), and new
 *   files — and nothing git ignores does (`node_modules`, build output, the `.env` files: Bring picks
 *   those, the setup makes the rest). The source machine {@link packCheckout}s its folder; this
 *   machine {@link unpackCheckout}s it. Where the source has a remote, the history comes from the
 *   remote and only the commits the remote lacks travel between the machines, as a git bundle.
 * - **Bring:** {@link collectIgnored} reads the ignored files matching the setup's patterns on the
 *   machine that has them; {@link writeFiles} puts them in the new folder.
 *
 * Git is run directly on the machine (not inside WSL): these are file operations on its disk.
 */
import { mkdtemp, mkdir, readFile, rm, stat, writeFile, readdir, chmod, cp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve as resolvePath, sep } from "node:path";
import type { Exec, ExecOptions, ExecResult } from "./exec";
import { trustedHostKeys, type RemoteRoute, type RouteLadder } from "./sshAccess";

/** What a long git command says as it goes, line by line, for the person watching. */
export type MakeOutput = (text: string) => void;

export interface MakeOptions {
  exec: Exec;
  onOutput?: MakeOutput;
  abortSignal?: AbortSignal;
  /** Laid over git's environment: a forge's credentials ({@link pushCredentials}-style `GIT_CONFIG_*`). */
  env?: Record<string, string>;
}

export class MakeError extends Error {
  constructor(message: string, readonly result?: ExecResult) {
    super(message);
  }
}

async function git(args: string[], cwd: string | undefined, options: MakeOptions, extra: Partial<ExecOptions> = {}): Promise<ExecResult> {
  const env = { GIT_TERMINAL_PROMPT: "0", ...(options.env ?? {}), ...(extra.env ?? {}) };
  const result = await options.exec.run("git", args, {
    ...(cwd !== undefined ? { cwd } : {}),
    env,
    stdin: extra.stdin ?? "",
    ...(options.abortSignal !== undefined ? { abortSignal: options.abortSignal } : {}),
    ...(extra.onOutput !== undefined ? { onOutput: extra.onOutput } : {}),
    ...(extra.timeoutMs !== undefined ? { timeoutMs: extra.timeoutMs } : {}),
  });
  return result;
}

async function gitOk(args: string[], cwd: string | undefined, options: MakeOptions, what: string, extra: Partial<ExecOptions> = {}): Promise<string> {
  const result = await git(args, cwd, options, extra);
  if (result.aborted) throw new MakeError(`Stopped while ${what}.`, result);
  if (result.code !== 0) throw new MakeError(`${what[0]!.toUpperCase()}${what.slice(1)} failed: ${reasonOf(result.stderr || result.stdout) ?? `git exited ${String(result.code)}`}`, result);
  return result.stdout;
}

/** What git says it said beside the reason: the step it began, its progress, and the advice it closes with. */
const NOT_A_REASON = [/^Cloning into /, /^warning: /, /\d+%/, /^Please make sure you have the correct access rights$/, /^and the repository exists\.$/];

/**
 * Why git failed, in its own first line that says so. `Host key verification failed.` comes before
 * `fatal: Could not read from remote repository.` and the advice after it, and the advice's last line,
 * `and the repository exists.`, is no reason at all.
 */
function reasonOf(text: string): string | undefined {
  const lines = text
    .split(/\r?\n|\r/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return lines.find((line) => !NOT_A_REASON.some((rx) => rx.test(line))) ?? lines.pop();
}

/** Lines git prints while it works (`Receiving objects: 45%`), passed on as they come. */
function streaming(options: MakeOptions): Partial<ExecOptions> {
  if (options.onOutput === undefined) return {};
  const say = options.onOutput;
  return { onOutput: (_stream, chunk) => say(chunk) };
}

async function isEmptyOrMissing(dir: string): Promise<boolean> {
  try {
    const entries = await readdir(dir);
    return entries.length === 0;
  } catch {
    return true;
  }
}

// ---------------------------------------------------------------------------------------------
// From a forge
// ---------------------------------------------------------------------------------------------

/** `git clone` `url` into `dir` (which must be missing or empty), at `branch` when given. */
export async function cloneRepository(request: { url: string; dir: string; branch?: string }, options: MakeOptions): Promise<void> {
  if (!(await isEmptyOrMissing(request.dir))) throw new MakeError(`${request.dir} is already there and not empty.`);
  await mkdir(dirname(request.dir), { recursive: true });
  options.onOutput?.(`$ git clone ${request.branch !== undefined ? `--branch ${request.branch} ` : ""}${request.url} ${request.dir}\n`);
  await gitOk(["clone", "--progress", ...(request.branch !== undefined ? ["--branch", request.branch] : []), request.url, request.dir], undefined, options, "cloning", {
    ...streaming(options),
  });
}

// ---------------------------------------------------------------------------------------------
// A folder on another machine, as it is
// ---------------------------------------------------------------------------------------------

/** The git state of a checkout, as Open describes the folder it would copy. */
export interface CheckoutState {
  /** The remote a clone would fetch from: `upstream` over `origin`, else the first. */
  remote?: string;
  remoteName?: string;
  /** The branch checked out; absent on a detached HEAD. */
  branch?: string;
  head: string;
  /** `origin/main`: the branch's upstream, when it has one. */
  upstream?: string;
  /** Commits the remote does not have. */
  ahead: number;
  /** Files changed and not committed (staged or not). */
  changed: number;
  /** New files git does not ignore. */
  untracked: number;
}

/** Read a checkout's git state — nothing is changed. */
export async function checkoutState(dir: string, options: MakeOptions): Promise<CheckoutState> {
  const out = (args: string[]): Promise<string | undefined> =>
    git(args, dir, options).then((r) => (r.code === 0 ? r.stdout.trim() : undefined));
  const head = await out(["rev-parse", "HEAD"]);
  if (head === undefined) throw new MakeError(`${dir} is not a git checkout with a commit.`);
  const remotes = ((await out(["remote"])) ?? "").split(/\r?\n/).filter((r) => r.length > 0);
  const remoteName = remotes.includes("upstream") ? "upstream" : remotes.includes("origin") ? "origin" : remotes[0];
  const remote = remoteName !== undefined ? await out(["remote", "get-url", remoteName]) : undefined;
  const branchName = await out(["symbolic-ref", "--quiet", "--short", "HEAD"]);
  const upstream = branchName !== undefined ? await out(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]) : undefined;
  const aheadText =
    upstream !== undefined
      ? await out(["rev-list", "--count", `${upstream}..HEAD`])
      : remotes.length > 0
        ? await out(["rev-list", "--count", "HEAD", "--not", "--remotes"])
        : await out(["rev-list", "--count", "HEAD"]);
  const status = (await out(["status", "--porcelain=v1", "-z", "--untracked-files=all"])) ?? "";
  let changed = 0;
  let untracked = 0;
  for (const entry of status.split("\0")) {
    if (entry.length < 3) continue;
    if (entry.startsWith("??")) untracked++;
    else changed++;
  }
  return {
    ...(remote !== undefined ? { remote, remoteName: remoteName! } : {}),
    ...(branchName !== undefined ? { branch: branchName } : {}),
    head,
    ...(upstream !== undefined ? { upstream } : {}),
    ahead: Number(aheadText ?? "0") || 0,
    changed,
    untracked,
  };
}

/** A checkout packed to travel: what git does not ignore, and the commits the remote lacks. */
export interface CheckoutPack {
  format: 1;
  state: CheckoutState;
  /** A git bundle (base64) of the commits the remote lacks — or of everything, with `bundleAll`, where there is no remote. */
  bundle?: string;
  bundleAll?: boolean;
  /** `git diff --binary --cached`: what is staged. */
  staged?: string;
  /** `git diff --binary`: what is changed and not staged. */
  unstaged?: string;
  /** New files git does not ignore, base64, with their modes. */
  untracked: { path: string; data: string; mode: number }[];
  bytes: number;
  /**
   * The upstream the source's branch follows (`origin/task/x`) when the remote no longer has it — deleted
   * there after a merge, the source's own copy of it never pruned. `state.upstream` is then absent, and
   * the commits counted and bundled are those the remote's branches lack.
   */
  upstreamGone?: string;
  /**
   * The host keys the source trusts for its remote's ssh host (`type blob`, from its `known_hosts`) —
   * public, and what lets a machine that has never seen the host trust it (`sshLadder`).
   */
  hostKeys?: string[];
}

/** The most a pack may weigh: past this a folder is not something to send through the engine link. */
export const PACK_LIMIT_BYTES = 512 * 1024 * 1024;

/** Pack the checkout at `dir` (this machine is the source). Nothing in it changes. */
export async function packCheckout(dir: string, options: MakeOptions): Promise<CheckoutPack> {
  const state = await checkoutState(dir, options);
  const hostKeys = await trustedHostKeys(state.remote, options.exec);
  const pack: CheckoutPack = { format: 1, state, untracked: [], bytes: 0, ...(hostKeys.length > 0 ? { hostKeys } : {}) };
  // What the source's own refs say the remote has can be stale: a branch deleted there after a merge is
  // still `origin/…` here until a fetch prunes it. Where the remote answers, its branches bound the bundle.
  const there = state.remote !== undefined ? await remoteHeads(dir, state.remote, options) : undefined;
  if (there !== undefined) {
    const upstreamBranch = state.upstream?.replace(/^[^/]+\//, "");
    if (state.upstream !== undefined && upstreamBranch !== undefined && !there.heads.has(upstreamBranch)) {
      pack.upstreamGone = state.upstream;
      delete state.upstream;
    }
    const count = await git(["rev-list", "--count", "HEAD", "--stdin"], dir, options, { stdin: there.bases.map((sha) => `^${sha}\n`).join("") });
    if (count.code === 0) state.ahead = Number(count.stdout.trim()) || 0;
  }
  const scratch = await mkdtemp(join(tmpdir(), "jaira-pack-"));
  try {
    const bundleFile = join(scratch, "commits.bundle");
    const ref = state.branch !== undefined ? state.branch : "HEAD";
    let made = false;
    if (state.remote === undefined) {
      await gitOk(["bundle", "create", bundleFile, "--all"], dir, options, "packing the commits");
      pack.bundleAll = true;
      made = true;
    } else if (state.ahead > 0 && there !== undefined) {
      await gitOk(["bundle", "create", bundleFile, ref, "--stdin"], dir, options, "packing the commits the remote lacks", { stdin: there.bases.map((sha) => `^${sha}\n`).join("") });
      made = true;
    } else if (state.ahead > 0) {
      const not = state.upstream !== undefined ? [`^${state.upstream}`] : ["--not", "--remotes"];
      await gitOk(["bundle", "create", bundleFile, ref, ...not], dir, options, "packing the commits the remote lacks");
      made = true;
    }
    if (made) pack.bundle = (await readFile(bundleFile)).toString("base64");
    const staged = await gitOk(["diff", "--binary", "--cached"], dir, options, "reading the staged changes");
    const unstaged = await gitOk(["diff", "--binary"], dir, options, "reading the changes");
    if (staged.length > 0) pack.staged = staged;
    if (unstaged.length > 0) pack.unstaged = unstaged;
    const listed = await gitOk(["ls-files", "--others", "--exclude-standard", "-z"], dir, options, "listing the new files");
    let bytes = (pack.bundle?.length ?? 0) + staged.length + unstaged.length;
    for (const path of listed.split("\0").filter((p) => p.length > 0)) {
      const file = join(dir, path);
      const info = await stat(file).catch(() => undefined);
      if (info === undefined || !info.isFile()) continue;
      const data = (await readFile(file)).toString("base64");
      bytes += data.length;
      if (bytes > PACK_LIMIT_BYTES) throw new MakeError(`The folder's new files come to more than ${PACK_LIMIT_BYTES / 1024 / 1024} MB; commit or ignore the large ones first.`);
      pack.untracked.push({ path: path.split(sep).join("/"), data, mode: info.mode & 0o777 });
    }
    pack.bytes = bytes;
    return pack;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/**
 * The remote's branches as it answers now (`git ls-remote --heads`), and those of their commits this
 * checkout has — what a bundle can be bounded by, since a clone of the remote has them all. Undefined
 * when the remote cannot be asked from here: the source's tracking refs are trusted then.
 */
async function remoteHeads(dir: string, remote: string, options: MakeOptions): Promise<{ heads: Map<string, string>; bases: string[] } | undefined> {
  const listed = await git(["ls-remote", "--heads", remote], dir, options, { timeoutMs: 30_000 });
  if (listed.aborted || listed.code !== 0) return undefined;
  const heads = new Map<string, string>();
  for (const line of listed.stdout.split(/\r?\n/)) {
    const match = /^([0-9a-f]{40,64})\trefs\/heads\/(.+)$/.exec(line.trim());
    if (match !== null) heads.set(match[2]!, match[1]!);
  }
  const shas = [...new Set(heads.values())];
  if (shas.length === 0) return { heads, bases: [] };
  const checked = await git(["cat-file", "--batch-check"], dir, options, { stdin: `${shas.join("\n")}\n` });
  if (checked.code !== 0) return undefined;
  const bases = checked.stdout
    .split(/\r?\n/)
    .map((line) => line.trim().split(" "))
    .filter((parts) => parts[1] === "commit")
    .map((parts) => parts[0]!);
  return { heads, bases };
}

/** Git's answer to `clone --branch` for a branch the remote does not have. */
const NO_SUCH_BRANCH = /Remote branch \S+ not found in upstream/;

/**
 * Make `dir` from a pack (this machine is the target): the same branch, commits, changes and new files.
 *
 * The history comes from the source's remote as the source names it. That name is the source's: an ssh
 * address works there with its keys and the hosts it trusts, and this machine may have neither. When the
 * clone fails, `routes` is asked, failure by failure, for another way to the same repository (`sshLadder`,
 * then its https address); a route that works is kept in the copy (its remote, its `core.sshCommand`).
 */
export async function unpackCheckout(
  pack: CheckoutPack,
  dir: string,
  options: MakeOptions & { routes?: (remote: string) => RouteLadder | undefined },
): Promise<void> {
  if (!(await isEmptyOrMissing(dir))) throw new MakeError(`${dir} is already there and not empty.`);
  const { state } = pack;
  const scratch = await mkdtemp(join(tmpdir(), "jaira-unpack-"));
  const say = options.onOutput;
  try {
    const bundleFile = join(scratch, "commits.bundle");
    if (pack.bundle !== undefined) await writeFile(bundleFile, Buffer.from(pack.bundle, "base64"));
    await mkdir(dirname(dir), { recursive: true });
    if (state.remote === undefined || pack.bundleAll === true) {
      say?.("$ git clone <the copied commits>\n");
      await gitOk(["clone", "--progress", bundleFile, dir], undefined, options, "making the folder from the copied commits", streaming(options));
      await git(["remote", "remove", "origin"], dir, options);
      if (state.branch !== undefined) await gitOk(["checkout", state.branch], dir, options, `switching to ${state.branch}`);
    } else {
      // The branch the clone checks out; dropped when the remote turns out not to have it.
      let upstreamBranch = state.upstream?.replace(/^[^/]+\//, "");
      const cloneAt = (url: string, env: Record<string, string> | undefined, branch: string | undefined): Promise<string> => {
        say?.(`$ git clone ${branch !== undefined ? `--branch ${branch} ` : ""}${url} ${dir}\n`);
        const args = ["clone", "--progress", ...(branch !== undefined ? ["--branch", branch] : []), url, dir];
        return gitOk(args, undefined, env !== undefined ? { ...options, env: { ...(options.env ?? {}), ...env } } : options, "cloning", streaming(options));
      };
      // A remote that answers that it has no such branch was reached: the way in works, the branch is
      // gone (deleted there after a merge). Its default branch is cloned the same way, and the commits
      // not pushed come from the pack as ever.
      const clone = async (url: string, env?: Record<string, string>): Promise<string> => {
        try {
          return await cloneAt(url, env, upstreamBranch);
        } catch (error) {
          if (upstreamBranch === undefined || !(error instanceof MakeError) || error.result === undefined || !NO_SUCH_BRANCH.test(`${error.result.stderr}\n${error.result.stdout}`)) throw error;
          say?.(`${url} has no branch ${upstreamBranch}; cloning its default branch instead.\n`);
          upstreamBranch = undefined;
          return cloneAt(url, env, undefined);
        }
      };
      const ladder = options.routes?.(state.remote);
      let attempt: RemoteRoute | undefined;
      const failures: string[] = [];
      for (let tries = 0; ; tries++) {
        try {
          await clone(attempt?.url ?? state.remote, attempt?.env);
          break;
        } catch (error) {
          if (!(error instanceof MakeError) || error.result === undefined || error.result.aborted || ladder === undefined) throw error;
          failures.push(attempt === undefined ? error.message : `${attempt.url} ${attempt.how} failed too: ${error.message.replace(/^Cloning failed: /, "")}`);
          if (attempt === undefined) say?.(`${state.remote} cannot be reached from this machine as the source names it (${error.message.replace(/^Cloning failed: /, "")})\n`);
          const next = tries < 8 ? await ladder.next(`${error.result.stderr}\n${error.result.stdout}`) : undefined;
          if (next === undefined) throw new MakeError(failures.join("\n"), error.result);
          say?.(next.url === state.remote ? `Trying ${next.url} again, ${next.how}.\n` : `Cloning ${next.url} ${next.how} instead.\n`);
          attempt = next;
        }
      }
      for (const [key, value] of Object.entries(attempt?.config ?? {})) await gitOk(["config", key, value], dir, options, `setting ${key}`);
      const branch = state.branch;
      if (pack.bundle !== undefined) {
        say?.("$ git fetch <the commits not pushed>\n");
        const fetched = await git(["fetch", bundleFile, branch ?? "HEAD"], dir, options);
        if (fetched.aborted) throw new MakeError("Stopped while adding the commits not pushed.", fetched);
        if (fetched.code !== 0) {
          const missing = /lacks these prerequisite commits/.test(fetched.stderr);
          throw new MakeError(
            missing
              ? `The commits not pushed build on ${pack.upstreamGone ?? state.upstream ?? "commits"} that ${state.remote} does not have. Push ${branch ?? "the branch"} from the source machine (or fetch there, so its copy of the remote is current), then copy it again.`
              : `Adding the commits not pushed failed: ${reasonOf(fetched.stderr || fetched.stdout) ?? `git exited ${String(fetched.code)}`}`,
            fetched,
          );
        }
        await gitOk(["checkout", "-B", branch ?? "jaira-copied", "FETCH_HEAD"], dir, options, "switching to the copied branch");
      } else if (branch !== undefined) {
        // Nothing to add: the source's commit is on the remote, on this branch or another.
        const has = (await git(["cat-file", "-e", `${state.head}^{commit}`], dir, options)).code === 0;
        const at = has ? state.head : upstreamBranch !== undefined ? `origin/${upstreamBranch}` : undefined;
        if (at !== undefined && (branch !== upstreamBranch || has)) await gitOk(["checkout", "-B", branch, at], dir, options, `switching to ${branch}`);
      }
      if (branch !== undefined && upstreamBranch !== undefined) await git(["branch", `--set-upstream-to=origin/${upstreamBranch}`, branch], dir, options);
    }
    const head = (await git(["rev-parse", "HEAD"], dir, options)).stdout.trim();
    if (head !== state.head) say?.(`The copy is at ${head.slice(0, 9)}, not ${state.head.slice(0, 9)} as on the source.\n`);
    for (const [patch, index] of [
      [pack.staged, true],
      [pack.unstaged, false],
    ] as const) {
      if (patch === undefined) continue;
      const file = join(scratch, index ? "staged.patch" : "unstaged.patch");
      await writeFile(file, patch);
      await gitOk(["apply", "--binary", ...(index ? ["--index"] : []), file], dir, options, index ? "putting back the staged changes" : "putting back the changes");
    }
    await writeFiles(dir, pack.untracked);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------------------------
// Bring: files git ignores
// ---------------------------------------------------------------------------------------------

/** A file read to travel: its path from the workspace root, its content (base64) and mode. */
export interface CarriedFile {
  path: string;
  data: string;
  mode: number;
}

/** The most Bring carries in one go — these are `.env` files, not build output. */
export const BRING_LIMIT_BYTES = 50 * 1024 * 1024;

/** A gitignore-style pattern as a test on a path: one without a `/` matches a name at any depth. */
export function patternTest(pattern: string): (path: string) => boolean {
  const anchored = pattern.includes("/");
  const body = pattern.replace(/^\//, "").replace(/\/$/, "");
  let re = "";
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (c === "*") {
      if (body[i + 1] === "*") {
        re += ".*";
        i++;
        if (body[i + 1] === "/") i++;
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  const rx = new RegExp(`^${re}$`);
  return (path) => (anchored ? rx.test(path) : rx.test(path.split("/").pop()!));
}

/** The files git ignores at `dir` that match `patterns`, read to travel. */
export async function collectIgnored(dir: string, patterns: readonly string[], options: MakeOptions): Promise<CarriedFile[]> {
  const tests = patterns.map(patternTest);
  const matches = (path: string): boolean => tests.some((t) => t(path));
  const listed = await gitOk(["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"], dir, options, "listing the files git ignores");
  const paths: string[] = [];
  for (const entry of listed.split("\0").filter((p) => p.length > 0)) {
    if (!entry.endsWith("/")) {
      if (matches(entry)) paths.push(entry);
      continue;
    }
    // A whole folder git ignores: only walked when a pattern could reach inside it.
    const folder = entry.replace(/\/$/, "");
    if (!patterns.some((p) => p.replace(/^\//, "").startsWith(`${folder}/`) || p.startsWith("**/"))) continue;
    for (const path of await walk(join(dir, folder), dir)) if (matches(path)) paths.push(path);
  }
  const out: CarriedFile[] = [];
  let bytes = 0;
  for (const path of paths.sort()) {
    const file = join(dir, path);
    const info = await stat(file).catch(() => undefined);
    if (info === undefined || !info.isFile()) continue;
    bytes += info.size;
    if (bytes > BRING_LIMIT_BYTES) throw new MakeError(`The files to bring come to more than ${BRING_LIMIT_BYTES / 1024 / 1024} MB; narrow the patterns.`);
    out.push({ path, data: (await readFile(file)).toString("base64"), mode: info.mode & 0o777 });
  }
  return out;
}

async function walk(folder: string, root: string, depth = 0): Promise<string[]> {
  if (depth > 8) return [];
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const out: string[] = [];
  for (const entry of entries) {
    const full = join(folder, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full, root, depth + 1)));
    else if (entry.isFile()) out.push(relative(root, full).split(sep).join("/"));
  }
  return out;
}

/** Write carried files under `dir`, making their folders; an existing file is replaced. */
export async function writeFiles(dir: string, files: readonly CarriedFile[]): Promise<void> {
  for (const file of files) {
    if (file.path.split("/").some((part) => part === ".." || part === "") || file.path.startsWith("/")) throw new MakeError(`Refusing to write ${file.path} outside the folder.`);
    const target = join(dir, ...file.path.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, Buffer.from(file.data, "base64"));
    if (process.platform !== "win32") await chmod(target, file.mode || 0o644);
  }
}

// ---------------------------------------------------------------------------------------------
// A setup's `remove`
// ---------------------------------------------------------------------------------------------

/**
 * Remove what `patterns` match under `dir` — gitignore's kind of pattern, as Bring takes — with no
 * shell, so a setup says it once for every machine. A folder that matches goes whole; `.git` is never
 * looked in or touched. The paths removed, relative to `dir`.
 */
export async function removeMatching(dir: string, patterns: readonly string[]): Promise<string[]> {
  // `./dist` is `/dist`: the workspace's own, not a `dist` at any depth.
  const tests = patterns.map((pattern) => patternTest(pattern.replace(/\\/g, "/").replace(/^\.\//, "/")));
  const removed: string[] = [];
  // Only as deep as a pattern can reach: `dist` or `a/b/*.log` names its depth; `**` or a bare name reaches any.
  const depthOf = (pattern: string): number => {
    const body = pattern.replace(/\\/g, "/").replace(/^(\.\/|\/)+/, "").replace(/\/+$/, "");
    // Anchored as `patternTest` anchors: any `/` in it.
    if (body.includes("**") || !pattern.replace(/\\/g, "/").includes("/")) return Infinity;
    return body.split("/").length;
  };
  const deepest = Math.max(...patterns.map(depthOf));
  const visit = async (folder: string, depth: number): Promise<void> => {
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.name === ".git") continue;
      const full = join(folder, entry.name);
      const path = relative(dir, full).split(sep).join("/");
      if (tests.some((test) => test(path))) {
        await rm(full, { recursive: true, force: true, maxRetries: 3 });
        removed.push(path);
      } else if (entry.isDirectory() && !entry.isSymbolicLink() && depth + 1 < deepest) {
        await visit(full, depth + 1);
      }
    }
  };
  await visit(dir, 0);
  return removed.sort();
}

// ---------------------------------------------------------------------------------------------
// A setup's `bring` from a repository
// ---------------------------------------------------------------------------------------------

export interface RepositoryCheckout {
  /**
   * `cloned`: the folder was missing or empty and is now its checkout · `moved`: it was already a
   * checkout of the repository and now stands at the ref · `already`: it already stood there ·
   * `written`: the folder held something else (the workspace itself), and the repository's files at the
   * ref were written into it.
   */
  made: "cloned" | "moved" | "already" | "written";
  /** The commit it stands at. */
  head: string;
  /** For `written`: how many files. */
  files?: number;
}

/**
 * Put `url` at `ref` in `dir`. A missing or empty folder is cloned into; a checkout of the same
 * repository is moved to the ref, refused when it has changes of its own; any other folder that is
 * there has the repository's files at the ref written into it, over what is there — its own `.git`, if
 * it has one, is not the repository's and is left as it is.
 */
export async function checkoutRepository(
  request: { url: string; ref?: string; dir: string; sameRepository: (remote: string) => boolean },
  options: MakeOptions,
): Promise<RepositoryCheckout> {
  const { url, ref, dir } = request;
  if (await isEmptyOrMissing(dir)) {
    await cloneRepository({ url, dir }, options);
    if (ref !== undefined) await moveTo(dir, ref, options);
    return { made: "cloned", head: await headOf(dir, options) };
  }
  const top = await git(["rev-parse", "--show-toplevel"], dir, options);
  const origin = await git(["remote", "get-url", "origin"], dir, options);
  const ownCheckout = top.code === 0 && samePathText(top.stdout.trim(), dir) && origin.code === 0 && request.sameRepository(origin.stdout.trim());
  if (ownCheckout) {
    if (ref === undefined) return { made: "already", head: await headOf(dir, options) };
    const before = await headOf(dir, options);
    const changes = (await gitOk(["status", "--porcelain", "--untracked-files=no"], dir, options, "reading its changes")).trim();
    if (changes !== "") {
      const at = await git(["rev-parse", `${ref}^{commit}`], dir, options);
      if (at.code === 0 && at.stdout.trim() === before) return { made: "already", head: before };
      throw new MakeError(`${dir} has changes of its own; it was left at ${before.slice(0, 12)} rather than moved to ${ref}.`);
    }
    await moveTo(dir, ref, options);
    const head = await headOf(dir, options);
    return { made: head === before ? "already" : "moved", head };
  }
  // Something else is there — the workspace itself, say: the repository's files are written into it.
  const scratch = await mkdtemp(join(tmpdir(), "jaira-bring-"));
  try {
    const copy = join(scratch, "repo");
    await cloneRepository({ url, dir: copy }, options);
    if (ref !== undefined) await moveTo(copy, ref, options);
    const head = await headOf(copy, options);
    const files = await copyTree(copy, dir);
    options.onOutput?.(`Wrote ${files} file${files === 1 ? "" : "s"} of ${url} at ${head.slice(0, 12)} into ${dir}.\n`);
    return { made: "written", head, files };
  } finally {
    await rm(scratch, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
  }
}

/** Check out `ref` — a branch, a tag, or a commit — fetching it first when the clone does not have it. */
async function moveTo(dir: string, ref: string, options: MakeOptions): Promise<void> {
  options.onOutput?.(`$ git checkout ${ref}\n`);
  const tried = await git(["checkout", "--quiet", ref], dir, options);
  if (tried.code === 0) return;
  // A commit no branch or tag reaches, or a ref the clone did not fetch (a pull request's).
  await gitOk(["fetch", "--quiet", "origin", ref], dir, options, `fetching ${ref}`, streaming(options));
  await gitOk(["checkout", "--quiet", "--detach", "FETCH_HEAD"], dir, options, `checking out ${ref}`);
}

async function headOf(dir: string, options: MakeOptions): Promise<string> {
  return (await gitOk(["rev-parse", "HEAD"], dir, options, "reading where it stands")).trim();
}

function samePathText(a: string, b: string): boolean {
  const norm = (p: string): string => p.replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" || process.platform === "darwin" ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b);
}

/** Copy every file under `from` but its `.git` into `to`, over what is there; how many. */
async function copyTree(from: string, to: string): Promise<number> {
  let count = 0;
  const visit = async (folder: string): Promise<void> => {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (folder === from && entry.name === ".git") continue;
      const source = join(folder, entry.name);
      const target = join(to, relative(from, source));
      if (entry.isDirectory()) {
        await mkdir(target, { recursive: true });
        await visit(source);
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        await mkdir(dirname(target), { recursive: true });
        await cp(source, target, { force: true, verbatimSymlinks: true });
        count++;
      }
    }
  };
  await visit(from);
  return count;
}

/**
 * Keep `path` out of the workspace's own changes, on this machine only: a line in `.git/info/exclude`,
 * unless git ignores it already. Nothing when `dir` is not a git checkout or `path` is not under it.
 */
export async function excludeFromWorkspace(dir: string, path: string, options: MakeOptions, as: "folder" | "file" = "folder"): Promise<void> {
  const rel = path.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  if (rel === "" || rel === "." || rel.split("/")[0] === "..") return;
  const ignored = await git(["check-ignore", "--quiet", rel], dir, options);
  if (ignored.code === 0) return;
  const gitDir = await git(["rev-parse", "--git-path", "info/exclude"], dir, options);
  if (gitDir.code !== 0) return;
  const file = resolvePath(dir, gitDir.stdout.trim());
  const text = await readFile(file, "utf8").catch(() => "");
  const line = as === "folder" ? `/${rel}/` : `/${rel}`;
  if (text.split(/\r?\n/).includes(line)) return;
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${line}\n`);
}

/**
 * A setup's `bring` that writes what it says to one file of the workspace, replacing what is there. A
 * `secret` one — its text holds a value from the machine's secrets — is readable by its owner alone
 * (on Mac and Linux) and kept out of the workspace's changes on this machine, so it is never committed
 * by mistake.
 */
export async function writeSetupFile(dir: string, path: string, text: string, options: MakeOptions & { secret: boolean }): Promise<void> {
  const rel = path.replace(/\\/g, "/").replace(/^(\.\/|\/)+/, "");
  if (rel === "" || rel.split("/").some((part) => part === ".." || part === ".git")) throw new MakeError(`Refusing to write ${path} there.`);
  const target = join(dir, ...rel.split("/"));
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, text, options.secret ? { mode: 0o600 } : {});
  if (options.secret && process.platform !== "win32") await chmod(target, 0o600);
  if (options.secret) await excludeFromWorkspace(dir, rel, options, "file").catch(() => undefined);
}

/** The texts of the files Open reads before choosing how a folder gets set up (`.jaira/setup.json`, lockfiles, …). */
export async function readCheckoutFiles(dir: string, paths: readonly string[], textFor: (path: string) => boolean): Promise<Record<string, string | true>> {
  const out: Record<string, string | true> = {};
  for (const path of paths) {
    const file = join(dir, ...path.split("/"));
    const info = await stat(file).catch(() => undefined);
    if (info === undefined || !info.isFile()) continue;
    out[path] = textFor(path) && info.size < 1024 * 1024 ? await readFile(file, "utf8") : true;
  }
  return out;
}
