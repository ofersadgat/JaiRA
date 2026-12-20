import type { JSX } from "react";
import { View } from "@tamagui/core";
import { checkedAgo, engineJobFor, isModelDownloadJob, isSpeechJob, providerGroups, useLocalEngines, useLocalModels, useSpeech } from "@jaira/ui/connectionsModel";
import { canPlaySound } from "@jaira/ui/speechPlayback";
import { installLogsOf } from "@jaira/ui/installLog";
import { useMcpData } from "@jaira/ui/mcpData";
import type { ProvidersPaneProps } from "@jaira/ui/providersPaneTypes";
import { useShell } from "../../app/shell";
import { Txt } from "@mist-weaver-framework/ui";
import { Button } from "@mist-weaver-framework/ui";
import { AgentRows } from "./connections/AgentRows";
import { ApiRows, ProviderRows } from "./connections/ProviderRows";
import { ForgeRows } from "./connections/ForgeRows";
import { GitRows } from "./connections/GitRows";
import { McpServerRows } from "./connections/McpServerRows";
import { NeedsAttention, useSettingsShell } from "./NeedsAttention";
import { Body, Card, EnginesSection, Group, modelDownloadSubject, SettingsAppContext, SettingsSection, speechEngineSubject, speechModelSubject, type ConnectRequest } from "@mist-weaver-framework/settings-ui";

/**
 * Settings → Connections: what JaiRA can reach, and as whom — the agents, the model APIs, the local
 * models, the MCP servers, git and the forges, each a card of rows closed to a line (`connections/Closed.tsx`)
 * — the agents', the MCP servers', git's and the forges' with a shelf under them of what is not set up
 * yet (`connections/Shelf.tsx`). Its rows are built from the store; what
 * is asked of main (the local ports, the weights, the MCP servers) is `connectionsModel.ts`'s and
 * `mcpData.ts`'s. How the re-check line looks:
 *
 *   the re-check line    in a section's heading, in its font (450 on a 1.3 line): row, centred, gap 8,
 *                        app 11/12.5; when the checks ran (--dim) and Re-check, a ghost button in the
 *                        same font (its tracking `normal`)
 */
