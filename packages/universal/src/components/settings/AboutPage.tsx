import { useState, type JSX, type ReactNode } from "react";
import { Linking, TextInput } from "react-native";
import { View, isWeb } from "@tamagui/core";
import { formatLicenseBundles, thirdPartyLicenseEntryKey, type JairaEngineConfig, type PluginId, type ThirdPartyLicenseEntry, type UpdateChannel } from "@jaira/shared/browser";
import {
  ANTHROPIC_TERMS,
  TRACK_CHOICES,
  aboutMachineOf,
  buildTailOf,
  commandWords,
  downloadingThen,
  engineSwitchesOf,
  type EngineSwitchPath,
  engineWhere,
  licenseCountWords,
  pluginControlOf,
  pluginDescriptionOf,
  remoteAboutWords,
  sentence,
  updateTrackOf,
  useCliCommand,
  useEngineStatus,
  useLicenseManifest,
  useMachineConfig,
  type AboutMachine,
} from "@jaira/ui/aboutModel";
import { useMachines } from "@jaira/ui/machinesModel";
import type { ConfigView } from "@jaira/shared/browser";
import { buildDownloadBytes, checkedAgo, pluginFamilies, publishedWords, sizeWords, updateMenu, waitedFor, type PluginFamily, type PluginRow } from "@jaira/ui/updatesModel";
import { applyUpdate, checkForUpdate, checkPlugin, installPlugin, refreshBusy, removePlugin, usePlugins, useUpdate, type UpdateView } from "@jaira/ui/updatesStore";
import type { FloatRect } from "@jaira/ui/floatPlace";
import { useShell } from "../../app/shell";
import { aboutNotes } from "../../app/viewState";
import { anchorRectOf, pressedOn } from "@mist-weaver-framework/ui";
import { tip } from "@mist-weaver-framework/ui";
import { ENTER_KEEPS_FOCUS, Press, Txt, edge, font, lengthToken, padToken, placeholderColor, useHover } from "@mist-weaver-framework/ui";
import { useLook, useTokens } from "@mist-weaver-framework/ui";
import { ContextMenu, type MenuAt } from "../Menu";
import { Icon } from "../panel/Icon";
import { UpdateMenuFloat } from "../floats/UpdateRow";
import { Disclosure } from "../form/Field";
import { Button } from "@mist-weaver-framework/ui";
import { Segmented, Switch } from "@mist-weaver-framework/ui";
import { SettingsLayerContext } from "./layers";
import { NeedsAttention } from "./NeedsAttention";
import { SettingsRow, SettingsSection } from "@mist-weaver-framework/settings-ui";
import { RoundText } from "@mist-weaver-framework/ui";

/**
 * Settings → About: the build running, how it updates, its plugins, where the engine runs, the `jaira`
 * command, and the third-party notices. What each row says and which control it carries are
 * `aboutModel.ts`'s and `updatesModel.ts`'s; the reads and writes are `updatesStore.ts`'s. How it looks:
 *
 *   the version          row, centred, gap 8; its number data 11.5/12 --text
 *   its track            app 11/12.5 on an 18px line, --dim, 1px --line, round, padding 0 8
 *   a failure            --bad
 *   the release notes    10 above; their text data 11/12 on a 1.6 line, padding 10 12, radius 8,
 *                        --panel-2
 *   installed (✓)        row, centred, gap 2, --ok, app 12/12.5, one line; its version --text data 11.5/12
 *                        (0.35em after the words)
 *   a download's size    data 11/12 --dim
 *   out of date          --warn
 *   Check                a small ghost button: padding 2 8, radius --control-radius-sm, app 11/12.5
 *   ⋯                    a quiet button 24 square, app 14/12.5 on a line of 1
 *   progress             row, centred, gap 10; the bar 120 × 6 (--dim 16%, radius 3)
 *   a plugin's error     6 above, --bad, app 12/12.5, line 1.45
 *   a plugin's builds    14 in, 10 above; each build 7 0 with a --line above; its line a row,
 *                        space-between, wraps, gap 6 16, at least 26 tall
 *   "suggested"          app 10.5/12.5 on 17px, padding 0 7, round, --accent on --tint-accent
 *   the notices' head    row, centred, gap 10: the count app 0.96× --dim, the search 13rem, padding 4 9,
 *                        1px --line, radius 7, --panel, app 0.96×
 *   a notice's row       a --line between two; the line hovered --fill-ghost-hover; the toggle a row,
 *                        baseline, gap 8, padding 9 16: › 10 wide --dim (turned open), the name 550 one
 *                        line, the version data at 0.9× of the app size --dim, the meta at 0.94× --dim at
 *                        the end (at most 45%); ↗ 22 square, 12 in from the right, radius 5, --dim
 *   its text             padding 2 16 16 34, data at 0.9× of the app size on a 1.55 line, --text 82%
 *   no match             padding 18 16, --dim
 */
