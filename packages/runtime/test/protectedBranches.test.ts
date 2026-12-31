import { describe, expect, it } from "vitest";
import { parseConfig, permissionsOfPermissionSet, parsePermissionSet, takeApart, type JairaConfig } from "@jaira/shared";
import { NoForgeConnection } from "@declarative-ai/connectors/git";
import { ProtectedBranches, compilePolicy, commandDecisionOf, pushedBranchesOf, type ProtectedBranchesSource } from "../src/index";

const origin = { url: "https://gitlab.com/acme/site.git" };
const configOf = (protectedBranches?: object): JairaConfig => parseConfig(protectedBranches !== undefined ? { permissions: { protectedBranches } } : {});

function source(over: Partial<ProtectedBranchesSource> & { settings?: object; defaults?: string[] | undefined } = {}): ProtectedBranchesSource {
  return {
    config: () => configOf(over.settings),
    git: () => ({ defaultBranches: async () => ("defaults" in over ? over.defaults : ["main"]), tryRun: async () => `remote.origin.url ${origin.url}` }),
    provider: () => ({ protectedBranches: async () => ["main", "hotfix/*"] }),
    ...over,
  };
}

describe("what a project protects", () => {
  it("is the default branch, the forge's own and the setting's, and not known before the first read", async () => {
    const held = new ProtectedBranches(source({ settings: { also: ["release/**"] } }));
    expect(held.now()).toBeUndefined();
    await held.refresh();
    expect(held.now()).toEqual(["main", "hotfix/*", "release/**"]);
    expect(await held.view()).toEqual({ defaultBranches: ["main"], remotes: [{ remote: "origin", host: "gitlab.com", connected: true, patterns: ["main", "hotfix/*"] }], protected: ["main", "hotfix/*", "release/**"] });
  });

  it("is waited for before the first push, and never read twice for it", async () => {
    let reads = 0;
    const held = new ProtectedBranches(source({ provider: () => ({ protectedBranches: async () => (reads++, ["main"]) }) }));
    await Promise.all([held.ready(), held.ready()]);
    await held.ready();
    expect(held.now()).toEqual(["main"]);
    expect(reads).toBe(1);
  });

  it("is not known when a forge this machine is signed in to does not answer — and is, with that source off", async () => {
    let settings: object = {};
    const held = new ProtectedBranches(source({ config: () => configOf(settings), provider: () => ({ protectedBranches: async () => { throw new Error("503"); } }) }));
    await held.refresh();
    expect(held.now()).toBeUndefined();
    expect((await held.view()).remotes[0]).toMatchObject({ connected: true, error: "503" });
    settings = { forge: false };
    expect(held.now()).toEqual(["main"]);
  });

  it("leaves out a remote nobody is signed in to, and says so", async () => {
    const held = new ProtectedBranches(source({ provider: () => { throw new NoForgeConnection("the gitlab connection's token is not stored"); } }));
    await held.refresh();
    expect(held.now()).toEqual(["main"]);
    expect((await held.view()).remotes).toEqual([{ remote: "origin", host: "gitlab.com", connected: false }]);
  });

  it("is not known when git names no default branch, unless that source is off", async () => {
    const held = new ProtectedBranches(source({ defaults: undefined }));
    await held.refresh();
    expect(held.now()).toBeUndefined();
  });

  it("keeps what the forge said last when it stops answering, and reads again once that is old", async () => {
    let at = 0;
    let answer: () => Promise<string[]> = async () => ["main"];
    const held = new ProtectedBranches(source({ clock: () => at, provider: () => ({ protectedBranches: () => answer() }) }));
    await held.refresh();
    answer = async () => { throw new Error("offline"); };
    at += 11 * 60_000;
    held.now();
    await held.refresh();
    expect(held.now()).toEqual(["main"]);
    answer = async () => ["main", "develop"];
    at += 61_000;
    held.now();
    await held.refresh();
    expect(held.now()).toEqual(["main", "develop"]);
  });
});

describe("a push judged by it", () => {
  const branches = (line: string) => pushedBranchesOf(takeApart(line, "posix").requests.map((r) => ("command" in r ? r.command : undefined)).find((c) => c?.program === "git") as never);
  it("reads the branch a refspec really writes", () => {
    expect(branches("git push origin claude/x:heads/main")).toEqual(["origin:main"]);
    expect(branches("git push origin tag-x:refs/tags/v1 claude/x")).toEqual(["origin:claude/x"]);
    // HEAD could be main: it is not judged by its neighbour.
    for (const line of ["git push origin HEAD claude/x", "git push origin @ claude/x", "git push origin 'refs/heads/*:refs/heads/*' claude/x"]) expect(branches(line), line).toEqual(["origin:claude/x", expect.stringMatching(/^\(/)]);
  });

  const judge = (line: string, protectedBranches: () => string[] | undefined) => {
    const { permissionSet } = parsePermissionSet({ "git push": { $UNPROTECTED: "allow", "**": "ask" }, shell: "ask", other: "ask" });
    const policy = compilePolicy({}, { execEnv: { wsl: "test" }, workspaceRoot: "/w", permissionSet, protectedBranches: { now: protectedBranches, ready: async () => undefined }, machine: null } as never);
    const input = { command: line };
    policy.scopeOf!({ name: "shell" } as never, input as never, permissionsOfPermissionSet(permissionSet) as never);
    return commandDecisionOf(input)!;
  };
  it("goes ahead to a branch nobody protects, and asks for one that is — naming what protects it", () => {
    const known = () => ["main", "release/**"];
    expect(judge("git push origin claude/x", known).action).toBe("allow");
    const asked = judge("git push origin release/2", known);
    expect(asked.action).toBe("require_approval");
    expect(asked.parts.parts[0]!.where!.protected).toEqual({ patterns: ["main", "release/**"], by: "release/**" });
    expect(judge("git push origin claude/x release/2", known).action).toBe("require_approval");
    expect(judge("git push origin HEAD claude/x", known).action).toBe("require_approval");
    expect(judge("git push origin claude/x", () => undefined).action).toBe("require_approval");
  });
});
