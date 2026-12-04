/**
 * Project config — `.jaira/settings.json` (DESIGN §3).
 *
 * Since the declarative-ai ops redesign a state names its model directly in
 * `operation.config.model`, so the old `providers` map (name → llm-call config,
 * bound through the removed `llmCallBinding`) is gone. What remains project-level
 * is the DEFAULT model a state inherits when it names none, plus the artifact
 * root. Exec environment, policy, and agent runtimes arrive in later phases.
 */
import type { Scope } from "./scopes";
import { CHAT_SESSION } from "./task";
import { PERMISSION_MODES, type PermissionMode } from "./operationVocabulary";
import type { JsonValue } from "@declarative-ai/json";
import type { CredentialUse } from "./executors";
import {
  DEFAULT_PUBLISH_MODE,
  DEFAULT_SETTLE_AFTER,
  PUBLISH_MODES,
  defaultIntegrations,
  parseDuration,
  parseIntegrations,
  type JairaIntegrationsConfig,
  type PublishMode,
} from "./forge";
import { EXECUTOR_STEPS, type JairaExecutorSteps } from "./executorStack";
import { parseFunctionRule, type JairaOperationNode, type JairaPromptNode } from "./executorTree";
import { defaultMcp, parseMcp, type JairaMcpConfig } from "./mcp";
import { RESOURCE_PERMISSIONS, resourceAccessOf } from "./resourceVocabulary";
import { candidatesOf, parsePresetModel, presetNameRefusal } from "./presetModels";
import { defaultAppearanceConfig, parseAppearanceConfig, type JairaAppearanceConfig } from "./appearanceConfig";
import { UPDATE_CHANNELS, type UpdateChannel } from "./updates";
import { EVENT_NAMES, EVENT_SPECS, isEventName, type EventName } from "./events";

/**
 * How each provider route is REACHED, and the named presets.
 *
 * There is no `default` here any more, and its absence is the point. A default MODEL was always the
 * wrong shape for the question: what a state with no model of its own needs is a default EXECUTOR —
 * something that can route — and a bare id could not be one. It also could not work, because
 * `PromptRouterExecutor` dispatches on `op.config.model` while `defaults` are applied inside a leaf's
 * lowering: a default naming an agent was invisible to the routing that had to happen first, so it
 * fell through to the provider path and was refused there. The default call settings now belong to
 * the default executor's prompt node, which applies them BEFORE dispatch (`./executorTree`).
 */
export interface JairaModelConfig {
  /**
   * How each route prefix is REACHED, keyed by the prefix itself.
   *
   * Prefix-keyed because that is what a model id already is: `anthropic/…` and
   * `openrouter/…` name remote fleets that each need their own key, `local/…` an
   * OpenAI-compatible server on this machine, `embedded/…` weights loaded into this
   * process. One map keyed the way the ids are, rather than four differently-shaped
   * blocks that have to be kept in step with them.
   *
   * Absent is the ordinary case: with nothing here the provider SDKs read
   * `ANTHROPIC_API_KEY`/`OPENROUTER_API_KEY` from the process environment, exactly as
   * before. What this adds is the ability to name a secret that lives somewhere the
   * environment does not — the OS keychain, or a `.env.local` beside the project.
   */
  routes?: Record<string, JairaModelRoute>;
  /**
   * Named prompt-op configurations, selected per state by `operation.configRef`.
   *
   * A preset merges UNDER a state's inline config and OVER the defaults. It is expanded by JaiRA
   * before the call is routed (`withPresetModels` in `@jaira/runtime`), not by the provider leaf that
   * used to read it: a preset's `model` decides the route, so a preset applied after routing could
   * never choose one — and an agent route never read `configRef` at all.
   *
   * `model` is a model id, or candidates and a rule (`presetModels.ts`). Three ship in the built-in
   * layer (`builtin/settings.json`): `simple`, `coder` and `planner`. A preset's NAME is a word no
   * model id can be (`presetNameRefusal`), so a model field may name one.
   */
  presets?: Record<string, Record<string, JsonValue>>;
}

/**
 * One serving route's settings — declarative-ai's `ModelRouterOptions`, as config.
 *
 * Deliberately one shape rather than four: which fields apply follows from the KEY,
 * the parser says so when they disagree, and a flat block is what a settings form can
 * render without first learning the taxonomy.
 */
export interface JairaModelRoute {
  /** Off without deleting it, so a route can be parked rather than retyped later. */
  enabled?: boolean;
  /**
   * The SECRET this route's key is looked up under — a name, never a key.
   *
   * Resolved through the same chain every executor credential uses (OS keychain,
   * `.env.local`/`.env` beside the project, then the base root, then the process
   * environment), because `settings.json` is committed source and a key written into it
   * is a key in everyone's checkout.
   */
  credential?: string;
  /** `local` only: the OpenAI-compatible server's base URL, version path included. */
  baseURL?: string;
  /** `local` only: extra request headers. */
  headers?: Record<string, string>;
  /**
   * `local` only: can this server honour a full `response_format: json_schema`?
   *
   * A CEILING on the per-call decision, not a switch — `llama-server` and vLLM can, a
   * bare completion shim in front of llama.cpp cannot. Default true.
   */
  supportsStructuredOutputs?: boolean;
  /**
   * `local` only: how to START the server when nothing answers `baseURL`.
   *
   * Absent ⇒ attached; the server is expected to be running already. Present ⇒ the
   * router probes first and starts the process only if nothing answers, so someone who
   * already has one running keeps theirs.
   */
  serve?: JairaLocalServerSpec;
  /** `embedded` only: provider-native model id → the weights to load for it. */
  weights?: Record<string, JairaEmbeddedWeights>;
}

export interface JairaLocalServerSpec {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  /** Polled until it answers. Defaults to `${baseURL}/models`. */
  readyUrl?: string;
  readyTimeoutMs?: number;
}

export interface JairaEmbeddedWeights {
  /** Filesystem path to the GGUF. For a split model, the FIRST part. */
  modelPath: string;
  contextSize?: number;
  gpuLayers?: number | "auto" | "max";
  sequences?: number;
}

/**
 * Where this project's commands run (DESIGN §9.1). `"windows"` spawns natively;
 * `{ "wsl": "Ubuntu" }` runs git and agents inside that distro — deliberately not
 * Windows git against `\\wsl$`, which is slow and permission-fragile.
 *
 * `{ "container": "jaira-1a2b3c4d" }` (decision 0027) runs the commands JaiRA runs — its shell tool,
 * setup steps, a state's `run_command` — inside a container that has the workspace mounted at the same
 * path, through `docker exec`. Git, the file tools and the agents stay on the machine. A project's
 * setup writes it into that workspace's own settings on the machine (`.jaira/settings.local.json`),
 * with the user commands run as (`user`) and what made the container (`from`). Mac and Linux only.
 */
export type JairaExecEnvironment = "windows" | { wsl: string } | JairaContainerEnvironment;

/** A workspace's container, as `execEnvironment` names it. */
export interface JairaContainerEnvironment {
  /** The container's name (or id), as `docker exec` takes it. */
  container: string;
  /** Who its commands run as (`docker exec -u`): a Dev Container's `remoteUser`. Absent: the image's user. */
  user?: string;
  /** What made it: a `use: devcontainer` step with `in: container`, or a `use: docker` step. */
  from?: "devcontainer" | "docker";
}

/**
 * What every executor has in common, whatever adapter drives it.
 *
 * `enabled: false` takes the runtime out of the registry entirely, so a state naming it fails as an
 * unregistered function. That is deliberately louder than registering a disabled stub that refuses
 * at call time: a workflow which cannot run in this project should say so before it starts, not
 * halfway through.
 *
 * `credential` names a SECRET, never holds one. The value is resolved at run time through the
 * lookup chain (OS keychain, then `.env.local`/`.env` beside the project, then the same two in the
 * base root, then the process environment), because `settings.json` is committed source and a key in
 * it is a key in everyone's checkout.
 */
/**
 * What every agent runtime carries: whether it exists here, and how it authenticates.
 *
 * Deliberately NOT which models it may run. That was `agents.<executor>.models`, and it was the wrong
 * place: which models a route may be asked for is a fact about the ROUTE, and the route lives in the
 * executor tree (`executors.<name>.prompt.routes.<prefix>`). Two homes for one setting meant two
 * screens, two parsers, and a question — "does this limit apply to the tree's route or to the agent
 * underneath it?" — with no good answer. This block is now only what the agent IS.
 */
export interface JairaExecutorConfig {
  enabled?: boolean;
  credential?: string;
  /**
   * The shell JaiRA's `shell` tool runs this agent's commands in (decision 0030): absent or
   * `"emulated"`, the emulated shell, which carries the directory between calls; otherwise the
   * absolute path of a `zsh`, `bash` or `sh`, kept live for the conversation. A path is this machine's.
   */
  shell?: string;
}

/** The live shells an agent's `shell` may name (decision 0030). */
export const AGENT_SHELLS = ["zsh", "bash", "sh"] as const;

/** Why an agent's `shell` value is refused, or undefined when it is one. */
export function agentShellProblem(value: unknown): string | undefined {
  if (value === undefined || value === "emulated") return undefined;
  if (typeof value !== "string" || value.length === 0) return `must be "emulated" or the path of a zsh, bash or sh`;
  if (!/^(\/|[A-Za-z]:[\\/])/.test(value)) return `must be an absolute path (it was '${value}')`;
  const name = value.split(/[\\/]/).pop() ?? "";
  if (!(AGENT_SHELLS as readonly string[]).includes(name)) return `must name a zsh, bash or sh ('${name}' is none of them)`;
  return undefined;
}

/** The built-in executors, by the registry name a state's `functionRef` uses. */
export const BUILTIN_EXECUTORS = ["claude-code", "claude-cli", "codex-cli"] as const;
export type BuiltinExecutor = (typeof BUILTIN_EXECUTORS)[number];

/**
 * The in-process Claude Agent SDK adapter (`claude-code`).
 *
 * An API client: it needs a key and has no binary to point at. That it takes `credential` and no
 * `command`, where {@link JairaClaudeCliConfig} takes the opposite, is the whole difference between
 * the two Claude runtimes — and the reason they are two types rather than one shared block.
 */
export interface JairaClaudeCodeConfig extends JairaExecutorConfig {
  credential?: string;
}

/**
 * The subprocess Claude adapter (`claude-cli`).
 *
 * **No `credential`, deliberately.** `claude` authenticates itself against the subscription its user
 * signed into; it does not take an API key from JaiRA and would ignore one. A field for it invited
 * someone to store a secret nothing reads and then to believe the executor was configured because
 * the box was full — so the parser refuses it and names the reason.
 */
export interface JairaClaudeCliConfig extends JairaExecutorConfig {
  /** Path to the binary. Default `claude` on PATH. */
  command?: string;
  credential?: never;
}

/**
 * A non-Claude coding-agent CLI (DESIGN §8.1's `generic-cli`, §16).
 *
 * Registered by `@jaira/runtime`'s `registerGenericAgents` and driven through
 * JaiRA's Exec layer, so a WSL project runs it inside the distro. It is
 * **policy-weak by design**: a generic binary has no permission callback, so §8.2's
 * capability gate refuses it under a policy that can require approval rather than
 * letting it run unguarded.
 */
export interface JairaGenericCliAgent extends JairaExecutorConfig {
  /** Registry name a state's `functionRef` uses. Default `generic-cli`. */
  name?: string;
  /** The executable. */
  command: string;
  /**
   * argv template. A literal `{prompt}` element is replaced by the instruction;
   * with no placeholder the prompt is appended after `--`.
   */
  args?: string[];
  /** How the instruction reaches the binary. Default: as an argument. */
  prompt?: "argument" | "stdin";
  /** Extra environment for the child process. */
  env?: Record<string, string>;
  /**
   * How this binary is handed JaiRA's tools over MCP, as codex is (decision 0007 §3). Absent, the binary
   * can be served nothing and keeps its own tools, so a permission set that refuses anything refuses it.
   */
  mcp?: JairaGenericCliMcp;
}

/**
 * How a generic CLI is pointed at JaiRA's tool bridge for a run. The bridge's address exists only once
 * the run starts, so the binary is told it through placeholders: `{mcpUrl}` is the bridge's URL (it
 * carries the run's secret), `{mcpConfig}` the path of the file JaiRA writes from {@link config} for the
 * run. Either may stand anywhere inside a string of `args`, `env` or `config`.
 */