export function AboutPage(): JSX.Element {
  const { state, actions } = useShell();
  const [machines] = useMachines();
  // The machine Settings' path names, when it is a paired one: About is about that machine — its
  // version, and its own update track and engine settings, read and written there (`machine` on
  // `config:read` / `config:write`, forwarded by the engine). What only the machine itself can do is
  // said, not offered.
  const machine = aboutMachineOf(state.settingsPath, machines);
  const remote = useMachineConfig(machine.remote ? machine.id : undefined);
  const config = machine.remote ? remote.config : state.config;
  const save = (writes: ReadonlyArray<readonly [string, unknown]>): void => {
    if (config === null) return;
    if (!machine.remote) {
      void actions.saveMachineConfig(writes);
      return;
    }
    void actions.saveMachineConfig(writes, machine.id).then(remote.reload);
  };
  return (
    <SettingsLayerContext.Provider value={null}>
      <NeedsAttention page="about" />
      {/* The update track and how the engine is hosted are the machine's own, whatever else Settings'
          path names: written to that machine's layer (`saveMachineConfig`). */}
      <UpdatesSection machine={machine} config={config} problem={machine.remote ? remote.problem : null} onTrack={(channel) => save([["updates.channel", channel]])} />
      <PluginsSection machine={machine} />
      <EngineSection machine={machine} config={config} onEngine={(patch) => save(Object.entries(patch).map(([key, value]) => [`engine.${key}`, value] as const))} />
      <CommandLineSection machine={machine} />
      <ThirdPartyNotices />
    </SettingsLayerContext.Provider>
  );
}

/** What a section about another machine says in place of what only that machine can do. */
function Elsewhere({ machine, what }: { machine: Extract<AboutMachine, { remote: true }>; what: "plugins" | "command" }): JSX.Element {
  return <SettingsRow name={`On ${machine.label}`} description={remoteAboutWords(machine)[what]} />;
}

const DESC = { voice: "app", scale: 1.03, lineHeight: 1.45, color: "dim" } as const;

/** A version in a row's sentence, in the data face. */
function Ver({ children }: { children: string }): JSX.Element {
  return <Txt spec={{ voice: "data", scale: (11 / 12) * (13 / 12.875) * (12.875 / 13), lineHeight: 1.45, color: "dim" }}>{children}</Txt>;
}

/** A row's sentence, with a version in it. */
function Say({ children, bad = false }: { children: ReactNode; bad?: boolean }): JSX.Element {
  return <Txt spec={{ ...DESC, ...(bad ? { color: "bad" } : {}) }}>{children}</Txt>;
}

/** A progress bar: --accent over --dim at 16%. */
function Bar({ percent, width }: { percent: number; width: number }): JSX.Element {
  const t = useTokens();
  return (
    <View width={width} height={6} borderRadius={3} overflow="hidden" backgroundColor={t.mix(t.v("dim"), 16, "transparent") as never}>
      <View height="100%" borderRadius={3} width={`${Math.max(0, Math.min(100, percent))}%`} backgroundColor={t.v("accent") as never} />
    </View>
  );
}

function StatusRow({ view, notesOpen }: { view: UpdateView; notesOpen: boolean }): JSX.Element {
  const { update: state, busy, queued, restarting } = view;
  const row = (description: ReactNode, control?: ReactNode, children?: ReactNode): JSX.Element => (
    <SettingsRow name="Status" description={description} control={control}>
      {children}
    </SettingsRow>
  );
  if (state === null) return row("Reading where the updater stands…");
  const next = state.available;
  const t = useTokens();
  const notes =
    next?.notes !== undefined && next.notes.trim() !== "" ? (
      <View marginTop={10}>
        <Disclosure summary="Release notes" desc="as published" defaultOpen={notesOpen}>
          <RoundText spec={{ voice: "data", scale: 11 / 12, lineHeight: 1.6 }} paddingVertical={10} paddingHorizontal={12} borderRadius={8} backgroundColor={t.v("panel-2") as never}>
            {next.notes}
          </RoundText>
        </Disclosure>
      </View>
    ) : undefined;
  const checkNow = (label = "Check now"): JSX.Element => (
    <Button kind="ghost" onPress={checkForUpdate}>
      {label}
    </Button>
  );
  if (restarting) return row(<Say>{["Restarting to install ", next !== undefined ? <Ver key="v">{next.version}</Ver> : "the update", "…"]}</Say>);
  switch (state.status) {
    case "disabled":
      return row(<Say bad>{sentence(state.reason ?? "this build does not update itself")}</Say>);
    case "idle":
      return row("Not checked yet · JaiRA checks a little after it starts.", checkNow());
    case "checking":
      return row(
        "Checking for a newer version…",
        <Button kind="ghost" disabled>
          Checking…
        </Button>,
      );
    case "up-to-date":
      return row(`Up to date · ${checkedAgo(state.checkedAt)}`, checkNow());
    case "available": {
      if (next === undefined) return row(`Up to date · ${checkedAgo(state.checkedAt)}`, checkNow());
      const when = publishedWords(next.releaseDate);
      if (state.manual === true) {
        return row(
          <Say>
            <Ver>{next.version}</Ver> is available. This Mac build cannot install it by itself.
          </Say>,
          <Button kind="primary" onPress={() => void Linking.openURL(next.url)}>
            Open the release page ↗
          </Button>,
          notes,
        );
      }
      return row(
        <Say>
          <Ver>{next.version}</Ver>
          {` is available${when !== undefined ? ` · ${when}` : ""}${state.dismissed === next.version ? " · hidden from the sidebar" : ""}`}
        </Say>,
        <UpdateSplit label="Update" />,
        notes,
      );
    }
    case "downloading":
      return row(
        <Say>
          {"Downloading "}
          {next !== undefined ? <Ver>{next.version}</Ver> : "the update"}
          {` · ${state.percent ?? 0}%${downloadingThen(queued, busy)}`}
        </Say>,
        <>
          <Bar percent={state.percent ?? 0} width={180} />
          {queued === "later" || queued === "cancel" ? null : (
            <Button kind="ghost" title="Stops the restart. The download finishes, and the update waits for Restart to update (closing JaiRA also installs it)." onPress={() => applyUpdate("cancel")}>
              Cancel
            </Button>
          )}
        </>,
      );
    case "downloaded": {
      const named = next !== undefined ? <Ver>{next.version}</Ver> : "The update";
      if (state.pending === "waiting") {
        return row(
          <Say>
            {`Waiting for ${waitedFor(state.busy)} to finish, then restarting`}
            {next !== undefined ? (
              <>
                {" with "}
                <Ver>{next.version}</Ver>
              </>
            ) : null}
            .
          </Say>,
          <Button kind="ghost" onPress={() => applyUpdate("cancel")}>
            Cancel
          </Button>,
        );
      }
      if (state.pending === "on-quit") return row(<Say>{named} installs when JaiRA next closes.</Say>, <UpdateSplit label="Restart now" />);
      return row(<Say>{named} is ready. Restarting installs it.</Say>, <UpdateSplit label="Restart to update" />, notes);
    }
    case "error":
      return row(<Say bad>{sentence(next !== undefined ? `The update failed: ${state.error ?? "unknown error"}` : `The check failed: ${state.error ?? "unknown error"}`)}</Say>, checkNow("Check again"));
  }
}

