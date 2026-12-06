/**
 * What a claude or codex agent is handed under one effective block, MEASURED (decision 0007).
 *
 * The measurement goes through the real chain (engine → `withAgentPermissionSet` → the upstream executor →
 * the spawn options, with a fake query standing in for the binary), so these tests pin what a
 * permission set does to an agent without restating any rule of the chain.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { lowerPermissionSet, parsePermissionSet, type PermissionsDecl } from "@jaira/shared";
import { handedToClaude, handedToCodex, type HandedEnvironment } from "../src/agentHanded";

vi.setConfig({ testTimeout: 60_000 });

const map = (decl: Record<string, unknown>): HandedEnvironment => lowerPermissionSet(parsePermissionSet(decl).permissionSet);

describe("handedToClaude", () => {
  it("a MAP is the whole grant: what it does not hold is not reachable, and `deny` is not a way in", async () => {
    const handed = await handedToClaude(map({ read_file: "allow", edit: "deny", other: "deny" }));
    expect(handed.served).toEqual(["read_file", "show_artifact"]);
    expect(handed.tools["read_file"]).toEqual({ reachable: true, via: ["app"], decision: "allow" });
    for (const name of ["glob", "grep", "edit", "write_file", "shell", "web_fetch", "web_search"]) expect(handed.tools[name]!.reachable).toBe(false);
    expect(handed.natives).toEqual({ SlashCommand: "removed" });
    // A subagent is a task started: the map holds no `start_task`, so claude's `Agent` and `Task` go too.
    expect(handed.tools["start_task"]).toEqual({ reachable: false, via: [] });
    expect(handed.removed).toEqual(expect.arrayContaining(["Agent", "Task"]));
    expect(handed.other).toBe("deny");
  });

  it("a state that declares NO permission set is handed on untouched: claude keeps everything it has, under the gate", async () => {
    const handed = await handedToClaude({});
    expect(handed.served).toEqual(["show_artifact"]);
    for (const native of ["Read", "Glob", "Grep", "Edit", "Write", "Bash", "PowerShell", "WebFetch", "WebSearch", "Task"]) expect(handed.removed).not.toContain(native);
    expect(handed.tools["edit"]).toEqual({ reachable: true, via: ["Edit", "MultiEdit", "NotebookEdit"], decision: "ask" });
    // Claude has two shells, and either runs the line: Git Bash (`Bash`) and PowerShell.
    expect(handed.tools["shell"]).toEqual({ reachable: true, via: ["Bash", "PowerShell"] });
    expect(handed.natives).toEqual({ SlashCommand: "ask" });
  });

  it("starts a subagent under `start_task`'s line: claude's `Agent` and `Task` kept beside ours and put to the callback, or removed where it refuses", async () => {
    const asking = await handedToClaude(map({ read_file: "allow", start_task: "ask", other: "deny" }));
    expect(asking.tools["start_task"]).toEqual({ reachable: true, via: ["app", "Task", "Agent"], decision: "ask" });
    expect(asking.askRules).toEqual(["Agent", "Task"]);
    // `other` does not answer for them: a written `other: allow` lets no subagent past a `start_task: deny`.
    const refusing = await handedToClaude(map({ read_file: "allow", start_task: "deny", other: "allow" }));
    expect(refusing.tools["start_task"]).toEqual({ reachable: false, via: [] });
    expect(refusing.removed).toEqual(expect.arrayContaining(["Agent", "Task"]));
  });

  it("refuses a block the engine would refuse", async () => {
    await expect(handedToClaude({ tools: ["reed_file"] })).rejects.toThrow(/never reached the agent/);
  });

  it("judges a held shell's lines BY THE MAP, part by part: a file part answers to the file tool's entry", async () => {
    const held = await handedToClaude(map({ read_file: "allow", write_file: "allow", shell: "ask", other: "ask" }));
    expect(held.shell).toEqual({ command: "ask", read: "allow", write: "allow", script: "ask" });
  });
});

describe("a line that names a FUNCTION, MEASURED (decision 0007, amended 2026-09-22)", () => {
  // A runner that allows `git` and `write_file` and denies the rest — what a host's function would say.
  const judge: Parameters<typeof handedToClaude>[1] = {
    functions: async (_reference, request) => (request.part?.program === "git" || request.tool === "write_file" ? "allow" : "deny"),
  };

  it("hands claude the shell and the tool the function answers for, and each CALL is what the function said", async () => {
    const decl = { read_file: "allow", write_file: "judge", shell: "judge", other: "deny" };
    const handed = await handedToClaude(map(decl), judge);
    // Served like any held line — the function decides calls, not whether the tool exists.
    expect(handed.served).toEqual(["read_file", "shell", "show_artifact", "write_file"]);
    expect(handed.removed).toEqual(expect.arrayContaining(["Bash", "Write", "Edit", "Glob"]));
    // Nothing a function answers for is pre-approved: every call has to reach it.
    expect(handed.preApproved).not.toContain("shell");
    expect(handed.preApproved).not.toContain("write_file");
    expect(handed.tools["write_file"]).toEqual({ reachable: true, via: ["app"], decision: "allow" });
    // Per part: `git status` the function allows, `cat` is the map's `read_file`, `rm` its `other`.
    expect(handed.shell).toEqual({ command: "allow", read: "allow", write: "deny", script: "deny" });
  });

  it("is refused where the function refuses, without anybody being asked", async () => {
    const handed = await handedToClaude(map({ write_file: "judge", shell: "judge", other: "deny" }), {
      functions: async () => "deny",
    });
    // A way in that is refused is not a way in, and a shell every line of which is refused is not a shell.
    expect(handed.tools["write_file"]).toEqual({ reachable: false, via: [] });
    expect(handed.tools["shell"]).toEqual({ reachable: false, via: [] });
  });

  it("ASKS where nothing can run the function — a host with no runner lets nothing through", async () => {
    const handed = await handedToClaude(map({ write_file: "judge", shell: "judge", other: "deny" }));
    expect(handed.tools["write_file"]!.decision).toBe("ask");
    expect(handed.shell).toMatchObject({ command: "ask" });
  });

  it("forces claude's own natives to the callback for a written `other` that is a function", async () => {
    const handed = await handedToClaude(map({ read_file: "allow", other: "judge" }), judge);
    expect(handed.askRules).toEqual(expect.arrayContaining(["SlashCommand"]));
    expect(handed.natives).toEqual({ SlashCommand: "deny" });
  });

  it("serves codex a writer a function answers for over the bridge, each call what the function said — its own sandbox shut", async () => {
    const handed = await handedToCodex(map({ read_file: "allow", write_file: "judge", shell: "judge", other: "deny" }), judge);
    expect(handed.served).toEqual(expect.arrayContaining(["shell", "read_file", "write_file"]));
    expect(handed.tools["write_file"]).toBe("allow");
    expect(handed.shell).toMatchObject({ command: "allow", write: "deny" });
    // Ours serves the line, so codex's own writers are displaced: the sandbox stays read-only.
    expect(handed.sandbox).toBe("read-only");
    // …and one whose line keeps codex's native opens it, the function still judging each call.
    expect((await handedToCodex(map({ shell: { mode: "judge", implementation: "native" }, other: "deny" }), judge)).sandbox).toBe("workspace-write");
  });
});

describe("a shell the permission set denies, MEASURED in a run", () => {
  it("hands claude NO shell for `\"bash\": \"deny\"` — not ours, not its own", async () => {
    const handed = await handedToClaude(map({ read_file: "allow", shell: "deny", other: "deny" }));
    expect(handed.served).not.toContain("shell");
    expect(handed.removed).toContain("Bash");
    expect(handed.tools["shell"]).toEqual({ reachable: false, via: [] });
    expect(handed.shell).toEqual({});
  });

  it("hands the SHIPPED `read-only` a shell for the commands that only read, judged by the map", async () => {
    const decl = JSON.parse(readFileSync(fileURLToPath(new URL("../../shared/builtin/permission-sets/read-only.json", import.meta.url)), "utf8")) as unknown;
    // In a project: the shipped set reads freely in `$PROJECT` and asks elsewhere (decision 0023 §7.1).
    const handed = await handedToClaude(lowerPermissionSet(parsePermissionSet(decl).permissionSet), { workspaceRoot: process.cwd() });
    // Claude's own `Bash` is gone; ours is served, and `git status` and `cat` run where `rm` and a script do not.
    expect(handed.removed).toContain("Bash");
    expect(handed.tools["shell"]).toEqual({ reachable: true, via: ["app"] });
    expect(handed.shell).toEqual({ command: "allow", read: "allow", write: "deny", script: "deny" });
    // With no project to read in, the same `cat` asks: no place of the line names where it is.
    expect((await handedToClaude(lowerPermissionSet(parsePermissionSet(decl).permissionSet))).shell).toMatchObject({ read: "ask" });
  });

  it("judges a \"no shell but these commands\" map's lines BY THE MAP, where the project's policy would have run them", async () => {
    const handed = await handedToClaude(map({ read_file: "allow", shell: "deny", "git status": "allow", other: "deny" }));
    expect(handed.tools["shell"]).toEqual({ reachable: true, via: ["app"] });
    expect(handed.removed).toContain("Bash");
    // `git status` is named; `cat` is `read_file`, allowed; `rm` is `write_file`, which the map
    // does not hold; `./build.sh` is `script`, which it does not name either.
    expect(handed.shell).toEqual({ command: "allow", read: "allow", write: "deny", script: "deny" });
  });
});

/**
 * A RUN reads the state's resolved block, as a conversation turn does — upstream hands it over whole
 * (`literalPermissions` keeps a host's keys; `ExecServices.authored`, declarative-ai 3f5e5cc).
 */