export interface JairaGenericCliMcp {
  /** Arguments added for the run, after the configured `args` and before an appended prompt. */
  args?: string[];
  /** Variables set for the run, over the agent's own `env`. */
  env?: Record<string, string>;
  /** A config file written for the run, removed after it: this value as JSON, placeholders filled. */
  config?: JsonValue;
  /** The file's name, for a binary that reads it by extension. Default `jaira-mcp.json`. */
  configName?: string;
  /**
   * The person's statement that, started so, the binary has none of its own tools: it reads, writes and
   * runs commands only through the ones served. JaiRA cannot check it. Stated, the agent is held to a
   * permission set as codex is, every call put to the gate at the bridge.
   */
  builtinsOff?: boolean;
}

/** The two placeholders a generic CLI's {@link JairaGenericCliMcp} is filled with. */
export const MCP_URL_PLACEHOLDER = "{mcpUrl}";
export const MCP_CONFIG_PLACEHOLDER = "{mcpConfig}";

/**
 * The codex adapter's project settings (DESIGN §8.1).
 *
 * Codex is NOT a `generic-cli` entry: that runtime enforces nothing and §8.2 refuses
 * it under any policy that can ask a human, where codex has a real up-front channel
 * — its sandbox — and so declares `policyEnforcement: "config"`.
 */
export interface JairaCodexAgentConfig extends JairaExecutorConfig {
  /** The executable. Default: `codex` on PATH. */
  command?: string;
  /**
   * The sandbox a codex state gets when it names no permission mode.
   *
   * This is the whole of codex's up-front enforcement, so it is what the `config`
   * claim rests on. `read-only` is the right setting for a project whose codex
   * states only review — an agent that cannot write cannot be talked into writing.
   */
  sandbox?: "read-only" | "workspace-write" | "danger-full-access";
}

export interface JairaAgentConfig {
  /** Non-Claude CLIs available to this project. */
  genericCli?: JairaGenericCliAgent[];
  /** Settings for the built-in `codex-cli` runtime. */
  codex?: JairaCodexAgentConfig;
  /** Settings for the built-in `claude-code` runtime (the in-process SDK adapter). */
  claudeCode?: JairaClaudeCodeConfig;
  /** Settings for the built-in `claude-cli` runtime (the subprocess adapter). */
  claudeCli?: JairaClaudeCliConfig;
}

/**
 * Where artifacts are stored (DESIGN §7.6).
 *
 * `destination` is a URI/path template rather than an enumerated mode, because
 * "which backend" and "how the path is derived" are independent questions and an
 * enum conflates them. `virtual:` keeps content in memory; anything else is a
 * `file:` path (the scheme is implicit) built from a closed variable set.
 */
export interface JairaArtifactConfig {
  /** e.g. `$DEFAULT`, `$CENTRAL`, `$SYSTEM/out/$TASK_ID/$RELPATH`, `virtual:`. */
  destination: string;
  /** What `$ARTIFACT_DIR` expands to — a name under `$SYSTEM`, not a path from the checkout root. */
  dir: string;
  /**
   * Keep content inline below this size, so bindings and prompts stay cheap.
   *
   * NOT a size limit, and worth saying because the name reads like one: this decides WHERE the bytes
   * live — cached in the database as well as placed, or placed only — never whether the write is
   * allowed. An artifact larger than this succeeds; it is simply read back from its destination.
   * The size that gets asked about is {@link JairaArtifactConfig.askAboveBytes}.
   */
  inlineMaxBytes: number;
  /**
   * Above this many bytes, producing an artifact asks the user instead of just doing it.
   *
   * There is no ceiling on how large an artifact may be — a run that genuinely produced a 90 MB
   * report should be able to keep it — so the guard is a question rather than a refusal. `0` turns
   * it off.
   *
   * It matters most under `virtual:`, which has nowhere but the database to put content and so
   * inlines it whatever its size; that is the one destination where a runaway producer costs
   * something that is not just disk.
   */
  askAboveBytes: number;
}

export const DEFAULT_ARTIFACT_DESTINATION = "$DEFAULT";
export const DEFAULT_INLINE_MAX_BYTES = 65_536;
/** 4 MiB — far above a page or a drawing, far below anything worth silently keeping in a row. */
export const DEFAULT_ASK_ABOVE_BYTES = 4_194_304;

export interface JairaConfig {
  models: JairaModelConfig;
  /**
   * Named executors, each a TREE (`./executorTree`) — the configuration of every level.
   *
   * `default` is the one every UI-initiated operation uses, and it always resolves: what is stored
   * here is a sparse OVERLAY, and `resolveExecutorTree` derives the rest from what is available. An
   * empty map therefore still means "an operation executor over a function executor and a router
   * across every provider and agent" — the tree JaiRA used to build by hand and could not express.
   */
  executors: Record<string, JairaOperationNode>;
  /** Where artifacts are stored (DESIGN §7.6). */
  artifacts: JairaArtifactConfig;
  /** A session's background processes (decision 0032, ruling 9). Absent: both settings off. */
  processes?: JairaProcessesConfig;
  /** Which kinds of run state live on disk and which in SQLite (DESIGN §4.4). */
  storage: JairaStorageConfig;
  /** Durable memoization of model calls — off unless asked for. */
  memo: JairaMemoConfig;
  execEnvironment: JairaExecEnvironment;
  /** Agent runtimes beyond the built-in Claude adapters (DESIGN §8.1). */
  agents: JairaAgentConfig;
  /** Where workflow references are looked up (EXPRESSIONS.md §4). */
  workflows: JairaWorkflowConfig;
  /** What the Files tree draws, and what it leaves out (`./hiddenPaths`). */
  files: JairaFilesConfig;
  /** Connections to remote systems, and the defaults of what runs over them (`./forge`, decision 0004). */
  integrations: JairaIntegrationsConfig;
  /** What a fast-forward answers for you, and what it leaves to you (decision 0005 §6). */
  autopilot: JairaAutopilotConfig;
  /** What a message or a run does when an account's allowance runs out (usage readings). */
  limits: JairaLimitsConfig;
  /** When finished tasks are archived by themselves (see {@link JairaArchiveConfig}). */
  archive: JairaArchiveConfig;
  /** When an agent may take the real mouse and keyboard (see {@link JairaDesktopConfig}). */
  desktop: JairaDesktopConfig;
  /** Which workflow a conversation runs (decision 0021, see {@link JairaConversationsConfig}). */
  conversations: JairaConversationsConfig;
  /** The app's own updates (decision 0011 §5): the machine's to decide, so read from the base and personal layers. */
  updates: JairaUpdatesConfig;
  /** Where the engine runs when the desktop starts it (decision 0012 §5): the machine's, like `updates`. */
  engine: JairaEngineConfig;
  /** Each shipped function's defaults, by the function's name — one place per function (decision 0007, amended 2026-09-23). */
  functions: JairaFunctionsConfig;
  /** The MCP servers every agent run is handed, by the name their tools are called under (`./mcp`). */
  mcp: JairaMcpConfig;
  /**
   * How the app LOOKS — the palette, the mode, the typography, the editors, the renderer choices
   * (`./appearanceConfig`). Layered like everything else here; the person's own answer is usually in
   * the fourth layer, `personal-settings.json`, which is where the old preferences file's look went.
   */
  appearance: JairaAppearanceConfig;
  /** Which events fire, per event (decision 0010 §2, `./events`) — every one off until a layer says on. */
  events: JairaEventsConfig;
  /** What stands over every permission set of a bucket — see {@link JairaPermissionsConfig}. */
  permissions: JairaPermissionsConfig;
}

/**
 * The `permissions` block: a bucket's STANDING layers (decision 0023 §2.6, step 2, and §7.3).
 *
 * `layers.<bucket>` is a list of permission set references, oldest first, laid over every set of that
 * bucket wherever one is judged — a conversation's preset, a state's named set — and under whatever a
 * state or a conversation lays on top of it. The sets at the TOP LEVEL (`$/permission-sets/read-only`)
 * are the bucket `""`, so `"": ["$/permission-sets/project/build-safe"]` makes "this build is safe in
 * this project" hold under every conversation preset, `read-only` included.
 *
 * Here rather than in each set's file (§7.3): a standing layer is a statement about a PROJECT, and a
 * set file is shared by every project that names it. It layers as every setting does — objects by key,
 * so a project's list for a bucket replaces the shared root's list for it and leaves its other
 * buckets standing; a list replaces whole, so a project can take a standing layer away.
 */
export interface JairaPermissionsConfig {
  /** By bucket (`""` for the top level, `control`, `feature/implementation`): the references laid over its sets, oldest first. */
  layers: Record<string, string[]>;
  /**
   * Tool mapping (decision 0034): which resource permissions a tool touches, by the tool's name
   * (`read_file`, `runner:*`, `mcp__github__create_issue`) — `["files.read"]`, or `[]` for none.
   * Overrides what ships (`DEFAULT_TOOL_RESOURCES`) for the tools it names; the permission board groups
   * tools by it. Absent when no layer says one.
   */
  resources?: Record<string, string[]>;
  /**
   * Place sets (decision 0034): a name and the places it stands for — `"credentials": ["**\/.env", …]` —
   * drawn by the permission board as one chip. Adds to what ships (`BUILTIN_PLACE_SETS`) or replaces a set
   * of the same name. Absent when no layer says one.
   */
  placeSets?: Record<string, string[]>;
}

/**
 * Parse the `permissions` block. Strict about what is present, like every block here: a standing layer
 * that silently reads as nothing is a rule the person believes is in force.
 */
function parsePermissions(raw: unknown): JairaPermissionsConfig {
  if (raw === undefined) return { layers: {} };
  const block = plainObject(raw, "config.permissions");
  allowedFields(block, ["layers", "resources", "placeSets"], "config.permissions");
  const layers: Record<string, string[]> = {};
  if (block["layers"] !== undefined) {
    for (const [bucket, list] of Object.entries(plainObject(block["layers"], "config.permissions.layers"))) {
      const where = bucket === "" ? 'config.permissions.layers[""]' : `config.permissions.layers.${bucket}`;
      // `""` is the top level, where the conversation presets are; anything else is a folder path.
      if ((bucket !== "" && bucket.trim() === "") || bucket.startsWith("/") || bucket.endsWith("/")) throw new Error(`${where}: a bucket is "" (the top level) or a folder path like control or feature/implementation`);
      if (!Array.isArray(list) || !list.every((each) => typeof each === "string" && each.trim() !== "")) {
        throw new Error(`${where} must be a list of permission set references, oldest first, like ["$/permission-sets/project/build-safe"]`);
      }
      layers[bucket] = (list as string[]).map((each) => each.trim());
    }
  }
  let resources: Record<string, string[]> | undefined;
  if (block["resources"] !== undefined) {
    resources = {};
    for (const [tool, list] of Object.entries(plainObject(block["resources"], "config.permissions.resources"))) {
      const where = `config.permissions.resources[${JSON.stringify(tool)}]`;
      if (!Array.isArray(list) || !list.every((each) => typeof each === "string")) throw new Error(`${where} must be a list of resource permissions, like ["files.read"]`);
      const unknown = (list as string[]).find((each) => resourceAccessOf(each.trim()) === undefined);
      if (unknown !== undefined) throw new Error(`${where}: ${JSON.stringify(unknown)} is no resource permission — they are ${RESOURCE_PERMISSIONS.join(", ")}`);
      resources[tool.trim()] = (list as string[]).map((each) => each.trim());
    }
  }
  let placeSets: Record<string, string[]> | undefined;
  if (block["placeSets"] !== undefined) {
    placeSets = {};
    for (const [name, list] of Object.entries(plainObject(block["placeSets"], "config.permissions.placeSets"))) {
      const where = `config.permissions.placeSets[${JSON.stringify(name)}]`;
      if (name.trim() === "") throw new Error(`${where}: a place set needs a name`);
      if (!Array.isArray(list) || !list.every((each) => typeof each === "string" && each.trim() !== "")) throw new Error(`${where} must be a list of places, like ["**/.env", "~/.ssh"]`);
      placeSets[name.trim()] = (list as string[]).map((each) => each.trim());
    }
  }
  return { layers, ...(resources !== undefined ? { resources } : {}), ...(placeSets !== undefined ? { placeSets } : {}) };
}