/**
 * About's Update: the one click, and the chevron for the other ways — the sidebar row's menu
 * (`UpdateMenuFloat`, less Release notes, which are right under it), hung below the split, end aligned.
 * The split: a primary button square on the inside; the caret 7 either side, 1 over the main button,
 * its chevron 12, a 1px edge of white at 35% on its left.
 */
export function UpdateSplit({ label }: { label: string }): JSX.Element {
  const t = useTokens();
  const { update, busy, queued } = useUpdate();
  const [menuAt, setMenuAt] = useState<FloatRect | null | undefined>(undefined);
  const open = menuAt !== undefined;
  const radius = lengthToken(t, "control-radius", 7);
  const [padV] = padToken(t, "control-pad", [3, 10]);
  return (
    <View flexDirection="row" position="relative">
      <Button kind="primary" onPress={() => applyUpdate("wait")} borderTopRightRadius={0} borderBottomRightRadius={0}>
        {label}
      </Button>
      <Press
        // Hung from the caret: end aligned below it, the card's right edge is the split's — and the
        // split's own box may be wider than its buttons.
        onPress={(e) => {
          if (open) return setMenuAt(undefined);
          refreshBusy();
          setMenuAt(anchorRectOf(pressedOn(e)));
        }}
        label="Other ways to update"
        {...((isWeb ? { "aria-expanded": open, "aria-haspopup": "menu" } : {}) as object)}
        marginLeft={-1}
        flexDirection="row"
        alignItems="center"
        justifyContent="center"
        paddingVertical={padV}
        paddingHorizontal={7}
        // As tall as the answer beside it: the split's row stretches it.
        alignSelf="stretch"
        borderWidth={1}
        borderStyle="solid"
        borderTopRightRadius={radius}
        borderBottomRightRadius={radius}
        box={({ hovered }) => ({
          backgroundColor: t.v(hovered ? "fill-accent-hover" : "fill-accent"),
          borderColor: t.v(hovered ? "fill-accent-hover" : "fill-accent"),
          borderLeftColor: "rgba(255, 255, 255, 0.35)",
          boxShadow: t.v("sheen"),
        })}
      >
        <Icon name="chevron" size={12} color={String(t.v("on-accent"))} />
      </Press>
      {open && update !== null ? (
        <UpdateMenuFloat
          anchor={menuAt ?? null}
          side="below"
          align="end"
          menu={updateMenu(update, busy, "about", queued)}
          onPick={(choice) => {
            setMenuAt(undefined);
            applyUpdate(choice);
          }}
          onNotes={() => setMenuAt(undefined)}
          onClose={() => setMenuAt(undefined)}
        />
      ) : null}
    </View>
  );
}

