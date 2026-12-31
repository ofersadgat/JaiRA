/**
 * The workflow browser and lint surface (DESIGN §11.1, §14 phase 7).
 *
 * "Read-only tree of state files with lint results; editing happens in the user's
 * editor, JaiRA watches and re-lints." Two consequences shape this module:
 *
 *  - **It must survive a broken workflows directory.** The user is editing these
 *    files in another window, so at any instant one may be half-saved, invalid
 *    JSON, or referencing a state that does not exist yet. A lint surface that
 *    throws on the first bad file tells the author nothing; every failure is
 *    reported as a diagnostic against a file instead. (This is why it does not
 *    reuse `readWorkflowFiles`, which is right to throw for execution.)
 *  - **Roots are derived, not declared.** A state file is a workflow root when no
 *    other state names it as a child AND its id is not nested under another
 *    state's id — a state owns the namespace under its own id (WORKFLOWS.md §6),
 *    so a file inside one is a substate however it got there. This matches how
 *    `jaira task create --workflow <rootStateId>` is used. If mutual references
 *    leave no root at all, the states are reported as unreachable rather than
 *    silently yielding an empty browser.
 *
 * Linting is `validateBundle` with `strict: true` — the mode its own docs reserve
 * for a lint/CI surface, where every `functionRef` is expected to resolve. The
 * pre-run gate in `beginTaskRun` deliberately stays non-strict, because a state a
 * run never enters never needs its function.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import type { FunctionCapabilities } from "@declarative-ai/exec";
import { parseReferencedFile, resolveStateRef, snapshotHash, stateIdFromPath, validateBundle, type LoadedState, type Vfs } from "@declarative-ai/hw";
import { baseAsProjectPaths, componentConfigIssues, eventFilterProblem, isEventEnabled, isEventName, onEventCallsOf, parseJsonText, type JairaConfig, type JairaPaths } from "@jaira/shared";
import { approvalRefusalMessage, approveCommandFor } from "@jaira/shared";
import type { LintIssue, StatePermissionSetIssue, WorkflowBrowser, WorkflowEntry, WorkflowFileEntry, WorkflowLayer, WritableLayer } from "@jaira/shared";
import type { Project } from "./project";
import { checkLabel } from "./runLabel";
import { isStateFile } from "./snapshots";
import { scriptStatesIn } from "./workflowScripts";
import { loadWorkflowBundle } from "./permissionSets";
import { scriptContextOf, userModules, watchingForUnapproved, withheldApprovalsOf, type ScriptContext } from "./userModules";
import { workflowLoadOptions } from "./workflowRefs";
import { disabledAmong } from "./disabled";
import { workflowLayerDirs } from "./fileLayers";

// The view models live in `@jaira/shared` so the renderer can name them without
// reaching into this Node-only package.
export type { LintIssue, LintSeverity, WorkflowBrowser, WorkflowEntry, WorkflowFileEntry } from "@jaira/shared";

/**
 * Read every state file under a workflows dir, keeping parse failures as data.
 *
 * Exported because the conformance digest needs the same tolerant read: both
 * surfaces look at a directory the user is editing, and both would rather report
 * one bad file than lose the other twenty.
 */
export function readWorkflowsTolerantly(
  workflowsDir: string,
  /**
   * `scripts: false` reads the state FILES alone, compiling no script — for a question only a file can
   * answer. `context` is the project's a script here compiles in (`scriptContextOf`).
   */
  options: { scripts?: boolean; context?: ScriptContext } = {},
): {
  files: Record<string, unknown>;
  errors: Map<string, string>;
  /** A workflow script's state, by its `files` key, to the script a person edits to change it. */
  scripts: Map<string, string>;
} {
  const files: Record<string, unknown> = {};
  const errors = new Map<string, string>();
  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.isFile() || !isStateFile(entry.name)) continue;
      const rel = relative(workflowsDir, full).split(sep).join("/");
      try {
        files[rel] = parseReferencedFile(rel, readFileSync(full, "utf8"));
      } catch (e) {
        // The author is mid-edit: report it against the file, don't abort the pass.
        errors.set(rel, (e as Error).message);
      }
    }
  };
  walk(workflowsDir);
  // The workflow SCRIPTS here (hw SCRIPTS.md): each as the ROOT state it compiles to, which is what
  // a listing lists. The phases and calls it generates are not files anyone edits, and a load reaches
  // them by id (`scriptStateFor`). A script that does not compile is reported against its file, as a
  // malformed state file is.
  const scripts = new Map<string, string>();
  if (options.scripts === false) return { files, errors, scripts };
  for (const { key, script, root, document } of scriptStatesIn(workflowsDir, (file, message) => errors.set(file, message), options.context)) {
    if (!root) continue;
    if (files[key] !== undefined) {
      errors.set(script, `'${key}' and '${script}' both define this state — keep one`);
      continue;
    }
    files[key] = document;
    scripts.set(key, script);
  }
  return { files, errors, scripts };
}

