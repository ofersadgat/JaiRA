/**
 * Opening a JaiRA project: layout creation, config load, DB open, and startup
 * crash recovery (DESIGN §4.3 as revised by §1a item 1).
 *
 * v1 ownership model: one process at a time owns a project's `.jaira/`.
 * Recovery therefore treats every `running` task found at open time as
 * interrupted — there is no live engine that could still be driving it.
 */
import { createLogger } from "@declarative-ai/log";
import { refusal } from "@jaira/shared";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  jairaBuiltInPaths,
  baseAsProjectPaths,
  defaultConfig,
  jairaBasePaths,
  jairaPaths,
  JAIRA_DIR_NAME,
  LOCAL_SETTINGS_FILE_NAME,
  MACHINE_SETTINGS_FILE_NAME,
  mergeConfigLayers,
  parseConfig,
  personalProjectSettingsFile,
  projectSettingsKey,
  readJsonFile,
  SYSTEM_DIR_NAME,
  type JairaBasePaths,
  type JairaConfig,
  type JairaPaths,
  type JairaStorageConcern,
} from "@jaira/shared";
import { openDb, type JairaDb } from "./db";
import { applyStorage, isFileBacked, keepFingerprints, type ConcernFiles, type StorageReport } from "./fileStorage";
import { exportJournal, journalFiles, replayJournal } from "./journalFile";
import { conversationFiles, ConversationLog, exportConversations, replayConversations } from "./conversationFile";
import { ARTIFACT_ROWS, exportRows, fingerprintOf, replayRows, RowLog, rowFiles, TASK_ROWS } from "./rowFile";
import { SqliteSessionStore, type OpeningAuthor, type SessionScope } from "./sessionStore";
import type { JsonValue } from "@declarative-ai/json";
import { SqliteArtifactStore } from "./artifactStore";
import { ArtifactCommentStore } from "./artifactComments";
import { CommandLog } from "./commandLog";
import { JobStore, type JobRow } from "./jobs";
import { InteractionStore } from "./interactions";
import { RemoteHandleStore } from "./remoteHandles";
import { EventWaitStore, RepoWatchStore } from "./repoWatch";
import { EventQueueStore, ScheduleStore, WebhookStore } from "./eventStores";
import { EVENTS_TASK } from "./eventsWorkflow";
import { SqliteEventLog } from "./eventLog";
import { RuntimeStore } from "./runtime";
import { readRepositoryIdentity } from "@mist-weaver-framework/projects/node";
import { ensureLocalLayerIgnored, LOCAL_LAYER_IGNORE } from "./fileLayers";
import { TaskFileStore } from "./taskStore";
import { registerWorkspace, workspaceIdFor, workspaceIdOf } from "./workspace";
import { touch } from "./sync";
import { movePermissionSetsOutOfChat, moveTaskPermissionSets } from "./permissionSetsMove";
import { renameSessionTasks, renameSessionWorkflow } from "./sessionRename";
import { movePresetsToNames } from "./modelNamesMove";

/** Where this module's lines land in the log — see `refusal` for why a library declines out loud. */
const log = createLogger("jaira.persistence.project");