describe("what a RUN reads off the state's block, MEASURED", () => {
  it("a written `other: \"ask\"` forces `SlashCommand` to the callback — the gate's own default does not", async () => {
    const asking = await handedToClaude(map({ read_file: "allow", other: "ask" }));
    expect(asking.askRules).toEqual(["SlashCommand"]);
    expect(asking.natives).toEqual({ SlashCommand: "ask" });
    // A map that says nothing about `other` is not forced: the gate's `ask` is a last resort, not a choice.
    expect((await handedToClaude(map({ read_file: "allow" }))).askRules).toEqual([]);
  });

  it("`implementation: \"native\"` keeps the built-in in a run: ours is not served, the native is forced to the callback, and the ENTRY decides", async () => {
    const handed = await handedToClaude(map({ read_file: "allow", grep: { mode: "ask", implementation: "native" }, other: "deny" }));
    expect(handed.served).toEqual(["read_file", "show_artifact"]);
    expect(handed.removed).not.toContain("Grep");
    expect(handed.askRules).toEqual(["Grep"]);
    expect(handed.tools["grep"]).toEqual({ reachable: true, via: ["Grep"], decision: "ask" });
    // Ours still serves what the entry did not hand to the agent.
    expect(handed.tools["read_file"]).toEqual({ reachable: true, via: ["app"], decision: "allow" });
    // A `deny` beside `native` is a removal, not a question.
    const shut = await handedToClaude(map({ read_file: "allow", grep: { mode: "deny", implementation: "native" }, other: "deny" }));
    expect(shut.removed).toContain("Grep");
    expect(shut.tools["grep"]!.reachable).toBe(false);
  });

  it("a child's OWN shell entries win over a parent's that offered a shell", async () => {
    const child = map({ read_file: "allow", shell: "ask", git: "allow", other: "deny" });
    const alone = await handedToClaude(child);
    expect(alone.shell["command"]).toBe("allow");
    // The child's map runs `git status`; the parent's `shell: "deny"` would have refused it.
    const parent = map({ shell: "deny", "npm test": "allow" });
    expect((await handedToClaude(child, { parent })).shell).toEqual(alone.shell);
    // And codex follows the CHILD's shell: its lines judged by the child's map at the bridge, and its
    // writing sandbox opened by the child keeping codex's own shell.
    const keeps = map({ read_file: "allow", shell: { mode: "ask", implementation: "native" }, other: "deny" });
    for (const via of ["route", "function"] as const) {
      expect((await handedToCodex(child, { parent, via })).shell).toEqual((await handedToCodex(child, { via })).shell);
      expect((await handedToCodex(keeps, { parent, via })).sandbox).toBe("workspace-write");
    }
  });
});

