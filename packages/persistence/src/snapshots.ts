/**
 * Workflow snapshots — `.jaira/snapshots/<hash>/` (DESIGN §5.3, SPEC §12): hw's store, kept here.
 *
 * At task start the transitive closure of state files (a `WorkflowBundle`) is
 * copied into a directory named by its `@declarative-ai/hw` snapshotHash.
 * Directories are content-addressed and immutable: identical workflow versions
 * across tasks share one snapshot. Execution always reads from the snapshot,
 * never from live `workflows/`.
 *
 * What gets written is the **resolved definition** — `bundle.states`, after path
 * lookup, reference expansion and desugaring (EXPRESSIONS.md §11).
 *
 * Definition evaluation is a pre-pass, and a snapshot pins its OUTPUT rather than
 * its input. Storing the authored form instead meant `loadSnapshot` had to re-run
 * the loader, so a pin fixed *bytes* rather than *meaning*: a task pinned before a
 * lowering change replayed its files through the newer loader with no hash change
 * to signal it, and every fragment a reference pulled in had to be tracked into the
 * identity and copied in separately, because resolution reads the project
 * filesystem and not the snapshot. Both problems are absent here rather than
 * mitigated — what was referenced is inlined, and a change to what anything lowers
 * to is a different hash by construction.
 *
 * Files are written without the `id` field: it is the map key already, and reload
 * restores it. This is also why a `LoadedState` has to be plain JSON — see hw's
 * `fanOut`, which was a `Set` and serialized to `{}`.
 */
import { listDefinitions, readDefinition } from "@jaira/runtime";
import { createLogger } from "@declarative-ai/log";
import { refusal } from "@jaira/shared";
import { join, relative, sep } from "node:path";
import { parseReferencedFile, stateIdFromPath } from "@declarative-ai/hw";
import { scriptStatesIn } from "./workflowScripts";
import type { ScriptContext } from "./userModules";

// The store itself is hw's (`@declarative-ai/hw` snapshotStore, mist-weaver-framework R8); what is
// JaiRA's here is reading the live workflow files, through the simulation overlay and its scripts.
export {
  ensureSnapshot,
  loadSnapshot,
  pinnedSnapshot,
  snapshotModules,
  snapshotUiFunctions,
  stateIdFromPath,
  type EnsureSnapshotOptions,
  type SnapshotRef,
} from "@declarative-ai/hw";

/** Where this module's lines land in the log — see `refusal` for why a library declines out loud. */
const log = createLogger("jaira.persistence.snapshots");

export interface ReadWorkflowFilesOptions {
  /**
   * Called for a file that could not be read or parsed, instead of throwing.
   * Supplying it makes the read TOLERANT — the file is skipped.
   *
   * That tolerance is not laziness: a workflow only needs the transitive closure of
   * its root, and `.jaira/workflows/` is a directory a human edits in another
   * window. Failing every task start because of one unrelated half-saved file was a
   * real bug. A broken file that *is* needed still fails the load, and the caller
   * reports the collected errors alongside it so the diagnosis stays sharp.
   */
  onError?: (relPath: string, message: string) => void;
  /**
   * The project the directory is read for, whose context a workflow script here compiles in — its
   * search path, require path and `$`-roots (`scriptContextOf`). Absent, the pair's when this process
   * built one, else the directory's own.
   */
  scripts?: ScriptContext;
}

/** The suffixes a state file may carry. A state is JSON or YAML; both parse to the same value. */
export const STATE_SUFFIXES = [".json", ".yaml", ".yml"] as const;

/** True for a file the workflow walk should read as a state. */
export function isStateFile(name: string): boolean {
  const lower = name.toLowerCase();
  return STATE_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}

/** Read every state file under a workflows dir as loader input (relPath → parsed document). */
export function readWorkflowFiles(
  workflowsDir: string,
  options: ReadWorkflowFilesOptions = {},
): Record<string, unknown> {
  const files: Record<string, unknown> = {};
  const walk = (dir: string): void => {
    let entries;
    try {
      // As a simulation's run reads them (`definitionOverlay.ts`): a proposed state is one.
      entries = listDefinitions(dir);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue; // editor/tool droppings, snapshot .meta.json
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.isFile() || !isStateFile(entry.name)) continue;
      const rel = relative(workflowsDir, full);
      if (options.onError === undefined) {
        files[rel] = readStateDocument(full);
        continue;
      }
      try {
        files[rel] = readStateDocument(full);
      } catch (e) {
        options.onError(rel, (e as Error).message);
      }
    }
  };
  walk(workflowsDir);
  // The workflow SCRIPTS here, as the documents they compile to (hw SCRIPTS.md). A state file that
  // defines the same state as a script is refused rather than letting one silently win.
  for (const { key, script, document } of scriptStatesIn(workflowsDir, options.onError, options.scripts)) {
    const clash = Object.keys(files).find((file) => stateIdFromPath(file.split(sep).join("/")) === stateIdFromPath(key));
    if (clash === undefined) {
      files[key] = document;
      continue;
    }
    const message = `'${clash}' and '${script}' both define this state — keep one`;
    if (options.onError === undefined) throw refusal(log, message);
    options.onError(clash, message);
  }
  return files;
}

/**
 * Parse one state file, JSON or YAML.
 *
 * `parseReferencedFile` is the same function reference expansion uses, so a state and a fragment
 * are read by identical rules — including YAML's refusals (non-JSON values, alias cycles, duplicate
 * keys), which would otherwise be enforced in one place and not the other.
 */
export function readStateDocument(file: string): unknown {
  return parseReferencedFile(file, readDefinition(file));
}

