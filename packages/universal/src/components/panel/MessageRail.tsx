import { useContext, useEffect, useState, type JSX, type ReactNode } from "react";
import { typeNameOf, type ContextReading, type ViewId } from "@jaira/shared/browser";
import type { JsonValue } from "@declarative-ai/json";
import { familyIcon } from "@jaira/ui/iconPaths";
import { READING, copyTextOf, cutTitleOf, fullClockOf, readingMenuOf, stampOf, typeMenuOf, type messageReadingOf } from "@jaira/ui/messageReading";
import type { MessageEntry } from "@jaira/ui/transcript";
import type { EditMessage } from "@jaira/ui/transcriptViewTypes";
import { View } from "@tamagui/core";
import { copyText } from "@mist-weaver-framework/ui";
import { Press, Txt, lengthToken } from "@mist-weaver-framework/ui";
import { useTokens } from "@mist-weaver-framework/ui";
import { ContextMenu, MENU_WIDTH, type MenuAt } from "../Menu";
import { anchorRectOf } from "@mist-weaver-framework/ui";
import { Icon, type IconName } from "./Icon";
import { TurnContext } from "./TurnContext";
import { InNoteContext, RAIL_AIR, RAIL_HEIGHT } from "./noteContext";
import { useValuePanel } from "@jaira/ui/valuePanel";
import { tip } from "@mist-weaver-framework/ui";

/**
 * A message's rail: what can be done to a message, what it is, and when it was said — invisible at
 * rest, shown under the pointer (or, with no pointer that hovers, once the message is pressed). The menus' rows,
 * the tooltips and the clock are `messageReading.ts`'s. How it looks:
 *
 *   the rail       in the gap after the message (`RAIL_AIR`): row, centred, gap 2, 2 above, padding 0 1, at least 22 tall, wraps, --dim; opacity 0
 *                  at rest; a user message's to the right
 *   an action      padding 4, radius --control-radius-sm, the icon 13, --dim; hovered
 *                  --fill-ghost-hover and --text
 *   the divider    1 wide, the row's height less 3 each end, 5 each side, --line
 *   the slot       an output's name: data 10/12, --dim, 2 right
 *   the type chip  row, gap 4, padding 2 6, 1px --line, radius --control-radius-sm, --panel, app
 *                  10.5/12.5 line 1.35, --dim (hovered --text; asserted: --accent, --accent 42% into
 *                  --line); its icon 12; `▾` 8, at .7. The reading chip the same, 3 in (lit once a
 *                  reading was picked); each opens its menu under it, from its left edge, 3 below
 *   the clock      data 10.5/12, tabular, --dim, padding 0 4
 *
 * The context reading after a turn is `TurnContext.tsx`. "…" offers "Open in context panel", which the
 * shell's `ValuePanelContext` pushes on the room's panel stack — and is not drawn where there is no
 * panel. On a phone there is no element to hang a menu from: it opens at the press.
 */
export function MessageRail(props: RailProps): JSX.Element {
  const inNote = useContext(InNoteContext);
  // Drawn once first shown, and kept: at rest it is invisible, and a message's rail is most of what it
  // mounts — its controls, their icons, the chips (2026-12-01: a reply of one line was 149 components,
  // most of them its rail). Until then its room, as where the host draws no controls. In a note row the
  // rail stands in the row's line, where its room is its width: drawn from the start.
  const [woke, setWoke] = useState(props.shown);
  if (props.shown && !woke) setWoke(true);
  if (!woke && !inNote) return <RailRoom />;
  return <Rail {...props} />;
}

/** The room a rail takes, with none drawn in it. */
export function RailRoom({ children }: { children?: ReactNode }): JSX.Element {
  return (
    <View flexDirection="row" alignItems="center" gap={7} marginTop={RAIL_AIR} minHeight={RAIL_HEIGHT} paddingHorizontal={1}>
      {children}
    </View>
  );
}

type RailProps = Parameters<typeof Rail>[0];

