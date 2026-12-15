import type { JSX, ReactNode } from "react";
import { View } from "@tamagui/core";
import { SCRIPT_SUBJECT, SHELL_TOOL, type PermissionSet, type PermissionSetMode, type SystemArea, type ToolCategory, type ToolChoice, type ToolImplementation, type ToolSpec } from "@jaira/shared/browser";
import { groupModeOf, groupSentence, groupSummary, runnerFallbackOf, runnerRowsOf, type CommandGroup, type GroupHead } from "@jaira/ui/composerPermissionSet";
import { RUNNERS_HINT, SCRIPT_HINT, SHELL_HINT, TOOL_ICONS, UNAVAILABLE_META, modeMeta } from "@jaira/ui/permissionSetWords";
import {
  AddButton as FwAddButton,
  AddLine as FwAddLine,
  AddMenu as FwAddMenu,
  ChipIcon as FwChipIcon,
  Count as FwCount,
  FoldBody as FwFoldBody,
  FoldHead as FwFoldHead,
  FunctionForm as FwFunctionForm,
  Grant as FwGrant,
  GroupRow as FwGroupRow,
  ImplPicker as FwImplPicker,
  LineRow as FwLineRow,
  MenuRow as FwMenuRow,
  ModeChip as FwModeChip,
  ModePicker as FwModePicker,
  OptText as FwOptText,
  PlaceLine as FwPlaceLine,
  PlaceRows as FwPlaceRows,
  PlainGroup as FwPlainGroup,
  RemoveLine as FwRemoveLine,
  SubMenu as FwSubMenu,
  useAnchor,
  type AddOption as FwAddOption,
  type LinePlaces as FwLinePlaces,
} from "@mist-weaver-framework/settings-ui";
import { Press, Txt, lengthToken, useHover, useTokens } from "@mist-weaver-framework/ui";
import type { IconName } from "../../panel/Icon";
import { withJairaLook } from "./look";

/**
 * The lines a permission set is drawn as. The parts every app's card has — a line with its mode and
 * places, a fold, the mode, implementation and add menus — are the framework's
 * (`@mist-weaver-framework/settings-ui`, moved there 2026-12-14), drawn here in JaiRA's look
 * (`look.tsx`). What is JaiRA's alone stays: a tool's line in its words, a command, a System area's two
 * sides, the command runners and a program's fold. What each says and every edit are
 * `composerPermissionSet.ts`'s and `permissionSetWords.ts`'s.
 *
 *   an area's side    row, centred, gap 6: its tool app 10.5/12.5 --tok-hint, right-aligned in a fixed
 *                     width so the modes of every area stand in one column; its mode in an 84 box
 *   add               the mode's box dashed, --tok-hint: + add
 *   a program's fold  no line above, head padding 1 0, fold 3 4, body 18 in
 */

const HINT = { voice: "app", scale: 10.5 / 12.5, lineHeight: 1.3, color: "tok-hint" } as const;

export const ChipIcon = withJairaLook(FwChipIcon);
export const OptText = withJairaLook(FwOptText);
export const SubMenu = withJairaLook(FwSubMenu);
export const MenuRow = withJairaLook(FwMenuRow);
export const RemoveLine = withJairaLook(FwRemoveLine);
export const ModePicker = withJairaLook(FwModePicker);
export const ModeChip = withJairaLook(FwModeChip);
export const FunctionForm = withJairaLook(FwFunctionForm);
export const ImplPicker = withJairaLook(FwImplPicker);
export const PlaceLine = withJairaLook(FwPlaceLine);
export const Count = withJairaLook(FwCount);
export const FoldBody = withJairaLook(FwFoldBody);
export const PlainCategory = withJairaLook(FwPlainGroup);
export const AddButton = withJairaLook(FwAddButton);
export const AddMenu = withJairaLook(FwAddMenu);
export const AddLine = withJairaLook(FwAddLine);
const Fold = withJairaLook(FwFoldHead);
const Grant = withJairaLook(FwGrant);
const LineRow = withJairaLook(FwLineRow);
const PlaceRows = withJairaLook(FwPlaceRows);
const GroupRow = withJairaLook(FwGroupRow);
export { useAnchor };

/** A line's places, as the card hands them to a row (the framework's `LinePlaces`). */
export type LinePlaces = FwLinePlaces;
/** One thing a section does not hold yet, as {@link AddMenu} lists it. */
export type AddOption = FwAddOption;