function UpdatesSection({ machine, config, problem, onTrack }: { machine: AboutMachine; config: ConfigView | null; problem: string | null; onTrack: (channel: UpdateChannel | undefined) => void }): JSX.Element {
  const t = useTokens();
  const view = useUpdate();
  const notesOpen = aboutNotes.use();
  const state = view.update;
  const { version, own, channel, stated, back, words } = updateTrackOf(config, state, machine.remote ? { version: machine.version } : undefined);
  const where = machine.remote ? machine.label : "this machine";
  const said = machine.remote ? remoteAboutWords(machine) : undefined;
  // Another machine's track can be set while it is online and its view was read.
  const locked = config === null || (machine.remote ? !machine.online : state?.status === "disabled");
  return (
    <SettingsSection
      id="updates"
      title="Updates"
      info={machine.remote ? `${machine.label} checks 15 seconds after it starts and then every hour, on the track set here.` : "JaiRA checks 15 seconds after it starts and then every hour. Nothing downloads or installs until you click."}
      {...(said !== undefined ? { lead: problem !== null ? `${said.lead} Its settings could not be read: ${sentence(problem)}` : said.lead } : {})}
    >
      <SettingsRow
        name="Version"
        description={machine.remote ? `The build running on ${machine.label}, as it last said.` : "The build running now."}
        control={
          version === "" ? (
            <Txt spec={{ voice: "app", scale: 12 / 12.5, color: "dim" }}>not known yet</Txt>
          ) : (
            <View flexDirection="row" alignItems="center" gap={8}>
              <Txt spec={{ voice: "data", scale: 11.5 / 12 }}>{version}</Txt>
              <RoundText spec={{ voice: "app", scale: 11 / 12.5, lineHeight: { px: 18 }, color: "dim" }} paddingHorizontal={8} borderRadius={999} {...(edge(t, { top: 1, right: 1, bottom: 1, left: 1 }) as object)}>
                {own}
              </RoundText>
            </View>
          )
        }
      />
      <SettingsRow
        name="Update track"
        description={words}
        info={`Kept on ${where}, in machine-settings.json. Going from Nightly to Stable installs the latest stable release once, even though its version is older.`}
        reset={stated ? { label: back, onReset: () => onTrack(undefined), disabled: locked } : undefined}
        control={<Segmented label="Update track" value={channel} options={TRACK_CHOICES} disabled={locked} onChange={onTrack} />}
      />
      {/* Open by themselves when About was opened for them (the Update row's Release notes). Another
          machine's updater is its own: checking, downloading and restarting happen there. */}
      {said !== undefined ? <SettingsRow name="Status" description={said.updates} /> : <StatusRow view={view} notesOpen={notesOpen} />}
    </SettingsSection>
  );
}

/** "✓ 0.3.282" or "✓ from this checkout 0.3.282": installed. */
function Ok({ words, version, title }: { words?: string; version?: string | undefined; title?: string }): JSX.Element {
  return (
    <View flexDirection="row" alignItems="center" gap={2} flexShrink={0} {...(tip(title) as object)}>
      {/* The ✓ and the words are each an item of the row, so its gap stands between them. */}
      <Txt spec={{ voice: "app", scale: 12 / 12.5, color: "ok" }} numberOfLines={1}>
        ✓
      </Txt>
      {words !== undefined ? (
        <Txt spec={{ voice: "app", scale: 12 / 12.5, color: "ok" }} numberOfLines={1}>
          {words}
        </Txt>
      ) : null}
      {version !== undefined ? (
        <Txt spec={{ voice: "data", scale: 11.5 / 12 }} {...(words !== undefined ? { marginLeft: "0.35em" } : {})}>
          {version}
        </Txt>
      ) : null}
    </View>
  );
}

function FromCheckout({ version }: { version: string | undefined }): JSX.Element {
  return <Ok words="from this checkout" version={version} title="This development checkout has the package in its node_modules, so nothing is downloaded, updated or removed here" />;
}

function Size({ bytes, plus }: { bytes: number | undefined; plus?: string }): JSX.Element | null {
  if (bytes === undefined) return null;
  return (
    <Txt spec={{ voice: "data", scale: 11 / 12, lineHeight: "normal" as never, color: "dim" }} numberOfLines={1}>
      {`${sizeWords(bytes)} download${plus ?? ""}`}
    </Txt>
  );
}

function Progress({ row }: { row: PluginRow }): JSX.Element {
  const progress = row.status.progress ?? { done: 0, total: 0 };
  return (
    <View flexDirection="row" alignItems="center" gap={10}>
      <Bar percent={progress.total === 0 ? 0 : (progress.done / progress.total) * 100} width={120} />
      <Txt spec={{ voice: "app", scale: 11 / 12.5, color: "dim" }}>{progress.total === 0 ? "starting…" : `${progress.done} of ${progress.total} packages`}</Txt>
    </View>
  );
}

/** A small button: radius --control-radius-sm, app 11/12.5; `pad` where it is tighter than a button's. */
function Small({ kind = "plain", onPress, title, children, pad }: { kind?: "plain" | "ghost" | "primary"; onPress: () => void; title?: string; children: string; pad?: [number, number] }): JSX.Element {
  const t = useTokens();
  return (
    <Button kind={kind} onPress={onPress} {...(title !== undefined ? { title } : {})} font={{ scale: 11 / 12.5 }} borderRadius={lengthToken(t, "control-radius-sm", 5)} {...(pad !== undefined ? { paddingVertical: pad[0], paddingHorizontal: pad[1] } : {})}>
      {children}
    </Button>
  );
}