function Rail({
  entry,
  value,
  reading,
  onPick,
  picked,
  shown,
  onEdit,
  types,
  contextBefore,
}: {
  entry: MessageEntry;
  value: JsonValue;
  reading: ReturnType<typeof messageReadingOf>;
  onPick: (view: ViewId) => void;
  /** A reading was picked on the rail: its chip is lit. */
  picked: boolean;
  shown: boolean;
  onEdit: EditMessage | undefined;
  /** The reading on the answer before this one — what "+46% since the reply before" is measured from. */
  contextBefore?: ContextReading | undefined;
  types: {
    own: string | undefined;
    override: string | undefined;
    conversation: boolean;
    assert: (next: string, everywhere?: boolean) => void;
    clear: () => void;
  };
}): JSX.Element {
  const t = useTokens();
  const panel = useValuePanel();
  const inNote = useContext(InNoteContext);
  const [copied, setCopied] = useState(false);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  // The tick goes back to being a copy icon on its own.
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1400);
    return () => clearTimeout(timer);
  }, [copied]);
  const said = entry.text !== undefined && entry.text.length > 0;
  // A message the person sent is offered all three wherever the host says so: its place is found when pressed.
  const sent = onEdit?.everySent === true && entry.role === "user" && entry.by === undefined && said;
  const editable = onEdit !== undefined && (sent || (entry.turn !== undefined && onEdit.can(entry.turn)));
  const cut = (onEdit !== undefined && entry.turn !== undefined ? onEdit.cut?.(entry.turn) : undefined) ?? (sent ? "before" : undefined);
  const place = { turn: entry.turn, call: entry.call };
  const { given, mime, named, views, view } = reading;
  const asserted = types.override !== undefined;
  const radius = lengthToken(t, "control-radius-sm", 6);
  const copy = (): void => {
    void copyText(copyTextOf(entry, value)).then((took) => took && setCopied(true));
  };
  /**
   * Where a chip's menu opens: under the chip and from its left edge (the "…" menu from its right), 3
   * below — the menu is about the control. A phone has no element to measure: at the press.
   */
  const at = (e: { currentTarget?: unknown; nativeEvent: { pageX: number; pageY: number } }, end = false): { x: number; y: number } => {
    const box = anchorRectOf(e.currentTarget);
    if (box === null) return { x: e.nativeEvent.pageX - (end ? MENU_WIDTH : 0), y: e.nativeEvent.pageY + 12 };
    return { x: end ? box.right - MENU_WIDTH : box.left, y: box.bottom + 3 };
  };
  const act = (icon: IconName, title: string, label: string, onPress: () => void): JSX.Element => (
    <Press
      key={label}
      onPress={onPress}
      title={title}
      label={label}
      padding={4}
      borderRadius={radius}
      flexShrink={0}
      box={({ hovered }) => ({ backgroundColor: hovered ? t.v("fill-ghost-hover") : "transparent" })}
    >
      {({ hovered }) => <Icon name={icon} size={13} color={String(t.v(hovered ? "text" : "dim"))} />}
    </Press>
  );
  const chip = { voice: "app" as const, scale: 10.5 / 12.5, lineHeight: 1.35 };
  return (
    <View
      flexDirection="row"
      alignItems="center"
      gap={2}
      // Inside a note row (an adopted task's history) the rail is the note's: at the row's end, on one line.
      {...(inNote ? { marginLeft: "auto", alignSelf: "center", flexWrap: "nowrap" } : { marginTop: RAIL_AIR, paddingHorizontal: 1, minHeight: RAIL_HEIGHT, flexWrap: "wrap" })}
      opacity={shown ? 1 : 0}
      {...(entry.role === "user" ? { justifyContent: "flex-end" } : {})}
    >
      {act(copied ? "check" : "copy", "Copy", "Copy", copy)}
      {editable ? act("pencil", "Edit", "Edit this message", () => onEdit.edit(place, entry.text ?? "")) : null}
      {cut !== undefined && onEdit?.rewind !== undefined ? act("rewind", cutTitleOf("rewind", cut).title, cutTitleOf("rewind", cut).label, () => onEdit.rewind!(place, entry.text ?? "")) : null}
      {cut !== undefined && onEdit?.fork !== undefined ? act("choice", cutTitleOf("fork", cut).title, cutTitleOf("fork", cut).label, () => onEdit.fork!(place, entry.text ?? "")) : null}
      {said || entry.output !== undefined ? (
        <>
          <View width={1} alignSelf="stretch" marginVertical={3} marginHorizontal={5} backgroundColor={t.v("line") as never} />
          {entry.output?.name !== undefined ? (
            <Txt spec={{ voice: "data", scale: 10 / 12, color: "dim" }} paddingRight={2}>
              {entry.output.name}
            </Txt>
          ) : null}
          <Press
            onPress={(e) =>
              setMenu({
                ...at(e),
                title: "This text is",
                items: typeMenuOf({ entry, own: types.own, override: types.override, given, mime, conversation: types.conversation, assert: types.assert, clear: types.clear }),
              })
            }
            title={`${named.label} — ${mime}${asserted ? `, set by you (JaiRA said ${typeNameOf(given).label})` : ""}`}
            // Each of the rail's three menus says it is one and whether it is open.
            {...({ "aria-haspopup": "menu", "aria-expanded": menu?.title === "This text is" } as object)}
            flexDirection="row"
            alignItems="center"
            gap={4}
            paddingVertical={2}
            paddingHorizontal={6}
            borderRadius={radius}
            borderWidth={1}
            borderStyle="solid"
            borderColor={(asserted ? t.mix(t.v("accent"), 42, t.v("line")) : t.v("line")) as never}
            backgroundColor={t.v("panel") as never}
          >
            {({ hovered }) => {
              const ink = asserted ? "accent" : hovered ? "text" : "dim";
              return (
                <>
                  <Icon name={familyIcon(named.family)} size={12} color={String(t.v(ink))} />
                  <Txt spec={{ ...chip, color: ink }} numberOfLines={1}>
                    {named.label}
                  </Txt>
                  <Txt spec={{ ...chip, color: ink }} fontSize={8} opacity={0.7}>
                    ▾
                  </Txt>
                </>
              );
            }}
          </Press>
          {views.length > 1 ? (
            <Press
              onPress={(e) => setMenu({ ...at(e), title: "Read it as", items: readingMenuOf(views, view, onPick) })}
              title={READING[view].hint}
              {...({ "aria-haspopup": "menu", "aria-expanded": menu?.title === "Read it as" } as object)}
              marginLeft={3}
              flexDirection="row"
              alignItems="center"
              gap={4}
              paddingVertical={2}
              paddingHorizontal={6}
              borderRadius={radius}
              borderWidth={1}
              borderStyle="solid"
              borderColor={(picked ? t.mix(t.v("accent"), 42, t.v("line")) : t.v("line")) as never}
              backgroundColor={t.v("panel") as never}
            >
              {({ hovered }) => {
                // A picked reading stays --accent under the pointer.
                const ink = picked ? "accent" : hovered ? "text" : "dim";
                return (
                  <>
                    <Txt spec={{ ...chip, color: ink }} numberOfLines={1}>
                      {READING[view].label}
                    </Txt>
                    <Txt spec={{ ...chip, color: ink }} fontSize={8} opacity={0.7}>
                      ▾
                    </Txt>
                  </>
                );
              }}
            </Press>
          ) : null}
        </>
      ) : null}
      <View flex={1} minWidth={0} />
      {entry.context !== undefined ? <TurnContext context={entry.context} before={contextBefore} /> : null}
      <Txt spec={{ voice: "data", scale: 10.5 / 12, color: "dim", tabular: true }} paddingHorizontal={4} numberOfLines={1} {...(((fullClockOf(entry.at) !== undefined ? tip(fullClockOf(entry.at)) : {})) as object)}>
        {stampOf(entry.at)}
      </Txt>
      {/* "What else can be done with this": open it in the context panel (`valuePanel.ts`) — only where
          there is a panel to open it in. */}
      {panel !== null ? (
        <Press
          onPress={(e) =>
            setMenu({
              ...at(e, true),
              items: [{ label: "Open in context panel", note: "keeps it on screen while you carry on", onSelect: () => panel.open({ title: entry.output?.name ?? (entry.role === "user" ? "Message" : "Answer"), value, hint: reading.hint }) }],
            })
          }
          title="What else can be done with this"
          {...({ "aria-haspopup": "menu", "aria-expanded": menu !== null && menu.title === undefined } as object)}
          padding={4}
          borderRadius={radius}
          flexShrink={0}
          box={({ hovered }) => ({ backgroundColor: hovered ? t.v("fill-ghost-hover") : "transparent" })}
        >
          {({ hovered }) => (
            <Txt spec={{ voice: "app", scale: 11 / 12.5, color: hovered ? "text" : "dim", lineHeight: 1 }} numberOfLines={1}>
              …
            </Txt>
          )}
        </Press>
      ) : null}
      {menu !== null ? <ContextMenu anchor={menu} onClose={() => setMenu(null)} /> : null}
    </View>
  );
}
