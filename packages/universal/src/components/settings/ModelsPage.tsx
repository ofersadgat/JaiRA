import { useEffect, useMemo, useRef, useState, type JSX } from "react";
import { View } from "@tamagui/core";
import { DEFAULT_EXECUTOR, type CatalogStatusView, type ChatNamesView, type ConfigLayer, type ConfigView } from "@jaira/shared/browser";
import { aboutModelOf, Aliases, cannotHere, Families, speechOptionsOf, speechVoicesOf, NAMES_INFO, type NamesPort } from "@mist-weaver-framework/settings-ui/names";
import { Folders, FOLDERS_INFO, Library, LIBRARY_INFO, SOURCES_INFO, type FoldersSetting } from "@mist-weaver-framework/settings-ui/library";
import { catalogLastLine, useCatalogStatus, type CatalogState } from "@jaira/ui/catalogModel";
import { modelFactsOf } from "@jaira/ui/llmConfigModel";
import { useModelParameters } from "@jaira/ui/modelParameters";
import { defaultOverlayOf, layerWordOf } from "@jaira/ui/modelsPageModel";
import { modelOptionsOf, namesBlockOf, namesHere, namesPatch, NO_PICTURES, othersOf, routesForOf, speechHere, standingHere } from "@jaira/ui/namesModel";
import { routesServed } from "@jaira/ui/sourcesModel";
import { useMachines } from "@jaira/ui/machinesModel";
import { useShell } from "../../app/shell";
import { Txt } from "@mist-weaver-framework/ui";
import { FolderBrowser } from "../floats/FolderBrowser";
import { Disclosure } from "../form/Field";
import { Hint } from "./bits";
import { NeedsAttention } from "./NeedsAttention";
import { goToPart, wantPart } from "./parts";
import { SourceRows } from "./SourceRows";
import { useEngines, type EnginesHere } from "./useEngines";
import { useProviders } from "./useProviders";
import { Button } from "@mist-weaver-framework/ui";
import { ExecutorRoutes, ExecutorTree } from "./ExecutorTree";
import { SettingsGroup, SettingsSection } from "./SettingsPage";

/**
 * Settings → Models: who answers by name (Families, Aliases), where models come from and are kept
 * (Sources, Folders), every model there is (Library), and, under Advanced, the routes a model id's prefix
 * dispatches to and the executor tree. What each reads and writes is `namesModel.ts`'s,
 * `sourcesModel.ts`'s and `modelsPageModel.ts`'s; the panes are the framework's
 * (`@mist-weaver-framework/settings-ui/names`, `/library`).
 */
export function ModelsPage(): JSX.Element {
  const { state, actions } = useShell();
  const catalog = useCatalogStatus(state.availability.checkedAt);
  const engines = useEngines();
  const config = state.settingsConfig;
  const [show, setShow] = useState<ShownAlias | undefined>(undefined);
  if (config === null) {
    return (
      <Txt spec={{ voice: "app", scale: 13 / 12.5, color: "dim" }} paddingVertical={8}>
        The configuration could not be read.
      </Txt>
    );
  }
  const layer = state.configLayer;
  const locked = state.busy;
  const overlay = defaultOverlayOf(config, layer);
  const onOverlay = (next: Parameters<typeof actions.saveDefinition>[1]): void => void actions.saveDefinition(DEFAULT_EXECUTOR, next, layer);
  const tree = state.availability.tree;
  const notYet = <Hint card>Not resolved yet — the startup check has not finished.</Hint>;
  return (
    <>
      <NeedsAttention page="models" />
      <ModelNames key={`names:${layer}`} config={config} layer={layer} catalog={catalog.view} engines={engines} show={show} />
      <ModelsHere
        key={`here:${layer}`}
        config={config}
        layer={layer}
        catalog={catalog}
        engines={engines}
        onEditAlias={(name) => {
          setShow((was) => ({ name, at: (was?.at ?? 0) + 1 }));
          goToPart("aliases");
        }}
      />
      <SettingsSection
        id="advanced"
        title="Advanced"
        info="Where a model id's prefix sends a call: claude-cli/… to the CLI agent, anthropic/… to the API. Derived from everything available, so an agent or a key you set up appears here by itself. Under it, the default executor as the tree it is: an operation executor over a function executor and a router, and the layers wrapped around each. What every UI-initiated operation uses — starting a task, proposing workflow changes, summarizing a conversation. Nothing here has to be configured: what is shown is derived from what is available, and a change pins only the field you changed."
      >
        {tree === undefined ? (
          notYet
        ) : (
          <>
            <Disclosure card summary="Routes" desc="where a model id's prefix sends a call">
              <ExecutorRoutes resolved={tree} overlay={overlay} locked={locked} onOverlay={onOverlay} />
            </Disclosure>
            <Disclosure card summary="How a call is dispatched" desc="the executor tree, and the layers around each level">
              <ExecutorTree resolved={tree} overlay={overlay} locked={locked} agents={state.executors.map((e) => e.name)} onOverlay={onOverlay} split />
            </Disclosure>
          </>
        )}
      </SettingsSection>
    </>
  );
}

