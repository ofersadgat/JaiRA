/**
 * The executor inventory as the UI sees it (DESIGN §8.1, §8.2).
 *
 * Types only, and in `shared` rather than `runtime`, because the renderer renders this list and
 * `runtime` is Node-only — importing it into the renderer's graph would break the bundle. The
 * behaviour that produces these values lives in `@jaira/runtime`'s `executors.ts`.
 */

import type { Pick as NamePick } from "@declarative-ai/llm/names";
import type { JairaOperationNode } from "./executorTree";
import type { ForgeCheck } from "./forge";
import type { JsonValue } from "@declarative-ai/json";
import type { InstallChoice, InstallCommandShown, InstallMethod, InstallOutcome, InstallStepShown } from "@declarative-ai/tools-setup";
import { AGENT_ROUTE_TITLES, GIT_CLI_NAMES } from "@mist-weaver-framework/connections/agent-catalog";
import type {
  AgentAccount,
  AgentInstall,
  AgentInstallCommand,
  AgentInstallMethod,
  AgentInstallRequest,
  CredentialUse,
  GitCliName,
  InstallWay,
  ProbeStatus,
  ProgramProbe,
} from "@mist-weaver-framework/connections/agent-catalog";
import { agentDownOf as programDownOf } from "@mist-weaver-framework/connections/agent-sign-in";

// What an agent or a git program is, how it got here and who it is signed in as: the framework's
// (`@mist-weaver-framework/connections`), which every app over it checks its agents with.
export type { AgentAccount, AgentInstall, AgentInstallCommand, AgentInstallMethod, AgentInstallRequest, CredentialUse, GitCliName, InstallWay, ProbeStatus };
export { GIT_CLI_NAMES };

/** How an executor is driven, which decides what a health check can even observe. */
export type ExecutorKind = "sdk" | "cli" | "codex" | "generic";


/**
 * One editable field of an executor — what the runtime IS, and nothing about which models it runs.
 *
 * Model limits used to live here too. They moved to the executor TREE's route node, because that is
 * what they are about: a limit on a route, not on the binary underneath it.
 */
export type ExecutorField =
  | "name"
  | "command"
  | "credential"
  | "sandbox"
  | "args"
  | "prompt"
  | "env";

/**
 * What each KIND of executor is, and what it can be configured with.
 *
 * One table rather than a `switch` per surface, because "which fields does codex have" was being
 * answered independently by the config parser, the form, and the probe — three answers that drifted.
 * A kind that gains a field gains it everywhere from here.
 */
export interface ExecutorKindSpec {
  label: string;
  /** One line, addressed to someone deciding whether they want this executor at all. */
  hint: string;
  /** The settings this kind actually has, in the order a form should offer them. */
  fields: ExecutorField[];
  /** Whether this runtime uses an API key at all — see {@link CredentialUse}. */
  credential: CredentialUse;
  /** The variable a `required`/`optional` key is conventionally kept under. A suggestion only. */
  suggestedCredential?: string;
}

/**
 * The four kinds, and the deliberately different shapes they take.
 *
 * `sdk` and `cli` are both Claude and they are NOT the same form: the in-process SDK is an API client
 * and needs a key; the CLI is a program that already knows who its user is and needs a path. Treating
 * them as one "executor" with one generic block is what produced a settings screen asking for an
 * Anthropic key in order to run a binary that would have ignored it.
 */
export const EXECUTOR_KINDS: Record<ExecutorKind, ExecutorKindSpec> = {
  sdk: {
    label: "in-process SDK",
    hint: "The Claude Agent SDK, running inside this process. Needs an API key and the npm package.",
    fields: ["credential"],
    credential: "required",
    suggestedCredential: "ANTHROPIC_API_KEY",
  },
  cli: {
    label: "Claude CLI",
    hint: "The `claude` binary, on its own subscription — it signs itself in, so no API key is used.",
    fields: ["command"],
    credential: "none",
  },
  codex: {
    label: "Codex CLI",
    hint: "The `codex` binary. Signs itself in, or uses a key when one is named. Enforces policy through its sandbox.",
    fields: ["command", "sandbox", "credential"],
    credential: "optional",
    suggestedCredential: "OPENAI_API_KEY",
  },
  generic: {
    label: "a CLI agent",
    hint: "Any other coding-agent binary, driven by an argv template. Enforces no policy of its own.",
    fields: ["name", "command", "args", "prompt", "env", "credential"],
    credential: "optional",
  },
};