function Check({ row, checked }: { row: PluginRow; checked: number | undefined }): JSX.Element {
  return (
    <Small kind="ghost" pad={[2, 8]} title={`Compare what is installed with the version this build names · ${checkedAgo(checked)}`} onPress={() => checkPlugin(row.id)}>
      Check
    </Small>
  );
}

/** ⋯ — Remove, behind a menu so it is not one stray click away. */
function More({ label, note, onRemove }: { label: string; note?: string | undefined; onRemove: () => void }): JSX.Element {
  const t = useTokens();
  const [menu, setMenu] = useState<MenuAt | null>(null);
  return (
    <>
      <Press
        onPress={(e) => {
          const { pageX, pageY } = e.nativeEvent;
          setMenu({ x: pageX - 200, y: pageY + 12, items: [{ label: "Remove", danger: true, ...(note !== undefined ? { note } : {}), onSelect: onRemove }] } as MenuAt);
        }}
        label={`More for ${label}`}
        title={`More for ${label}`}
        width={24}
        height={24}
        alignItems="center"
        justifyContent="center"
        borderRadius={lengthToken(t, "control-radius-sm", 5)}
        box={({ hovered }) => ({ backgroundColor: menu !== null ? t.v("fill-ghost-selected") : hovered ? t.v("fill-ghost-hover") : "transparent" })}
      >
        {({ hovered }) => (
          <Txt spec={{ voice: "app", scale: 14 / 12.5, lineHeight: 1, color: hovered || menu !== null ? "text" : "dim" }} textAlign="center">
            ⋯
          </Txt>
        )}
      </Press>
      {menu !== null ? <ContextMenu anchor={menu} onClose={() => setMenu(null)} /> : null}
    </>
  );
}

function Get({ row, bytes, verb, primary, small }: { row: PluginRow; bytes: number | undefined; verb: string; primary?: boolean; small?: boolean }): JSX.Element {
  return (
    <>
      <Size bytes={bytes} />
      {small === true ? (
        <Small kind={primary === true ? "primary" : "plain"} onPress={() => installPlugin(row.id as PluginId)}>
          {verb}
        </Small>
      ) : (
        <Button kind={primary === true ? "primary" : "plain"} onPress={() => installPlugin(row.id as PluginId)}>
          {verb}
        </Button>
      )}
    </>
  );
}

function PluginError({ text, top = 6 }: { text: string; top?: number }): JSX.Element {
  return (
    <Txt spec={{ voice: "app", scale: 12 / 12.5, lineHeight: 1.45, color: "bad" }} marginTop={top}>
      {sentence(text)}
    </Txt>
  );
}

function BaseRow({ family, checked }: { family: PluginFamily; checked: Partial<Record<string, number>> }): JSX.Element {
  const t = useTokens();
  const row = family.base;
  const local = family.builds.length > 0;
  const said = pluginDescriptionOf(family);
  const kind = pluginControlOf(row, local);
  const words: ReactNode = said.terms ? (
    <>
      {said.text}
      {" Downloaded from npm under "}
      <Txt spec={{ ...DESC, color: "accent" }} onPress={() => void Linking.openURL(ANTHROPIC_TERMS)} {...({ href: ANTHROPIC_TERMS } as object)}>
        Anthropic's legal agreements
      </Txt>
      .
    </>
  ) : (
    said.text
  );
  let control: ReactNode;
  if (kind === "progress") control = <Progress row={row} />;
  else if (kind === "checkout")
    control = (
      <>
        <FromCheckout version={row.status.installed} />
        <Check row={row} checked={checked[row.id]} />
      </>
    );
  else if (kind === "retry") control = <Button onPress={() => installPlugin(row.id as PluginId)}>Try again</Button>;
  else if (kind === "current")
    control = (
      <>
        <Ok version={row.status.version} />
        <Check row={row} checked={checked[row.id]} />
        <More label={row.name} onRemove={() => removePlugin(row.id as PluginId)} />
      </>
    );
  else if (kind === "outdated")
    control = (
      <>
        <Get row={row} bytes={row.status.downloadBytes} verb="Update" />
        <More label={row.name} onRemove={() => removePlugin(row.id as PluginId)} />
      </>
    );
  else if (kind === "pick") control = <Txt spec={{ voice: "app", scale: 11 / 12.5, color: "dim" }}>{row.status.downloadBytes !== undefined ? `${sizeWords(row.status.downloadBytes)} download, plus a build` : "pick a build below"}</Txt>;
  else control = <Get row={row} bytes={row.status.downloadBytes} verb="Download" />;
  const description =
    row.outdated ? (
      <Txt spec={DESC}>
        {words}{" "}
        <Txt spec={{ ...DESC, color: "warn" }}>
          <Ver>{row.status.installed ?? ""}</Ver>
          {" is installed; this build uses "}
          <Ver>{row.status.version}</Ver>.
        </Txt>
      </Txt>
    ) : said.terms ? (
      <Txt spec={DESC}>{words}</Txt>
    ) : (
      said.text
    );
  return (
    <SettingsRow name={row.name} description={description} control={control}>
      {row.status.error !== undefined && !row.busy ? <PluginError text={row.status.error} /> : null}
      {local ? (
        <View marginTop={10} paddingLeft={14}>
          {family.builds.map((build) => (
            <View key={build.id} paddingVertical={7} {...(edge(t, { top: 1 }) as object)}>
              <BuildLine family={family} build={build} />
            </View>
          ))}
        </View>
      ) : null}
    </SettingsRow>
  );
}

