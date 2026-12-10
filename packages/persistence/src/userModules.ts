/**
 * js/ts function modules: what may contribute, what has been approved, and what a run is frozen to
 * (SPEC §7.5.5).
 *
 * A workflow can call a TypeScript function by bare name — `confidence.score(.inputs.rank)` — and hw
 * supplies every mechanism that makes it work: a symbol index over the search path, a signature read
 * out of the parameter list, hashing, and a freeze. What hw deliberately does NOT supply is the
 * policy: `ModuleIndexOptions.approved` and `DiscoverOptions.approvals` are seams, and this module is
 * JaiRA's answer to them.
 *
 * ## Why the two factories are built once and read synchronously
 *
 * `createSymbolIndex` and `createUserFunctions` are async exactly once — they await the TypeScript
 * compiler — and synchronous forever after. That shape is not an optimization, it is what lets a
 * SYNC `loadBundle` consult them, and `loadBundle` is called from `browseWorkflows`, the pre-run
 * gate, the digest and the app's views, none of which are async. So the pair is built at process
 * start and stashed here, and `workflowLoadOptions` reads it without awaiting anything.
 *
 * A process that never calls {@link prepareUserModules} gets the behavior that predates the feature:
 * no module contributes any symbol, and a `.ts` callee is an authoring error rather than something
 * that silently half-works.
 *
 * ## An unknown file is an unapproved file
 *
 * The strong form, and the reason it is strong: a NEW file earlier on the search path changes which
 * module a symbol resolves to without modifying anything that already existed. "Known files must
 * match" does not cover that; only "unknown means unapproved" does. So {@link approvalsFor} answers
 * `undefined` for a file it has never seen, and both the index and the freeze treat that as no.
 *
 * ## Where the gate sits, and where it does not
 *
 * Resolving and type-checking READ files; running them is a decision somebody has to have made.
 * hw draws that line at `UserFunctions.prepare()`, and this module keeps it: the symbol index is
 * gated (an unapproved file contributes nothing, so it cannot capture a name), lint runs freely over
 * whatever is approved, and the hard refusal happens once, at task start, in {@link freezeForRun}.
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import {
  approvalGate,
  approvalMac,
  buildUserModules,
  canonicalModulePath,
  currentModuleHash,
  createSymbolIndex,
  createUserFunctions,
  requirePathFor,
  trustingBuiltIn,
  type Approvals,
  type ModuleGate,
  type ScriptModuleOptions,
  type SignatureContext,
  type UserModules,
} from "@declarative-ai/hw";
import type { JairaPaths } from "@jaira/shared";
import { workflowSearchPath } from "@jaira/shared";

import { openDb } from "./db";
import { machineKey } from "./machineKey";
import { currentDefinitionOverlay, realPathOf, type DefinitionOverlay } from "@jaira/runtime";
import { nodeVfs } from "./vfs";

// The generic half is hw's (`@declarative-ai/hw` userModules, mist-weaver-framework R8): the approval
// store's port and signature, its gate, the built-in exemption, what a bundle reaches and the freeze.
export {
  approvalsPending,
  canonicalModulePath,
  freezeForRun,
  isBuiltInModule,
  moduleApprovalsFor,
  moduleEntriesOf,
  resolveUserFunctions,
  scriptApprovalsFor,
  scriptFilesOf,
  trustingBuiltIn,
  userFunctionRefsOf,
  watchingForUnapproved,
  withFrozenApprovals,
  withheldApprovalsOf,
  type Approvals,
  type ModuleGate,
  type PendingApproval,
  type UnapprovedWatch,
  type UserFunctionRef,
  type UserModules,
  type WithheldSymbol,
} from "@declarative-ai/hw";

/** Absolute, forward-slashed — the one spelling a hash, an approval and a require path agree on. */

// --- What a workflow script needs, made when it is needed ----------------------

let compiler: SignatureContext | undefined;

/**
 * The TypeScript compiler a workflow SCRIPT compiles with: loaded the first time a script is needed —
 * listed, loaded or started — and kept for the process.
 *
 * Synchronous, because what needs a script is: the browse and `loadBundle` are. It was the pair's,
 * awaited when a project opened, so a process that had opened none compiled no script — a window on
 * an empty address listed no `session`, and a new chat said "'session' cannot be a conversation: it
 * does not take one text input" (2026-11-20). `typescript` is external in every bundle (the app's and
 * the CLI's `build.mjs`), so it is required where it lies, from beside this code under either module
 * system: the app's bundle is CommonJS, and the CLI's ESM bundle defines `__dirname` in its banner.
 */
