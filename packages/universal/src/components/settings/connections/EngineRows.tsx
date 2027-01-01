import { useContext, useEffect, useState, type JSX } from "react";
import { View } from "@tamagui/core";
import { Button } from "@mist-weaver-framework/ui";
import { SettingsGroup } from "@mist-weaver-framework/settings-ui";
import { engineAt, engineLogKey, makersOf, type BuildHere, type BuildOffered, type EngineId, type EngineRow } from "@mist-weaver-framework/settings-ui/engines/model";
import type { InstallLog } from "@jaira/ui/installLog";
import { FormInput } from "../../form/inputs";
import { Hint, PaneActions } from "../bits";
import { SettingsLayerContext } from "../layers";
import { ActionSlot, RowLine } from "./Closed";
import { InstallLogBox } from "./InstallLog";
import { ProbeHead, ProbeList, ProbeRow, RowButton, useColumn } from "./Probe";
import { Chevron, ConnRow, ConnRows, Problem, RowHead, Say, Tag, Wide } from "./Row";
import { AnotherTile, Shelf, ShelfCard, Tile, type TileWay } from "./Shelf";

/**
 * Settings → Connections → Engines: what runs a model on this machine, as the agents are drawn
 * (`AgentRows.tsx`): a row for each that is here, a tile on the shelf for each that is not, and a dashed
 * last tile for one that is somewhere nobody looks. What each says is `enginesModel.ts`'s. Which models
 * there are, and which is served, is Settings → Models.
 *
 *   a row           closed, its line (`ready · b13171, CUDA 13 · Unsloth's · a newer build is out`) and
 *                   Update where a newer build is out; opened, the build in use, the others here with Use
 *                   and Remove, and the ones to install by who makes them
 *   a tile          as an agent's: Install takes the recommended build, ▾ lists the others
 */
export interface EngineRowsProps {
  rows: readonly EngineRow[];
  /** The install logs, by the store's own keys. */
  logs: Readonly<Record<string, InstallLog>>;
  busy: boolean;
  onInstall: (id: EngineId, build: string) => void;
  onCancel: (id: EngineId, build: string) => void;
  onHideLog: (id: EngineId, build: string) => void;
  onUse: (id: EngineId, key: string) => void;
  onRemove: (id: EngineId, key: string) => void;
}

/** The build whose install is running, or whose output is still up. */
const shownOf = (row: EngineRow, logs: EngineRowsProps["logs"]): { build: string; log: InstallLog } | undefined => {
  const found = row.offered.flatMap((one) => {
    const log = logs[engineLogKey(row.id, one.build)];
    return log === undefined ? [] : [{ build: one.build, log }];
  });
  return found.find((one) => one.log.running) ?? found[0];
};

const wayOf = (one: BuildOffered, onInstall: () => void): TileWay => ({
  key: one.build,
  name: one.name,
  at: one.installed ? `${one.why} · here already` : one.why,
  atWords: true,
  ...(one.license !== undefined ? { then: `It ${one.license}.` } : {}),
  ...(one.recommended ? { tag: "recommended" } : {}),
  title: `${one.installed ? "Install again" : "Install"} ${one.name} from ${one.source}`,
  onPress: onInstall,
});

/** One way a maker, its other builds behind its arrow. */
const waysOf = (row: EngineRow, onInstall: EngineRowsProps["onInstall"]): TileWay[] => {
  const makers = makersOf(row.offered);
  if (makers.length === 1) return makers[0]!.map((one) => wayOf(one, () => onInstall(row.id, one.build)));
  return makers.map((builds) => ({
    ...wayOf(builds[0]!, () => onInstall(row.id, builds[0]!.build)),
    ...(builds.length > 1 ? { sub: builds.map((one) => wayOf(one, () => onInstall(row.id, one.build))) } : {}),
  }));
};

