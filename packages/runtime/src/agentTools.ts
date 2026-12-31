/**
 * An agent gets its permission set and nothing else (decision 0007 §3).
 *
 * Three things live here, and they are one argument:
 *
 *  1. **What each agent executor DECLARES** about its own tools — {@link CLAUDE_TOOLS},
 *     {@link CODEX_TOOLS}, {@link GENERIC_CLI_TOOLS}. Which built-ins it has, which standard tool each
 *     one is, and for a transport with nothing finer, which coarse switch unlocks which subjects. This
 *     used to be a `natives: { claude: … }` column on the shared vocabulary; the standard list holds
 *     no agent's names now.
 *  2. **The plan** — {@link planAgentTools}: a permission set and a declaration in, and out comes what is
 *     injected, which natives are removed, which are kept and forced through the permission callback,
 *     and how each switch is set.
 *  3. **The wrapper** — {@link withAgentPermissionSet}: the plan, applied to ONE call on its way into an
 *     agent executor. It sits where the route is finally known, which is the only place the right
 *     declaration can be picked.
 *
 * ## The rule, per standard tool
 *
 *  - **Not in the permission set → the native is removed.** The deny list, or the switch left off.
 *  - **In it → OUR implementation is injected and displaces the native.** The default.
 *  - **In it as `implementation: "native"` → the built-in is kept and forced through the permission
 *    callback**, so the entry's mode still decides — asked about by its STANDARD name, which is the
 *    name the mode was written against.
 *  - **A native with no standard tool answers to `other`.** It is never removed for want of an entry.
 *    `other: "deny"` refuses it as configuration — a `deny` needs no person — and any other `other` is
 *    what the callback answers with.
 *  - **A sub-agent tool (`Agent`, `Task`) is `start_task`**, kept beside ours rather than displaced
 *    ({@link KEPT_BESIDE}): removed where the line refuses — a sub-agent would otherwise inherit tools
 *    this deny list never sees — and put to the callback otherwise.
 *
 * ## Where the permission set comes from
 *
 * A conversation turn KNOWS its permission set and hands it over on the services bundle
 * ({@link PERMISSION_SET_SERVICE}). A run does not build one: the engine resolves a state's `environment`
 * itself and hands an executor the tools it resolved (`ctx.tools`), a gate over the state's modes
 * (`ctx.gate`) and the RESOLVED block itself (`ctx.authored`, upstream since declarative-ai 3f5e5cc),
 * so the permission set is read back from those ({@link viewOfServices}) — the block for what was WRITTEN
 * (implementations, a written `other`, the shell's authored mode), the tools for what is held.
 *
 * ## A state that declares no permission set is handed on untouched
 *
 * The rule is a MAP's, and a state whose `environment` chain names no permission set has made no statement
 * about tools at all — which is not the statement "nothing": an empty map removes every built-in. So
 * such a call is passed through exactly as the engine built it, the agent keeping its own tools under
 * the gate. A run tells the two apart by the marks a lowered map leaves in its `permissions.tools`
 * (`PERMISSION_SET_MARKERS` in `@jaira/shared`), read off `ctx.authored`; a conversation turn that declares
 * nothing publishes no permission set and reads the same way.
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { claudeProjectsDir, encodeSessionCwd } from "@declarative-ai/agents-api";
import {
  finishedHandle,
  permanentFailure,
  type Executor,
  type ExecServices,
  type InlineFamily,
  type JsonValue,
  type Operation,
  type Tool,
} from "@declarative-ai/exec";
import { emptyWorkflowMetrics, type WorkflowMetrics } from "@declarative-ai/hw";
import { beforeEachCall, type ExecPolicy, type PermissionMode as GateMode, type ToolGate } from "@declarative-ai/permissions";
import {
  isFunctionMode,
  isLoweredPermissionSet,
  mcpModeOf,
  mcpServerSubject,
  nativeShellDialect,
  parseMcpSubject,
  nativesOfStandard,
  offeredTools,
  standardOfNative,
  TOOL_SPEC_BY_NAME,
  TOOL_SPECS,
  permissionSetOfEnvironment,
  unmappedNatives,
  type AgentToolDeclaration,
  type PermissionsDecl,
  type ToolImplementation,
  type PermissionSet,
  type PermissionSetMode,
  type McpLine,
  isMachineAddress,
} from "@jaira/shared";
import { noteCallDialect } from "./callDialect";
import { noteCallAgent } from "./callAgent";
import type { StackedExecutor } from "./executorStack";
import { mcpDeniedSubjects, noteMcpCall, type McpView } from "./mcpServers";
import { compileClaudePlaceRules, namedPlacesOf } from "./linePlaces";
import { withCallingAgent } from "./shellSessions";
import { noticeNativeBackground, type NativeBackgroundListener } from "./nativeBackground";
import { CLAUDE_RUNNERS, heldView, RUNNERS_ONLY, unholdable, withHeldTools, type AgentHold } from "./agentHold";

// --- what each executor declares ----------------------------------------------

/**
 * Claude Code — `claude-code` (the SDK) and `claude-cli` (the subprocess) drive the same agent.
 *
 * `MultiEdit` and `NotebookEdit` ARE `edit`: they replace text in a file that exists, and an agent
 * denied `Edit` and left `MultiEdit` has been denied nothing.
 *
 * `Bash` and `PowerShell` ARE `shell`: one runs a POSIX line (Git Bash, on Windows), the
 * other a PowerShell one, and each line is taken apart in its own language (`nativeShellDialect`).
 *
 * `Task`, `Agent` and `SlashCommand` have no standard tool: a sub-agent and a command file can each do
 * anything, which is exactly what `other` is for.
 *
 * `AskUserQuestion` is deliberately NOT declared. It is answered on its own seam before any gate is
 * consulted, and a state that must not write may still ask.
 */