/**
 * What the settings screen calls each built-in executor. The registry name (`claude-code`) stays the
 * id a state and a model prefix use; this is only the word a person reads. Not "Claude Code" for the
 * SDK route: Anthropic's Agent SDK branding guidelines refuse that name for an SDK integration and
 * offer "Claude" in a menu already labeled Agents. The agent CLIs' are the framework's catalog's.
 */
export const EXECUTOR_TITLES: Readonly<Record<string, string>> = {
  "claude-code": "Claude",
  ...AGENT_ROUTE_TITLES,
};

/**
 * The agent CLIs JaiRA ships set up as generic CLIs — `builtin/settings.json`'s `agents.genericCli`,
 * the bottom configuration layer — and what each is, for its row. Generic because none has an adapter
 * of its own: each is driven by an argv template, so none enforces JaiRA's permissions (DESIGN §16).
 * A built-in one can be turned off and its arguments changed, but not removed. `credential` is the
 * variable its binary reads a key from — what its key box suggests, and what a stored key is handed
 * to it as; none for one whose keys are per provider (OpenCode).
 */
export const BUILTIN_GENERIC_AGENTS: Readonly<Record<string, { hint: string; credential?: string }>> = {
  "gemini-cli": {
    hint: "Google's `gemini` binary, now for Gemini Code Assist and paid API keys — individual plans moved to Antigravity CLI. Run headless (`gemini -p`) with edits approved and shell commands not. Signs itself in, or reads GEMINI_API_KEY. Under a permission set its own tools are off and it works through JaiRA's, each checked.",
    credential: "GEMINI_API_KEY",
  },
  "antigravity-cli": {
    hint: "Google's `agy` binary, run headless (`agy -p`) with edits accepted and anything else declined. Sign in once by running `agy` in a terminal — or a GEMINI_API_KEY, with `modelProvider: \"gemini\"` in its own settings. A generic CLI: it enforces none of JaiRA's permissions.",
    credential: "GEMINI_API_KEY",
  },
  "muse-code": {
    hint: "Meta's `muse` binary, run headless (`muse exec`) in its own sandbox without asking. Signs itself in with `muse login`, or reads META_API_KEY. A generic CLI: it enforces none of JaiRA's permissions.",
    credential: "META_API_KEY",
  },
  opencode: {
    hint: "The `opencode` binary, run headless (`opencode run`) with whatever provider it is signed in to (`opencode auth login`). Under a permission set its own tools are off and it works through JaiRA's, each checked.",
  },
};

/** Which link of the secret chain supplied a credential. */
export type SecretSource =
  | "keychain"
  | "project-jaira-env-local"
  | "project-jaira-env"
  | "project-env-local"
  | "project-env"
  | "base-env-local"
  | "base-env"
  | "environment";

/**
 * Where a secret came from — deliberately WITHOUT the value.
 *
 * This is the shape that crosses IPC. The renderer needs to tell a user that their key was found
 * and which file it came from; it never needs the key, so it never receives one.
 */
export interface SecretOrigin {
  source: SecretSource;
  /** The file that supplied it, for the six file-backed sources. */
  file?: string;
}

/** One executor as configured, before anything is checked. */
export interface ExecutorInfo {
  /** The registry name a state's `function` uses. */
  name: string;
  kind: ExecutorKind;
  /** False when config turned it off — it is not registered at all. */
  enabled: boolean;
  /** The binary, for the kinds that have one. */
  command?: string;
  /** The secret this executor's credential is looked up under, when config names one. */
  credential?: string;
  /**
   * Whether this runtime uses a key at all — {@link EXECUTOR_KINDS}, carried on the instance.
   *
   * Carried rather than re-derived because every consumer needs it and the kind table lives in one
   * package: the probe decides whether a missing key is a failure, and the form decides whether to
   * offer the box, from this one field.
   */
  credentialUse: CredentialUse;
  /** What the runtime can enforce of the project's policy (DESIGN §8.2). */
  policyEnforcement: "callback" | "config" | "none";
  /** Set for a built-in whose behaviour config also tunes, e.g. codex's sandbox. */
  sandbox?: string;
}

/**
 * What a health check concluded: the framework's {@link ProgramProbe} (`not-checked` is not `ok`;
 * `needs-sign-in` is a warning, not a failure), with where an executor's named key was found.
 */
export interface ProbeResult extends ProgramProbe {
  /** Where the named credential resolved from — never the value. */
  credential?: SecretOrigin;
  /** Set when config names a credential and nothing in the chain supplies it. */
  credentialMissing?: string;
}