/**
 * Codex is served the tools its permission set holds over its MCP bridge, and — having no permission callback
 * — every call is put to the gate AT the bridge, before the tool runs. Measured through upstream's
 * real codex transport (its refusals, argv and bridge), with a double for the binary and the listener.
 */
describe("handedToCodex — a held tool reaches codex through the MCP bridge, and is gated there", () => {
  it.each(["route", "function"] as const)("%s: serves what the map holds, points codex at the bridge, and the ENTRY decides each call", async (via) => {
    const handed = await handedToCodex(map({ read_file: "allow", write_file: "ask", edit: "deny", shell: "ask", git: "allow", other: "deny" }), { via });
    // Held and not refused ⇒ served; `edit: "deny"` is not a way in, so it is not served at all.
    // (`show_artifact` is granted to prompt states only, so a function call is not served it.)
    expect(handed.served).toEqual(via === "route" ? ["read_file", "shell", "show_artifact", "write_file"] : ["read_file", "shell", "write_file"]);
    // Codex approves our tools on its side and waits for the bridge's handshake — the gate is ours.
    expect(handed.bridge).toContain('mcp_servers.dai={url="<url>",required=true');
    expect(handed.bridge).toContain('"write_file"={approval_mode="approve"}');
    // What decides a call is the permission set's entry, through the gate at the bridge — `ask` reaches a person.
    expect(handed.tools).toMatchObject({ read_file: "allow", write_file: "ask" });
    // A shell line is taken apart and each part judged by the map, as claude's is: the program is named,
    // `cat` is `read_file`, `rm` is `write_file` (ask), and `./build.sh` is `script`, which — with no
    // `script` line — is the shell's, then `other`'s (decision 0023 §3.4): the shell's `ask`.
    expect(handed.shell).toEqual({ command: "allow", read: "allow", write: "ask", script: "ask" });
    // Ours do the writing, under the gate: codex's own writers stay shut in the read-only sandbox.
    expect(handed.sandbox).toBe("read-only");
  });

  it("decides a served tool exactly as claude's callback decides it", async () => {
    const decl = { read_file: "allow", grep: "ask", write_file: "deny", shell: "ask", git: "allow", other: "deny" };
    const claude = await handedToClaude(map(decl));
    const codex = await handedToCodex(map(decl));
    for (const name of codex.served.filter((served) => served !== "shell")) expect(codex.tools[name], name).toBe(claude.tools[name]!.decision);
    expect(codex.shell).toEqual(claude.shell);
  });
});