/** One tool, as a line of a permission set on the page: its minus, its words, its implementation and mode — and, with places, the rows under it. */
export function ToolRow({
  tool,
  spec,
  mode,
  impl,
  onMode,
  onImpl,
  note,
  onRemove,
  readOnly,
  unavailable = false,
  onUnavailable,
  places,
}: {
  tool: ToolChoice;
  spec?: ToolSpec | undefined;
  /** The line's own mode; absent on a line with places and no `**` — the head then reads {@link LinePlaces.elsewhere}. */
  mode: PermissionSetMode | undefined;
  impl: ToolImplementation;
  onMode: (next: PermissionSetMode) => void;
  onImpl: (next: ToolImplementation) => void;
  note?: string | undefined;
  onRemove?: (() => void) | undefined;
  readOnly?: boolean | undefined;
  /** The line says `unavailable`: its mode reads so, and it has no implementation to pick. */
  unavailable?: boolean;
  /** Offer `unavailable` in its mode menu. */
  onUnavailable?: (() => void) | undefined;
  places?: LinePlaces | undefined;
}): JSX.Element {
  const names = Object.entries(tool.natives ?? {});
  const native = names.length > 0 && !unavailable ? "native" : undefined;
  const nativeHint = names.length > 0 ? `the agent's own — ${names.map(([route, name]) => `${name} on ${route}`).join(", ")}` : undefined;
  const hint = note ?? (tool.name === SHELL_TOOL ? SHELL_HINT : spec?.unserved === true ? `${spec.hint} · not served yet` : (spec?.hint ?? tool.name));
  return (
    <LineRow
      subject={tool.name}
      name={spec?.label ?? tool.name}
      hint={hint}
      icon={TOOL_ICONS[tool.name] ?? "tool"}
      mode={mode}
      onMode={onMode}
      onRemove={onRemove}
      readOnly={readOnly}
      unavailable={unavailable}
      onUnavailable={onUnavailable}
      places={places}
      control={native !== undefined ? <ImplPicker value={impl} native={native} nativeHint={nativeHint} onPick={onImpl} readOnly={readOnly} /> : undefined}
    />
  );
}

/** A line of Execution that is not a tool: a command the permission set names, or `script` — and, with places, the rows under it. */
export function SubjectRow({
  subject,
  hint,
  mode,
  onMode,
  onRemove,
  readOnly,
  follows = false,
  mono,
  icon,
  unavailable = false,
  onUnavailable,
  places,
}: {
  subject: string;
  hint?: string;
  /** The line's own mode; absent on a line with places and no `**`. */
  mode: PermissionSetMode | undefined;
  onMode: (next: PermissionSetMode) => void;
  onRemove?: (() => void) | undefined;
  readOnly?: boolean | undefined;
  /** A runner with no line of its own: 23 in, its mode faded. */
  follows?: boolean;
  mono?: boolean;
  icon?: IconName;
  /** An MCP line that says `unavailable`. */
  unavailable?: boolean;
  /** Offer `unavailable` in its mode menu — an MCP line's; a command, `script` and a runner cannot say it. */
  onUnavailable?: (() => void) | undefined;
  places?: LinePlaces | undefined;
}): JSX.Element {
  const script = subject === SCRIPT_SUBJECT;
  return (
    <LineRow
      subject={subject}
      hint={hint ?? ""}
      icon={icon ?? (script ? "script" : "terminal")}
      mono={mono ?? !script}
      mode={mode}
      onMode={onMode}
      onRemove={onRemove}
      readOnly={readOnly}
      follows={follows}
      unavailable={unavailable}
      onUnavailable={onUnavailable}
      places={places}
    />
  );
}