/**
 * A button in a section's heading is set in the heading's font: its size, weight and line, not its
 * tracking, which stays the heading's own.
 */
export const SECTION_FONT = { scale: 1.1, weight: 450, lineHeight: 1.3 } as const;

/**
 * Families and Aliases (decision 0041): the framework's panes over this layer. Each edit is written by
 * itself, so nothing is locked while one is: a box would lose the cursor.
 */
function ModelNames({ show, ...of }: NamesOf & { show: ShownAlias | undefined }): JSX.Element {
  return <NamesSections {...useNamesPort(of)} show={show} />;
}

/** An alias to open, asked for from the library; `at` moves with each asking. */
type ShownAlias = { name: string; at: number };

/** What the names of a page are worked out from. */
type NamesOf = { config: ConfigView; layer: ConfigLayer; catalog: CatalogStatusView | null; engines: EnginesHere };

function useNamesPort({ config, layer, catalog, engines: { speech: spoken } }: NamesOf): NamesPort {
  const { state, actions } = useShell();
  const { availability } = state;
  const saves = useRef(actions);
  saves.current = actions;
  const last = useRef<Promise<void>>(Promise.resolve());
  // A permission set is a name too: none here may be called what one is. And a workflow may be asked by name.
  const [view, setView] = useState<ChatNamesView | undefined>(undefined);
  useEffect(() => {
    let live = true;
    saves.current.settingsNames().then((next) => live && setView(next), () => undefined);
    return () => void (live = false);
  }, [state.settingsPath, state.at]);
  const sets = view === undefined ? undefined : JSON.stringify(view.permissionSets);
  const workflows = useMemo(() => view?.workflows?.flatMap((one) => (one.signature === undefined ? [] : [{ id: one.id, signature: one.signature }])), [view]);
  return useMemo<NamesPort>(() => {
    const speech = speechHere(config);
    const models = [...modelOptionsOf(availability, catalog), ...speechOptionsOf(speech)];
    const names = { ...namesHere(config, availability, models), ...(sets !== undefined ? { permissionSets: JSON.parse(sets) as string[] } : {}) };
    const standing = standingHere(availability, speech);
    return {
      names,
      here: namesBlockOf(config[layer]),
      others: othersOf(config, layer),
      shipped: namesBlockOf(config.system),
      // One after another: each writes the layer's whole document, as the one before left it.
      onWrite: (changes) => (last.current = last.current.then(() => saves.current.saveModels(namesPatch(changes), layer))),
      tryIt: (message) => saves.current.tryNames(message),
      standing,
      models,
      ...(workflows !== undefined ? { workflows } : {}),
      routesFor: routesForOf(availability),
      useModelFacts: useFactsOf,
      aboutModel: aboutModelOf(names, standing),
      cannot: cannotHere(models, NO_PICTURES),
      voices: speechVoicesOf(spoken),
      startsWith: "message",
      layerWord: layerWordOf(layer),
    };
  }, [config, layer, catalog, availability, sets, workflows, spoken]);
}

const useFactsOf: NonNullable<NamesPort["useModelFacts"]> = (written) => modelFactsOf(useModelParameters(written));

/** The two sections, from the port alone, so a specimen draws them too. */
export function NamesSections({ show, ...port }: NamesPort & { show?: ShownAlias | undefined }): JSX.Element {
  const [adding, setAdding] = useState<"family" | "alias" | undefined>(undefined);
  const add = (what: "family" | "alias"): JSX.Element => (
    <Button kind="ghost" disabled={port.locked === true || adding === what} onPress={() => setAdding(what)} font={SECTION_FONT}>
      {what === "family" ? "Add a family" : "Add an alias"}
    </Button>
  );
  return (
    <>
      <SettingsSection
        id="families"
        title="Families"
        info={NAMES_INFO.families}
        action={add("family")}
        plain
        holds={Object.keys(port.here.families ?? {}).length > 0}
      >
        <Families {...port} adding={adding === "family"} onAdding={(next) => setAdding(next ? "family" : undefined)} onNewAlias={() => setAdding("alias")} />
      </SettingsSection>
      <SettingsSection
        id="aliases"
        title="Aliases"
        info={NAMES_INFO.aliases}
        action={add("alias")}
        plain
        holds={Object.keys(port.here.aliases ?? {}).length > 0}
      >
        <Aliases {...port} {...(show !== undefined ? { show } : {})} adding={adding === "alias"} onAdding={(next) => setAdding(next ? "alias" : undefined)} />
      </SettingsSection>
    </>
  );
}