export const CLAUDE_TOOLS: AgentToolDeclaration = {
  channel: "tools",
  natives: {
    Read: "read_file",
    Glob: "glob",
    Grep: "grep",
    Edit: "edit",
    MultiEdit: "edit",
    NotebookEdit: "edit",
    Write: "write_file",
    Bash: "shell",
    PowerShell: "shell",
    WebFetch: "web_fetch",
    WebSearch: "web_search",
    // Decision 0020: Claude Code's own `Artifact` publishes to claude.ai. The Design type's instructions
    // name it ("Call the `Artifact` tool"), so on a CLI signed in to claude.ai the model reaches for it
    // over ours and the canvas leaves the machine; held as ours — always, since it is always granted —
    // it is denied. Its companions (`ArtifactComments`, `ArtifactData`, `ArtifactCheck`) act only on an
    // artifact it published, so they have nothing to reach once it is gone.
    Artifact: "show_artifact",
    // Starting a subagent is starting a task: a task is an agent given a workflow (the person,
    // 2026-12-05: "starting an agent should be governed by the start task permission"). Kept BESIDE
    // ours rather than displaced by it — see {@link KEPT_BESIDE}.
    Task: "start_task",
    Agent: "start_task",
    SlashCommand: null,
  },
  // Its project folder, spelled as the agent spells it: memory, transcripts, the tool results it saved.
  // Not `~/.claude`, which holds the sign-in.
  workspace: (cwd) => join(claudeProjectsDir(), encodeSessionCwd(cwd)),
};

/**
 * Codex — `codex exec` has no per-tool deny list, no allow-list and no permission callback. What it
 * has is the sandbox, and an MCP bridge: the tools a permission set holds are served to it over the bridge
 * and every call is put to the gate there (upstream `AgentExecutor`, for a transport with no
 * callback), exactly as claude's callback puts them. So the declaration says which standard subjects
 * the WRITING sandbox unlocks, and the flag is derived from the permission set: `workspace-write` only where
 * the permission set KEEPS one of codex's own writers (its `shell` for `shell`, `apply_patch` for `edit`, held
 * with `implementation: "native"`), `read-only` otherwise — ours doing the writing, under the gate.
 *
 * Its natives cannot be removed one by one: shutting the sandbox is how they are displaced.
 */
export const CODEX_TOOLS: AgentToolDeclaration = {
  channel: "switches",
  natives: { shell: "shell", apply_patch: "edit" },
  switches: { "workspace-write": ["write_file", "edit", "shell"] },
  // Its transcripts, kept by date rather than by project (its memories are a database, not files). Not
  // `CODEX_HOME` itself, which holds `auth.json`.
  workspace: () => join(process.env["CODEX_HOME"] ?? join(homedir(), ".codex"), "sessions"),
};

/** The switch {@link CODEX_TOOLS} declares — the sandbox that lets codex change the workspace. */
export const CODEX_WRITE_SWITCH = "workspace-write";

/**
 * A generic CLI — a binary JaiRA knows nothing about and can tell nothing to. It declares no tools
 * and no channel, so a permission set that REFUSES anything cannot be held to and the call is refused.
 */
export const GENERIC_CLI_TOOLS: AgentToolDeclaration = { channel: "none", natives: {} };

/**
 * A generic CLI whose registration turns its own tools off and points it at the bridge
 * (`mcp.builtinsOff`). It declares no built-ins, so every tool the permission set holds is OURS, served
 * over the bridge and gated there per call — codex with its sandbox shut, and no switch to open it.
 */
export const GENERIC_BRIDGED_TOOLS: AgentToolDeclaration = { channel: "switches", natives: {}, switches: {} };

/** Every declaration, for the one question asked without knowing the route: what is this native? */
const ALL_DECLARATIONS: readonly AgentToolDeclaration[] = [CLAUDE_TOOLS, CODEX_TOOLS, GENERIC_CLI_TOOLS];

/** The standard tool a native name stands for under ANY declared agent, or `undefined`. */
export function standardOfAnyNative(native: string): string | undefined {
  for (const declaration of ALL_DECLARATIONS) {
    const standard = standardOfNative(declaration, native);
    if (typeof standard === "string") return standard;
  }
  return undefined;
}

/**
 * What a native name is under any declared agent: the standard tool it stands for, `null` for one
 * declared with none (`Task`, `Agent` — `other`), `undefined` for one no agent declares.
 */
export function declaredNative(native: string): string | null | undefined {
  let declared: null | undefined;
  for (const declaration of ALL_DECLARATIONS) {
    const standard = standardOfNative(declaration, native);
    if (typeof standard === "string") return standard;
    if (standard === null) declared = null;
  }
  return declared;
}

// --- the permission set, as a call sees it ---------------------------------------------

/**
 * A mode as the plan reads it: what a permission set line says — a word, or a FUNCTION — or, where the line
 * says nothing, what the gate resolves to (upstream's vocabulary, which still has `smart`).
 */
export type ViewMode = PermissionSetMode | GateMode;

/** One call's permission set, reduced to the questions the plan asks of it. */
export interface PermissionSetView {
  /** Whose code runs a standard tool the permission set HOLDS; `undefined` when it does not hold it. */
  held(standard: string): ToolImplementation | undefined;
  /** The mode a standard tool resolves to, where anything says. */
  modeOf(standard: string): ViewMode | undefined;
  /**
   * The line's PLACES other than `**` (decision 0023 §3), when it has any — what decides that codex is
   * served ours rather than kept to its own (a coarse switch cannot be told where), and what Claude's
   * own rules are compiled from for a kept built-in (§3.9).
   */
  placesOf(standard: string): Readonly<Record<string, PermissionSetMode>> | undefined;
  /** The mode a name with no standard tool resolves to — `other`, unless something named it. */
  otherFor(name: string): ViewMode | undefined;
  /**
   * Is `other` KNOWN to have been written, as against read off a gate that answers `ask` for want of
   * anything better? Only a written `ask` forces an unmapped native through the callback: forcing it
   * on a guess would put every sub-agent call of an unrestricted state in front of a person.
   */
  otherIsAuthored: boolean;
  /**
   * What answers for an MCP call — the tool's line, its server's, a written `other` — or `undefined`
   * when none is written and the gate answers as it would for any name nobody declared.
   */
  lineOf: McpView["lineOf"];
  /** Every MCP line the permission set holds (`mcp__figma__get_code`, `mcp__figma`), by subject. */
  lines: McpView["lines"];
}