export function scriptCompiler(): SignatureContext {
  if (compiler !== undefined) return compiler;
  const from = typeof __dirname === "string" ? __dirname : process.cwd();
  const required = createRequire(join(from, "noop.js"))("typescript") as SignatureContext["ts"] & { default?: SignatureContext["ts"] };
  compiler = {
    ts: required.default ?? required,
    readLib: (file) => {
      try {
        return existsSync(file) ? readFileSync(file, "utf8") : undefined;
      } catch {
        return undefined;
      }
    },
  };
  return compiler;
}

/** Where a script's imports resolve, for one project: hw's `ModuleResolveOptions` less the vfs. */
export interface ScriptContext {
  /** The search path, canonical — where an imported STATE is named from (`workflowScripts.ts`). */
  searchPath: readonly string[];
  /** The require path modules resolve each other along — the search path plus its `node_modules`. */
  requirePath: readonly string[];
  /** The `$`-roots an import may name (`$JAIRA`, `$PROJECT`, `$BASE`, `$SYSTEM`) — as a reference's. */
  roots: Readonly<Record<string, string>>;
}

/**
 * {@link ScriptContext} for one project: its configured search path (`workflows.path`), else the one
 * its layer roots generate, closed by the built-in layer's directories whatever was configured — for
 * the reason `searchPathFor` gives: `workflows.path` replaces the generated list, and what ships is
 * not something a replacement may drop.
 */
export function scriptContextOf(paths: JairaPaths, searchPath?: readonly string[]): ScriptContext {
  const builtIn = workflowSearchPath([paths.builtIn.dir]).map(canonicalModulePath);
  const configured = (searchPath ?? workflowSearchPath(paths.roots)).map(canonicalModulePath);
  const path = [...configured.filter((dir) => !builtIn.includes(dir)), ...builtIn];
  return {
    searchPath: path,
    requirePath: requirePathFor(path),
    roots: { JAIRA: paths.jairaDir, PROJECT: paths.projectDir, BASE: paths.base.baseDir, SYSTEM: paths.builtIn.dir },
  };
}


/** {@link ModuleGate} with the rest of what a script's run is handed: its context, and the gate as one question. */
export interface ScriptModules extends ScriptContext, ModuleGate {
  /** Whether a module may run: approved, and unchanged since (SPEC §7.5.5). */
  approved: (file: string) => boolean;
}

/**
 * What a project's workflow scripts are compiled, gated and run with: the pair, when this process
 * built one; else made now for this project — its context, and its base root's approvals.
 *
 * The same rule a compile follows (`workflowScripts.ts`): what exists is used, and what does not is
 * made when it is needed, so a script is no less a workflow in a process that opened no project. Under
 * a simulation (`definitionOverlay.ts`) the files it proposes are trusted, as {@link prepareOverlayModules}
 * trusts them.
 */
export function scriptModulesFor(paths: JairaPaths, searchPath?: readonly string[]): ScriptModules {
  const modules = userModules();
  if (modules !== undefined) return modules;
  const vfs = nodeVfs();
  const shipped = trustingBuiltIn(storeOf(paths.base), paths.builtIn.dir, vfs);
  const overlay = currentDefinitionOverlay();
  const approvals: Approvals =
    overlay === undefined ? shipped : { ...shipped, approved: (file) => (overlay.files.has(realPathOf(file)) ? currentModuleHash(vfs, file) : shipped.approved(file)) };
  return { ...scriptContextOf(paths, searchPath), vfs, approvals, approved: approvalGate(approvals, vfs) };
}



/** What {@link approvalsIn} needs off a base root — the two paths, so a test can pass a scratch. */
export interface ApprovalPaths {
  dbFile: string;
  machineKeyFile: string;
}

