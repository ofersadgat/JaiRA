/**
 * The `generic-cli` agent runtime (DESIGN §8.1, §16), as JaiRA runs it.
 *
 * How a prompt reaches a binary that knows nothing about Claude's protocol, and what such a binary
 * refuses, is `@declarative-ai/agents-cli`'s and is tested there (`genericCli.test.ts`). What is pinned
 * here is JaiRA's part: where the binary runs (a WSL project's distro, its paths and variables made to
 * reach it there), the tools every state is granted, and the registration — that it declares
 * `policyEnforcement: "none"`, so §8.2's gate refuses it under a policy that can escalate, unless it is
 * bridged and held to a permission set.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { JairaGenericCliAgent } from "@jaira/shared";
import type { InjectedTool } from "@declarative-ai/agents-api";
import type { McpBridgeSpec, SpawnProcess, StartMcpBridge } from "@declarative-ai/agents-cli";
import { lowerStatePermissionSets } from "@jaira/shared";
import { loadBundle } from "@declarative-ai/hw";
import { gateCapabilities } from "../src/agents";
import { AGENT_GENERIC_CLI, GENERIC_BRIDGED_CAPS, GENERIC_CLI_CAPS, createGenericCliQuery, registerGenericAgents } from "../src/genericAgent";
import { agentPromptRoutes } from "../src/modelRoutes";
import { buildPromptExecutor, executeWorkflow, newRegistry } from "../src/wiring";

interface Call {
  command: string;
  args: string[];
  /** What the run set over the environment it inherits — undefined when it set nothing. */
  env?: Record<string, string>;
  cwd?: string;
  stdin?: string;
}

/** A spawn that records the invocation and answers as a binary that printed `stdout` and exited 0. */
function fakeSpawn(stdout = "the agent's answer\n", onSpawn?: (call: Call) => void): { spawn: SpawnProcess; calls: Call[] } {
  const calls: Call[] = [];
  const spawn: SpawnProcess = (argv, opts) => {
    const [command, ...args] = argv;
    const env = opts.env !== undefined ? Object.fromEntries(Object.entries(opts.env).filter(([name, value]) => value !== undefined && process.env[name] !== value)) as Record<string, string> : undefined;
    const call: Call = { command: command!, args, ...(env !== undefined ? { env } : {}), ...(opts.cwd !== undefined ? { cwd: opts.cwd } : {}), ...(opts.stdin !== undefined ? { stdin: opts.stdin } : {}) };
    calls.push(call);
    onSpawn?.(call);
    return {
      lines: (async function* () {
        for (const line of stdout.split("\n")) yield line;
      })(),
      kill: () => undefined,
      exit: Promise.resolve(0),
    };
  };
  return { spawn, calls };
}

async function collect(iterable: AsyncIterable<unknown>): Promise<unknown[]> {
  const out: unknown[] = [];
  for await (const item of iterable) out.push(item);
  return out;
}

const spec = (extra: Partial<JairaGenericCliAgent> = {}): JairaGenericCliAgent => ({ command: "opencode", ...extra });

