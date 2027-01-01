/**
 * The Files view's read models (DESIGN §11.1): the two-root file tree, the board of any state, and
 * everything the inspector says about the one state selected.
 *
 * Three things here are not in `views.ts`, and each is a deliberate departure from how the board
 * used to work:
 *
 *  - **A board can be asked for any state.** `boardView` resolves its shape from the most recently
 *    updated task's workflow, which is right for "open the app and see something" and wrong for
 *    "show me the state I just clicked in the tree". {@link boardForState} finds the workflow whose
 *    closure actually contains the state and projects that one.
 *  - **The root listing is a board too.** {@link rootsBoard} gives one column per workflow root, so
 *    the top of the Tasks view is the whole project rather than one workflow chosen for you. Its
 *    columns are the only ones with no run order — roots do not run relative to each other.
 *  - **A state knows whether its executor exists.** The executors enabled in settings *are* the
 *    default environment, so a state naming one that is off is an authoring error reported here,
 *    beside the file, rather than a failure discovered part-way through a run.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import { parseReferencedFile, stateFilePath } from "@declarative-ai/hw";
import { baseAsProjectPaths, compileHidden, disabledBy, drawnInsideParent, hiddenRules, isHiddenPath, isProjectWorkflowLayer, jairaBuiltInPaths, LOCAL_LAYER_DIR_NAME, mimeOfPath, SETTINGS_FILE_NAME } from "@jaira/shared";
import type {
  BoardCard,
  BoardView,
  FileKind,
  FileLint,
  FileNode,
  FileRoot,
  FileTree,
  LintIssue,
  StateChild,
  StateReference,
  StateSlotInfo,
  StateSlots,
  StateTransition,
  StateView,
  EffectiveState,
  WorkflowSource,
  WorkflowBrowser,
  WorkflowEntry,
  WorkflowLayer,
} from "@jaira/shared";
import type { Project } from "./project";
import { workflowLayerDirs } from "./fileLayers";
import { boardPathOf, breadcrumbOf, endedAtOf, headingOf, projectBoard, type TaskProjection, type WorkflowShape } from "./projection";
import { isStateFile } from "./snapshots";
import { isScriptFile, isWorkflowScript, scriptStateText } from "./workflowScripts";
import { scriptContextOf } from "./userModules";
import { workflowShape } from "./shape";
import { bundleFor, taskRun, taskSummaries, type ViewOptions } from "./views";

/** What the Files view needs to know about the machine, on top of the project itself. */
export interface StateViewOptions extends ViewOptions {
  /**
   * Executors that would actually run — enabled *and* reachable. A state naming a function outside
   * this set gets an error, but only if the name is one JaiRA recognises as an executor at all:
   * `review_artifact` — or `review_artifacts` (CHANGESETS.md §4.1) — is a UI component, not a
   * missing runtime.
   */
  availableExecutors?: ReadonlySet<string>;
  /** Every executor name JaiRA knows about, available or not. Absent ⇒ nothing is judged. */
  knownExecutors?: ReadonlySet<string>;
}

// --- the file tree -----------------------------------------------------------

/**
 * Classify a path by the directory it sits in — asked of the path relative to the LAYER root.
 *
 * Which is not the path relative to the tree's root any more. A project's tree is rooted at the
 * CHECKOUT, so `packages/app/src/index.ts` is an ordinary file with no layer at all and
 * `.jaira/workflows/feature/plan.json` is a state — and the difference is exactly the `.jaira/`
 * prefix, which {@link layerRelative} strips before asking.
 */
function kindOf(layerPath: string | undefined, name: string): FileKind {
  if (layerPath === undefined) return "other";
  const top = layerPath.split("/")[0];
  if (top === "workflows") return isStateFile(name) ? "workflow" : "other";
  if (top === "prompts") return "prompt";
  if (top === "skills") return "skill";
  if (layerPath === SETTINGS_FILE_NAME) return "config";
  return "other";
}

/**
 * The part of a tree path that is inside the layer root, or `undefined` for one that is not.
 *
 * The tree's root and the LAYER's root are no longer the same directory. A project's tree is rooted
 * at the checkout and its layer lives one directory down, so `.jaira/workflows/plan.json` declares a
 * state and `README.md` is a file in the project and nothing else — asking what state that declares
 * is a category error rather than a miss.
 *
 * `prefix` is MEASURED (`relative(treeRoot, layerRoot)`) rather than written as `.jaira`, because
 * the two are not always different: a base root IS its own layer root, and so is any root whose
 * layer sits directly under it. Hard-coding the directory name made every such root's files stop
 * being states — silently, since a file with no layer path is simply an ordinary file.
 */
function layerRelative(treePath: string, prefix: string): string | undefined {
  if (prefix.length === 0) return treePath;
  if (treePath === prefix) return "";
  return treePath.startsWith(`${prefix}/`) ? treePath.slice(prefix.length + 1) : undefined;
}

/** Where a layer root sits inside the tree root that contains it: `""` or `.jaira`, forward-slashed. */
function prefixOf(treeRoot: string, layerRoot: string): string {
  const rel = relative(treeRoot, layerRoot);
  return rel.length === 0 ? "" : rel.split(sep).join("/");
}

/**
 * The compiled hidden-path rules a walk carries.
 *
 * Passed down rather than read from a module constant because the rules are now a SETTING — layered
 * config plus the person's own list (`hiddenPaths.ts`) — and two projects open in one window can
 * disagree about them. Compiled by the CALLER, so the cost is per tree rather than a `RegExp` per
 * pattern per directory entry.
 *
 * Both tree functions take it optionally and fall back to {@link defaultRules}, which is right for
 * a test or a script and wrong for the app: a caller that means to honour the setting and forgets
 * to pass it gets a plausible tree built from the wrong rules. `AppService.filesTree` is the one
 * that must always pass it.
 */
export type HiddenRules = ReturnType<typeof compileHidden>;

/** The rules a caller that has expressed no opinion gets: `system/` and dependencies. */
const defaultRules = (): HiddenRules => compileHidden(hiddenRules(undefined));

/**
 * What git ignores in a checkout, root-relative and forward-slashed: whole folders — git names a
 * folder once when everything in it is ignored — and single files. Asked of git by the caller
 * (`AppService`), so this module reads no repository.
 *
 * The tree names what is ignored and does not walk into it: a build, a cache, a worktree is most of
 * a checkout by count — 97% of the four open on 2026-10-27, 357,000 entries, the 80 MB answer that
 * a phone was killed for holding — and none of it is the project's.
 */
export interface IgnoredPaths {
  dirs: ReadonlySet<string>;
  files: ReadonlySet<string>;
}

/** How far a walk goes: past what git ignores (`ignored`), or one level only (`shallow`). */
interface Reach {
  ignored?: IgnoredPaths | undefined;
  /**
   * Folders left out of the walk: `.jaira/local/` in a checkout — the project on this machine, a layer
   * of its own with a root of its own in the tree (decision 0023, amended 2026-11-18).
   */
  skip?: ReadonlySet<string>;
  /** Everything under the walk is ignored: it is inside an ignored folder. */
  inIgnored?: boolean;
  /** One level: every folder comes back unlisted. */
  shallow?: boolean;
}

