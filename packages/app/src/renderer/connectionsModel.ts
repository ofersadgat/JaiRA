/**
 * What Settings → Connections COMPUTES, for the rows in
 * `packages/universal/src/components/settings/connections/`. No DOM here: the words a row says, its
 * state, the schemas its forms are drawn from, and what its buttons write.
 */
import { useEffect, useMemo, useState } from "react";
import {
  BUILTIN_FORGES,
  githubAppNeedsInstall,
  FORGE_CLIS,
  FORGE_LABELS,
  SECRET_SOURCE_LABELS,
  FORGE_PROVIDERS,
  SCREEN_MAPPING,
  TOOL_SPECS,
  isMcpStdio,
  mcpSecretsOf,
  mcpWhere,
  placeArgsOf,
  parseIntegrations,
  parseMcp,
  toolsInCategory,
  type AgentInstall,
  type ConfigLayer,
  type ConfigView,
  type EmbeddedWeightsReport,
  type ExecutorInfo,
  type ForgeCheck,
  type JairaForgeConnection,
  type LocalServerProbe,
  type McpDetectedSource,
  type McpServerConfig,
  type McpServerStatus,
  type ProbeResult,
  type SecretCapabilities,
  type SecretTarget,
} from "@jaira/shared/browser";
import { MODEL_PROVIDERS, agentProviders, allFields, fieldText, fieldValue, providerBlockPath, type FieldSpec, type ProviderSpec } from "./providerSpecs";
import { executorBlock, type ExecutorPatch, type ExecutorTarget } from "./executorConfig";
import { routeBlock, type ModelPatch } from "./modelsConfig";
import type { Schema } from "./schemaForm/types";
import { invoke } from "./store";
import { installLogHeadOf, installLogKey, type InstallLog } from "./installLog";
import type { EnginesView, SpeechView } from "@mist-weaver-framework/connections/engines";
import {
  agentActionOf as frameworkAgentActionOf,
  agentChipOf as frameworkAgentChipOf,
  installPanelOf as frameworkInstallPanelOf,
  keyBoxWords as frameworkKeyBoxWords,
  loginFacts,
  providerSayState,
  providerState,
  stateWord,
  type AgentAction,
  type AgentChip,
  type KeyNeed,
  type ProviderState,
} from "@mist-weaver-framework/connections/install-menu";

// The install panel and menu, where a program is drawn, its one line and its one button, and the words of
// a row's state: `@mist-weaver-framework/connections/install-menu`'s, which every app's Connections page
// draws from. Passed on from here, where the rows read the rest of what they say.
export {
  GIT_CLI_FOR,
  GIT_CLI_TITLES,
  agentChecksAgain,
  agentLineOf,
  agentPlaceOf,
  gitCliActionOf,
  gitCliPanelOf,
  gitCliPlaceOf,
  installMenuOf,
  keyTileOf,
  loginAddWords,
  loginFacts,
  notInstalledOf,
  providerSayState,
  providerState,
  retryActionOf,
  retryWayOf,
  routePlaceOf,
  shelfTileOf,
  stateWord,
  unreachedOf,
  updateOf,
  type AgentAction,
  type AgentChip,
  type InstallMenuRow,
  type InstallPanelRow,
  type ProviderState,
} from "@mist-weaver-framework/connections/install-menu";

/** A path to use is saved in JaiRA's "Just you" layer, which is this machine's. */
const JAIRA_PANEL_WORDS = { kept: "saved in Just you" } as const;

/** The panel under a program's row when it will not run here, in JaiRA's words. */
export function installPanelOf(install: AgentInstall | undefined): ReturnType<typeof frameworkInstallPanelOf> {
  return frameworkInstallPanelOf(install, JAIRA_PANEL_WORDS);
}

// --- a row's state ------------------------------------------------------------------------------

/** "checked 2 min ago", or the honest absence of one. */
export function checkedAgo(at: number): string {
  if (at === 0) return "not checked yet";
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (seconds < 60) return "checked just now";
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `checked ${minutes} min ago` : `checked ${Math.round(minutes / 60)} h ago`;
}

/** Where a key, token or secret can be stored from this window: the keychain, the project's file, the shared one. */
export function secretTargetsOf(secrets: SecretCapabilities, hasProject: boolean): SecretTarget[] {
  return [
    ...(secrets.keychain ? (["keychain"] as SecretTarget[]) : []),
    ...(hasProject ? (["project-env-local"] as SecretTarget[]) : []),
    "base-env-local",
  ];
}

// --- providers ----------------------------------------------------------------------------------

/**
 * The three groups of providers Connections draws, in the order a person sets them up: the agents
 * first (a subscription needs no key, and it is what a bare model id reaches first), then the model
 * APIs that take a key, then what runs on this machine.
 */
export function providerGroups(executors: ExecutorInfo[]): { agents: ProviderSpec[]; apis: ProviderSpec[]; local: ProviderSpec[] } {
  return {
    agents: agentProviders(executors),
    apis: MODEL_PROVIDERS.filter((spec) => !LOCAL_PROVIDERS.has(spec.id)),
    local: MODEL_PROVIDERS.filter((spec) => LOCAL_PROVIDERS.has(spec.id)),
  };
}

/** The model providers that run on this machine rather than behind a key: Connections → Local models. */
const LOCAL_PROVIDERS = new Set(["local", "embedded"]);

/** The binary an agent's logins belong to, and the command that signs it in by hand. */
export function loginCommandOf(agent: string, command: string | undefined): { binary: string; login: string } {
  const binary = command ?? agent.replace(/-cli$/, "");
  const login = agent === "claude-cli" ? `${binary} auth login` : `${binary} login`;
  return { binary, login };
}

// --- installing an agent, and its row: the framework's ------------------------------------------

/**
 * What a provider's key is, as the framework's row words take it (`KeyNeed`): whether it uses one, the
 * one its block names, and the variable it is usually kept under.
 */
function keyNeedOf(spec: ProviderSpec, merged: Record<string, unknown>): KeyNeed {
  const named = typeof merged["credential"] === "string" ? merged["credential"] : undefined;
  return { use: spec.credential, ...(named !== undefined ? { named } : {}), ...(spec.suggestedCredential !== undefined ? { suggested: spec.suggestedCredential } : {}) };
}

/**
 * What fixes an agent row, as its one button: the reinstall of what is left of an install, the path it
 * was found at to use, the sign-in it needs or that was refused, the key it cannot run without — or
 * nothing, for a row that works, is off, or has not been checked.
 */
export function agentActionOf(spec: ProviderSpec, probe: ProbeResult | undefined, state: ProviderState, install: AgentInstall | undefined, merged: Record<string, unknown>): AgentAction | undefined {
  return frameworkAgentActionOf(probe, state, install, keyNeedOf(spec, merged), JAIRA_PANEL_WORDS);
}