export function ConnectionsPage(): JSX.Element {
  const { state, actions } = useShell();
  const { forgeOAuth } = useSettingsShell();
  const mcp = useMcpData(true, state.settingsConfig);
  const local = useLocalModels(true, state.availability.checkedAt, state.settingsConfig);
  const layer = state.configLayer;
  // Settings' path reads its own layers, which exist once they are read.
  const editable = state.settingsConfig !== null;
  const groups = providerGroups(state.executors);
  const rows: ProvidersPaneProps = {
    config: state.settingsConfig,
    executors: state.executors,
    routeProbes: state.modelProbes,
    executorProbes: state.probes,
    secrets: state.secrets,
    busy: state.busy,
    layer,
    editable,
    onSaveRoute: actions.saveModels,
    onSaveExecutor: actions.setExecutorConfig,
    onAdd: actions.addExecutor,
    onRemove: actions.removeExecutor,
    onSaveCredential: actions.saveCredential,
    signingIn: new Set(state.signingIn),
    onSignIn: (name) => void actions.signIn(name),
    onCancelSignIn: (name) => void actions.cancelSignIn(name),
    onSignOut: (name) => void actions.signOut(name),
    onSetUpToken: (name) => void actions.setUpToken(name),
    onSaveToken: (name, token) => actions.saveToken(name, token),
    installing: new Set(state.installing),
    installLogs: installLogsOf(state.installLogs, "agent"),
    onInstall: (name, method) => void actions.installAgent(name, method),
    onCancelInstall: (name) => void actions.cancelInstall(name),
    onHideInstallLog: (name) => actions.hideInstallLog({ kind: "agent", name }),
    onUseCommand: (name, path) => void actions.useAgentCommand(name, path),
    onRecheck: () => void actions.recheckAvailability(),
    rechecking: state.rechecking,
    localServers: local.localServers,
    // The ports now, and the local route's own check — which is what turns its row from "not
    // reachable" to ready, and refreshes the catalog's local models.
    onScanLocal: () => {
      local.scan();
      void actions.recheckAvailability();
    },
    scanningLocal: local.scanning || state.rechecking,
    weights: local.weights,
  };
  return (
    <>
      <NeedsAttention page="connections" />
      <SettingsSection
        id="agents"
        title="Agents"
        info="They answer by RUNNING — reading files, executing commands — on their own subscription or key. A model id's prefix names one: claude-cli/sonnet."
        action={<RecheckLine checkedAt={state.availability.checkedAt} rechecking={state.rechecking} busy={state.busy} onRecheck={actions.recheckAvailability} />}
        // The card is AgentRows' own, with the shelf of agents not installed under it.
        plain
      >
        <AgentRows {...rows} specs={groups.agents} />
      </SettingsSection>
      <SettingsSection
        id="model-apis"
        title="Model APIs"
        info="They return a completion for a key. A model id's prefix names one — anthropic/claude-sonnet-5 goes to the first of these."
        // The card is ApiRows' own, with the shelf of APIs that have no key under it.
        plain
      >
        <ApiRows {...rows} specs={groups.apis} />
      </SettingsSection>
      <SettingsSection
        id="local-models"
        title="Local models"
        info="What runs on this machine: an OpenAI-compatible server (Ollama, LM Studio, llama.cpp, vLLM, Jan), found by asking the usual ports for a model list, and GGUF weights loaded into JaiRA itself."
      >
        <ProviderRows {...rows} specs={groups.local} />
      </SettingsSection>
      <LocalEngines />
      <SettingsSection
        id="mcp-servers"
        title="MCP servers"
        info="Servers whose tools an agent can call: a command JaiRA starts, or a URL it calls. Every agent run is handed the ones that are on, and a permission set says what each of their tools may do (Settings → Tools)."
        action={<RecheckLine checkedAt={mcp.report?.checkedAt ?? 0} rechecking={mcp.rechecking} busy={state.busy} onRecheck={mcp.recheck} />}
        // The card is McpServerRows' own, with the shelf of servers other tools run under it.
        plain
      >
        <McpServerRows config={state.settingsConfig} layer={layer} busy={state.busy} editable={editable} secrets={state.secrets} mcp={mcp} onSave={actions.saveConfig} />
      </SettingsSection>
      <SettingsSection
        id="git"
        title="Git"
        info="The git JaiRA runs for worktrees, diffs and pushes, where agents run. GitHub's and GitLab's own CLIs are for agents that call a forge from a shell: JaiRA itself reaches a forge through the connections under Forges."
        // The card is GitRows' own, with the shelf of forge CLIs not installed under it.
        plain
      >
        <GitRows
          checks={state.availability.gitClis}
          installing={new Set(state.installingGitClis)}
          logs={installLogsOf(state.installLogs, "gitCli")}
          busy={state.busy}
          onInstall={(name, method) => void actions.installGitCli(name, method)}
          onCancel={(name) => void actions.cancelGitCliInstall(name)}
          onHideLog={(name) => actions.hideInstallLog({ kind: "gitCli", name })}
          onRecheck={() => void actions.recheckAvailability()}
          rechecking={state.rechecking}
        />
      </SettingsSection>
      <SettingsSection
        id="forges"
        title="Forges"
        info="Where a review can also be opened as a merge request. A project's git remote picks the connection by host."
        // The card is ForgeRows' own, with the shelf of connections not signed in to under it.
        plain
      >
        <ForgeRows
          config={state.settingsConfig}
          layer={layer}
          busy={state.busy}
          editable={editable}
          checks={state.availability.forges ?? []}
          secrets={state.secrets}
          onSave={actions.saveConfig}
          onSaveToken={actions.saveForgeToken}
          oauth={forgeOAuth}
          onOpenTools={() => actions.setSection("tools")}
        />
      </SettingsSection>
    </>
  );
}

