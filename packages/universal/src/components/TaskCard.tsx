import { memo, useMemo, useRef, useState, type JSX, type MouseEvent as ReactMouseEvent } from "react";
import { Pressable } from "react-native";
import { Text, View, isWeb } from "@tamagui/core";
import { chipTip, endedLabel, holdingLabelOf, originLineOf, waitingKindOf } from "@jaira/ui/boardModel";
import { PILL_WORD, pillKindOf } from "@jaira/ui/pillModel";
import type { CardProps } from "@jaira/ui/boardModel";
import { taskNameNote, taskNameOf, taskNamePending } from "@jaira/ui/taskNameModel";
import type { InstanceStatus, TaskStatus } from "@jaira/shared/browser";
import { OwnPress } from "@mist-weaver-framework/ui";
import { Press, Txt, edge, faceOf } from "@mist-weaver-framework/ui";
import { isDesktop } from "@mist-weaver-framework/ui";
import { RingEdge, shadowOf } from "@mist-weaver-framework/ui";
import { useLook, useTokens } from "@mist-weaver-framework/ui";
import { MachineChip } from "./MachineChip";
import { NextChips } from "./NextChips";
import { Pill } from "./Pill";
import { Svg } from "@mist-weaver-framework/ui";
import { RING_INK } from "@mist-weaver-framework/projects/ui";
import { CountChip, useProcessIndexHere } from "./process/ProcessBits";
import { ProcessCardFace } from "./process/ProcessCardFace";
import { contextMenuProps, pressWasLift, tip as tipProps, useMenuPress } from "@mist-weaver-framework/ui";

/**
 * A task's card on a board: its name and its status pill, the moves out of where it stands (`NextChips`),
 * a meta line and what started it. It has no box (SHELL.md §5.3): a task is selected rather than pressed,
 * and the ground carries both states. The pill is a word rather than a count, a card being one task, and
 * `queued` has none. How it looks, and which wins where two apply:
 *
 *   the card                               ghost ground, radius --control-radius-sm, padding 7 9 6, 4 below
 *   the last in its lane                   0 below — in classic only: a named palette's margin stands
 *   hovered / selected                     ghost-selected / --tint-accent
 *   any named palette                      the tile: its ground, edge ring and shadow, hovered and
 *                                          selected too; 6 below
 *   contrast | pastel | blueprint          radius 2 | 11 | 1; contrast 8 below
 *   the status wash                        the pill's colour as ground and ring, which beats hover and
 *                                          selection's ground; selection becomes a 2px ring
 *   a child card                           14 in, a 2px rule on the left
 *   a card that can be dragged             grab cursor; HTML5 drag on web (a phone's is `Lift`, round the card)
 *   an archived card                       0.62 opacity, back to 1 when hovered or selected; the pill
 *                                          is how it finished, the meta line when it was archived
 *   the machine chip                       where it runs, first on the meta line (`MachineChip`)
 *   the head, the title, the meta line     the rows; the title is the data voice, 600 when selected
 *   an unseen card                         a 7 round dot before the title in the Chat ring's colour for
 *                                          it (`RING_INK`, `unseenKindOf`), and the title 600
 *   the chips over the meta line           the chips' 1px below and the meta line's 2px above are 2 in
 *                                          all, not 3 (`NextChips`' `collapsesInto`)
 *   the meta line's far end                which kind of waiting, when it ended — or `UndoLink` (data
 *                                          11/12, --accent, no box; hovered underlined), a moment after a
 *                                          drop made or moved it
 *   the origin line                        `OriginLine`: what started the task — row, top-aligned, gap 5, 4
 *                                          above, --dim, data 0.84, one line; its mark 1em, 2 down, --accent;
 *                                          a link is hovered in --text
 */
/**
 * The clicks a card (or something on it) took, by their DOM event: a column's own click reads this, so
 * that a click on a card does not describe the column too (`Board.tsx`).
 */
export const claimed = new WeakSet<object>();