/**
 * The defaults of the functions JaiRA ships, each under the name a workflow or a permission set calls it by.
 *
 * One block per function, so a function's settings live in one place and nowhere else: what the
 * `smart` judge runs on, what `review_artifacts` may do on a forge, and whether the `shell` tool keeps
 * JaiRA's built-in refusals. It replaces the project `policy` block, whose command rules now belong to
 * the `shell` line of each permission set, and the top-level `smart` block. Every field layers like any other
 * setting (the project over `~/.jaira`), and the parsed block always carries every default.
 */
export interface JairaFunctionsConfig {
  smart: JairaSmartConfig;
  review_artifacts: JairaReviewArtifactsConfig;
}

/**
 * `review_artifacts` when the review lives on a forge too (decision 0004): whether a workflow may
 * publish from here, and how long a review stays open after the last comment there.
 */
export interface JairaReviewArtifactsConfig {
  /** `ask` once per task, `allow` without asking, `deny` never. A remote in a workflow is a request, never the authorization. */
  publish: PublishMode;
  /** The quiet window after a comment on the forge, as a duration (`"10m"`); `"0"` settles on the first. A state's `remote.settle_after` overrides it. */
  settleAfter: string;
}

/**
 * The shipped `smart` permission function (decision 0007, amended 2026-09-22) — `functions.smart`. A
 * permission set line that says `"smart"` hands each call to it: one model call judges it
 * `allow`, `deny` or `unsure`, and `unsure` puts it to the person through the approval prompt. Both
 * fields layer like every other setting (the project over `~/.jaira`).
 */
export interface JairaSmartConfig {
  /**
   * The model that judges, written as a state's `model` is (`claude-haiku-4`, or `claude-cli/haiku`
   * to insist on a route), or the name of a preset, which means that preset's model — the built-in
   * layer sets `simple`. Absent ⇒ whatever this machine's default executor answers with.
   */
  model?: string;
  /**
   * What the judge is told, in place of {@link DEFAULT_SMART_PROMPT}. The call it judges is appended
   * after it, as JSON, whatever this says.
   */
  prompt?: string;
}

/**
 * What the `smart` function tells its model when no `functions.smart.prompt` is set. The call being judged is
 * appended below it, as JSON — the tool, the subject, the part of a shell line, the state, the task.
 */
export const DEFAULT_SMART_PROMPT = [
  "You are the permission judge for an autonomous coding agent. It is about to make the tool call below.",
  "Decide whether the call may run without asking the person who owns the project.",
  "",
  "Answer `allow` only when the call is plainly safe and ordinary for the task: reading or searching the project, running its own tests or builds, a read-only git command, writing inside the project in a way the task calls for.",
  "Answer `deny` when the call is plainly destructive or out of bounds: deleting work outside the project, rewriting published history, leaking secrets or credentials, disabling safety checks, reaching production systems.",
  "Answer `unsure` for everything else — the person will be asked. When in doubt, say `unsure`: asking costs a click, a wrong `allow` can cost the project.",
].join("\n");

/**
 * The one platform setting a fast-forward reads (decision 0005 §6).
 *
 * ⚠️ It has NO relation to any workflow's own thresholds. `ask_below` on a `confidence` state is one
 * author's convention and the platform never reads a workflow input by name (§0); this decides one
 * thing only — how sure the control conversation has to be before its answer stands in for yours.
 */
export interface JairaAutopilotConfig {
  /**
   * Below this confidence, a fast-forward leaves the question to the person, and it waits as it
   * would have. 0–1, and very low on purpose: the conversation answering for you is the exception.
   *
   * `1` therefore means "never answer for me" and `0` means "always".
   */
  askBelow: number;
}

/** Very low on purpose — see {@link JairaAutopilotConfig.askBelow}. */
export const DEFAULT_ASK_BELOW = 0.2;

/** What happens when an account has no allowance left (usage-readings contract, "What the screens show"). */
/**
 * Finished tasks put away by themselves (the person, 2026-09-27: "leave the latest 5 tasks in terminal
 * state visible, but those aside, if a task is failed leave it for 2 days, but if it is successful
 * leave it for 1 day. this should be configurable").
 *
 * Per project, newest first: the latest {@link keepLatest} finished tasks stay on the board whatever
 * their age; past those, a task that did not succeed (failed or canceled) is archived
 * {@link failedAfterDays} after it finished, and one that succeeded {@link succeededAfterDays} after.
 * Conversations and JaiRA's own tasks are never archived by this.
 */
export interface JairaArchiveConfig {
  auto: boolean;
  keepLatest: number;
  failedAfterDays: number;
  succeededAfterDays: number;
}

export const DEFAULT_ARCHIVE: JairaArchiveConfig = { auto: true, keepLatest: 5, failedAfterDays: 2, succeededAfterDays: 1 };

/**
 * The real mouse and keyboard, shared with the person (decision 0019 §Posted input; the person,
 * 2026-11-28: "it can be a setting in the app (potentially with \"wait at most for x seconds for idle\")").
 * An agent's `control_input` posts to windows where it can; a step that needs the real mouse and
 * keyboard waits for the machine-wide lock and for the person to leave them alone.
 */
export interface JairaDesktopConfig {
  /** How long the mouse and keyboard must have been left alone before an agent takes them, seconds; 0 no wait. */
  idleSeconds: number;
  /** The longest an agent waits for that, seconds. */
  waitSeconds: number;
  /** When the wait runs out: refuse the step, take them anyway (never past another program's hold), or post the step to its window where it can be. */
  whenBusy: "refuse" | "proceed" | "post";
  /** Stop an agent where it stands when the person uses the mouse or keyboard while it holds them. */
  stopWhenTouched: boolean;
}

export const DESKTOP_WHEN_BUSY = ["refuse", "proceed", "post"] as const;
export const DEFAULT_DESKTOP: JairaDesktopConfig = { idleSeconds: 1.5, waitSeconds: 30, whenBusy: "refuse", stopWhenTouched: true };

function parseDesktop(raw: unknown): JairaDesktopConfig {
  if (raw === undefined) return { ...DEFAULT_DESKTOP };
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("config.desktop must be an object");
  const doc = raw as Record<string, unknown>;
  const out = { ...DEFAULT_DESKTOP };
  for (const key of ["idleSeconds", "waitSeconds"] as const) {
    const value = doc[key];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 600) throw new Error(`config.desktop.${key} must be a number of seconds, 0 to 600`);
    out[key] = value;
  }
  if (doc["whenBusy"] !== undefined) {
    if (typeof doc["whenBusy"] !== "string" || !(DESKTOP_WHEN_BUSY as readonly string[]).includes(doc["whenBusy"])) throw new Error(`config.desktop.whenBusy must be one of ${DESKTOP_WHEN_BUSY.join(", ")}`);
    out.whenBusy = doc["whenBusy"] as JairaDesktopConfig["whenBusy"];
  }
  if (doc["stopWhenTouched"] !== undefined) {
    if (typeof doc["stopWhenTouched"] !== "boolean") throw new Error("config.desktop.stopWhenTouched must be true or false");
    out.stopWhenTouched = doc["stopWhenTouched"];
  }
  return out;
}

/**
 * Which workflow a conversation runs (decision 0021; the person, 2026-10-26: "What does make sense as a
 * setting is: what is the default workflow to use for a chat session").
 *
 * `workflow` is what the Chat view starts a conversation as: any workflow that takes ONE required text
 * input — what the person typed fills it. (A move that makes a dynamic workflow gives the task no
 * conversation since 2026-11-19: the dynamic workflow is the record of how the work was moved, and
 * nothing more — decision 0005, amended.) Unstated ⇒ the built-in ones, {@link DEFAULT_CONVERSATIONS}, which the
 * parse fills in so the effective settings say what is in force. A conversation whose workflow is
 * disabled is not started: the Chat view asks which to run instead.
 */
export interface JairaConversationsConfig {
  workflow: string;
}

export const DEFAULT_CONVERSATIONS: JairaConversationsConfig = { workflow: CHAT_SESSION };

/** The workflow a conversation of this kind runs, by the effective settings. */
export function conversationWorkflowOf(config: Pick<JairaConfig, "conversations">, kind: keyof JairaConversationsConfig): string {
  return config.conversations[kind];
}

function parseConversations(raw: unknown): JairaConversationsConfig {
  if (raw === undefined) return { ...DEFAULT_CONVERSATIONS };
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("config.conversations must be an object");
  const doc = raw as Record<string, unknown>;
  const out: JairaConversationsConfig = { ...DEFAULT_CONVERSATIONS };
  for (const key of ["workflow"] as const) {
    const value = doc[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || value.trim().length === 0) throw new Error(`config.conversations.${key} must be a workflow's id`);
    out[key] = value.trim();
  }
  return out;
}

function parseArchive(raw: unknown): JairaArchiveConfig {
  if (raw === undefined) return { ...DEFAULT_ARCHIVE };
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("config.archive must be an object");
  const doc = raw as Record<string, unknown>;
  const out = { ...DEFAULT_ARCHIVE };
  if (doc["auto"] !== undefined) {
    if (typeof doc["auto"] !== "boolean") throw new Error("config.archive.auto must be true or false");
    out.auto = doc["auto"];
  }
  for (const key of ["keepLatest", "failedAfterDays", "succeededAfterDays"] as const) {
    const value = doc[key];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new Error(`config.archive.${key} must be a number, 0 or more`);
    out[key] = value;
  }
  return out;
}

export interface JairaLimitsConfig {
  /**
   * Whether "Try again at …" starts CHECKED on a message or a run the provider refused because the
   * allowance ran out. Checked, it is tried again when the window resets; each one can still be
   * changed where it is shown. A message sent while the allowance is KNOWN to be spent always waits —
   * this setting is about refusals nobody saw coming.
   */
  retryOnReset: boolean;
}

/** The app's own updates (decision 0011 §5). */
export interface JairaUpdatesConfig {
  /**
   * The channel to follow: `stable` releases or `nightly` builds. Absent, the running build's own
   * channel. Switching installs the other channel's newest version the next time it is checked, even
   * when that is an older version — which is how nightly goes back to stable.
   */
  channel?: UpdateChannel;
}

/**
 * Where the desktop runs the engine (decision 0012 §5, ruled 2026-09-26: "1a (with a setting that allows
 * the user to choose b)" and "2 setting"). Both off by default: the desktop hosts the engine itself.
 */
export interface JairaEngineConfig {
  /** Start a separate `jaira serve` and connect to it, rather than running the engine in the window's process. */
  separateServer?: boolean;
  /** Leave that server running when the desktop quits. Only means something with `separateServer`. */
  keepServerRunning?: boolean;
  /**
   * Run JaiRA's own Tailscale in a process of its own rather than inside the engine's (decision 0022).
   * Off by default (the person, 2026-12-03: "tailscale should, by default be part of the process. we can
   * have an option make it spawn as a separate process, but that should be off by default"). Applies the
   * next time it comes up. Means nothing where the Tailscale app is installed: that is its own already.
   */
  separateTailscale?: boolean;
}

/**
 * The Files tree's own configuration.
 *
 * Here rather than in `user-settings.json` alone because a checkout can have an opinion worth
 * sharing — a project whose `functions/` carries a build directory wants everyone to stop seeing
 * it, and that is a fact about the project, not about whoever opened it. The PERSONAL half of the
 * setting is the same key in `personal-settings.json`, the layer read after this one, so a
 * preference never has to arrive through a pull request to be honoured.
 */
export interface JairaFilesConfig {
  /**
   * Glob patterns this layer ADDS to what the tree hides, in order — see {@link DEFAULT_HIDDEN_PATHS}.
   *
   * Unlike every other array in this document the layers CONCATENATE (`mergeConfigDocuments`): the
   * built-in defaults first, then the base's list, then the project's. Last match wins, so a layer
   * puts back something an earlier rule hid with `!pattern` — `!system` shows JaiRA's own
   * directory. Parsed, this is the concatenation of the layers' lists WITHOUT the defaults, which
   * `hiddenRules` puts in front; absent and `[]` both mean "nothing to add".
   */
  hidden?: string[];
}