/** Every MCP line a permission set holds, by subject. */
function mcpLinesOf(permissionSet: PermissionSet): Record<string, McpLine["mode"]> {
  const out: Record<string, McpLine["mode"]> = {};
  for (const [subject, entry] of Object.entries(permissionSet.entries)) if (entry.kind === "mcp" && entry.mode !== undefined) out[subject] = entry.mode;
  return out;
}

/** An entry's places other than `**`, when it has any. */
function placesOfEntry(entry: { places?: Record<string, PermissionSetMode> } | undefined): Readonly<Record<string, PermissionSetMode>> | undefined {
  return entry?.places !== undefined && Object.keys(entry.places).length > 0 ? entry.places : undefined;
}

/** Does every decision a line can give refuse — its own mode and every place? A line with places one of which lets something through does not. */
function refusedEverywhere(view: PermissionSetView, standard: string): boolean {
  const places = Object.values(view.placesOf(standard) ?? {});
  const mode = view.modeOf(standard);
  if (places.length === 0) return mode === "deny";
  return (mode === undefined || mode === "deny") && places.every((place) => place === "deny");
}

/**
 * Does the plan KEEP the agent's own implementation of a standard tool its line chose `native` for?
 * Not where it has none, and not on a transport of coarse SWITCHES (codex) when the line has places: a
 * switch cannot be told where, so a native kept there would act everywhere — ours is served instead,
 * and judged per call at the line's places (decision 0023 §3.9).
 */
function keepsNative(view: PermissionSetView, declaration: AgentToolDeclaration, standard: string): boolean {
  if (nativesOfStandard(declaration, standard).length === 0) return false;
  return !(declaration.channel === "switches" && view.placesOf(standard) !== undefined);
}

/** A permission set in hand — a conversation turn's. */
export function viewOfPermissionSet(permissionSet: PermissionSet): PermissionSetView {
  const offered = new Set(offeredTools(permissionSet));
  const entry = (name: string) => (Object.hasOwn(permissionSet.entries, name) ? permissionSet.entries[name] : undefined);
  return {
    held: (standard) => (offered.has(standard) ? (entry(standard)?.implementation ?? "app") : undefined),
    modeOf: (standard) => entry(standard)?.mode,
    placesOf: (standard) => placesOfEntry(entry(standard)),
    otherFor: () => permissionSet.other,
    otherIsAuthored: permissionSet.other !== undefined,
    lineOf: (subject) => mcpModeOf(permissionSet, subject),
    lines: () => mcpLinesOf(permissionSet),
  };
}

/**
 * The permission set of one call, as the plan reads it — the one a conversation turn published, else
 * the one read back off what the engine handed a run — or `undefined` for a state that declares none.
 */
export function permissionSetViewOf(ctx: ExecServices): PermissionSetView | undefined {
  const known = permissionSetOf(ctx);
  return known !== undefined ? viewOfPermissionSet(known) : viewOfServices(ctx);
}

/**
 * A permission set read back off what the ENGINE hands an executor — a run's — or `undefined` when the
 * state declared none (see the module header).
 *
 * `ctx.tools` is the state's resolved tool list, so membership is exact. `ctx.authored` is the
 * state's resolved block, so what was WRITTEN is exact: a map's marks, whose code serves a tool, a
 * written `other`, and the shell's authored mode (lowered as `ask`, carried in `subjects`) — read
 * through `permissionSetOfEnvironment`, the reader a conversation turn uses for the same block. `ctx.gate`
 * resolves a mode through that block, the run's ledger and the project baseline, and answers where
 * the block says nothing.
 */
export function viewOfServices(ctx: ExecServices): PermissionSetView | undefined {
  const authored = ctx.authored as PermissionsDecl | undefined;
  if (!isLoweredPermissionSet(authored)) return undefined;
  const held = new Set(Object.keys(ctx.tools ?? {}));
  const baseline = ctx.policy?.baseline?.tools;
  const gated = (name: string): GateMode | undefined =>
    ctx.gate?.modeOf({ name }) ?? (baseline !== undefined && Object.hasOwn(baseline, name) ? baseline[name] : undefined);
  const permissionSet = permissionSetOfEnvironment([...held], authored);
  const entry = (name: string) => (Object.hasOwn(permissionSet.entries, name) ? permissionSet.entries[name] : undefined);
  return {
    held: (standard) => (held.has(standard) ? (entry(standard)?.implementation ?? "app") : undefined),
    // A line with places but no `**` has no mode of its own; the gate's would be its LOOSEST, never its own.
    modeOf: (name) => entry(name)?.mode ?? (placesOfEntry(entry(name)) !== undefined ? undefined : gated(name)),
    placesOf: (name) => placesOfEntry(entry(name)),
    otherFor: (name) => permissionSet.other ?? gated(name),
    otherIsAuthored: permissionSet.other !== undefined,
    lineOf: (subject) => mcpModeOf(permissionSet, subject),
    lines: () => mcpLinesOf(permissionSet),
  };
}

// --- the plan -----------------------------------------------------------------

/** What an agent should be handed, once a permission set has met a declaration. */
export interface AgentToolPlan {
  /**
   * Standard tools to DECLARE, so ours are injected. This is `environment.tools`: membership of the
   * list is what selects our implementation, which is why the choice is a list and not a flag.
   */
  inject: string[];
  /** Natives an injected tool of ours DISPLACES — removed, or the model reaches for them instead. */
  displaced: string[];
  /**
   * Natives the agent KEEPS, forced to its permission callback so our gate still decides.
   *
   * Without the rule Claude Code's own policy auto-allows its read-only built-ins and never consults
   * the callback at all — "native" means the implementation, never the access.
   */
  askNatives: string[];
  /** Natives REMOVED: their standard tool is not in the permission set, or what answers for them is `deny`. */
  denyNatives: string[];
  /** Each declared switch, ON when the permission set holds one of its subjects un-denied. */
  switches: Record<string, boolean>;
}