function BuildLine({ family, build }: { family: PluginFamily; build: PluginRow }): JSX.Element {
  const t = useTokens();
  const baseIn = family.base.status.installed !== undefined;
  const installedBuilds = family.builds.filter((b) => b.status.installed !== undefined).length;
  const label = `the ${build.name} build`;
  const kind = buildTailOf(build);
  let tail: ReactNode;
  if (kind === "progress") tail = <Progress row={build} />;
  else if (kind === "checkout") tail = <FromCheckout version={build.status.installed} />;
  else if (kind === "retry")
    tail = (
      <Small onPress={() => installPlugin(build.id as PluginId)}>Try again</Small>
    );
  else if (kind === "current")
    tail = (
      <>
        <Ok words="installed" />
        <More label={label} note={installedBuilds === 1 ? "the only build" : undefined} onRemove={() => removePlugin(build.id as PluginId)} />
      </>
    );
  else if (kind === "outdated")
    tail = (
      <>
        <Get row={build} bytes={build.status.downloadBytes} verb="Update" small />
        <More label={label} note={installedBuilds === 1 ? "the only build" : undefined} onRemove={() => removePlugin(build.id as PluginId)} />
      </>
    );
  else tail = <Get row={build} bytes={buildDownloadBytes(family, build)} verb={baseIn ? "Add" : "Download"} primary={!baseIn && build.status.recommended === true} small />;
  return (
    <>
      <View flexDirection="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" rowGap={6} columnGap={16} minHeight={26}>
        <View flexDirection="row" alignItems="baseline" gap={8} minWidth={0} flexWrap="wrap" flexShrink={1}>
          <Txt spec={{ voice: "app", scale: 13 / 12.5, weight: 550 }}>{build.name}</Txt>
          {build.status.recommended === true ? (
            <RoundText spec={{ voice: "app", scale: 10.5 / 12.5, lineHeight: { px: 17 }, color: "accent" }} paddingHorizontal={7} borderRadius={999} backgroundColor={t.v("tint-accent") as never}>
              suggested
            </RoundText>
          ) : null}
          <Txt spec={{ voice: "app", scale: 12 / 12.5, color: "dim" }}>{build.note ?? ""}</Txt>
        </View>
        <View flexDirection="row" alignItems="center" gap={8}>
          {tail}
        </View>
      </View>
      {build.status.error !== undefined && !build.busy ? <PluginError text={build.status.error} top={4} /> : null}
    </>
  );
}

function PluginsSection({ machine }: { machine: AboutMachine }): JSX.Element {
  const { plugins, checked } = usePlugins();
  const families = pluginFamilies(plugins);
  if (machine.remote) {
    return (
      <SettingsSection id="plugins" title="Plugins" info="Parts left out of the installer because they are big. Each machine downloads its own.">
        <Elsewhere machine={machine} what="plugins" />
      </SettingsSection>
    );
  }
  return (
    <SettingsSection
      id="plugins"
      title="Plugins"
      info="Parts left out of the installer because they are big. Each is stored once, and shared by every project."
      lead="Plugins follow the app: this build uses exactly the versions shown, and updating JaiRA can make one out of date."
    >
      {families.length === 0 ? (
        <SettingsRow name="No plugins" description="This build carries no plugin manifest, so there is nothing to download." />
      ) : (
        families.map((family) => <BaseRow key={family.base.id} family={family} checked={checked} />)
      )}
    </SettingsSection>
  );
}

function CommandLineSection({ machine }: { machine: AboutMachine }): JSX.Element {
  const { status, busy, error, install } = useCliCommand();
  if (machine.remote) {
    return (
      <SettingsSection id="command-line" title="Command line" info="The jaira command runs workflows, tasks and plugins from a terminal, on the JaiRA of the machine it is installed on.">
        <Elsewhere machine={machine} what="command" />
      </SettingsSection>
    );
  }
  return (
    <SettingsSection id="command-line" title="Command line" info="The jaira command runs workflows, tasks and plugins from a terminal, on this app, its plugins and its version.">
      <SettingsRow
        name={<Txt spec={{ voice: "data", scale: 11 / 12, weight: 550, lineHeight: 1.3 }}>jaira</Txt>}
        description={error !== undefined ? <Say bad>{error}</Say> : status === undefined ? "Checking…" : commandWords(status)}
        control={
          status?.canInstall === true ? (
            <Button disabled={busy} onPress={install}>
              {status.state === "installed" ? "Install again" : "Install the jaira command"}
            </Button>
          ) : undefined
        }
      />
    </SettingsSection>
  );
}