export interface Project {
  /**
   * A user's checkout, or the base root.
   *
   * `shared` is the base opened as a project in its own right, so both the workflows a person keeps
   * in `<root>/workflows` and JaiRA's own — the description sync, summarization, the conformance
   * check — have somewhere to be recorded. It is not a decoration: `createTask` refuses a branch on
   * one, which is what keeps those runs out of anybody's worktrees.
   */
  kind: "project" | "shared";
  paths: JairaPaths;
  /**
   * This workspace's id in the one database (decision 0013 §4) — what its tasks are owned by. See
   * `workspace.ts`.
   */
  workspace: string;
  config: JairaConfig;
  db: JairaDb;
  tasks: TaskFileStore;
  /**
   * Make the project's `.jaira/` and its `.gitignore`, if it has none yet, before something is written
   * there. A folder is a project by being in the list of open workspaces (`@mist-weaver-framework/projects`),
   * not by having `.jaira/`: the person, 2026-12-29, "if the project/workspace is defined but no jaira
   * folder exists, jaira should create it when it needs to do a write to a file in that folder". Its
   * own writers call it (a task's file, a run's snapshot); nothing for a replica or the shared root.
   */
  ensureLayout: () => void;
  runtime: RuntimeStore;
  events: SqliteEventLog;
  /** The command audit trail (DESIGN §4.2, §10.2). */
  commands: CommandLog;
  /** The artifact map: logical path → where the bytes went (DESIGN §7.6). */
  artifacts: SqliteArtifactStore;
  /** Comments on its published artifacts (a canvas's pins). */
  comments: ArtifactCommentStore;
  /** Process claims and child processes (DESIGN §4.2a). */
  jobs: JobStore;
  /**
   * Gates parked and not yet answered (DESIGN §7.1).
   *
   * Durable on purpose: a run that dies with a state parked on a person leaves the question behind
   * rather than taking it with it — see {@link InteractionStore}.
   */
  interactions: InteractionStore;
  /** The merge requests tasks have opened, and what each has already heard (decision 0004). */
  remotes: RemoteHandleStore;
  /** What the repository watcher last saw of each of this project's remotes (decision 0010 §2). */
  repoWatch: RepoWatchStore;
  /** When each task's guards first waited on each event name (decision 0010 §3). */
  eventWaits: EventWaitStore;
  /** Requests kept until their task takes them, schedules' last moments, and this project's webhooks (decision 0038). */
  eventQueue: EventQueueStore;
  schedules: ScheduleStore;
  webhooks: WebhookStore;
  /** What `config.storage` did to this connection — see {@link applyStorage}. Empty when everything
   *  is in the database, which is the default. */
  storage: StorageReport;
  /** Task ids marked `interrupted` by recovery during this open. */
  recovered: string[];
  /**
   * Task ids whose calls were left unsettled under a task that had already ended — a conversation's
   * turn the previous process quit under — and were settled `interrupted` by this open. The task
   * itself was not interrupted, which is why these are not in {@link recovered}.
   */
  recoveredCalls: string[];
  /**
   * Child processes found still open with no live owner — abandoned agents and
   * commands from a previous, crashed process. Reported, never killed.
   */
  orphans: JobRow[];
  close(): void;
}

/**
 * What of `.jaira/` should NOT be committed.
 *
 * `workflows/` and `skills/` are source — hand-edited and worth versioning, and they sit outside
 * `system/` for exactly that reason. `system/` used to be ignored wholesale on the argument that it
 * was derived per-checkout state, and DESIGN §4.4 retired that: once a concern's truth is a JSONL
 * git can merge, there is nothing derived left to hide, and hiding it would defeat the point of
 * choosing files at all. So the list INVERTED — it names what stays out rather than what comes in.
 *
 * Two things stay out:
 *
 *  - **The database.** It is a rebuildable index of those files now, and an unmergeable binary
 *    either way; committing it would also copy a stale one into every task worktree, since a
 *    worktree checkout mirrors the branch.
 *  - **`logs/`.** This machine talking to itself, conflicting on every line.
 *
 * Everything else is meant to be committed — which for `snapshots/` and `artifacts/` is a change,
 * and a deliberate one: a snapshot is content-addressed and immutable, so two people producing the
 * same one produce the same bytes, and an artifact is a run's output that its own project may well
 * want to keep. A project that disagrees can ignore either in its own `.gitignore`; what it cannot
 * do is un-ignore something this file hid from it.
 *
 * `.env.local` is here because `.jaira/` became a place credentials live (DESIGN §8.1) the moment it
 * became the FIRST project link of the secret chain. Its sibling `.env` is deliberately not ignored:
 * the `.local` suffix is the whole convention for "this machine's", and a project that wants to
 * commit a non-secret default has to be able to.
 */