/**
 * Resolve a permission set against one agent's declaration — see the module header for the rule.
 *
 * A tool marked `alwaysGranted` is held whether the permission set names it or not: its absence is an
 * omission, never a decision. It still answers to the gate. And one the permission set NAMES and refuses
 * at every place is not held at all: that is a decision, and the only one `alwaysGranted` leaves to the
 * author — so it is not handed over to be refused call by call, which on some servers is no small
 * thing (`llama-server` takes no structured answer beside a single tool).
 *
 * Takes a permission set or a {@link PermissionSetView}. The declaration defaults to claude's, which is what every
 * caller meant before there was more than one.
 */
export function planAgentTools(grant: PermissionSet | PermissionSetView, declaration: AgentToolDeclaration = CLAUDE_TOOLS): AgentToolPlan {
  const view: PermissionSetView = isView(grant) ? grant : viewOfPermissionSet(grant);
  const plan: AgentToolPlan = { inject: [], displaced: [], askNatives: [], denyNatives: [], switches: {} };
  const holds = (standard: string): ToolImplementation | undefined => {
    if (TOOL_SPEC_BY_NAME.get(standard)?.alwaysGranted !== true) return view.held(standard);
    return refusedEverywhere(view, standard) ? undefined : (view.held(standard) ?? "app");
  };
  const keptWriter = keepsOwnWriter(view, declaration, holds);

  for (const spec of TOOL_SPECS) {
    // Named and not yet served (`ToolSpec.unserved`): nothing to inject and no agent's built-in to
    // keep or remove, whatever the permission set says about it.
    if (spec.unserved === true) continue;
    const natives = nativesOfStandard(declaration, spec.name);
    const implementation = holds(spec.name);
    if (implementation === undefined) {
      // NOT IN THE PERMISSION_SET: removed.
      plan.denyNatives.push(...natives);
      continue;
    }
    // A tool we cannot serve has no `app` to choose, and one whose native must not run no `native`,
    // whatever the entry recorded.
    const choice = spec.nativeOnly === true ? "native" : spec.appOnly === true ? "app" : implementation;
    if (choice === "native" && (spec.nativeOnly === true ? natives.length > 0 : keepsNative(view, declaration, spec.name))) {
      // Kept — and a `deny` beside it, at every place, is still a deny, delivered as configuration.
      if (refusedEverywhere(view, spec.name)) plan.denyNatives.push(...natives);
      else plan.askNatives.push(...natives);
      continue;
    }
    plan.inject.push(spec.name);
    // A native that does a job ours does differently is kept beside ours, judged by the same line.
    if (KEPT_BESIDE.has(spec.name) && natives.length > 0) {
      if (refusedEverywhere(view, spec.name)) plan.denyNatives.push(...natives);
      else plan.askNatives.push(...natives);
      continue;
    }
    // The agent's own writers refuse a file its own reader has not read (Claude's Edit and Write:
    // "File has not been read yet"), so a reader displaced beside a writer kept would leave it able to
    // create files and never to change one (t-elvj5dhzoy, 2026-11-11, under `read-only-scratch`). Its
    // reader is kept with it — ours is served as well — and judged by the read line, at its places.
    if (spec.name === READ_STANDARD && keptWriter && natives.length > 0) {
      if (refusedEverywhere(view, spec.name)) plan.denyNatives.push(...natives);
      else plan.askNatives.push(...natives);
      continue;
    }
    plan.displaced.push(...natives);
  }

  for (const native of unmappedNatives(declaration)) {
    const mode = view.otherFor(native);
    if (mode === "deny") plan.denyNatives.push(native);
    // A written `ask`, or a written FUNCTION: either way the callback must be reached for the call to
    // be decided — the function runs there, before anybody is asked.
    else if (view.otherIsAuthored && (mode === "ask" || mode === "smart" || isFunctionMode(mode))) plan.askNatives.push(native);
  }

  // A switch is the coarse transport's only way to keep or remove its own writers, so it is ON exactly
  // when the plan KEEPS one of the natives it unlocks — a subject held with `implementation: "native"`
  // and not denied. A subject held with OUR implementation is served over the bridge and gated there,
  // which is what displacing the native means on a transport that cannot remove one tool alone: the
  // sandbox stays shut, so the agent's own writers cannot do the job the permission set gave to ours.
  const kept = new Set(plan.askNatives);
  for (const [name, subjects] of Object.entries(declaration.switches ?? {})) {
    plan.switches[name] = subjects.some((subject) => nativesOfStandard(declaration, subject).some((native) => kept.has(native)));
  }
  return plan;
}

/**
 * Standard tools whose natives are KEPT beside ours when ours is injected, rather than displaced:
 * `start_task`, whose natives are Claude's `Agent` and `Task`. Ours starts a task in a workflow; theirs
 * starts an agent inside the turn — the same permission (a task is an agent given a workflow), not the
 * same tool, so neither stands in for the other. Each call to theirs is put to the gate as `start_task`,
 * so the line's mode decides it; a line that refuses everywhere removes them.
 */
const KEPT_BESIDE: ReadonlySet<string> = new Set(["start_task"]);

/** The standard reader, kept beside a kept writer ({@link keepsOwnWriter}). */
const READ_STANDARD = "read_file";

/** The standard writers whose agent built-ins refuse a file their own reader has not read. */
const WRITER_STANDARDS = ["write_file", "edit"] as const;

/**
 * Does the plan keep one of the agent's OWN writers, un-refused? Then its own reader is kept too: a
 * Claude Edit or Write of a file that exists is refused unless Claude's own Read read it first, which
 * our `read_file` cannot stand in for. A coarse transport (codex) keeps no reader of its own to keep.
 */
function keepsOwnWriter(view: PermissionSetView, declaration: AgentToolDeclaration, holds: (standard: string) => ToolImplementation | undefined): boolean {
  if (declaration.channel !== "tools") return false;
  return WRITER_STANDARDS.some((standard) => holds(standard) === "native" && keepsNative(view, declaration, standard) && !refusedEverywhere(view, standard));
}

