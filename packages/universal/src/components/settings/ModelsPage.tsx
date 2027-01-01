import { useState, type JSX } from "react";
import { View } from "@tamagui/core";
import { CONFIG_LAYERS, DEFAULT_EXECUTOR, type ConfigLayer, type ConfigView } from "@jaira/shared/browser";
import { ModelAliases, type ReasoningLevels } from "@mist-weaver-framework/settings-ui/aliases";
import { SOURCE_BRAND, catalogLastLine, catalogRowOf, useCatalogStatus, type CatalogState } from "@jaira/ui/catalogModel";
import { configWriter, presetNamesOf, type Writer } from "@jaira/ui/configWriter";
import { LAYER_LABELS } from "@jaira/ui/layerLabels";
import { useLimits } from "@jaira/ui/limitsStore";
import { summariseLlmConfig } from "@jaira/ui/llmConfigModel";
import { levelsFooter, useModelParameters } from "@jaira/ui/modelParameters";
import { DEFAULT_ENVIRONMENT, defaultOverlayOf, layerWordOf, mergedDefaultsOf, modelDefaultsOf, otherLayerOf, presetsOf, suggestionsOf } from "@jaira/ui/modelsPageModel";
import { candidateLookupOf, usageLeftOf, type CandidateLookup, type UsageLeft } from "@jaira/ui/presetCandidates";
import { useShell } from "../../app/shell";
import { Press, Txt, edge, lengthToken } from "@mist-weaver-framework/ui";
import { useTokens } from "@mist-weaver-framework/ui";
import { Pill } from "../Pill";
import { Icon } from "../panel/Icon";
import { Disclosure, Field, FieldGrid } from "../form/Field";
import { FormInput } from "../form/inputs";
import { CallSettingsForm } from "../form/CallSettings";
import { Hint, Mark } from "./bits";
import { Button } from "@mist-weaver-framework/ui";
import { ExecutorRoutes, ExecutorTree } from "./ExecutorTree";
import { SettingsSection, useDrawnRow } from "./SettingsPage";

/**
 * Settings → Models: the defaults a state that names nothing is filled in with, the routes a model
 * id's prefix dispatches to, the aliases (presets) a state picks by name, the catalog the routes report,
 * and — under Advanced — the executor tree. What each reads and writes is `modelsPageModel.ts`'s and
 * `catalogModel.ts`'s; the aliases are the framework's Models pane (`ModelAliases`, from
 * `@mist-weaver-framework/settings-ui`), fed through `presetCandidates.ts`'s ports. What it adds to
 * the page's look:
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
      <ModelDefaults {...configWriter(config, layer, locked, actions.saveConfig)} />
      <SettingsSection
        id="routes"
        title="Routes"
        info="Where a model id's prefix sends a call — claude-cli/… to the CLI agent, anthropic/… to the API. Derived from everything available, so a provider or agent you set up appears here by itself; configuring one pins only what you changed."
      >
        {tree === undefined ? notYet : <ExecutorRoutes resolved={tree} overlay={overlay} locked={locked} onOverlay={onOverlay} />}
      </SettingsSection>
      <PresetsGroup layer={layer} locked={locked} lookup={candidateLookupOf(state.availability)} catalogIds={catalog.view?.modelIds ?? []} onSave={actions.saveModels} />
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

/** The default model and the call settings a state that names nothing gets. */
function ModelDefaults({ effective, locked, set, layer }: Writer): JSX.Element {
  const { model, knobs } = modelDefaultsOf(effective);
  // The aliases (presets), each marked as one — a list to pick one from, in a box that still takes any
  // model id.
  const presets = presetNamesOf(effective).map((name) => ({ value: name, label: "alias" }));
  return (
    <SettingsSection
      id="defaults"
      title="Defaults"
      info="What a state that names nothing is filled in with — the same fields a state's own environment block carries, one level out. Applied under whatever a state says, so naming a field there always wins."
    >
      <FieldGrid>
        <Field
          label="Default model"
          param={`${DEFAULT_ENVIRONMENT}.model`}
          hint="A model id, or an alias's name — 'coder' means the model coder chooses. A bare id routes to whatever serves that family here — 'claude-sonnet-5' reaches the CLI agent on a machine with no API key. Prefix it ('claude-cli/sonnet') to insist on one route. Empty leaves the choice to the state."
          layer={layer(`${DEFAULT_ENVIRONMENT}.model`)}
        >
          <FormInput value={model} mono placeholder="a model id, or an alias" disabled={locked} suggest={presets} onChange={(v) => set(`${DEFAULT_ENVIRONMENT}.model`, v === "" ? undefined : v)} />
        </Field>
        <Field label="Call settings" hint={summariseLlmConfig(knobs)} wide>
          <CallSettingsForm value={knobs} levelsFor={model === "" ? undefined : model} disabled={locked} onChange={(next) => set(DEFAULT_ENVIRONMENT, mergedDefaultsOf(next, model))} />
        </Field>
      </FieldGrid>
    </SettingsSection>
  );
}

