import { useLocalModels } from "@jaira/ui/connectionsModel";
import { installLogsOf } from "@jaira/ui/installLog";
import type { ProvidersPaneProps } from "@jaira/ui/providersPaneTypes";
import { useShell } from "../../app/shell";

/** The agents and the model routes as Settings draws and writes them: the agents under Connections, the routes under Models → Sources. */
export function useProviders(): ProvidersPaneProps {
  const { state, actions } = useShell();
  const local = useLocalModels(true, state.availability.checkedAt, state.settingsConfig);
  const layer = state.configLayer;
  // Settings' path reads its own layers, which exist once they are read.
  const editable = state.settingsConfig !== null;
  return {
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
}
