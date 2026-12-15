import { useState, type JSX } from "react";
import { View } from "@tamagui/core";
import type { PathWrite } from "@jaira/shared/browser";
import { mappingWriteOf, pickerGroupsOf, toggledResources, toolMappingGroupsOf, type MappedResource, type ToolMappingRow } from "@jaira/ui/toolMappingModel";
import { Press, Txt } from "@mist-weaver-framework/ui";
import { useTokens, type Tokens } from "@mist-weaver-framework/ui";
import { Icon, type IconName } from "../panel/Icon";
import { InheritButton, SettingsSection } from "@mist-weaver-framework/settings-ui";

/**
 * Settings → Tools → Tool mapping (decision 0034): which resource permissions each tool touches — what
 * the permission board groups tools by. Right after Permission sets, so what a set answers and what a
 * tool touches are read in one place. Layered like the rest of the page: a row the page's layer states
 * is marked, and ↺ takes the layer's word away. The rows are `toolMappingModel.ts`'s.
 *
 * A row reads as a table's: the tool, what it touches, and at its right end only what differs from what
 * ships and an Edit. Editing is one row at a time: the row is tinted, its chips take an ×, and the
 * picker opens under it, lined up with the chips.
 *
 * How it looks:
 *
 *   the card's inset    16 left and right; a group's rows a --panel-2 line apart, inset too
 *   a group's head      row, baseline, gap 8, padding 14 16 6: app 9.5/600 upper --tok-hint, its count
 *                       app 10 --tok-hint at 70%
 *   a row               row, centred, gap 12, min height 38, padding 6 8, margin 0 8, radius 8; while
 *                       edited --accent at 5%
 *   the tool            data 11.5/450 --text, 200 wide
 *   a resource chip     app 10.5/550 in its resource's colour, at 9% over --panel, at 28% around,
 *                       radius 5, height 22, padding 0 8, its access's icon 11; × only while edited
 *   none                app 10.5 --tok-hint italic: "touches nothing"
 *   its word            app 10 --accent "set here" with ↺, or --tok-hint "set in a layer below"; nothing
 *                       when it is what ships
 *   Edit                26 square, radius 6, the pencil 12 --tok-hint (--text hovered); Done, while edited,
 *                       --accent with a check
 *   the picker          under the row, from the chips' column: a resource's name 96 wide, then its
 *                       accesses as chips (the access alone), wrapping beside the name, the held ones filled
 */

const RESOURCE_HUE: Readonly<Record<string, string>> = { files: "ws-read", commands: "p3", sites: "p1", repositories: "p2", programs: "ws-run", services: "p2", packages: "warn", machine: "p0", workflows: "ws-tool", skills: "p3", artifacts: "ws-tool" };

/** The tool's column, and where the chips — and the picker under them — start. */
const NAME_WIDTH = 200;
const ROW_INSET = 16;
const GAP = 12;

export function ToolMappingSection({ effective, layerDoc, locked, onWrite }: { effective: unknown; layerDoc: unknown; locked: boolean; onWrite: (writes: PathWrite[]) => void }): JSX.Element {
  const t = useTokens();
  const groups = toolMappingGroupsOf(effective, layerDoc);
  const [picking, setPicking] = useState<string | undefined>(undefined);
  const untouched = groups.flatMap((group) => group.rows).filter((row) => row.resources.length === 0).map((row) => row.tool);
  return (
    <SettingsSection
      id="tool-mapping"
      title="Tool mapping"
      info="Which resources each tool touches. The permission board groups tools by these, and answering a resource answers every tool on it. A tool that touches several resources is allowed only where all of them allow."
      wide
    >
      {untouched.length > 0 ? (
        <View flexDirection="row" alignItems="center" gap={8} paddingVertical={10} paddingHorizontal={ROW_INSET}>
          <Icon name="info" size={12} color={String(t.v("tok-hint"))} />
          <Txt spec={{ voice: "app", scale: 11 / 12.5, color: "dim" }} flexShrink={1}>
            {untouched.length} tool{untouched.length === 1 ? " touches" : "s touch"} no resource — the board shows {untouched.length === 1 ? "it" : "them"} on {untouched.length === 1 ? "its" : "their"} own, under Other.
          </Txt>
        </View>
      ) : null}
      {groups.map((group) => (
        <View key={group.label} flexDirection="column" paddingBottom={8}>
          <View flexDirection="row" alignItems="baseline" gap={8} paddingTop={14} paddingBottom={6} paddingHorizontal={ROW_INSET}>
            <Txt spec={{ voice: "app", scale: 9.5 / 12.5, weight: 600, upper: true, ls: 0.06, color: "tok-hint" }}>{group.label}</Txt>
            <Txt spec={{ voice: "app", scale: 10 / 12.5, color: t.mix(t.v("tok-hint"), 70, "transparent") }}>{group.rows.length}</Txt>
          </View>
          {group.rows.map((row, i) => (
            <View key={row.tool} flexDirection="column">
              {i > 0 ? <View height={0} marginHorizontal={ROW_INSET} borderTopWidth={1} borderTopColor={t.v("panel-2") as never} /> : null}
              <MappingRow t={t} row={row} locked={locked} picking={picking === row.tool} onPick={() => setPicking((was) => (was === row.tool ? undefined : row.tool))} onWrite={onWrite} />
            </View>
          ))}
        </View>
      ))}
    </SettingsSection>
  );
}