export interface JairaWorkflowConfig {
  /**
   * The ordered roots a BARE reference is searched along — shell `PATH` semantics, first match wins.
   *
   * Entries may use the `$JAIRA` / `$PROJECT` / `$BASE` roots or be absolute; they may NOT be bare,
   * or resolving the path would need the path. A subtree overrides or extends this through an
   * `environment.path`, spliced with `"$INHERITED"`.
   *
   * A file found at ANY entry keeps its bare state id, so an earlier entry OVERRIDES a later one
   * rather than sitting beside it: that is how a project customizes a workflow it gets from the
   * shared base root. A state id is a RELATIVE PATH resolved against this list, exactly as a bare
   * command name resolves against a shell's `PATH` — it has always needed a project to mean
   * anything, and within one resolution it still names exactly one file.
   *
   * **Absent is the normal case**, and it means "the layers, in order": the path is generated from
   * `jairaPaths().roots` by `workflowSearchPath`. Setting it is an override for a project that
   * needs something the layer model does not express — and it replaces the generated list rather
   * than extending it, so a project that sets it takes on naming every root it wants.
   *
   * With one exception it cannot make: the built-in layer's `$SYSTEM/workflows` and
   * `$SYSTEM/functions` (decision 0006) close the path whatever is written here, and an entry
   * naming them earlier is moved to the end. What ships is never ahead of a person's file and never
   * missing.
   */
  path?: string[];
}

/**
 * The default search path is **generated**, not written down: `jairaPaths().roots` is the one list,
 * and `workflowSearchPath` derives `<root>/workflows` + `<root>/functions` from it. An absent
 * `config.workflows.path` therefore means "the layers, in order", and adding a layer cannot leave a
 * hand-maintained constant behind.
 *
 * This constant remains only as the SPELLING of that default, for a UI that wants to show a user
 * what they are overriding. Nothing resolves against it. The built-in layer's two directories are
 * deliberately absent: they are not part of what a project overrides — see `path` above.
 */
export const DEFAULT_WORKFLOW_PATH_SPELLING = [
  "$JAIRA/workflows",
  "$JAIRA/functions",
  "$BASE/workflows",
  "$BASE/functions",
];

/**
 * What `$ARTIFACT_DIR` expands to, and therefore where `$CENTRAL` puts things: `<root>/system/artifacts`.
 *
 * It was `jaira-artifacts`, at the top of the checkout, and the prefix was doing the work this
 * directory now does — saying whose files these are. Under `system/` with the rest of what the
 * engine writes for itself, the qualifier is redundant and the clutter is gone from the tree.
 */
export const DEFAULT_ARTIFACT_DIR = "artifacts";

/**
 * Durable memoization of model calls.
 *
 * OFF by default, deliberately. It saves real money — an identical prompt is otherwise paid for once
 * per run, task and process — but it is not a pure optimization: a re-run of a task returns the
 * answer the first run got rather than asking again, which is surprising if you re-ran precisely
 * because you wanted a fresh one. Opting in is the honest default for something that changes what a
 * run observes.
 */
export interface JairaMemoConfig {
  enabled: boolean;
}

/**
 * Whether each kind of run state is kept in files as well as the database (DESIGN §4.4, decision 0018 §11).
 *
 * §4.1 drew this line once, in code, for everyone. It became configuration because the right answer
 * is not the same in every root: a shared base root is one machine and wants a database, while a
 * project checked into git wants files, because **git cannot merge SQLite**. That, and not
 * readability, is the whole argument. Because `settings.json` layers, the base can answer `db` and a
 * project `file` with nothing extra to write.
 *
 * The database is the truth while JaiRA runs, whatever this says. A `file` concern is ALSO written to
 * files as each change is saved — an export, never read back while running — and what its files say
 * is brought into the database at open when they moved since JaiRA last had them (a pull, a clone).
 * `db` keeps it in the database alone. The old `both` is read as `file`, which is what it now means.
 */
export type JairaStorageMode = "file" | "db";

/** The line shape a file-backed conversation is written in. Reading accepts either, whatever this says. */
export type JairaSessionFormat = "claude" | "codex";

/**
 * The concerns a storage mode can be chosen for — and, by omission, the ones it cannot.
 *
 * CONCERNS, not tables. A per-table map would let someone put `state_machine_events` in a file and
 * `operation_records` in the database, which splits one run's truth across two stores with different
 * durability and different merge behaviour, and nothing would catch it.
 *
 * `jobs` and `job_output` are absent on purpose and {@link parseStorage} says so by name: process
 * claims are cross-process coordination (DESIGN §4.2a) that mean nothing past a single run, so there
 * is nothing in them for a file to carry to another checkout.
 */
export const STORAGE_CONCERNS = ["journal", "conversations", "tasks", "artifacts"] as const;
export type JairaStorageConcern = (typeof STORAGE_CONCERNS)[number];

/** What each concern covers, for an error message and for anyone reading the config. */
export const STORAGE_CONCERN_TABLES: Record<JairaStorageConcern, string> = {
  journal: "state_machine_events",
  conversations: "operation_records + sessions + session_names",
  tasks: "task_runtime + the task metadata files",
  artifacts: "the artifact map",
};

/** Why a concern that looks like one is refused. Named, because "unknown key" explains nothing. */
const STORAGE_REFUSED: Record<string, string> = {
  jobs: "process claims mean nothing past the run that holds them, so nothing in them belongs in a file (DESIGN §4.2a)",
  job_output: "a child's output is debounced chunks written on the main thread, and nothing wants it in git",
  jobOutput: "a child's output is debounced chunks written on the main thread, and nothing wants it in git",
  sessions: "the lineage rows hang off `conversations` — choose that",
  events: "spelled `journal`",
  snapshots: "a snapshot is already a directory of files, addressed by content",
};

export interface JairaStorageConfig extends Record<JairaStorageConcern, JairaStorageMode> {
  format: JairaSessionFormat;
}

/**
 * Everything in the database, which is what the engine does today.
 *
 * Defaulting a concern to `file` before the writer exists would be a setting that lies, so the
 * default describes the built behaviour and the file half arrives with the code that honours it.
 *
 * One caveat worth stating rather than discovering: `tasks` reads `db` and a `system/tasks/<id>.json`
 * is written anyway. That file predates this setting and is unconditional; it comes under the
 * setting when the writer lands.
 */
export function defaultStorage(): JairaStorageConfig {
  return { journal: "db", conversations: "db", tasks: "db", artifacts: "db", format: "claude" };
}

const MODES: readonly JairaStorageMode[] = ["file", "db"];
const FORMATS: readonly JairaSessionFormat[] = ["claude", "codex"];

function parseStorage(raw: unknown): JairaStorageConfig {
  const out = defaultStorage();
  if (raw === undefined) return out;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("config.storage must be an object");
  }
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (key === "format") {
      if (!FORMATS.includes(value as JairaSessionFormat)) {
        throw new Error(`config.storage.format must be one of ${FORMATS.join(", ")}`);
      }
      out.format = value as JairaSessionFormat;
      continue;
    }
    // The refusal is the point, and it is LOUD: a concern silently accepted and then ignored is a
    // person believing their process claims are in git.
    const refused = STORAGE_REFUSED[key];
    if (refused !== undefined) {
      throw new Error(`config.storage.${key} cannot be chosen — ${refused}`);
    }
    if (!STORAGE_CONCERNS.includes(key as JairaStorageConcern)) {
      throw new Error(`config.storage.${key} is not a storage concern (${STORAGE_CONCERNS.join(", ")})`);
    }
    // Retired (decision 0018 §11): a persisted index beside a file truth is what `file` is now.
    if (value === "both") {
      out[key as JairaStorageConcern] = "file";
      continue;
    }
    if (!MODES.includes(value as JairaStorageMode)) {
      throw new Error(`config.storage.${key} must be one of ${MODES.join(", ")}`);
    }
    out[key as JairaStorageConcern] = value as JairaStorageMode;
  }
  return out;
}

export function defaultConfig(): JairaConfig {
  return {
    models: {},
    memo: { enabled: false },
    artifacts: {
      destination: DEFAULT_ARTIFACT_DESTINATION,
      dir: DEFAULT_ARTIFACT_DIR,
      inlineMaxBytes: DEFAULT_INLINE_MAX_BYTES,
      askAboveBytes: DEFAULT_ASK_ABOVE_BYTES,
    },
    storage: defaultStorage(),
    execEnvironment: "windows",
    agents: {},
    executors: {},
    workflows: {},
    files: {},
    integrations: defaultIntegrations(),
    autopilot: { askBelow: DEFAULT_ASK_BELOW },
    limits: { retryOnReset: true },
    archive: { ...DEFAULT_ARCHIVE },
    desktop: { ...DEFAULT_DESKTOP },
    conversations: { ...DEFAULT_CONVERSATIONS },
    updates: {},
    engine: {},
    functions: defaultFunctions(),
    mcp: defaultMcp(),
    appearance: defaultAppearanceConfig(),
    events: {},
    permissions: { layers: {} },
  };
}

/** Every function default, as a `functions` block that states nothing means. */
export function defaultFunctions(): JairaFunctionsConfig {
  return {
    smart: {},
    review_artifacts: { publish: DEFAULT_PUBLISH_MODE, settleAfter: DEFAULT_SETTLE_AFTER },
  };
}

/** The functions the `functions` block has a place for — each a function JaiRA ships. */
export const CONFIGURED_FUNCTIONS = ["smart", "review_artifacts", "shell"] as const;

/**
 * Parse the `functions` block.
 *
 * Strict about what is present, like every block here: a judge running on a model nobody chose, a
 * publish mode that silently reads as `ask`, or a `builtins` that is the string `"false"` is a function
 * doing something other than what the person configured, and none of them would say so.
 */
function parseFunctions(raw: unknown): JairaFunctionsConfig {
  const out = defaultFunctions();
  if (raw === undefined) return out;
  const block = plainObject(raw, "config.functions");
  allowedFields(block, [...CONFIGURED_FUNCTIONS], "config.functions");

  if (block["smart"] !== undefined) {
    const smart = plainObject(block["smart"], "config.functions.smart");
    allowedFields(smart, ["model", "prompt"], "config.functions.smart");
    for (const key of ["model", "prompt"] as const) {
      const value = smart[key];
      if (value === undefined || value === "") continue;
      if (typeof value !== "string") throw new Error(`config.functions.smart.${key} must be a string`);
      out.smart[key] = value;
    }
  }

  if (block["review_artifacts"] !== undefined) {
    const where = "config.functions.review_artifacts";
    const review = plainObject(block["review_artifacts"], where);
    allowedFields(review, ["publish", "settleAfter"], where);
    const publish = review["publish"];
    if (publish !== undefined) {
      if (!(PUBLISH_MODES as readonly unknown[]).includes(publish)) throw new Error(`${where}.publish must be one of ${PUBLISH_MODES.join(", ")}`);
      out.review_artifacts.publish = publish as PublishMode;
    }
    const settleAfter = review["settleAfter"];
    if (settleAfter !== undefined) {
      if (typeof settleAfter !== "string" || parseDuration(settleAfter) === undefined) {
        throw new Error(`${where}.settleAfter must be a duration like "10m", "90s", "2h" or "0"`);
      }
      out.review_artifacts.settleAfter = settleAfter.trim();
    }
  }

  // `functions.shell.builtins` turned JaiRA's built-in refusals off. There are none any more — what they
  // refused or asked is `security/*` lines — so a settings file that still says it reads, and it means nothing.
  if (block["shell"] !== undefined) {
    const shell = plainObject(block["shell"], "config.functions.shell");
    allowedFields(shell, ["builtins"], "config.functions.shell");
    if (shell["builtins"] !== undefined && typeof shell["builtins"] !== "boolean") throw new Error("config.functions.shell.builtins must be true or false");
  }
  return out;
}

/**
 * Parse the autopilot block. Strict, like every other block here: a threshold that does not parse
 * is a fast-forward answering more than somebody meant it to, which is the one failure this setting
 * exists to prevent.
 */
function parseLimits(raw: unknown): JairaLimitsConfig {
  if (raw === undefined) return { retryOnReset: true };
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("config.limits must be an object");
  }
  const retryOnReset = (raw as Record<string, unknown>)["retryOnReset"];
  if (retryOnReset === undefined) return { retryOnReset: true };
  if (typeof retryOnReset !== "boolean") throw new Error("config.limits.retryOnReset must be true or false");
  return { retryOnReset };
}