/** What a permission set REFUSES — the reason a transport that enforces nothing cannot run it. */
export function refusalsOf(view: PermissionSetView): string[] {
  // A line that refuses at any of its places refuses something, too.
  const denied = TOOL_SPECS.filter((spec) => view.modeOf(spec.name) === "deny" || Object.values(view.placesOf(spec.name) ?? {}).includes("deny")).map((spec) => spec.name);
  return view.otherFor("other") === "deny" ? [...denied, "other"] : denied;
}

function isView(grant: PermissionSet | PermissionSetView): grant is PermissionSetView {
  return typeof (grant as PermissionSetView).held === "function";
}

// --- the wrapper --------------------------------------------------------------

/**
 * The key a caller that KNOWS its permission set publishes it under, on the services bundle.
 *
 * A conversation turn builds its own services, so it can say exactly what the permission set is —
 * implementations included. A run cannot (see the module header) and leaves it absent.
 */
export const PERMISSION_SET_SERVICE = "jairaPermissionSet";

/** Publish a permission set on a services bundle — see {@link PERMISSION_SET_SERVICE}. */
export function withPermissionSetService<T extends object>(services: T, permissionSet: PermissionSet | undefined): T {
  return permissionSet === undefined ? services : ({ ...services, [PERMISSION_SET_SERVICE]: permissionSet } as T);
}

function permissionSetOf(ctx: ExecServices): PermissionSet | undefined {
  const value = (ctx as unknown as Record<string, unknown>)[PERMISSION_SET_SERVICE];
  return value !== null && typeof value === "object" ? (value as PermissionSet) : undefined;
}

export interface AgentPermissionSetOptions {
  /** What the transport is called in a refusal. */
  label: string;
  /** Which bag of `providerOptions` this agent reads — where an ask rule is written. */
  providerOptionsKey?: string;
  /**
   * For a `switches` transport: the executor to use for one setting of the switches, or `undefined`
   * to keep the one that was wrapped. This is how a flag that is fixed at construction is nonetheless
   * derived per call — there is one executor per setting, and the permission set picks.
   */
  switched?: (switches: Readonly<Record<string, boolean>>, view: PermissionSetView) => StackedExecutor | undefined;
  /**
   * Told each time the gate allows the agent's own shell (`Bash`, `PowerShell`) a `run_in_background`
   * start (decision 0032, ruling 6), so the engine can find what it started and keep it as the session's.
   */
  onNativeBackground?: NativeBackgroundListener;
  /** While the sandbox is on, the agent runs no code of its own (`agentHold.ts`). */
  hold?: AgentHold | undefined;
  /** For a `switches` transport: the executor with none of its own ways to run code, used while {@link hold} is on. */
  sealed?: StackedExecutor | undefined;
}

/**
 * Hold ONE agent executor to the permission set of each call it answers.
 *
 *  - `tools` (claude): the removed and displaced natives reach the agent as its deny list, through
 *    the channel the executor already reads (`ctx.policy.baseline` and `ctx.gate.modeOf`); the kept
 *    ones get an ask rule in the agent's own settings; and the gate the callback consults is asked
 *    about a native by its STANDARD name, so `Read` answers to the `read_file` entry.
 *  - `switches` (codex): the executor for this setting of the switches answers, handed the held tools
 *    of ours to serve over its bridge — every call gated there — less any whose entry kept codex's own.
 *  - `none` (a generic CLI): a permission set that refuses anything is refused, by name.
 *
 * The same wrapper holds a claude agent reached as a FUNCTION: upstream's function entry takes it as
 * `wrapExecutor` (see {@link agentFunctionWrapper}), so the two ways into one agent are one code path.
 */
export function withAgentPermissionSet<E extends Executor<ExecServices, any>>(
  declaration: AgentToolDeclaration,
  inner: E,
  options: AgentPermissionSetOptions,
): E {
  const executor = inner;
  return {
    capabilities: executor.capabilities,
    metrics: executor.metrics,
    ...(executor.capabilitiesFor !== undefined
      ? { capabilitiesFor: (op: Operation<InlineFamily>) => executor.capabilitiesFor!(op) }
      : {}),
    start: (op: Operation<InlineFamily>, outer: ExecServices) => {
      // Which agent the tools it is handed are called by (decision 0030): the shell tool runs each call
      // in the shell that agent is set to.
      const called = withCallingAgent(outer, options.label);
      if (op.kind !== "prompt") return executor.start(op, called);
      const known = permissionSetOf(called);
      const said = known !== undefined ? viewOfPermissionSet(known) : viewOfServices(called);
      const hold = options.hold?.on() === true ? options.hold : undefined;
      if (hold !== undefined && declaration.channel === "none") return finishedHandle(permanentFailure<WorkflowMetrics>(unholdable(options.label), emptyWorkflowMetrics()));
      const view = hold !== undefined && said !== undefined ? heldView(said, declaration) : said;
      const ctx = hold !== undefined ? withHeldTools(called, hold, declaration, view) : called;
      if (hold !== undefined && declaration.channel === "switches") {
        return (options.sealed ?? executor).start(op, switchedServices(ctx, declaration, [], view ?? NOTHING_SAID));
      }
      if (hold !== undefined && view === undefined) return executor.start(op, servicesUnder(ctx, RUNNERS_ONLY, CLAUDE_RUNNERS));
      // A state that declared no permission set is handed on exactly as the engine built it — see the
      // module header.
      if (view === undefined) return executor.start(op, declaration.channel === "tools" ? noticed(ctx, options.onNativeBackground) : ctx);
      const plan = planAgentTools(view, declaration);

      if (declaration.channel === "none") {
        const refused = refusalsOf(view);
        if (refused.length === 0) return executor.start(op, ctx);
        return finishedHandle(
          permanentFailure<WorkflowMetrics>(
            `${options.label}: this state's permission set refuses ${refused.map((name) => `'${name}'`).join(", ")}, and this transport ` +
              `enforces nothing — no deny list, no sandbox, no permission callback — so nothing could hold the agent to it. ` +
              `Run the state on claude-code, claude-cli or codex-cli, or drop the restriction`,
            emptyWorkflowMetrics(),
          ),
        );
      }

      if (declaration.channel === "switches") {
        return (options.switched?.(plan.switches, view) ?? executor).start(op, switchedServices(ctx, declaration, nativelyServed(view, declaration, ctx), view));
      }

      // An MCP tool the permission set refuses is on the deny list too, by the name the agent calls it —
      // and a server every line of which refuses, as the server (claude's rule `mcp__figma` covers
      // every tool of it): a `deny` needs no person.
      const servers = new Set(Object.keys(view.lines()).flatMap((subject) => parseMcpSubject(subject)?.server ?? []));
      const denied = [...new Set([...(hold !== undefined ? CLAUDE_RUNNERS : []), ...plan.displaced, ...plan.denyNatives, ...mcpDeniedSubjects(view, servers)])];
      // A kept built-in whose line has places is bounded up front by the agent's own rules too
      // (decision 0023 §3.9) — scoped only, under the bare ask that routes every other call to the gate.
      const root = (ctx as { workspace?: { root?: string } }).workspace?.root;
      const placed = compileClaudePlaceRules(keptPlaces(view, declaration, plan.askNatives), { ...(root !== undefined ? { root, named: namedPlacesOf(root, undefined, declaration) } : {}), declaration });
      return executor.start(
        withAgentRules(op, options.providerOptionsKey ?? "claudeCode", { ask: [...plan.askNatives, ...placed.ask], allow: placed.allow, deny: placed.deny }),
        noticed(servicesUnder(ctx, declaration, denied, nativelyServed(view, declaration, ctx), view.lineOf), options.onNativeBackground),
      );
    },
  } as unknown as E;
}