const SYS = SYSTEM_DIR_NAME;
const JAIRA_GITIGNORE = `# Two files, and everything else under ${SYS}/ is meant to be COMMITTED —
# see DESIGN §4.4. Once a concern's truth is a JSONL that git can merge, there is
# nothing derived left to hide, and hiding it would defeat the point of choosing files.
#
# The database is what survives: it is a rebuildable index of those files now, and an
# unmergeable binary either way — the shared root's, where it lives (decision 0013 §4).
# The logs are this machine talking to itself and would conflict on every line.
${SYS}/jaira.db
${SYS}/jaira.db-wal
${SYS}/jaira.db-shm
${SYS}/logs/

# The key that signs this machine's approvals (SPEC §7.5.5). Committing it would hand
# every clone the ability to mint approvals for this disk, which is the one thing the
# signature exists to prevent — so it is ignored for a stronger reason than derived
# state: it is a secret.
${SYS}/machine.key

# This workspace's id in the shared database (decision 0013 §4). Committed, every clone
# of the repository would claim the same tasks.
${SYS}/workspace.id

# Credentials. .env.local is machine-local by convention and is the first project link of the
# secret chain (DESIGN §8.1). Its sibling .env is deliberately NOT ignored: a project that wants
# to commit a non-secret default has to be able to.
.env.local

# Settings of one machine: this project on this machine (settings.local.json, and its permission
# sets under local/), and in the shared root the machine's own (machine-settings.json). A workspace is
# one folder on one machine, so they are that machine's, and a clone elsewhere must not take them.
${LOCAL_SETTINGS_FILE_NAME}
${LOCAL_LAYER_IGNORE}
${MACHINE_SETTINGS_FILE_NAME}

# The project's setup for this machine alone (decision 0027): a target it names replaces the
# committed one in setup.json, here and nowhere else.
setup.local.json
setup.local.yaml
setup.local.yml
`;

/**
 * Make sure an EXISTING `.gitignore` hides the machine key.
 *
 * The template is written only when there is no file, which is right for taste — somebody who edited
 * their ignores should keep them — and wrong for exactly one line. Every root created before the key
 * existed has an ignore file that does not mention it, and the consequence of that gap is a secret
 * in a commit. So this one entry is appended when it is missing, and nothing else is ever touched.
 *
 * Idempotent, and generous about what counts as already handled: the name appearing anywhere, or the
 * whole `system/` directory being ignored wholesale, both mean there is nothing to add.
 */
function ensureKeyIgnored(ignoreFile: string): void {
  ensureIgnored(
    ignoreFile,
    "machine.key",
    `# Added by JaiRA: the key that signs this machine's approvals (SPEC §7.5.5). Committing
# it would hand every clone the ability to mint approvals for this disk.`,
  );
  ensureIgnored(
    ignoreFile,
    "workspace.id",
    `# Added by JaiRA: this workspace's id in the shared database (decision 0013 §4). Committed,
# every clone of the repository would claim the same tasks.`,
  );
}

/**
 * Make sure an EXISTING `.gitignore` hides this machine's settings for the project
 * (`settings.local.json`) and its files (`local/`, its permission sets) — the lines a root made before
 * those layers existed lacks, appended the way {@link ensureKeyIgnored} appends its own. Called before
 * either is first written, and at init. No file: the template, which carries both.
 */
export function ensureLocalSettingsIgnored(jairaDir: string): void {
  const ignoreFile = join(jairaDir, ".gitignore");
  let text: string;
  try {
    text = readFileSync(ignoreFile, "utf8");
  } catch {
    mkdirSync(jairaDir, { recursive: true });
    writeFileSync(ignoreFile, JAIRA_GITIGNORE, "utf8");
    return;
  }
  if (!text.split(/\r?\n/).some((line) => line.trim() === LOCAL_SETTINGS_FILE_NAME || line.trim() === `/${LOCAL_SETTINGS_FILE_NAME}`)) {
    const separator = text.length === 0 || text.endsWith("\n") ? "" : "\n";
    writeFileSync(ignoreFile, `${text}${separator}\n# Added by JaiRA: this project's settings on this machine, which a clone elsewhere must not take.\n${LOCAL_SETTINGS_FILE_NAME}\n`, "utf8");
  }
  ensureLocalLayerIgnored(jairaDir);
}

/** Append `system/<name>` to an existing ignore file that does not already hide it. */
function ensureIgnored(ignoreFile: string, name: string, comment: string): void {
  let text: string;
  try {
    text = readFileSync(ignoreFile, "utf8");
  } catch {
    return; // No file — the template is about to be written, and it carries the line.
  }
  if (text.includes(name)) return;
  if (text.split(/\r?\n/).some((line) => line.trim() === `${SYS}/` || line.trim() === SYS)) return;
  const separator = text.length === 0 || text.endsWith("\n") ? "" : "\n";
  writeFileSync(ignoreFile, `${text}${separator}\n${comment}\n${SYS}/${name}\n`, "utf8");
}