/** Who a closed agent row runs as, in a chip: the login in use, or the key it names and where that was found. */
export function agentChipOf(probe: ProbeResult | undefined, state: ProviderState, merged: Record<string, unknown>): AgentChip | undefined {
  const named = typeof merged["credential"] === "string" ? merged["credential"] : undefined;
  const key = named !== undefined ? { name: named, ...(probe?.credential !== undefined ? { where: `in ${SECRET_SOURCE_LABELS[probe.credential.source]}` } : {}), ...(probe?.credentialMissing !== undefined ? { missing: true } : {}) } : undefined;
  return frameworkAgentChipOf(probe, state, key);
}

/** What an agent's folded settings hold, for the line that opens them: its first fields, by label. */
export function settingsGistOf(spec: ProviderSpec): string | undefined {
  return gistOf(allFields(spec).map((field) => field.label));
}

/** What a schema form's fold holds, for the line that opens it: its fields' titles, the first three. */
export function schemaGistOf(schema: Schema): string | undefined {
  const titles = Object.entries(schema.properties ?? {}).map(([key, property]) => (typeof property === "object" && property !== null && typeof (property as { title?: unknown }).title === "string" ? (property as { title: string }).title : key));
  return gistOf(titles);
}

function gistOf(labels: string[]): string | undefined {
  if (labels.length === 0) return undefined;
  return labels.length <= 3 ? labels.join(", ") : `${labels.slice(0, 3).join(", ")} and ${labels.length - 3} more`;
}

// --- Connections → Model APIs and Local models: the closed rows ---------------------------------

/**
 * A model route's closed line: the state's word, then — ready — what it serves (an API's prefix, where
 * its key is in the chip beside it) or what the check found (a local server's address, the weights), or
 * else what the check found. A route's check never asks the provider, so a ready API says only that.
 */
export function routeLineOf(spec: ProviderSpec, probe: ProbeResult | undefined, state: ProviderState): { word: string; rest: string | undefined } {
  const word = providerSayState(probe, state);
  if (probe === undefined || state === "off" || state === "unchecked") return { word, rest: undefined };
  if (state === "available" && spec.credential === "required") return { word, rest: `serves ${spec.id}/…` };
  return { word, rest: probe.detail !== "" ? probe.detail : undefined };
}

/** The one button a closed route row carries: the key it cannot run without, the local server that answers, the weights it has none of. */
export type RouteAction = { kind: "key"; label: string; title: string } | { kind: "use"; label: string; title: string; baseURL: string } | { kind: "open"; label: string; title: string };

export function routeActionOf(spec: ProviderSpec, probe: ProbeResult | undefined, state: ProviderState, merged: Record<string, unknown>, localServers: readonly LocalServerProbe[] | undefined): RouteAction | undefined {
  if (probe === undefined || state === "off" || state === "unchecked" || state === "available") return undefined;
  if (spec.id === "local") {
    // A server answers on its usual port and the route does not point at it: pointing it there is the fix.
    const up = localServers?.find((server) => server.up && !server.inUse);
    return up !== undefined ? { kind: "use", label: `Use ${up.name}`, title: `send local models to ${up.baseURL}`, baseURL: up.baseURL } : undefined;
  }
  if (spec.id === "embedded") return state === "unconfigured" ? { kind: "open", label: "Add weights", title: "name a model id and the .gguf it loads" } : undefined;
  if (spec.credential === "required" && probe.credential === undefined) {
    const { plusTitle, plusSub } = keyBoxWords(spec, merged);
    return { kind: "key", label: plusTitle, title: `store ${plusSub}` };
  }
  return undefined;
}

/** The key a ready route calls with, as its closed row's chip: its name, and where it was found. */
export function routeChipOf(spec: ProviderSpec, probe: ProbeResult | undefined, state: ProviderState, merged: Record<string, unknown>): AgentChip | undefined {
  if (probe === undefined || state !== "available" || spec.credential === "none") return undefined;
  const named = typeof merged["credential"] === "string" ? merged["credential"] : spec.credential === "required" ? spec.suggestedCredential : undefined;
  if (named === undefined) return undefined;
  return { kind: "key", name: named, where: probe.credential !== undefined ? `in ${SECRET_SOURCE_LABELS[probe.credential.source]}` : undefined, missing: false };
}

/** This layer's own block for a provider, and the merged one — values and placeholders respectively. */
export function blocksFor(spec: ProviderSpec, layerDoc: unknown, effective: unknown): {
  here: Record<string, unknown>;
  merged: Record<string, unknown>;
} {
  if (spec.location.kind === "route") {
    return {
      here: routeBlock(layerDoc, spec.location.key) ?? {},
      merged: routeBlock(effective, spec.location.key) ?? {},
    };
  }
  return {
    here: executorBlock(layerDoc, spec.location.name) ?? {},
    merged: executorBlock(effective, spec.location.name) ?? {},
  };
}

/** The config path this field writes, for the tag beside its label. */
export function paramOf(spec: ProviderSpec, field: FieldSpec): string {
  const path = providerBlockPath(spec);
  if (path !== null) return `${path.join(".")}.${field.path}`;
  return `agents.genericCli[${spec.id}].${field.path}`;
}