/**
 * Every way a tool is installed — an agent's ({@link AgentInstallMethod}), and the ones a project's setup
 * adds: the Linux system package managers and the version managers. `@declarative-ai/tools-setup`'s.
 */
export type { InstallMethod };

// A command an install runs, a step of one as shown before it runs, and a row of the install menu:
// `@declarative-ai/tools-setup`'s.
export type { InstallChoice, InstallCommandShown, InstallStepShown };

/** The request an install sends for a way: none (the update), the way, or the path through the menu. */
export function installRequestOf(way: InstallWay | undefined): AgentInstallRequest {
  if (way === undefined) return {};
  return typeof way === "string" ? { method: way as AgentInstallMethod } : { choice: [...way] };
}

/**
 * What an install or update came to. `path` is where the binary is now, and `onPath` whether the bare
 * command reaches it from this app — false is an install that worked and a command that still will not.
 */
export type AgentInstallOutcome = InstallOutcome;

/**
 * Why an agent a check looked at cannot answer, in words for the person — or `undefined` when it can,
 * or when nothing says it cannot (no check, `not-checked`, `disabled`: a disabled agent is no route).
 * The framework's sentence, under the agent's title here (the SDK route is "Claude").
 *
 * One sentence for every place that says it: the call a run makes to that agent is refused with it, the
 * composer's model chip carries it, and the line over the composer says it. `signIn` says the fix is a
 * sign-in, which the composer and the conversation offer as a button.
 */
export function agentDownOf(probe: ProbeResult | undefined): { why: string; signIn: boolean; again?: boolean } | undefined {
  return programDownOf(probe, probe !== undefined ? EXECUTOR_TITLES[probe.name] : undefined);
}

/** Of these checks, the agents that cannot answer, and why ({@link agentDownOf}) — what a tree's `unavailable` takes. */
export function downAgentsOf(probes: readonly ProbeResult[]): Record<string, string> {
  const down: Record<string, string> = {};
  for (const probe of probes) {
    const said = agentDownOf(probe);
    if (said !== undefined) down[probe.name] = said.why;
  }
  return down;
}

/** What a sign-in or sign-out came to: done, or the binary's own words for why not. */
export type { SignInOutcome } from "@mist-weaver-framework/connections/agent-sign-in";

/**
 * The `method` of a claude sign-in that is the long-lived token JaiRA keeps (`claude setup-token`)
 * rather than the CLI's own login — the one Log out removes from JaiRA's keychain, and the one a
 * refusal is fixed by making anew.
 */
export const CLAUDE_TOKEN_METHOD = "setup-token";
/** What that sign-in is called where claude names no account for it. */
export const CLAUDE_TOKEN_LABEL = "Long-lived token";


/**
 * Everything the app observed about who can answer a prompt, and when it looked.
 *
 * One snapshot rather than two independent probe maps because it is read as one question — *what can
 * run here right now?* — and because the answer includes {@link AvailabilitySnapshot.defaultModel},
 * which is derived from BOTH halves and would otherwise be recomputed differently by each caller.
 */
export interface AvailabilitySnapshot {
  /** Provider routes, keyed in `MODEL_ROUTE_KEYS` order. */
  routes: ProbeResult[];
  /** Executors, in inventory order. */
  executors: ProbeResult[];
  /** Forge connections, in configuration order — each checked by asking its host who the token is. */
  forges?: ForgeCheck[];
  /**
   * The git programs where agents run, in {@link GIT_CLI_NAMES} order — each a `--version` and where its
   * binary lives, as an agent's is. `name` is the program.
   */
  gitClis?: ProbeResult[];
  /**
   * The DEFAULT executor, resolved — the whole tree, derived from what the checks above found.
   *
   * The tree rather than a chosen model id, because a model id could never be the answer: it cannot
   * route, and a default naming an agent was invisible to the routing that has to happen first. What
   * a state with no model of its own gets is this executor.
   */
  tree?: JairaOperationNode;
  /**
   * The same tree over every CONFIGURED route, working or not — what a family's line is judged
   * against (`modelAvailabilityIn`), so one whose route the check found signed out can say so rather
   * than read as a model nothing here serves.
   */
  configured?: JairaOperationNode;
  /** Epoch ms of the check, or 0 when none has run yet. */
  checkedAt: number;
}

// --- what is on this machine: local servers and weights ---------------------------------------