/**
 * Create the `.jaira/` layout (DESIGN §3). Idempotent; keeps an existing config.
 *
 * `baseDir` for the same reason {@link openProject} takes one: {@link jairaPaths} resolves the shared
 * root alongside the project's own directories, so a call that omits it reaches for `~/.jaira`
 * whether or not anything here reads it. Nothing here does — every directory written below is the
 * project's — but the resolution happens anyway, which is enough to make a test that only ever
 * wanted a scratch project depend on the developer's home.
 */
export function initProject(projectDir: string, baseDir?: string): JairaPaths {
  const paths = jairaPaths(projectDir, baseDir);
  mkdirSync(paths.workflowsDir, { recursive: true });
  mkdirSync(paths.skillsDir, { recursive: true });
  mkdirSync(paths.snapshotsDir, { recursive: true });
  mkdirSync(paths.tasksDir, { recursive: true });
  if (!existsSync(paths.settingsFile)) {
    // `integrations` is left out of the starter file. A connection is a fact about a MACHINE — its
    // hosts, its tokens — and belongs to the shared root; a project file that spelled the defaults out
    // would shadow whatever the shared root says, in every project created after it was said.
    //
    // `autopilot` is left out for the same reason and a stronger one: how sure a conversation has to
    // be before it answers FOR YOU is a fact about you, not about a checkout, and a project that
    // spelled the default out would silently override the answer you gave once in the shared root.
    // `functions` likewise: which model judges your tool calls, whether a workflow may publish, and
    // whether the built-in refusals stand are set once, in the shared root, and a project states only
    // what it changes.
    //
    // `appearance` likewise, and it is the plainest case: how the app looks is set once, for you, in
    // `personal-settings.json` or the shared root, and a project states a look only to change it.
    //
    // `limits` likewise: whether a refused message tries again when the allowance resets is yours.
    // `archive` too: when finished work leaves the board is a habit of yours, not of a checkout.
    // `desktop` too: when an agent may take your mouse and keyboard is yours.
    // `conversations` too: a starter spelling out the built-in defaults would override what Shared picks.
    const { integrations: _machineWide, autopilot: _yours, functions: _alsoYours, appearance: _yourLook, limits: _yourLimits, archive: _yourArchive, desktop: _yourDesktop, conversations: _none, ...starter } = defaultConfig();
    writeFileSync(paths.settingsFile, JSON.stringify(starter, null, 2) + "\n", "utf8");
  }
  const ignoreFile = join(paths.jairaDir, ".gitignore");
  if (existsSync(ignoreFile)) {
    ensureKeyIgnored(ignoreFile);
    ensureLocalSettingsIgnored(paths.jairaDir);
  } else writeFileSync(ignoreFile, JAIRA_GITIGNORE, "utf8");
  return paths;
}

/**
 * Does this directory have a `.jaira/` in it?
 *
 * Asked directly rather than through {@link jairaPaths}, which resolves the SHARED root alongside the
 * project's own directories — so a question about one directory used to depend on where the base
 * root was, and answering "is this a project" for a path somebody typed reached into `~/.jaira`.
 * Nothing about the answer needs it: the whole question is whether one directory exists.
 */
export function isProject(projectDir: string): boolean {
  return existsSync(join(resolve(projectDir), JAIRA_DIR_NAME));
}

/**
 * Create the shared base root's layout. Idempotent, and called on every open.
 *
 * Created eagerly rather than on first use so the directory a user is told to put shared workflows
 * in actually exists — an empty `~/.jaira/workflows` is a working answer to "where do these go?",
 * where a missing one is a question. No `settings.json` is written: an absent base config means "no
 * base layer", which is a different and better default than one full of defaults that then silently
 * override nothing.
 */