/** Open the store against a base root. */
export function approvalsIn(base: ApprovalPaths): Approvals {
  // The directory, before the database. Creating the key used to do this on the way past, and the
  // key is lazy now — so without this a root that does not exist yet fails on `openDb` instead of
  // being created, which is the ordinary first-run path.
  mkdirSync(dirname(base.dbFile), { recursive: true });
  const db = openDb(base.dbFile);
  // LAZY, and memoized. Unwrapping costs a subprocess on Windows (see `machineKey`), and a root
  // with no js/ts function modules never asks a single approval question — so paying it at
  // construction would put a quarter-second on the start of every command for a feature most
  // projects do not use. Every path below that needs it goes through here.
  let cached: Buffer | undefined;
  const key = (): Buffer => (cached ??= machineKey(base.machineKeyFile));
  const rows = (): ApprovalRow[] => db.prepare(`SELECT path, hash, mac FROM module_approvals`).all() as ApprovalRow[];

  const put = db.prepare(
    `INSERT INTO module_approvals (path, hash, mac, approved_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(path) DO UPDATE SET hash = excluded.hash, mac = excluded.mac, approved_at = excluded.approved_at`,
  );
  const write = (path: string, hash: string): void => {
    put.run(path, hash, approvalMac(key(), path, hash), Date.now());
  };

  /** The verified table, read fresh — another process may have approved something since. */
  const verified = (): Map<string, string> => {
    const out = new Map<string, string>();
    const all = rows();
    // The key is asked for only once there is something to verify. An empty table answers "nothing
    // is approved" whatever the key says, so a root with no js/ts modules never pays for unwrapping
    // one — and a machine whose key is unreadable still gets the correct answer here rather than an
    // error about a secret it was not using. The moment there IS a row, or anything is approved, the
    // key is required and an unreadable one is loud.
    if (all.length === 0) return out;
    const k = key();
    for (const row of all) {
      // A constant-time compare is not the property that matters here: the attacker writes the row
      // rather than probing our answer, so there is no timing oracle to close. What matters is that
      // a row failing this contributes NOTHING — it is not repaired, and it is not trusted.
      if (row.mac === approvalMac(k, row.path, row.hash)) out.set(row.path, row.hash);
    }
    return out;
  };

  return {
    approved: (f) => verified().get(canonicalModulePath(f)),
    approve: (f, hash) => write(canonicalModulePath(f), hash),
    revoke: (f) => {
      db.prepare(`DELETE FROM module_approvals WHERE path = ?`).run(canonicalModulePath(f));
    },
    all: () => verified(),
    unverified: () => {
      const all = rows();
      if (all.length === 0) return [];
      const k = key();
      return all.filter((row) => row.mac !== approvalMac(k, row.path, row.hash)).map((row) => row.path);
    },
    close: () => db.close(),
  };
}

/** The stores this process opened, by database file: one handle per base root, closed by {@link resetUserModules}. */
const stores = new Map<string, Approvals>();

/**
 * A base root's store, looked up at each call — opened the first time anything asks, and opened
 * again after {@link resetUserModules} closed it. Looked up rather than held, so what a run took
 * before a rebuild (an approval granted mid-run rebuilds the pair) does not go on asking a closed
 * database.
 */
function storeOf(base: ApprovalPaths): Approvals {
  const open = (): Approvals => {
    const key = canonicalModulePath(base.dbFile);
    let store = stores.get(key);
    if (store === undefined) {
      store = approvalsIn(base);
      stores.set(key, store);
    }
    return store;
  };
  return {
    approved: (file) => open().approved(file),
    approve: (file, hash) => open().approve(file, hash),
    revoke: (file) => open().revoke(file),
    all: () => open().all(),
    unverified: () => open().unverified(),
    // The process's to close, not a holder's.
    close: () => undefined,
  };
}

interface ApprovalRow {
  path: string;
  hash: string;
  mac: string;
}



// --- The process-wide pair ----------------------------------------------------


let current: UserModules | undefined;

/**
 * Build the index and the compiler once, for this process.
 *
 * Idempotent by design rather than by accident: the CLI awaits it before dispatching a command and
 * the app awaits it at startup, and a second call from a test harness must not build a second
 * compiler with a different approval store behind it.
 */
export async function prepareUserModules(paths: JairaPaths, options: PrepareUserModulesOptions = {}): Promise<UserModules> {
  if (current !== undefined && options.rebuild !== true) return current;
  // A rebuild REPLACES the pair, so the store it is replacing has to be closed here — otherwise
  // every rebuild (an approval granted, a function file changed) leaves another open handle on the
  // base database for the life of the process.
  resetUserModules();
  // A FRESH vfs per build. `nodeVfs` caches listings for the life of one load, which is what makes a
  // single load self-consistent and what makes a process-wide one go stale — so a rebuild is the only
  // way a function file added after startup becomes visible, and it must not inherit the old cache.
  // The DISK's, whatever overlay the caller reads through: this pair outlives every simulation.
  const vfs = nodeVfs(null);
  // Everything below asks THIS store, so the built-in layer's exemption (decision 0006) holds at all
  // three gates at once — the index, the pending walk and the freeze — rather than at whichever of
  // them somebody remembered.
  const approvals = trustingBuiltIn(storeOf(paths.base), paths.builtIn.dir, vfs);
  // The pair itself is hw's (`buildUserModules`): the gated index, the ungated one, the facade.
  current = await buildUserModules({ vfs, approvals, ...scriptContextOf(paths, options.searchPath) });
  return current;
}