/**
 * One local server JaiRA knows where to look for, and what it said when asked for its models.
 *
 * `up` is the strong claim — an OpenAI-compatible server ANSWERED `GET {baseURL}/models` with a model
 * list. Something else listening on the port (a dev server on 8080 is common) is not up, and its
 * `error` says what answered instead, so a port that happens to be busy never reads as LM Studio.
 */
export interface LocalServerProbe {
  /** Who conventionally listens there — `Ollama`, `LM Studio` — or `Configured` for the route's own URL. */
  name: string;
  /** The OpenAI-compatible base, version path included: what `models.routes.local.baseURL` would hold. */
  baseURL: string;
  up: boolean;
  /** The model ids it serves, in its own order. Empty when it is not up, or serves nothing yet. */
  models: string[];
  /** Why it is not up — refused, no answer in time, not a model list — in one line. */
  error?: string;
  /** True for the server the `local` route is configured with (its `baseURL` names this one). */
  inUse: boolean;
}

/** Every well-known local server, asked once, side by side — what `model:probeLocal` answers. */
export interface LocalServerDiscovery {
  /**
   * The well-known servers in a fixed order, then — only when the `local` route names a URL none of
   * them is — that URL as a row of its own named `Configured`.
   */
  servers: LocalServerProbe[];
  /** The `local` route's `baseURL` the rows were compared with, when there is one. */
  configured?: string;
  /** Epoch ms of the ask. */
  checkedAt: number;
}

/** One `embedded.weights` entry, checked on disk — the per-model half of the embedded route's probe. */
export interface WeightsFileCheck {
  /** The provider-native model id the entry is keyed by. */
  id: string;
  /** As configured: the GGUF, or a split model's first part (`…-00001-of-00003.gguf`). */
  modelPath: string;
  /** The file is there and is a file. For a split model: its first part is. */
  exists: boolean;
  /** Bytes on disk — every part's, summed, for a split model whose parts are all there. */
  sizeBytes?: number;
  /** For a split model: how many parts its first part's name says there are. */
  parts?: number;
  /** What is wrong beyond "not there": a directory, an unreadable file, a missing part. */
  error?: string;
}

/** What `model:checkWeights` answers: every weights entry, and whether anything can load them. */
export interface EmbeddedWeightsReport {
  weights: WeightsFileCheck[];
  /** The optional package the `embedded` route loads weights with. */
  loader: {
    module: string;
    installed: boolean;
    /** Why it could not be resolved, when it could not. */
    error?: string;
  };
}

/**
 * The variable each built-in executor's key is conventionally kept under.
 *
 * A SUGGESTION for the settings UI and nothing more: no lookup falls back to these, because a
 * credential that is found under a name the config never mentions is a credential nobody can trace.
 * What they are for is the first-run case — someone has an Anthropic key and no idea what JaiRA
 * wants it called — where offering the conventional name is the difference between a filled-in
 * field and a search through the documentation.
 *
 * `claude-cli` is absent, and its absence is the point: the CLI signs itself in, so there is no key
 * for it to suggest and the form does not offer one ({@link EXECUTOR_KINDS}).
 */
export const SUGGESTED_CREDENTIALS: Record<string, string> = {
  "claude-code": "ANTHROPIC_API_KEY",
  "codex-cli": "OPENAI_API_KEY",
};

/** Human wording for a source, for a UI that has only the origin to show. */
export const SECRET_SOURCE_LABELS: Record<SecretSource, string> = {
  keychain: "OS keychain",
  "project-jaira-env-local": "project .jaira/.env.local",
  "project-jaira-env": "project .jaira/.env",
  "project-env-local": "project .env.local",
  "project-env": "project .env",
  "base-env-local": "shared .env.local",
  "base-env": "shared .env",
  environment: "environment variable",
};

/**
 * Where a secret should be WRITTEN.
 *
 * A deliberately shorter list than {@link SecretSource}: JaiRA will not write into a project's
 * committed `.env`, and it cannot write an environment variable into someone else's shell. What is
 * left is the encrypted store and the two files that are meant to be machine-local.
 */
export type SecretTarget = "keychain" | "project-env-local" | "base-env-local";

export const SECRET_TARGET_LABELS: Record<SecretTarget, string> = {
  keychain: "OS keychain (encrypted)",
  "project-env-local": "this project's .jaira/.env.local",
  "base-env-local": "the shared root's .env.local",
};

// --- the model catalog, as the renderer reads it (decision 0009) -------------------------------------