/**
 * The states a raw state file names as children.
 *
 * A child that declares no `state` runs the one its KEY names (WORKFLOWS.md §6), so the default has
 * to be applied here too — this is what root derivation subtracts, and without it every child of a
 * state that used the shorthand would be reported as a workflow root of its own.
 */
function childStatesOf(raw: unknown): string[] {
  if (raw === null || typeof raw !== "object") return [];
  const children = (raw as { children?: unknown }).children;
  if (children === null || typeof children !== "object") return [];
  const out: string[] = [];
  for (const [key, decl] of Object.entries(children as Record<string, unknown>)) {
    if (decl === null || typeof decl !== "object") continue;
    const state = (decl as { state?: unknown }).state;
    out.push(typeof state === "string" ? state : `./${key}`);
  }
  return out;
}

function labelOf(raw: unknown): string | undefined {
  if (raw === null || typeof raw !== "object") return undefined;
  const label = (raw as { label?: unknown }).label;
  return typeof label === "string" ? label : undefined;
}

export interface BrowseOptions {
  /** The registry a run would use, so `functionRef`s are resolved while linting. */
  functions?: ReadonlyMap<string, FunctionCapabilities>;
  /**
   * The effective `events` settings (decision 0010 §2): an `on_event` guard on an event switched off
   * there never fires, and says so. Absent: not checked. A project's browse reads its own config.
   */
  events?: Pick<JairaConfig, "events">;
  /** Each bucket's standing layers (`config.permissions.layers`), lowered into the states as a run lowers them. */
  standingLayers?: Readonly<Record<string, readonly string[]>>;
}

/**
 * Where a browse, a digest or a sync reads its workflows from.
 *
 * Named because there are two answers and they are not the same shape. With a project open the
 * search is three layers deep and writes land in the project's `.jaira/`; with none open the shared
 * root is the only layer a PERSON has and writes land in it. Either way the built-in layer
 * (decision 0006) closes the list, read and never written — which is why {@link layer} cannot be
 * it. Everything downstream — the browser, the
 * digest, the sync baseline — needs the same four facts, and a second code path that re-derived
 * them is how the projectless mode would end up disagreeing with the project one about which file
 * a state came from.
 */
export interface LayerSource {
  /** The layer roots, in search order — first match wins, exactly as reference resolution does. */
  layers: ReadonlyArray<{ dir: string; layer: WorkflowLayer }>;
  /**
   * The layer this source AUTHORS in: the one a sync may propose files against, and the one a
   * baseline hashes. Always the first layer — the others are inherited and read-only from here.
   */
  layer: WritableLayer;
  paths: JairaPaths;
  searchPath?: readonly string[] | undefined;
  tasks: TaskIndex;
  /** The effective `events` settings the lint checks `on_event` guards against — see {@link BrowseOptions.events}. */
  events?: Pick<JairaConfig, "events">;
  /** The project's standing layers — see {@link BrowseOptions.standingLayers}. */
  standingLayers?: Readonly<Record<string, readonly string[]>>;
}

/**
 * The layers a root's OWN directories are followed by: the built-in one (decision 0006), unless it
 * is already listed.
 *
 * Browsed for the reason the base is browsed from a project — a state a person can run has to be
 * visible where runnable states are shown, and a shipped workflow that fails to lint should say so
 * in the listing rather than at the first start. Deduplicated by directory, as `paths.roots` is.
 */
function withBuiltIn(
  own: ReadonlyArray<{ dir: string; layer: WorkflowLayer }>,
  paths: JairaPaths,
): Array<{ dir: string; layer: WorkflowLayer }> {
  const dir = paths.builtIn.workflowsDir;
  return own.some((entry) => entry.dir === dir) ? [...own] : [...own, { dir, layer: "system" }];
}

/** The layers a project searches — the settings' six, most specific first — and the project layer as the one it writes. */
export function projectSource(project: Project): LayerSource {
  // Every layer is browsed, or the states a project inherits would be invisible in exactly the surface
  // meant to show what it can run — and a lint error in a shared workflow would only ever surface as a
  // load failure in whichever project first used it. Most specific first (decision 0023, amended
  // 2026-11-18): the person's and this machine's copies stand in front of the project's.
  return {
    layers: withBuiltIn(
      workflowLayerDirs(project.paths)
        .filter((one) => one.layer !== "system")
        .map((one) => ({ dir: one.dir, layer: one.layer })),
      project.paths,
    ),
    layer: "project",
    paths: project.paths,
    searchPath: project.config.workflows.path,
    tasks: tasksOf(project),
    events: project.config,
    standingLayers: project.config.permissions.layers,
  };
}

