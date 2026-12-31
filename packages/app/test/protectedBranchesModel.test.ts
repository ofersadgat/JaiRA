import { describe, expect, it } from "vitest";
import type { ConfigView, ProtectedBranchesView } from "@jaira/shared/browser";
import { alsoProtectProblem, alsoProtectWrite, protectedBranchesPageOf, protectionWrite } from "../src/renderer/protectedBranchesModel";

const config = (layers: Partial<Record<"base" | "project", object>>): ConfigView =>
  ({ effective: {}, ...Object.fromEntries(Object.entries(layers).map(([layer, protectedBranches]) => [layer, { permissions: { protectedBranches } }])) }) as unknown as ConfigView;
const VIEW: ProtectedBranchesView = { defaultBranches: ["main"], remotes: [{ remote: "origin", host: "gitlab.com", connected: true, patterns: ["main", "hotfix/**"] }], protected: ["main", "hotfix/**"] };

describe("Settings → Protected branches", () => {
  it("starts with both sources on, and says what each comes to", () => {
    const page = protectedBranchesPageOf(config({}), "project", VIEW);
    expect(page.sources.map((source) => [source.key, source.on, source.branches])).toEqual([["defaultBranch", true, ["main"]], ["forge", true, ["main", "hotfix/**"]]]);
    expect(page.sources[1]!.notes).toEqual([{ text: "read from origin", warn: false }]);
    expect(page).toMatchObject({ also: [], stated: false });
    expect(page.unknown).toBeUndefined();
  });

  it("shows a page about every project nothing of the one that is open", () => {
    const both = config({ base: { also: ["develop"] }, project: { also: ["secret"], forge: false } });
    expect(protectedBranchesPageOf(both, "base", null)).toMatchObject({ also: ["develop"], stated: true, sources: [{ notes: [{ text: "each project’s own" }] }, { on: true }] });
    expect(protectedBranchesPageOf(both, "project", null)).toMatchObject({ also: ["secret"], sources: [{ on: true }, { on: false }] });
  });

  it("says when a forge was not asked or did not answer, and that every push then asks", () => {
    const { protected: _protected, ...unknown } = VIEW;
    const page = protectedBranchesPageOf(config({}), "project", { ...unknown, remotes: [{ remote: "origin", host: "gitlab.com", connected: true, error: "timed out" }, { remote: "hub", host: "github.com", connected: false }] });
    expect(page.sources[1]!.notes.map((note) => note.text)).toEqual(["origin: gitlab.com did not say (timed out)", "hub: not signed in to github.com, so what it protects is left out"]);
    expect(page.unknown).toContain("every push still asks");
  });

  it("writes one field of the page's layer at a time", () => {
    expect(protectionWrite("forge", false)).toEqual([["permissions", "protectedBranches", "forge"], false]);
    expect(alsoProtectWrite(["develop"])).toEqual([["permissions", "protectedBranches", "also"], ["develop"]]);
    expect(alsoProtectProblem("release/**", ["develop"])).toBeUndefined();
    expect(alsoProtectProblem("develop", ["develop"])).toBe("develop is protected already");
    expect(alsoProtectProblem("a b", [])).toContain("is no branch name");
  });
});
