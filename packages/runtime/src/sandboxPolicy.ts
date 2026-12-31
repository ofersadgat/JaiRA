/**
 * What a script may touch, worked out from the permission set its line was judged under (decision 0036).
 *
 * The set speaks of tools at places; the operating system enforces paths and addresses. So a path is
 * readable where `read_file` is allowed, writable where `write_file` is, and a site reachable where
 * `web_fetch` is — ALLOWED, that is: a script cannot stop halfway to be asked about, so where the set
 * asks, or puts the call to a function, the script is refused, and the agent can go through the tool,
 * which asks. What the line itself was approved for (`echo x > C:/out/a.txt`) is added for that call.
 *
 * On top of the set, whatever it says:
 *  - the programs on PATH can be read, or nothing would start;
 *  - JaiRA's own keys cannot be read, nor its settings written: a script that could would be able to
 *    switch the sandbox off;
 *  - a repository's hooks and config cannot be written: git runs what they name, outside the sandbox.
 *
 * What this cannot do is said in `docs/engineering/decisions/0036-sandbox.md`: a pattern (`*.pem`) is
 * looked for in the project's folders and kept as the files it names now.
 */
import { promises as fs, readFileSync, type Dirent } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { absolutize, normalizePath, pathPlaceOf, type SandboxLimit } from "@jaira/shared";
import type { CommandDecision } from "./policy";
import type { PlaceJudge } from "./resourceJudges";

/** What a sandbox is to allow. Paths are absolute, slashes forward; where they nest, the innermost says. */
export interface SandboxPolicy {
  /** Folders and files that can be read. */
  read: string[];
  /** Folders and files that can be read and written. */
  write: string[];
  /** Folders and files inside those that can be neither. */
  blocked: string[];
  /** Folders whose entries can be listed by name, and nothing more: programs walk down from the drive to where they work. */
  list: string[];
  /** Files the line was approved to write that do not exist: they can be granted only once they do. */
  absent: string[];
  /** Every site, or the ones the judge allows — none, where {@link SandboxSites.none}. */
  sites: SandboxSites;
  /** Whether programs on this machine can be connected to, and connect to it. */
  localhost: boolean;
  clipboard: { read: boolean; write: boolean };
}

export interface SandboxSites {
  any: boolean;
  /** No site is allowed at all, so nothing needs to stand between the script and the network. */
  none: boolean;
  allows(url: string): boolean;
}

/** The places a line was approved for, beyond what its set allows a script. */
export interface ApprovedPlaces {
  read: string[];
  write: string[];
  sites: string[];
}

export interface SandboxPolicyOptions {
  limits: Record<SandboxLimit, boolean>;
  /** The set's word. Absent: no set judges the call, and a script keeps to the workspace. */
  judge?: PlaceJudge | undefined;
  approved?: ApprovedPlaces;
  /** Where the command starts. */
  cwd: string;
  /** The workspace the task works in. */
  root: string;
  /** JaiRA's own folder (`~/.jaira`). */
  baseDir: string;
  env?: NodeJS.ProcessEnv;
}

/** Why a command cannot be held as its set says — it is then not run at all. */
export class SandboxRefusal extends Error {}

type Access = 0 | 1 | 2;
const NONE = 0;
const READ = 1;
const WRITE = 2;

/** A path no rule names, to ask what holds INSIDE a folder: a place can cover what is in one and not the folder. */
const INSIDE = "jaira-sandbox-probe";
const READERS = new Set(["read_file", "glob", "grep"]);
const WRITERS = new Set(["write_file", "edit"]);

/** Folders a pattern is not looked for in: another package's files, and git's own store. */
const NOT_WALKED = new Set(["node_modules", ".git"]);
/** Past this many entries the look is given up, and with it the command: a file it missed would be readable. */
const WALK_LIMIT = 500_000;
/** Past this many files kept from a script, likewise. */
const MATCH_LIMIT = 2_000;
/** How long what a look found is used again. */
const WALK_KEPT_MS = 15_000;
/** How long a drive has to answer before it counts as absent (a network drive that is away). */
const DRIVE_MS = 500;

const fold = (path: string): string => path.toLowerCase();
/** Whether `path` is `folder` or in it. */
function within(path: string, folder: string): boolean {
  const at = fold(folder).replace(/\/+$/, "");
  const p = fold(path);
  return p === at || p.startsWith(`${at}/`);
}