type TaskCardProps = CardProps & {
  inTray?: boolean;
  /** In the `Process` workflow's own lanes (decision 0032, board 7): the lane says a process's state. */
  inProcessLane?: boolean;
};
type Call<K extends keyof CardProps> = NonNullable<CardProps[K]>;

/**
 * A card, drawn again only when what it shows has changed ({@link CardFace}). A board is drawn again on
 * every change to the store — a selection, each word a running task streams — and on a board of a few
 * hundred cards the cards were nearly all of that work, each drawn again the same. What a board hands a
 * card to call is a new closure every time, so the face is handed stand-ins that call the latest ones
 * and never change. The ages a card shows ("3 minutes ago") are read here, on every draw as before, so
 * a face whose age has moved on is drawn again.
 */
export function TaskCard(props: TaskCardProps): JSX.Element {
  const latest = useRef(props);
  latest.current = props;
  const calls = useMemo(
    () => ({
      onSelect: (...a: Parameters<Call<"onSelect">>) => latest.current.onSelect(...a),
      onDrill: () => latest.current.onDrill?.(),
      onMenu: (...a: Parameters<Call<"onMenu">>) => latest.current.onMenu?.(...a),
      onDragStart: () => latest.current.onDragStart?.(),
      onDragEnd: () => latest.current.onDragEnd?.(),
      onUndo: () => latest.current.onUndo?.(),
      onMove: (...a: Parameters<Call<"onMove">>) => latest.current.onMove?.(...a),
      onOrigin: (...a: Parameters<Call<"onOrigin">>) => latest.current.onOrigin?.(...a),
    }),
    [],
  );
  const { card, onDrill, onMenu, onDragStart, onDragEnd, onUndo, onMove, onOrigin, ...rest } = props;
  return (
    <CardFace
      {...rest}
      card={card}
      onSelect={calls.onSelect}
      {...(onDrill !== undefined ? { onDrill: calls.onDrill } : {})}
      {...(onMenu !== undefined ? { onMenu: calls.onMenu } : {})}
      {...(onDragStart !== undefined ? { onDragStart: calls.onDragStart } : {})}
      {...(onDragEnd !== undefined ? { onDragEnd: calls.onDragEnd } : {})}
      {...(onUndo !== undefined ? { onUndo: calls.onUndo } : {})}
      {...(onMove !== undefined ? { onMove: calls.onMove } : {})}
      {...(onOrigin !== undefined ? { onOrigin: calls.onOrigin } : {})}
      ages={`${card.endedAt !== undefined ? endedLabel(card.endedAt) : ""}|${card.archived !== undefined ? endedLabel(card.archived.at) : ""}`}
    />
  );
}

/** Two taps this close together on a phone are a double tap: they open the run. */
const DOUBLE_TAP = 320;

/**
 * Whether this press is the second of a double one. By the press's own time where it says one: the first
 * press's drawing can hold the second back past `DOUBLE_TAP`, and it was no slower for that.
 */
export function pressedAgain(last: { current: number }, e: unknown): boolean {
  const said = (e as { nativeEvent?: { timestamp?: unknown } } | undefined)?.nativeEvent?.timestamp;
  const at = typeof said === "number" && said > 0 ? said : Date.now();
  const again = at - last.current < DOUBLE_TAP;
  last.current = again ? 0 : at;
  return again;
}