/**
 * `ctx` with its gate telling `listener` of each native background start it allows (decision 0032,
 * ruling 6) — outermost, so the gate is asked by the native's own name (`Bash`), which is how a native
 * is told from JaiRA's `shell`.
 */
function noticed(ctx: ExecServices, listener: NativeBackgroundListener | undefined): ExecServices {
  return listener === undefined || ctx.gate === undefined ? ctx : { ...ctx, gate: noticeNativeBackground(ctx.gate, listener) };
}

/**
 * The `wrapExecutor` a claude agent reached as a FUNCTION is registered with: the route's own wrapper,
 * {@link withAgentPermissionSet}, around the executor the function entry builds for each call. A function
 * call has no op of its own to write an ask rule into until the entry builds one, and this is the door
 * upstream opened at that moment — so `implementation: "native"`, the deny list and the translated
 * gate reach a function call exactly as they reach the route.
 */
export function agentFunctionWrapper(declaration: AgentToolDeclaration, label: string, onNativeBackground?: NativeBackgroundListener, hold?: AgentHold): <E extends Executor<ExecServices, any>>(executor: E) => E {
  return (executor) => withAgentPermissionSet(declaration, executor, { label, hold, ...(onNativeBackground !== undefined ? { onNativeBackground } : {}) });
}

/**
 * The services a `switches` transport (codex) is handed for a call held to a permission set: the tools of ours
 * it serves, less those whose entry kept codex's own, and a copy of the policy whose baseline names only
 * those served tools.
 *
 * The baseline is where the executor builds its up-front deny list from — every name in it the gate
 * answers `deny` — and codex has no deny list, so it refuses a run that carries one. Under a permission set the
 * names left in it are the policy's command-tool vocabulary (`shell`, `sh`, `powershell`, …) and any
 * standard tool the map does not hold, all answering to the map's `other`: none is a tool of ours codex
 * could be served, and codex's own writers are shut or kept by the SWITCH, which is where the permission set's
 * removals reach this transport.
 *
 * The gate still decides every call at the bridge by the whole map, asked about a configured MCP
 * server's tool the way claude's callback asks about it ({@link translatedGate}): by its own line, else
 * its server's (`mcp__figma`), else `other`, with the tool it really is left against the call's input.
 * Codex's bridge proxies those servers and puts each of their calls to this gate, so without it a tool
 * with no line of its own would answer to `other` where the same call on claude answers to its server.
 * Nothing else is translated: the bridge is crossed only by tools of ours, already under their standard
 * names, and by MCP tools — never by a native of codex's, which is why the declaration holds none.
 */
function switchedServices(ctx: ExecServices, agent: AgentToolDeclaration, withheldNames: readonly string[], view: PermissionSetView): ExecServices {
  const tools = ctx.tools === undefined ? undefined : madeBy(Object.fromEntries(Object.entries(ctx.tools).filter(([name]) => !withheldNames.includes(name))), agent);
  const baseline = ctx.policy?.baseline?.tools;
  const policy: ExecPolicy | undefined =
    ctx.policy === undefined || baseline === undefined
      ? ctx.policy
      : {
          ...ctx.policy,
          baseline: {
            ...ctx.policy.baseline,
            tools: Object.fromEntries(Object.entries(baseline).filter(([name]) => tools !== undefined && Object.hasOwn(tools, name))),
          },
        };
  const gate = ctx.gate === undefined ? undefined : translatedGate(ctx.gate, BRIDGE_ONLY, new Set(), view.lineOf, agent);
  return { ...ctx, ...(tools !== undefined ? { tools } : {}), ...(policy !== undefined ? { policy } : {}), ...(gate !== undefined ? { gate } : {}) };
}

/** A state that declared no set, where one must be read: every question is left to the gate. */
const NOTHING_SAID: PermissionSetView = viewOfPermissionSet({ entries: {} } as PermissionSet);

/** What crosses codex's bridge, as a declaration: no native of the agent's own (see {@link switchedServices}). */
const BRIDGE_ONLY: AgentToolDeclaration = { channel: "switches", natives: {} };

/**
 * The tools in `ctx.tools` whose entry chose the agent's OWN implementation — withheld from the
 * executor, so ours is not injected beside the built-in the plan keeps.
 *
 * A lowered map still LISTS such a tool (the engine resolves the list against the registry, and the
 * gate learns the tool from it), so the engine hands ours over; only the block says whose code was
 * chosen. A conversation turn never registers it in the first place.
 */