/** What the parts of a judged line read, write and reach. The line runs, so every one of them was allowed. */
export function approvedPlacesOf(decision: CommandDecision | undefined, cwd: string): ApprovedPlaces {
  const out: ApprovedPlaces = { read: [], write: [], sites: [] };
  for (const part of decision?.parts.parts ?? []) {
    if (part.url !== undefined) out.sites.push(part.url);
    const to = WRITERS.has(part.subject) ? out.write : READERS.has(part.subject) ? out.read : undefined;
    for (const path of to !== undefined ? (part.paths ?? []) : []) {
      // A path with something still to be worked out in it names no place.
      if (/[*?{$]/.test(path)) continue;
      const home = /^~(?=[\\/]|$)/.test(path) ? `${homedir()}${path.slice(1)}` : path;
      to!.push(normalizePath(join(absolutize(home, cwd))));
    }
  }
  return out;
}

/** The policy one command runs under. Throws {@link SandboxRefusal} where it cannot be worked out whole. */
export async function sandboxPolicyOf(options: SandboxPolicyOptions): Promise<SandboxPolicy> {
  const { limits, judge } = options;
  const env = options.env ?? process.env;
  const root = normalizePath(options.root);
  const cwd = normalizePath(options.cwd);
  const home = normalizePath(homedir());
  const base = normalizePath(options.baseDir);
  const named = judge?.options.named ?? {};
  const worktree = named.$WORKTREE;
  const approved = options.approved ?? { read: [], write: [], sites: [] };

  const system = `${base}/system`;
  const settings = [base, `${root}/.jaira`, ...(worktree !== undefined ? [`${worktree}/.jaira`] : [])];
  const checkout = worktree ?? root;
  const repository = await repositoryOf(checkout);
  const guarded = repository?.guarded ?? [];
  const programs = await programFoldersOf(env, root, home);
  /** The most any script gets at a path, whatever its set says. */
  const cap = (path: string): Access => (within(path, system) ? NONE : [...settings, ...guarded].some((each) => within(path, each)) ? READ : WRITE);

  const says = (tool: "read_file" | "write_file", path: string): boolean => (judge !== undefined ? judge.allows(tool, path) : within(path, root));
  /** What the set gives a script at one path. Reading comes first: nothing here can let a script write what it may not read. */
  const given = (path: string): Access => {
    if (limits.reading && !says("read_file", path)) return NONE;
    return !limits.writing || says("write_file", path) ? WRITE : READ;
  };
  const access = (path: string, folder: boolean): Access => {
    let at: Access = folder ? (Math.min(given(path), given(`${path}/${INSIDE}`)) as Access) : given(path);
    // A worktree's commits are written in the checkout it was made from.
    if (repository !== undefined && !within(repository.store, checkout) && within(path, repository.store) && given(`${checkout}/${INSIDE}`) === WRITE) at = WRITE;
    if (approved.write.some((each) => within(path, each))) at = WRITE;
    else if (at < READ && approved.read.some((each) => within(path, each))) at = READ;
    if (at < READ && programs.some((each) => within(path, each))) at = READ;
    return Math.min(at, cap(path)) as Access;
  };

  // Every path something says something about.
  const candidates = new Set<string>([root, cwd, ...Object.values(named).filter((each): each is string => each !== undefined && each !== home), ...approved.read, ...approved.write, ...programs, system, ...settings, ...guarded, ...(repository !== undefined ? [repository.store] : [])]);
  const patterns: Array<(path: string) => boolean> = [];
  const looked = new Set<string>([root, cwd, ...(worktree !== undefined ? [worktree] : [])]);
  for (const place of new Set([...(judge?.placesOf("read_file") ?? []), ...(judge?.placesOf("write_file") ?? [])])) {
    const at = pathPlaceOf(place, judge!.options);
    if (at === undefined) continue;
    if (at.matches === undefined) candidates.add(at.at!);
    else {
      patterns.push(at.matches);
      if (at.at !== undefined && at.at.split("/").length > 2 && !within(home, at.at)) looked.add(at.at);
    }
  }
  // The whole disk, where the set allows it: a drive is given folder by folder, as Windows takes it.
  const drives = await drivesOf([root, home, ...programs]);
  for (const drive of drives) if (given(`${drive}/${INSIDE}/${INSIDE}`) !== NONE) for (const folder of await foldersIn(`${drive}/`)) candidates.add(`${drive}/${folder}`);
  if (patterns.length > 0 && (limits.reading || limits.writing)) {
    const roots = [...looked].filter((each) => ![...looked].some((other) => other !== each && within(each, other)));
    for (const found of await matchesUnder(roots, patterns)) candidates.add(found);
  }

  const policy: SandboxPolicy = { read: [], write: [], blocked: [], list: [], absent: [], sites: sitesOf(options, approved), localhost: !limits.localhost || (judge?.allows("web_fetch", "http://localhost/") ?? false) || approved.sites.some((url) => isLoopback(hostOf(url) ?? "")), clipboard: clipboardOf(options) };
  const settled = new Map<string, Access>();
  const above = (path: string): Access => {
    for (let at = parentOf(path); at !== undefined; at = parentOf(at)) {
      const said = settled.get(fold(at));
      if (said !== undefined) return said;
    }
    return NONE;
  };
  /** Kept back by name, in a folder nothing opens. */
  const shut: string[] = [];
  // Outermost first, each said only where it differs from what it is in.
  for (const path of [...candidates].map(normalizePath).sort((a, b) => a.length - b.length)) {
    if (settled.has(fold(path)) || /^[a-z]:$/i.test(path)) continue;
    const stat = await fs.stat(path).catch(() => undefined);
    let at = access(path, stat === undefined || stat.isDirectory());
    const around = above(path);
    // What does not exist cannot be granted, only kept from being made.
    if (stat === undefined) {
      if (at === WRITE && around !== WRITE) policy.absent.push(path);
      if (at >= around) continue;
      at = NONE;
    }
    if (at === around) {
      if (at === NONE && path !== cwd) shut.push(path);
      continue;
    }
    settled.set(fold(path), at);
    (at === WRITE ? policy.write : at === READ ? policy.read : policy.blocked).push(path);
  }
  // Listing a folder lists what is under it too, by name (MXC says it of a whole tree), and a program cannot
  // start without the folders above it: so what the set names and keeps back is blocked, which hides the
  // names in it as well — but not a folder with a grant inside, which must still be found.
  const opened = [...policy.read, ...policy.write, cwd];
  policy.blocked.push(...shut.filter((path) => !opened.some((each) => within(each, path))));
  policy.list = ancestorsOf([...policy.read, ...policy.write, cwd]).filter((each) => above(`${each}/${INSIDE}`) === NONE && !policy.blocked.some((blocked) => within(each, blocked)));
  return policy;
}

function sitesOf(options: SandboxPolicyOptions, approved: ApprovedPlaces): SandboxSites {
  const { judge, limits } = options;
  if (!limits.sites) return { any: true, none: false, allows: () => true };
  const kept = new Set(approved.sites.flatMap((url) => hostOf(url) ?? []));
  const allows = (url: string): boolean => (judge?.allows("web_fetch", url) ?? false) || kept.has(hostOf(url) ?? "");
  const places = judge?.placesOf("web_fetch") ?? [];
  // A name no rule can be about: what a site nobody named is answered.
  const elsewhere = judge?.allows("web_fetch", `https://${INSIDE}.invalid/`) ?? false;
  return { any: elsewhere && places.every((place) => judge!.allows("web_fetch", place.replace(/\*+/g, "x"))), none: !elsewhere && kept.size === 0 && places.length === 0, allows };
}

function clipboardOf({ judge, limits }: SandboxPolicyOptions): SandboxPolicy["clipboard"] {
  if (!limits.clipboard) return { read: true, write: true };
  return { read: judge?.allows("read_clipboard") ?? false, write: judge?.allows("write_clipboard") ?? false };
}

/** A URL's host, its port with it where it names one. */
export function hostOf(url: string): string | undefined {
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`).host.toLowerCase();
  } catch {
    return undefined;
  }
}

/** Whether a host is this machine, by name or by address, with or without a port. */
export function isLoopback(host: string): boolean {
  // A port follows a name, an IPv4 address or a bracket — in a bare IPv6 address the last group is no port.
  const name = host.toLowerCase().replace(/^([^:]+|\[.*\]):\d+$/, "$1").replace(/^\[|\]$/g, "");
  return name === "localhost" || name.endsWith(".localhost") || /^127\.|^0\.0\.0\.0$/.test(name) || /^(0*:)*:?0*1?$/.test(name) && name.includes(":") || /^::ffff:(127\.|7f)/.test(name);
}

function parentOf(path: string): string | undefined {
  const at = path.lastIndexOf("/");
  return at <= 0 ? undefined : path.slice(0, at);
}

function ancestorsOf(paths: readonly string[]): string[] {
  const out = new Map<string, string>();
  for (const path of paths) for (let at = parentOf(path); at !== undefined; at = parentOf(at)) out.set(fold(at), /^[a-z]:$/i.test(at) ? `${at}/` : at);
  return [...out.values()];
}

/**
 * The folders programs are started from: those on PATH, by the name PATH gives and by where a link
 * leads; the install a program under `%LOCALAPPDATA%\Programs` is part of; the Python a project's
 * virtual environment stands on; and git's own configuration, without which git does nothing.
 */
async function programFoldersOf(env: NodeJS.ProcessEnv, root: string, home: string): Promise<string[]> {
  const said = (name: string): string | undefined => Object.entries(env).find(([key]) => key.toLowerCase() === name)?.[1];
  const out = new Set<string>();
  const installed = said("localappdata") !== undefined ? `${normalizePath(said("localappdata")!)}/Programs` : undefined;
  const add = async (raw: string): Promise<void> => {
    if (raw.trim() === "" || !/^([a-z]:[\\/]|\/)/i.test(raw)) return;
    for (const path of new Set([normalizePath(raw), normalizePath(await fs.realpath(raw).catch(() => raw))])) {
      // Never a drive, nor a folder the person's own is in: that would open far more than a program.
      if (path.split("/").length < 3 || within(home, path) || within(root, path)) continue;
      const install = installed !== undefined && within(path, installed) ? path.slice(0, installed.length + 1) + path.slice(installed.length + 1).split("/")[0] : undefined;
      out.add(install !== undefined && install.length > installed!.length + 1 ? install : path);
    }
  };
  await Promise.all((said("path") ?? "").split(delimiter).map((each) => add(each.replace(/^"|"$/g, ""))));
  for (const venv of [".venv", "venv"]) {
    const from = await fs.readFile(`${root}/${venv}/pyvenv.cfg`, "utf8").then((text) => /^home\s*=\s*(.+)$/m.exec(text)?.[1]?.trim(), () => undefined);
    if (from !== undefined) await add(from);
  }
  for (const file of [".gitconfig", ".config/git/config", ".config/git/ignore", ".config/git/attributes"]) out.add(`${home}/${file}`);
  return [...out];
}

/**
 * Where a checkout keeps its git store, which a commit writes — for a worktree that is in the checkout it
 * was made from — and what in it a script may not write: what git runs, and the other checkout's own state.
 */
async function repositoryOf(checkout: string): Promise<{ store: string; guarded: string[] } | undefined> {
  const at = `${checkout}/.git`;
  const stat = await fs.stat(at).catch(() => undefined);
  if (stat === undefined) return undefined;
  if (stat.isDirectory()) return { store: at, guarded: [`${at}/hooks`, `${at}/config`] };
  try {
    const own = absolutize(/^gitdir:\s*(.+)$/m.exec(readFileSync(at, "utf8"))![1]!.trim(), checkout);
    const store = normalizePath(join(own, readFileSync(`${own}/commondir`, "utf8").trim()));
    return { store, guarded: ["hooks", "config", "index", "HEAD"].map((each) => `${store}/${each}`) };
  } catch {
    // A submodule, or a link that leads nowhere: its store is not opened.
    return undefined;
  }
}

/** The drives there are, `C:` — on a system without them, none: `/` is no place to grant by the folder. */
async function drivesOf(paths: readonly string[]): Promise<string[]> {
  if (!paths.some((path) => /^[a-z]:/i.test(path))) return [];
  const answers = await Promise.all(
    [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((letter) =>
      Promise.race([fs.access(`${letter}:/`).then(() => `${letter}:`, () => undefined), new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), DRIVE_MS).unref())]),
    ),
  );
  return answers.filter((each): each is string => each !== undefined);
}

async function foldersIn(path: string): Promise<string[]> {
  return (await fs.readdir(path, { withFileTypes: true }).catch(() => [] as Dirent[])).filter((each) => each.isDirectory()).map((each) => each.name);
}

const walks = new Map<string, { at: number; paths: Promise<string[]> }>();

/** Everything under `roots` a pattern matches now. */
async function matchesUnder(roots: readonly string[], patterns: ReadonlyArray<(path: string) => boolean>): Promise<string[]> {
  const found = (await Promise.all(roots.map(pathsUnder))).flat().filter((path) => patterns.some((matches) => matches(path)));
  if (found.length > MATCH_LIMIT) throw new SandboxRefusal(`the permission set's patterns match ${found.length} files in ${roots.join(", ")}, more than the sandbox can hold one by one`);
  return found;
}

function pathsUnder(root: string): Promise<string[]> {
  const kept = walks.get(root);
  if (kept !== undefined && Date.now() - kept.at < WALK_KEPT_MS) return kept.paths;
  const paths = walk(root);
  walks.set(root, { at: Date.now(), paths });
  paths.catch(() => walks.delete(root));
  return paths;
}

async function walk(root: string): Promise<string[]> {
  const out: string[] = [];
  let level = [root];
  while (level.length > 0) {
    const next: string[] = [];
    // A hundred folders at once: enough to keep the disk busy, and no more handles than that.
    for (let i = 0; i < level.length; i += 100) {
      await Promise.all(
        level.slice(i, i + 100).map(async (folder) => {
          for (const entry of await fs.readdir(folder, { withFileTypes: true }).catch(() => [] as Dirent[])) {
            const path = `${folder}/${entry.name}`;
            out.push(path);
            if (entry.isDirectory() && !NOT_WALKED.has(entry.name)) next.push(path);
          }
        }),
      );
      if (out.length > WALK_LIMIT) throw new SandboxRefusal(`${root} holds more than ${WALK_LIMIT} files, too many to look through for the ones the permission set keeps from a script`);
    }
    level = next;
  }
  return out;
}

/** The system's temporary folder, as places compare. */
export const temporaryFolder = (): string => normalizePath(tmpdir());