function walkDir(
  root: string,
  dir: string,
  layer: WorkflowLayer,
  hidden: HiddenRules,
  /** Where this root's LAYER sits inside it — see {@link layerRelative}. */
  prefix: string,
  project?: string,
  reach: Reach = {},
): FileNode[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const nodes: FileNode[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    const rel = relative(root, full).split(sep).join("/");
    // A leading dot is no longer a reason on its own. It used to be, and it could be while the tree
    // showed only `.jaira/` — nothing in there starts with one except the `.gitignore` the layout
    // writes. A tree rooted at the CHECKOUT has to draw `.jaira/` itself, so the rule cannot be
    // "skip dot-entries"; it is the hidden list, which names `.git` and the rest and can be read.
    if (isHiddenPath(rel, hidden) || reach.skip?.has(rel) === true) continue;
    if (entry.isDirectory()) {
      const ignored = reach.inIgnored === true || reach.ignored?.dirs.has(rel) === true;
      nodes.push({
        path: rel,
        name: entry.name,
        kind: "directory",
        mime: mimeOfPath(rel, true),
        layer,
        ...(project !== undefined ? { project } : {}),
        ...(ignored ? { ignored: true } : {}),
        // An ignored folder is named, not walked: its entries are listed when it is opened.
        ...(ignored || reach.shallow === true ? { unlisted: true, children: [] } : { children: walkDir(root, full, layer, hidden, prefix, project, reach) }),
      });
      continue;
    }
    if (!entry.isFile()) continue;
    const layerPath = layerRelative(rel, prefix);
    // A workflow SCRIPT is a state like a JSON file is (decision 0029 §2) — told from a helper it
    // imports by what it declares, which only its text says.
    const kind = layerPath?.startsWith("workflows/") === true && isWorkflowScript(full) ? "workflow" : kindOf(layerPath, entry.name);
    const node: FileNode = {
      path: rel,
      name: entry.name,
      kind,
      mime: mimeOfPath(rel),
      layer,
      // Every node says which project it is in, so a file identifies itself — see `FileNode.project`.
      ...(project !== undefined ? { project } : {}),
      ...(reach.inIgnored === true || reach.ignored?.files.has(rel) === true ? { ignored: true as const } : {}),
    };
    if (kind === "workflow" && layerPath !== undefined) {
      // The state id is the path under `workflows/`, minus the suffix — the same derivation the
      // loader uses, so the tree and a `--workflow` argument name the same thing. Taken from the
      // LAYER path, so a project's `.jaira/workflows/feature/plan.json` is `feature/plan` and not
      // `.jaira/feature/plan`.
      node.stateId = layerPath.replace(/^workflows\//, "").replace(/\.(json|ya?ml|ts|js)$/i, "");
    }
    nodes.push(node);
  }
  // Directories first, then files, each alphabetical: a listing you can predict is a listing you can
  // navigate without reading it.
  nodes.sort((a, b) => {
    if ((a.kind === "directory") !== (b.kind === "directory")) return a.kind === "directory" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return nodes;
}

/** What a root is called, by its layer: the project's name, `Just you`, `~/.jaira`, `Built in`. */
function rootLabelOf(layer: WorkflowLayer, name: string): string {
  switch (layer) {
    case "project":
      return name;
    case "projectMachine":
      return `${name} on this machine`;
    case "projectYou":
      return `You in ${name}`;
    case "you":
      return "Just you";
    case "machine":
      return "This machine";
    case "base":
      return "~/.jaira";
    case "system":
      return BUILT_IN_LABEL;
  }
}

/** The browser's word on each file, by `layer:stateId`, that the roots are marked from. */
function marksOf(browser: WorkflowBrowser | undefined): {
  shadowed: Map<string, WorkflowLayer | undefined>;
  errors: Map<string, string>;
  disabled: Set<string>;
  shipped: Set<string>;
  lint: ReturnType<typeof lintByStateId>;
} {
  return {
    shadowed: new Map((browser?.files ?? []).filter((f) => f.shadowed === true).map((f) => [`${f.layer}:${f.stateId}`, f.shadowedBy])),
    errors: new Map((browser?.files ?? []).filter((f) => f.error !== undefined).map((f) => [`${f.layer}:${f.stateId}`, f.error!])),
    disabled: disabledFilesOf(browser),
    shipped: shippedIds(browser),
    lint: lintByStateId(browser),
  };
}

/**
 * One layer's root, walked and marked: each state shadowed by a nearer layer's copy (and by which), switched
 * off, overriding what ships, failing to parse, and — where it is the copy read — what lint says of it.
 * `overrideDirs` are where a person's copy of a shipped FILE would be, for the built-in root's rows.
 */
function layerRoot(
  at: { dir: string; layer: WorkflowLayer; prefix: string; label: string; project?: string | undefined },
  marks: ReturnType<typeof marksOf>,
  rules: HiddenRules,
  reach: Reach = {},
  overrideDirs: readonly string[] = [],
): FileRoot {
  const { dir, layer, prefix, project } = at;
  const nodes = walkDir(dir, dir, layer, rules, prefix, project, reach);
  const mark = (list: FileNode[]): void => {
    for (const node of list) {
      if (layer === "system" && shadowedFile(node, overrideDirs)) node.shadowed = true;
      if (node.stateId !== undefined) {
        const key = `${layer}:${node.stateId}`;
        if (marks.shadowed.has(key)) {
          node.shadowed = true;
          const by = marks.shadowed.get(key);
          if (by !== undefined) node.shadowedBy = by;
        }
        if (marks.disabled.has(key)) node.disabled = true;
        if (layer !== "system" && marks.shipped.has(node.stateId)) node.overridesBuiltIn = true;
        const error = marks.errors.get(key);
        if (error !== undefined) node.error = error;
        // A shadowed copy is INERT here — the loader never reads it, so the issues reported against that
        // state id belong to the file that overrode it, not to this one. Marking it would put a red row
        // beside a file that has nothing to do with the failure.
        if (!node.shadowed) {
          const found = marks.lint?.get(node.stateId);
          if (found !== undefined) node.lint = found;
        }
      }
      if (node.children) mark(node.children);
    }
  };
  mark(nodes);
  rollUpLint(nodes);
  return {
    layer,
    // Stamped on a project's own layers (the project, the project on this machine, you in the project):
    // a file in one is addressed with its project. The others belong to none — see `FileTree`.
    ...(project !== undefined ? { project } : {}),
    label: at.label,
    dir,
    // Measured on the way in and carried out — see `FileRoot.prefix`. The renderer asks a path three
    // questions and all three are about where the layer sits inside this root.
    prefix,
    exists: existsSync(dir),
    nodes,
  };
}

/**
 * Every layer root as a tree — the settings' six and what ships (decision 0023, amended 2026-11-18): the
 * project (rooted at its CHECKOUT) first, then the layers over it — the project on this machine
 * (`.jaira/local/`), you in the project, Just you, this machine — then Shared and what ships.
 *
 * A file a nearer layer overrides is marked `shadowed`, with the layer that wins, wherever it appears,
 * which is what lets the tree replace the layer picker: which copy you are about to edit is its
 * position on screen.
 *
 * Every root is listed even when its directory is absent — see {@link FileTree}. `walkDir` already
 * treats an unreadable directory as empty rather than an error, so an absent root costs one
 * `existsSync` and yields an empty, still-usable branch: writing a state into it creates the
 * directory chain on the way.
 *
 * `ignored` is what git ignores in the CHECKOUT (the project root alone: the other roots are no
 * checkout of the person's): named, not walked — see {@link IgnoredPaths}. `.jaira/local/` is left out
 * of the checkout's walk: it is its own root.
 */
export function fileTree(project: Project, browser?: WorkflowBrowser, hidden?: HiddenRules, ignored?: IgnoredPaths): FileTree {
  const marks = marksOf(browser);
  const rules = hidden ?? defaultRules();
  const paths = project.paths;
  const name = basename(paths.projectDir);
  const layers = workflowLayerDirs(paths);
  // Where a person's copy of a shipped FILE would be, nearest first — see `shadowedFile`.
  const overrideDirs = layers.filter((one) => one.layer !== "system").map((one) => one.root);
  const local = relative(paths.projectDir, join(paths.jairaDir, LOCAL_LAYER_DIR_NAME)).split(sep).join("/");
  // The checkout first — it is the project — then the layers over it, its own two first, then Shared and
  // what ships: the order the tree draws them in.
  const drawn: readonly WorkflowLayer[] = ["project", "projectMachine", "projectYou", "you", "machine", "base", "system"];
  const ordered = [...layers].sort((a, b) => drawn.indexOf(a.layer) - drawn.indexOf(b.layer));
  const roots = ordered.map(({ layer, root }) => {
    // The project layer is rooted at the CHECKOUT, not at `.jaira/`. A person's project is their files,
    // and `.jaira/` is one directory in it. Measured, not assumed: `.jaira` for an ordinary checkout,
    // and empty for a root whose layer sits directly under it.
    if (layer === "project") {
      return layerRoot(
        { dir: paths.projectDir, layer, prefix: prefixOf(paths.projectDir, root), label: name, project: paths.projectDir },
        marks,
        rules,
        { ignored, skip: new Set([local]) },
      );
    }
    // The built-in layer (decision 0006) is drawn as what it is: a `system` root, which every menu on it
    // reads as read-only.
    return layerRoot(
      { dir: root, layer, prefix: "", label: rootLabelOf(layer, name), ...(isProjectWorkflowLayer(layer) ? { project: paths.projectDir } : {}) },
      marks,
      rules,
      {},
      layer === "system" ? overrideDirs : [],
    );
  });
  return { roots };
}

/**
 * What ONE folder of the project's checkout holds, a level deep: the entries {@link fileTree} left
 * out of an unlisted folder, read when it is opened. Its folders come back unlisted in turn; inside
 * an ignored folder, everything is ignored. A path that leaves the checkout, or is hidden, holds
 * nothing.
 */
export function listDirectory(project: Project, path: string, hidden?: HiddenRules, ignored?: IgnoredPaths): FileNode[] {
  const root = project.paths.projectDir;
  const rules = hidden ?? defaultRules();
  const full = join(root, path);
  const rel = relative(root, full).split(sep).join("/");
  if (rel.startsWith("..") || isAbsolute(rel) || (rel !== "" && isHiddenPath(rel, rules))) return [];
  const prefix = prefixOf(root, project.paths.roots[0] ?? root);
  const steps = rel === "" ? [] : rel.split("/");
  const inIgnored = steps.some((_, i) => ignored?.dirs.has(steps.slice(0, i + 1).join("/")) === true);
  return walkDir(root, full, "project", rules, prefix, root, { ignored, inIgnored, shallow: true });
}

/** What the built-in root is called, wherever a tree lists it (decision 0006). */
export const BUILT_IN_LABEL = "Built in";

/** The winning state files that switch their state off (decision 0021), as `layer:stateId`. */
function disabledFilesOf(browser: WorkflowBrowser | undefined): Set<string> {
  return new Set((browser?.files ?? []).filter((f) => f.disabled === true).map((f) => `${f.layer}:${f.stateId}`));
}

/** Every state id the built-in layer supplies a file for — what a person's file of that id overrides. */
function shippedIds(browser: WorkflowBrowser | undefined): Set<string> {
  return new Set((browser?.files ?? []).filter((f) => f.layer === "system").map((f) => f.stateId));
}

/**
 * Every state id the browser has an opinion about, and what that opinion is.
 *
 * `undefined` when there is no browser at all — no project is open, so nothing has been linted and
 * the tree must say nothing rather than mark every file clean. That is the same distinction
 * `StateView.fileOnly` draws, for the same reason.
 *
 * A state reachable from more than one root is linted once per root, so the same issue can arrive
 * twice; they are counted per (path, message) to keep a shared subroutine from reading as N times
 * more broken than it is. A root that failed to LOAD reports no issues at all — every state under it
 * is `unchecked`, not clean, because the loader never got far enough to look at them.
 */
function lintByStateId(browser: WorkflowBrowser | undefined): Map<string, FileLint> | undefined {
  if (browser === undefined) return undefined;
  const out = new Map<string, FileLint>();
  const seen = new Map<string, Set<string>>();
  const checked = new Set<string>();
  for (const workflow of browser.workflows) {
    if (workflow.loadError !== undefined) continue;
    for (const stateId of workflow.states) checked.add(stateId);
  }
  for (const workflow of browser.workflows) {
    for (const issue of workflow.issues) {
      const keys = seen.get(issue.stateId) ?? new Set<string>();
      seen.set(issue.stateId, keys);
      const key = `${issue.severity}\u0000${issue.path}\u0000${issue.message}`;
      if (keys.has(key)) continue;
      keys.add(key);
      const entry = out.get(issue.stateId) ?? { errors: 0, warnings: 0 };
      if (issue.severity === "error") entry.errors += 1;
      else entry.warnings += 1;
      out.set(issue.stateId, entry);
    }
  }
  // Everything the browser listed as a file but no loaded root reached. `unreachable` is the
  // browser's own name for the cycle/failed-load case; a file simply not referenced by any root is
  // just as unvalidated, so both are derived from `checked` rather than read off one list.
  for (const file of browser.files) {
    if (checked.has(file.stateId) || out.has(file.stateId)) continue;
    out.set(file.stateId, { errors: 0, warnings: 0, unchecked: true });
  }
  return out;
}

/**
 * Give every directory the totals of what is beneath it, so a collapsed branch still shows a fault.
 *
 * Counts only. `unchecked` deliberately does not roll up: it is a claim that nothing validated THIS
 * file, and an aggregate one would say that about a directory where a single state happens to be
 * unreferenced — which reads as "none of this was checked" and would be false.
 */
function rollUpLint(nodes: FileNode[]): FileLint {
  const total: FileLint = { errors: 0, warnings: 0 };
  for (const node of nodes) {
    const below = node.children === undefined ? undefined : rollUpLint(node.children);
    if (below !== undefined && (below.errors > 0 || below.warnings > 0)) node.lint = below;
    const own = node.lint;
    if (own === undefined) continue;
    total.errors += own.errors;
    total.warnings += own.warnings;
  }
  return total;
}

/**
 * One state in the shared root, read from its file alone.
 *
 * The projectless twin of {@link stateView}, for the case the Files view now allows: browsing and
 * authoring `~/.jaira` with nothing open. Everything structural comes from the document — label,
 * operation, children in run order, transitions — and everything that needs the project's reference
 * graph is reported as UNKNOWN via `fileOnly` rather than as an empty list.
 *
 * Deliberately does not load a bundle. Resolution needs a search path, a search path needs the
 * project's configuration, and inventing one would make this view disagree with the real one about
 * which file a reference names.
 */
export function baseStateView(
  baseDir: string,
  stateId: string,
  options: StateViewOptions = {},
  browser?: WorkflowBrowser,
): StateView {
  const workflowsDir = join(baseDir, "workflows");
  const file = `${stateFilePath(stateId, workflowsDir)}.json`;
  let def: unknown;
  let parseError: string | undefined;
  try {
    def = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    parseError = (e as NodeJS.ErrnoException).code === "ENOENT" ? undefined : (e as Error).message;
  }
  const exists = existsSync(file);

  const doc = record(def);
  const declared = Object.keys(record(doc?.["children"]) ?? {});
  const sequence = (Array.isArray(doc?.["sequence"]) ? (doc["sequence"] as unknown[]) : [])
    .filter((k): k is string => typeof k === "string" && declared.includes(k));
  const order = [...sequence, ...declared.filter((k) => !sequence.includes(k))];

  const children: StateChild[] = order.map((key) => {
    const decl = record(record(doc?.["children"])?.[key]);
    const named = stringOf(decl?.["state"]);
    // A child with no `state` runs the one its KEY names, relative to this state (WORKFLOWS.md §6).
    const childId = named === undefined || named.startsWith("./") ? `${stateId}/${named?.slice(2) ?? key}` : named;
    let hasChildren = false;
    try {
      const childDoc = record(JSON.parse(readFileSync(`${stateFilePath(childId, workflowsDir)}.json`, "utf8")));
      hasChildren = Object.keys(record(childDoc?.["children"]) ?? {}).length > 0;
    } catch {
      // A child that cannot be read here is a lint problem, not a reason to lose the column.
    }
    return { key, stateId: childId, hasChildren };
  });

  const op = record(doc?.["operation"]);
  const kind = stringOf(op?.["kind"]);
  // The AUTHORED spelling is `function`; `functionRef` is what the loader produces. Both are read,
  // because this view is the only one that sees the document before the loader touches it.
  const functionRef = stringOf(op?.["function"]) ?? stringOf(op?.["functionRef"]);
  const model = stringOf(record(op?.["config"])?.["model"]) ?? stringOf(op?.["model"]);
  const executor = kind === "function" ? functionRef : undefined;
  const judged = executor !== undefined && options.knownExecutors?.has(executor) === true;
  const available = !judged || options.availableExecutors?.has(executor!) === true;

  // The browser's own diagnostics for this state, so the inspector and the tree agree. Without a
  // browser they are UNKNOWN rather than empty — which is what `fileOnly` already says.
  const issues: LintIssue[] = (browser?.workflows ?? []).flatMap((w) => w.issues.filter((i) => i.stateId === stateId));
  if (parseError !== undefined) {
    issues.push({ stateId, path: "", message: `not valid JSON: ${parseError}`, severity: "error" });
  }
  if (judged && !available) {
    issues.push({
      stateId,
      path: "operation.function",
      message: `executor '${executor}' is not available — a task reaching this state is refused at start`,
      severity: "error",
    });
  }

  return {
    stateId,
    ...(stringOf(doc?.["label"]) !== undefined ? { label: stringOf(doc?.["label"])! } : {}),
    layer: "base",
    file,
    exists,
    ...(kind === "prompt" || kind === "function"
      ? { operation: { kind, ...(functionRef !== undefined ? { functionRef } : {}), ...(model !== undefined ? { model } : {}) } }
      : {}),
    children,
    // Columns still, even with no runs to put in them: they are the state's STRUCTURE, and the
    // structure is most of what you open a composite state to look at. Empty columns say "nothing is
    // here", which is true; a leaf rendering would say "this state has no children", which is not.
    board:
      children.length === 0
        ? null
        : {
            level: stateId,
            ...(stringOf(doc?.["label"]) !== undefined ? { label: stringOf(doc?.["label"])! } : {}),
            breadcrumb: [{ stateId }],
            columns: children.map((child) => ({ key: child.key, stateId: child.stateId, cards: [] })),
            atLevel: [],
            finished: [],
          },
    tasksHere: [],
    tasksRecent: [],
    // No ancestor chain without a bundle, so only a self-reference is knowably a loop.
    transitions: transitionsOf(def, stateId, new Set()),
    environment: { ...(executor !== undefined ? { executor } : {}), available },
    issues,
    references: [...refsIn(def)].map((ref) => ({ ref, resolved: true, layer: "base" as const })),
    referencedBy: [],
    driftedTasks: [],
    ...switchOf(browser, stateId),
    fileOnly: true,
  };
}

/** `StateView.disabledBy`, from the browser's list (decision 0021) — nothing when there is no browser. */
function switchOf(browser: WorkflowBrowser | undefined, stateId: string): { disabledBy?: string } {
  const by = disabledBy(browser?.disabled, stateId);
  return by !== undefined ? { disabledBy: by } : {};
}

/**
 * The shared root alone, for when no project is open.
 *
 * `~/.jaira` belongs to the machine, not to a checkout, so it stays browsable with nothing else
 * loaded. Shadowing cannot apply — there is no project layer to override anything — so nothing here
 * needs the browser.
 */
export function baseFileTree(baseDir: string, browser?: WorkflowBrowser, hidden?: HiddenRules): FileTree {
  // Linted exactly as a project's tree is. Skipping it here was the whole of "validation is not
  // working": the shared root is browsable with nothing open, and that was the one surface in JaiRA
  // that listed state files and never said a word about them.
  const marks = marksOf(browser);
  const rules = hidden ?? defaultRules();
  const layers = workflowLayerDirs(baseAsProjectPaths(baseDir));
  // Above Shared, the person's and this machine's own (decision 0023, amended 2026-11-18): roots of their
  // own, so their folders are left out of Shared's walk.
  const own = new Set(layers.filter((one) => one.layer !== "base" && one.layer !== "system").map((one) => relative(baseDir, one.root).split(sep).join("/")));
  // Shared first — it is where this stands — then the person's and this machine's over it.
  const drawn: readonly WorkflowLayer[] = ["base", "you", "machine"];
  const roots = [...layers]
    .filter((one) => one.layer !== "system")
    .sort((a, b) => drawn.indexOf(a.layer) - drawn.indexOf(b.layer))
    .map(({ layer, root }) =>
      // A base root IS its layer root, so nothing is prefixed.
      layerRoot({ dir: root, layer, prefix: "", label: rootLabelOf(layer, "") }, marks, rules, layer === "base" ? { skip: own } : {}),
    );
  return { roots: [...roots, builtInRoot(browser, hidden, baseDir)] };
}

/**
 * Whether a shipped FILE that is not a state has a person's copy at the same path in a nearer layer —
 * a prompt, a permission set, the README copied into Shared by copy-on-edit (the panel rulings,
 * 2026-09-24). States are marked from the browser, which knows how their ids resolve; a file is
 * found by its path. Directories are never marked: a folder is not a thing that is read.
 */
function shadowedFile(node: FileNode, overrideDirs: readonly string[]): boolean {
  if (node.stateId !== undefined || node.kind === "directory") return false;
  return overrideDirs.some((dir) => existsSync(join(dir, node.path)));
}

/**
 * What ships, as the tree's last root (decision 0006).
 *
 * Read-only, and the tree says so by the root's `layer`: every menu on a `system` row offers reading
 * and overriding and nothing else. A shipped state a person's file shadows is marked `shadowed`, as a
 * shared file a project overrides always has been — the row is still worth listing, because it is
 * what "Compare with what ships" compares against and what deleting the override goes back to.
 *
 * An absent directory (a build that copied nothing) is an empty root rather than a missing one, for
 * the reason the shared root is: it is a layer of the search path whether or not anything is in it.
 */
export function builtInRoot(browser?: WorkflowBrowser, hidden?: HiddenRules, baseDir?: string): FileRoot {
  const dir = jairaBuiltInPaths().dir;
  const nodes = walkDir(dir, dir, "system", hidden ?? defaultRules(), "");
  const overrideDirs = baseDir === undefined ? [] : [baseDir];
  const files = (browser?.files ?? []).filter((f) => f.layer === "system");
  const shadowed = new Set(files.filter((f) => f.shadowed === true).map((f) => f.stateId));
  const errors = new Map(files.filter((f) => f.error !== undefined).map((f) => [f.stateId, f.error!]));
  const lint = lintByStateId(browser);
  const mark = (list: FileNode[]): void => {
    for (const node of list) {
      if (shadowedFile(node, overrideDirs)) node.shadowed = true;
      if (node.stateId !== undefined) {
        if (shadowed.has(node.stateId)) node.shadowed = true;
        const error = errors.get(node.stateId);
        if (error !== undefined) node.error = error;
        // A shadowed copy is inert: what lint says about that id is about the file that overrode it.
        const found = node.shadowed === true ? undefined : lint?.get(node.stateId);
        if (found !== undefined) node.lint = found;
      }
      if (node.children) mark(node.children);
    }
  };
  mark(nodes);
  rollUpLint(nodes);
  return { layer: "system", label: BUILT_IN_LABEL, dir, prefix: "", exists: existsSync(dir), nodes };
}

/**
 * The folders of a layer root that resolve along the layers — what {@link overlaidRoot} lays over a
 * workspace. Not the settings files: those are merged key by key, not read from one copy, and a
 * struck-through `settings.json` would say something false.
 */
const OVERLAID: ReadonlySet<string> = new Set(["workflows", "prompts", "functions", "permission-sets", "skills"]);

/** The search order: the copy of a path the nearest of these has is the one read (decision 0023). */
const PRECEDENCE: readonly WorkflowLayer[] = ["projectYou", "you", "projectMachine", "machine", "project", "base", "system"];

/** What makes two layers' files the same file: a state by its id, anything else by its name. */
const overlayKey = (node: FileNode): string => (node.kind === "directory" ? `d:${node.name}` : node.stateId !== undefined ? `s:${node.stateId}` : `f:${node.name}`);

/**
 * One workspace's tree with every other layer laid over its `.jaira/` — the person, 2026-11-24: "the
 * built in / override stuff should simply appear like a filesystem overlay. i.e. it should show a
 * virtual file", and "we can have an extra 'shadow' file for a version of that file from another source".
 *
 * Each of the other roots' {@link OVERLAID} folders is merged into the workspace's layer folder (its
 * `prefix`). A folder is one row whichever layers have it — the workspace's own, or a `virtual` one
 * when only others do. A file is a row per layer that has it: the copy {@link PRECEDENCE} reads first,
 * then the others, `shadowed` by it. A row from another layer keeps its own `layer` and `path` and
 * says where its layer lives (`layerDir`), so opening, saving and every verb act on it where it is.
 *
 * Directory lint is summed again afterwards, so a folder carries the faults of every layer's files in it.
 */
export function overlaidRoot(workspace: FileRoot, over: readonly FileRoot[]): FileRoot {
  const rank = (node: FileNode): number => PRECEDENCE.indexOf(node.layer);
  const stamp = (node: FileNode, layerDir: string): FileNode => ({ ...node, layerDir });

  /** One folder: the workspace's own entries at `path`, and each other layer's at the same place. */
  const merge = (path: string, own: readonly FileNode[], others: ReadonlyArray<{ root: FileRoot; nodes: readonly FileNode[] }>): FileNode[] => {
    const groups = new Map<string, { own?: FileNode; theirs: Array<{ root: FileRoot; node: FileNode }> }>();
    const group = (key: string): { own?: FileNode; theirs: Array<{ root: FileRoot; node: FileNode }> } => {
      const found = groups.get(key) ?? { theirs: [] };
      groups.set(key, found);
      return found;
    };
    for (const node of own) group(overlayKey(node)).own = node;
    for (const other of others) for (const node of other.nodes) group(overlayKey(node)).theirs.push({ root: other.root, node });

    const dirs: FileNode[] = [];
    const files: FileNode[][] = [];
    for (const [key, { own: mine, theirs }] of groups) {
      if (key.startsWith("d:")) {
        const first = mine ?? theirs[0]!.node;
        const at = path === "" ? first.name : `${path}/${first.name}`;
        const children = merge(at, mine?.children ?? [], theirs.map(({ root, node }) => ({ root, nodes: node.children ?? [] })));
        dirs.push(
          mine !== undefined
            ? { ...mine, children }
            : {
                path: at,
                name: first.name,
                kind: "directory",
                mime: first.mime,
                layer: workspace.layer,
                ...(workspace.project !== undefined ? { project: workspace.project } : {}),
                virtual: true,
                children,
              },
        );
        continue;
      }
      const copies = [...(mine !== undefined ? [mine] : []), ...theirs.map(({ root, node }) => stamp(node, root.dir))].sort((a, b) => rank(a) - rank(b));
      const winner = copies.find((copy) => copy.shadowed !== true) ?? copies[0]!;
      files.push([
        winner,
        ...copies
          .filter((copy) => copy !== winner)
          .map((copy): FileNode => {
            // A shadowed copy is inert: what lint says of the id belongs to the copy that is read.
            const { lint: _inert, ...rest } = copy;
            return { ...rest, shadowed: true, shadowedBy: copy.shadowedBy ?? winner.layer };
          }),
      ]);
    }
    dirs.sort((a, b) => a.name.localeCompare(b.name));
    files.sort((a, b) => a[0]!.name.localeCompare(b[0]!.name));
    return [...dirs, ...files.flat()];
  };

  const layers = over
    .filter((root) => root.layer !== workspace.layer)
    .map((root) => ({ root, nodes: root.nodes.filter((node) => node.kind === "directory" && OVERLAID.has(node.name)) }));

  /** Down the workspace to its layer folder (`prefix`), making any folder on the way that is not there. */
  const descend = (nodes: readonly FileNode[], steps: readonly string[], at: string): FileNode[] => {
    if (steps.length === 0) return merge(at, nodes, layers);
    const [step, ...rest] = steps;
    const path = at === "" ? step! : `${at}/${step}`;
    const found = nodes.find((node) => node.kind === "directory" && node.name === step);
    const inside = descend(found?.children ?? [], rest, path);
    const dir: FileNode = found !== undefined
      ? { ...found, children: inside }
      : { path, name: step!, kind: "directory", mime: mimeOfPath(path, true), layer: workspace.layer, ...(workspace.project !== undefined ? { project: workspace.project } : {}), virtual: true, children: inside };
    const others = nodes.filter((node) => node !== found);
    return [...others, dir].sort((a, b) => ((a.kind === "directory") !== (b.kind === "directory") ? (a.kind === "directory" ? -1 : 1) : a.name.localeCompare(b.name)));
  };

  const nodes = descend(workspace.nodes, workspace.prefix === "" ? [] : workspace.prefix.split("/"), "");
  const clear = (list: FileNode[]): void => {
    for (const node of list) {
      if (node.kind !== "directory") continue;
      delete node.lint;
      if (node.children !== undefined) clear(node.children);
    }
  };
  clear(nodes);
  rollUpLint(nodes);
  return { ...workspace, nodes };
}

// --- declared inputs ---------------------------------------------------------

/** The extensions a state file may carry, in the order a reference probes them. */
const STATE_EXTENSIONS: readonly string[] = ["json", "yaml", "yml"];

/**
 * Read one state's document by id, searching the layer roots in order.
 *
 * First match wins, which is the rule reference resolution uses — the project's copy shadows the
 * base's. Failure of any sort yields `undefined`: the caller is answering "what does this child
 * declare" for a form where the id is being TYPED, so most calls are expected to miss.
 */
function readStateDoc(roots: readonly string[], stateId: string): Record<string, unknown> | undefined {
  for (const root of roots) {
    const base = stateFilePath(stateId, root);
    for (const ext of STATE_EXTENSIONS) {
      const file = `${base}.${ext}`;
      try {
        return record(parseReferencedFile(file, readFileSync(file, "utf8")));
      } catch {
        // Absent, or mid-edit and unparsable. Either way there is nothing to declare from it.
      }
    }
  }
  return undefined;
}

/**
 * Read one `inputs`/`outputs` map into slot info.
 *
 * A slot is REQUIRED unless it says otherwise, and there are two ways to say otherwise: `optional`,
 * and a `default`. Both are read, because a form that seeded a blank row for a defaulted slot would
 * be inviting an edit that overrode a default nobody wanted overridden.
 *
 * `undefined` — rather than an empty list — when the block is present but is not a map, i.e. a
 * TRANSCLUDED block. Expanding it needs the loader's search path, and a form that showed half a
 * transclusion would be worse than one that showed none of it: the author would take the short list
 * for the whole surface.
 */
function slotsOf(raw: unknown): StateSlotInfo[] | undefined {
  const map = record(raw);
  if (raw !== undefined && map === undefined) return undefined;
  return Object.entries(map ?? {}).map(([name, decl]) => {
    const slot = record(decl);
    const description = stringOf(slot?.["description"]);
    return {
      name,
      optional: slot?.["optional"] === true || slot?.["default"] !== undefined,
      ...(description !== undefined ? { description } : {}),
    };
  });
}

/**
 * What a state declares about its conversation — see {@link StateSlots.session}.
 *
 * Nearest layer wins, which for one document is `operation` over `environment` (WORKFLOWS.md §5.2).
 * A composite declares only the `environment` one, and that is not a lesser answer: a session on a
 * composite root is the ordinary way to give a whole subtree one conversation.
 */
function sessionOf(doc: Record<string, unknown>): { session: { declared: unknown } } | Record<string, never> {
  for (const layer of ["operation", "environment"]) {
    const block = record(doc[layer]);
    if (block !== undefined && "session" in block) return { session: { declared: block["session"] } };
  }
  return {};
}

/**
 * The slots a set of states declare (SPEC §4.1) — see {@link StateSlots}.
 *
 * Ids that name nothing are simply absent from the result: the caller is a form where the reference
 * is being typed, so a miss is the normal case and not an error. So is a state whose `inputs` is a
 * transclusion — see {@link slotsOf} for why that is not the same as declaring none.
 */
export function stateSlots(roots: readonly string[], stateIds: readonly string[]): Record<string, StateSlots> {
  const out: Record<string, StateSlots> = {};
  for (const stateId of new Set(stateIds)) {
    if (stateId.length === 0) continue;
    const doc = readStateDoc(roots, stateId);
    if (doc === undefined) continue;
    const inputs = slotsOf(doc["inputs"]);
    if (inputs === undefined) continue;
    // A transcluded `outputs` costs only the completion list, not the wiring rows, so it degrades to
    // an empty list rather than dropping the state's inputs with it.
    out[stateId] = { inputs, outputs: slotsOf(doc["outputs"]) ?? [], ...sessionOf(doc) };
  }
  return out;
}

/** The workflows directory of every layer, in search order — what {@link stateInputs} resolves against. */
export function workflowRoots(project: Project): string[] {
  // The settings' six, most specific first, with what ships last (decision 0023, amended 2026-11-18;
  // decision 0006) — each directory once, since the shared root opened as a project is its own base.
  return [...new Set(workflowLayerDirs(project.paths).map((one) => one.dir))];
}

// --- boards ------------------------------------------------------------------

/** Task projections for one workflow, ready for {@link projectBoard}. */
function projectionsFor(project: Project, shape: WorkflowShape | undefined, workflow?: string): TaskProjection[] {
  // Another model's copy of a conversation (decision 0040) is drawn in the conversation, on no board.
  const summaries = taskSummaries(project).filter((s) => s.origin?.kind !== "compare");
  // A task a MOUNT made (decision 0003) runs the mounted state as its workflow, which is not the
  // root — but it belongs on the root's boards, in its parent's column, so it comes along when its
  // parent does. The parent's workflow is what says which root that is.
  const byTaskId = new Map(summaries.map((s) => [s.taskId, s]));
  const rootOf = (summary: (typeof summaries)[number]): string => {
    let current = summary;
    const seen = new Set<string>([current.taskId]);
    // An ADOPTED task (decision 0005 §2) files as a mount's task does: under the task that took it up.
    // A task the events task STARTED as its child (decision 0010 §4) comes along with the events task.
    while (current.origin?.kind === "task" || current.origin?.kind === "adopt" || current.origin?.kind === "started") {
      const parent = byTaskId.get(current.origin.taskId);
      if (parent === undefined || seen.has(parent.taskId)) break;
      seen.add(parent.taskId);
      current = parent;
    }
    return current.workflow;
  };
  return summaries
    .filter((summary) => workflow === undefined || rootOf(summary) === workflow)
    .map((summary) => ({
      taskId: summary.taskId,
      title: summary.title,
      status: summary.status,
      ...(summary.archived !== undefined ? { archived: summary.archived } : {}),
      workflow: summary.workflow,
      ...(summary.labels !== undefined ? { labels: summary.labels } : {}),
      ...(summary.origin !== undefined ? { origin: summary.origin } : {}),
      ...(summary.startedBy !== undefined ? { startedBy: summary.startedBy } : {}),
      ...(summary.waitingFor !== undefined ? { waitingFor: summary.waitingFor } : {}),
      ...(summary.inReview !== undefined ? { inReview: summary.inReview } : {}),
      ...(summary.undoable === true ? { undoable: true as const } : {}),
      updatedAt: summary.updatedAt,
      ...(summary.newsAt !== undefined ? { newsAt: summary.newsAt } : {}),
      ...(summary.childAt !== undefined ? { childAt: summary.childAt } : {}),
      ...(Number.isFinite(Date.parse(summary.createdAt)) ? { createdAt: Date.parse(summary.createdAt) } : {}),
      run: taskRun(project, summary.taskId, shape),
    }));
}

/**
 * The workflow root whose closure contains `stateId`.
 *
 * A shared library state can be mounted under several roots, so this is genuinely ambiguous. A root
 * with tasks in it wins, because the reason to ask is almost always "where is the work" — and a tie
 * falls back to id order so the answer is at least stable between calls.
 */
export function rootContaining(browser: WorkflowBrowser, stateId: string): WorkflowEntry | undefined {
  const candidates = browser.workflows.filter((w) => w.rootId === stateId || w.states.includes(stateId));
  return candidates.find((w) => w.taskIds.length > 0) ?? candidates[0];
}

/**
 * One state's document, and whether it is still the one a run executed.
 *
 * The form in the side panel is the Files view's, and the Files view's form reads an AUTHORED state
 * file — names, types, bindings written the way somebody typed them. So this hands back the file.
 *
 * ## What a snapshot can and cannot give back
 *
 * A run pins its workflow (DESIGN §5.3), and it would be better to hand back the pinned copy of the
 * file. It cannot: a snapshot stores the LOWERED states — bindings compiled into expression trees,
 * the inherited environment already folded into each operation — which is what the engine re-runs
 * and not what a form can draw. `.children.critique.output.outcome` does not survive that trip.
 *
 * What survives is the pin itself. So the file on disk is what is shown, and {@link
 * EffectiveState.from} says whether it is still the one that ran: `pinned` when the run's snapshot
 * is the workflow as it stands, `moved` when the workflow has changed since — which is the case a
 * reader of an old failure has to be told about rather than left to assume. `disk` is for a caller
 * that named no run, where the question does not arise.
 */
export function effectiveState(
  project: Project,
  stateId: string,
  browser: WorkflowBrowser,
  options: { snapshotHash?: string } = {},
): EffectiveState {
  const owning = rootContaining(browser, stateId);
  // The same lookup `stateView` makes, and it has to be: the panel and the inspector describe one
  // file, and a shadowed base copy is not the one that runs.
  const entry =
    browser.files.find((f) => f.stateId === stateId && f.shadowed !== true) ??
    browser.files.find((f) => f.stateId === stateId);
  const source = ((): WorkflowSource | undefined => {
    if (entry === undefined) return undefined;
    const file = join(entry.root, entry.file);
    if (!existsSync(file)) return undefined;
    // A workflow script's configuration is the document it compiles to for the state it is, not its code.
    if (isScriptFile(entry.file)) {
      const compiled = scriptStateText(file, stateId, entry.root, scriptContextOf(project.paths));
      return { stateId, layer: entry.layer, file, text: compiled.text ?? "", exists: true, script: compiled.error !== undefined ? { error: compiled.error } : {} };
    }
    return { stateId, layer: entry.layer, file, text: readFileSync(file, "utf8"), exists: true };
  })();

  const pinned = options.snapshotHash;
  const from: EffectiveState["from"] =
    pinned === undefined ? "disk" : pinned === owning?.snapshotHash ? "pinned" : "moved";

  return {
    stateId,
    from,
    ...(pinned !== undefined ? { snapshotHash: pinned } : {}),
    ...(owning !== undefined ? { rootId: owning.rootId } : {}),
    // Absent rather than an empty document: a state id nothing on the search path defines is a real
    // answer — renamed, or belonging to a root this project does not reach — and an empty form would
    // read as a state that declares nothing.
    ...(source !== undefined ? { source } : {}),
  };
}

/**
 * The board of an arbitrary state: its children as columns, the tasks inside them as cards.
 *
 * Returns `null` when nothing can be projected — the state belongs to no loadable workflow — so the
 * caller can say "no board" rather than render an empty one that looks like "no tasks".
 */
export function boardForState(
  project: Project,
  stateId: string,
  browser: WorkflowBrowser,
  options?: StateViewOptions,
): BoardView | null {
  const root = rootContaining(browser, stateId);
  if (!root) return null;
  const bundle = bundleFor(project, root.rootId);
  if (!bundle) return null;
  const interactive = options?.interactiveFunctions;
  const shape = workflowShape(bundle, interactive !== undefined ? { interactiveFunctions: interactive } : {});
  if (shape[stateId] === undefined) return null;
  return withSwitches(
    projectBoard(shape, stateId, projectionsFor(project, shape, root.rootId), {
      breadcrumb: breadcrumbOf(shape, root.rootId, stateId),
    }),
    browser,
  );
}

/**
 * What a column's head and menu need about its state's switch (decision 0021): the state that
 * switches it off, when one does, and which layer's file decides — what Disable writes into, or
 * follows. A variant (`x#1`, one state mounted twice) is its state's file.
 */
function withSwitches(view: BoardView, browser: WorkflowBrowser): BoardView {
  const winning = new Map(browser.files.filter((f) => f.shadowed !== true && f.error === undefined).map((f) => [f.stateId, f.layer]));
  return {
    ...view,
    columns: view.columns.map((column) => {
      const off = disabledBy(browser.disabled, column.stateId);
      const at = column.stateId.lastIndexOf("#");
      const layer = winning.get(at > 0 ? column.stateId.slice(0, at) : column.stateId);
      return { ...column, ...(off !== undefined ? { disabledBy: off } : {}), ...(layer !== undefined ? { layer } : {}) };
    }),
  };
}

/**
 * The root listing: one column per workflow root, every task in the column of the workflow it runs.
 *
 * Not a `projectBoard` call, because there is no state above these — the roots are siblings with no
 * parent and no order. `atLevel` stays empty for the same reason: there is no level for a task to be
 * at.
 *
 * EVERY task lands in a column, whatever it is doing. A task cannot move between workflows and its
 * parentage is fixed at creation, so the column it belongs to is decided by facts that never
 * change, and a finished run sorted out of its own workflow into a tray was a card filed under a
 * status rather than a place — which is what the lanes inside a column are for. A task spawned by
 * another task files under its ancestor's column: the flow the person started, not the machinery
 * it ran through.
 */
export function rootsBoard(project: Project, browser: WorkflowBrowser, options?: StateViewOptions): BoardView {
  const summaries = taskSummaries(project);
  const finished: BoardCard[] = [];
  const columns = browser.workflows.map((workflow) => ({
    key: workflow.rootId,
    stateId: workflow.rootId,
    ...(workflow.label !== undefined ? { label: workflow.label } : {}),
    cards: [] as BoardCard[],
  }));
  const byRoot = new Map(columns.map((c) => [c.key, c]));

  // A workflow this project has RUN but has no file for still gets a column.
  //
  // Roots are derived from `workflows/` because that is where a workflow you can start lives. JaiRA's
  // own project is the case that does not fit: its workflows are SYNTHESIZED and pinned as snapshots
  // (`beginTaskRun`'s `bundle` option), so there is no file to derive a root from — and a board built
  // from files alone showed nothing at all for a project whose whole content is runs.
  //
  // A task that names no workflow at all gets one keyed by its TITLE. There is nothing else to group
  // it by, and the alternative is the tray this listing no longer has: a task with no readable
  // workflow is still a task, and a column of one is a truthful board.
  const keyOf = (summary: { workflow: string; title: string }): string =>
    summary.workflow.length > 0 ? summary.workflow : summary.title;

  // A task spawned BY another task — a sync's review round, a worktree review — belongs to the flow
  // it originated from, so it files under its TOPMOST ancestor's column rather than presenting its
  // own workflow as a top-level one. `parentTaskId` is the recorded fact this walk follows; without
  // it, every subsidiary run's workflow became a column of its own the moment its runs existed,
  // which is how `changeset/review-loop` ended up beside the sync workflows it was serving. The
  // walk stops where the records do: a parent this project holds no row for (a review of another
  // project's task) leaves the child where it stands, and a cycle — corrupt records, nothing else
  // writes one — stops rather than spins.
  const byTaskId = new Map(summaries.map((s) => [s.taskId, s]));
  const homeOf = (summary: (typeof summaries)[number]): (typeof summaries)[number] => {
    let current = summary;
    const seen = new Set<string>([current.taskId]);
    while (current.parentTaskId !== undefined) {
      const parent = byTaskId.get(current.parentTaskId);
      if (parent === undefined || seen.has(parent.taskId)) break;
      seen.add(parent.taskId);
      current = parent;
    }
    return current;
  };
  for (const summary of summaries) {
    const home = homeOf(summary);
    const key = keyOf(home);
    if (byRoot.has(key)) continue;
    const column = {
      key,
      stateId: home.workflow,
      ...(home.workflow.length === 0 ? { label: home.title } : {}),
      cards: [] as BoardCard[],
    };
    columns.push(column);
    byRoot.set(column.key, column);
  }

  for (const summary of summaries) {
    // A task a MOUNT made (decision 0003, `each: "task"`) is an element inside its parent's run — one
    // item of one feature — and shows on the board of the state that mounted it, not here. A task
    // at this level is a feature; a SPLIT copy is one, and files under its parent's flow like any
    // other subsidiary.
    // An ADOPTED task (decision 0005 §2) stands for a child of the task that adopted it too, and
    // files in that child's column on the parent's board — but it was a task of its OWN first, with
    // a card a person knows, so here it stays in sight: in its parent's column, marked `under` it,
    // which the board draws indented beneath the parent's card.
    // A task the events task started as its CHILD (decision 0010 §4) is drawn the way a mount's task
    // is: under the events task, in its automation's column — while that task is there to hold it. So is
    // one a conversation started (decision 0029 §2), in the conversation. `drawnInsideParent` is the rule,
    // shared with the project's counts, which roll such a child up into its parent.
    if (drawnInsideParent(summary, (taskId) => byTaskId.has(taskId))) continue;
    const adoptedBy = summary.origin?.kind === "adopt" && byTaskId.has(summary.origin.taskId) ? summary.origin.taskId : undefined;
    // One bundle per workflow would be cheaper, but a card at this level only needs the task's own
    // active path, and `taskRun` without a shape still yields one.
    const bundle = bundleFor(project, summary.workflow, summary.snapshotHash);
    const interactive = options?.interactiveFunctions;
    const shape = bundle
      ? workflowShape(bundle, interactive !== undefined ? { interactiveFunctions: interactive } : {})
      : undefined;
    const run = taskRun(project, summary.taskId, shape);
    // Where it is, or where it stopped — one rule, so a card does not change column the moment its
    // run ends. See `boardPathOf`.
    const path = boardPathOf(run);
    const deepest = path[path.length - 1];
    const live = run.activePath.length > 0;
    const over = summary.status === "completed" || summary.status === "failed" || summary.status === "canceled" || summary.status === "archived";
    // When it ended, for a run that has. See `BoardCard.endedAt` — the task row's own clock moves for
    // anything that touches the record, and this is the journal's answer.
    const ended = over ? endedAtOf(run) : undefined;
    const heading = headingOf(run, shape);
    const card: BoardCard = {
      ...(ended !== undefined ? { endedAt: ended } : {}),
      taskId: summary.taskId,
      title: summary.title,
      status: summary.status,
      ...(summary.archived !== undefined ? { archived: summary.archived } : {}),
      workflow: summary.workflow,
      ...(live && deepest !== undefined ? { activeStateId: deepest.stateId } : {}),
      activePath: path,
      // Every root has children worth walking into, so a card here is always a drill.
      hasSubBoard: path.length > 0,
      ...(summary.labels !== undefined ? { labels: summary.labels } : {}),
      ...(heading !== undefined ? { heading } : {}),
      ...(summary.origin !== undefined ? { origin: summary.origin } : {}),
      ...(adoptedBy !== undefined ? { under: adoptedBy } : {}),
      ...(summary.startedBy !== undefined ? { startedBy: summary.startedBy } : {}),
      ...(summary.waitingFor !== undefined ? { waitingFor: summary.waitingFor } : {}),
      ...(summary.inReview !== undefined ? { inReview: summary.inReview } : {}),
      ...(summary.undoable === true ? { undoable: true as const } : {}),
      updatedAt: summary.updatedAt,
      ...(summary.newsAt !== undefined ? { newsAt: summary.newsAt } : {}),
      ...(summary.childAt !== undefined ? { childAt: summary.childAt } : {}),
      ...(Number.isFinite(Date.parse(summary.createdAt)) ? { createdAt: Date.parse(summary.createdAt) } : {}),
    };
    // Always found: the loop above made a column for every flow the summaries resolve to, whether
    // or not a file backs it.
    byRoot.get(keyOf(homeOf(summary)))?.cards.push(card);
    // The census — see `projectBoard`. These cards are in their columns too.
    if (over) finished.push(card);
  }

  return withSwitches({ level: "", label: "All workflows", breadcrumb: [], columns, atLevel: [], finished }, browser);
}

// --- one state ---------------------------------------------------------------

/** Read a field off a raw/loaded state without depending on the engine's exact types. */
function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function stringOf(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * Every `$ref` string anywhere in a document.
 *
 * Walked rather than read from known fields because references are a general mechanism — a prompt, an
 * operation block, a type, a guard — and listing only the places we happen to remember would make
 * the inspector quietly incomplete.
 */
function refsIn(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) refsIn(item, out);
    return out;
  }
  const obj = record(value);
  if (!obj) return out;
  for (const [key, child] of Object.entries(obj)) {
    if (key === "$ref" && typeof child === "string") out.add(child);
    else refsIn(child, out);
  }
  return out;
}

function transitionsOf(def: unknown, stateId: string, ancestors: ReadonlySet<string>): StateTransition[] {
  const raw = record(def)?.["transitions"];
  if (!Array.isArray(raw)) return [];
  const out: StateTransition[] = [];
  for (const entry of raw) {
    const t = record(entry);
    if (!t) continue;
    const to = stringOf(t["to"]);
    if (to === undefined) continue;
    // `when` is authored as an expression string or lowered to a ref; show whichever is there rather
    // than an empty guard, which would read as unconditional.
    const when = stringOf(t["when"]) ?? (t["when"] !== undefined ? JSON.stringify(t["when"]) : "always");
    out.push({ when, to, loops: to === stateId || ancestors.has(to) });
  }
  return out;
}

/** The ancestors of a state within one workflow, for deciding whether a transition loops. */
function ancestorsOf(shape: WorkflowShape, rootId: string, stateId: string): Set<string> {
  const trail = breadcrumbOf(shape, rootId, stateId);
  return new Set(trail.slice(0, -1).map((crumb) => crumb.stateId));
}

/**
 * Everything the Files view shows about one state.
 *
 * One call rather than several, because the middle panel and the inspector are two renderings of the
 * same subject and fetching them separately is how they end up disagreeing about which state is open.
 */
export function stateView(
  project: Project,
  stateId: string,
  browser: WorkflowBrowser,
  options: StateViewOptions = {},
): StateView {
  const entry = browser.files.find((f) => f.stateId === stateId && f.shadowed !== true)
    ?? browser.files.find((f) => f.stateId === stateId);
  const layer: WorkflowLayer = entry?.layer ?? "project";
  const root = workflowLayerDirs(project.paths).find((one) => one.layer === layer)?.dir ?? project.paths.workflowsDir;
  const file = entry !== undefined ? join(entry.root, entry.file) : `${stateFilePath(stateId, root)}.json`;

  const owning = rootContaining(browser, stateId);
  const bundle = owning ? bundleFor(project, owning.rootId) : undefined;
  const interactive = options.interactiveFunctions;
  const shape = bundle ? workflowShape(bundle, interactive !== undefined ? { interactiveFunctions: interactive } : {}) : {};
  const def = bundle?.states[stateId] as unknown;

  const children: StateChild[] = (shape[stateId]?.children ?? []).map((child) => ({
    key: child.key,
    stateId: child.stateId,
    ...(child.label !== undefined ? { label: child.label } : {}),
    hasChildren: (shape[child.stateId]?.children?.length ?? 0) > 0,
  }));

  const op = record(record(def)?.["operation"]);
  const kind = stringOf(op?.["kind"]);
  const functionRef = stringOf(op?.["functionRef"]) ?? stringOf(op?.["function"]);
  const model = stringOf(record(op?.["config"])?.["model"]) ?? stringOf(op?.["model"]);

  // The environment the loader already merged (`LoadedState.environment` is the resolved chain), so
  // an executor inherited from an ancestor is reported without walking the tree again here.
  const env = record(record(def)?.["environment"]);
  const envExecutor = stringOf(env?.["executor"]) ?? stringOf(record(env?.["operation"])?.["functionRef"]);
  const executor = envExecutor ?? (kind === "function" ? functionRef : undefined);
  const known = options.knownExecutors;
  const available = options.availableExecutors;
  // Only a name JaiRA recognises as an executor is judged. `review_artifact` and
  // `review_artifacts` are UI components, and calling one "unavailable" would be both wrong
  // and unfixable.
  const judged = executor !== undefined && known !== undefined && known.has(executor);
  const isAvailable = !judged || available?.has(executor!) === true;

  const issues: LintIssue[] = (owning?.issues ?? []).filter((issue) => issue.stateId === stateId);
  // The loader carries a failure to lower an operation as DATA rather than throwing, so a state can
  // arrive here with no `operation` at all and no explanation of why. Surfacing it is the difference
  // between an inspector that says "no operation" and one that says what is wrong with it.
  const operationError = stringOf(record(def)?.["operationError"]);
  if (operationError !== undefined) {
    issues.push({ stateId, path: "operation", message: operationError, severity: "error" });
  }
  if (judged && !isAvailable) {
    issues.push({
      stateId,
      path: "operation.functionRef",
      message:
        `executor '${executor}' is not available — it is not in the default environment, ` +
        `so a task reaching this state is refused at start`,
      severity: "error",
    });
  }

  const board = owning && shape[stateId] !== undefined
    ? projectBoard(shape, stateId, projectionsFor(project, shape, owning.rootId), {
        breadcrumb: breadcrumbOf(shape, owning.rootId, stateId),
      })
    : null;

  // A leaf has no columns to hold its tasks, so they are listed directly. Taken from the same
  // projection the board uses, which is what keeps the two renderings from disagreeing.
  const hasChildren = children.length > 0;
  // "Here" is the present tense, so the ended runs are filtered out of it — they are in the columns
  // now (see `BoardView.finished`), and a list of what is at this state should not answer with what
  // finished here last week. `tasksRecent` is that question, and takes them from the census.
  const ended = new Set((board?.finished ?? []).map((c) => c.taskId));
  const tasksHere = board
    ? [...board.atLevel, ...board.columns.flatMap((c) => c.cards)].filter((c) => !ended.has(c.taskId))
    : [];
  const tasksRecent = board ? [...board.finished].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 8) : [];

  const refs = new Set<string>();
  if (entry !== undefined) {
    // Read from the AUTHORED document: the loaded state has its references resolved away, and the
    // inspector's job is to show what the file says before resolution, plus whether it worked.
    const authored = browser.files.find((f) => f.stateId === stateId && f.layer === layer);
    if (authored !== undefined) refsIn(def, refs);
  }
  const references: StateReference[] = [...refs].map((ref) => ({
    ref,
    // A reference that survived into the loaded bundle resolved by definition — the loader would
    // have reported it otherwise, and that report is already in `issues`.
    resolved: true,
    layer,
  }));

  const referencedBy = Object.entries(shape)
    .filter(([, s]) => s.children.some((c) => c.stateId === stateId))
    .map(([id]) => id)
    .sort();

  const drifted = (owning?.driftedTasks ?? []).filter((taskId) => tasksHere.some((c) => c.taskId === taskId));

  return {
    ...switchOf(browser, stateId),
    stateId,
    ...(shape[stateId]?.label !== undefined ? { label: shape[stateId]!.label } : {}),
    layer,
    file,
    exists: entry !== undefined,
    ...(owning !== undefined ? { rootId: owning.rootId } : {}),
    ...(kind === "prompt" || kind === "function"
      ? {
          operation: {
            kind,
            ...(functionRef !== undefined ? { functionRef } : {}),
            ...(model !== undefined ? { model } : {}),
          },
        }
      : {}),
    children,
    board: hasChildren ? board : null,
    tasksHere,
    tasksRecent,
    transitions: owning ? transitionsOf(def, stateId, ancestorsOf(shape, owning.rootId, stateId)) : [],
    environment: {
      ...(executor !== undefined ? { executor } : {}),
      available: isAvailable,
      ...(envExecutor !== undefined && kind !== "function" ? { from: "environment" } : {}),
    },
    issues,
    references,
    referencedBy,
    driftedTasks: drifted,
  };
}