/** What the shared parts call JaiRA ("JaiRA installs one…"). */
const JAIRA_APP = { name: "JaiRA" } as const;

/**
 * Settings → Connections → Local engines, under Local models (the same `local` route): llama.cpp's
 * `llama-server`s here, the builds to install, and the GGUFs in Hugging Face's cache with Serve. Drawn
 * whole by settings-ui's `EnginesSection` — its own heading, which the sidebar's accordion lists — from
 * the framework's view the engine hands over (`localEngines:look`); JaiRA only carries its presses out:
 * an install is one of its install jobs (its log is the part's terminal), and use and serve are settings
 * writes in the layer Settings is editing. Its "Get a model" asks the engine (`localEngines:hub`); a
 * download is an install job too, under its subject, and a model's Remove is the engine's to refuse.
 * A model's Options Apply (`localEngines:options`) remembers its launch options and, when it is the one
 * served, writes the route again with them; the view it answers shows the new options and command.
 *
 * Under them, the Speech part (settings-ui's `SpeechSection`, drawn by `EnginesSection` from the
 * framework's view, `speech:look`): whisper.cpp and audio.cpp here, their builds and the speech models,
 * and what serves dictation and reading aloud. Its installs and downloads are install jobs under their
 * subjects (`speech-engine:<kind>`, `speech-model:<entry>`); a use writes `models.speech.<task>` in the
 * layer Settings is editing (`speech:use`). "Try it" reads a line aloud (`speech:speak`) and plays it
 * where this window can play sound (`speechPlayback.ts`); where it cannot, it is not offered, and the
 * part says so.
 */