export interface PrepareUserModulesOptions {
  searchPath?: readonly string[];
  /**
   * Build again even if this process already has a pair.
   *
   * What the app calls after an approval is granted or a function file changes. The index reads each
   * directory once and the compiler caches its emit, so nothing short of a rebuild notices a new
   * file — and a long-running process that never rebuilt would answer for the disk as it was at
   * startup.
   */
  rebuild?: boolean;
}

/**
 * The preset a workflow script's `agent()` runs under (hw SCRIPTS.md §9: `agent()` is `llm()` under
 * the host's agent layer). What "an agent" means here is a coding agent, the first this machine has:
 * the built-in `agent` preset lists the Claude Code routes, Codex and OpenCode, `first-available`. A
 * preset rather than a fixed route, so a person can reorder or replace it in Settings like any other.
 */
export const AGENT_PRESET = "agent";

/**
 * What a run hands the engine for a workflow SCRIPT (hw `EngineConfig.scripts`): for its imports, the
 * search path they resolve along, the `$`-roots, and the approval gate the symbol index applies — so a
 * script's imported module runs exactly when a function module in the same file would; and the layer
 * every `agent()` call starts from, {@link AGENT_PRESET}. A fresh vfs, because the run reads what is on
 * disk now. The pair's, when this process built one; else made now for the project the run is in
 * ({@link scriptModulesFor}). `undefined` only with neither: a script then imports no code.
 */
export function scriptModuleOptions(paths?: JairaPaths, searchPath?: readonly string[]): ScriptModuleOptions | undefined {
  const modules = current ?? (paths !== undefined ? scriptModulesFor(paths, searchPath) : undefined);
  if (modules === undefined) return undefined;
  return {
    vfs: nodeVfs(),
    requirePath: modules.requirePath,
    roots: modules.roots,
    approved: modules.approved,
    // A config knob, written flat as an operation's knobs are — `OperationFields` types none of them.
    agent: { configRef: AGENT_PRESET } as ScriptModuleOptions["agent"],
  };
}


/**
 * The pair, if this process built it. Sync, because `workflowLoadOptions` is. Inside a simulation's run
 * (`definitionOverlay.ts`), the pair built over its proposed files ({@link prepareOverlayModules}).
 */
export function userModules(): UserModules | undefined {
  const overlay = currentDefinitionOverlay();
  if (overlay?.modules !== undefined) return overlay.modules as UserModules;
  return current;
}

/**
 * The module pair a simulation runs under (decision 0029 §5 step 5): this process's, reading through the
 * proposed files, and TRUSTING them — a proposed script, and a module the change writes, compile and
 * run without a person's approval, because the simulation runs them in a throwaway workspace under a
 * permission set that cannot write outside it, push or publish (the person, 2026-11-19: "Yes,
 * sandboxed"). Every other file is approved as it always is. Kept on the overlay, so only a load made
 * under it sees it.
 */
export async function prepareOverlayModules(overlay: DefinitionOverlay): Promise<void> {
  const base = current;
  if (base === undefined) return;
  const vfs = nodeVfs(overlay);
  const proposed = (file: string): boolean => overlay.files.has(realPathOf(file));
  const approvals: Approvals = { ...base.approvals, approved: (file) => (proposed(file) ? currentModuleHash(vfs, file) : base.approvals.approved(file)) };
  const approved = (file: string): boolean => {
    const stored = approvals.approved(file);
    if (stored === undefined) return false;
    const actual = currentModuleHash(vfs, file);
    return actual !== undefined && actual === stored;
  };
  const cache: NonNullable<Parameters<typeof createSymbolIndex>[0]["cache"]> = new Map();
  const symbols = await createSymbolIndex({ vfs, approved, cache });
  const openSymbols = await createSymbolIndex({ vfs, cache });
  const userFunctions = await createUserFunctions({ vfs, requirePath: base.requirePath });
  overlay.modules = { ...base, symbols, openSymbols, userFunctions, approvals, vfs, approved } satisfies UserModules;
}

/**
 * Drop the pair, closing the approval store's database handle.
 *
 * Closing is the half that is not optional. The store used to be a JSON file, so dropping the
 * reference was the whole of releasing it; it is a SQLite connection now, and an unclosed one keeps
 * the file locked — which on Windows means the directory it lives in cannot be removed. That is a
 * test's temp home failing to clean up, and it is also a long-running process holding the base
 * database open for no reason.
 */
export function resetUserModules(): void {
  for (const store of stores.values()) store.close();
  stores.clear();
  current = undefined;
}

/** The hash of what is on disk now, or `undefined` if it cannot be read. */