/** The card itself; `ages` is only what makes it draw again when an age it shows has moved on. */
const CardFace = memo(function CardFace(props: TaskCardProps & { ages: string }): JSX.Element {
  const t = useTokens();
  const look = useLook();
  // A phone's double tap: when this card was last tapped.
  const lastTap = useRef(0);
  const { card, selected, unseen = null, onSelect, onDrill, onMenu, onDragStart, onDragEnd, onUndo, onMove, onOrigin, child = false, last = false, inTray = false, inProcessLane = false } = props;
  const strong = selected || unseen !== null;
  // Off the DOM the pointer over the card, heard by its pressable.
  const [hovered, setHovered] = useState(false);
  // A process task (decision 0032, "The view"): an ordinary card, drawn from its process; a parent's card
  // counts its processes, from the window's index.
  const processFacts = card.type === "process" ? card.process : undefined;
  const count = useProcessIndexHere().counts.get(card.taskId);

  // An ARCHIVED card wears the pill of how it finished.
  // One waiting on the person wears the waiting pill, whatever its run's status says (`BoardCard.asking`).
  const status =
    processFacts !== undefined
      ? processFacts.state === "waiting"
        ? "waiting_for_user"
        : card.status
      : card.archived !== undefined
        ? card.archived.from
        : card.asking !== undefined
          ? "waiting_for_user"
          : (card.activeStatus ?? card.status);
  const archived = card.archived !== undefined;
  const pill = pillKindOf(status as TaskStatus | InstanceStatus | undefined);
  const { wash, ground, ring, hoverGround, hoverRing, radius, below } = tileChromeOf(t, look, { pill, selected, last, inTray });

  // --- the words ---
  const pending = taskNamePending(card);
  const fallback = card.heading?.error !== undefined;
  const note = taskNameNote(card);
  const where =
    card.endedAt !== undefined && card.archived !== undefined
      ? `archived ${endedLabel(card.archived.at)}`
      : card.under !== undefined
        ? `adopted · ${card.workflow}`
        : card.asking !== undefined
          ? (card.activeStateId ?? card.activePath.at(-1)?.stateId ?? card.status)
          : (card.activeStateId ?? card.status);
  const whereTitle = card.endedAt !== undefined && card.archived !== undefined ? `archived ${new Date(card.archived.at).toLocaleString()}` : undefined;
  const far =
    card.asking !== undefined
      ? card.asking === "child"
        ? { text: "task waits", title: "a task under it waits on you — it asks, or it was interrupted" }
        : { text: card.asking, title: `waiting for your answer to ${card.asking === "gate" ? "a question the workflow asks" : `the agent's ${card.asking}`}` }
      : card.endedAt !== undefined
      ? { text: endedLabel(card.endedAt), title: new Date(card.endedAt).toLocaleString() }
      : waitingKindOf(card) !== undefined
        ? { text: waitingKindOf(card)!, title: holdingLabelOf(card) }
        : undefined;
  const tip =
    card.asking !== undefined
      ? `waiting for you · ${card.asking}`
      : card.endedAt !== undefined
      ? `${card.status} · ${new Date(card.endedAt).toLocaleString()}`
      : onDrill
        ? "double-click to open this run"
        : (card.activeStateId ?? card.status);

  // --- type: the data voice, on the body's line height of 1.5 in every row ---
  const line = (factor: number, weight = 400): object => ({
    // Before the face, which says its own weight on native: Windows thickens a bold cut asked for in bold.
    fontWeight: String(weight),
    ...faceOf(t, "data", weight, t.scaled("size-data", factor)),
    fontSize: t.scaled("size-data", factor),
    // A length on native: Tamagui 3 reads a bare number as a factor of the size.
    lineHeight: isWeb ? "1.5" : `${Number(t.scaled("size-data", factor)) * 1.5}px`,
  });
  const oneLine = isWeb ? { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } : {};
  const clip = isWeb ? {} : { numberOfLines: 1, ellipsizeMode: "tail" };

  const web = isWeb
    ? {
        onClick: (e: ReactMouseEvent) => {
          claimed.add(e.nativeEvent);
          onSelect(e);
        },
        ...(onDrill !== undefined ? { onDoubleClick: onDrill } : {}),
        // The card's own menu, and not the column's under it too: the event stops here.
        ...(onMenu !== undefined
          ? {
              onContextMenu: (e: ReactMouseEvent) => {
                e.stopPropagation();
                onMenu(e);
              },
            }
          : {}),
        onMouseDown: (e: ReactMouseEvent) => (e.shiftKey ? e.preventDefault() : undefined),
        title: tip,
        cursor: onDragStart !== undefined ? "grab" : "pointer",
        userSelect: "none",
        ...(onDragStart !== undefined
          ? {
              draggable: true,
              onDragStart: (e: DragEvent) => {
                // Firefox refuses a drag with nothing on the transfer.
                e.dataTransfer?.setData("text/plain", card.taskId);
                if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
                onDragStart();
              },
              ...(onDragEnd !== undefined ? { onDragEnd } : {}),
            }
          : {}),
      }
    : {};

  const edgeRing = hovered ? (hoverRing ?? ring) : ring;
  const drawn = (
    <View
      {...(web as object)}
      position="relative"
      // Hovered, the tile's hover ground and ring: Tamagui's flat values on the DOM. Elsewhere they would
      // make the box a pressable of its own, which takes the card's press, so the card's own hover says it.
      {...((isWeb
        ? { backgroundColor: { default: ground, hover: hoverGround }, ...(ring !== undefined || hoverRing !== undefined ? { boxShadow: { default: ring ?? "none", hover: hoverRing ?? ring } } : {}) }
        : { backgroundColor: hovered ? (hoverGround ?? ground) : ground, ...shadowOf(edgeRing) }) as object)}
      borderRadius={radius as never}
      paddingTop={7}
      paddingRight={9}
      paddingBottom={6}
      paddingLeft={9}
      marginBottom={below}
      {...(inTray ? { width: 210 } : {})}
      {...((child
        ? { marginLeft: 14, ...edge(t, { left: 2 }, t.mix(t.v("accent"), 45, t.v("line"))) }
        : {}) as object)}
      {...((archived ? { opacity: selected || (!isWeb && hovered) ? 1 : isWeb ? { default: 0.62, hover: 1 } : 0.62 } : {}) as object)}
    >
      <RingEdge shadow={edgeRing} radius={radius} />
      {processFacts !== undefined ? (
        <ProcessCardFace card={{ ...card, process: processFacts }} inLane={inProcessLane} onParent={onOrigin !== undefined ? (taskId, e) => onOrigin(taskId, e as never) : undefined} />
      ) : (
      <>
      <View flexDirection="row" alignItems="center" gap={6}>
        {/* Not looked at since it moved: the Chat ring's colour for it, and the title 600 (`unseenKindOf`). */}
        {unseen !== null ? <View width={7} height={7} borderRadius={4} flexShrink={0} backgroundColor={t.v(RING_INK[unseen]) as never} {...((tipProps("not seen since it moved")) as object)} /> : null}
        <Text
          {...(line(0.96, strong ? 600 : 400) as object)}
          {...(oneLine as object)}
          {...(clip as object)}
          {...(((note !== undefined ? tipProps(note) : {})) as object)}
          flexGrow={1}
          flexShrink={1}
          flexBasis={0}
          minWidth={0}
          {...({ letterSpacing: isWeb ? "-0.01em" : Number(t.scaled("size-data", 0.96)) * -0.01 } as object)}
          color={(wash === "success" || pending ? t.v("dim") : t.v("text")) as never}
          {...((pending ? { fontStyle: "italic" } : {}) as object)}
          {...((fallback
            ? { textDecorationLine: "underline", textDecorationStyle: "dotted", textDecorationColor: t.v("dim"), ...(isWeb ? { textUnderlineOffset: "3px" } : {}) }
            : {}) as object)}
        >
          {taskNameOf(card)}
        </Text>
        {pill !== null ? <Pill kind={pill} word={PILL_WORD[pill]} {...(status !== undefined ? { title: status } : {})} /> : null}
      </View>
      {onMove !== undefined && (card.next ?? []).length > 0 ? <NextChips moves={card.next!} onMove={onMove} tip={chipTip} collapsesInto={2} /> : null}
      <View flexDirection="row" alignItems="center" gap={6} marginTop={2} overflow="hidden">
        {/* Where it runs, first: a project of several workspaces (the machines decision, §4). */}
        {card.where !== undefined ? (
          <MachineChip label={card.where.label} state={card.where.state} {...(card.where.title !== undefined ? { title: card.where.title } : {})} voice={String(t.v("font-data"))} />
        ) : null}
        <Text
          {...(line(0.84) as object)}
          {...(oneLine as object)}
          {...(clip as object)}
          {...(((whereTitle !== undefined ? tipProps(whereTitle) : {})) as object)}
          color={t.v("dim") as never}
          flexGrow={1}
          flexShrink={1}
          flexBasis={0}
          minWidth={0}
        >
          {where}
        </Text>
        {onUndo !== undefined ? (
          // The far end, holding the link in place of the far words; a finished card's still titled when it ended.
          <View flexShrink={0} {...(((card.endedAt !== undefined ? tipProps(new Date(card.endedAt).toLocaleString()) : {})) as object)}>
            <UndoLink onUndo={onUndo} />
          </View>
        ) : far !== undefined ? (
          <Text
            {...(line(0.84) as object)}
            {...((isWeb ? { whiteSpace: "nowrap" } : {}) as object)}
            {...(((far.title !== undefined ? tipProps(far.title) : {})) as object)}
            color={t.v("dim") as never}
            flexShrink={0}
          >
            {far.text}
          </Text>
        ) : null}
      </View>
      <OriginLine card={card} onGo={onOrigin} />
      {count !== undefined ? <CountChip count={count} /> : null}
      </>
      )}
    </View>
  );
  if (isWeb) return drawn;
  // A phone: React Native's Pressable, since Tamagui's `onPress` never fires on Android. A tap selects,
  // a second tap within `DOUBLE_TAP` opens the run (the desktop's double-click), and a long press opens
  // the card's menu (its right-click), or with none the run.
  // A press that became a lift (JaiRA for Windows) is neither: the press never heard the drag.
  const long = onMenu !== undefined ? (e: unknown) => !pressWasLift() && onMenu(e as never) : onDrill !== undefined ? () => !pressWasLift() && onDrill() : undefined;
  const tapped = (e: unknown): void => {
    if (pressWasLift()) return;
    if (onDrill !== undefined && pressedAgain(lastTap, e)) onDrill();
    else onSelect(undefined as never);
  };
  // A desktop off the DOM (JaiRA for Windows) right-clicks for the menu, and shows the card's tooltip,
  // as web does; `contextMenuProps` and `tipProps` give nothing on a phone.
  const menu = onMenu !== undefined ? contextMenuProps((e) => {
    e.stopPropagation();
    onMenu(e as never);
  }) : {};
  return (
    <Pressable {...(useMenuPress(tapped, menu) as object)} {...(isDesktop ? { onHoverIn: () => setHovered(true), onHoverOut: () => setHovered(false) } : {})} {...(long !== undefined ? { onLongPress: long } : {})} {...(tipProps(tip) as object)}>
      {drawn}
    </Pressable>
  );
});

/**
 * **Undo**, on the card a connect made or moved — a link, not a button: a word in the card's own line.
 * The card under it selects on click and opens on double-click; this is neither, so on web the click
 * stops at the box round it (after the pressable has taken it), and on a phone the inner pressable takes
 * the touch from the card's.
 */
function UndoLink({ onUndo }: { onUndo: () => void }): JSX.Element {
  const stop = isWeb ? { onClick: (e: ReactMouseEvent) => e.stopPropagation(), onDoubleClick: (e: ReactMouseEvent) => e.stopPropagation() } : {};
  return (
    <View {...(stop as object)}>
      <Press onPress={onUndo} label="Undo">
        {({ hovered }) => (
          <Txt spec={{ voice: "data", scale: 11 / 12, color: "accent" }} {...(hovered ? { textDecorationLine: "underline" } : {})}>
            Undo
          </Txt>
        )}
      </Press>
    </View>
  );
}

/**
 * "started by events · push_main · git.pushed a1b2c3d on main" (decision 0010 §4): a task the events task
 * started says so, under the meta line in its voice (`originLineOf` says it). Pressed, it opens the
 * events task at the automation that started this one — and only that: the press stops here, so the card
 * is not selected on the way.
 */
function OriginLine({ card, onGo }: { card: CardProps["card"]; onGo?: CardProps["onOrigin"] }): JSX.Element | null {
  const t = useTokens();
  const line = originLineOf(card);
  if (line === undefined) return null;
  // The mark is 1em of the line's own size.
  const em = Number(t.scaled("size-data", 0.84));
  return (
    <OwnPress
      onPress={onGo === undefined ? undefined : (e) => onGo(line.taskId, e as never, line.stateId)}
      title={onGo !== undefined ? "Started by the events task — click to open it at the automation that started this" : "Started by the events task"}
      flexDirection="row"
      alignItems="flex-start"
      gap={5}
      marginTop={4}
      overflow="hidden"
    >
      {(hovered) => (
        <>
          <Svg
            width={em}
            height={em}
            color={String(t.v("accent"))}
            box={{ marginTop: 2 }}
            shapes={[
              { kind: "path", d: "M6 3v6a3 3 0 0 0 3 3h7" },
              { kind: "path", d: "M6 21v-6" },
              { kind: "path", d: "m13 9 3 3-3 3" },
            ]}
          />
          <Txt spec={{ voice: "data", scale: 0.84, color: hovered ? "text" : "dim" }} ellip flex={1} minWidth={0}>
            {line.words}
          </Txt>
        </>
      )}
    </OwnPress>
  );
}

/**
 * A tile's chrome: its ground, ring and shadow, their hovered forms, its radius and the room under it,
 * each later case overriding the ones before (see the table above). Shared by the task card and the run
 * board's execution card (`components/run/RunBoard.tsx`), which are the same tile.
 */
export function tileChromeOf(
  t: ReturnType<typeof useTokens>,
  look: ReturnType<typeof useLook>,
  { pill, selected, last, inTray }: { pill: ReturnType<typeof pillKindOf>; selected: boolean; last: boolean; inTray: boolean },
): { wash: ReturnType<typeof pillKindOf>; ground: string | number; ring: string | undefined; hoverGround: string | number | undefined; hoverRing: string | undefined; radius: string | number; below: number } {
  const named = look.palette !== "classic";
  const wash = look.wash && pill !== null ? pill : null;

  // --- the ground, ring and shadow: each later case overrides the ones before ---
  const tile = t.v("tile");
  let ground: string | number = named ? tile : t.v("fill-ghost-hover");
  let ring: string | undefined = named ? `0 0 0 1px ${t.v("tile-edge")}, ${t.v("tile-shadow")}` : undefined;
  let hoverGround: string | number | undefined = named ? tile : t.v("fill-ghost-selected");
  let hoverRing: string | undefined = named ? `0 0 0 1px ${t.v("rule")}, ${t.v("tile-shadow-hi")}` : undefined;
  if (selected) {
    ground = named ? t.mix(t.v("accent"), 7, tile) : t.v("tint-accent");
    ring = named ? `0 0 0 1.5px ${t.v("accent")}, ${t.v("tile-shadow")}` : undefined;
    hoverGround = ground;
    hoverRing = ring;
  }
  if (wash !== null) {
    const under = named ? tile : t.v("panel");
    const edge = (name: string, pct: number): string => `0 0 0 1px ${t.mix(t.v(name), pct, "transparent")}`;
    [ground, ring] =
      wash === "running"
        ? [t.mix(t.v("accent"), 11, under), edge("accent", 35)]
        : wash === "waiting"
          ? [t.mix(t.v("warn"), 14, under), edge("warn", 40)]
          : wash === "error"
            ? [t.mix(t.v("bad"), 10, under), edge("bad", 35)]
            : wash === "success"
              ? ["transparent", `0 0 0 1px ${t.v("line")}`]
              : [ground, ring];
    if (selected) ring = `0 0 0 2px ${t.v("accent")}`;
    // The wash stands over hover too: hovering changes nothing.
    hoverGround = ground;
    hoverRing = ring;
  }
  const radius =
    look.palette === "contrast" ? 2 : look.palette === "pastel" || look.palette === "pastel-rail" ? 11 : look.palette === "blueprint" ? 1 : t.v("control-radius-sm");
  // A card in the tray: 210 wide (`CardFace`), no margin — except a named palette's, which stands.
  const below = look.palette === "contrast" ? 8 : named ? 6 : last || inTray ? 0 : 4;

  return { wash, ground, ring, hoverGround, hoverRing, radius, below };
}
