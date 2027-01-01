/**
 * Settings → Tools → Protected branches (decision 0007 §4, amended 2026-12-30): what "any unprotected
 * branch" leaves out — the default branch, those GitLab or GitHub protects, and the ones written here
 * (`permissions.protectedBranches`). The setting is the page's layer's; what git and the forges say is the
 * path's project's, read by the engine (`permissions:protectedBranches`). Nothing here draws.
 */
import { protectedBranchProblem, protectedBranchesOf, type ConfigLayer, type ConfigView, type PathWrite, type ProtectedBranchesConfig, type ProtectedBranchesView } from "@jaira/shared/browser";
import { settledAt } from "./describeModel";

export interface ProtectionSource {
  key: "defaultBranch" | "forge";
  label: string;
  on: boolean;
  /** Branches, in the data face. */
  branches: string[];
  /** What else there is to say of it. */
  notes: Array<{ text: string; warn: boolean }>;
}

export interface ProtectedBranchesPage {
  sources: ProtectionSource[];
  also: string[];
  /** The page's own layer says something here. */
  stated: boolean;
  /** Why nothing counts as unprotected just now. */
  unknown?: string;
}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const saidIn = (doc: unknown): ProtectedBranchesConfig | undefined => {
  const permissions = isObject(doc) ? doc["permissions"] : undefined;
  const said = isObject(permissions) ? permissions["protectedBranches"] : undefined;
  return isObject(said) ? (said as ProtectedBranchesConfig) : undefined;
};

/**
 * The section as it stands. `view`: what the project's git and forges say — `undefined` while it is read,
 * `null` where the page is about no project.
 */
export function protectedBranchesPageOf(config: ConfigView | null, layer: ConfigLayer, view: ProtectedBranchesView | null | undefined): ProtectedBranchesPage {
  const settled = protectedBranchesOf({ protectedBranches: saidIn(settledAt(config, layer)) ?? {} });
  const each = [{ text: "each project\u2019s own", warn: false }];
  const reading = [{ text: "reading\u2026", warn: false }];
  const forgeNotes = (): ProtectionSource["notes"] => {
    if (view === null) return each;
    if (view === undefined) return reading;
    if (view.remotes.length === 0) return [{ text: "no remote on GitLab or GitHub", warn: false }];
    return view.remotes.map(({ remote, host, connected, patterns, error }) => {
      if (!connected) return { text: `${remote}: not signed in to ${host}, so what it protects is left out`, warn: true };
      if (patterns === undefined) return { text: `${remote}: ${host} did not say${error !== undefined ? ` (${error})` : ""}`, warn: true };
      return { text: patterns.length === 0 ? `${remote}: ${host} protects none` : `read from ${remote}`, warn: false };
    });
  };
  const unknown = view !== null && view !== undefined && view.protected === undefined;
  return {
    sources: [
      {
        key: "defaultBranch",
        label: "The default branch",
        on: settled.defaultBranch,
        branches: view?.defaultBranches ?? [],
        notes: view === null ? each : view === undefined ? reading : view.defaultBranches === undefined ? [{ text: "git does not say which it is", warn: settled.defaultBranch }] : [],
      },
      { key: "forge", label: "Branches protected on GitLab or GitHub", on: settled.forge, branches: [...new Set((view?.remotes ?? []).flatMap((each) => each.patterns ?? []))], notes: forgeNotes() },
    ],
    also: settled.also,
    stated: saidIn(config?.[layer]) !== undefined,
    ...(unknown ? { unknown: "Not every source has answered, so no branch counts as unprotected yet and every push still asks." } : {}),
  };
}

const AT = ["permissions", "protectedBranches"];
export const protectionWrite = (key: ProtectionSource["key"], on: boolean): PathWrite => [[...AT, key], on];
export const alsoProtectWrite = (also: readonly string[]): PathWrite => [[...AT, "also"], [...also]];
/** Takes the layer's word away: what is under it answers again. */
export const resetProtectionWrite = (): PathWrite => [AT, undefined];

/** Why a branch cannot be added, or `undefined`. */
export function alsoProtectProblem(text: string, also: readonly string[]): string | undefined {
  return protectedBranchProblem(text) ?? (also.includes(text.trim()) ? `${text.trim()} is protected already` : undefined);
}
