import { useEffect, useMemo, useRef, useState, type JSX } from "react";
import { View } from "@tamagui/core";
import { DEFAULT_EXECUTOR, type CatalogStatusView, type ChatNamesView, type ConfigLayer, type ConfigView } from "@jaira/shared/browser";
import { aboutModelOf, Aliases, CANNOT, Families, NAMES_INFO, type NamesPort } from "@mist-weaver-framework/settings-ui/names";
import { SOURCE_BRAND, catalogLastLine, catalogRowOf, useCatalogStatus, type CatalogState } from "@jaira/ui/catalogModel";
import { modelFactsOf } from "@jaira/ui/llmConfigModel";
import { useModelParameters } from "@jaira/ui/modelParameters";
import { defaultOverlayOf, layerWordOf } from "@jaira/ui/modelsPageModel";
import { modelOptionsOf, namesBlockOf, namesHere, namesPatch, othersOf, routesForOf, standingOf } from "@jaira/ui/namesModel";
import { useShell } from "../../app/shell";
import { Press, Txt, edge, lengthToken } from "@mist-weaver-framework/ui";
import { useTokens } from "@mist-weaver-framework/ui";
import { Pill } from "../Pill";
import { Icon } from "../panel/Icon";
import { Disclosure } from "../form/Field";
import { Hint, Mark } from "./bits";
import { Button } from "@mist-weaver-framework/ui";
import { ExecutorRoutes, ExecutorTree } from "./ExecutorTree";
import { SettingsSection, useDrawnRow } from "./SettingsPage";

/**
 * Settings → Models: who answers by name (Families, Aliases), the routes a model id's prefix dispatches to,
 * the catalog the routes report, and — under Advanced — the executor tree. What each reads and writes is
 * `namesModel.ts`'s, `modelsPageModel.ts`'s and `catalogModel.ts`'s; the names are the framework's panes
 * (`@mist-weaver-framework/settings-ui/names`). What it adds to the page's look:
 *
 *   a catalog row               padding 13 16 in a card, a --line between; the hover wash
 *   its head                    row, centred, gap 8; the title app 600 at 13/12.5, growing
 *   its version                 data 10.5/12 --dim
 *   what it says                30 in, app 11.5/12.5, line 1.45, --dim; its state --text (--bad failed)
 *   its fix                     app 11/12.5, line 1.4, --accent, 2 above
 *   the catalog's aside         row, centred, gap 10
 *   a row's count               data-secondary, tabular, 8 before the pill
 */