/**
 * The shared root as the ONE layer, for when no project is open.
 *
 * `$`, `$JAIRA` and `$BASE` all name it, which is the truth when it is the only root there is.
 * `$PROJECT` resolves to the base's parent and means nothing; there is no project for it to mean.
 *
 * No tasks, and that is not a gap: a task belongs to a project, so with none open there is nothing
 * to be running or drifted.
 */
export function baseSource(baseDir: string, project?: Project): LayerSource {
  const paths = basePathsAsLayer(baseDir);
  // The shared root's own project, when it is open. Its runs are what make a shared state's view say
  // anything at all about what has happened in it — which tasks are here, which are pinned to a
  // stale snapshot. Without it every shared state reads as one nothing has ever run, and the Files
  // view says so, wrongly.
  // Above Shared, the person's and this machine's own (decision 0023, amended 2026-11-18).
  return {
    layers: withBuiltIn(
      workflowLayerDirs(paths)
        .filter((one) => one.layer !== "system")
        .map((one) => ({ dir: one.dir, layer: one.layer })),
      paths,
    ),
    layer: "base",
    paths,
    tasks: project === undefined ? EMPTY_TASKS : tasksOf(project),
    ...(project !== undefined ? { events: project.config } : {}),
  };
}

/**
 * Browse and lint the live `workflows/` directories a source names.
 *
 * Pure read — nothing is snapshotted or written, so a UI can call this on every
 * file-watch event.
 */
export function browseSource(source: LayerSource, options: BrowseOptions = {}): WorkflowBrowser {
  const events = options.events ?? source.events;
  const standingLayers = options.standingLayers ?? source.standingLayers;
  return browseLayers(source.paths, source.layers, source.searchPath, source.tasks, {
    ...options,
    ...(events !== undefined ? { events } : {}),
    ...(standingLayers !== undefined ? { standingLayers } : {}),
  });
}

/** Browse and lint the project's live `workflows/` directory. */
export function browseWorkflows(project: Project, options: BrowseOptions = {}): WorkflowBrowser {
  return browseSource(projectSource(project), options);
}

/**
 * Browse and lint the SHARED root with no project open.
 *
 * The app browses `~/.jaira` on its own — it is machine-global, it exists before any checkout, and
 * it is where a workflow meant to outlive one project is authored. Until this existed that surface
 * was the only one in JaiRA that showed state files and never linted them, so a shared workflow was
 * unvalidated in exactly the mode people write shared workflows in: nothing was red because nothing
 * had looked.
 */
export function browseBaseWorkflows(baseDir: string, options: BrowseOptions = {}, project?: Project): WorkflowBrowser {
  return browseSource(baseSource(baseDir, project), options);
}

/**
 * A `JairaPaths` whose single layer root is the shared root.
 *
 * This used to be a local fiction whose run-state fields were, in its own words, "filled in for the
 * type's sake and never read". They are read now — the shared root is a project (DESIGN §3.1,
 * amended) — so the layout moved to `@jaira/shared` beside the base paths it derives from, and this
 * is the alias the browse surfaces kept.
 */
const basePathsAsLayer = (baseDir: string): JairaPaths => baseAsProjectPaths(resolve(baseDir));

/** What a task lookup answers. Empty with no project — see {@link baseSource}. */
export interface TaskIndex {
  byWorkflow: Map<string, string[]>;
  pins: Map<string, Array<{ taskId: string; snapshotHash: string }>>;
}

const EMPTY_TASKS: TaskIndex = { byWorkflow: new Map(), pins: new Map() };

/** Tasks per workflow root, so the browser answers "is anything using this?". */
function tasksOf(project: Project): TaskIndex {
  const byWorkflow = new Map<string, string[]>();
  const pins = new Map<string, Array<{ taskId: string; snapshotHash: string }>>();
  for (const row of project.runtime.list()) {
    const meta = project.tasks.tryRead(row.taskId);
    if (!meta) continue;
    const list = byWorkflow.get(meta.workflow) ?? [];
    list.push(row.taskId);
    byWorkflow.set(meta.workflow, list);
    if (row.snapshotHash !== undefined) {
      const list = pins.get(meta.workflow) ?? [];
      list.push({ taskId: row.taskId, snapshotHash: row.snapshotHash });
      pins.set(meta.workflow, list);
    }
  }
  return { byWorkflow, pins };
}

/**
 * The browse itself, over whatever layers it is handed: the lint, kept while nothing it read has
 * changed (see {@link keptLint}), with the tasks laid over it fresh.
 *
 * Extracted so the projectless case is the SAME code rather than a second, thinner reader that would
 * quietly disagree with this one about what a root is or which issues count.
 */
function browseLayers(
  paths: JairaPaths,
  layers: ReadonlyArray<{ dir: string; layer: WorkflowLayer }>,
  searchPath: readonly string[] | undefined,
  tasks: TaskIndex,
  options: BrowseOptions,
): WorkflowBrowser {
  return withTasks(keptLint(paths, layers, searchPath, options), tasks);
}