export function initBase(baseDir?: string, builtInDir?: string): JairaBasePaths {
  const base = jairaBasePaths(baseDir);
  mkdirSync(base.workflowsDir, { recursive: true });
  mkdirSync(base.functionsDir, { recursive: true });
  mkdirSync(base.skillsDir, { recursive: true });
  // Run state for the base opened as a project. Created with the rest so the layout is whole after
  // one call, rather than half-created until the first run happens to need the other half.
  mkdirSync(base.snapshotsDir, { recursive: true });
  mkdirSync(base.tasksDir, { recursive: true });
  // The same rule a project's `.jaira/` follows, for a stronger reason: plenty of people keep their
  // home directory in a synced folder or a dotfiles repository, and a database that lands there is
  // one machine's run history replicated onto every other.
  const ignoreFile = join(base.baseDir, ".gitignore");
  if (existsSync(ignoreFile)) ensureKeyIgnored(ignoreFile);
  else writeFileSync(ignoreFile, JAIRA_GITIGNORE, "utf8");
  // The permission sets left `chat/` (2026-11-05): this root's own files are moved and renamed before
  // its settings or workflows are read (`permissionSetsMove.ts`).
  movePermissionSetsOutOfChat({
    permissionSetsDir: join(base.baseDir, "permission-sets"),
    workflowsDir: base.workflowsDir,
    settingsFiles: [base.settingsFile, base.personalSettingsFile],
  });
  // `chat/session` became `session` (2026-11-18, `sessionRename.ts`): this root's copy and settings.
  renameSessionWorkflow({ workflowsDir: base.workflowsDir, settingsFiles: [base.settingsFile, base.personalSettingsFile] });
  // Presets became aliases and families (2026-12-31, `modelNamesMove.ts`): this root's own layers.
  const own = [base.settingsFile, base.machineSettingsFile, base.personalSettingsFile];
  movePresetsToNames([jairaBuiltInPaths(builtInDir).settingsFile, ...own], own);
  return base;
}

/**
 * Open the SELECTED root as a project in its own right (DESIGN §3.1, amended).
 *
 * Where a run of a workflow living in `<root>/workflows` is recorded. Scoped to the root by
 * construction — it IS the root — which is the property that matters: point the root elsewhere and
 * these tasks stop being listed, because a different root is a different library with a different
 * history.
 *
 * Deliberately not `openProject(baseDir)`, and not for one reason but four. `openProject` refuses a
 * directory with no `.jaira/`, and the base has none — its directories sit directly under it.
 * `jairaPaths(baseDir)` would therefore look for `~/.jaira/.jaira/workflows`. `worktreesDir` would
 * resolve beside a home directory that is not a git repository. And `loadLayeredConfig` would merge
 * the base config with ITSELF, since for this layout `paths.settingsFile` and `paths.base.settingsFile`
 * are the same file — harmless today only because merging a document over itself is idempotent, and
 * a trap the moment a merge rule stops being.
 *
 * So the config is parsed from the base alone — over the built-in layer, the one layer behind the base,
 * and under the person's own, the one layer read after everything: there is no project layer between
 * them, because the base IS the root being opened.
 */
export function openSharedProject(opts?: { now?: () => number; staleMs?: number; baseDir?: string; builtInDir?: string }): Project {
  const base = initBase(opts?.baseDir, opts?.builtInDir);
  const paths = baseAsProjectPaths(base.baseDir, opts?.builtInDir);
  return openAt(paths, loadLayeredConfig(paths), "shared", opts);
}

/**
 * A session store wired to whatever `config.storage.conversations` says.
 *
 * THE constructor for one, and the reason it exists rather than nine `new SqliteSessionStore(db, …)`
 * calls: a store built by hand writes to the table and not to the file, which is invisible until the
 * database is thrown away and the conversations are not there. An unscoped store — no task — gets no
 * log because it has nothing to name a file by; it is a read already narrowed.
 */
export function sessionStoreFor(project: Project, scope: SessionScope = {}, openingBy?: OpeningAuthor, chatSettings?: JsonValue): SqliteSessionStore {
  const filed = isFileBacked(project.config.storage.conversations);
  const log =
    filed && scope.taskId !== undefined
      ? new ConversationLog(project.paths.conversationsDir, project.config.storage.format, scope.taskId)
      : undefined;
  return new SqliteSessionStore(project.db, { snapshotsDir: project.paths.snapshotsDir, ...scope }, log, openingBy, chatSettings);
}