/** Read a dotted path out of a block. */
export function readAt(block: Record<string, unknown>, path: string): unknown {
  let cursor: unknown = block;
  for (const part of path.split(".")) {
    if (cursor === null || typeof cursor !== "object" || Array.isArray(cursor)) return undefined;
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return cursor;
}

/** What the field would be if this layer said nothing — the inherited value, else the suggestion. */
export function placeholderFor(field: FieldSpec, merged: Record<string, unknown>): string {
  const inherited = fieldText(field.control, readAt(merged, field.path));
  if (inherited.length > 0 && field.control !== "select") return `${inherited} (inherited)`;
  return field.placeholder ?? "—";
}

/** Which box a field is edited in: a menu, a box of several lines (how many), or one line (mono or not). */
export function fieldControlOf(field: FieldSpec): { kind: "select" } | { kind: "area"; rows: number } | { kind: "line"; mono: boolean } {
  if (field.control === "select") return { kind: "select" };
  if (field.control === "json" || field.control === "argv" || field.control === "env" || field.control === "patterns") return { kind: "area", rows: field.control === "json" ? 5 : 3 };
  return { kind: "line", mono: field.control === "secret-name" || field.control === "url" };
}

/** The fields drawn at one level of a provider's form: the embedded route's weights are drawn as rows instead. */
export function levelFieldsOf(spec: ProviderSpec, fields: readonly FieldSpec[]): FieldSpec[] {
  return fields.filter((field) => !(spec.id === "embedded" && field.path === "weights"));
}

/** What a level with no fields left to draw says. */
export function emptyLevelWords(fields: readonly FieldSpec[]): string {
  return fields.length === 0 ? "Nothing to configure at this level." : "Edited in the rows above.";
}

export interface ProviderWrites {
  layer: ConfigLayer;
  onSaveRoute: (fields: ModelPatch, layer: ConfigLayer) => void;
  onSaveExecutor: (executor: ExecutorTarget, fields: ExecutorPatch, layer: ConfigLayer) => void;
}

/**
 * A provider row's form and what it writes (`ProviderRows.tsx`'s `ProviderRow`): its blocks, the
 * boxes' text against what is saved, and Save. The document moved under the form — usually because
 * this row just saved — and untouched boxes follow it, edited ones are kept, so a save never discards
 * typing that has not been sent yet.
 */
export function useProviderRow({
  spec,
  probe,
  layerDoc,
  effective,
  busy,
  editable,
  layer,
  onSaveRoute,
  onSaveExecutor,
}: ProviderWrites & { spec: ProviderSpec; probe: ProbeResult | undefined; layerDoc: unknown; effective: unknown; busy: boolean; editable: boolean }) {
  const { here, merged } = blocksFor(spec, layerDoc, effective);
  const fields = useMemo(() => allFields(spec), [spec]);
  const saved = useMemo(
    () => Object.fromEntries(fields.map((f) => [f.path, fieldText(f.control, readAt(here, f.path))])),
    [fields, here],
  );

  const [form, setForm] = useState<Record<string, string>>(saved);
  const [baseline, setBaseline] = useState(saved);
  const [problem, setProblem] = useState<string | null>(null);

  if (fields.some((f) => (baseline[f.path] ?? "") !== (saved[f.path] ?? ""))) {
    const next = { ...saved };
    for (const f of fields) if ((form[f.path] ?? "") !== (baseline[f.path] ?? "")) next[f.path] = form[f.path] ?? "";
    setBaseline(saved);
    setForm(next);
  }

  const locked = busy || !editable;
  const enabled = here["enabled"] !== false && merged["enabled"] !== false;
  const state = providerState(enabled, probe);
  const dirty = fields.some((f) => (form[f.path] ?? "") !== (saved[f.path] ?? ""));

  const write = (patch: Record<string, unknown>): void => {
    if (spec.location.kind === "route") {
      const key = spec.location.key;
      onSaveRoute(Object.fromEntries(Object.entries(patch).map(([p, v]) => [`routes.${key}.${p}`, v])), layer);
    } else {
      onSaveExecutor(
        {
          name: spec.location.name,
          kind: spec.location.executorKind,
          ...(typeof merged["command"] === "string" ? { command: merged["command"] } : {}),
        },
        patch,
        layer,
      );
    }
  };

  const save = (): void => {
    try {
      const patch: Record<string, unknown> = {};
      for (const f of fields) {
        if ((form[f.path] ?? "") === (saved[f.path] ?? "")) continue;
        patch[f.path] = fieldValue(f, form[f.path] ?? "");
      }
      setProblem(null);
      if (Object.keys(patch).length > 0) write(patch);
    } catch (e) {
      setProblem((e as Error).message);
    }
  };

  const revert = (): void => {
    setForm(saved);
    setProblem(null);
  };

  return { here, merged, fields, saved, form, setForm, problem, locked, enabled, state, dirty, write, save, revert };
}

/**
 * A provider's key boxes (`KeyBoxes`): the key it names, if any, and the + box's words. Nothing for a
 * runtime that uses no key.
 */
export function keyBoxWords(spec: ProviderSpec, merged: Record<string, unknown>): { named: string | undefined; plusTitle: string; plusSub: string } {
  return frameworkKeyBoxWords(keyNeedOf(spec, merged));
}

/**
 * What a stored key would be filed under (`KeyEntry`): what config already names, else what has been
 * typed here, else the conventional variable — which is what makes a first run possible without
 * reading the documentation, and the typed one is what makes a provider with NO convention reachable.
 */
export function keyEntryName(spec: ProviderSpec, merged: Record<string, unknown>, typedName: string): { named: string | undefined; name: string; needsName: boolean } {
  const named = typeof merged["credential"] === "string" ? merged["credential"] : undefined;
  const name = named ?? (typedName.trim() || spec.suggestedCredential) ?? "";
  const needsName = named === undefined && spec.suggestedCredential === undefined;
  return { named, name, needsName };
}

/** The executor a stored key is for, as `onSaveCredential` takes it. */
export function keyEntryExecutor(spec: ProviderSpec, named: string | undefined): ExecutorTarget & { credential?: string | undefined } {
  return {
    name: spec.id,
    kind: spec.location.kind === "agent" ? spec.location.executorKind : "generic",
    ...(named !== undefined ? { credential: named } : {}),
  };
}

/** A weights file's size, for its row. */
export function weightsSize(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

/** What a local server's row says after its address. */
export function localServerSaid(server: LocalServerProbe): string {
  return `${server.baseURL.replace(/^https?:\/\//, "")} · ${server.up ? (server.models.length > 0 ? server.models.join(", ") : "no models loaded") : (server.error ?? "not running")}`;
}

/**
 * What answered on the usual local ports and whether each embedded model's weights are there, asked
 * while Connections is open — when it opens, after every availability check and configuration change,
 * and on Scan again.
 */
export function useLocalModels(active: boolean, checkedAt: number, config: unknown): {
  localServers: LocalServerProbe[] | undefined;
  weights: EmbeddedWeightsReport | undefined;
  scanning: boolean;
  scan: () => void;
} {
  const [localServers, setLocalServers] = useState<LocalServerProbe[] | undefined>(undefined);
  const [weights, setWeights] = useState<EmbeddedWeightsReport | undefined>(undefined);
  const [scanning, setScanning] = useState(false);
  const [localScan, setLocalScan] = useState(0);
  useEffect(() => {
    if (!active) return;
    let live = true;
    setScanning(true);
    void invoke("model:probeLocal", undefined)
      .then(
        (found) => live && setLocalServers(found.servers),
        () => live && setLocalServers(undefined),
      )
      .finally(() => live && setScanning(false));
    void invoke("model:checkWeights", undefined).then(
      (report) => live && setWeights(report),
      () => live && setWeights(undefined),
    );
    return () => {
      live = false;
    };
  }, [active, checkedAt, config, localScan]);
  return { localServers, weights, scanning, scan: () => setLocalScan((n) => n + 1) };
}

// --- local engines --------------------------------------------------------------------------------

/**
 * The Local engines part's view (`localEngines:look`, the framework's `EnginesView`), asked while
 * Connections is open: when it opens and after every availability check (Re-check among them). A press
 * on the part answers with the view as it then stands, handed to `set`. Looking runs the engines and
 * reads their releases, so it takes seconds: `checking` says so, and the part's buttons wait.
 */
export function useLocalEngines(active: boolean, checkedAt: number): {
  view: EnginesView | undefined;
  problem: string | undefined;
  checking: boolean;
  check: (refresh?: boolean) => void;
  set: (view: EnginesView) => void;
} {
  const [view, setView] = useState<EnginesView | undefined>(undefined);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [checking, setChecking] = useState(false);
  const [asked, setAsked] = useState<{ n: number; refresh: boolean }>({ n: 0, refresh: false });
  useEffect(() => {
    if (!active) return;
    let live = true;
    setChecking(true);
    void invoke("localEngines:look", asked.refresh ? { refresh: true } : undefined)
      .then(
        (found) => {
          if (!live) return;
          setView(found);
          setProblem(undefined);
        },
        (e: unknown) => live && setProblem(e instanceof Error ? e.message : String(e)),
      )
      .finally(() => live && setChecking(false));
    return () => {
      live = false;
    };
  }, [active, checkedAt, asked]);
  return { view, problem, checking, check: (refresh = false) => setAsked((was) => ({ n: was.n + 1, refresh })), set: setView };
}

/**
 * A job as settings-ui's parts show one (its `JobView`, written out here: that package's root brings
 * React Native's globals into this Node-and-DOM package's types).
 */
export interface EngineJob {
  id: string;
  subject: string;
  title: string;
  output: string;
  state: "running" | "done" | "failed" | "cancelled";
  error?: string;
  startedAt: string;
}

/**
 * A build's install, as the shared Local engines part shows a job (by subject `engine:<build>`): from
 * the store's install log of target `{ kind: "engine", name: build }`, so the output the service sends
 * as `install:output` is what the part's terminal shows. Its id is the build, which is what Cancel and
 * Hide name. A model's download is the same, by its subject (`model:<repo>:<quant>`), from the log of
 * target `{ kind: "model", name: subject }`; its id is the subject ({@link isModelDownloadJob}).
 */
export function engineJobFor(logs: Readonly<Record<string, InstallLog>>, view: EnginesView | undefined, speech?: SpeechView): (subject: string) => EngineJob | undefined {
  return (subject) => {
    // The Speech part's: a speech engine's install or a speech model's download, by its subject.
    const spoken = logs[installLogKey({ kind: "speech", name: subject })];
    if (spoken !== undefined) return jobOfLog(spoken, subject, subject, speechJobTitleOf(subject, speech));
    const download = logs[installLogKey({ kind: "model", name: subject })];
    if (download !== undefined) return jobOfLog(download, subject, subject, `Downloading ${downloadLabelOf(subject)}`);
    if (!subject.startsWith("engine:")) return undefined;
    const build = subject.slice("engine:".length);
    const log = logs[installLogKey({ kind: "engine", name: build })];
    if (log === undefined) return undefined;
    const label = view?.install.find((choice) => choice.build === build)?.label ?? build;
    return jobOfLog(log, build, subject, `Installing ${label}`);
  };
}

/** Is a job the part names (by its id) a model's download, rather than a build's install: what Cancel and Hide go by. */
export function isModelDownloadJob(logs: Readonly<Record<string, InstallLog>>, id: string): boolean {
  return logs[installLogKey({ kind: "model", name: id })] !== undefined;
}

/** Is a job the part names (by its id) the Speech part's — a speech engine's install or a speech model's download: what Hide goes by. */
export function isSpeechJob(logs: Readonly<Record<string, InstallLog>>, id: string): boolean {
  return logs[installLogKey({ kind: "speech", name: id })] !== undefined;
}

/** A speech job's title: `Installing whisper.cpp`, `Downloading Whisper base.en (q8_0)`. */
function speechJobTitleOf(subject: string, speech: SpeechView | undefined): string {
  if (subject.startsWith("speech-engine:")) {
    const kind = subject.slice("speech-engine:".length);
    return `Installing ${speech?.engines.find((engine) => engine.kind === kind)?.label ?? (kind === "whisper" ? "whisper.cpp" : kind === "audiocpp" ? "audio.cpp" : kind)}`;
  }
  const entry = subject.replace(/^speech-model:/, "");
  const model = speech?.models.flatMap((group) => group.models).find((one) => one.entry === entry);
  return `Downloading ${model?.label ?? entry}`;
}

/**
 * The Speech part's view (`speech:look`, the framework's `SpeechView`), asked while Connections is open,
 * as {@link useLocalEngines} asks the llama.cpp part's: when it opens and after every availability
 * check. A press answers with the part as it then stands, handed to `set`.
 */
export function useSpeech(active: boolean, checkedAt: number): {
  view: SpeechView | undefined;
  problem: string | undefined;
  checking: boolean;
  check: (refresh?: boolean) => void;
  set: (view: SpeechView) => void;
} {
  const [view, setView] = useState<SpeechView | undefined>(undefined);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [checking, setChecking] = useState(false);
  const [asked, setAsked] = useState<{ n: number; refresh: boolean }>({ n: 0, refresh: false });
  useEffect(() => {
    if (!active) return;
    let live = true;
    setChecking(true);
    void invoke("speech:look", asked.refresh ? { refresh: true } : undefined)
      .then(
        (found) => {
          if (!live) return;
          setView(found);
          setProblem(undefined);
        },
        (e: unknown) => live && setProblem(e instanceof Error ? e.message : String(e)),
      )
      .finally(() => live && setChecking(false));
    return () => {
      live = false;
    };
  }, [active, checkedAt, asked]);
  return { view, problem, checking, check: (refresh = false) => setAsked((was) => ({ n: was.n + 1, refresh })), set: setView };
}

/** A download's subject as its job's title says it: `unsloth/Qwen3-0.6B-GGUF UD-IQ1_S` of `model:unsloth/Qwen3-0.6B-GGUF:UD-IQ1_S`. */
function downloadLabelOf(subject: string): string {
  const what = subject.replace(/^model:/, "");
  const at = what.lastIndexOf(":");
  return at > 0 ? `${what.slice(0, at)} ${what.slice(at + 1)}` : what;
}

/** An install log read as settings-ui's job: running, done, cancelled, or failed with why. */
function jobOfLog(log: InstallLog, id: string, subject: string, title: string): EngineJob {
  const head = installLogHeadOf(log);
  const state: EngineJob["state"] = log.running ? "running" : head.tone === "ok" ? "done" : head.tone === "cancelled" ? "cancelled" : "failed";
  return {
    id,
    subject,
    title,
    output: log.blocks.map((block) => block.text).join(""),
    state,
    ...(state === "failed" && log.outcome?.ok === false ? { error: log.outcome.reason } : {}),
    startedAt: "",
  };
}

// --- forges -------------------------------------------------------------------------------------

const SMALL_NUMBERS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

/**
 * "Used by 7 Git tools — list_merge_requests, git_push and five more, and 4 CI tools", DERIVED from the
 * vocabulary (decision 0010 §1): the count and the two names are the `git` category's, so a tool added
 * there is counted here without anybody remembering this line. The CI tools (decision 0016) reach the
 * forge through the same connection, so they count here too.
 */
export function gitToolsSentence(): { count: number; lead: string } {
  const tools = toolsInCategory("git").map((spec) => spec.name);
  const count = tools.length;
  if (count === 0) return { count, lead: "Used by no Git tools" };
  const named = count === 1 ? [tools[0]!] : [tools[0]!, tools[count - 1]!];
  const rest = count - named.length;
  const more = rest === 0 ? "" : ` and ${SMALL_NUMBERS[rest] ?? String(rest)} more`;
  const ci = toolsInCategory("ci").length;
  const alsoCi = ci === 0 ? "" : `, and ${ci} CI tool${ci === 1 ? "" : "s"}`;
  return { count, lead: `Used by ${count} Git tool${count === 1 ? "" : "s"} — ${named.join(rest === 0 ? " and " : ", ")}${more}${alsoCi}` };
}

/** What a connection's row should say, from its configuration and what the check observed. */
export function forgeState(enabled: boolean, check: ForgeCheck | undefined): ProviderState {
  if (!enabled) return "off";
  if (check === undefined) return "unchecked";
  if (check.status === "ok") return "available";
  if (check.status === "failed") return "unavailable";
  if (check.status === "disabled") return "off";
  // Its command line signed out: a sign-in to do again, drawn as a refused one is — a row, not the shelf.
  if (check.signedOut !== undefined) return "unavailable";
  return "unconfigured";
}

// No `pattern` on any of these. The form prints a pattern beside the field's name, and a regex is not
// a sentence; main's parser refuses a bad value on save and says why in words (`parseIntegrations`).
const CREDENTIAL: Schema = {
  type: "string",
  title: "token name",
  minLength: 1,
  description:
    "What the token is FILED UNDER — settings hold this name and never the token. The value is stored below, in the keychain or a file that is not committed.",
};

const API_URL: Schema = {
  type: "string",
  title: "API address",
  description:
    "Only for a host whose API is not where its kind puts it — behind a path prefix, or on another port. Empty is right for gitlab.com, github.com, a self-hosted GitLab and a GitHub Enterprise Server.",
};

/**
 * The OAuth app "Sign in with …" goes through — an app registered on THIS connection's host, which is
 * why it is set per connection. Only needed for a self-hosted host, or to use an app of your own.
 */
const OAUTH_CLIENT_ID: Schema = {
  type: "string",
  title: "sign-in app",
  minLength: 1,
  description:
    "The client ID of an OAuth app registered on this host, for signing in through the browser. On GitLab: a non-confidential application with the api scope. On GitHub: an OAuth app with “Enable Device Flow” ticked. Unset on gitlab.com and github.com uses JaiRA's own app; unset anywhere else, paste a token instead.",
};

/** A built-in connection's host and kind are what it IS; only how it is reached can change. */
export const BUILTIN_FORGE_SCHEMA: Schema = { type: "object", properties: { credential: CREDENTIAL, apiUrl: API_URL, oauthClientId: OAUTH_CLIENT_ID } };

const HOST: Schema = {
  type: "string",
  title: "host",
  minLength: 1,
  description: "As a git remote spells it — git.example.org, with no https:// and no path. A project's remote picks the connection by this.",
};

const PROVIDER: Schema = {
  type: "string",
  title: "kind",
  enum: [...FORGE_PROVIDERS],
  description: "Which forge answers there: gitlab for a self-hosted GitLab, github for a GitHub Enterprise Server.",
};

export const CUSTOM_FORGE_SCHEMA: Schema = {
  type: "object",
  properties: { provider: PROVIDER, host: HOST, credential: CREDENTIAL, apiUrl: API_URL, oauthClientId: OAUTH_CLIENT_ID },
  required: ["provider", "host"],
};

export const NEW_FORGE_SCHEMA: Schema = {
  type: "object",
  properties: {
    name: {
      type: "string",
      title: "name",
      minLength: 1,
      description: "What this connection is called in settings — letters, digits, '-' and '_'. The host goes below.",
    },
    provider: PROVIDER,
    host: HOST,
    credential: CREDENTIAL,
  },
  required: ["name", "provider", "host", "credential"],
};

/** The forge connections the layers add up to. */
export function forgesOf(config: ConfigView): Record<string, JairaForgeConnection> {
  const effective = config.effective as Record<string, unknown>;
  const integrations = (effective["integrations"] ?? {}) as { forges?: Record<string, JairaForgeConnection> };
  return integrations.forges ?? {};
}

/** The forge sign-ins in flight, as a row reads them (`IntegrationsPaneProps["oauth"]`). */
export interface ForgeRowOAuth {
  signingIn: ReadonlySet<string>;
  pending: ReadonlyMap<string, string>;
  errors: ReadonlyMap<string, string>;
  viaOAuth: ReadonlySet<string>;
  onSignIn: (connection: string) => void;
  onCancel: (connection: string) => void;
  onDisconnect: (connection: string) => void;
  onInstallApp: (connection: string) => void;
}

/** What one forge row says: its path, state, title, the token's name and who it signs in as. */
export function forgeRowOf(name: string, connection: JairaForgeConnection, check: ForgeCheck | undefined, oauth: ForgeRowOAuth | undefined) {
  const path = `integrations.forges.${name}`;
  const builtin = BUILTIN_FORGES[name] !== undefined;
  const enabled = connection.enabled !== false;
  const state = forgeState(enabled, check);
  const label = FORGE_LABELS[connection.provider].name;
  const title = `${label} · ${connection.host}`;
  const tokenName = connection.credential ?? `${name.toUpperCase().replace(/[^A-Z0-9_]/g, "_")}_TOKEN`;
  const identity = state === "available" ? check?.identity : undefined;
  const signingIn = oauth?.signingIn.has(name) === true;
  const viaOAuth = oauth?.viaOAuth.has(name) === true;
  // Signed in through the forge's command line: no token here, the account is the one gh or glab has.
  const viaCli = check?.via === "cli" ? FORGE_CLIS[connection.provider] : undefined;
  return { path, builtin, enabled, state, label, title, tokenName, identity, signingIn, viaOAuth, viaCli };
}

/** An opened forge row's "SSH keys on this machine": each key and what it does here, and whether JaiRA may make one. */
export interface ForgeSshView {
  keys: { name: string; facts: string[]; tag: string; tone: "ok" | "warn" | "accent"; jaira: boolean }[];
  /** In place of the keys, when there are none to show. */
  empty?: string;
  /** Under the keys: how they were checked, what was made, why some could not be told. */
  notes: string[];
  makeOn: boolean;
  makeLabel: string;
  makeSub: string;
}

/**
 * What the ssh section of a forge row says (decision 0027 §1, amended 2026-11-20, the person: "it should
 * also show if any of your current keys are valid for those forges"): the keys this machine holds, each
 * tagged `lets you in`, `not on the account` / `refused` or `can't tell`, and the switch that lets
 * JaiRA make a key and add it to the account when none does.
 */
export function forgeSshOf(connection: JairaForgeConnection, check: ForgeCheck | undefined): ForgeSshView {
  const host = connection.host;
  const makeOn = connection.makeSshKey !== false;
  const base = {
    makeOn,
    makeLabel: "Make a key when none lets this machine in",
    makeSub: `~/.ssh/jaira_${host.replace(/[^\w.-]/g, "_")}_ed25519, added to your ${host} account and titled "JaiRA on" this machine`,
  };
  if (check === undefined || check.status !== "ok") return { ...base, keys: [], notes: [], empty: "Checked once this connection is signed in." };
  const ssh = check.ssh;
  if (ssh === undefined) return { ...base, keys: [], notes: [], empty: "Checking this machine's keys…" };
  const keys = ssh.keys.map((key) => ({
    name: key.path,
    facts: [key.fingerprint, key.detail, ...(key.comment !== undefined ? [key.comment] : [])],
    tag: key.valid === "yes" ? "lets you in" : key.valid === "no" ? (ssh.by === "account" ? "not on the account" : "refused") : "can't tell",
    tone: key.valid === "yes" ? ("ok" as const) : key.valid === "no" ? ("accent" as const) : ("warn" as const),
    jaira: key.jaira === true,
  }));
  const none = ssh.keys.every((key) => key.valid !== "yes");
  const notes = [
    ssh.by === "account" ? `Checked against the keys on ${check.identity !== undefined ? `@${check.identity.login}'s` : "the"} ${host} account.` : ssh.by === "ssh" ? `Checked by signing in to ${host} over ssh with each key.` : undefined,
    ssh.note,
    ssh.made?.detail,
    none && ssh.made === undefined && !makeOn ? `No key here lets this machine in to ${host} over ssh, so a project from ${host} is cloned over https here.` : undefined,
  ].filter((note): note is string => note !== undefined && note !== "");
  return { ...base, keys, notes, ...(keys.length === 0 ? { empty: "No ssh keys on this machine." } : {}) };
}

/**
 * Where a forge connection is drawn (the person, 2026-11-17, "Forges B"): a row while it connects as
 * someone — or tried to and was refused, or is turned off — and a tile on the "Not connected" shelf
 * while there is no token for it at all.
 */
export function forgePlaceOf(enabled: boolean, check: ForgeCheck | undefined): "row" | "shelf" {
  return enabled && check?.status === "unconfigured" && check.signedOut === undefined ? "shelf" : "row";
}

/**
 * A forge row's closed line: the state's word, then — connected — the token's scopes, or else what the
 * check found. A connection refused at a project's repository says THAT first: it signs in, and does not
 * work where it is used (`ForgeCheck.unreachable`).
 */
export function forgeLineOf(state: ProviderState, check: ForgeCheck | undefined): { word: string; rest: string | undefined } {
  const word = stateWord(state);
  if (check === undefined || state === "off" || state === "unchecked") return { word, rest: undefined };
  const refused = state === "available" ? (check.unreachable ?? []) : [];
  if (refused.length > 0) return { word, rest: `can't reach ${refused[0]!.repository}${refused.length > 1 ? ` and ${refused.length - 1} more` : ""}` };
  // Signed in through JaiRA's GitHub App, whose install leaves repositories out (`ForgeCheck.githubApp`).
  if (state === "available" && githubAppNeedsInstall(check.githubApp)) {
    return { word, rest: check.githubApp!.install === "missing" ? "the GitHub App is not installed on your account" : "sees only the repositories you picked" };
  }
  if (state === "available") {
    const scopes = check.identity?.scopes;
    return { word, rest: scopes !== undefined && scopes.length > 0 ? scopes.join(", ") : undefined };
  }
  return { word, rest: check.detail !== "" ? check.detail : undefined };
}

/**
 * The repositories a connection was refused at, one line each, as its row says them: which, who uses it,
 * and what the forge said (`ForgeCheck.unreachable`).
 */
export function forgeRefusalsOf(check: ForgeCheck | undefined): string[] {
  return (check?.unreachable ?? []).map((one) => `Can't reach ${one.repository}${one.projects.length > 0 ? ` (used by ${one.projects.join(", ")})` : ""} — ${one.detail}`);
}

/** What an opened forge row's account card says of JaiRA's GitHub App install (`ForgeCheck.githubApp`), or nothing for a connection that does not sign in through it. */
export function forgeAppFactOf(check: ForgeCheck | undefined): string | undefined {
  switch (check?.githubApp?.install) {
    case undefined:
      return undefined;
    case "all":
      return "JaiRA's GitHub App sees all your repositories, new ones included";
    case "selected":
      return "JaiRA's GitHub App sees only the repositories you picked: one you create later is not reached";
    case "missing":
      return "JaiRA's GitHub App is not installed on your account, so it sees none of your repositories";
    case "unknown":
      return "could not read where JaiRA's GitHub App is installed";
  }
}

/** The one button a closed forge row carries: sign in through the browser, or store a token where there is no sign-in. */
export function forgeActionOf(row: ReturnType<typeof forgeRowOf>, check: ForgeCheck | undefined, host: string, canSignIn: boolean): { kind: "sign-in" | "token" | "install-app"; label: string; title: string } | undefined {
  // Signed in through JaiRA's GitHub App, and its install leaves repositories out — or a repository is
  // hidden from it (404): installing it for All repositories is the fix, not another sign-in, which
  // signs in through the same app and sees the same repositories.
  if (check?.githubApp !== undefined && row.state === "available" && canSignIn) {
    const hidden = (check.unreachable ?? []).some((one) => /\b404\b/.test(one.detail));
    if (githubAppNeedsInstall(check.githubApp) || hidden) return { kind: "install-app", label: "Choose repositories", title: `opens ${host} to install JaiRA's GitHub App for All repositories` };
  }
  // Signed in, and refused at a repository it is used for: signing in again — another account, a wider token — is the fix.
  if (check !== undefined && row.state === "available" && (check.unreachable?.length ?? 0) > 0 && canSignIn) return { kind: "sign-in", label: "Sign in again", title: `opens ${host} with a code to enter` };
  if (check === undefined || row.state === "available" || row.state === "off" || row.state === "unchecked") return undefined;
  if (canSignIn) return { kind: "sign-in", label: row.state === "unavailable" ? "Sign in again" : `Sign in with ${row.label}`, title: `opens ${host} with a code to enter` };
  return { kind: "token", label: check.credential !== undefined ? "Replace the token" : "Add a token", title: `filed under ${row.tokenName}` };
}

/** Who a connected forge acts as, as its closed row's chip: the account, and how it signed in. */
export function forgeChipOf(row: ReturnType<typeof forgeRowOf>): AgentChip | undefined {
  if (row.identity === undefined) return undefined;
  return { kind: "login", who: row.identity.login, fact: row.viaCli ?? (row.viaOAuth ? "OAuth" : "token"), more: 0 };
}

/**
 * Add a host from the new-connection form: the connection's path and value, or a problem in words. The
 * parser main will run, run here first — so "two connections on one host" is said beside the form that
 * caused it rather than as a refused save.
 */
export function newForgeOf(draft: Record<string, unknown>, forges: Record<string, JairaForgeConnection>): { path: string; value: Record<string, unknown> } | { problem: string } {
  const { name, ...connection } = draft as { name?: string } & Record<string, unknown>;
  try {
    if (typeof name !== "string" || name.length === 0) throw new Error("give the connection a name");
    if (forges[name] !== undefined) throw new Error(`there is already a connection called '${name}'`);
    parseIntegrations({ forges: { ...forges, [name]: connection } });
    return { path: `integrations.forges.${name}`, value: connection };
  } catch (e) {
    return { problem: (e as Error).message.replace(/^config\.integrations\.forges(\.[^:.]+)?[.:]?\s*/, "") };
  }
}

// --- MCP servers --------------------------------------------------------------------------------

/** A layer's own document, whichever layer — `null` when it has none. */
export function layerDocument(config: ConfigView, layer: ConfigLayer): Record<string, unknown> | null {
  const doc = (config as unknown as Record<string, unknown>)[layer];
  return doc !== null && typeof doc === "object" && !Array.isArray(doc) ? (doc as Record<string, unknown>) : null;
}

/** The servers the layers add up to — what a run is handed. */
export function effectiveServers(config: ConfigView | null): Record<string, McpServerConfig> {
  const mcp = config === null ? undefined : (config.effective as { mcp?: { servers?: Record<string, McpServerConfig> } }).mcp;
  return mcp?.servers ?? {};
}

// No `pattern` on any of these: the form prints a pattern beside a field's name, and a regex is not a
// sentence. `parseMcp` refuses a bad value and says why in words — here, before anything is written.
const VALUE: Schema = {
  title: "value",
  anyOf: [
    { type: "string", title: "a value", description: "Written into settings as it is — for a value that is not a secret." },
    {
      type: "object",
      title: "a stored secret",
      description: "The NAME of a secret; the value is looked up when the server starts — keychain, a .env file, the environment — and never written here.",
      properties: { credential: { type: "string", title: "secret name", minLength: 1 } },
      required: ["credential"],
      additionalProperties: false,
    },
  ],
};

export const STDIO_SCHEMA: Schema = {
  type: "object",
  properties: {
    command: { type: "string", title: "command", minLength: 1, description: "The program JaiRA starts — npx, uvx, a full path. It speaks MCP on its stdin and stdout." },
    args: { type: "array", title: "arguments", items: { type: "string" }, description: "Handed to the command in this order." },
    env: {
      type: "object",
      title: "environment",
      additionalProperties: VALUE,
      description: "Variables the server is started with, beside a minimal environment of this machine's. A key or a token belongs in a stored secret.",
    },
    cwd: { type: "string", title: "working directory", description: "Where the server runs. Empty is wherever the agent runs. Claude does not take one; the tools probe and codex do." },
  },
};

export const HTTP_SCHEMA: Schema = {
  type: "object",
  properties: {
    url: { type: "string", title: "address", minLength: 1, description: "Its MCP endpoint — streamable HTTP, and SSE for an older server." },
    headers: {
      type: "object",
      title: "headers",
      additionalProperties: VALUE,
      description: "Sent with every request. An Authorization header belongs in a stored secret.",
    },
  },
};

/** What a server's tool may count as: every standard tool, then the Screen & input pair by its action. */
const COUNTS_AS: string[] = [...TOOL_SPECS.map((spec) => spec.name), SCREEN_MAPPING];

/**
 * The form of one server: its own settings, then — once the probe has listed its tools, and for every
 * tool its settings already map — what each tool COUNTS AS among JaiRA's permissions (decision 0019,
 * ruling 5): a standard tool (or the pair by its action) and, for one that acts on a place, which of
 * the tool's arguments holds it. Built from the server as it is, so the places offered follow the
 * standard tool picked.
 */
export function serverSchemaOf(server: McpServerConfig, status: McpServerStatus | undefined): Schema {
  const base = isMcpStdio(server) ? STDIO_SCHEMA : HTTP_SCHEMA;
  const listed = new Map((status?.tools ?? []).map((tool) => [tool.name, tool]));
  const names = [...new Set([...listed.keys(), ...Object.keys(server.tools ?? {})])].sort();
  if (names.length === 0) return base;
  const properties: Record<string, Schema> = {};
  for (const name of names) {
    const tool = listed.get(name);
    const as = server.tools?.[name]?.as;
    const places = as !== undefined && as !== SCREEN_MAPPING ? placeArgsOf(as) : [];
    properties[name] = {
      type: "object",
      description: tool === undefined ? "Not in the list the server last answered with." : (tool.description ?? tool.annotations.title ?? ""),
      properties: {
        as: {
          type: "string",
          title: "counts as",
          enum: COUNTS_AS,
          description: `The permission its calls answer to beside its own line, the stricter kept. ${SCREEN_MAPPING}: screenshot when its action only looks, control_input otherwise.`,
        },
        ...(places.length > 0
          ? {
              args: {
                type: "object",
                title: "where it reads a place",
                description: `Which of its arguments holds what ${as} reads — empty is its argument of the same name.`,
                properties: Object.fromEntries(places.map((place) => [place, { type: "string", title: place, ...(tool?.inputs !== undefined && tool.inputs.length > 0 ? { enum: tool.inputs } : {}) } as Schema])),
              },
            }
          : {}),
      },
      required: ["as"],
    };
  }
  return {
    ...base,
    properties: {
      ...(base.properties as Record<string, Schema>),
      tools: {
        type: "object",
        title: "what its tools count as",
        description: "A tool that does what one of JaiRA's permissions does answers to that permission's line in every permission set too — the stricter of the two — so one line holds every way to do it. Where the set uses JaiRA's own tool for it, the server's is withheld.",
        properties,
      },
    },
  };
}

/** The tools whose own description says what they count as, and the configuration does not say yet — to accept. */
export function unacceptedClaims(server: McpServerConfig, status: McpServerStatus | undefined): Array<{ tool: string; claim: NonNullable<McpServerStatus["tools"][number]["claim"]> }> {
  return (status?.tools ?? []).flatMap((tool) => (tool.claim !== undefined && server.tools?.[tool.name] === undefined ? [{ tool: tool.name, claim: tool.claim }] : []));
}

export const NEW_SERVER_SCHEMA: Schema = {
  type: "object",
  properties: {
    name: {
      type: "string",
      title: "name",
      minLength: 1,
      description: "What its tools are called under — mcp__<name>__<tool>. Letters, digits, '-' and '_'.",
    },
    command: { type: "string", title: "command", description: "For a server JaiRA starts (stdio): the program — npx, uvx, a full path. Set this or an address, not both." },
    args: { type: "array", title: "arguments", items: { type: "string" }, description: "Handed to the command in this order." },
    url: { type: "string", title: "address", description: "For a server JaiRA calls (HTTP): its MCP endpoint. Set this or a command, not both." },
  },
  required: ["name"],
};

/** How a server's row is coloured, from what the probe found. */
export function mcpRowState(enabled: boolean, status: McpServerStatus | undefined): ProviderState {
  if (!enabled) return "off";
  if (status === undefined) return "unchecked";
  if (status.state === "ready") return "available";
  if (status.state === "failed") return "unavailable";
  return "unconfigured";
}

/** A server row's first word. */
export function mcpWord(enabled: boolean, status: McpServerStatus | undefined): string {
  return !enabled ? "turned off" : status === undefined ? "not checked" : status.state;
}

/**
 * The sentence a row says after its state: how it is reached and what it listed —
 * "HTTP · http://127.0.0.1:3845/mcp · answered with 21 tools", "stdio · npx @playwright/mcp · 21 tools".
 */
export function mcpStatusLine(config: McpServerConfig, status: McpServerStatus | undefined): string {
  if (status === undefined) return `${isMcpStdio(config) ? "stdio" : "HTTP"} · ${mcpWhere(config)} · not asked yet`;
  if (status.state !== "ready") return status.reason ?? "";
  const count = `${status.tools.length} ${status.tools.length === 1 ? "tool" : "tools"}`;
  if (status.transport === "stdio") return `stdio · ${status.where} · ${count}`;
  return `${status.transport === "sse" ? "SSE" : "HTTP"} · ${status.where} · answered with ${count}`;
}

/** What a server row says after its word: its status line, or why it did not start. */
export function mcpDetail(enabled: boolean, server: McpServerConfig, status: McpServerStatus | undefined): string | undefined {
  return enabled && status?.state !== "not started" ? mcpStatusLine(server, status) : enabled && status?.reason ? status.reason : undefined;
}

/** The layer's own document with the new servers in it — one write for the lot. */
export function withServersAdded(doc: Record<string, unknown> | null, servers: Record<string, McpServerConfig>, entries: ReadonlyArray<{ name: string; config: McpServerConfig }>): Record<string, unknown> {
  const next = structuredClone(doc ?? {}) as Record<string, unknown>;
  const block = (next["mcp"] ??= {}) as Record<string, unknown>;
  const held = (block["servers"] ??= {}) as Record<string, unknown>;
  for (const entry of entries) if (servers[entry.name] === undefined && held[entry.name] === undefined) held[entry.name] = entry.config;
  return next;
}

/** Add a server from the new-server form: its path and parsed value, or a problem in words. */
export function newServerOf(draft: Record<string, unknown>, servers: Record<string, McpServerConfig>): { path: string; value: unknown } | { problem: string } {
  const { name, ...server } = draft as { name?: string } & Record<string, unknown>;
  try {
    if (typeof name !== "string" || name.length === 0) throw new Error("give the server a name");
    if (servers[name] !== undefined) throw new Error(`there is already a server called '${name}'`);
    // The parser main will run, run here first, so what is wrong is said beside the form.
    const parsed = parseMcp({ servers: { [name]: server } });
    return { path: `mcp.servers.${name}`, value: parsed.servers[name] };
  } catch (e) {
    return { problem: (e as Error).message.replace(/^config\.mcp\.servers\.[^:.\s]+[.:]?\s*/, "") };
  }
}

/** The detected servers a source lists that are not configured yet — what its Add writes. */
export function newFromSource(source: McpDetectedSource, servers: Readonly<Record<string, McpServerConfig>>): Array<{ name: string; config: McpServerConfig }> {
  return source.servers.filter((entry) => servers[entry.name] === undefined);
}

/** The one button a closed server row carries: the claims waiting to be accepted, or the secret it is not sent. */
export function mcpActionOf(enabled: boolean, server: McpServerConfig, status: McpServerStatus | undefined): { kind: "accept" | "secret"; label: string; title: string } | undefined {
  if (!enabled || status === undefined) return undefined;
  const claims = unacceptedClaims(server, status);
  if (claims.length > 0) return { kind: "accept", label: `Accept ${claims.length}…`, title: `${claims.length} ${claims.length === 1 ? "tool says what it counts" : "tools say what they count"} as — open to accept` };
  const missing = (status.credentials ?? mcpSecretsOf(server)).filter((secret) => secret.origin === undefined);
  if (missing.length > 0) return { kind: "secret", label: "Store a secret", title: `store ${missing.map((secret) => secret.credential).join(", ")}` };
  return undefined;
}

/** The secret a server is sent, as its closed row's chip: the first that was found, and where. */
export function mcpChipOf(enabled: boolean, status: McpServerStatus | undefined): AgentChip | undefined {
  if (!enabled || status === undefined) return undefined;
  const found = status.credentials.find((secret) => secret.origin !== undefined);
  return found?.origin !== undefined ? { kind: "key", name: found.credential, where: `in ${SECRET_SOURCE_LABELS[found.origin.source]}`, missing: false } : undefined;
}

/** One server another tool runs, as a tile on the "Found on this machine" shelf. */
export interface FoundServer {
  name: string;
  config: McpServerConfig;
  /** How it is reached and where it was found: "stdio · in Cursor". */
  sub: string;
  /** What Add writes: the command or the address. */
  what: string;
}

/**
 * The servers other tools run that are not configured here, a tile each (the person, 2026-11-17, "MCP
 * A"): from every place that listed some, in the order the places were read; a name two places list is
 * the first one's, since a second would be refused as the same name.
 */
export function foundServersOf(detected: readonly McpDetectedSource[] | undefined, servers: Readonly<Record<string, McpServerConfig>>): FoundServer[] {
  const seen = new Set<string>();
  const found: FoundServer[] = [];
  for (const source of detected ?? []) {
    if (source.state !== "found") continue;
    for (const entry of newFromSource(source, servers)) {
      if (seen.has(entry.name)) continue;
      seen.add(entry.name);
      found.push({ name: entry.name, config: entry.config, sub: `${isMcpStdio(entry.config) ? "stdio" : "HTTP"} · in ${source.label}`, what: mcpWhere(entry.config) });
    }
  }
  return found;
}

/** Where the shelf looked, in a sentence under it. */
export function lookedInOf(detected: readonly McpDetectedSource[] | undefined): string | undefined {
  if (detected === undefined || detected.length === 0) return undefined;
  // A place's own name may hold a comma ("Cursor, this project"), so the places are set apart with " · ".
  const list = detected.map((source) => source.label.replace(/^This /, "this ")).join(" · ");
  return `Looked in ${list} when this page opened. None is started until it is added.`;
}

/** What a detected source's row says after where it was found. */
export function detectedSaid(source: McpDetectedSource): string {
  const names = source.servers.map((entry) => entry.name).join(", ");
  return source.state === "found" ? [names, source.detail].filter((part) => part !== undefined && part.length > 0).join(" · ") : (source.detail ?? source.state);
}
