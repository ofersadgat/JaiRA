/**
 * No agent keeps a way of its own to run code while JaiRA's sandbox is on (decision 0036).
 *
 * The sandbox holds what JaiRA's own `shell` starts. An agent that kept its built-in shell — because its
 * permission set says `implementation: "native"`, or because no set was declared at all — would run the same
 * line with nothing holding it, and nobody told. So with the sandbox on, each agent is handed JaiRA's shell in
 * its place, and one whose shell cannot be taken away is refused.
 *
 * Read by `withAgentPermissionSet` and `holdAgentFunction`, for a route and a function alike, at each call: the
 * setting is as it stands when the agent starts.
 */
import type { ExecServices, Tool } from "@declarative-ai/exec";
import type { AgentToolDeclaration } from "@jaira/shared";
import type { PermissionSetView } from "./agentTools";

export interface AgentHold {
  /** Whether commands go in the sandbox now. */
  on(): boolean;
  /** JaiRA's own tool of that name, for an agent whose built-in is taken away. */
  tool(name: string): Tool | undefined;
}

/** Claude's own tools that start a program: `Monitor` runs a line and reports what it prints. */
export const CLAUDE_RUNNERS: readonly string[] = ["Bash", "PowerShell", "Monitor"];

/** The same as a declaration of nothing else, so a call with no permission set has only these answered for. */
export const RUNNERS_ONLY: AgentToolDeclaration = { channel: "tools", natives: { Bash: "shell", PowerShell: "shell" } };

/**
 * What closes codex's own ways to run code, added to its command line. Its read-only sandbox is not enough: it
 * keeps a script from writing and lets it read the whole disk. Turning `shell_tool` off is not either: codex
 * 0.178.0 then read a file through `node_repl`, an MCP server its desktop app writes into
 * `~/.codex/config.toml`, which is why that file is left unread — its own model and servers with it. A codex too
 * old to know one of these says so and does not start.
 */
export const CODEX_SEALED: readonly string[] = [
  "--ignore-user-config",
  ...["shell_tool", "unified_exec", "apps", "plugins", "browser_use", "computer_use", "in_app_browser", "hooks"].flatMap((feature) => ["-c", `features.${feature}=false`]),
];

/** What an agent that works only through JaiRA is handed where no permission set says: what it lost. */
const IN_PLACE: Readonly<Record<AgentToolDeclaration["channel"], readonly string[]>> = {
  tools: ["shell"],
  switches: ["shell", "read_file", "glob", "grep", "edit", "write_file"],
  none: [],
};

/**
 * The set with JaiRA's own code behind every line whose built-in could act outside the sandbox: claude's shell,
 * and for codex everything, since its writers go with its shell. Claude's other built-ins stay a choice — they run
 * no script, and each call is put to the gate.
 */
export function heldView(view: PermissionSetView, declaration: AgentToolDeclaration): PermissionSetView {
  const ours = (standard: string): boolean => declaration.channel !== "tools" || standard === "shell";
  return { ...view, held: (standard) => (view.held(standard) === "native" && ours(standard) ? "app" : view.held(standard)) };
}

/** `ctx` with JaiRA's tools where a built-in was taken away and nothing stands in for it yet. */
export function withHeldTools(ctx: ExecServices, hold: AgentHold, declaration: AgentToolDeclaration, view?: PermissionSetView): ExecServices {
  const wanted = view === undefined ? IN_PLACE[declaration.channel] : IN_PLACE.switches.filter((name) => view.held(name) === "app");
  const missing = wanted.flatMap((name) => {
    const tool = Object.hasOwn(ctx.tools ?? {}, name) ? undefined : hold.tool(name);
    return tool === undefined ? [] : [[name, tool] as const];
  });
  return missing.length === 0 ? ctx : { ...ctx, tools: { ...ctx.tools, ...Object.fromEntries(missing) } };
}

/** Why an agent JaiRA can tell nothing is not started. */
export const unholdable = (label: string): string =>
  `${label}: JaiRA is set to run commands in a sandbox, and this agent runs its own, which JaiRA can neither take away nor hold. ` +
  `Run it on claude-code, claude-cli or codex-cli, register it with \`mcp.builtinsOff\`, or turn the sandbox off in Settings > Tools`;