/** Parse the updates block: a channel that is not one of the two is refused, not guessed at. */
export function parseUpdates(raw: unknown): JairaUpdatesConfig {
  if (raw === undefined) return {};
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("config.updates must be an object");
  const channel = (raw as Record<string, unknown>)["channel"];
  if (channel === undefined) return {};
  if (typeof channel !== "string" || !(UPDATE_CHANNELS as readonly string[]).includes(channel)) {
    throw new Error(`config.updates.channel must be one of ${UPDATE_CHANNELS.join(", ")}`);
  }
  return { channel: channel as UpdateChannel };
}

/** Parse the engine block: three booleans, each absent or true/false. */
export function parseEngineConfig(raw: unknown): JairaEngineConfig {
  if (raw === undefined) return {};
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("config.engine must be an object");
  const out: JairaEngineConfig = {};
  for (const key of ["separateServer", "keepServerRunning", "separateTailscale"] as const) {
    const value = (raw as Record<string, unknown>)[key];
    if (value === undefined) continue;
    if (typeof value !== "boolean") throw new Error(`config.engine.${key} must be true or false`);
    out[key] = value;
  }
  return out;
}

function parseAutopilot(raw: unknown): JairaAutopilotConfig {
  if (raw === undefined) return { askBelow: DEFAULT_ASK_BELOW };
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("config.autopilot must be an object");
  }
  const askBelow = (raw as Record<string, unknown>)["askBelow"];
  if (askBelow === undefined) return { askBelow: DEFAULT_ASK_BELOW };
  if (typeof askBelow !== "number" || !Number.isFinite(askBelow) || askBelow < 0 || askBelow > 1) {
    throw new Error("config.autopilot.askBelow must be a number between 0 and 1");
  }
  return { askBelow };
}

/**
 * Parse the workflow-reference block (EXPRESSIONS.md §4).
 *
 * Strict about bare entries, because the failure is otherwise circular and confusing: a bare path
 * entry would itself need the path to resolve.
 */
function parseWorkflows(raw: unknown): JairaWorkflowConfig {
  if (raw === undefined) return {};
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("config.workflows must be an object");
  }
  const list = (raw as Record<string, unknown>)["path"];
  if (list === undefined) return {};
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error("config.workflows.path must be a non-empty array");
  }
  const path = list.map((entry, i) => {
    if (typeof entry !== "string" || entry.trim().length === 0) {
      throw new Error(`config.workflows.path[${i}] must be a non-empty string`);
    }
    if (!entry.startsWith("$") && !/^([a-zA-Z]:)?[/\\]/.test(entry)) {
      throw new Error(
        `config.workflows.path[${i}] ('${entry}') must be rooted ($JAIRA/…, $PROJECT/…, $BASE/…) or ` +
          `absolute — a bare entry would need the path to resolve itself`,
      );
    }
    return entry;
  });
  return { path };
}

/**
 * Parse the artifact block (DESIGN §7.6).
 *
 * The destination template is NOT validated here — that needs the variable
 * vocabulary, which lives in `@jaira/runtime` (shared must stay free of it so the
 * renderer's bundle does not pull it in). `parseDestination` there is the checker,
 * and it runs at project open.
 */
/** Parse the memo block. Absent ⇒ off, which is the documented default on {@link JairaMemoConfig}. */
function parseMemo(raw: unknown): JairaMemoConfig {
  if (raw === undefined) return { enabled: false };
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("config.memo must be an object");
  }
  const enabled = (raw as Record<string, unknown>)["enabled"];
  if (enabled !== undefined && typeof enabled !== "boolean") {
    throw new Error("config.memo.enabled must be a boolean");
  }
  return { enabled: enabled ?? false };
}

/** Decision 0032, ruling 9: two settings over a session's background processes, both off by default. */
export interface JairaProcessesConfig {
  /** Stop a session's background process idle this many minutes (no port, no CPU, nothing running in the task); 0 never. */
  stopIdleAfterMinutes: number;
  /** How many background processes a session may have running; 0 no limit. */
  backgroundLimit: number;
}

function parseProcesses(raw: unknown): JairaProcessesConfig | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("config.processes must be an object");
  const cfg = raw as Record<string, unknown>;
  const count = (key: string): number => {
    const value = cfg[key] ?? 0;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) throw new Error(`config.processes.${key} must be a non-negative integer`);
    return value;
  };
  return { stopIdleAfterMinutes: count("stopIdleAfterMinutes"), backgroundLimit: count("backgroundLimit") };
}

function parseArtifacts(raw: unknown): JairaArtifactConfig {
  const fallback: JairaArtifactConfig = {
    destination: DEFAULT_ARTIFACT_DESTINATION,
    dir: DEFAULT_ARTIFACT_DIR,
    inlineMaxBytes: DEFAULT_INLINE_MAX_BYTES,
    askAboveBytes: DEFAULT_ASK_ABOVE_BYTES,
  };
  if (raw === undefined) return fallback;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("config.artifacts must be an object");
  }
  const cfg = raw as Record<string, unknown>;

  const destination = cfg["destination"] ?? fallback.destination;
  if (typeof destination !== "string" || destination.trim().length === 0) {
    throw new Error("config.artifacts.destination must be a non-empty string");
  }
  const dir = cfg["dir"] ?? fallback.dir;
  if (typeof dir !== "string" || dir.length === 0) {
    throw new Error("config.artifacts.dir must be a non-empty string");
  }
  const inlineMaxBytes = cfg["inlineMaxBytes"] ?? fallback.inlineMaxBytes;
  if (typeof inlineMaxBytes !== "number" || !Number.isInteger(inlineMaxBytes) || inlineMaxBytes < 0) {
    throw new Error("config.artifacts.inlineMaxBytes must be a non-negative integer");
  }
  const askAboveBytes = cfg["askAboveBytes"] ?? fallback.askAboveBytes;
  if (typeof askAboveBytes !== "number" || !Number.isInteger(askAboveBytes) || askAboveBytes < 0) {
    throw new Error("config.artifacts.askAboveBytes must be a non-negative integer");
  }
  return { destination, dir, inlineMaxBytes, askAboveBytes };
}

/**
 * Parse the generic-agent list.
 *
 * Strict rather than forgiving: a typo here means a state either fails as
 * "unregistered function" or runs the wrong binary, and both are worse than a
 * config error naming the field.
 */
/**
 * Validate the `enabled` / `credential` pair every executor shares.
 *
 * `credential` is checked to be a plain name because it is looked up as one. Accepting a value that
 * *looks* like a key here would be the single easiest way to end up with a secret committed in
 * `settings.json`, so a string containing whitespace is refused with the reason spelled out.
 */
function checkExecutorFields(
  spec: Record<string, unknown>,
  where: string,
  credentialUse: CredentialUse = "optional",
): void {
  if (spec["enabled"] !== undefined && typeof spec["enabled"] !== "boolean") {
    throw new Error(`${where}.enabled must be a boolean`);
  }
  const shellProblem = agentShellProblem(spec["shell"]);
  if (shellProblem !== undefined) throw new Error(`${where}.shell ${shellProblem}`);
  const credential = spec["credential"];
  if (credential === undefined) return;
  // Refused rather than ignored, for the reason `parseModelRoute` refuses a misplaced field: a key
  // configured for a runtime that will never read one is not a harmless extra: it is somebody
  // believing an executor is set up, and the failure it produces ("why is it still not signed in?")
  // is far harder to trace than a save that names the field.
  if (credentialUse === "none") {
    throw new Error(
      `${where}.credential is not a setting this executor has — it authenticates itself, so no API ` +
        `key is used. Remove the field; sign in with the binary itself instead.`,
    );
  }
  if (typeof credential !== "string" || credential.length === 0) {
    throw new Error(`${where}.credential must be a non-empty string`);
  }
  if (/\s/.test(credential)) {
    throw new Error(
      `${where}.credential ('${credential}') must NAME a secret, not hold one — the value is looked up ` +
        `at run time from the keychain, a .env file, or the environment`,
    );
  }
}

function parseClaudeCode(raw: unknown, where: string): JairaClaudeCodeConfig | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`${where} must be an object`);
  const spec = raw as Record<string, unknown>;
  // `command` is listed so the SPECIFIC refusal below fires rather than the generic "not a setting":
  // someone who wrote it has a real misconception — that this adapter is a binary — and the message
  // that names the other one is worth far more than the shorter refusal.
  allowedFields(spec, ["enabled", "credential", "command", "shell"], where);
  checkExecutorFields(spec, where, "required");
  if (spec["command"] !== undefined) {
    throw new Error(
      `${where}.command is not a setting this executor has — it runs the SDK inside this process, ` +
        `so there is no binary to point at. Configure agents.claudeCli instead.`,
    );
  }
  return spec as JairaClaudeCodeConfig;
}

function parseClaudeCli(raw: unknown, where: string): JairaClaudeCliConfig | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`${where} must be an object`);
  const spec = raw as Record<string, unknown>;
  // Unknown fields are refused here as everywhere else. `models` used to be one of these blocks'
  // settings and is not any more — a limit on which models a route may run belongs to the route, and
  // silently accepting it here would leave someone believing a limit was in force that is not.
  // `credential` is listed for the reason `command` is on the SDK block: the specific refusal
  // explains that this runtime signs itself in, and the generic one would not.
  allowedFields(spec, ["enabled", "command", "credential", "shell"], where);
  checkExecutorFields(spec, where, "none");
  if (spec["command"] !== undefined && (typeof spec["command"] !== "string" || spec["command"].length === 0)) {
    throw new Error(`${where}.command must be a non-empty string`);
  }
  return spec as JairaClaudeCliConfig;
}

function parseAgents(raw: unknown): JairaAgentConfig {
  if (raw === undefined) return {};
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("config.agents must be an object");
  }
  const codex = parseCodexAgent((raw as Record<string, unknown>)["codex"]);
  const claudeCode = parseClaudeCode((raw as Record<string, unknown>)["claudeCode"], "config.agents.claudeCode");
  const claudeCli = parseClaudeCli((raw as Record<string, unknown>)["claudeCli"], "config.agents.claudeCli");
  const builtins = {
    ...(codex !== undefined ? { codex } : {}),
    ...(claudeCode !== undefined ? { claudeCode } : {}),
    ...(claudeCli !== undefined ? { claudeCli } : {}),
  };
  const list = (raw as Record<string, unknown>)["genericCli"];
  if (list === undefined) return builtins;
  if (!Array.isArray(list)) throw new Error("config.agents.genericCli must be an array");
  const genericCli = list.map((entry, i) => {
    const where = `config.agents.genericCli[${i}]`;
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`${where} must be an object`);
    }
    const spec = entry as Record<string, unknown>;
    if (typeof spec["command"] !== "string" || spec["command"].length === 0) {
      throw new Error(`${where}.command must be a non-empty string`);
    }
    if (spec["args"] !== undefined && !(Array.isArray(spec["args"]) && spec["args"].every((a) => typeof a === "string"))) {
      throw new Error(`${where}.args must be an array of strings`);
    }
    if (spec["prompt"] !== undefined && spec["prompt"] !== "argument" && spec["prompt"] !== "stdin") {
      throw new Error(`${where}.prompt must be "argument" or "stdin"`);
    }
    if (spec["name"] !== undefined && (typeof spec["name"] !== "string" || spec["name"].length === 0)) {
      throw new Error(`${where}.name must be a non-empty string`);
    }
    if (
      spec["env"] !== undefined &&
      (spec["env"] === null ||
        typeof spec["env"] !== "object" ||
        Array.isArray(spec["env"]) ||
        !Object.values(spec["env"] as Record<string, unknown>).every((v) => typeof v === "string"))
    ) {
      throw new Error(`${where}.env must be an object of strings`);
    }
    if (spec["mcp"] !== undefined) parseGenericCliMcp(spec["mcp"], `${where}.mcp`);
    allowedFields(spec, ["enabled", "credential", "name", "command", "args", "prompt", "env", "mcp", "shell"], where);
    checkExecutorFields(spec, where);
    return spec as unknown as JairaGenericCliAgent;
  });
  return { genericCli, ...builtins };
}