/**
 * The effective configuration: every layer, weakest first — what JaiRA ships (`$SYSTEM/settings.json`,
 * decision 0006), the shared base root's `settings.json`, the project's, this machine's own
 * (`machine-settings.json`), the project's on this machine (`.jaira/settings.local.json`), the person's
 * own `personal-settings.json`, and the person's for this project (`projects/<key>/personal-settings.json`)
 * — least to most specific, person first, then machine, then project (DESIGN §3; the layers of
 * 2026-09-23 and 2026-11-17). Absent files are empty layers, so a machine with no base root behaves
 * exactly as before one existed.
 *
 * The shared root standing as a project has no project layer: its paths name the base's own files for
 * the project's two, read once (see {@link layeredConfigOf}), and nobody's settings for it as a project.
 */
export function loadLayeredConfig(paths: JairaPaths): JairaConfig {
  return layeredConfigOf(layerFilesOf(paths));
}

/** The layer files of {@link loadLayeredConfig}, weakest first. */
export function layerFilesOf(paths: JairaPaths): string[] {
  const root = paths.projectDir === paths.base.baseDir;
  return [
    paths.builtIn.settingsFile,
    paths.base.settingsFile,
    paths.settingsFile,
    paths.base.machineSettingsFile,
    paths.localSettingsFile,
    paths.base.personalSettingsFile,
    ...(root ? [] : [personalProjectSettingsFileOf(paths)]),
  ];
}

// A project's repository identity — `readRepositoryIdentity` — is read by `@mist-weaver-framework/projects/node`, which
// the permission sets' layer roots read too without reaching for everything a project opens.
export { readRepositoryIdentity } from "@mist-weaver-framework/projects/node";

/**
 * The person's settings for this project — `<base>/projects/<key>/personal-settings.json`, keyed by its
 * repository identity, so every clone of it, on any machine, has the same one.
 */
export function personalProjectSettingsFileOf(paths: Pick<JairaPaths, "projectDir" | "base">): string {
  return personalProjectSettingsFile(paths.base, projectSettingsKey(readRepositoryIdentity(paths.projectDir), paths.projectDir));
}

/**
 * Read and merge a stack of layer files, weakest first, and parse the result.
 *
 * A file named twice is read once, in its FIRST place — the shared root opened as a project has ONE
 * settings file for both roles (`baseAsProjectPaths`), and reading it again as the project would merge
 * a document over itself, which doubles every `files.hidden` rule now that the lists concatenate. A
 * missing file is an empty layer; a malformed one is still an error.
 */
function layeredConfigOf(files: readonly string[]): JairaConfig {
  const docs = [...new Set(files)].map((file) => (existsSync(file) ? readJsonFile(file) : undefined));
  const merged = mergeConfigLayers(docs);
  return merged === undefined ? defaultConfig() : parseConfig(merged);
}

export function openProject(
  projectDir: string,
  opts?: {
    now?: () => number;
    staleMs?: number;
    baseDir?: string;
    builtInDir?: string;
    /**
     * A replica of another machine's workspace (decision 0013 §6), opened to be READ: its rows belong
     * to the owner, so nothing here recovers, claims, merges or re-registers them — a task running
     * there is not interrupted by a window reading its copy here.
     */
    replica?: boolean;
    /**
     * A folder in the list of open workspaces: a project whether or not it has a `.jaira/` yet, which is
     * made when JaiRA first writes there (`Project.ensureLayout`). Without it, a folder with no `.jaira/`
     * is refused, as the CLI wants for the folder it was started in.
     */
    listed?: boolean;
  },
): Project {
  const paths = jairaPaths(projectDir, opts?.baseDir, opts?.builtInDir);
  if (!existsSync(paths.jairaDir)) {
    if (opts?.listed !== true) throw refusal(log, `${paths.projectDir} is not a JaiRA project (no .jaira/ — run 'jaira init')`);
    if (!existsSync(paths.projectDir)) throw refusal(log, `${paths.projectDir} does not exist`);
  }
  initBase(paths.base.baseDir, opts?.builtInDir);
  // A replica is another machine's to move; its owner does, and the copy follows.
  if (opts?.replica !== true) {
    movePermissionSetsOutOfChat({ permissionSetsDir: join(paths.jairaDir, "permission-sets"), workflowsDir: paths.workflowsDir, settingsFiles: [paths.settingsFile] });
    renameSessionWorkflow({ workflowsDir: paths.workflowsDir, settingsFiles: [paths.settingsFile] });
    movePresetsToNames(layerFilesOf(paths), [paths.settingsFile, paths.localSettingsFile, personalProjectSettingsFileOf(paths)]);
  }
  return openAt(paths, loadLayeredConfig(paths), "project", opts);
}