/** One side of a System area: the tool's name, then its mode — or, for a side the set does not hold, a dashed `add`. */
function AreaSide({
  tool,
  width,
  held,
  mode,
  onMode,
  onAdd,
  onRemove,
  readOnly,
  unavailable = false,
  onUnavailable,
}: {
  tool: string;
  width: number;
  held: boolean;
  mode: PermissionSetMode;
  onMode: (next: PermissionSetMode) => void;
  onAdd?: (() => void) | undefined;
  onRemove?: (() => void) | undefined;
  readOnly?: boolean | undefined;
  unavailable?: boolean | undefined;
  onUnavailable?: (() => void) | undefined;
}): JSX.Element {
  const t = useTokens();
  return (
    <View flexDirection="row" alignItems="center" gap={6} flexShrink={0}>
      <Txt spec={HINT} width={width} textAlign="right" ellip>
        {tool}
      </Txt>
      <View width={84} alignItems="flex-start">
        {held || unavailable ? (
          <ModePicker
            mode={mode}
            title={`${tool}: ${unavailable ? UNAVAILABLE_META.hint : modeMeta(mode).hint}`}
            onMode={onMode}
            readOnly={readOnly}
            onRemove={readOnly === true ? undefined : onRemove}
            unavailable={unavailable}
            onUnavailable={readOnly === true ? undefined : onUnavailable}
          />
        ) : onAdd !== undefined && readOnly !== true ? (
          <Press
            onPress={onAdd}
            title={`add ${tool}`}
            label={`add ${tool}`}
            fill={false}
            flexDirection="row"
            alignItems="center"
            gap={5}
            paddingVertical={4}
            paddingHorizontal={6}
            borderWidth={1}
            borderStyle="dashed"
            borderRadius={lengthToken(t, "control-radius", 7)}
            box={({ hovered }) => ({ borderColor: t.v(hovered ? "rule" : "line"), backgroundColor: hovered ? t.mix(t.v("text"), 7, "transparent") : "transparent" })}
          >
            <Txt spec={{ voice: "app", scale: 11 / 12.5, color: "tok-hint" }}>+ add</Txt>
          </Press>
        ) : (
          <Txt spec={HINT} paddingHorizontal={6}>
            —
          </Txt>
        )}
      </View>
    </View>
  );
}

/** One side of an area as the card hands it over: the tool, whether the set holds it, its mode and edits. */
export interface AreaSideLine {
  tool: string;
  held: boolean;
  /** The side's line says `unavailable`. */
  unavailable?: boolean | undefined;
  onUnavailable?: (() => void) | undefined;
  mode: PermissionSetMode;
  onMode: (next: PermissionSetMode) => void;
  onAdd?: (() => void) | undefined;
  onRemove?: (() => void) | undefined;
}

/**
 * A System area (decision 0019 §1, ruling 1): its minus, its glyph, name and hint, then its look and
 * its change side by side. Each side is its own line of the permission set; the minus takes out both.
 *
 *   the row       row, wrapping, centred, gap 4 — the sides drop under the words when they do not fit
 *   the sides     row, centred, gap 10, pushed right
 */
export function AreaRow({ area, look, change, onRemove, readOnly }: { area: SystemArea; look: AreaSideLine; change: AreaSideLine; onRemove?: (() => void) | undefined; readOnly?: boolean | undefined }): JSX.Element {
  const t = useTokens();
  const [hovered, hover] = useHover();
  return (
    <View flexDirection="row" flexWrap="wrap" alignItems="center" gap={4} borderRadius={7} backgroundColor={hovered ? (t.mix(t.v("text"), 7, "transparent") as never) : "transparent"} {...hover}>
      <View flexDirection="row" alignItems="center" gap={4} flexGrow={1} flexShrink={1} flexBasis={200} minWidth={0}>
        {onRemove !== undefined ? <RemoveLine subject={area.label} onRemove={onRemove} /> : null}
        <Grant icon="system" name={area.label} hint={area.hint} title={area.hint} />
      </View>
      <View flexDirection="row" alignItems="center" gap={10} marginLeft="auto" flexShrink={0}>
        <AreaSide {...look} width={92} readOnly={readOnly} />
        <AreaSide {...change} width={104} readOnly={readOnly} />
      </View>
    </View>
  );
}

/** One section: what is under it, folded. */
export function CategoryRow({ category, children, granted, open, onOpen, first }: { category: ToolCategory; children: ReactNode; granted: number; open: boolean; onOpen: () => void; first: boolean }): JSX.Element {
  return (
    <GroupRow group={category} granted={granted} open={open} onOpen={onOpen} first={first}>
      {children}
    </GroupRow>
  );
}