/**
 * Which tasks run each workflow, and which of them are pinned to other source — read fresh on every
 * browse, since a task starts or finishes without any workflow file changing.
 *
 * Every array is the caller's own: a kept lint is shared between browses, so what is handed out is
 * a copy, down to the entries this lays tasks into.
 */
function withTasks(lint: WorkflowBrowser, tasks: TaskIndex): WorkflowBrowser {
  return {
    ...lint,
    workflows: lint.workflows.map((workflow) => {
      const pins = workflow.snapshotHash === undefined ? [] : (tasks.pins.get(workflow.rootId) ?? []);
      return {
        ...workflow,
        taskIds: tasks.byWorkflow.get(workflow.rootId) ?? [],
        // A task pinned to a different hash is running older source — worth showing, since execution
        // reads the snapshot and never live `workflows/` (§5.3). A workflow that did not load has no
        // hash to differ from.
        driftedTasks: pins.filter((pin) => pin.snapshotHash !== workflow.snapshotHash).map((pin) => pin.taskId),
      };
    }),
    files: [...lint.files],
    unreachable: [...lint.unreachable],
    ...(lint.disabled !== undefined ? { disabled: [...lint.disabled] } : {}),
  };
}

/**
 * A lint kept, with everything it read: each file's time and size (or that it was absent), and each
 * folder's entries.
 */
interface KeptLint {
  lint: WorkflowBrowser;
  readings: Map<string, string>;
  /** The module pair the lint resolved functions through (the process's, rebuilt when settings change). */
  modules: ReturnType<typeof userModules>;
  approvals: string;
}

const keptLints = new Map<string, KeptLint>();
/** Browses kept, the last asked: a few per open project (its own, the shared root's). */
const KEEP_LINTS = 16;
/**
 * A file changed this recently may change again within its clock's tick (whole seconds on some file
 * systems) without its time moving, so a lint that read one is not kept — git's "racy" rule.
 */
const SETTLED_MS = 2000;
/** More inputs than this (a search path pointing somewhere large) and statting them costs what the lint does: not kept. */
const MOST_READINGS = 4000;

/**
 * The lint of a set of layers, kept while nothing it read has changed.
 *
 * A browse parses, loads and checks every layer's workflows — 70–120 ms with a person's own (2026-11-06),
 * and the board, the file tree and a state's view each ask for one, per project, on every change. The
 * watcher cannot be what says a kept one is stale: it does not watch recursively on Linux, it watches
 * only the workflows folders, and another process (a CLI's approval) changes what a lint says. So what
 * was read is read again, cheaply: the folders a lint walks are listed and each file statted, with
 * every file the loader reached through its file system (a prompt, a type, a guard — in whatever
 * layer it searched), and the approvals the modules answer by. Any difference, and the lint is done
 * again. The settings it was handed are its key.
 *
 * A registry handed in (`functions`) is nothing this can compare, so such a lint is never kept.
 */
function keptLint(
  paths: JairaPaths,
  layers: ReadonlyArray<{ dir: string; layer: WorkflowLayer }>,
  searchPath: readonly string[] | undefined,
  options: BrowseOptions,
): WorkflowBrowser {
  if (options.functions !== undefined) return lintLayers(paths, layers, searchPath, options);
  const key = JSON.stringify([
    layers,
    searchPath ?? null,
    paths.roots,
    options.events?.events ?? null,
    options.standingLayers ?? null,
  ]);
  const modules = userModules();
  const kept = keptLints.get(key);
  if (kept !== undefined && kept.modules === modules && kept.approvals === approvalsReading(modules) && unchanged(kept.readings)) {
    keptLints.delete(key);
    keptLints.set(key, kept);
    return kept.lint;
  }
  keptLints.delete(key);
  const started = Date.now();
  const reached = new Set<string>();
  const lint = lintLayers(paths, layers, searchPath, options, (vfs) => ({
    list: (dir) => {
      reached.add(dir);
      return vfs.list(dir);
    },
    read: (file) => {
      reached.add(file);
      return vfs.read(file);
    },
  }));
  // What a lint reads without its file system: the state files and scripts along the search path, and
  // each layer's permission sets.
  const folders = new Set<string>([
    ...layers.map((entry) => entry.dir),
    ...searchPathOf(paths, searchPath),
    ...paths.roots.map((root) => join(root, "permission-sets")),
  ]);
  const readings = new Map<string, string>();
  let newest = 0;
  const take = (path: string): number => {
    const { reading, mtimeMs } = readingOf(path);
    readings.set(path, reading);
    newest = Math.max(newest, mtimeMs);
    return mtimeMs;
  };
  const walk = (dir: string): void => {
    if (readings.has(dir) || readings.size > MOST_READINGS) return;
    take(dir);
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (!readings.has(full)) take(full);
    }
  };
  for (const dir of folders) walk(dir);
  for (const path of reached) if (!readings.has(path)) take(path);
  if (readings.size <= MOST_READINGS && newest < started - SETTLED_MS) {
    keptLints.set(key, { lint, readings, modules, approvals: approvalsReading(modules) });
    while (keptLints.size > KEEP_LINTS) keptLints.delete(keptLints.keys().next().value!);
  }
  return lint;
}