/**
 * The open itself, once the layout and the configuration have been decided.
 *
 * Shared by both entry points because everything from here down is the same question — what does this
 * database say was happening when we last looked? — and the two differ only in where the layout came
 * from and how its config was resolved.
 */
function openAt(
  paths: JairaPaths,
  config: JairaConfig,
  kind: Project["kind"],
  opts?: { now?: () => number; staleMs?: number; replica?: boolean },
): Project {
  const replica = opts?.replica === true;
  const now = opts?.now ?? Date.now;
  // Everything under `system/` is generated, so a missing one is regenerated rather than refused.
  // Deleting it is how a person discards state whose format has moved on, and a clone of a project
  // that committed only its settings never had one to begin with: the database is gitignored, and
  // the directories beside it exist only once something has been written to them. Both used to fail
  // the open, because `new Database` on a path whose directory is missing reports a missing
  // directory rather than a project that needs one.
  //
  // The same two directories `initProject` guarantees under it, and no more — the JSONL directories
  // belong to their writers, and only a file-backed concern gets one (see below).
  //
  // Only where `.jaira/` is already: a listed folder without one gets it on its first write
  // (`ensureLayout`), not for being opened. One that has it and lost its `.gitignore` — made by a write
  // that came before the rule, or by hand — has it written again before anything else lands there.
  const laidOut = existsSync(paths.jairaDir);
  if (laidOut) {
    mkdirSync(paths.snapshotsDir, { recursive: true });
    mkdirSync(paths.tasksDir, { recursive: true });
    if (kind === "project" && !replica && !existsSync(join(paths.jairaDir, ".gitignore"))) ensureLocalSettingsIgnored(paths.jairaDir);
  }
  let ensured = laidOut;
  const ensureLayout = (): void => {
    if (ensured || kind !== "project" || replica) return;
    ensureLocalSettingsIgnored(paths.jairaDir);
    ensured = true;
  };
  // The one database, in the shared root (decision 0013 §4) — created with its directory when this is
  // the first workspace this machine opens.
  mkdirSync(dirname(paths.dbFile), { recursive: true });
  const db = openDb(paths.dbFile);
  // The permission sets left `chat/` (2026-11-05): a conversation that names its stack by the old
  // reference is given the new one before anything reads it (`permissionSetsMove.ts`).
  if (!replica) moveTaskPermissionSets(paths.tasksDir, paths.snapshotsDir, db);
  // …and `chat/session` became `session`: a conversation's task file names the new id.
  if (!replica) renameSessionTasks(paths.tasksDir, db);
  // A copy of another machine's workspace is its owner's id, as written; this machine's own is held to
  // what the database knows (`workspaceIdFor`: a committed id file is not a second clone's to take).
  const workspace = replica ? workspaceIdOf(paths) : workspaceIdFor(db, paths);
  if (!replica) registerWorkspace(db, workspace, paths.projectDir);
  // BEFORE anything reads: a concern kept in files too has what its files say brought into the
  // database when they moved since JaiRA last had them, and its files started when it has none
  // (`fileStorage.ts`, decision 0018 §11). After this the database is the truth.
  const files: Record<JairaStorageConcern, ConcernFiles> = {
    journal: {
      dir: paths.journalDir,
      replay: () => replayJournal(db, paths.journalDir),
      fingerprint: () => fingerprintOf(journalFiles(paths.journalDir).map((f) => f.file)),
      export: (taskIds) => exportJournal(db, paths.journalDir, taskIds),
    },
    conversations: {
      dir: paths.conversationsDir,
      replay: () => replayConversations(db, paths.conversationsDir),
      fingerprint: () => fingerprintOf(conversationFiles(paths.conversationsDir)),
      export: (taskIds) => exportConversations(db, paths.conversationsDir, config.storage.format, taskIds),
    },
    tasks: {
      dir: paths.taskRowsDir,
      replay: () => replayRows(db, paths.taskRowsDir, TASK_ROWS),
      fingerprint: () => fingerprintOf(rowFiles(paths.taskRowsDir)),
      export: (taskIds) => exportRows(db, paths.taskRowsDir, TASK_ROWS, taskIds),
    },
    artifacts: {
      dir: paths.artifactRowsDir,
      replay: () => replayRows(db, paths.artifactRowsDir, ARTIFACT_ROWS),
      fingerprint: () => fingerprintOf(rowFiles(paths.artifactRowsDir)),
      export: (taskIds) => exportRows(db, paths.artifactRowsDir, ARTIFACT_ROWS, taskIds),
    },
  };
  const storage = applyStorage(db, workspace, config.storage, replica ? {} : files, now);
  // Only a concern kept in files gets a directory to write to — a recorder handed one would otherwise
  // append to files nothing reads, which is a slower way of writing to /dev/null.
  const journalDir = isFileBacked(config.storage.journal) ? paths.journalDir : undefined;
  const taskLog = isFileBacked(config.storage.tasks) ? new RowLog(paths.taskRowsDir) : undefined;
  const artifactLog = isFileBacked(config.storage.artifacts) ? new RowLog(paths.artifactRowsDir) : undefined;
  const runtime = new RuntimeStore(db, workspace, taskLog);
  const jobs = new JobStore(db, opts?.staleMs, workspace);
  // A task's file is not in the database: its writes reach the change log from here (decision 0018).
  // Its removal is the task's deletion too — after the runtime row's, whose tombstone it must not
  // turn back into a change.
  const tasks = new TaskFileStore(paths.tasksDir, replica ? undefined : (taskId, removed) => touch(db, "task", taskId, taskId, removed), ensureLayout);
  // The conversations made before decision 0021 said what they were by their workflow's id — see there.
  if (!replica) tasks.stampConversations();

  // Read orphans BEFORE reaping: the rows are the only record those processes ever
  // existed, and an abandoned agent is still running and still billing.
  const at = now();
  // A claim whose process is GONE — a crash a moment ago, its heartbeat still fresh — is ended now, as
  // abandoned, rather than believed for another half a minute: its task reads as the crash it was at
  // this open, not `running` with nothing running (`JobStore.deadOwners`). Its children go on the orphan
  // report first: the agents it started may still be running.
  const dead = replica ? [] : jobs.deadOwners(at);
  const orphans = replica ? [] : [...jobs.orphans(at), ...jobs.childrenOf(dead)];
  for (const token of dead) jobs.endOwner(token, "abandoned", at);
  // A task with a live claim is being driven by another process right now — the
  // whole point of §4.2a. Only genuinely abandoned tasks are recovered.
  const recovered = replica ? [] : runtime.recoverInterrupted(at, (taskId) => jobs.liveRunJob(taskId, at) !== undefined);
  const recoveredCalls = replica ? [] : runtime.recoverUnsettledCalls(at);
  if (!replica) jobs.reapStale(at);

  return {
    kind,
    paths,
    workspace,
    config,
    db,
    tasks,
    ensureLayout,
    runtime,
    events: new SqliteEventLog(db, journalDir),
    commands: new CommandLog(db),
    artifacts: new SqliteArtifactStore(db, artifactLog),
    comments: new ArtifactCommentStore(db),
    jobs,
    interactions: new InteractionStore(db, workspace),
    remotes: new RemoteHandleStore(db, workspace),
    repoWatch: new RepoWatchStore(db, workspace),
    eventWaits: new EventWaitStore(db),
    eventQueue: new EventQueueStore(db),
    schedules: new ScheduleStore(db, workspace, (taskId) => (tasks.tryRead(taskId)?.system === EVENTS_TASK ? EVENTS_TASK : taskId)),
    webhooks: new WebhookStore(db, workspace),
    recovered,
    recoveredCalls,
    orphans,
    storage,
    close: () => {
      // What the files are as JaiRA leaves them: the next open trusts the database over them.
      if (!replica) keepFingerprints(db, workspace, config.storage, files, now);
      db.close();
    },
  };
}