export function EngineRows(props: EngineRowsProps): JSX.Element | null {
  const { rows, logs, busy, onInstall, onUse } = props;
  const [adding, setAdding] = useState(false);
  // An engine on this machine is nothing a layer states: "What you changed" has none of it.
  if (useContext(SettingsLayerContext)?.onlyStated === true) return null;
  const isRow = (row: EngineRow): boolean => row.here.length > 0 || shownOf(row, logs) !== undefined;
  const here = rows.filter(isRow);
  const shelf = rows.filter((row) => !isRow(row));
  return (
    <>
      {here.length > 0 ? (
        <SettingsGroup>
          <ConnRows>
            {here.map((row, i) => (
              <Engine key={row.id} {...props} row={row} first={i === 0} />
            ))}
          </ConnRows>
        </SettingsGroup>
      ) : null}
      <Shelf
        title="More engines"
        sub="not on this machine yet"
        across={
          adding ? (
            <ShelfCard title="Another engine" closeLabel="Cancel" onClose={() => setAdding(false)}>
              <AnotherEngine
                busy={busy}
                onUse={(id, path) => {
                  onUse(id, `path:${path}`);
                  setAdding(false);
                }}
              />
            </ShelfCard>
          ) : null
        }
      >
        {shelf.map((row) => {
          const first = row.offered[0];
          return (
            <Tile
              key={row.id}
              title={row.title}
              sub={row.does}
              button={{
                label: "Install",
                disabled: busy || first === undefined,
                title: first === undefined ? row.none : `${first.name} · ${first.why}${first.license !== undefined ? ` · it ${first.license}` : ""}`,
                onPress: () => (first !== undefined ? onInstall(row.id, first.build) : undefined),
              }}
              ways={{ label: `ways to install ${row.title}`, title: `Builds of ${row.title}`, busy, items: waysOf(row, onInstall), ...(row.none !== undefined ? { none: row.none } : {}), more: { label: "It is installed elsewhere: set its program…", onPress: () => setAdding(true) } }}
            />
          );
        })}
        <AnotherTile title="Another engine" sub="a program of yours" open={adding} onPress={() => setAdding(!adding)} />
      </Shelf>
    </>
  );
}

/** Use a build that is here, or take away one JaiRA installed. */
function Builds({ row, busy, onUse, onRemove }: Pick<EngineRowsProps, "busy" | "onUse" | "onRemove"> & { row: EngineRow }): JSX.Element {
  const last = useColumn();
  const [removing, setRemoving] = useState<string | undefined>(undefined);
  const end = (one: BuildHere): JSX.Element | null =>
    removing === one.key ? (
      <View flexDirection="row" alignItems="center" gap={6}>
        <RowButton
          disabled={busy}
          title={`deletes ${one.path} and its folder`}
          onPress={() => {
            setRemoving(undefined);
            onRemove(row.id, one.key);
          }}
        >
          Delete it
        </RowButton>
        <RowButton disabled={false} onPress={() => setRemoving(undefined)}>
          Keep
        </RowButton>
      </View>
    ) : (
      <View flexDirection="row" alignItems="center" gap={6}>
        {one.inUse ? <Tag tone="accent">in use</Tag> : one.runs ? <RowButton disabled={busy} title={`use ${one.name} from now on`} onPress={() => onUse(row.id, one.key)}>Use</RowButton> : <Tag tone="bad">not working</Tag>}
        {one.canRemove ? (
          <RowButton disabled={busy} title="delete this build from this machine" onPress={() => setRemoving(one.key)}>
            Remove
          </RowButton>
        ) : null}
      </View>
    );
  return (
    <ProbeList>
      <ProbeHead left="Builds here" right={row.here.length === 1 ? "one" : String(row.here.length)} />
      {row.here.map((one) => (
        <ProbeRow key={one.key} id={one.key} up={one.runs} inUse={one.inUse} name={one.name} at={`${one.origin} · ${one.path}`} nameWidth={220} last={last} end={end(one)} />
      ))}
    </ProbeList>
  );
}

/** The builds to install, by who makes them. */
function Offered({ row, busy, onInstall }: Pick<EngineRowsProps, "busy" | "onInstall"> & { row: EngineRow }): JSX.Element {
  const last = useColumn();
  const [all, setAll] = useState(false);
  const first = makersOf(row.offered).map((builds) => builds[0]!);
  const shown = all ? makersOf(row.offered).flat() : first;
  const more = row.offered.length - first.length;
  return (
    <ProbeList>
      <ProbeHead left={row.here.length > 0 ? "Another build" : "Builds"} right={row.none ?? ""} {...(more > 0 ? { action: { label: all ? "Fewer" : `All ${row.offered.length}`, title: all ? "Only what suits this machine best" : "Every build that runs on this machine", disabled: false, onPress: () => setAll(!all) } } : {})} />
      {shown.map((one) => (
        <ProbeRow
          key={one.build}
          id={one.build}
          name={one.name}
          at={[one.why, one.license !== undefined ? `it ${one.license}` : undefined].filter((part) => part !== undefined).join(" · ")}
          nameWidth={220}
          last={last}
          end={
            one.installed ? (
              <Tag tone="ok">installed</Tag>
            ) : (
              <RowButton disabled={busy} title={`from ${one.source}`} onPress={() => onInstall(row.id, one.build)}>
                Install
              </RowButton>
            )
          }
        />
      ))}
    </ProbeList>
  );
}

