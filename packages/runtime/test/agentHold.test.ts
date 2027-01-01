/**
 * With the sandbox on, no agent keeps a way of its own to run code (decision 0036) — through the real wiring,
 * as `agentPermissionSet.test.ts` drives it: only the binary is stood in for.
 */
import { describe, expect, it } from "vitest";
import { loadBundle } from "@declarative-ai/hw";
import type { AgentQuery, AgentQueryOptions } from "@declarative-ai/agents-api";
import type { SpawnProcess, StartMcpBridge } from "@declarative-ai/agents-cli";
import type { Tool } from "@declarative-ai/exec";
import { lowerStatePermissionSets } from "@jaira/shared";
import type { AgentHold } from "../src/agentHold";
import { registerAgentRuntimes } from "../src/agents";
import { registerGenericAgents } from "../src/genericAgent";
import { agentPromptRoutes } from "../src/modelRoutes";
import { buildPromptExecutor, executeWorkflow, newRegistry } from "../src/wiring";

const GENERIC = { command: "other-agent", name: "other", promptVia: "argv" } as never;
const NATIVE_SHELL = { tools: { shell: { mode: "allow", implementation: "native" }, read_file: "allow", other: "deny" } };
const OUR_SHELL = { tools: { shell: "allow", read_file: "allow", other: "deny" } };

interface Started {
  query?: AgentQueryOptions;
  argv?: string[];
  served: string[];
  failure?: string;
}

/** One prompt state on `agent`, reached by its route or as a function, with the sandbox on or off. */
async function started(agent: string, environment: Record<string, unknown>, on = true, via: "route" | "function" = "route"): Promise<Started> {
  const out: Started = { served: [] };
  const query: AgentQuery = async function* (opts) {
    out.query = opts;
    out.served = Object.keys(opts.mcpTools ?? {}).sort();
    yield { type: "result", result: { text: "Done.", structured: { report: "ok" } } };
  };
  const spawn: SpawnProcess = (argv) => {
    out.argv = argv;
    const said = via === "function" ? "Done." : '{"report":"ok"}';
    return {
      lines: (async function* () {
        yield JSON.stringify({ type: "thread.started", thread_id: "t" });
        yield JSON.stringify({ type: "item.completed", item: { id: "i", type: "agent_message", text: said } });
      })(),
      kill: () => undefined,
      exit: Promise.resolve(0),
    } as never;
  };
  const startBridge: StartMcpBridge = async (spec) => {
    out.served = Object.keys(spec.tools ?? {}).sort();
    return { url: "http://127.0.0.1:1/x", close: async () => undefined };
  };
  const registry = newRegistry();
  for (const name of ["read_file", "glob", "grep", "edit", "write_file", "shell"]) {
    registry.tools.set(name, { description: name, inputSchema: { type: "object" }, readOnly: false, run: async () => "ok" } as Tool);
  }
  const hold: AgentHold = { on: () => on, tool: (name) => registry.tools.get(name) };
  const seam = agent === "codex-cli" ? { spawn, startBridge } : { query };
  registerAgentRuntimes(registry, { ...seam, hold });
  registerGenericAgents(registry, { agents: [GENERIC], hold, spawn } as never);
  const { def } = lowerStatePermissionSets(
    "s",
    {
      outputs: via === "function" ? {} : { report: { kind: "text", schema: { type: "string" } } },
      operation: via === "function" ? { kind: "function", function: agent, args: { prompt: "go" } } : { kind: "prompt", prompt: "go", model: `${agent}/default` },
      environment,
    },
    () => {
      throw new Error("no reference expected");
    },
  );
  const result = await executeWorkflow({
    bundle: loadBundle({ s: def }, "s"),
    inputs: {},
    registry,
    prompt: buildPromptExecutor({ routes: agentPromptRoutes({ genericCli: [GENERIC] } as never, { ...seam, hold }), tree: { kind: "agent", agent } as never }),
    approve: () => ({ decision: "deny", scope: "once" }),
  });
  // A route that will not start fails the run; a function answers with its error.
  const failure = /"reason":"([^"]*sandbox[^"]*)"/.exec(JSON.stringify(result))?.[1];
  return failure === undefined ? out : { ...out, failure };
}

describe.each(["route", "function"] as const)("with the sandbox on, reached by its %s", (via) => {
  it.each([
    ["a set that keeps claude's own shell", NATIVE_SHELL],
    ["a set that already has JaiRA's", OUR_SHELL],
    ["no set at all", {}],
  ])("claude is handed JaiRA's shell for its own: %s", async (_name, environment) => {
    const { query, served } = await started("claude-cli", environment, true, via);
    expect(query!.disallowedTools).toEqual(expect.arrayContaining(["Bash", "PowerShell", "Monitor"]));
    expect(served).toContain("shell");
  });

  it.each([
    ["a set that keeps codex's own shell", NATIVE_SHELL],
    ["a set that already has JaiRA's", OUR_SHELL],
    ["no set at all", {}],
  ])("codex has every way of its own to run code shut: %s", async (_name, environment) => {
    const { argv, served } = await started("codex-cli", environment, true, via);
    expect(argv).toEqual(expect.arrayContaining(['sandbox_mode="read-only"', "--ignore-user-config", "features.shell_tool=false", "features.plugins=false"]));
    expect(argv!.indexOf("--ignore-user-config")).toBeLessThan(argv!.indexOf("--"));
    expect(served).toContain("shell");
  });

  it("an agent JaiRA can tell nothing is refused, and says how to go on", async () => {
    const { argv, failure } = await started("other", {}, true, via);
    expect(argv).toBeUndefined();
    expect(failure).toContain("sandbox");
  });
});

it("a claude without a set keeps the rest of its own tools", async () => {
  const { query } = await started("claude-cli", {});
  for (const native of ["Read", "Edit", "Write", "Glob"]) expect(query!.disallowedTools).not.toContain(native);
});

it("with the sandbox off, each agent is started as it was", async () => {
  expect((await started("claude-cli", {}, false)).query!.disallowedTools ?? []).not.toContain("Bash");
  expect((await started("claude-cli", NATIVE_SHELL, false)).query!.disallowedTools).not.toContain("Bash");
  expect((await started("codex-cli", OUR_SHELL, false)).argv).not.toContain("--ignore-user-config");
});