/** The command runners' gate, under Execution: the group's own line, then a row per runner. */
export function RunnerGroupRow({
  permissionSet,
  open,
  onOpen,
  onGroupMode,
  onRunnerMode,
  onRemoveRunner,
  onRemove,
  readOnly,
  placesOf,
}: {
  permissionSet: PermissionSet;
  open: boolean;
  onOpen: () => void;
  onGroupMode: (next: PermissionSetMode) => void;
  onRunnerMode: (program: string, next: PermissionSetMode) => void;
  onRemoveRunner: (program: string) => void;
  onRemove?: (() => void) | undefined;
  readOnly?: boolean | undefined;
  /** A runner's own line's places (decision 0023 §4.2), where it has a line. */
  placesOf?: ((program: string) => LinePlaces | undefined) | undefined;
}): JSX.Element {
  const rows = runnerRowsOf(permissionSet);
  const fallback = runnerFallbackOf(permissionSet);
  const named = rows.filter((row) => row.own !== undefined);
  return (
    <View>
      <View flexDirection="row" alignItems="center" gap={4} minWidth={0} paddingVertical={1}>
        {onRemove !== undefined ? (
          <View marginLeft={-4}>
            <RemoveLine subject="Command runners" onRemove={onRemove} />
          </View>
        ) : null}
        <Fold sub open={open} onOpen={onOpen} icon="terminal" name="Command runners" hint={open || named.length === 0 ? RUNNERS_HINT : named.map((row) => row.program).join(" · ")} count={rows.length} />
        <ModePicker head mode={fallback} title="Command runners: every runner without a line of its own" onMode={onGroupMode} readOnly={readOnly} />
      </View>
      {open ? (
        <FoldBody sub>
          {rows.map((row) => (
            <SubjectRow
              key={row.program}
              subject={row.program}
              hint={row.hint}
              mode={row.own !== undefined || row.placed !== true ? (row.own ?? fallback) : undefined}
              readOnly={readOnly}
              follows={row.own === undefined && row.placed !== true}
              places={row.own !== undefined || row.placed === true ? placesOf?.(row.program) : undefined}
              onRemove={(row.own !== undefined || row.placed === true) && readOnly !== true ? () => onRemoveRunner(row.program) : undefined}
              onMode={(next) => onRunnerMode(row.program, next)}
            />
          ))}
        </FoldBody>
      ) : null}
    </View>
  );
}

/**
 * One PROGRAM under Execution: a fold over the subcommands the permission set names. Its head is the
 * bare program's line, so it takes places like any line (decision 0023 §4.2): given `places`, open it
 * draws a row per place of the bare line, then its `+ add a place`, above the subcommands. Given `head`
 * (`groupHeadOf`), its mode button claims only what the set writes; without it, it reads the mode any
 * other command of it comes to (`groupModeOf`), as the Tools card's merged view wants.
 */
export function CommandGroupRow({
  group,
  permissionSet,
  open,
  onOpen,
  onMode,
  children,
  onRemove,
  readOnly,
  head,
  places,
}: {
  group: CommandGroup;
  permissionSet: PermissionSet;
  open: boolean;
  onOpen: () => void;
  onMode: (next: PermissionSetMode) => void;
  children: ReactNode;
  onRemove?: (() => void) | undefined;
  readOnly?: boolean | undefined;
  head?: GroupHead | undefined;
  /** The bare program's places, where it has a line of its own. */
  places?: LinePlaces | undefined;
}): JSX.Element {
  const placeRows = places?.rows ?? [];
  const count = group.subs.length + placeRows.filter((row) => !row.anywhere).length;
  return (
    <View>
      <View flexDirection="row" alignItems="center" gap={4} minWidth={0} paddingVertical={1}>
        {onRemove !== undefined ? (
          <View marginLeft={-4}>
            <RemoveLine subject={group.program} onRemove={onRemove} />
          </View>
        ) : null}
        <Fold sub open={open} onOpen={onOpen} icon="terminal" name={group.program} mono hint={open ? groupSentence(permissionSet, group) : groupSummary(permissionSet, group)} {...(count > 0 ? { count } : {})} />
        <ModePicker
          head
          mode={head !== undefined ? head.mode : groupModeOf(permissionSet, group)}
          label={head?.label}
          faded={head?.follows === true}
          title={head?.title ?? `${group.program}: any ${group.program} command not named under it`}
          onMode={onMode}
          readOnly={readOnly}
        />
      </View>
      {open ? (
        <FoldBody sub>
          {places !== undefined ? <PlaceRows places={places} readOnly={readOnly} addLabel={places.add !== undefined ? `${places.add.label} to ${group.program}` : undefined} /> : null}
          {children}
        </FoldBody>
      ) : null}
    </View>
  );
}

export { SCRIPT_HINT, RUNNERS_HINT, SHELL_HINT, TOOL_ICONS };