function Engine(props: EngineRowsProps & { row: EngineRow; first: boolean }): JSX.Element {
  const { row, first, logs, busy, onInstall, onCancel, onHideLog } = props;
  const shown = shownOf(row, logs);
  const running = shown?.log.running === true;
  const [open, setOpen] = useState(running);
  // Opened by an install, pressed on its tile or its row, for its output to be seen.
  useEffect(() => {
    if (running) setOpen(true);
  }, [running]);
  const { newer } = row;
  const update = newer === undefined ? undefined : { label: "Update", title: row.offered.find((one) => one.build === newer)?.name ?? newer };
  const install = row.using === undefined && row.offered[0] !== undefined ? { label: "Install", title: row.offered[0].name } : undefined;
  const action = update ?? install;
  const build = newer ?? row.offered[0]?.build;
  return (
    <ConnRow
      first={first}
      state={row.state}
      main={
        <>
          <RowHead brand={row.id} state={row.state} title={`${row.title} · ${row.does}`} />
          {open ? <Say state={row.state} word={row.word} detail={row.using !== undefined ? `${row.rest ?? ""}${row.using.detail !== "" ? ` · ${row.using.detail}` : ""}` : row.rest} /> : <RowLine state={row.state} word={row.word} rest={row.rest} />}
        </>
      }
      boxes={[action === undefined || build === undefined ? <View key="none" /> : <ActionSlot key="action" action={action} waiting={running ? { words: "installing…", onCancel: () => onCancel(row.id, shown!.build) } : undefined} disabled={busy || running} onPress={() => onInstall(row.id, build)} />]}
      controls={<Chevron open={open} label={open ? `close ${row.title}` : `open ${row.title}`} tips={["Show more", "Show less"]} onPress={() => setOpen(!open)} />}
      wide={
        open
          ? [
              shown !== undefined ? (
                <Wide key="log">
                  <InstallLogBox log={shown.log} onCancel={() => onCancel(row.id, shown.build)} onHide={() => onHideLog(row.id, shown.build)} />
                </Wide>
              ) : null,
              row.here.length > 0 ? (
                <Wide key="here">
                  <Builds row={row} busy={busy || running} onUse={props.onUse} onRemove={props.onRemove} />
                </Wide>
              ) : null,
              <Wide key="offered">
                <Offered row={row} busy={busy || running} onInstall={onInstall} />
              </Wide>,
            ]
          : []
      }
    />
  );
}

/** One somewhere nobody looks: its program's path. */
function AnotherEngine({ busy, onUse }: { busy: boolean; onUse: (id: EngineId, path: string) => void }): JSX.Element {
  const [typed, setTyped] = useState("");
  const at = engineAt(typed, "JaiRA");
  const good = at !== undefined && "path" in at ? at : undefined;
  return (
    <View flexDirection="column" gap={10}>
      <FormInput value={typed} mono placeholder="C:\tools\llama.cpp\llama-server.exe" disabled={busy} onChange={setTyped} />
      {at !== undefined && "problem" in at ? <Problem>{at.problem}</Problem> : <Hint>{good !== undefined ? `It is used from now on for ${good.id === "llama" ? "text models" : "speech"}. Choosing another build later forgets this path.` : "The program JaiRA starts: llama-server, whisper-server or audiocpp_server. A server that is already running is a source: Settings → Models → Sources."}</Hint>}
      <PaneActions>
        <Button kind="primary" disabled={busy || good === undefined} onPress={() => good !== undefined && onUse(good.id, good.path)}>
          Use it
        </Button>
      </PaneActions>
    </View>
  );
}
