import { useMemo, type JSX } from "react";
import { View } from "@tamagui/core";
import { checkedAgo, providerGroups } from "@jaira/ui/connectionsModel";
import { engineRowsOf, type EngineId } from "@mist-weaver-framework/settings-ui/engines/model";
import { installLogsOf } from "@jaira/ui/installLog";
import { useMcpData } from "@jaira/ui/mcpData";
import { useShell } from "../../app/shell";
import { Txt } from "@mist-weaver-framework/ui";
import { Button } from "@mist-weaver-framework/ui";
import { AgentRows } from "./connections/AgentRows";
import { EngineRows } from "./connections/EngineRows";
import { ForgeRows } from "./connections/ForgeRows";
import { GitRows } from "./connections/GitRows";
import { McpServerRows } from "./connections/McpServerRows";
import { NeedsAttention, useSettingsShell } from "./NeedsAttention";
import { Hint } from "./bits";
import { useEngines } from "./useEngines";
import { useProviders } from "./useProviders";
import { SettingsGroup, SettingsSection, speechEngineSubject } from "@mist-weaver-framework/settings-ui";

/**
 * Settings → Connections: what JaiRA can reach, and as whom — the agents, the engines that
 * run models here, the MCP servers, git and the forges, each a card of rows closed to a line
 * (`connections/Closed.tsx`) with a shelf under it of what is not set up yet (`connections/Shelf.tsx`).
 * Where models come from, a model API's key among them, is Settings → Models. Its rows are built from the
 * store; what is asked of main is `connectionsModel.ts`'s and `mcpData.ts`'s. How the re-check line looks:
 *
 *   the re-check line    in a section's heading, in its font (450 on a 1.3 line): row, centred, gap 8,
 *                        app 11/12.5; when the checks ran (--dim) and Re-check, a ghost button in the
 *                        same font (its tracking `normal`)
 */
export function ConnectionsPage(): JSX.Element {
  const { state, actions } = useShell();
  const { forgeOAuth } = useSettingsShell();
  const mcp = useMcpData(true, state.settingsConfig);
  const layer = state.configLayer;
  // Settings' path reads its own layers, which exist once they are read.
  const editable = state.settingsConfig !== null;
  const rows = useProviders();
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
        <AgentRows {...rows} specs={providerGroups(state.executors).agents} />
      </SettingsSection>
      <EnginesPart />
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

/** Settings → Connections → Engines: what runs a model on this machine. Which models there are is Settings → Models. */
function EnginesPart(): JSX.Element {
  const { state, actions } = useShell();
  const engines = useEngines();
  const { view, speech, problem, speechProblem, checking, look, onConnect } = engines;
  const rows = useMemo(() => (view === undefined ? [] : engineRowsOf(view, speech)), [view, speech]);
  const kindOf = (id: EngineId): "engine" | "speech" => (id === "llama" ? "engine" : "speech");
  return (
    <SettingsSection
      id="engines"
      title="Engines"
      info={`The programs that run a model on this machine${view === undefined ? "" : ` (${view.machine})`}: a build suited to it is a press away, and one you have already is found. The models they run, and which is served, are under Models.`}
      action={
        <Button kind="ghost" disabled={checking} title="Look again, and ask for newer builds" onPress={() => look(true)} font={RECHECK}>
          {checking ? "checking…" : "Check for builds"}
        </Button>
      }
      // The card is EngineRows' own, with the shelf of engines not installed under it.
      plain
      holds={false}
    >
      {view === undefined ? (
        <SettingsGroup>
          <Hint card>{problem !== undefined ? `This machine could not be looked at: ${problem}` : "Looking at this machine…"}</Hint>
        </SettingsGroup>
      ) : (
        <EngineRows
          rows={rows}
          logs={state.installLogs}
          busy={engines.busy}
          onInstall={(id, build) => void onConnect(id === "llama" ? { type: "engine-install", build } : { type: "speech-install", build })}
          onCancel={(id, build) => void onConnect(id === "llama" ? { type: "cancel", job: build } : { type: "speech-cancel-install", kind: id })}
          onHideLog={(id, build) => actions.hideInstallLog({ kind: kindOf(id), name: id === "llama" ? build : speechEngineSubject(id) })}
          onUse={(id, engine) => void onConnect(id === "llama" ? { type: "engine-use", engine } : { type: "speech-engine-use", kind: id, engine })}
          onRemove={(id, engine) => void onConnect(id === "llama" ? { type: "engine-remove", engine } : { type: "speech-engine-remove", engine })}
        />
      )}
      {view !== undefined && speechProblem !== undefined ? <Hint>{`The speech engines could not be looked at: ${speechProblem}`}</Hint> : null}
    </SettingsSection>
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