/** The directories a bare state id is searched along, as the loader's options name them. */
function searchPathOf(paths: JairaPaths, searchPath: readonly string[] | undefined): string[] {
  const root = workflowLoadOptions(paths, searchPath !== undefined ? { path: searchPath } : {}).defaultRoot;
  return root === undefined ? [] : typeof root === "string" ? [root] : [...root];
}

/** A file's time and size, a folder's entries, or that nothing is there — and when it last changed. */
function readingOf(path: string): { reading: string; mtimeMs: number } {
  let stat;
  try {
    stat = statSync(path);
  } catch {
    return { reading: "absent", mtimeMs: 0 };
  }
  if (!stat.isDirectory()) return { reading: `${stat.mtimeMs} ${stat.size}`, mtimeMs: stat.mtimeMs };
  let names: string[];
  try {
    names = readdirSync(path).sort();
  } catch {
    names = [];
  }
  return { reading: `folder ${names.join("\u0000")}`, mtimeMs: stat.mtimeMs };
}

function unchanged(readings: ReadonlyMap<string, string>): boolean {
  for (const [path, reading] of readings) if (readingOf(path).reading !== reading) return false;
  return true;
}

/** The approvals the modules answer by — another process (the CLI's `approve`) may change them. */
function approvalsReading(modules: ReturnType<typeof userModules>): string {
  if (modules === undefined) return "";
  return JSON.stringify([[...modules.approvals.all()], modules.approvals.unverified()]);
}

/** Forget every kept lint — for a test that changes what a lint reads behind its back. */
export function forgetKeptLints(): void {
  keptLints.clear();
}