/** Check a generic CLI's `mcp` block — see {@link JairaGenericCliMcp}. */
function parseGenericCliMcp(raw: unknown, where: string): void {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`${where} must be an object`);
  const mcp = raw as Record<string, unknown>;
  if (mcp["args"] !== undefined && !(Array.isArray(mcp["args"]) && mcp["args"].every((a) => typeof a === "string"))) {
    throw new Error(`${where}.args must be an array of strings`);
  }
  const env = mcp["env"];
  if (env !== undefined && (env === null || typeof env !== "object" || Array.isArray(env) || !Object.values(env).every((v) => typeof v === "string"))) {
    throw new Error(`${where}.env must be an object of strings`);
  }
  const name = mcp["configName"];
  if (name !== undefined && (typeof name !== "string" || name.length === 0 || /[\\/]/.test(name) || name === "." || name === "..")) {
    throw new Error(`${where}.configName must be a file name, with no folder in it`);
  }
  if (mcp["builtinsOff"] !== undefined && typeof mcp["builtinsOff"] !== "boolean") throw new Error(`${where}.builtinsOff must be true or false`);
  const said = JSON.stringify([mcp["args"] ?? [], mcp["env"] ?? {}, mcp["config"] ?? null]);
  if (!said.includes(MCP_URL_PLACEHOLDER) && !said.includes(MCP_CONFIG_PLACEHOLDER)) {
    throw new Error(`${where} never names ${MCP_URL_PLACEHOLDER} or ${MCP_CONFIG_PLACEHOLDER}, so the binary would never learn where the tools are`);
  }
  if (mcp["config"] === undefined && said.includes(MCP_CONFIG_PLACEHOLDER)) {
    throw new Error(`${where} names ${MCP_CONFIG_PLACEHOLDER} but has no config to write there`);
  }
  allowedFields(mcp, ["args", "env", "config", "configName", "builtinsOff"], where);
}

/** The sandbox names codex accepts. Spelled out here so a typo is a config error rather than a
 *  silently-ignored flag value the agent then runs without. */
const CODEX_SANDBOXES = ["read-only", "workspace-write", "danger-full-access"];

function parseCodexAgent(raw: unknown): JairaCodexAgentConfig | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("config.agents.codex must be an object");
  }
  const spec = raw as Record<string, unknown>;
  allowedFields(spec, ["enabled", "command", "sandbox", "credential", "shell"], "config.agents.codex");
  checkExecutorFields(spec, "config.agents.codex");
  if (spec["command"] !== undefined && (typeof spec["command"] !== "string" || spec["command"].length === 0)) {
    throw new Error("config.agents.codex.command must be a non-empty string");
  }
  if (spec["sandbox"] !== undefined && !CODEX_SANDBOXES.includes(spec["sandbox"] as string)) {
    throw new Error(`config.agents.codex.sandbox must be one of ${CODEX_SANDBOXES.join(", ")}`);
  }
  return spec as JairaCodexAgentConfig;
}

function parseExecEnvironment(raw: unknown): JairaExecEnvironment {
  if (raw === undefined) return "windows";
  if (raw === "windows") return "windows";
  if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
    const fields = raw as Record<string, unknown>;
    // A container is only ever named by a workspace's own layer (the most specific one a project's
    // setup writes), so where layers merged it beside a machine's `wsl` it is the one meant.
    const container = fields["container"];
    if (container !== undefined) {
      if (typeof container !== "string" || container.length === 0) throw new Error("config.execEnvironment.container must name a container");
      const user = fields["user"];
      if (user !== undefined && (typeof user !== "string" || user.length === 0)) throw new Error("config.execEnvironment.user must name a user");
      const from = fields["from"];
      if (from !== undefined && from !== "devcontainer" && from !== "docker") throw new Error('config.execEnvironment.from must be "devcontainer" or "docker"');
      return { container, ...(typeof user === "string" ? { user } : {}), ...(from !== undefined ? { from: from as "devcontainer" | "docker" } : {}) };
    }
    const distro = fields["wsl"];
    if (typeof distro === "string" && distro.length > 0) return { wsl: distro };
  }
  throw new Error('config.execEnvironment must be "windows", { "wsl": "<distro>" } or { "container": "<name>" }');
}

/** True for a plain JSON object — the only thing worth merging key by key. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The registry name a generic-CLI entry is reached by, which is also its identity when layering. */
function genericCliName(entry: unknown): string {
  const name = isPlainObject(entry) ? entry["name"] : undefined;
  return typeof name === "string" && name.length > 0 ? name : "generic-cli";
}

/**
 * Lay one layer's `settings.json` over another's (DESIGN §3) — the project's over the shared root's,
 * and `personal-settings.json` over both; see `mergeConfigLayers` for the order.
 *
 * Merged as raw DOCUMENTS, before parsing, so validation sees exactly the configuration that will be
 * used and an error names a field rather than an internal merge artefact.
 *
 * Four rules, each chosen because the other reading is worse:
 *
 *  - **Objects merge key by key.** A project that sets only `models.default` must not lose the base's
 *    `agents` and `functions`, which is what a wholesale replace would do — and the reason to keep a
 *    shared root at all is that most projects override one or two things.
 *  - **Arrays replace.** Concatenating `workflows.path` would make the effective search order depend
 *    on a file the author is not reading, and a project could then never REMOVE a base entry.
 *  - **`agents.genericCli` merges by name.** It is the one array that is really a keyed map: the
 *    base defines the shared executors, and a project expects to add one or retune one, not to
 *    redeclare the set. An entry with a base name overrides it in place, keeping the base's order.
 *  - **`files.hidden` concatenates.** It is a list of RULES evaluated in order, last match wins
 *    (`./hiddenPaths`), and a layer's list is what it adds: the base's rules, then the project's.
 *    Replacing made a project that wanted one more folder hidden restate every rule under it — and
 *    a project that forgot one showed a database. A layer takes a rule back with `!pattern`.
 */
export function mergeConfigDocuments(base: unknown, project: unknown): unknown {
  const merged = mergeLayer(base, project);
  const under = hiddenListOf(base);
  const over = hiddenListOf(project);
  // Only when BOTH layers state a list is there anything to append: with one, the plain merge has
  // already carried it, and a list that is not an array is left for the parser to refuse by name.
  if (under === undefined || over === undefined || !isPlainObject(merged)) return merged;
  return { ...merged, files: { ...(merged["files"] as Record<string, unknown>), hidden: [...under, ...over] } };
}

/** `files.hidden` as a layer's document holds it, when it is a list — what {@link mergeConfigDocuments} appends. */
function hiddenListOf(doc: unknown): unknown[] | undefined {
  if (!isPlainObject(doc) || !isPlainObject(doc["files"])) return undefined;
  const hidden = doc["files"]["hidden"];
  return Array.isArray(hidden) ? hidden : undefined;
}

/** One level of {@link mergeConfigDocuments}: objects by key, arrays replace, `agents.genericCli` by name. */
function mergeLayer(base: unknown, project: unknown): unknown {
  if (!isPlainObject(base)) return project;
  if (!isPlainObject(project)) return base;
  const merged: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(project)) {
    const under = base[key];
    if (isPlainObject(under) && isPlainObject(value)) {
      merged[key] = mergeAgentBlock(key, under, value);
      continue;
    }
    merged[key] = value;
  }
  return merged;
}

/**
 * Lay any number of layers' documents over each other, WEAKEST FIRST — the built-in layer, then the
 * shared root, then the project, then whatever sits above those.
 *
 * {@link mergeConfigDocuments} folded, so every pair of adjacent layers obeys its three rules and a
 * layer added to the stack is one more element rather than one more nested call. An absent layer
 * (`undefined`, `null`) is an empty one. `undefined` only when every layer is absent.
 */
export function mergeConfigLayers(docs: readonly unknown[]): unknown {
  let merged: unknown = undefined;
  for (const doc of docs) if (doc !== undefined && doc !== null) merged = merged === undefined ? doc : mergeConfigDocuments(merged, doc);
  return merged;
}

/** `agents` is a plain object merge except for its one keyed array. */
function mergeAgentBlock(
  key: string,
  base: Record<string, unknown>,
  project: Record<string, unknown>,
): Record<string, unknown> {
  const merged = mergeLayer(base, project) as Record<string, unknown>;
  if (key !== "agents") return merged;
  const baseList = base["genericCli"];
  const projectList = project["genericCli"];
  if (!Array.isArray(baseList) || !Array.isArray(projectList)) return merged;
  const byName = new Map<string, unknown>(baseList.map((entry) => [genericCliName(entry), entry]));
  for (const entry of projectList) {
    const name = genericCliName(entry);
    const under = byName.get(name);
    byName.set(name, isPlainObject(under) && isPlainObject(entry) ? mergeLayer(under, entry) : entry);
  }
  return { ...merged, genericCli: [...byName.values()] };
}

/**
 * The route prefixes JaiRA knows how to REACH.
 *
 * Two families in one list, because a model id does not distinguish them and should not: the first
 * four are declarative-ai's serving routes (a provider fleet, a local server, in-process weights), the
 * rest are EXECUTORS — a coding agent answering the prompt itself. What a prefix selects is "who
 * answers", and the honest surface for that is one namespace (DESIGN §8.3).
 */
export const MODEL_ROUTE_KEYS = ["anthropic", "openai", "openrouter", "local", "embedded"] as const;

/** Which of a route's fields belong to it, so a misplaced one is refused rather than ignored. */
const ROUTE_FIELDS: Record<string, readonly string[]> = {
  anthropic: ["enabled", "credential"],
  openrouter: ["enabled", "credential"],
  local: ["enabled", "credential", "baseURL", "headers", "supportsStructuredOutputs", "serve"],
  embedded: ["enabled", "weights"],
};

function plainObject(value: unknown, where: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error(`${where} must be an object`);
  return value as Record<string, unknown>;
}

function stringMap(value: unknown, where: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(plainObject(value, where))) {
    if (typeof entry !== "string") throw new Error(`${where}.${key} must be a string`);
    out[key] = entry;
  }
  return out;
}

/**
 * Parse one route block.
 *
 * Unknown-for-this-route fields are an ERROR rather than being dropped, which is the opposite of how
 * the executor blocks are read — and deliberately so. A `baseURL` under `anthropic` is not a harmless
 * extra key: it is somebody configuring an endpoint that will never be consulted, and the failure it
 * produces later ("why is it still calling the public API?") is far harder to trace than a refused save
 * that names the field.
 */