function EngineSection({ machine, config, onEngine }: { machine: AboutMachine; config: ConfigView | null; onEngine: (patch: Partial<Record<keyof JairaEngineConfig, boolean | undefined>>) => void }): JSX.Element {
  const status = useEngineStatus();
  const { separate, keep, tailscale, resetLabel } = engineSwitchesOf(config);
  const locked = config === null || (machine.remote && !machine.online);
  const reset = (path: EngineSwitchPath, key: keyof JairaEngineConfig): { label: string; onReset: () => void; disabled?: boolean } | undefined => {
    const label = resetLabel(path);
    return label === undefined ? undefined : { label, onReset: () => onEngine({ [key]: undefined }), ...(locked ? { disabled: true } : {}) };
  };
  const where = status !== undefined ? engineWhere(status) : undefined;
  // Another machine's: its two switches, which its next start reads; where its engine runs now is its own to say.
  const there = machine.remote ? machine.label : undefined;
  const said = machine.remote ? remoteAboutWords(machine) : undefined;
  return (
    <SettingsSection
      id="engine"
      title="Engine"
      info={
        there !== undefined
          ? `The engine runs workflows and keeps the projects' records. There is one per person on ${there}: every JaiRA window and jaira command there uses the one that is running.`
          : "The engine runs workflows and keeps the projects' records. There is one per person on this machine: every JaiRA window and jaira command uses the one that is running."
      }
    >
      {said !== undefined ? (
        said.runsIn !== undefined ? (
          <SettingsRow name="Runs in" description={said.runsIn.description} control={<Txt spec={{ voice: "app", scale: 13 / 12.5 }}>{said.runsIn.name}</Txt>} />
        ) : null
      ) : (
        <SettingsRow
          name="Runs in"
          description={
            where === undefined ? (
              "Checking…"
            ) : status?.note !== undefined ? (
              <Say>
                {where.description}
                <Txt spec={{ ...DESC, color: "bad" }}>{` ${sentence(status.note)}`}</Txt>
              </Say>
            ) : (
              where.description
            )
          }
          control={where !== undefined ? <Txt spec={{ voice: "app", scale: 13 / 12.5 }}>{where.name}</Txt> : undefined}
        />
      )}
      <SettingsRow
        name="Separate server"
        description={
          said !== undefined
            ? said.separate(separate)
            : separate
              ? "At the next start, this window starts jaira serve and connects to it."
              : "At the next start, the engine runs in this window's process."
        }
        info={`Kept on ${there ?? "this machine"}, in machine-settings.json. Either way, a window that finds an engine already running uses that one.`}
        reset={reset("engine.separateServer", "separateServer")}
        control={<Switch on={separate} label="Separate server" disabled={locked} onChange={(on) => onEngine({ separateServer: on })} />}
      />
      <SettingsRow
        name="Keep the server running"
        description={
          said !== undefined
            ? said.keep(keep)
            : keep
              ? "The server this window starts keeps running after the window quits; jaira server stop ends it."
              : "The server this window starts stops when the window quits."
        }
        reset={reset("engine.keepServerRunning", "keepServerRunning")}
        control={<Switch on={keep} label="Keep the server running" disabled={locked || !separate} onChange={(on) => onEngine({ keepServerRunning: on })} />}
      />
      <SettingsRow
        name="Separate Tailscale process"
        description={
          tailscale
            ? "JaiRA's own Tailscale runs in a process of its own, from the next time it connects."
            : "JaiRA's own Tailscale runs inside the engine's process."
        }
        info="Where the Tailscale app is installed, JaiRA uses that instead, and this does nothing."
        reset={reset("engine.separateTailscale", "separateTailscale")}
        control={<Switch on={tailscale} label="Separate Tailscale process" disabled={locked} onChange={(on) => onEngine({ separateTailscale: on })} />}
      />
    </SettingsSection>
  );
}

/** Every notice JaiRA ships, searchable, each opening onto its text. */
function ThirdPartyNotices(): JSX.Element {
  const [query, setQuery] = useState("");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const { state, entries, shown, retry } = useLicenseManifest(query);
  const t = useTokens();
  return (
    <SettingsSection
      id="notices"
      title="Third-party notices"
      info="Every package the app bundles or loads, and the fonts, theme and runtime it ships with. Written by the build from each package's own LICENSE and NOTICE files."
      action={state.status === "ready" ? <LicenseSearch query={query} onQuery={setQuery} shown={shown.length} total={entries.length} /> : undefined}
    >
      {state.status === "ready" ? (
        shown.length > 0 ? (
          <View>
            {shown.map((entry, i) => {
              const key = thirdPartyLicenseEntryKey(entry);
              return (
                <View key={key} {...(i > 0 ? (edge(t, { top: 1 }) as object) : {})}>
                  <LicenseRow entry={entry} open={openKey === key} onOpen={(open) => setOpenKey(open ? key : null)} />
                </View>
              );
            })}
          </View>
        ) : (
          <Txt spec={{ voice: "app", scale: 13 / 12.5, color: "dim" }} paddingVertical={18} paddingHorizontal={16}>
            No licenses match that search.
          </Txt>
        )
      ) : state.status === "error" ? (
        <SettingsRow name="Open-source notices are unavailable" description={state.message} control={<Button onPress={retry}>Try again</Button>} />
      ) : (
        <Txt spec={{ voice: "app", scale: 13 / 12.5, color: "dim" }} paddingVertical={18} paddingHorizontal={16}>
          Loading open-source notices…
        </Txt>
      )}
    </SettingsSection>
  );
}