function ResourceChip({ t, resource, on = true, onPress, removable = false, short = false }: { t: Tokens; resource: MappedResource; on?: boolean; onPress?: () => void; removable?: boolean; short?: boolean }): JSX.Element {
  const hue = String(t.v(RESOURCE_HUE[resource.resource] ?? "dim"));
  return (
    <Press
      onPress={onPress}
      disabled={onPress === undefined}
      label={removable ? `take ${resource.label} off` : resource.label}
      fill={false}
      box={({ hovered }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        height: 22,
        paddingHorizontal: 8,
        borderRadius: 5,
        borderWidth: 1,
        borderColor: on ? t.mix(hue, 28, "transparent") : hovered ? t.v("line") : t.mix(t.v("line"), 70, "transparent"),
        backgroundColor: on ? t.mix(hue, hovered && onPress !== undefined ? 15 : 9, t.v("panel")) : hovered ? t.v("panel-2") : t.v("panel"),
      })}
    >
      <Icon name={resource.icon as IconName} size={11} color={on ? hue : String(t.v("tok-hint"))} />
      <Txt spec={{ voice: "app", scale: 10.5 / 12.5, weight: 550, color: on ? hue : "dim" }}>{short ? resource.access : resource.label}</Txt>
      {removable ? <Icon name="cross" size={8} color={hue} /> : null}
    </Press>
  );
}

function MappingRow({ t, row, locked, picking, onPick, onWrite }: { t: Tokens; row: ToolMappingRow; locked: boolean; picking: boolean; onPick: () => void; onWrite: (writes: PathWrite[]) => void }): JSX.Element {
  const set = (name: string): void => onWrite([mappingWriteOf(row.tool, toggledResources(row, name))]);
  const editing = picking && !locked;
  return (
    <View flexDirection="column" marginHorizontal={ROW_INSET / 2} borderRadius={8} backgroundColor={(editing ? t.tint("accent", 5) : "transparent") as never}>
      <View flexDirection="row" alignItems="center" gap={GAP} minHeight={38} paddingVertical={6} paddingHorizontal={ROW_INSET / 2}>
        <Txt spec={{ voice: "data", scale: 11.5 / 12, weight: 450 }} width={NAME_WIDTH} flexShrink={0} ellip>
          {row.tool}
        </Txt>
        <View flexDirection="row" flexWrap="wrap" alignItems="center" gap={6} flex={1} minWidth={0}>
          {row.resources.length === 0 ? (
            <Txt spec={{ voice: "app", scale: 10.5 / 12.5, color: "tok-hint", italic: true }}>touches nothing</Txt>
          ) : (
            row.resources.map((resource) => <ResourceChip key={resource.name} t={t} resource={resource} removable={editing} {...(editing ? { onPress: () => set(resource.name) } : {})} />)
          )}
        </View>
        <View flexDirection="row" alignItems="center" gap={4} flexShrink={0}>
          {row.stated ? (
            <>
              <Txt spec={{ voice: "app", scale: 10 / 12.5, weight: 500, color: "accent" }}>set here</Txt>
              {!locked ? <InheritButton label={`reset ${row.tool} to what it would be without this layer`} onInherit={() => onWrite([mappingWriteOf(row.tool, undefined)])} /> : null}
            </>
          ) : row.changed ? (
            <Txt spec={{ voice: "app", scale: 10 / 12.5, color: "tok-hint" }}>set in a layer below</Txt>
          ) : null}
          {!locked ? <EditButton t={t} tool={row.tool} editing={editing} onPress={onPick} /> : null}
        </View>
      </View>
      {editing ? (
        <View flexDirection="column" gap={6} paddingTop={2} paddingBottom={12} paddingLeft={ROW_INSET / 2 + NAME_WIDTH + GAP} paddingRight={ROW_INSET / 2}>
          {pickerGroupsOf().map((group) => (
            <View key={group.resource} flexDirection="row" alignItems="flex-start" gap={6}>
              <View width={96} height={22} flexShrink={0} justifyContent="center">
                <Txt spec={{ voice: "app", scale: 10.5 / 12.5, weight: 600, color: "dim" }}>{group.label}</Txt>
              </View>
              <View flexDirection="row" flexWrap="wrap" alignItems="center" gap={6} flex={1} minWidth={0}>
                {group.options.map((option) => (
                  <ResourceChip key={option.name} t={t} resource={option} short on={row.resources.some((each) => each.name === option.name)} onPress={() => set(option.name)} />
                ))}
              </View>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** The row's Edit — a quiet pencil — and, while the row is edited, its Done. */
function EditButton({ t, tool, editing, onPress }: { t: Tokens; tool: string; editing: boolean; onPress: () => void }): JSX.Element {
  return (
    <Press
      onPress={onPress}
      label={editing ? `done mapping ${tool}` : `edit what ${tool} touches`}
      title={editing ? "Done" : "Edit"}
      fill={false}
      box={({ hovered }) => ({
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 5,
        height: 26,
        minWidth: 26,
        paddingHorizontal: editing ? 9 : 0,
        borderRadius: 6,
        backgroundColor: editing ? (hovered ? t.mix(t.v("accent"), 88, "black") : t.v("accent")) : hovered ? t.v("fill-ghost-hover") : "transparent",
      })}
    >
      {({ hovered }) =>
        editing ? (
          <>
            <Icon name="check" size={11} color={String(t.v("on-accent"))} />
            <Txt spec={{ voice: "app", scale: 10.5 / 12.5, weight: 600, color: "on-accent" }}>Done</Txt>
          </>
        ) : (
          <Icon name="pencil" size={12} color={String(t.v(hovered ? "text" : "tok-hint"))} />
        )
      }
    </Press>
  );
}