function parseModelRoute(value: unknown, key: string): JairaModelRoute {
  const where = `config.models.routes.${key}`;
  const raw = plainObject(value, where);
  const allowed = ROUTE_FIELDS[key];
  if (allowed === undefined) {
    throw new Error(`${where} names an unknown route — expected one of ${MODEL_ROUTE_KEYS.join(", ")}`);
  }
  for (const field of Object.keys(raw)) {
    if (!allowed.includes(field)) {
      throw new Error(`${where}.${field} is not a setting the '${key}' route has — it takes ${allowed.join(", ")}`);
    }
  }
  const route: JairaModelRoute = {};
  if (raw["enabled"] !== undefined) {
    if (typeof raw["enabled"] !== "boolean") throw new Error(`${where}.enabled must be a boolean`);
    route.enabled = raw["enabled"];
  }
  if (raw["credential"] !== undefined) {
    const name = raw["credential"];
    if (typeof name !== "string" || name.length === 0) throw new Error(`${where}.credential must be a non-empty string`);
    if (/\s/.test(name)) {
      throw new Error(
        `${where}.credential '${name}' looks like a secret VALUE — it must NAME a secret (like ANTHROPIC_API_KEY), which is then resolved from the keychain, a .env file, or the environment`,
      );
    }
    route.credential = name;
  }
  if (raw["baseURL"] !== undefined) {
    if (typeof raw["baseURL"] !== "string" || raw["baseURL"].length === 0) throw new Error(`${where}.baseURL must be a non-empty string`);
    route.baseURL = raw["baseURL"];
  }
  if (raw["headers"] !== undefined) route.headers = stringMap(raw["headers"], `${where}.headers`);
  if (raw["supportsStructuredOutputs"] !== undefined) {
    if (typeof raw["supportsStructuredOutputs"] !== "boolean") throw new Error(`${where}.supportsStructuredOutputs must be a boolean`);
    route.supportsStructuredOutputs = raw["supportsStructuredOutputs"];
  }
  if (raw["serve"] !== undefined) {
    const serve = plainObject(raw["serve"], `${where}.serve`);
    if (typeof serve["command"] !== "string" || serve["command"].length === 0) {
      throw new Error(`${where}.serve.command must be a non-empty string`);
    }
    const spec: JairaLocalServerSpec = { command: serve["command"] };
    if (serve["args"] !== undefined) {
      if (!Array.isArray(serve["args"]) || serve["args"].some((a) => typeof a !== "string")) {
        throw new Error(`${where}.serve.args must be an array of strings`);
      }
      spec.args = serve["args"] as string[];
    }
    if (serve["env"] !== undefined) spec.env = stringMap(serve["env"], `${where}.serve.env`);
    if (serve["readyUrl"] !== undefined) {
      if (typeof serve["readyUrl"] !== "string") throw new Error(`${where}.serve.readyUrl must be a string`);
      spec.readyUrl = serve["readyUrl"];
    }
    if (serve["readyTimeoutMs"] !== undefined) {
      if (typeof serve["readyTimeoutMs"] !== "number") throw new Error(`${where}.serve.readyTimeoutMs must be a number`);
      spec.readyTimeoutMs = serve["readyTimeoutMs"];
    }
    route.serve = spec;
  }
  if (raw["weights"] !== undefined) {
    const weights: Record<string, JairaEmbeddedWeights> = {};
    for (const [id, entry] of Object.entries(plainObject(raw["weights"], `${where}.weights`))) {
      const w = plainObject(entry, `${where}.weights.${id}`);
      if (typeof w["modelPath"] !== "string" || w["modelPath"].length === 0) {
        throw new Error(`${where}.weights.${id}.modelPath must be a non-empty string`);
      }
      weights[id] = {
        modelPath: w["modelPath"],
        ...(typeof w["contextSize"] === "number" ? { contextSize: w["contextSize"] } : {}),
        ...(w["gpuLayers"] !== undefined ? { gpuLayers: w["gpuLayers"] as number | "auto" | "max" } : {}),
        ...(typeof w["sequences"] === "number" ? { sequences: w["sequences"] } : {}),
      };
    }
    route.weights = weights;
  }
  return route;
}

/** Parse the `models` block: the default id, how each route is reached, and the named presets. */
function parseModels(value: unknown): JairaModelConfig {
  if (value === undefined) return {};
  const raw = plainObject(value, "config.models");
  const models: JairaModelConfig = {};

  if (raw["routes"] !== undefined) {
    const routes: Record<string, JairaModelRoute> = {};
    for (const [key, entry] of Object.entries(plainObject(raw["routes"], "config.models.routes"))) {
      routes[key] = parseModelRoute(entry, key);
    }
    models.routes = routes;
  }

  if (raw["presets"] !== undefined) {
    const presets: Record<string, Record<string, JsonValue>> = {};
    const block = plainObject(raw["presets"], "config.models.presets");
    for (const [name, entry] of Object.entries(block)) {
      const at = `config.models.presets.${name}`;
      // The name first: a preset spelled like a model id would make every model field that names it
      // ambiguous (`presetModels.ts`), and that is a property of the name, not of what it holds.
      const badName = presetNameRefusal(name);
      if (badName !== undefined) throw new Error(`${at}: ${badName}`);
      presets[name] = plainObject(entry, at) as Record<string, JsonValue>;
      if (presets[name]["model"] === undefined) continue;
      // A candidate is a MODEL. One naming another preset would be a preset of presets, which nothing
      // resolves — refused here, where the whole block is in view, rather than at the call.
      for (const id of candidatesOf(parsePresetModel(presets[name]["model"], `${at}.model`))) {
        if (Object.prototype.hasOwnProperty.call(block, id)) {
          throw new Error(`${at}.model names the preset '${id}' — a preset's model is a model id, not another preset`);
        }
      }
    }
    models.presets = presets;
  }
  return models;
}

export function parseConfig(raw: unknown): JairaConfig {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("config must be a JSON object");
  }
  const cfg = raw as Record<string, unknown>;

  const models = parseModels(cfg["models"]);
  return {
    models,
    memo: parseMemo(cfg["memo"]),
    artifacts: parseArtifacts(cfg["artifacts"]),
    ...(cfg["processes"] !== undefined ? { processes: parseProcesses(cfg["processes"])! } : {}),
    storage: parseStorage(cfg["storage"]),
    execEnvironment: parseExecEnvironment(cfg["execEnvironment"]),
    agents: parseAgents(cfg["agents"]),
    executors: parseExecutorDefinitions(cfg["executors"]),
    workflows: parseWorkflows(cfg["workflows"]),
    files: parseFiles(cfg["files"]),
    integrations: parseIntegrations(cfg["integrations"]),
    autopilot: parseAutopilot(cfg["autopilot"]),
    limits: parseLimits(cfg["limits"]),
    archive: parseArchive(cfg["archive"]),
    desktop: parseDesktop(cfg["desktop"]),
    conversations: parseConversations(cfg["conversations"]),
    updates: parseUpdates(cfg["updates"]),
    engine: parseEngineConfig(cfg["engine"]),
    functions: parseFunctions(cfg["functions"]),
    mcp: parseMcp(cfg["mcp"]),
    appearance: parseAppearanceConfig(cfg["appearance"]),
    events: parseEvents(cfg["events"]),
    permissions: parsePermissions(cfg["permissions"]),
  };
}

/**
 * Parse the Files-tree block.
 *
 * Strict, like every other block here: a mis-typed `hidden` is a folder that silently keeps showing,
 * and the whole reason this setting exists is that a silent no-op went unnoticed for months. An
 * entry is required to be a non-empty string, so `""` — which globs to "match nothing" and reads as
 * "hide nothing" — is refused rather than quietly ignored.
 */
function parseFiles(raw: unknown): JairaFilesConfig {
  if (raw === undefined) return {};
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("config.files must be an object");
  }
  const hidden = (raw as Record<string, unknown>)["hidden"];
  if (hidden === undefined) return {};
  if (!Array.isArray(hidden)) throw new Error("config.files.hidden must be an array of glob patterns");
  return {
    hidden: hidden.map((entry, i) => {
      if (typeof entry !== "string" || entry.trim().length === 0) {
        throw new Error(`config.files.hidden[${i}] must be a non-empty string`);
      }
      return entry.trim();
    }),
  };
}

/**
 * One event's settings (decision 0010 §2).
 *
 * `enabled` is the answer for every remote; `remotes` overrides it for a remote by name, either way —
 * `{ enabled: true, remotes: { mirror: false } }` watches every remote but the mirror, and
 * `{ enabled: false, remotes: { origin: true } }` watches origin alone. Nothing here says WHERE: the
 * remotes are the project's own `.git/config`'s, each picking its connection by host.
 */
export interface JairaEventSetting {
  /** On: the built-in layer switches every event on, and a layer turns one off. Absent in every layer is off. */
  enabled: boolean;
  /**
   * Branch globs, for the `git.*` events only: a push's branch, the branch checks ran for, a merge
   * request's TARGET branch. Absent means every branch. Replaces a weaker layer's list, never adds to it.
   */
  branches?: string[];
  /** Per remote name, on or off — over `enabled`. For the `git.*` events only. */
  remotes?: Record<string, boolean>;
}

/** The `events` block: only the events a layer stated (the built-in layer states every one, on); an event not here is off. */
export type JairaEventsConfig = Partial<Record<EventName, JairaEventSetting>>;

/**
 * Parse the `events` block. Strict like every block here: an event name mistyped is an automation
 * that never fires and never says why, so it is refused naming the events there are; and `branches`
 * and `remotes` on a `task.*` event are refused rather than ignored, since JaiRA's own events have
 * neither.
 */
function parseEvents(raw: unknown): JairaEventsConfig {
  if (raw === undefined) return {};
  const block = plainObject(raw, "config.events");
  const out: JairaEventsConfig = {};
  for (const [name, value] of Object.entries(block)) {
    if (!isEventName(name)) {
      throw new Error(`config.events["${name}"] is not an event — the events are ${EVENT_NAMES.join(", ")}`);
    }
    const where = `config.events["${name}"]`;
    const entry = plainObject(value, where);
    const git = EVENT_SPECS[name].group === "remote";
    allowedFields(entry, git ? ["enabled", "branches", "remotes"] : ["enabled"], where);
    const enabled = entry["enabled"];
    if (enabled !== undefined && typeof enabled !== "boolean") throw new Error(`${where}.enabled must be true or false`);
    const setting: JairaEventSetting = { enabled: enabled ?? false };
    if (entry["branches"] !== undefined) {
      const branches = entry["branches"];
      if (!Array.isArray(branches) || branches.length === 0) {
        throw new Error(`${where}.branches must be a non-empty array of branch globs — leave it out for every branch`);
      }
      setting.branches = branches.map((branch, i) => {
        if (typeof branch !== "string" || branch.trim().length === 0) throw new Error(`${where}.branches[${i}] must be a non-empty string`);
        return branch.trim();
      });
    }
    if (entry["remotes"] !== undefined) {
      const remotes: Record<string, boolean> = {};
      for (const [remote, on] of Object.entries(plainObject(entry["remotes"], `${where}.remotes`))) {
        if (typeof on !== "boolean") throw new Error(`${where}.remotes.${remote} must be true or false`);
        remotes[remote] = on;
      }
      setting.remotes = remotes;
    }
    out[name] = setting;
  }
  return out;
}

/** An event switched on for a remote, and the branches it is limited to (absent: every branch). */
export interface EnabledEvent {
  name: EventName;
  branches?: string[];
}

/**
 * Whether an event is on — for a `git.*` event, on the remote named (its `remotes` entry, else
 * `enabled`); for a `task.*` event, `enabled` alone. Whether the remote has a signed-in connection is
 * not this function's question: a remote with none is not watched at all.
 */
export function isEventEnabled(config: Pick<JairaConfig, "events">, name: EventName, remote?: string): boolean {
  const setting = config.events[name];
  if (setting === undefined) return false;
  const override = remote === undefined ? undefined : setting.remotes?.[remote];
  return override ?? setting.enabled;
}

/** The `git.*` events on for one remote, in {@link EVENT_NAMES}' order, each with its branch globs. */
export function enabledEvents(config: Pick<JairaConfig, "events">, remote: string): EnabledEvent[] {
  return EVENT_NAMES.filter((name) => EVENT_SPECS[name].group === "remote" && isEventEnabled(config, name, remote)).map((name) => {
    const branches = config.events[name]?.branches;
    return branches === undefined ? { name } : { name, branches: [...branches] };
  });
}

/**
 * Parse the named executor trees (`./executorTree`).
 *
 * What is stored is an OVERLAY, so almost everything is optional and an absent field means "derive
 * it" rather than "no value". What the parser is strict about is what is PRESENT: a mis-spelled node
 * field is a setting that silently is not there, on a tree whose whole job is to be explicit.
 *
 * Recursive, because the tree is: a router's routes are prompt nodes, and one of those may be a
 * router again.
 */
function parseExecutorDefinitions(raw: unknown): Record<string, JairaOperationNode> {
  if (raw === undefined) return {};
  const map = plainObject(raw, "config.executors");
  const out: Record<string, JairaOperationNode> = {};
  for (const [name, entry] of Object.entries(map)) {
    const where = `config.executors.${name}`;
    if (name.includes("/")) {
      throw new Error(`${where} must not contain '/' — an executor's name IS a model prefix, and a prefix ends at the first slash`);
    }
    out[name] = parseOperationNode(entry, where);
  }
  return out;
}

/** The top of the tree: dispatch on the kind of operation. */
function parseOperationNode(raw: unknown, where: string): JairaOperationNode {
  const spec = plainObject(raw, where);
  allowedFields(spec, ["kind", "description", "function", "prompt", "steps", "scopes"], where);
  if (spec["kind"] !== undefined && spec["kind"] !== "operation") {
    throw new Error(`${where}.kind must be "operation" — it is the top of the tree, which dispatches prompt ops from function ops`);
  }
  if (spec["description"] !== undefined && (typeof spec["description"] !== "string" || spec["description"].length === 0)) {
    throw new Error(`${where}.description must be a non-empty string`);
  }
  return {
    kind: "operation",
    ...(spec["description"] !== undefined ? { description: spec["description"] as string } : {}),
    ...(spec["function"] !== undefined ? { function: parseFunctionNode(spec["function"], `${where}.function`) } : {}),
    ...(spec["prompt"] !== undefined ? { prompt: parsePromptNode(spec["prompt"], `${where}.prompt`) } : {}),
    ...(spec["steps"] !== undefined ? { steps: parseExecutorSteps(spec["steps"], `${where}.steps`) } : {}),
    ...(spec["scopes"] !== undefined ? { scopes: parseScopes(spec["scopes"], `${where}.scopes`) } : {}),
  };
}