describe("handedToCodex — codex's sandbox opens only for a writer of its own the permission set keeps", () => {
  it.each(["route", "function"] as const)("%s: read-only unless an entry keeps codex's own shell or apply_patch; a state that declares none keeps the configured sandbox", async (via) => {
    expect((await handedToCodex(map({ other: "deny" }), { via })).sandbox).toBe("read-only");
    expect((await handedToCodex(map({ shell: "deny", other: "deny" }), { via })).sandbox).toBe("read-only");
    expect((await handedToCodex(map({ shell: "deny", "git status": "allow" }), { via })).sandbox).toBe("read-only");
    // Ours holds the shell: codex writes through it, under the gate, and its own stays shut.
    expect((await handedToCodex(map({ shell: "ask" }), { via })).sandbox).toBe("read-only");
    // The entry keeps codex's own: the sandbox is how it is kept, and ours is not served beside it.
    const native = await handedToCodex(map({ shell: { mode: "ask", implementation: "native" } }), { via });
    expect(native.sandbox).toBe("workspace-write");
    expect(native.served).not.toContain("shell");
    expect((await handedToCodex(map({ edit: { mode: "allow", implementation: "native" } }), { via })).sandbox).toBe("workspace-write");
    // A `deny` beside `native` keeps nothing.
    expect((await handedToCodex(map({ shell: { mode: "deny", implementation: "native" } }), { via })).sandbox).toBe("read-only");
    expect((await handedToCodex({}, { via })).sandbox).toBe("workspace-write");
  });
});

