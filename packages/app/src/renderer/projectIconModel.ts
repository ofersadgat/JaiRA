/**
 * Which picture stands for each workspace (the person, 2026-12-19): its own icon, or — having none it
 * can be asked for — the icon of another clone of the same repository. Pure, so which workspace's
 * picture a tile draws is testable without drawing it.
 *
 * A workspace's summary says only WHICH version of an icon it has (`ProjectSummary.icon`); the picture
 * is one view per version (`project:icon`), asked of the machine the workspace is on. So an icon is
 * asked for only where that machine answers: this one's, and a paired one's while it is online.
 */
import type { ProjectSummary } from "@jaira/shared/browser";

/** What `project:icon` is asked with. */
export interface ProjectIconRef {
  project: string;
  version: string;
}

/** This machine's workspace, or a paired machine's that can be asked now. */
const reachable = (p: ProjectSummary): boolean => p.machine === undefined || p.machine.self === true || p.machine.state === "online";

const isSelf = (p: ProjectSummary): boolean => p.machine === undefined || p.machine.self === true;

const ownRef = (p: ProjectSummary): ProjectIconRef | undefined => (typeof p.icon === "string" && reachable(p) ? { project: p.project, version: p.icon } : undefined);

/**
 * Every workspace's icon, by its key: its own where it has one, else its repository's — this machine's
 * clone's first, then any other's. A workspace with neither is left out, and is drawn as its letters;
 * so is one whose settings say none (`icon: false`), whatever its repository's other clones have.
 */
export function iconRefsOf(projects: readonly ProjectSummary[]): Record<string, ProjectIconRef> {
  const byIdentity = new Map<string, ProjectIconRef>();
  for (const p of [...projects.filter(isSelf), ...projects.filter((q) => !isSelf(q))]) {
    const ref = ownRef(p);
    if (ref !== undefined && p.identity !== undefined && !byIdentity.has(p.identity)) byIdentity.set(p.identity, ref);
  }
  const out: Record<string, ProjectIconRef> = {};
  for (const p of projects) {
    if (p.icon === false) continue;
    const ref = ownRef(p) ?? (p.identity !== undefined ? byIdentity.get(p.identity) : undefined);
    if (ref !== undefined) out[p.project] = ref;
  }
  return out;
}

/**
 * What a project's menu offers of its icon, for the workspace the menu acts on: to draw its letters
 * where it draws an icon (`hide`), to draw its icon again where its settings say none (`show`), and
 * nothing where it has no icon to speak of.
 */
export function iconChoiceOf(workspace: ProjectSummary | undefined): "hide" | "show" | undefined {
  if (workspace === undefined || workspace.kind !== "user") return undefined;
  return workspace.icon === false ? "show" : typeof workspace.icon === "string" ? "hide" : undefined;
}

const NO_REFS: Record<string, ProjectIconRef> = {};
const kept = new WeakMap<readonly ProjectSummary[], Record<string, ProjectIconRef>>();

/** {@link iconRefsOf}, worked out once per list: every chip on screen asks it of the same one. */
export function iconRefsFor(projects: readonly ProjectSummary[] | undefined): Record<string, ProjectIconRef> {
  if (projects === undefined) return NO_REFS;
  let refs = kept.get(projects);
  if (refs === undefined) {
    refs = iconRefsOf(projects);
    kept.set(projects, refs);
  }
  return refs;
}

/**
 * A layer's settings with the project's icon chosen: `false` for none (its letters), a path for that
 * file, `undefined` for nothing said — the engine looks for one again. The `project` block is dropped
 * when it is left empty, so a layer that says nothing holds nothing.
 */
export function withIconSetting(doc: unknown, icon: string | false | undefined): Record<string, unknown> {
  const base = doc !== null && typeof doc === "object" && !Array.isArray(doc) ? (doc as Record<string, unknown>) : {};
  const block = base["project"] !== null && typeof base["project"] === "object" && !Array.isArray(base["project"]) ? (base["project"] as Record<string, unknown>) : {};
  const { icon: _was, ...rest } = block;
  const next = icon === undefined ? rest : { ...rest, icon };
  const { project: _block, ...others } = base;
  return Object.keys(next).length === 0 ? others : { ...others, project: next };
}

/** What a layer's settings say of the project's icon: a path, `false`, or nothing. */
export function iconSettingOf(doc: unknown): string | false | undefined {
  const block = (doc as { project?: { icon?: unknown } } | null)?.project;
  const icon = block !== null && typeof block === "object" ? block.icon : undefined;
  return icon === false || typeof icon === "string" ? icon : undefined;
}