function LocalEngines(): JSX.Element {
  const { state, actions } = useShell();
  const engines = useLocalEngines(true, state.availability.checkedAt);
  const speech = useSpeech(true, state.availability.checkedAt);
  const view = engines.view;
  const sound = canPlaySound();
  const onSpeech = async (request: ConnectRequest): Promise<void> => {
    const layer = state.configLayer;
    const next =
      request.type === "speech-install"
        ? // A speech build's id begins with its kind (`whisper:ggml-org:…`, `audiocpp:…`): its job's subject is the kind's.
          await actions.speechJob({ type: "install", build: request.build, subject: speechEngineSubject(request.build.startsWith("audiocpp:") ? "audiocpp" : "whisper") })
        : request.type === "speech-cancel-install"
          ? void (await actions.cancelSpeechJob({ type: "install", kind: request.kind }))
          : request.type === "speech-engine-use"
            ? await actions.speechAct({ type: "use-engine", engine: request.engine }, layer)
            : request.type === "speech-engine-remove"
              ? await actions.speechAct({ type: "remove-engine", engine: request.engine }, layer)
              : request.type === "speech-model-download"
                ? await actions.speechJob({ type: "download", entry: request.entry, subject: speechModelSubject(request.entry) })
                : request.type === "speech-model-cancel"
                  ? void (await actions.cancelSpeechJob({ type: "download", entry: request.entry }))
                  : request.type === "speech-model-remove"
                    ? await actions.speechAct({ type: "remove-model", model: request.model }, layer)
                    : request.type === "speech-use"
                      ? await actions.speechAct({ type: "use", task: request.task, model: request.model, ...(request.voice !== undefined ? { voice: request.voice } : {}) }, layer)
                      : undefined;
    if (next !== undefined) speech.set(next);
  };
  const onConnect = async (request: ConnectRequest): Promise<void> => {
    if (request.type.startsWith("speech-")) return onSpeech(request);
    const layer = state.configLayer;
    const next =
      request.type === "engine-install"
        ? await actions.installEngine(request.build)
        : request.type === "engine-use"
          ? await actions.engineAct({ type: "use", engine: request.engine }, layer)
          : request.type === "engine-remove"
            ? await actions.engineAct({ type: "remove", engine: request.engine }, layer)
            : request.type === "engine-serve"
              ? await actions.engineAct({ type: "serve", model: request.model }, layer)
              : request.type === "engine-options"
                ? await actions.engineAct({ type: "options", model: request.model, profile: request.profile }, layer)
                : request.type === "model-download"
                  ? await actions.downloadModel({ repo: request.repo, revision: request.revision, quant: request.quant }, modelDownloadSubject(request.repo, request.quant))
                  : request.type === "model-remove"
                    ? await actions.engineAct({ type: "remove-model", model: request.model }, layer)
                    : request.type === "cancel"
                      ? void (await (isModelDownloadJob(state.installLogs, request.job) ? actions.cancelModelDownload(request.job) : actions.cancelEngineInstall(request.job)))
                      : undefined;
    if (next !== undefined) engines.set(next);
  };
  return (
    <View flexDirection="column" maxWidth={740}>
      <SettingsAppContext.Provider value={JAIRA_APP}>
        {view !== undefined ? (
          <EnginesSection
            engines={view}
            jobFor={engineJobFor(state.installLogs, view, speech.view)}
            hide={(id) => actions.hideInstallLog({ kind: isSpeechJob(state.installLogs, id) ? "speech" : isModelDownloadJob(state.installLogs, id) ? "model" : "engine", name: id })}
            onConnect={onConnect}
            onHub={actions.askHub}
            busy={state.busy || engines.checking || speech.checking}
            {...(speech.view !== undefined ? { speech: speech.view } : {})}
            {...(sound ? { onTrySpeak: actions.trySpeak } : {})}
          />
        ) : (
          // Before the first look answers: the part's own heading, and what it is doing.
          <>
            <Group title="Local engines" note="llama.cpp's llama-server runs a downloaded GGUF model on this machine's GPU and memory." />
            <Card>
              <Body soft style={{ fontSize: 13, paddingHorizontal: 14, paddingVertical: 10 }}>
                {engines.problem !== undefined ? `This machine could not be looked at: ${engines.problem}` : "Looking at this machine…"}
              </Body>
            </Card>
          </>
        )}
        {view !== undefined && speech.problem !== undefined && speech.view === undefined ? (
          <Body soft style={{ fontSize: 12, marginTop: 8 }}>{`The speech engines could not be looked at: ${speech.problem}`}</Body>
        ) : null}
        {view !== undefined && speech.view !== undefined && !sound ? (
          // JaiRA for Windows has no way to play sound yet: reading aloud is set here, but not tried.
          <Body soft style={{ fontSize: 12, marginTop: 8 }}>This window cannot play sound, so reading aloud is not tried from here.</Body>
        ) : null}
      </SettingsAppContext.Provider>
    </View>
  );
}

/** The re-check line's font and its button's: the section heading's (450, line 1.3) at 11/12.5. */
const RECHECK = { voice: "app", scale: 11 / 12.5, weight: 450, lineHeight: 1.3 } as const;

/** When the checks last ran, and Re-check — at the head of the section they are about. */
function RecheckLine({ checkedAt, rechecking, busy, onRecheck }: { checkedAt: number; rechecking: boolean; busy: boolean; onRecheck: () => void }): JSX.Element {
  return (
    <View flexDirection="row" alignItems="center" gap={8} flexShrink={0}>
      {/* The heading's -0.005em, kept as its length: at 1.1× that is -0.00625 of this 11/12.5. */}
      <Txt spec={{ ...RECHECK, color: "dim", ls: (-0.005 * 1.1) / (11 / 12.5) }}>{checkedAgo(checkedAt)}</Txt>
      <Button kind="ghost" onPress={onRecheck} disabled={busy || rechecking} font={RECHECK}>
        {rechecking ? "checking…" : "Re-check"}
      </Button>
    </View>
  );
}