/** Named models and call settings a state selects with `operation.configRef`: the shared Models pane's aliases. */
function PresetsGroup({ layer, locked, lookup, catalogIds, onSave }: { layer: ConfigLayer; locked: boolean; lookup: CandidateLookup; catalogIds: readonly string[]; onSave: (fields: Record<string, unknown>, layer: ConfigLayer) => void }): JSX.Element {
  const { state } = useShell();
  return (
    <SettingsSection
      id="presets"
      title="Aliases"
      info="A name for a model and its fallbacks, with call settings, that a state picks with configRef and a model field (the default model, the judge) may name — simple, coder and planner ship built in, and editing one saves your copy in this layer. Add any name of your own. A definition is the heavier tool — it chooses the provider and the stack too."
    >
      <PresetAliases key={layer} config={state.settingsConfig!} layer={layer} locked={locked} lookup={lookup} usageLeft={usageLeftOf(useLimits())} catalogIds={catalogIds} onSave={onSave} />
    </SettingsSection>
  );
}

/** What JaiRA's engine says a model takes for reasoning: the Models pane's `useReasoningLevels`, asked of the alias by name as a run would resolve it. */
function useAliasLevels(alias: string): ReasoningLevels | undefined {
  const view = useModelParameters(alias);
  if (view === undefined) return undefined;
  return { ...(view.levels !== undefined ? { levels: view.levels } : {}), note: [view.via, levelsFooter(view)].filter((line) => line !== undefined && line !== "").join(" · ") };
}

/**
 * The aliases of one layer, in the framework's Models pane (`ModelAliases`), fed from JaiRA's
 * configuration: the layer's own presets, what is in effect and what ships, the availability port over
 * the startup check, and a write of `presets.<name>` per alias. Props alone, so a specimen draws it too.
 */
export function PresetAliases({
  config,
  layer,
  locked,
  lookup,
  usageLeft,
  catalogIds,
  onSave,
}: {
  config: ConfigView;
  layer: ConfigLayer;
  locked: boolean;
  lookup: CandidateLookup;
  usageLeft?: UsageLeft;
  catalogIds: readonly string[];
  onSave: (fields: Record<string, unknown>, layer: ConfigLayer) => void;
}): JSX.Element {
  const builtIn = presetsOf(config.system);
  const effective = presetsOf(config.effective);
  const others = CONFIG_LAYERS.filter((one) => one !== layer).map((one) => presetsOf(config[one]));
  return (
    <ModelAliases
      here={presetsOf(config[layer])}
      effective={effective}
      builtIn={builtIn}
      survives={(name) => others.some((docs) => Object.prototype.hasOwnProperty.call(docs, name))}
      lookup={lookup}
      {...(usageLeft !== undefined ? { usageLeft } : {})}
      useReasoningLevels={useAliasLevels}
      suggestions={suggestionsOf(catalogIds, effective, builtIn)}
      appName="JaiRA"
      layerWord={layerWordOf(layer)}
      inheritedFrom={LAYER_LABELS[otherLayerOf(layer)]}
      locked={locked}
      onWrite={(changes) => onSave(Object.fromEntries(Object.entries(changes).map(([name, value]) => [`presets.${name}`, value])), layer)}
    />
  );
}

/**
 * A button in a section's heading is set in the heading's font: its size, weight and line, not its
 * tracking, which stays the heading's own.
 */
export const SECTION_FONT = { scale: 1.1, weight: 450, lineHeight: 1.3 } as const;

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
