/**
 * The fleet as the window sees it (decision 0013 §1–§3): this machine, the machines it is paired with,
 * and the pairing code it is showing, for Settings → Machines.
 */
import type { JsonValue } from "@declarative-ai/json";
import type { ChatSettings } from "./operationVocabulary";
import type { SettingsSyncView } from "./settingsSync";
import type { FileChange } from "./changeLog";

export type MachineOsTag = "windows" | "mac" | "linux";

/**
 * This machine on the tailnet (decision 0022 §3): the one Tailscale sign-in, which is also what makes it
 * reachable from the machines paired with it.
 *
 * - `off`: not signed in. With {@link node} it is still registered (signed out); without, it never was.
 * - `signing-in`: waiting for the person to sign in at {@link signInUrl}.
 * - `on`: signed in as {@link user}, called {@link node} on {@link tailnet}, published at {@link url}.
 * - `removing`: waiting for Tailscale to remove it ({@link consoleUrl} is where).
 * - `down`: it was on the tailnet and stopped without being asked to — the helper or the Tailscale app
 *   went away, see {@link reason}. Still wanted: JaiRA tries again by itself, and Settings counts it an
 *   error until it is back.
 * - `unavailable`: it cannot sign in here — see {@link reason} (another home, no helper, the Tailscale
 *   app signed out).
 */
export interface TailnetView {
  state: "off" | "signing-in" | "on" | "removing" | "down" | "unavailable";
  /** Which Tailscale: JaiRA's bundled helper, or the installed app (which signs in and out itself). */
  via?: "helper" | "tailscale";
  signInUrl?: string;
  /** The account signed in, or signed in last. */
  user?: string;
  /** This machine's name on the tailnet: `jaira-desktop-vuvo7fl`; for one never signed in, the name it will have. */
  node?: string;
  /** The tailnet's DNS suffix: `tail0b4faa.ts.net`. */
  tailnet?: string;
  /** Where this machine's engine is published: `https://jaira-desk.tail4c2e.ts.net`. */
  url?: string;
  /** This machine's page in Tailscale's admin console. */
  consoleUrl?: string;
  /** Why it is unavailable, or what went wrong. */
  reason?: string;
  /** For `unavailable` because this is not the default home: the home this engine runs from. */
  home?: string;
}

/** What a device on the tailnet answered at `/.well-known/jaira`: a JaiRA machine, or a phone running JaiRA. */
export interface TailnetJaira {
  kind: "machine" | "phone";
  /** The machine's id, or the phone's device id. */
  id: string;
  label: string;
  version: string;
  os?: MachineOsTag | "android" | "ios";
  form?: MachineForm;
  /** The address that answered: what pairing and the connection use. */
  url: string;
  /** It allows auto pair (decision 0022, amended 2026-11-25): a machine of the same Tailscale account pairs with it with no code. */
  autoPair?: boolean;
}

/**
 * One device on the tailnet (decision 0022 §4), as Tailscale describes it, and what answered on it.
 */
export interface TailnetDeviceView {
  /** Tailscale's stable id for the device. */
  id: string;
  /** Its host name: `mac-mini`, `jaira-desktop-vuvo7fl`. */
  name: string;
  /** `mac-mini.tail4c2e.ts.net`. */
  dnsName: string;
  /** Tailscale's word for its system: `windows`, `macOS`, `linux`, `android`, `iOS`. */
  os: string;
  online: boolean;
  lastSeenAt?: number;
  /** JaiRA answered there; absent when nothing did, or the device is offline, or it was not asked yet. */
  jaira?: TailnetJaira;
  /** It was asked, and nothing answered as JaiRA. */
  noJaira?: boolean;
  /** An older registration of this machine (its name with a `-N`, offline). */
  olderSelf?: boolean;
  /** Its page in Tailscale's admin console. */
  consoleUrl?: string;
  /** The Tailscale account it is signed in as (its login), when Tailscale says. */
  user?: string;
  /** Auto pair with it was tried lately and did not pair: why. */
  autoPairFailed?: string;
}

/**
 * What a machine IS, for the icon that stands for it. Guessed where the machine can tell (a battery is
 * a laptop) and the person's to correct, in Settings → Machines.
 */
export type MachineForm = "desktop" | "laptop" | "mini" | "server";

export const MACHINE_FORMS: readonly MachineForm[] = ["desktop", "laptop", "mini", "server"];