/** The lint itself: every layer read, loaded and checked. Tasks are laid over it by {@link withTasks}. */
function lintLayers(
  paths: JairaPaths,
  layers: ReadonlyArray<{ dir: string; layer: WorkflowLayer }>,
  searchPath: readonly string[] | undefined,
  options: BrowseOptions,
  /** Wraps the loader's file system — how {@link keptLint} learns what a lint read. */
  watchReads?: (vfs: Vfs) => Vfs,
): WorkflowBrowser {
  const byStateId = new Map<string, { file: string; raw: unknown; layer: WorkflowLayer; root: string }>();
  const fileEntries: WorkflowFileEntry[] = [];
  // Every layer's scripts compile in THIS project's context, as its loads do (`workflowLoadOptions`).
  const context = scriptContextOf(paths, searchPath);
  for (const { dir, layer } of layers) {
    const { files, errors, scripts } = readWorkflowsTolerantly(dir, { context });
    for (const [file, message] of errors) {
      fileEntries.push({ stateId: stateIdFromPath(file).replace(/\.(ts|js)$/i, ""), file, error: message, layer, root: dir });
    }
    for (const [key, raw] of Object.entries(files)) {
      const stateId = stateIdFromPath(key);
      // A workflow script is listed as the file it IS, which is what an editor opens.
      const file = scripts.get(key) ?? key;
      const label = labelOf(raw);
      // First layer wins, exactly as reference resolution does — the later copy is kept in the list
      // and flagged with the layer whose copy is read, because "your base workflow is being overridden
      // here" — and by whom — is worth seeing.
      const winner = byStateId.get(stateId);
      if (winner === undefined) byStateId.set(stateId, { file, raw, layer, root: dir });
      fileEntries.push({
        stateId,
        file,
        ...(label !== undefined ? { label } : {}),
        layer,
        root: dir,
        ...(winner !== undefined ? { shadowed: true, shadowedBy: winner.layer } : {}),
      });
    }
  }
  fileEntries.sort((a, b) => a.stateId.localeCompare(b.stateId) || a.layer.localeCompare(b.layer));

  // A child reference is a PATH (WORKFLOWS.md §2.1), so `./critique` and `feature/plan/critique`
  // can name the same state. Roots are derived by "no one references me", which only works if both
  // spellings are reduced to the canonical id first.
  const loadOptions = workflowLoadOptions(paths, { tolerant: true, ...(searchPath !== undefined ? { path: searchPath } : {}) });
  const refOptions = watchReads !== undefined && loadOptions.vfs !== undefined ? { ...loadOptions, vfs: watchReads(loadOptions.vfs) } : loadOptions;
  // The winning file per state id, keyed BY id — which is what makes the project's copy of a state
  // the one a bundle loads while the base copy sits inert beside it in the listing.
  const effective: Record<string, unknown> = {};
  for (const [stateId, { raw }] of byStateId) effective[stateId] = raw;
  // What is switched off (decision 0021), from the same winning files — a follow file answering with
  // what it follows — so the tree, the board and a start all read one list.
  const disabled = disabledAmong(new Map([...byStateId].map(([stateId, { raw }]) => [stateId, raw])), refOptions);
  const off = new Set(disabled);
  for (const entry of fileEntries) if (entry.shadowed !== true && entry.error === undefined && off.has(entry.stateId)) entry.disabled = true;
  const referenced = new Set<string>();
  for (const [stateId, { raw }] of byStateId) {
    for (const state of childStatesOf(raw)) {
      try {
        // The whole search path: `resolveStateRef` still cannot SEARCH it (no filesystem in hand),
        // but it folds a `$BASE/…` or absolute spelling back to the bare id the file is listed
        // under, so a root is not "referenced" under one name and listed under another.
        referenced.add(resolveStateRef(state, { ...refOptions, from: stateId }));
      } catch {
        // An unresolvable reference is a load/lint diagnostic below, not a reason to lose the tree.
      }
    }
  }
  // A state nested under another state's id is a SUBSTATE whether or not anything wires it in yet:
  // a state owns the namespace under its own id (WORKFLOWS.md §6 — with no `children` block the
  // directory alone mounts what lives there). Being unreferenced does not promote it: a file
  // authored under `feature/plan/` that `feature/plan` does not (yet) declare is a child-in-waiting,
  // and listing it as a workflow of its own put substates on the top-level board. It lands in
  // `unreachable` instead, which is the honest description of its situation.
  const underState = (id: string): boolean => {
    for (let cut = id.lastIndexOf("/"); cut > 0; cut = id.lastIndexOf("/", cut - 1)) {
      if (byStateId.has(id.slice(0, cut))) return true;
    }
    return false;
  };
  const roots = [...byStateId.keys()].filter((id) => !referenced.has(id) && !underState(id)).sort();

  const covered = new Set<string>();
  const workflows: WorkflowEntry[] = roots.map((rootId) => {
    const source = byStateId.get(rootId);
    const label = labelOf(source?.raw);
    const base: WorkflowEntry = {
      rootId,
      ...(label !== undefined ? { label } : {}),
      states: [],
      issues: [],
      // Laid in by `withTasks`, fresh on every browse.
      taskIds: [],
      driftedTasks: [],
      layer: source?.layer ?? "project",
      ...(off.has(rootId) ? { disabled: true as const } : {}),
    };
    let bundle;
    // Per ROOT, not per browse: two roots must not pool their withheld symbols, or a workflow that
    // calls nothing would be reported as needing the approval its neighbour needs.
    const modules = userModules();
    const watch = modules !== undefined ? watchingForUnapproved(modules) : undefined;
    // What is wrong with a PERMISSION_SET (decision 0007) — a mode that is not one, a reference cycle, a
    // tool nothing knows. Collected rather than thrown, so a bad entry is an issue against the
    // state that wrote it and the rest of the workflow still lints.
    const permissionSetIssues: StatePermissionSetIssue[] = [];
    try {
      bundle = loadWorkflowBundle(effective, rootId, {
        ...(watch !== undefined ? { ...refOptions, symbols: watch.symbols } : refOptions),
        onPermissionSetIssue: (issue) => permissionSetIssues.push(issue),
        ...(options.standingLayers !== undefined ? { standingLayers: options.standingLayers } : {}),
      });
    } catch (e) {
      // An unresolvable child reference or a malformed state: the closure is
      // unknown, so the only honest answer is the load error itself.
      //
      // Unless the gate is the reason. An unapproved module contributes no symbol, so its call site
      // fails to resolve and the load error says `'confidence.score' is not a known operation` —
      // which is what a typo says too. Read only on the FAILING path: missing in one directory is
      // the ordinary way of being found in the next, so a miss is only evidence once the load is
      // over and lost.
      const needsApproval = modules !== undefined && watch !== undefined ? withheldApprovalsOf(modules, watch.withheld()) : [];
      return {
        ...base,
        states: [rootId],
        loadError: (e as Error).message,
        ...(needsApproval.length > 0 ? { needsApproval } : {}),
      };
    }
    const states = Object.keys(bundle.states).sort();
    for (const id of states) covered.add(id);
    const report = validateBundle(bundle, {
      strict: true,
      ...(options.functions !== undefined ? { functions: options.functions } : {}),
    });
    const issues: LintIssue[] = [
      ...report.errors.map((issue) => ({ ...issue, severity: "error" as const })),
      ...report.warnings.map((issue) => ({ ...issue, severity: "warning" as const })),
    ];
    // A session cannot carry full history and a summary at once (one session, one
    // transcript). JaiRA summarizes it for all of them, so say so at lint time
    // rather than letting a `full_history` state be quietly compacted.
    //
    // Read from the LOADED states, not `source`: a mode inherited from an ancestor's `environment`
    // (WORKFLOWS.md §5) is nowhere in the authored file, and reading the file alone would miss
    // exactly the conflicts inheritance makes easiest to create.
    // Does each state pass its component what the component needs? The engine asks this of any
    // function whose registered entry declares a signature; JaiRA's components have none to declare
    // — their contract lives inside `config` — so the same question is asked from the contract
    // itself. Reported as an ERROR because a `choose_option` with no options is a gate nobody can
    // answer, which is a run that parks forever rather than one that reads oddly.
    // Scoped to THIS root's closure, not to every state on disk: `effective` is the whole layer, and
    // reporting a state outside this workflow against it would attribute the fault to a root that
    // never mounts it.
    // Scoped to this root's closure for the same reason as the component check below: the lowering
    // walks every file it is handed, and a state this root never mounts is not its fault.
    const seenPermissionSetIssues = new Set<string>();
    for (const issue of permissionSetIssues) {
      const key = `${issue.stateId} ${issue.path} ${issue.message}`;
      if (!states.includes(issue.stateId) || seenPermissionSetIssues.has(key)) continue;
      seenPermissionSetIssues.add(key);
      issues.push({ stateId: issue.stateId, path: issue.path, message: issue.message, severity: issue.severity });
    }
    // A guard waiting on an event Settings switched off waits forever (decision 0010 §3). Read from the
    // LOADED states, so a line a `$ref` expression spliced in from another layer is checked too.
    if (options.events !== undefined) {
      for (const id of states) issues.push(...switchedOffEventGuards(id, bundle.states[id], options.events));
    }
    const inClosure = Object.fromEntries(states.map((id) => [id, effective[id]]));
    for (const { severity, ...issue } of componentConfigIssues(inClosure)) {
      issues.push({ ...issue, severity: severity ?? "error" });
    }
    // A `label` that references an input the state does not declare. Reported here rather than
    // discovered as an unlabelled card three states into a run — the whole value of naming a run by
    // its input is lost silently when the name resolves to nothing.
    for (const id of states) {
      const def = effective[id] as { label?: unknown; inputs?: unknown } | undefined;
      if (def?.label === undefined) continue;
      const declared = def.inputs !== null && typeof def.inputs === "object" ? Object.keys(def.inputs) : [];
      const issue = checkLabel(def.label, declared);
      if (issue !== undefined) {
        issues.push({ stateId: id, path: "label", message: issue.message, severity: "warning" });
      }
    }

    /**
     * Every declared output has to say where its value comes from.
     *
     * The format allows an output with no `binding` — it is *produced*, and the operation's result
     * of the same name fills it (WORKFLOWS.md §3.3). JaiRA does not, and this is the rule that says
     * so. Producing is invisible: it works only while the operation happens to return that exact
     * name, it says nothing about which of several children was meant, and when it silently does not
     * fire what you get is a state that terminates successfully having handed back nothing. Every
     * other wire in the format is written down; an output is the one place where "the obvious thing"
     * was allowed to stand in for saying it, and the obvious thing is what breaks quietly.
     *
     * An ERROR rather than a warning, because the failure it prevents is a run that reports success.
     */
    for (const id of states) {
      const def = effective[id] as { outputs?: unknown; operation?: unknown } | undefined;
      const outputs = def?.outputs;
      if (outputs === null || typeof outputs !== "object" || Array.isArray(outputs)) continue;
      // The one exemption, and it is a limit of the machinery rather than a taste: a host FUNCTION
      // returns one value and the engine cannot index it, so `.operation.output.decision` resolves
      // to nothing at run time however the operation declares itself. A component's answer reaches
      // its slots by name or not at all — see `demoWorkflow`'s human gate.
      const op = def?.operation;
      const byName =
        op !== null && typeof op === "object" && !Array.isArray(op) && (op as { kind?: unknown }).kind === "function";
      if (byName) continue;
      for (const [name, decl] of Object.entries(outputs as Record<string, unknown>)) {
        if (decl !== null && typeof decl === "object" && "binding" in (decl as object)) continue;
        issues.push({
          stateId: id,
          path: `outputs.${name}`,
          message:
            `output '${name}' has no binding — say where its value comes from. ` +
            `For the operation's own result, declare it (operation.outputs.${name}) and bind ` +
            `".operation.output.${name}"`,
          severity: "error",
        });
      }
    }

    const speaks = conversationInputOf(bundle.states[bundle.rootId]);
    // A file that only follows another (decision 0021) says no label of its own: the one it follows does.
    const followedLabel = base.label === undefined ? bundle.states[bundle.rootId]?.label : undefined;
    const hash = snapshotHash(bundle);
    // A permission set line whose FUNCTION is an unapproved module still loads — lint reports the line — and
    // the file to approve is what that line is about, so it is said here as on a load that failed.
    const withheld = modules !== undefined && watch !== undefined ? withheldApprovalsOf(modules, watch.withheld()) : [];
    return {
      ...base,
      ...(followedLabel !== undefined ? { label: followedLabel } : {}),
      states,
      snapshotHash: hash,
      issues,
      ...(withheld.length > 0 ? { needsApproval: withheld } : {}),
      ...(speaks !== undefined ? { conversationInput: speaks } : {}),
    };
  });

  const unreachable = [...byStateId.keys()].filter((id) => !covered.has(id)).sort();
  return { workflows, files: fileEntries, unreachable, ...(disabled.length > 0 ? { disabled } : {}) };
}