function LicenseSearch({ query, onQuery, shown, total }: { query: string; onQuery: (query: string) => void; shown: number; total: number }): JSX.Element {
  const t = useTokens();
  const look = useLook();
  const [focused, setFocused] = useState(false);
  const size = t.scaled("size-app", 0.96);
  return (
    <View flexDirection="row" alignItems="center" gap={10}>
      {/* In the section's heading, in its font (450, line 1.3, -0.005em). */}
      <Txt spec={{ voice: "app", scale: 0.96, weight: 450, lineHeight: 1.3, ls: -0.005, color: "dim", tabular: true }} numberOfLines={1}>
        {licenseCountWords(shown, total)}
      </Txt>
      <TextInput {...(ENTER_KEEPS_FOCUS as object)}
        value={query}
        onChangeText={onQuery}
        placeholder="Search licenses"
        placeholderTextColor={placeholderColor("light") /* Chromium draws a placeholder #757575 under dark too, measured */}
        accessibilityLabel="Search open-source licenses"
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyPress={(e) => {
          if (e.nativeEvent.key === "Escape" && query.length > 0) onQuery("");
        }}
        {...({ type: "search" } as object)}
        style={
          {
            // The heading's face, weight and line, not its tracking: an input's is `normal`.
            ...(font(t, { voice: "app", scale: 0.96, weight: 450, lineHeight: 1.3 }) as object),
            width: typeof size === "number" ? 13 * 16 : "13rem",
            paddingVertical: 4,
            paddingHorizontal: 9,
            borderWidth: 1,
            borderStyle: "solid",
            borderColor: t.v(focused ? "accent" : "line"),
            borderRadius: 7,
            backgroundColor: t.v("panel"),
            outlineWidth: 0,
          } as never
        }
      />
    </View>
  );
}

function LicenseRow({ entry, open, onOpen }: { entry: ThirdPartyLicenseEntry; open: boolean; onOpen: (open: boolean) => void }): JSX.Element {
  const t = useTokens();
  const [hovered, hover] = useHover();
  return (
    <View>
      <View flexDirection="row" alignItems="center" backgroundColor={hovered ? (t.v("fill-ghost-hover") as never) : "transparent"} {...hover}>
        <Press onPress={() => onOpen(!open)} {...({ "aria-expanded": open } as object)} flex={1} minWidth={0} flexDirection="row" alignItems="baseline" gap={8} paddingVertical={9} paddingHorizontal={16}>
          <Txt spec={{ voice: "app", scale: 13 / 12.5, color: "dim" }} width={10} flexShrink={0} transform={[{ rotate: open ? "90deg" : "0deg" }]}>
            ›
          </Txt>
          <Txt spec={{ voice: "app", scale: 13 / 12.5, weight: 550 }} numberOfLines={1} flexShrink={1}>
            {entry.name}
          </Txt>
          {entry.version !== null ? (
            <Txt spec={{ voice: "data", scale: (0.9 * 12.5) / 12, color: "dim" }} flexShrink={0}>
              {entry.version}
            </Txt>
          ) : null}
          <Txt spec={{ voice: "app", scale: 0.94, color: "dim" }} flexShrink={0} maxWidth="45%" marginLeft="auto" numberOfLines={1}>
            {`${entry.license} · ${formatLicenseBundles(entry.bundles)}`}
          </Txt>
        </Press>
        {entry.sourceUrl !== null ? (
          <Press
            onPress={() => void Linking.openURL(entry.sourceUrl!)}
            title={`${entry.name}'s source — ${entry.sourceUrl}`}
            label={`Project source for ${entry.name}`}
            width={22}
            height={22}
            marginRight={12}
            alignItems="center"
            justifyContent="center"
            borderRadius={5}
            box={({ hovered: over }) => ({ backgroundColor: over ? t.v("fill-ghost-hover") : "transparent" })}
          >
            {({ hovered: over }) => (
              <Txt spec={{ voice: "app", scale: 13 / 12.5, color: over ? "text" : "dim" }} textAlign="center">
                ↗
              </Txt>
            )}
          </Press>
        ) : null}
      </View>
      {open ? (
        <Txt spec={{ voice: "data", scale: (0.9 * 12.5) / 12, lineHeight: 1.55, color: t.mix(t.v("text"), 82, "transparent") }} paddingTop={2} paddingRight={16} paddingBottom={16} paddingLeft={34}>
          {entry.noticeText}
        </Txt>
      ) : null}
    </View>
  );
}