/** When the catalog was last asked, and Refresh: in the Sources heading, in its font (450 at 1.1×, line 1.3). */
function CatalogAside({ catalog }: { catalog: CatalogState }): JSX.Element {
  const last = catalogLastLine(catalog.view, catalog.now);
  return (
    <View flexDirection="row" alignItems="center" gap={10}>
      {last !== undefined ? <Txt register="app-secondary" spec={{ lineHeight: 1.3, ls: -0.005 }}>{last}</Txt> : null}
      <Button kind="ghost" disabled={catalog.busy} onPress={catalog.refresh} font={SECTION_FONT}>
        {catalog.busy ? "Refreshing…" : "Refresh"}
      </Button>
    </View>
  );
}

/**
 * Sources, Folders and Library: the framework's panes (`settings-ui/library`) over the catalog and over one
 * look at this machine's engines and models (`useEngines`), which Connections' Engines draws too.
 */
function ModelsHere({ catalog, layer, config, engines, onEditAlias }: { catalog: CatalogState; layer: ConfigLayer; config: ConfigView; engines: EnginesHere; onEditAlias: (name: string) => void }): JSX.Element {
  const { state, actions } = useShell();
  const providers = useProviders();
  const names = useNamesPort({ config, layer, catalog: catalog.view, engines });
  const { view } = engines;
  const [adding, setAdding] = useState(false);
  const [browsing, setBrowsing] = useState<((dir: string | undefined) => void) | undefined>(undefined);
  const self = useMachines()[0]?.self;
  const setting = ((config[layer] as { models?: { folders?: FoldersSetting } } | null)?.models?.folders ?? {}) as FoldersSetting;
  const { modelProbes } = state;
  const routes = useMemo(() => routesServed(catalog.view, (route) => modelProbes[route] === undefined || modelProbes[route]!.status === "ok"), [catalog.view, modelProbes]);
  const looking = (
    <SettingsGroup>
      <Hint card>{engines.problem !== undefined ? `This machine could not be looked at: ${engines.problem}` : "Looking at this machine…"}</Hint>
    </SettingsGroup>
  );
  return (
    <>
      <SettingsSection id="sources" title="Sources" info={SOURCES_INFO} action={<CatalogAside catalog={catalog} />} plain holds={false}>
        {catalog.view === null ? (
          <SettingsGroup>
            <Hint card>Reading the catalog…</Hint>
          </SettingsGroup>
        ) : (
          <SourceRows catalog={catalog} providers={providers} engines={view} onConnections={() => actions.setSection("connections")} onFolders={() => goToPart("folders")} onToken={() => engines.look()} />
        )}
      </SettingsSection>
      <SettingsSection
        id="folders"
        title="Folders"
        info={FOLDERS_INFO}
        plain
        holds={setting.load !== undefined || setting.install !== undefined}
      >
        {view?.folders === undefined ? (
          looking
        ) : (
          <Folders
            folders={view.folders}
            setting={setting}
            locked={state.busy}
            adding={adding}
            onAdding={setAdding}
            onWrite={async (next) => {
              await actions.saveModels({ folders: next.load === undefined && next.install === undefined ? undefined : next }, layer);
              engines.look();
            }}
            {...(self !== undefined ? { onBrowse: () => new Promise<string | undefined>((resolve) => setBrowsing(() => resolve)) } : {})}
          />
        )}
      </SettingsSection>
      <SettingsSection id="library" title="Library" info={LIBRARY_INFO} action={view === undefined ? undefined : <Txt register="app-secondary" spec={{ lineHeight: 1.3, ls: -0.005 }}>{view.machine}</Txt>} plain holds={false}>
        {view === undefined ? (
          looking
        ) : (
          <Library
            engines={view}
            speech={engines.speech}
            routes={routes}
            names={names}
            jobFor={engines.jobFor}
            hide={engines.hide}
            onConnect={engines.onConnect}
            busy={engines.busy}
            onHub={actions.askHub}
            onTrySpeak={engines.onTrySpeak}
            onShowEngine={() => {
              wantPart("engines");
              actions.setSection("connections");
            }}
            onEditAlias={onEditAlias}
          />
        )}
        {engines.speechProblem !== undefined ? <Hint>{`The speech models could not be looked at: ${engines.speechProblem}`}</Hint> : null}
        {engines.speech !== undefined && engines.onTrySpeak === undefined ? <Hint>This window cannot play sound, so a voice is not tried from here.</Hint> : null}
      </SettingsSection>
      {browsing !== undefined && self !== undefined ? (
        <FolderBrowser
          machines={[{ id: self.id, label: self.label }]}
          initial={self.id}
          mode="folder"
          onClose={() => {
            browsing(undefined);
            setBrowsing(undefined);
          }}
          onChosen={(_, dir) => {
            browsing(dir);
            setBrowsing(undefined);
          }}
        />
      ) : null}
    </>
  );
}