/** One reasoning level a model takes, with what its source says it means when it says. */
export interface ModelLevel {
  level: string;
  description?: string;
}

/**
 * What a model field would run as on this machine, and what that model takes for reasoning — the
 * Thinking chip's options, the effort fields' schema. `model:parameters` answers it.
 *
 * A NAME resolves to the model it comes to here (a family's lines read now); a bare id to the route that would serve it; a prefixed id is itself.
 */
export interface ModelParametersView {
  /** What was asked about: a model id, bare or prefixed, or a name. */
  requested: string;
  /** The `{route}/{model}` it runs as here, when it resolves. */
  resolved?: string;
  /** How it got there, for a person — set when a family chose. */
  via?: string;
  /** Why it resolves to nothing here. */
  refused?: string;
  /** Whether it takes a reasoning request; absent ⇒ unknown. */
  reasoning?: boolean;
  /** The levels it takes, ascending; absent ⇒ unknown (any may be asked; the call lowers one it lacks). */
  levels?: ModelLevel[];
  /** The level it thinks at when none is asked for, when its source says. */
  defaultLevel?: string;
  /** The thinking budget it takes — its range, `false` for none; absent ⇒ unknown. */
  budget?: { minimum?: number; maximum?: number } | false;
  /** The `reasoning` part of its parameters schema, for SchemaForm to draw — absent when unknown. */
  reasoningSchema?: JsonValue;
  /** What it takes when it is asked for a picture: a JSON Schema over those settings. Absent: it makes none. */
  pictures?: JsonValue;
  /** Where the levels come from, for a person: `claude 2.1.142`, `codex 0.147.0`, `Anthropic's model list`… */
  from?: string;
}

/**
 * What a message would come to, with nothing sent (`names:resolve`): the code a real call runs, asked by the
 * Models page's Try it and Right now. `refused` says why it could not go.
 */
export interface NameTrialView {
  /** What was asked: the message's first @, or the family a call that names nothing asks. */
  asked: string;
  refused?: string;
  model?: string;
  /** Through what, in words: `Claude Code`. */
  through?: string;
  workflow?: string;
  /** The alias that says how the workflow is asked. */
  alias?: string;
  set: Record<string, JsonValue>;
  /** Which name set each field. */
  from: Record<string, string>;
  /** How each family on the way chose, line by line. */
  picks: NamePick[];
  /** The message with its names taken off. */
  text: string;
}

/** One model a catalog source reported, as its Catalog row lists it. */
export interface CatalogModelView {
  id: string;
  /** Its levels in a few words — `low–ultra, default low`, `no thinking level`. */
  levels?: string;
  /** What an alias resolves to — `→ gpt-5.6-sol`. */
  alias?: string;
  /** What a million tokens in, and out, cost: `$3 in, $15 out`. Absent: a plan pays, or nobody said. */
  price?: string;
  hidden?: boolean;
}

/** A model that makes pictures: its whole id (`openai/gpt-image-2`), and everything it does. */
export interface PictureModelView {
  id: string;
  types: Array<"text" | "image" | "image_edit">;
  /** `$0.04 a picture`. */
  price?: string;
}

/** One catalog source's row. */
export interface CatalogSourceView {
  name: string;
  state: "ok" | "failed" | "not configured" | "not asked yet";
  /** What it asks, for a person — `the installed claude for its model menu`. */
  asks: string;
  /** The binary's version it asked, for an agent. */
  version?: string;
  /** When it was last asked (ms), and when it will be asked again unless something changes first. */
  at?: number;
  nextAt?: number;
  /** What else re-asks it — `the key changes`, `the agent is updated or signs in as someone else`. */
  changesWith?: string;
  fetched?: number;
  error?: string;
  /** What to do about a failure, in one line. */
  fix?: string;
  models: CatalogModelView[];
}

/** The Catalog section: every source this machine could ask, and how its last asking went. */
export interface CatalogStatusView {
  refreshing: boolean;
  /** The last pass: when, and how long it took. */
  lastAt?: number;
  tookMs?: number;
  sources: CatalogSourceView[];
  /**
   * The bare ids of the models the catalog knows on the native routes (`claude-opus-5-5`,
   * `gpt-5.6-terra`), newest first — what a model field's box suggests. Read from the table, so
   * the snapshot's models are here before any refresh has run. Those that only make pictures are not.
   */
  modelIds: string[];
  /** The models that make pictures, of every route, from the table as `modelIds` is. */
  pictureModels?: PictureModelView[];
}