describe("where a generic CLI runs", () => {
  it("runs in the task's workspace, translated for a WSL project", async () => {
    const { spawn, calls } = fakeSpawn();
    const query = createGenericCliQuery(spec(), { spawn, execEnv: { wsl: "Ubuntu" } });
    const messages = await collect(query({ prompt: "go", cwd: "C:\\work\\repo" }));
    // The agent runs inside the distro, so it needs the distro's view of the path.
    expect(calls[0]!.cwd).toBe("/mnt/c/work/repo");
    expect(calls[0]!.args).toEqual(["--", "go"]);
    expect(messages).toEqual([{ type: "result", result: { text: "the agent's answer" } }]);
  });

  it("hands its key across into a WSL distro: each variable is listed in WSLENV, after what it lists already", async () => {
    const { spawn, calls } = fakeSpawn();
    const query = createGenericCliQuery(spec({ command: "gemini", credential: "GEMINI_API_KEY", env: { WSLENV: "USERPROFILE/p", NO_COLOR: "1" } }), {
      spawn,
      execEnv: { wsl: "Ubuntu" },
      secret: (name) => (name === "GEMINI_API_KEY" ? "k-123" : undefined),
    });
    await collect(query({ prompt: "go" }));
    expect(calls[0]!.env).toMatchObject({ GEMINI_API_KEY: "k-123", NO_COLOR: "1", WSLENV: "USERPROFILE/p:GEMINI_API_KEY/u:NO_COLOR/u" });
  });

  it("natively, sets only what the run adds", async () => {
    const { spawn, calls } = fakeSpawn();
    await collect(createGenericCliQuery(spec({ command: "gemini", credential: "GEMINI_API_KEY" }), { spawn, secret: () => "k-123" })({ prompt: "go" }));
    expect(calls[0]!.env).toEqual({ GEMINI_API_KEY: "k-123" });
    const plain = fakeSpawn();
    await collect(createGenericCliQuery(spec(), { spawn: plain.spawn })({ prompt: "go" }));
    expect(plain.calls[0]!.env).toBeUndefined();
  });

  it("reaches the binary through a model prefix too — the route a workflow's `gemini-cli/default` takes", async () => {
    const { spawn, calls } = fakeSpawn();
    const routes = agentPromptRoutes(
      { genericCli: [{ name: "gemini-cli", command: "gemini", args: ["-p", "{prompt}"], credential: "GEMINI_API_KEY" }] },
      { spawn, secret: (name) => (name === "GEMINI_API_KEY" ? "k-route" : undefined) },
    );
    const result = await executeWorkflow({
      bundle: loadBundle({ ask: { label: "Ask", operation: { kind: "prompt", prompt: "Say hi.", model: "gemini-cli/default" } } }, "ask"),
      inputs: {},
      registry: newRegistry(),
      prompt: buildPromptExecutor({ routes, tree: { kind: "agent", agent: "gemini-cli" } }),
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.command).toBe("gemini");
    expect(calls[0]!.env).toEqual({ GEMINI_API_KEY: "k-route" });
    expect(JSON.stringify(result)).not.toMatch(/no value was found/);
  });
});

/** A bridge that serves nothing, recording what it was asked to serve and whether it was closed. */
function fakeBridge(): { startBridge: StartMcpBridge; specs: McpBridgeSpec[]; closed: () => number } {
  const specs: McpBridgeSpec[] = [];
  let closed = 0;
  return {
    specs,
    closed: () => closed,
    startBridge: async (spec) => {
      specs.push(spec);
      return {
        url: "http://127.0.0.1:4321/secret-path/mcp",
        close: async () => {
          closed += 1;
        },
      };
    },
  };
}

const readTool: InjectedTool = { description: "read", inputSchema: { type: "object" }, run: async () => "read" };

/** opencode, pointed at the bridge by a config file it finds through a variable — the shape the shipped entry has. */
const bridged = (extra: Partial<JairaGenericCliAgent["mcp"]> = {}): JairaGenericCliAgent =>
  spec({
    args: ["run"],
    mcp: { env: { OPENCODE_CONFIG: "{mcpConfig}" }, config: { mcp: { dai: { type: "remote", url: "{mcpUrl}" } } }, configName: "opencode.json", builtinsOff: true, ...extra },
  });

describe("a generic CLI pointed at the tool bridge (`mcp`)", () => {
  it("writes the bridge's config as jaira-mcp.json when the registration names no file", async () => {
    let seen: unknown;
    const { spawn, calls } = fakeSpawn(undefined, (call) => {
      seen = JSON.parse(readFileSync(call.env!["MCP_FILE"]!, "utf8"));
    });
    const { startBridge } = fakeBridge();
    await collect(createGenericCliQuery(spec({ mcp: { env: { MCP_FILE: "{mcpConfig}" }, config: { url: "{mcpUrl}" }, builtinsOff: true } }), { spawn, startBridge })({ prompt: "go" }));
    expect(calls[0]!.env!["MCP_FILE"]).toMatch(/jaira-mcp\.json$/);
    expect(seen).toEqual({ url: "http://127.0.0.1:4321/secret-path/mcp" });
  });

  it("names the file as the distro sees it for a WSL project", async () => {
    const { spawn, calls } = fakeSpawn();
    const { startBridge } = fakeBridge();
    await collect(createGenericCliQuery(bridged(), { spawn, startBridge, execEnv: { wsl: "Ubuntu" } })({ prompt: "go" }));
    if (process.platform === "win32") expect(calls[0]!.env!["OPENCODE_CONFIG"]).toMatch(/^\/mnt\/[a-z]\/.*opencode\.json$/);
    expect(calls[0]!.env!["WSLENV"]).toContain("OPENCODE_CONFIG/u");
  });
});

describe("a tool every state is granted, on a binary that cannot be served it", () => {
  const artifact: InjectedTool = { description: "show", inputSchema: { type: "object" }, run: async () => "shown" };

  it("is left out of a plain run rather than refusing it — the engine grants it to every state", async () => {
    const { spawn, calls } = fakeSpawn();
    const messages = await collect(createGenericCliQuery(spec(), { spawn })({ prompt: "go", mcpTools: { show_artifact: artifact }, allowedTools: ["show_artifact"] }));
    expect(calls).toHaveLength(1);
    expect(messages).toEqual([{ type: "result", result: { text: "the agent's answer" } }]);
  });

  it("does not excuse a tool the state declared itself", async () => {
    const { spawn, calls } = fakeSpawn();
    const messages = (await collect(createGenericCliQuery(spec(), { spawn })({ prompt: "go", mcpTools: { show_artifact: artifact, read_file: readTool } }))) as Array<{ error?: string }>;
    expect(calls).toHaveLength(0);
    expect(messages[0]!.error).toMatch(/\[read_file\]/);
  });
});

describe("registerGenericAgents", () => {
  it("registers nothing when the project configured nothing", () => {
    const registry = newRegistry();
    registerGenericAgents(registry);
    // A state naming `generic-cli` then fails as an unregistered function — honest —
    // rather than silently running some default binary.
    expect(registry.functions.has(AGENT_GENERIC_CLI)).toBe(false);
  });

  it("registers each configured agent under its name", () => {
    const registry = newRegistry();
    registerGenericAgents(registry, {
      spawn: fakeSpawn().spawn,
      agents: [{ command: "opencode" }, { name: "codex", command: "codex" }],
    });
    expect(registry.functions.has(AGENT_GENERIC_CLI)).toBe(true);
    expect(registry.functions.has("codex")).toBe(true);
  });

  it("declares that it enforces no policy, so §8.2 refuses it under an escalating policy", () => {
    // The honest declaration is the whole point: nothing JaiRA does can gate the
    // commands a generic binary runs, so claiming `callback` or `config` would let a
    // state run unguarded while the engine skipped its own wrapping.
    expect(GENERIC_CLI_CAPS.policyEnforcement).toBe("none");
    expect(GENERIC_CLI_CAPS.interactive).toBe(false);

    const registry = newRegistry();
    registerGenericAgents(registry, { spawn: fakeSpawn().spawn, agents: [{ command: "opencode" }] });
    const issues = gateCapabilities(registry, { build: { operation: { kind: "function", functionRef: AGENT_GENERIC_CLI } } }, { policyNeedsApproval: true });
    expect(issues).toHaveLength(1);
    expect(issues[0]!.message).toMatch(/enforces no policy/);

    // With a policy that never escalates, the same state is allowed.
    expect(gateCapabilities(registry, { build: { operation: { kind: "function", functionRef: AGENT_GENERIC_CLI } } }, { policyNeedsApproval: false })).toEqual([]);
  });
});

describe("a generic CLI with its own tools off, reached as a function", () => {
  it("declares `config`, so §8.2 lets it run under a policy that can ask", () => {
    expect(GENERIC_BRIDGED_CAPS.policyEnforcement).toBe("config");
    const registry = newRegistry();
    registerGenericAgents(registry, { spawn: fakeSpawn().spawn, agents: [bridged()] });
    expect(gateCapabilities(registry, { build: { operation: { kind: "function", functionRef: AGENT_GENERIC_CLI } } }, { policyNeedsApproval: true })).toEqual([]);
  });

  it("runs a permission set that refuses things, serving what it holds over the bridge — gated there", async () => {
    const { spawn, calls } = fakeSpawn();
    const { startBridge, specs } = fakeBridge();
    const registry = newRegistry();
    const ran: string[] = [];
    for (const name of ["read_file", "edit", "write_file", "shell"]) {
      registry.tools.set(name, { description: name, inputSchema: { type: "object" }, readOnly: name === "read_file", run: async () => (ran.push(name), "ok") });
    }
    registerGenericAgents(registry, { spawn, startBridge, agents: [{ ...bridged(), name: "opencode" }] });
    const lowered = lowerStatePermissionSets(
      "delegate",
      { label: "Delegate", outputs: {}, operation: { kind: "function", function: "opencode", args: { prompt: "go" } }, environment: { tools: { read_file: "allow", write_file: "ask", other: "deny" } } },
      () => {
        throw new Error("no reference expected");
      },
    );
    const result = await executeWorkflow({
      bundle: loadBundle({ delegate: lowered.def }, "delegate"),
      inputs: {},
      registry,
      prompt: buildPromptExecutor({ routes: agentPromptRoutes({}, {}), tree: { kind: "agent", agent: "claude-cli" } }),
      approve: () => ({ decision: "deny", scope: "once" }),
    });
    expect(JSON.stringify(result)).not.toMatch(/enforces nothing/);
    expect(calls).toHaveLength(1);
    const tools = specs[0]!.tools!;
    expect(Object.keys(tools).sort()).toEqual(["read_file", "write_file"]);
    // An `allow` runs; an `ask` goes to the approver, who said no.
    expect(await tools["read_file"]!.run({ path: "a" })).toBe("ok");
    expect(await tools["write_file"]!.run({ path: "a", content: "x" })).toMatchObject({ denied: true });
    expect(ran).toEqual(["read_file"]);
  });
});

describe("a bridged registration, on a call no permission set holds", () => {
  const states = (operation: Record<string, unknown>) => ({ a: { label: "a", outputs: {}, operation } });

  it("runs the binary as it always ran, with its own tools: no bridge, nothing turned off", async () => {
    const { spawn, calls } = fakeSpawn();
    const { startBridge, specs } = fakeBridge();
    const routes = agentPromptRoutes({ genericCli: [{ ...bridged(), name: "opencode" }] }, { spawn, startBridge });
    await executeWorkflow({
      bundle: loadBundle(states({ kind: "prompt", prompt: "go", model: "opencode/default" }), "a"),
      inputs: {},
      registry: newRegistry(),
      prompt: buildPromptExecutor({ routes, tree: { kind: "agent", agent: "opencode" } }),
    });
    expect(specs).toHaveLength(0);
    expect(calls[0]!.args).toEqual(["run", "--", "go"]);
    expect(calls[0]!.env).toBeUndefined();
  });

  it("as a function, is refused where the policy would not let an unchecked shell run — what §8.2's check stood for", async () => {
    const { spawn, calls } = fakeSpawn();
    const registry = newRegistry();
    registerGenericAgents(registry, { spawn, startBridge: fakeBridge().startBridge, agents: [{ ...bridged(), name: "opencode" }] });
    const run = (approve?: () => { decision: "allow"; scope: "once" }) =>
      executeWorkflow({
        bundle: loadBundle(states({ kind: "function", function: "opencode", args: { prompt: "go" } }), "a"),
        inputs: {},
        registry,
        prompt: buildPromptExecutor({ routes: agentPromptRoutes({}, {}), tree: { kind: "agent", agent: "claude-cli" } }),
        ...(approve !== undefined ? { approve } : {}),
      });
    expect(JSON.stringify(await run(() => ({ decision: "allow", scope: "once" })))).toMatch(/declares no permission set.*its own shell/);
    expect(calls).toHaveLength(0);
    // With no gate at all (`jaira run` with no approver) there is no policy to keep, and it runs as it always did.
    await run();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.env).toBeUndefined();
  });
});
