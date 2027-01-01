import { describe, expect, it } from "vitest";
import { PLACE_UNPROTECTED, answerPlacesOf, branchRank, compareRank, parseConfig, protectedByOf, protectedBranchesOf, resolvePlace } from "../src/index";

const known = { protectedBranches: () => ["main", "release/**", "*-stable"] };

describe("`$UNPROTECTED`: every branch nobody protects", () => {
  it("sits between a prefix and any branch", () => {
    const at = (place: string) => branchRank(place, "origin:claude/x", known)!;
    expect(compareRank(at("claude/**"), at(PLACE_UNPROTECTED))).toBeGreaterThan(0);
    expect(compareRank(at(PLACE_UNPROTECTED), at("**"))).toBeGreaterThan(0);
  });

  it("matches no protected branch, however it is written, and whichever remote it goes to", () => {
    for (const branch of ["main", "origin:main", "https://github.com/o/r:main", "Main", "release/2.0", "origin:release/a/b", "9-stable", "x/9-stable"]) expect(branchRank(PLACE_UNPROTECTED, branch, known), branch).toBeUndefined();
    for (const branch of ["claude/x", "mainline", "dependabot/npm/@types/node-1", "origin:fix"]) expect(branchRank(PLACE_UNPROTECTED, branch, known), branch).toBeDefined();
  });

  it("matches nothing while what is protected is not known, nor a name that cannot be read", () => {
    expect(branchRank(PLACE_UNPROTECTED, "claude/x", {})).toBeUndefined();
    expect(branchRank(PLACE_UNPROTECTED, "claude/x", { protectedBranches: () => undefined })).toBeUndefined();
    for (const branch of ["$BRANCH", "*", "HEAD", "@", "refs/x", "`x`", ""]) expect(branchRank(PLACE_UNPROTECTED, branch, known), branch).toBeUndefined();
  });

  it("follows the setting: a branch protected later asks again", () => {
    const patterns = ["main"];
    const options = { protectedBranches: () => patterns };
    const line = { [PLACE_UNPROTECTED]: "allow", "**": "ask" } as const;
    expect(resolvePlace(line, "branch", "claude/x", options)?.decision).toBe("allow");
    patterns.push("claude/**");
    expect(resolvePlace(line, "branch", "claude/x", options)?.decision).toBe("ask");
  });

  it("is offered for a branch nobody protects, and only then", () => {
    expect(answerPlacesOf("branch", ["origin:claude/x"], known).map((w) => w.width)).toEqual(["this", "prefix", "unprotected", "anywhere"]);
    expect(answerPlacesOf("branch", ["origin:main"], known).map((w) => w.width)).toEqual(["this", "anywhere"]);
    expect(answerPlacesOf("branch", ["origin:claude/x"]).map((w) => w.width)).toEqual(["this", "prefix", "anywhere"]);
  });

  it("names the pattern that protects a branch", () => {
    expect(protectedByOf("origin:release/2.0", ["main", "release/**"])).toBe("release/**");
    expect(protectedByOf("fix", ["main"])).toBeUndefined();
  });
});

describe("the setting", () => {
  const parse = (protectedBranches: unknown) => parseConfig({ permissions: { protectedBranches } } as never).permissions;
  it("protects the default branch and the forge's own when nothing is said", () => {
    expect(protectedBranchesOf(parseConfig({} as never).permissions)).toEqual({ defaultBranch: true, forge: true, also: [] });
    expect(protectedBranchesOf(parse({ forge: false, also: ["develop", "release/**"] }))).toEqual({ defaultBranch: true, forge: false, also: ["develop", "release/**"] });
  });
  it("says what is wrong with one", () => {
    expect(() => parse({ also: ["my branch"] })).toThrow(/is no branch name/);
    expect(() => parse({ defaultBranch: "main" })).toThrow(/true or false/);
    expect(() => parse({ more: [] })).toThrow(/more/);
  });
});