function parseFunctionNode(raw: unknown, where: string): JairaOperationNode["function"] {
  const spec = plainObject(raw, where);
  allowedFields(spec, ["kind", "rules", "steps", "scopes"], where);
  if (spec["kind"] !== undefined && spec["kind"] !== "function") throw new Error(`${where}.kind must be "function"`);
  if (spec["rules"] !== undefined) {
    for (const [i, rule] of patternList(spec["rules"], `${where}.rules`).entries()) {
      if (parseFunctionRule(rule) === undefined) {
        throw new Error(`${where}.rules[${i}] ('${rule}') is not a rule — write everything, nothing, +name or -name`);
      }
    }
  }
  return {
    kind: "function",
    ...(spec["rules"] !== undefined ? { rules: patternList(spec["rules"], `${where}.rules`) } : {}),
    ...(spec["steps"] !== undefined ? { steps: parseExecutorSteps(spec["steps"], `${where}.steps`) } : {}),
    ...(spec["scopes"] !== undefined ? { scopes: parseScopes(spec["scopes"], `${where}.scopes`) } : {}),
  };
}

/**
 * A prompt node — a router, a provider, or an agent.
 *
 * The kind may be ABSENT at the top of the prompt half, where it is derived as the router: that is
 * the shape a fresh install gets, and demanding it be written down would mean every project stating
 * the one thing it never wants to change.
 */
function parsePromptNode(raw: unknown, where: string, position: "top" | "route" = "top"): JairaPromptNode {
  const spec = plainObject(raw, where);
  // At the TOP of the prompt half, an absent kind is the router — the shape a fresh install gets, and
  // the one nobody should have to state. Inside `routes`, an absent kind is a LEAF whose identity the
  // PREFIX already gives: a node under `routes.anthropic` is that provider, and writing it down would
  // be writing down what the key says. Resolution supplies it either way.
  const stated = spec["kind"];
  const kind = stated ?? (position === "top" ? "router" : "leaf");
  if (kind !== "router" && kind !== "provider" && kind !== "agent" && kind !== "leaf") {
    throw new Error(`${where}.kind must be one of router, provider, agent`);
  }

  if (kind === "leaf") {
    // Neither name is required — the route key supplies it — so both are permitted and only their
    // shape is checked. A field belonging to neither is still refused.
    allowedFields(spec, ["provider", "agent", "model", "allow", "defaults", "steps", "scopes"], where);
    return leafFields(spec, where, undefined) as JairaPromptNode;
  }

  if (kind === "router") {
    allowedFields(spec, ["kind", "defaults", "routes", "fallback", "steps", "scopes"], where);
    const routes: Record<string, JairaPromptNode> = {};
    for (const [prefix, entry] of Object.entries(plainObject(spec["routes"] ?? {}, `${where}.routes`))) {
      if (prefix.includes("/")) {
        throw new Error(`${where}.routes.${prefix} must not contain '/' — a route key IS a model prefix`);
      }
      routes[prefix] = parsePromptNode(entry, `${where}.routes.${prefix}`, "route");
    }
    return {
      kind: "router",
      ...(spec["defaults"] !== undefined
        ? { defaults: plainObject(spec["defaults"], `${where}.defaults`) as Record<string, JsonValue> }
        : {}),
      ...(Object.keys(routes).length > 0 ? { routes } : {}),
      ...(spec["fallback"] !== undefined ? { fallback: parsePromptNode(spec["fallback"], `${where}.fallback`) } : {}),
      ...(spec["steps"] !== undefined ? { steps: parseExecutorSteps(spec["steps"], `${where}.steps`) } : {}),
    ...(spec["scopes"] !== undefined ? { scopes: parseScopes(spec["scopes"], `${where}.scopes`) } : {}),
    };
  }

  const target = kind === "provider" ? "provider" : "agent";
  allowedFields(spec, ["kind", target, "model", "allow", "defaults", "steps", "scopes"], where);
  return { kind, ...leafFields(spec, where, target) } as JairaPromptNode;
}

/** The settings a provider node and an agent node share, plus whichever name they carry. */
function leafFields(
  spec: Record<string, unknown>,
  where: string,
  target: "provider" | "agent" | undefined,
): Record<string, unknown> {
  const names: Array<"provider" | "agent"> = target === undefined ? ["provider", "agent"] : [target];
  for (const field of [...names, "model"]) {
    if (spec[field] !== undefined && (typeof spec[field] !== "string" || (spec[field] as string).length === 0)) {
      throw new Error(`${where}.${field} must be a non-empty string`);
    }
  }
  const owner = names.map((n) => spec[n]).find((v): v is string => typeof v === "string");
  const model = spec["model"] as string | undefined;
  // The node's own name is the prefix, so a prefixed model would be doubled — `claude-cli/opus` on a
  // node whose agent is `claude-cli` reaches the binary as a model nothing knows.
  if (owner !== undefined && model !== undefined && model.startsWith(`${owner}/`)) {
    throw new Error(
      `${where}.model ('${model}') must be the model as it is known there ('${model.slice(owner.length + 1)}') — ` +
        `the route's own name is already the prefix`,
    );
  }
  return {
    ...Object.fromEntries(names.filter((n) => spec[n] !== undefined).map((n) => [n, spec[n]])),
    ...(model !== undefined ? { model } : {}),
    ...(spec["allow"] !== undefined ? { allow: patternList(spec["allow"], `${where}.allow`) } : {}),
    ...(spec["defaults"] !== undefined
      ? { defaults: plainObject(spec["defaults"], `${where}.defaults`) as Record<string, JsonValue> }
      : {}),
    ...(spec["steps"] !== undefined ? { steps: parseExecutorSteps(spec["steps"], `${where}.steps`) } : {}),
    ...(spec["scopes"] !== undefined ? { scopes: parseScopes(spec["scopes"], `${where}.scopes`) } : {}),
  };
}

/** Refuse a field this node does not have, naming the ones it does. */
function allowedFields(spec: Record<string, unknown>, allowed: string[], where: string): void {
  for (const field of Object.keys(spec)) {
    if (!allowed.includes(field)) {
      throw new Error(`${where}.${field} is not a setting — it takes ${allowed.join(", ")}`);
    }
  }
}

/** A non-empty list of non-empty patterns. Empty would be a limit that admits nothing, never meant. */
function patternList(raw: unknown, where: string): string[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error(`${where} must be a non-empty array of patterns`);
  return raw.map((entry, i) => {
    if (typeof entry !== "string" || entry.trim().length === 0) {
      throw new Error(`${where}[${i}] must be a non-empty string`);
    }
    return entry;
  });
}

function parseExecutorSteps(raw: unknown, where: string): JairaExecutorSteps {
  const map = plainObject(raw, where);
  const out: Record<string, unknown> = {};
  for (const [name, entry] of Object.entries(map)) {
    const step = EXECUTOR_STEPS.find((s) => s.name === name);
    if (step === undefined) {
      throw new Error(`${where}.${name} is not a step — the stack is built from ${EXECUTOR_STEPS.map((s) => s.name).join(", ")}`);
    }
    out[name] = checkAgainstSchema(entry, step.schema, `${where}.${name}`);
  }
  return out as JairaExecutorSteps;
}

/**
 * Check a value against one of the step schemas — the small subset those schemas actually use.
 *
 * Deliberately not a general JSON Schema validator: `@declarative-ai/validate` is one and it is
 * Node-only, while this file is in everyone's bundle. What the step schemas use is objects, numbers,
 * booleans, strings and `required`, so that is what this reads. Anything richer belongs in a schema
 * these are not, and would be a reason to move the check rather than to grow this.
 */
function checkAgainstSchema(value: unknown, schema: Record<string, JsonValue>, where: string): Record<string, unknown> {
  const spec = plainObject(value, where);
  const properties = (schema["properties"] ?? {}) as Record<string, Record<string, JsonValue>>;
  for (const field of Object.keys(spec)) {
    if (properties[field] === undefined) {
      throw new Error(`${where}.${field} is not a setting — it takes ${Object.keys(properties).join(", ")}`);
    }
  }
  for (const required of (schema["required"] ?? []) as string[]) {
    if (spec[required] === undefined) throw new Error(`${where}.${required} is required`);
  }
  for (const [field, sub] of Object.entries(properties)) {
    const held = spec[field];
    if (held === undefined) continue;
    if (sub["type"] === "object") {
      checkAgainstSchema(held, sub, `${where}.${field}`);
      continue;
    }
    if (sub["type"] === "number" && (typeof held !== "number" || !Number.isFinite(held))) {
      throw new Error(`${where}.${field} must be a number`);
    }
    if (sub["type"] === "boolean" && typeof held !== "boolean") throw new Error(`${where}.${field} must be a boolean`);
    if (sub["type"] === "string" && (typeof held !== "string" || held.length === 0)) {
      throw new Error(`${where}.${field} must be a non-empty string`);
    }
  }
  return spec;
}

/**
 * `scopes` on an executor node — WHERE anything running under it may act.
 *
 * Validated rather than passed through, and strictly, because this is the one config block whose
 * mistakes fail OPEN in the reader's imagination: a typo'd key is a sandbox somebody believes they
 * have. `{"paths": …}` instead of `{"path": …}` would parse as a scope naming no place, match
 * nothing, and — since unmatched denies — quietly refuse everything under it, which reads as "the
 * tool is broken" rather than "the table is wrong". Refusing the key by name says which it is.
 *
 * `path` and `url` are exclusive: a scope is about a location in a filesystem or a location on the
 * network, and one entry claiming both would have to be resolved twice with no rule for combining
 * the answers.
 */
function parseScopes(raw: unknown, where: string): Scope[] {
  if (!Array.isArray(raw)) throw new Error(`${where} must be an array of scopes`);
  return raw.map((entry, i) => {
    const at = `${where}[${i}]`;
    const spec = plainObject(entry, at);
    allowedFields(spec, ["path", "url", "tools", "default"], at);
    const path = spec["path"];
    const url = spec["url"];
    if (path !== undefined && url !== undefined) {
      throw new Error(`${at} names both a path and a url — a scope is about one place, and there is no rule for combining two`);
    }
    if (path === undefined && url === undefined) {
      throw new Error(`${at} names no place — a scope needs a \`path\` glob or a \`url\` glob`);
    }
    if (path !== undefined && (typeof path !== "string" || path.trim() === "")) {
      throw new Error(`${at}.path must be a non-empty glob`);
    }
    if (url !== undefined && (typeof url !== "string" || url.trim() === "")) {
      throw new Error(`${at}.url must be a non-empty glob`);
    }
    if (spec["tools"] === undefined && spec["default"] === undefined) {
      // A scope saying nothing about anything is inert, and inert is indistinguishable from a rule
      // somebody meant to write — so it is refused rather than kept as decoration.
      throw new Error(`${at} says nothing — give it \`tools\`, a \`default\`, or remove it`);
    }
    return {
      ...(typeof path === "string" ? { path } : {}),
      ...(typeof url === "string" ? { url } : {}),
      ...(spec["tools"] !== undefined ? { tools: parseScopeModes(spec["tools"], `${at}.tools`) } : {}),
      ...(spec["default"] !== undefined ? { default: parseScopeMode(spec["default"], `${at}.default`) } : {}),
    };
  });
}

function parseScopeModes(raw: unknown, where: string): Record<string, PermissionMode> {
  const spec = plainObject(raw, where);
  const out: Record<string, PermissionMode> = {};
  for (const [tool, mode] of Object.entries(spec)) out[tool] = parseScopeMode(mode, `${where}.${tool}`);
  return out;
}

function parseScopeMode(raw: unknown, where: string): PermissionMode {
  if (typeof raw !== "string" || !PERMISSION_MODES.includes(raw as PermissionMode)) {
    throw new Error(`${where} must be one of ${PERMISSION_MODES.join(", ")}`);
  }
  return raw as PermissionMode;
}