/** `on_event('git.pushed'` — the event a guard waits on, where it names one literally. */
const ON_EVENT_CALL = /\bon_event\(\s*(['"])([^'"]+)\1/g;

/**
 * Every `on_event('<name>')` in one state's guards — its own transitions and its mounts' — whose event
 * the effective Settings switch off: a warning, because the rule never fires until the event is on. And
 * each whose filter cannot be waited on, an error.
 */
export function switchedOffEventGuards(stateId: string, state: unknown, config: Pick<JairaConfig, "events">): LintIssue[] {
  const out: LintIssue[] = [];
  const check = (when: unknown, path: string): void => {
    if (typeof when !== "string") return;
    // A schedule that is none, or a webhook with no name: the wait would be refused as it began.
    for (const { event, filter } of onEventCallsOf(when)) {
      const problem = isEventName(event) ? eventFilterProblem(event, filter) : undefined;
      if (problem !== undefined) out.push({ stateId, path, message: `${event}: ${problem}`, severity: "error" });
    }
    for (const match of when.matchAll(ON_EVENT_CALL)) {
      const name = match[2]!;
      if (!isEventName(name) || isEventEnabled(config, name)) continue;
      out.push({ stateId, path, message: `${name} is switched off in Settings → Tools → Events, so this never fires`, severity: "warning" });
    }
  };
  const rules = (list: unknown, at: string): void => {
    if (!Array.isArray(list)) return;
    list.forEach((rule, i) => check((rule as { when?: unknown } | null)?.when, `${at}${i}.when`));
  };
  const def = state as { transitions?: unknown; children?: unknown } | undefined;
  rules(def?.transitions, "transitions.");
  if (def?.children !== null && typeof def?.children === "object" && !Array.isArray(def.children)) {
    for (const [key, mount] of Object.entries(def.children as Record<string, unknown>)) {
      rules((mount as { transitions?: unknown } | null)?.transitions, `children.${key}.transitions.`);
    }
  }
  return out;
}

/**
 * The input a conversation's words fill, when a root can be a conversation (decision 0021): the ONE
 * input nothing else fills - required, with no default and no binding - and it takes text. A root with
 * none, or with several, is no conversation: there would be nothing, or too much, for a message to say.
 */
export function conversationInputOf(state: LoadedState | undefined): string | undefined {
  if (state === undefined) return undefined;
  const open = Object.entries(state.inputs ?? {}).filter(([name, decl]) => {
    const meta = state.slotMeta?.[`inputs.${name}`];
    return meta?.optional !== true && meta?.default === undefined && meta?.defaultRef === undefined && (decl as { binding?: unknown }).binding === undefined;
  });
  if (open.length !== 1) return undefined;
  const [name, decl] = open[0]!;
  return (decl as { schema?: { type?: unknown } }).schema?.type === "string" ? name : undefined;
}

/** Errors only, across every workflow — the "can I run anything?" question. */
export function lintErrors(browser: WorkflowBrowser): Array<{ rootId: string; issue: LintIssue | { message: string } }> {
  const out: Array<{ rootId: string; issue: LintIssue | { message: string } }> = [];
  for (const workflow of browser.workflows) {
    // The approval refusal REPLACES the load error rather than joining it. They are one fault seen
    // twice, and the load error is the misleading half — it names a symbol and implies a typo.
    if (workflow.needsApproval !== undefined && workflow.needsApproval.length > 0) {
      out.push({
        rootId: workflow.rootId,
        issue: { message: `${approvalRefusalMessage(workflow.needsApproval)}\n${approveCommandFor(workflow.needsApproval)}` },
      });
    } else if (workflow.loadError !== undefined) {
      out.push({ rootId: workflow.rootId, issue: { message: workflow.loadError } });
    }
    for (const issue of workflow.issues) {
      if (issue.severity === "error") out.push({ rootId: workflow.rootId, issue });
    }
  }
  return out;
}