/** A stored or received form, when it is one; a machine that never said is a desktop. */
export function machineFormOf(raw: unknown): MachineForm {
  return MACHINE_FORMS.includes(raw as MachineForm) ? (raw as MachineForm) : "desktop";
}

export interface MachineView {
  id: string;
  label: string;
  os: MachineOsTag;
  form: MachineForm;
  /** The person's tags, not counting the OS. */
  tags: string[];
  /**
   * The folder this machine's new workspaces go in, each in a folder named after its project
   * ({@link workspaceFolderName}). The person's choice, else {@link guessProjectsFolder}'s. Absent from
   * a machine that predates it.
   */
  projectsFolder?: string;
}

export interface PeerView extends MachineView {
  url?: string;
  /** `online`: connected now. `mismatch`: connected, but on another protocol — see {@link reason}. */
  state: "online" | "offline" | "connecting" | "mismatch";
  version?: string;
  /** What hosts its engine, as it last said: the desktop app, `jaira serve`, or a CLI command. */
  host?: "desktop" | "server" | "cli";
  lastSeenAt?: number;
  /** Why it is not online, when known. */
  reason?: string;
  /** It can reach this machine: it holds a token this machine issued. */
  canReachHere: boolean;
}

/**
 * A phone paired with this machine (decisions 0013, amended 2026-09-30, and 0022 §6): it runs no engine
 * and keeps no copy, and holds a token this machine issued.
 */
export interface DeviceView {
  id: string;
  label: string;
  kind: "phone";
  pairedAt: number;
  /** When it last said hello with its token. */
  lastUsedAt?: number;
  /** It has a connection open now. */
  connected: boolean;
}

export interface MachinesView {
  /**
   * `copy`: what of the other machines' tasks this one keeps a copy of (decision 0013 §6). `port`: the
   * loopback port its engine listens on for other machines and devices, while it does — what Tailscale
   * publishes, and what `adb reverse` points an emulator at.
   */
  self: MachineView & {
    tailnet: TailnetView;
    version: string;
    copy: CopyChoice;
    port?: number;
    settings?: SettingsSyncView;
    /**
     * Allow auto pair (decision 0022, amended 2026-11-25): a machine on the tailnet signed in to Tailscale
     * as the same account pairs with this one with no code, and this one pairs by itself with any such
     * machine that allows it too.
     */
    autoPair: boolean;
  };
  machines: PeerView[];
  /** The phones that hold a token for this machine. */
  devices: DeviceView[];
  /** Every device on the tailnet, while signed in (decision 0022 §4). */
  tailnetDevices: TailnetDeviceView[];
  /** When the tailnet's devices were last asked whether JaiRA runs there. */
  checkedAt?: number;
  /** This machine asked a device to show a code (Pair), and waits for the person to type it here. */
  asking?: { device: string; expiresAt: number };
  /** Another machine or a phone asked this one to show a code: the pop-up's. */
  asked?: { by: { label: string; kind: "machine" | "phone"; os?: MachineOsTag | "android" | "ios"; form?: MachineForm }; code: string; expiresAt: number };
  /**
   * The code being shown under Pair a phone, while it is valid. `nearby`: phones on this machine's
   * local network can find it to pair (decision 0013, amended 2026-10-04) — its pairing listener's port
   * and the addresses it is announced on, the likeliest first.
   */
  pairing?: { code: string; expiresAt: number; nearby?: { port: number; addresses: string[] } };
  /**
   * A phone that proved the code over the local network and is joining the tailnet. `signInUrl`: its
   * Tailscale sign-in page, opened in the browser; approving it there lets the phone on.
   */
  phone?: { label: string; signInUrl?: string };
  /** What phones did on the pairing listener in the last ten minutes, oldest first. */
  nearbyLog?: NearbyEvent[];
}

/** One step of a phone on the pairing listener, from its address on the local network. */
export interface NearbyEvent {
  from: string;
  what: "connected" | "wrong-code" | "paired" | "sign-in" | "refused" | "left";
  /** A refusal's reason, or the phone's name once it said it. */
  detail?: string;
  at: number;
}

/**
 * What of the other machines' tasks this machine keeps a copy of (decision 0013 §6; the person,
 * 2026-09-27: "we can do not archived with everything as a choice"):
 *
 *  - `everything` — every task of every workspace;
 *  - `not-archived` — every task that is not archived: one archived on its machine leaves the copy;
 *  - `chosen` — the tasks that are not archived, of the projects in {@link projects} only;
 *  - `nothing` — no copy, and the one kept so far is removed.
 */