function nativelyServed(view: PermissionSetView, declaration: AgentToolDeclaration, ctx: ExecServices): string[] {
  return Object.keys(ctx.tools ?? {}).filter((name) => view.held(name) === "native" && keepsNative(view, declaration, name));
}

/** A registered agent function's `run`, in the shape `runtimeFunction` takes. */
export type AgentFunctionRun = (inputs: Record<string, unknown>, ctx: ExecServices) => Promise<unknown>;

/**
 * Hold an agent reached as a FUNCTION to the permission set of each call, for the channels whose holding
 * reads the call's INPUTS. A `tools` transport (claude) is not held here: its function entry is
 * registered with {@link agentFunctionWrapper}, the route's own wrapper, because what it needs — an ask
 * rule for a kept built-in — is written into the op the entry builds, which no wrapper of `run` sees.
 *
 *  - `switches` (codex): the adapter reads its sandbox off the call's own `permissionMode` input,
 *    and `plan` is nothing but `--sandbox read-only` there — so a permission set that leaves the writing
 *    switch OFF writes `permissionMode: "plan"` over whatever the call carried, as the route picks its
 *    read-only executor. A switch that is on leaves the call as it was: the configured sandbox. The
 *    tools of ours it holds are served over the bridge, gated there, less any whose entry kept codex's
 *    own — as the route serves them.
 *  - `none` (a generic CLI): a permission set that refuses anything is refused, by name, as the route does.
 *
 * A call whose state declared no permission set is handed on untouched, as {@link withAgentPermissionSet} hands one on.
 */
export function holdAgentFunction<R extends AgentFunctionRun>(declaration: AgentToolDeclaration, run: R, label: string, held: { hold?: AgentHold | undefined; sealed?: AgentFunctionRun | undefined } = {}): R {
  if (declaration.channel === "tools") {
    throw new Error(`${label}: a \`tools\` transport is held by its route's wrapper (agentFunctionWrapper), not by its run`);
  }
  return (async (inputs: Record<string, unknown>, ctx: ExecServices) => {
    const known = permissionSetOf(ctx);
    const view = known !== undefined ? viewOfPermissionSet(known) : viewOfServices(ctx);
    // With the sandbox on, as the route: none of its own ways to run code, or not at all (`agentHold.ts`).
    if (held.hold?.on() === true) {
      if (declaration.channel === "none") return { error: { classification: "permanent", reason: unholdable(label) }, metrics: emptyWorkflowMetrics() };
      const ours = view === undefined ? undefined : heldView(view, declaration);
      return (held.sealed ?? run)({ ...inputs, permissionMode: "plan" }, switchedServices(withHeldTools(ctx, held.hold, declaration, ours), declaration, [], ours ?? NOTHING_SAID));
    }
    if (view === undefined) return run(inputs, ctx);
    if (declaration.channel === "none") {
      const refused = refusalsOf(view);
      if (refused.length === 0) return run(inputs, ctx);
      return {
        error: {
          classification: "permanent",
          reason:
            `${label}: this state's permission set refuses ${refused.map((name) => `'${name}'`).join(", ")}, and this transport ` +
            `enforces nothing — no deny list, no sandbox, no permission callback — so nothing could hold the agent to it. ` +
            `Run the state on claude-code, claude-cli or codex-cli, or drop the restriction`,
        },
        metrics: emptyWorkflowMetrics(),
      };
    }
    const plan = planAgentTools(view, declaration);
    const shut = Object.values(plan.switches).some((on) => !on);
    return run(shut ? { ...inputs, permissionMode: "plan" } : inputs, switchedServices(ctx, declaration, nativelyServed(view, declaration, ctx), view));
  }) as R;
}

/**
 * The services an agent executor reads, with the plan's removals in them and the gate translated.
 *
 * The executor builds its deny list from the names in `ctx.policy.baseline.tools` that resolve to
 * `deny`, asking `ctx.gate.modeOf` first — so a native to remove is named in the baseline AND answered
 * `deny` by the gate. Both are copies: the run's policy and the engine's gate are untouched. `withheld`
 * names tools of ours taken out of the copy of `ctx.tools` the executor is handed.
 */
export function servicesUnder(
  ctx: ExecServices,
  declaration: AgentToolDeclaration,
  denied: readonly string[],
  withheld: readonly string[] = [],
  mcpLineOf?: McpView["lineOf"],
): ExecServices {
  const refused = new Set(denied);
  const tools = ctx.tools === undefined ? undefined : madeBy(Object.fromEntries(Object.entries(ctx.tools).filter(([name]) => !withheld.includes(name))), declaration);
  // Untouched when there is nothing to remove: a call with no policy keeps having none.
  const policy: ExecPolicy | undefined =
    denied.length === 0
      ? ctx.policy
      : {
          ...ctx.policy,
          baseline: {
            ...ctx.policy?.baseline,
            tools: { ...ctx.policy?.baseline?.tools, ...Object.fromEntries(denied.map((native) => [native, "deny" as GateMode])) },
          },
        };
  const gate = ctx.gate === undefined ? undefined : translatedGate(ctx.gate, declaration, refused, mcpLineOf);
  return { ...ctx, ...(policy !== undefined ? { policy } : {}), ...(gate !== undefined ? { gate } : {}), ...(tools !== undefined ? { tools } : {}) };
}

/**
 * Tools of ours handed to `agent`, each noting the agent against every call's input before it is
 * decided (`noteCallAgent`) — what `$AGENT_WORKSPACE` on a line resolves by. A tool already wrapped
 * with its permission stays wrapped (`beforeEachCall`), so a bridge that gates unwrapped tools does
 * not gate it twice.
 */
function madeBy(tools: Record<string, Tool>, agent: AgentToolDeclaration): Record<string, Tool> {
  return Object.fromEntries(Object.entries(tools).map(([name, tool]) => [name, beforeEachCall(tool, (input) => noteCallAgent(input, agent))]));
}