/**
 * A claude agent reached as a FUNCTION is wrapped by the route's own wrapper (upstream `wrapExecutor`),
 * so what an entry chose reaches it exactly as it reaches the route — `implementation: "native"`
 * included, which a function call used to have nowhere to write.
 */
describe("handedToClaude — a function call is handed exactly what the route is", () => {
  // `show_artifact` is granted to every PROMPT state (`grantAlwaysGrantedTools`) and to no function state, so
  // the route serves it and the function does not; that is the engine's grant, not the wrapper's, and
  // it is left out of the comparison (tool-policy's failure rows name it). So is claude's question tool:
  // the route probe declares an output, and upstream withholds `AskUserQuestion` from a structured-output
  // call, where the function's answer is text.
  const sansArtifact = (handed: Awaited<ReturnType<typeof handedToClaude>>) => ({
    ...handed,
    served: handed.served.filter((name) => name !== "show_artifact"),
    preApproved: handed.preApproved.filter((name) => name !== "show_artifact"),
    removed: handed.removed.filter((name) => name !== "AskUserQuestion"),
    tools: Object.fromEntries(Object.entries(handed.tools).filter(([name]) => name !== "show_artifact")),
  });
  const cases: Record<string, Record<string, unknown>> = {
    native: { read_file: "allow", grep: { mode: "ask", implementation: "native" }, other: "deny" },
    "native beside deny": { read_file: "allow", grep: { mode: "deny", implementation: "native" }, other: "deny" },
    "written other": { read_file: "allow", other: "ask" },
    "a shell by the map": { read_file: "allow", shell: "deny", "git status": "allow", other: "deny" },
    "holds nothing": { other: "ask" },
  };
  it.each(Object.keys(cases))("%s", async (name) => {
    const environment = map(cases[name]!);
    expect(sansArtifact(await handedToClaude(environment, { via: "function" }))).toEqual(sansArtifact(await handedToClaude(environment)));
  });

  it("keeps a `native` built-in as a FUNCTION: ours not served, the native under an ask rule, the entry deciding", async () => {
    const handed = await handedToClaude(map(cases["native"]!), { via: "function" });
    expect(handed.served).toEqual(["read_file"]);
    expect(handed.askRules).toEqual(["Grep"]);
    expect(handed.tools["grep"]).toEqual({ reachable: true, via: ["Grep"], decision: "ask" });
  });

  it("hands a state that declares no permission set on untouched, as the route does", async () => {
    expect(sansArtifact(await handedToClaude({}, { via: "function" }))).toEqual(sansArtifact(await handedToClaude({})));
  });
});

/**
 * A child that writes a permission set has written the whole statement of what it holds and whose code serves
 * it (decision 0007 §1). Lowering writes `implementations` on every map, empty where it chose none, so
 * the engine's per-key merge of `permissions` replaces a parent's choice instead of carrying it down.
 */
describe("a child's map does not inherit its parent's implementation choices", () => {
  const parent = map({ read_file: "allow", grep: { mode: "ask", implementation: "native" }, other: "deny" });
  const child = map({ read_file: "allow", grep: "ask", other: "deny" });

  it.each(["route", "function"] as const)("%s: the child's `grep` is OURS — the parent's `native` does not keep claude's Grep", async (via) => {
    const under = await handedToClaude(child, { parent, via });
    expect(under.served).toContain("grep");
    expect(under.removed).toContain("Grep");
    expect(under.askRules).toEqual([]);
    expect(under).toEqual(await handedToClaude(child, { via }));
  });

  it("codex likewise: the child's shell is ours, served, and codex's own stays shut", async () => {
    const keepsShell = map({ shell: { mode: "ask", implementation: "native" }, other: "deny" });
    const oursShell = map({ shell: "ask", other: "deny" });
    const under = await handedToCodex(oursShell, { parent: keepsShell });
    expect(under.served).toContain("shell");
    expect(under.sandbox).toBe("read-only");
  });
});