export interface CopyChoice {
  mode: "everything" | "not-archived" | "chosen" | "nothing";
  /** For `chosen`: the remote project keys (`jaira-machine://…`) to copy. */
  projects?: string[];
}

/** How long a pairing code works. */
export const PAIRING_CODE_MS = 10 * 60 * 1000;

/**
 * The URL an engine's WebSocket is at, from the address a person types or a machine publishes.
 *
 * - A name is reached over TLS: `desk.tail4c2e.ts.net` is `wss://desk.tail4c2e.ts.net/engine`, which is
 *   what Tailscale serves.
 * - An address that says `http://` (or `ws://`) is taken at its word.
 * - A bare IP address or `localhost` is plain too, since nothing holds a certificate for one: the
 *   loopback listener itself, as an emulator reaches it through `adb reverse` (`127.0.0.1:47318`), or
 *   a tailnet address the helper serves without certificates.
 *
 * Read with a pattern rather than `URL`: a phone parses addresses too, and React Native's `URL` has no
 * setters.
 */
export function engineUrlOf(address: string): string {
  const parts = /^(?:([a-z][a-z0-9+.-]*):\/\/)?(?:[^/?#@]*@)?(\[[^\]]+\]|[^/?#:]+)(?::(\d+))?(?:[/?#].*)?$/i.exec(address.trim());
  if (parts === null) throw new Error(`'${address}' is not an address`);
  const scheme = parts[1]?.toLowerCase();
  const host = parts[2]!.toLowerCase();
  const literal = host === "localhost" || host.startsWith("[") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
  const plain = scheme === undefined ? literal : scheme === "http" || scheme === "ws";
  const port = parts[3] !== undefined && Number(parts[3]) !== (plain ? 80 : 443) ? `:${Number(parts[3])}` : "";
  return `${plain ? "ws" : "wss"}://${host}${port}/engine`;
}

/** The host (and port) of an engine URL, for saying where something is. */
export function hostOfUrl(url: string): string {
  return /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#@]*@)?([^/?#]+)/i.exec(url)?.[1] ?? url;
}

/** A pairing code as people read and type it: spaces, dots and case do not matter. */
export function normalizePairingCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/**
 * A repository's identity across clones and machines (decision 0013 §4): its remote URL with the scheme,
 * credentials, port, `.git` and the host's case taken off. `git@github.com:Me/Repo.git`,
 * `https://me@github.com/Me/Repo` and `ssh://git@github.com:22/Me/Repo.git` are all `github.com/Me/Repo`.
 * The path keeps its case: some forges treat it as significant. Undefined for something that is not a
 * remote URL.
 */
export function repositoryIdentity(remoteUrl: string): string | undefined {
  let text = remoteUrl.trim();
  if (text === "") return undefined;
  // scp-like: user@host:path
  const scp = /^(?:[^@/]+@)?([^:/]+):(?!\/)(.+)$/.exec(text);
  if (scp !== null && !/^[a-z]+:\/\//i.test(text)) text = `ssh://${scp[1]}/${scp[2]}`;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return undefined;
  }
  if (url.protocol === "file:") return undefined;
  const host = url.hostname.toLowerCase();
  const path = decodeURIComponent(url.pathname)
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "")
    .replace(/^\/+/, "");
  if (host === "" || path === "") return undefined;
  return `${host}/${path}`;
}

/** The last part of an identity or directory: what a grouped project is called. */
export function projectNameOf(identityOrDir: string): string {
  const parts = identityOrDir.split(/[\\/]/).filter((p) => p !== "");
  return parts[parts.length - 1] ?? identityOrDir;
}

const REMOTE_PREFIX = "jaira-machine://";

/**
 * The project key of a workspace on another machine (decision 0013 §7): every project-scoped channel
 * takes it like a local directory, and the engine forwards the request to that machine.
 */
export function remoteProjectKey(machineId: string, dir: string): string {
  return `${REMOTE_PREFIX}${machineId}/${encodeURIComponent(dir)}`;
}

/** The machine and directory of a remote project key, or undefined for a local one. */
export function parseRemoteProjectKey(key: string | undefined): { machineId: string; dir: string } | undefined {
  if (key === undefined || !key.startsWith(REMOTE_PREFIX)) return undefined;
  const rest = key.slice(REMOTE_PREFIX.length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return undefined;
  return { machineId: rest.slice(0, slash), dir: decodeURIComponent(rest.slice(slash + 1)) };
}

/** One workspace in a project's placement order (decision 0013 §5). */
export interface PlacementWorkspace {
  /** The workspace's project key: a directory here, a remote key elsewhere. */
  project: string;
  /** `machineId|dir`, what the order and caps are written by. */
  key: string;
  machineId: string;
  label: string;
  dir: string;
  self: boolean;
  cap?: number;
  running: number;
  /** Why it would take no new run now; absent when it would. */
  why?: string;
}

export interface PlacementView {
  identity?: string;
  workspaces: PlacementWorkspace[];
  /** Whether the person has set an order, or it is the default (other machines first). */
  ordered: boolean;
}

/**
 * The machines in the order placement prefers them when they are level (Settings → Machines, decision
 * 0013 §5 amended 2026-11-27): every machine of the fleet by id, this one included, most preferred first.
 */
export interface MachineOrderView {
  order: string[];
  /** Whether the person has set the order, or it is the default (other machines as paired, this one last). */
  set: boolean;
}

/**
 * Where a task may run (decision 0013 §5, amended 2026-10-02 and 2026-11-27): the set of workspaces the
 * window's filter showed when it was started, or the one the person picked. Absent, or naming neither:
 * any of the project's workspaces. A task with no free workspace in its set WAITS for that set, and is
 * never started somewhere else instead.
 */
export interface RunTarget {
  /** A machine, by id: one of ITS workspaces that is free. */
  machine?: string;
  /** One workspace, by its project key (a directory here, a remote key elsewhere). Wins over `machine`. */
  project?: string;
}

/** One workspace asked whether it has room, and what it answered. */
export interface PlacementAsk {
  at: number;
  /** The workspace's project key. */
  project: string;
  machineId: string;
  /** The machine's name. */
  label: string;
  dir: string;
  /** Why it took no new run; absent when it had room. */
  why?: string;
  /**
   * What holds it, when it took no new run but could be started in anyway, by hand (`placement:runOn` —
   * the waiting phase's "Start in …", 2026-12-03, the person: "there should be a button / way to choose
   * to force placement even if a workspace isnt free"). Absent when it had room, and when nothing could
   * start there whatever the person said: offline, without a tag the task requires, with no recent
   * reading, out of usage.
   */
  held?: HoldKind;
}

/**
 * What holds a workspace that could be started in anyway, mildest first: its uncommitted changes, a
 * machine busy or short of memory, a task working in it, its cap on runs at once reached.
 */
export type HoldKind = "changes" | "cpu" | "memory" | "working" | "full";

/** One thing done to get a placed task going, once it had somewhere to run. */
export interface StartStep {
  at: number;
  /**
   * `workspace`: its worktree was made. `pin`: its workflow was frozen as it stood. `setup`: the
   * project's setup target its workflow asks for ran on the machine first (decision 0027).
   */
  kind: "workspace" | "pin" | "setup";
  /** What it was done to: the worktree's branch, the workflow's id, the setup target. */
  what: string;
  tookMs: number;
  /** How it went, when there is more to say: `3 steps, 2 already done`, `waits for approval`. */
  detail?: string;
}

/**
 * How a task came to run where it does — written once, when it starts, and drawn above the message
 * that started it (`jaira.placed`, `hostRows.ts`).
 */
export interface PlacementNote {
  /** When placing began. */
  since: number;
  /** When a workspace took it. */
  at: number;
  target?: RunTarget;
  /** Workspaces asked in all, and how many of those had no room. */
  asked: number;
  refused: number;
  /** How many times it waited before asking again. */
  waits: number;
  /** The round that placed it: every workspace asked, the one that took it last. */
  asks: PlacementAsk[];
  on: { project: string; machineId: string; label: string; dir: string };
  /** A person sent it there by hand ("Run on…"), room or none. */
  byHand?: true;
  /** What starting it then did. */
  steps?: StartStep[];
}

/** What `task:start` answers: where a task went, or that it waits. */
export interface StartedTask {
  taskId: string;
  project?: string;
  placedOn?: string;
  queued?: true;
}

/** A task that has not started because nothing it may run on has room — or that is being placed now. */
export interface QueuedPlacement {
  taskId: string;
  project: string;
  requires: string[];
  since: number;
  /** `placing`: its workspaces are being asked for the first time. `waiting`: none had room. */
  phase: "placing" | "waiting";
  target?: RunTarget;
  /** What the composer picked for the start it waits for: the chips read it while there is no run to read. */
  settings?: ChatSettings;
  asked: number;
  refused: number;
  waits: number;
  /** The latest round. */
  asks: PlacementAsk[];
  /** When it last asked, and when it asks again. */
  askedAt?: number;
  nextAt?: number;
}

/** What a workspace's checkout says of itself: the git half of a session's shell environment. */
export interface WorkspaceGit {
  /** Absent when detached. */
  branch?: string;
  /** Commits on the branch that its upstream does not have. Absent with no upstream. */
  ahead?: number;
  /** Commits on its upstream the branch does not have, as of the last fetch. Absent with no upstream. */
  behind?: number;
  /** Lines added and removed in the working tree since the last commit. */
  added?: number;
  removed?: number;
  /** The open merge request (or pull request) of the branch, when its forge has one and can be asked. */
  mergeRequest?: { provider: "gitlab" | "github"; number: number; url: string; state: "open" | "merged" | "closed"; draft?: true };
}

/** A branch of a workspace's checkout, as the composer's branch menu lists it. */
export interface WorkspaceBranch {
  /** What a switch takes: `feature`, or a remote's `origin/feature`. */
  name: string;
  /** The remote branch it tracks, for one of the checkout's own. */
  upstream?: string;
  /** When its newest commit was made, in ms. */
  at?: number;
  subject?: string;
}

/**
 * What switching a workspace's branch would meet (`workspace:branches`): its branches, what is not
 * committed (the person is asked what to do with it), and the other conversations at work there.
 */
export interface WorkspaceBranches {
  current?: string;
  local: WorkspaceBranch[];
  /** The remotes' branches none of its own tracks: switching to one makes the branch that tracks it. */
  remote: WorkspaceBranch[];
  /** Files changed or new since the last commit, the first 20; `dirtyCount` is all of them. */
  dirty: string[];
  dirtyCount: number;
  /** Conversations and tasks at work in the workspace now, other than the one asking. */
  busy: Array<{ taskId: string; title: string }>;
}

/** Switch a workspace's branch. `dirty` says what becomes of uncommitted changes; absent, there must be none. */
export interface WorkspaceSwitchRequest {
  project: string;
  branch: string;
  /** A new branch at the current commit. */
  create?: boolean;
  /** `carry`: they come along where git can carry them; `stash`: put aside first. */
  dirty?: "carry" | "stash";
  /** The conversation asking, by task id: not counted among the others at work. Not `taskId`, which
   * would send the request to that task's home instead of the workspace named. */
  asking?: string;
}

/** A commit, as the composer's sync menu lists it. */
export interface WorkspaceCommit {
  hash: string;
  short: string;
  /** When it was committed, in ms. */
  at?: number;
  author?: string;
  subject: string;
}

/**
 * A workspace's branch against its upstream (`workspace:sync`, the composer's sync menu): the commits
 * a push would send and those a pull would bring, newest first (the first 30 of each; the counts are
 * all of them). No upstream: nothing to compare, and the menu says so.
 */
export interface WorkspaceSync {
  branch?: string;
  /** `origin/main`. */
  upstream?: string;
  ahead: WorkspaceCommit[];
  behind: WorkspaceCommit[];
  aheadCount: number;
  behindCount: number;
  /** Files changed or new since the last commit: a pull that cannot carry them refuses. */
  dirtyCount: number;
  /** Why the fetch asked for did not happen; the counts are then as of the last one that did. */
  fetchFailed?: string;
}

/** What the sync menu does: send the branch's commits, or bring its upstream's (`ff`, `rebase`, `merge`). */
export type WorkspaceSyncAction = "push" | "pull-ff" | "pull-rebase" | "pull-merge";

/**
 * A workspace's working tree against its last commit (`workspace:changes`, the composer's changes
 * menu): each file changed, new or removed, with its lines, as a task's Changes panel draws them.
 */
export interface WorkspaceChanges {
  files: FileChange[];
  /** Every file, where {@link files} stops short (a very large change). */
  count: number;
  /** No commit yet: there is nothing to compare against. */
  unborn?: true;
}

/** A switch made, or what it needs the person to decide first. */
export type WorkspaceSwitchResult =
  | { switched: true; branch: string; stashed?: string }
  | { switched: false; needs: "dirty"; dirty: string[]; dirtyCount: number };

/**
 * A conversation on its way between two machines' workspaces: everything it is, as the leaving machine
 * exports it (`task:moveOut`), and whether it is to be picked up again waiting where it lands.
 */
export interface ConversationMoveOut {
  taskId: string;
  /** The task, as a replica is sent it (persistence's `TaskBundle`). */
  bundle: JsonValue;
  /** Every blob its records name. */
  blobs: Record<string, string>;
  /** The files of the snapshot it runs under, when it has one. */
  snapshot?: Record<string, string>;
  resume: boolean;
}

/** One workspace a conversation could run in. */
export interface EnvironmentWorkspace {
  /** Its project key: a directory here, a remote key elsewhere. */
  project: string;
  dir: string;
  /** Its folder's name. */
  label: string;
  /** Tasks running in it (a parked one is still running), and tasks waiting for it. */
  running: number;
  queued: number;
  git?: WorkspaceGit;
  /** Why it would take no new run now; absent when it would. */
  why?: string;
}

/** One machine of the fleet that has a workspace of the project, with how busy it is. */
export interface EnvironmentMachine {
  id: string;
  label: string;
  self: boolean;
  os: MachineOsTag;
  form: MachineForm;
  state: PeerView["state"];
  /** Its load, when it answered: cores, the share of them working (0–1), and memory in bytes. */
  cores?: number;
  cpu?: number;
  memoryFree?: number;
  memoryTotal?: number;
  workspaces: EnvironmentWorkspace[];
}

/**
 * Where a project's conversations can run, in the order tasks are placed (decision 0013 §5): what the
 * bar under the composer says and the list it opens offers.
 */
export interface EnvironmentView {
  identity?: string;
  machines: EnvironmentMachine[];
}

/** One folder's folders, for the picker (decision 0013 §8). */
export interface FolderListing {
  dir: string;
  /** The folder above, absent at a root. */
  parent?: string;
  entries: Array<FolderEntry>;
  /** The folder itself, as an entry says each folder in it — so the folder browsed to can be chosen. */
  here?: Omit<FolderEntry, "name" | "path">;
  /** The machine's roots to jump to: its home, and its drives on Windows. */
  roots: string[];
}

/** A folder as a listing says it. */
export interface FolderEntry {
  name: string;
  path: string;
  /** It holds a `.jaira`. */
  project: boolean;
  /** It holds a `.git`. */
  git: boolean;
  /** Its repository identity (`repositoryIdentity`), as a workspace of it is grouped by; absent with no remote, or from an older engine. */
  identity?: string;
}

/** An answer waiting for a machine that is offline (decision 0013 §7). */
export interface OutboxView {
  id: string;
  /** The machine it waits for. */
  machine: string;
  /** What it is, in words: "a decision at a gate". */
  what: string;
  at: number;
}


/**
 * Where a machine's new workspaces go when its person has not said: the folder most of its open
 * workspaces already sit in, else `Code` in the home folder. `sep` is the machine's own separator.
 */
export function guessProjectsFolder(home: string, workspaceDirs: readonly string[], sep: "/" | "\\" = "/"): string {
  const parents = new Map<string, number>();
  for (const dir of workspaceDirs) {
    const trimmed = dir.replace(/[\\/]+$/, "");
    const at = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
    if (at <= 0) continue;
    const parent = trimmed.slice(0, at);
    parents.set(parent, (parents.get(parent) ?? 0) + 1);
  }
  let best: string | undefined;
  let count = 0;
  for (const [parent, n] of parents) if (n > count || (n === count && best !== undefined && parent < best)) [best, count] = [parent, n];
  return best ?? `${home.replace(/[\\/]+$/, "")}${sep}Code`;
}

/**
 * A new workspace's folder name in a projects folder: the project's name, or `name-1`, `name-2`, …
 * when that is taken (a folder already there, or another workspace's).
 */
export function workspaceFolderName(name: string, taken: (candidate: string) => boolean): string {
  const base = name.trim().replace(/[\\/:*?"<>|]+/g, "-").replace(/^\.+/, "") || "project";
  if (!taken(base)) return base;
  for (let n = 1; ; n++) if (!taken(`${base}-${n}`)) return `${base}-${n}`;
}