/**
 * A gate that is asked about a native by the name its MODE was written against.
 *
 * The agent's callback names `Read`; the entry is `read_file`. Asked as `Read`, the gate finds no
 * entry and answers `other` — so a kept native would answer to the wrong line of the map. A native
 * with no standard tool, and any name nothing declared, passes through and answers to `other`, which
 * is the rule.
 *
 * A tool of an MCP server (`mcp__figma__get_code`) is the same question for a GROUP: its own line
 * when the permission set holds one, else its SERVER's line (`mcp__figma`), which stands for every
 * tool of that server no line names, else `other` — so a tool with no line is asked about by its
 * server's name, the one its mode was written against. The tool it really is travels on the call's
 * input ({@link noteMcpCall}), where the narrowing and the approval find it: the person is asked about
 * `mcp__figma__get_code`, and "add to the permission set" writes that tool's line.
 */
function translatedGate(
  gate: ToolGate,
  declaration: AgentToolDeclaration,
  refused: ReadonlySet<string>,
  mcpLineOf?: McpView["lineOf"],
  agent: AgentToolDeclaration = declaration,
): ToolGate {
  const mcpName = (name: string): string | undefined => {
    const parsed = mcpLineOf !== undefined ? parseMcpSubject(name) : undefined;
    if (parsed?.tool === undefined) return undefined;
    const server = mcpServerSubject(parsed.server);
    return mcpLineOf!(name)?.line === server ? server : name;
  };
  const subject = <T extends { name: string; readOnly?: boolean }>(tool: T): { name: string; readOnly?: boolean } => {
    const grouped = mcpName(tool.name);
    if (grouped !== undefined) return grouped === tool.name ? tool : { name: grouped };
    const standard = standardOfNative(declaration, tool.name);
    // `readOnly` is a claim about the NATIVE; the standard tool's own is the gate's to know.
    return typeof standard === "string" ? { name: standard } : tool;
  };
  return {
    get profile() {
      return gate.profile;
    },
    modeOf: (tool) => (refused.has(tool.name) ? "deny" : gate.modeOf(subject(tool))),
    check: (tool, input) => {
      if (refused.has(tool.name)) {
        return Promise.resolve({ allow: false as const, reason: `tool '${tool.name}' is not in this state's permission set` });
      }
      const asked = subject(tool);
      // Whose call it is goes with it: `$AGENT_WORKSPACE` is that agent's folder.
      noteCallAgent(input, agent);
      if (mcpName(tool.name) !== undefined) {
        noteMcpCall(input, tool.name);
        return gate.check(asked, input);
      }
      // `Bash` and `PowerShell` are both asked about as `shell`: which shell reads the line goes with it.
      const dialect = nativeShellDialect(tool.name);
      if (dialect !== undefined) noteCallDialect(input, dialect);
      const handed = asked === tool ? input : standardInput(asked.name, input);
      // The agent's own tools know this machine alone (decision 0037): an address is a file name to them.
      if (asked !== tool) {
        const args = handed as Record<string, unknown>;
        const elsewhere = (TOOL_SPEC_BY_NAME.get(asked.name)?.pathArgs ?? []).map((arg) => args[arg]).find((value) => typeof value === "string" && isMachineAddress(value));
        if (elsewhere !== undefined) return Promise.resolve({ allow: false as const, reason: `your own '${tool.name}' cannot reach '${elsewhere as string}': use JaiRA's '${asked.name}', which can` });
      }
      noteCallAgent(handed, agent);
      return gate.check(asked, handed);
    },
  };
}

/**
 * A native's input, with the PLACE it names under the argument the standard tool calls it.
 *
 * A scope table and a line's places read `path`; Claude's `Read` says `file_path`. Without this a
 * kept native would be asked about under the right name and judged at no place at all.
 */
function standardInput<T>(standard: string, input: T): T {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return input;
  const bag = input as Record<string, unknown>;
  const place = bag["file_path"] ?? bag["notebook_path"];
  if (typeof place !== "string") return input;
  const wanted = (TOOL_SPEC_BY_NAME.get(standard)?.pathArgs ?? []).filter((arg) => bag[arg] === undefined);
  if (wanted.length === 0) return input;
  return { ...bag, ...Object.fromEntries(wanted.map((arg) => [arg, place])) } as T;
}

/**
 * The lines of the natives the plan KEEPS that have places, by standard tool — what Claude's own rules
 * are compiled from (`compileClaudePlaceRules`).
 */
function keptPlaces(view: PermissionSetView, declaration: AgentToolDeclaration, kept: readonly string[]): Record<string, Readonly<Record<string, PermissionSetMode>>> {
  const out: Record<string, Readonly<Record<string, PermissionSetMode>>> = {};
  for (const native of kept) {
    const standard = standardOfNative(declaration, native);
    if (typeof standard !== "string") continue;
    const places = view.placesOf(standard);
    if (places !== undefined) out[standard] = places;
  }
  return out;
}

/** Add rules to the agent's own settings — each list unioned with whatever the state already wrote. */
function withAgentRules(op: Operation<InlineFamily>, key: string, rules: { ask: readonly string[]; allow: readonly string[]; deny: readonly string[] }): Operation<InlineFamily> {
  if (op.kind !== "prompt" || (rules.ask.length === 0 && rules.allow.length === 0 && rules.deny.length === 0)) return op;
  const config = isObject(op.config) ? op.config : {};
  const providerOptions = isObject(config["providerOptions"]) ? config["providerOptions"] : {};
  const bag = isObject(providerOptions[key]) ? providerOptions[key] : {};
  const settings = isObject(bag["settings"]) ? bag["settings"] : {};
  const permissions = isObject(settings["permissions"]) ? settings["permissions"] : {};
  const merged: Record<string, JsonValue> = { ...permissions };
  for (const list of ["ask", "allow", "deny"] as const) {
    if (rules[list].length === 0) continue;
    const existing = Array.isArray(permissions[list]) ? (permissions[list] as JsonValue[]) : [];
    merged[list] = [...new Set([...existing, ...rules[list]])] as JsonValue;
  }
  return {
    ...op,
    config: {
      ...config,
      providerOptions: { ...providerOptions, [key]: { ...bag, settings: { ...settings, permissions: merged } } },
    } as JsonValue,
  };
}

function isObject(value: unknown): value is Record<string, JsonValue> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