export function ModelsPage(): JSX.Element {
  const { state, actions } = useShell();
  const catalog = useCatalogStatus(state.availability.checkedAt);
  const config = state.settingsConfig;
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
      <ModelNames key={layer} config={config} layer={layer} catalog={catalog.view} />
      <SettingsSection
        id="routes"
        title="Routes"
        info="Where a model id's prefix sends a call — claude-cli/… to the CLI agent, anthropic/… to the API. Derived from everything available, so a provider or agent you set up appears here by itself; configuring one pins only what you changed."
      >
        {tree === undefined ? notYet : <ExecutorRoutes resolved={tree} overlay={overlay} locked={locked} onOverlay={onOverlay} />}
      </SettingsSection>
      <CatalogSection catalog={catalog} />
      <SettingsSection
        id="advanced"
        title="Advanced"
        info="The default executor as the tree it is: an operation executor over a function executor and a router, and the layers wrapped around each. What every UI-initiated operation uses — starting a task, proposing workflow changes, summarizing a conversation. Nothing here has to be configured: what is shown is derived from what is available, and a change pins only the field you changed."
      >
        {tree === undefined ? (
          notYet
        ) : (
          <Disclosure card summary="How a call is dispatched" desc="the executor tree, and the layers around each level">
            <ExecutorTree resolved={tree} overlay={overlay} locked={locked} agents={state.executors.map((e) => e.name)} onOverlay={onOverlay} split />
          </Disclosure>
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
function ModelNames({ config, layer, catalog }: { config: ConfigView; layer: ConfigLayer; catalog: CatalogStatusView | null }): JSX.Element {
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
  const port = useMemo<NamesPort>(() => {
    const models = modelOptionsOf(availability, catalog);
    const names = { ...namesHere(config, availability, models), ...(sets !== undefined ? { permissionSets: JSON.parse(sets) as string[] } : {}) };
    const standing = standingOf(availability);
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
      cannot: CANNOT,
      startsWith: "message",
      layerWord: layerWordOf(layer),
    };
  }, [config, layer, catalog, availability, sets, workflows]);
  return <NamesSections {...port} />;
}

const useFactsOf: NonNullable<NamesPort["useModelFacts"]> = (written) => modelFactsOf(useModelParameters(written));

/** The two sections, from the port alone, so a specimen draws them too. */
export function NamesSections(port: NamesPort): JSX.Element {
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
        <Aliases {...port} adding={adding === "alias"} onAdding={(next) => setAdding(next ? "alias" : undefined)} />
      </SettingsSection>
    </>
  );
}

/** Settings → Models → Catalog: what this machine's routes say they serve. */
function CatalogSection({ catalog }: { catalog: CatalogState }): JSX.Element {
  const { view, now, busy, refresh } = catalog;
  const last = catalogLastLine(view, now);
  return (
    <SettingsSection
      id="catalog"
      title="Catalog"
      info="What this machine's routes say they serve — each model's levels, limits and price. Refreshed by itself after every availability check and hourly; press Refresh after installing a model or updating an agent."
      action={
        <View flexDirection="row" alignItems="center" gap={10}>
          {/* In the heading: the words take its line and tracking, the button its font (450 at 1.1×, line 1.3). */}
          {last !== undefined ? <Txt register="app-secondary" spec={{ lineHeight: 1.3, ls: -0.005 }}>{last}</Txt> : null}
          <Button kind="ghost" disabled={busy} onPress={refresh} font={SECTION_FONT}>
            {busy ? "Refreshing…" : "Refresh"}
          </Button>
        </View>
      }
    >
      {view === null ? (
        <Hint card>Reading the catalog…</Hint>
      ) : (
        // The sources: a column, 2 between rows.
        <View flexDirection="column" gap={2}>
          {view.sources.map((source, i) => (
            <CatalogRow key={source.name} source={source} now={now} first={i === 0} />
          ))}
        </View>
      )}
    </SettingsSection>
  );
}

function CatalogRow({ source, now, first }: { source: NonNullable<CatalogState["view"]>["sources"][number]; now: number; first: boolean }): JSX.Element {
  const t = useTokens();
  const [open, setOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const row = catalogRowOf(source, now);
  // A source is a row that is always drawn: under "What you changed" the catalog and its Refresh stay.
  useDrawnRow(true);
  return (
    <View
      flexDirection="column"
      gap={3}
      paddingVertical={13}
      paddingHorizontal={16}
      // The row's radius, which rounds the ends of the rule above it too.
      borderRadius={lengthToken(t, "control-radius", 7)}
      {...(first ? {} : (edge(t, { top: 1 }) as object))}
      backgroundColor={hovered ? (t.v("fill-ghost-hover") as never) : "transparent"}
      {...({ onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false) } as object)}
    >
      <View flexDirection="row" alignItems="center" gap={8}>
        <Mark brand={SOURCE_BRAND[source.name] ?? source.name} state={row.state} />
        <Txt spec={{ voice: "app", scale: 13 / 12.5, weight: 600 }} flexGrow={1} flexShrink={1} flexBasis={0} minWidth={0} numberOfLines={1}>
          {source.name}
        </Txt>
        {source.version !== undefined ? (
          <Txt spec={{ voice: "data", scale: 10.5 / 12, color: "dim" }} flexShrink={0}>
            {source.version}
          </Txt>
        ) : null}
        <View flexGrow={1} flexShrink={1} flexBasis={0} minWidth={0} />
        {source.fetched !== undefined && source.state === "ok" ? (
          <Txt register="data-secondary" spec={{ tabular: true }} marginRight={8}>{`${source.fetched} rows`}</Txt>
        ) : null}
        {source.state === "failed" && source.models.length > 0 ? (
          <Txt register="data-secondary" spec={{ tabular: true }} marginRight={8}>{`${source.models.length} rows, kept`}</Txt>
        ) : null}
        {source.state === "ok" ? <Pill kind="success" word="ok" /> : source.state === "failed" ? <Pill kind="error" word="failed" /> : null}
        {source.models.length > 0 ? (
          <Press
            onPress={() => setOpen((v) => !v)}
            label={open ? `hide ${source.name}'s models` : `show ${source.name}'s models`}
            title={open ? "Hide the models" : "Show the models"}
            {...({ "aria-expanded": open } as object)}
            padding={2}
            // A quiet button: its ring is there, transparent.
            borderWidth={1}
            borderStyle="solid"
            borderColor="transparent"
            borderRadius={lengthToken(t, "control-radius", 7)}
            box={({ hovered: over }) => ({ backgroundColor: over ? t.v("fill-ghost-hover") : "transparent" })}
          >
            <View transform={[{ rotate: open ? "180deg" : "0deg" }]}>
              <Icon name="chevron" size={14} color={String(t.v("dim"))} />
            </View>
          </Press>
        ) : null}
      </View>
      <Txt spec={{ voice: "app", scale: 11.5 / 12.5, lineHeight: 1.45, color: "dim" }} paddingLeft={30}>
        <Txt spec={{ voice: "app", scale: 11.5 / 12.5, lineHeight: 1.45, color: row.state === "unavailable" ? "bad" : "text" }}>{source.state}</Txt>
        {row.say}
      </Txt>
      {source.fix !== undefined ? (
        <Txt spec={{ voice: "app", scale: 11 / 12.5, lineHeight: 1.4, color: "accent" }} paddingLeft={30} marginTop={2}>{`→ ${source.fix}`}</Txt>
      ) : null}
      {open ? (
        <View flexDirection="row" gap={18} marginTop={8} paddingLeft={30}>
          {(["id", "levels", "hidden"] as const).map((col) => (
            <View key={col} flexDirection="column" gap={3}>
              {source.models.map((model) =>
                col === "id" ? (
                  <Txt key={model.id} register="data-text">
                    {model.id}
                  </Txt>
                ) : col === "levels" ? (
                  <Txt key={model.id} register="app-secondary">
                    {model.alias ?? model.levels ?? ""}
                  </Txt>
                ) : (
                  <Txt key={model.id} spec={{ voice: "data", scale: 0.76, weight: 600, lineHeight: 1.45, color: "tok-hint" }}>
                    {model.hidden === true ? "hidden" : ""}
                  </Txt>
                ),
              )}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}
