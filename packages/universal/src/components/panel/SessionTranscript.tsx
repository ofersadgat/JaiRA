import { memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type JSX, type MutableRefObject, type ReactNode, type SetStateAction } from "react";
import { Platform, Pressable } from "react-native";
import { View, isWeb } from "@tamagui/core";
import type { MessageAuthor, SessionView, ViewId } from "@jaira/shared/browser";
import { MESSAGE_SOURCE, messageReadingOf, workflowSourceTitleOf } from "@jaira/ui/messageReading";
import { typeKeyOf, useMessageTypes } from "@jaira/ui/messageTypes";
import type { ArtifactSurface, EditMessage } from "@jaira/ui/transcriptViewTypes";
import { clockOf } from "@jaira/ui/runActivityModel";
import { blocksOf, dayLabelOf, endOfBlock, gapBetween, sidechainEntriesOf, startOfBlock, type LiveTail, type MessageEntry, type TranscriptEntry, type WorkEntry } from "@jaira/ui/transcript";
import { CallGateContext } from "@jaira/ui/programCalls";
import { useDrawsUi } from "../ui/UiFunction";
import { keptUnderSummary, publishSuccessorsOf, replacedPublishes, type CallSurface } from "@jaira/ui/transcriptRows";
import { followPublishes } from "../../app/places";
import { openBlockOf, writingOf } from "@jaira/ui/stillRunning";
import { askedCallOf, isApprovalCall, isIdle } from "@jaira/ui/workSummary";
import { ApprovalAskContext, WorkLookContext } from "@jaira/ui/workSummaryContext";
import { approvalCallIndex } from "@jaira/ui/approvalCall";
import { useValuePanel } from "@jaira/ui/valuePanel";
import { contextDropped, splitPictures, withoutNamedRuns, type ContextReading } from "@jaira/shared/browser";
import { tip } from "@mist-weaver-framework/ui";
import { Press, Txt, edge, useHover } from "@mist-weaver-framework/ui";
import { useCanHover } from "@mist-weaver-framework/ui";
import { onTouchElsewhere } from "@mist-weaver-framework/ui";
import { Pulse } from "@mist-weaver-framework/ui";
import { CompactionLine, GapMark } from "./TranscriptMarks";
import { Work, WorkColumn, type TranscriptOf } from "./WorkRows";
import { WorkSummary } from "./WorkSummary";
import { useLiveProcessCalls } from "../process/ProcessCard";
import { useTokens } from "@mist-weaver-framework/ui";
import { ValueView } from "./ValueView";
import { LinkRootContext } from "../links/links";
import { Markdown } from "../Markdown";
import { LongText } from "../LongText";
import { SELECTABLE } from "@mist-weaver-framework/ui";
import { saidParts } from "@jaira/ui/chatNames";
import { listed } from "@jaira/ui/runConversationModel";
import { MessageNamesContext } from "@jaira/ui/chatNamesHost";
import { MoveSeam } from "../chat/ComposerNames";
import { SaidPictures } from "../chat/SaidPictures";
import { MarkedBlock, usePageMark } from "../chat/pageMarks";
import { FlatPageContext, SheetHeadContext, Slice, SliceLayoutContext, SliceTrunkContext } from "../chat/Paper";
import { Near, Virtual } from "@mist-weaver-framework/ui";
import { EarlierContext, STEP, type Earlier, earlierThan, firstDrawn, opening, startAt, steppedFrom, type Start } from "../chat/earlier";
import { mark } from "@mist-weaver-framework/ui";
import { Icon } from "./Icon";
import { Empty } from "./RunTranscript";
import { MessageRail, RailRoom } from "./MessageRail";
import { InNoteContext, RAIL_AIR } from "./noteContext";
import { AgentLaneRow, RailProvider, TimeBand, useLaneMarks, useRailFrame } from "./AgentRail";
import { baselineOf } from "./SessionBands";

/**
 * What one session said — the messages, and the work between them — over `transcript.ts`' model
 * (`entriesOf`, `blocksOf`, `gapBetween`). A message said to the model (with the badge naming the
 * workflow that wrote it — a button opening its definition where the shell has a panel for it), an
 * answer, a line of work of each kind (`WorkRows.tsx`), a stretch of several steps summarised
 * (`WorkSummary.tsx`), the pause before a block and a compaction (`TranscriptMarks.tsx`), an armed cut,
 * and the answer being written. A subagent's doorway walks into its conversation where the host has
 * somewhere for it (`onOpenSidechain`). The message rail — Copy, rewind, fork, the type and reading
 * chips, the clock — is `MessageRail.tsx`; without the host's controls it is only the room it takes.
 * Its controls show under a pointer that hovers; with none (`canHover.ts`: the phone app, a phone's
 * browser) a press on the message shows them — one message's at a time — and a press anywhere else in
 * the window (`touchElsewhere.ts`), or on the message again, puts them away.
 *
 *   the column             padding 12 16 22
 *   a user's message       at the end, at most 78% wide, 2 above and below (`RAIL_AIR`); one sent for them a column
 *                          ending right
 *   an answer              the same; an aside the same, 12 in, a 2px --rule on the left
 *                          (in a note row: a sent message margin 14 0 10, the others 10 0 14)
 *   the bubble             padding 8 13, radius 16 16 5 16, --accent 13% into --panel, 1px --accent 24% into
 *                          --line; sent: --accent 5%, a dashed --accent 30% edge
 *   the source badge       pill: padding 1 7 1 5, 1px --accent 28% into --line on --accent 7% into --panel,
 *                          --dim 500 at --size-app × 10.5/12.5, gap 4, 4 under; the glyph 11, --accent;
 *                          a button, hovered: --accent 14% / 45%, --text; beside an aside's role
 *                          8 after it on its line, raised 1px
 *   the rail               at least 22 tall, 2 above: the whole gap between two messages
 *   plain text             the app voice at --size-app × 13/12.5, line 1.6, --text, pre-wrap
 *   markdown               --size-app × 12.5/12.5, line 1.65 in a message, padding 2 (12 under in a note row), no end margins
 *   the answer arriving    app 13/12.5 on 1.6, pre-wrap, --dim; "writing…" under it a row, gap 7, 6 above,
 *                          app 11/12.5 --dim, a pulse
 *
 * Drawn again only when what it is handed changes (`memo`): the Chat view's box keeps its words in the
 * thread above it, so every key typed drew the whole conversation again — a long one, a few hundred
 * milliseconds a key.
 */
/** A conversation: {@link TranscriptOf}, its links relative to its task's folder (`LinkRootContext`). */
export const Transcript = memo(function Transcript(props: Parameters<typeof TranscriptOf>[0]): JSX.Element {
  const outer = useContext(LinkRootContext);
  const taskId = props.artifacts?.taskId;
  const project = props.artifacts?.project;
  const root = useMemo(() => (props.artifacts === undefined ? outer : { taskId, project }), [props.artifacts === undefined, outer, taskId, project]);
  return (
    <LinkRootContext.Provider value={root}>
      <TranscriptOf {...props} />
    </LinkRootContext.Provider>
  );
});

function TranscriptOf({
  session,
  entries,
  empty,
  narrated,
  doomedFrom,
  onEdit,
  scope,
  rails = false,
  live,
  working,
  calls,
  onOpenSidechain,
  artifacts,
  padding = [12, 16, 22, 16],
  agentRail = false,
  lane,
  laneLit = false,
  deferFar = false,
  onEarlier,
}: {
  session: SessionView | null;
  entries: TranscriptEntry[];
  /** What to say when there is nothing. */
  empty?: string | undefined;
  /** A live status line is saying what is happening: the row for a call being written goes. */
  narrated?: boolean | undefined;
  /** An armed cut: every message from this turn on is faded under one counted line. */
  doomedFrom?: number | undefined;
  /** Replacing, cutting and forking a message — the Chat view's (`EditMessage`). */
  onEdit?: EditMessage | undefined;
  /** What a reader's type corrections are remembered under (`messageTypes.ts`). */
  scope?: string | undefined;
  /** Draw each message's rail's controls (the Chat view's thread); otherwise only the room it takes. */
  rails?: boolean | undefined;
  /** The live tail behind the entries — for the subagents' conversations it streams. */
  live?: LiveTail | null | undefined;
  /** The record is still being written: the last stretch of work is drawn as in progress. */
  working?: boolean | undefined;
  /** Placement decisions for the call rows (`CallSurface`). */
  calls?: CallSurface | undefined;
  /** Walk into a subagent's conversation — the call that spawned it, and its name. Absent ⇒ no doorway goes anywhere. */
  onOpenSidechain?: ((call: string, name: string) => void) | undefined;
  /** How to show an artifact that RUNS, and where its messages go (`ArtifactSurface`). Absent ⇒ drawn inert. */
  artifacts?: ArtifactSurface | undefined;
  /** The column's padding — top, right, bottom, left — where a host sets another (a preview card's 8 12 10). */
  padding?: readonly [number, number, number, number];
  /**
   * Draw the agents this conversation started on a rail beside it (`AgentRail.tsx`): a lane each, to the
   * right for one it waited for, to the left for one that ran in the background. Off, an agent is its
   * call's row and the doorway under it.
   */
  agentRail?: boolean | undefined;
  /** This conversation is an agent's, opened beside its lane: its trunk is that lane, in this colour. */
  lane?: string | undefined;
  /** That lane is lit under the pointer in the conversation this one is nested in. */
  laneLit?: boolean | undefined;
  /**
   * An agent's own page (`AgentPage`): drawn from its end — its last blocks, and a "Load earlier" mark
   * over them that draws more above as it comes near the view (`chat/earlier.ts`). Laid out side by side
   * with a background agent (⧉), the whole of it is drawn.
   */
  deferFar?: boolean | undefined;
  /**
   * The thread holds only its end (`SessionView.first`): more of it above, asked for when everything
   * held is drawn and the reader comes up to its top. Absent where it is held whole.
   */
  onEarlier?: (() => void) | undefined;
}): JSX.Element {
  // With no pointer that hovers, the message whose rail a press opened (its block), and the message the
  // touch now landing is on: a touch anywhere else in the window puts the rail away. The shell's root
  // hears a touch after the message under it has (a touch bubbles).
  const hovers = useCanHover();
  const [railAt, setRailAt] = useState<number | null>(null);
  const touched = useRef<number | null>(null);
  const pressed = !hovers && rails;
  const open = useRef(railAt);
  open.current = railAt;
  // Heard for every touch, not only while a rail is open: the touch that OPENS a rail has to be
  // forgotten too, or the next one elsewhere would be taken for a touch on the message.
  useEffect(() => {
    if (!pressed) return undefined;
    return onTouchElsewhere(() => {
      if (open.current !== null && touched.current !== open.current) setRailAt(null);
      touched.current = null;
    });
  }, [pressed]);
  // Each worked out once for the entries, not on every draw: a thread drawn a step a frame is drawn again
  // each frame, and these walk the whole conversation (2026-12-01).
  const shown = useMemo(() => (narrated === true ? entries.filter((entry) => entry.kind !== "writing") : entries), [entries, narrated]);
  // The rail, where it is asked for: measured over the column, its rows drawn by `AgentLaneRow`.
  const railChains = session !== null && session !== undefined ? session.sidechains : undefined;
  const railSidechainOf = useMemo(
    () => (railChains !== undefined || live?.sidechains !== undefined ? (call: string) => sidechainEntriesOf(session ?? null, call, live?.sidechains?.[call], live?.sidechains) : undefined),
    [session, railChains, live],
  );
  const streaming = useMemo(() => new Set(Object.keys(live?.sidechains ?? {})), [live]);
  const railWorking = writingOf(working, session);
  const nestedLane = useCallback(
    (inner: TranscriptEntry[], innerWorking: boolean, hue: string, lit: boolean) => (
      <Transcript session={session} entries={inner} live={live} working={innerWorking} onOpenSidechain={onOpenSidechain} artifacts={artifacts} agentRail lane={hue} laneLit={lit} />
    ),
    [session, live, onOpenSidechain, artifacts],
  );
  const flatPage = useContext(FlatPageContext);
  const frame = useRailFrame({
    entries: agentRail || lane !== undefined ? shown : NO_ENTRIES,
    working: railWorking,
    streaming,
    sidechainOf: railSidechainOf,
    onOpenSidechain,
    lane,
    laneLit,
    artifacts,
    nested: nestedLane,
    ...(deferFar && flatPage !== null ? { flat: flatPage.content } : {}),
  });
  // A view opened from a publish's card goes on to a later publish in the same run, as the card does
  // (`publishSuccessorsOf`): told whenever a publish lands that replaces another.
  const successors = useMemo(() => publishSuccessorsOf(shown), [shown]);
  // Drawn from its end (`deferFar`): where the drawing starts, on this page.
  const earlier = useContext(EarlierContext);
  // What asks the person at its call's row — a gate, an approval — is drawn however far above it is.
  const gateAt = useContext(CallGateContext);
  const ask = useContext(ApprovalAskContext);
  const [start, setStart] = useState<Start | null>(null);
  // How far up it is drawn so far, a step a frame toward `start` (`chat/earlier.ts`): null, just opened.
  const [reached, setReached] = useState<Start | null>(null);
  // The mark the page keeps in place as blocks are drawn above (`Earlier.keep`): in the block it was
  // pinned to when more was last loaded, else the first drawn.
  const anchor = useRef<unknown>(null);
  const [anchorAt, setAnchorAt] = useState<number | null>(null);
  // What was drawn last, for a part of the thread arriving above it (`SessionView.first` moving up).
  const drawnWas = useRef<{ first: number; blocks: number; from: number; at: number } | null>(null);
  const followed = [...successors].map(([call, ref]) => `${call}>${String(ref.version)}`).join(" ");
  useEffect(() => followPublishes(successors), [followed]); // eslint-disable-line react-hooks/exhaustive-deps
  // The blocks, each the same object while what it holds is (`useSteadyBlocks`), and what they are drawn
  // with, the same while it means the same: a block drawn already is not drawn again when more are drawn
  // above it, or when the one at the end grows (`BlockRow`'s `memo`).
  const blocks = useSteadyBlocks(useMemo(() => blocksOf(shown), [shown]));
  // Across the whole conversation, not per block: the agent's words between two publishes end a block.
  const replaced = useSteady(useMemo(() => replacedPublishes(shown), [shown]), sameMembers);
  const blockStarts = useMemo(() => blocks.map(startOfBlock), [blocks]);
  // On a page whose sheet is drawn in slices (`FlatPaper`): each block is one, a child of the page.
  // (Only the page's own thread: one nested in a block, an agent's, is drawn inside that block.)
  const onPage = flatPage !== null && deferFar;
  const sheetHead = useContext(SheetHeadContext);
  const approvalAt = useMemo(() => approvalAtOf(shown, ask?.pending.requestId), [shown, ask?.pending.requestId]);
  const held = useMemo(() => (deferFar && earlier !== null ? heldFrom(blocks, approvalAt, gateAt, doomedFrom) : Infinity), [deferFar, earlier, blocks, approvalAt, gateAt, doomedFrom]);
  const callsHere = useMemo<CallSurface | undefined>(() => (replaced.size > 0 ? { ...calls, replaced } : calls), [calls, replaced]);
  if (shown.length === 0) {
    const none = <Empty>{empty ?? session?.empty ?? "Nothing has been said here yet."}</Empty>;
    return onPage ? <Slice>{none}</Slice> : none;
  }
  const sidechainOf = railSidechainOf;
  // Whether anything here may be called live is `stillRunning.ts`'s to say, and only of the last block.
  const writing = writingOf(working, session);
  // What an armed cut takes, counted once: the messages at or past the turn, replies included.
  const doomedCount = doomedFrom === undefined ? 0 : shown.filter((entry) => entry.kind === "message" && entry.turn !== undefined && entry.turn >= doomedFrom).length;
  let doomed = false;
  // The context readings as the conversation goes: the last one seen, and whether a compaction was
  // drawn since — a reading that DROPS with none between gets a line of its own anyway.
  let lastContext: ContextReading | undefined;
  let compactedSince = false;
  // A background agent laid out side by side (⧉): the conversation from its start to where its lane
  // ends drawn by time beside it, in place of those rows.
  const together = frame.on && frame.ctx.sideBySide !== null ? frame.ctx.rail.lanes.find((one) => one.key === frame.ctx.sideBySide && one.column > 0) : undefined;
  // The first block drawn: from the end on an agent's page, less what was loaded above, and down from a
  // moment the page was sent to.
  const windowed = deferFar && earlier !== null && together === undefined;
  // Drawn flat on the page: each block a slice of its sheet, a child of the page's content, which the
  // scroll view keeps in place by (`maintainVisibleContentPosition`). With the agents' rail, the column
  // its lanes are drawn over stays one, in one slice, kept in place as before (`Earlier.keep`).
  const flat = onPage && windowed;
  // Each slice's room on the left: the column's, or with the rail its gutter, as the column had.
  const sliceLeft = frame.on ? frame.gutter + 6 : padding[3];
  const starts = windowed ? blockStarts : NO_STARTS;
  let from = 0;
  const page = earlier?.page ?? "";
  const heldFirst = session?.first ?? 0;
  const was = drawnWas.current;
  // A part of the thread arrived above what is drawn: everything it brought is above, so what was drawn
  // is as many blocks further down as it added — found by counting, not by time, which a conversation
  // with many blocks of no time of their own (a run's provider events) lost: it moved the drawing thirty
  // blocks down and the reader's place went with them (2026-12-01). One block higher, in case the top one
  // joined the part's last; the page's anchor moves with its block.
  const added = windowed && was !== null && heldFirst < was.first && blocks.length > was.blocks ? blocks.length - was.blocks : 0;
  let at: number;
  if (added > 0 && was !== null) {
    from = Math.min(Math.max(0, was.from + added - 1), held);
    at = Math.max(from, was.at + added - 1);
    setStart(startAt(starts, from, page));
    setReached(startAt(starts, at, page));
    if (anchorAt !== null) setAnchorAt(anchorAt + added);
  } else {
    if (windowed) {
      const here = start !== null && start.page === earlier.page ? start : opening(starts, earlier.page);
      if (here !== start) setStart(here);
      from = Math.min(firstDrawn(starts, here, earlier.revealAt), held);
    }
    // The first block drawn now: `from`, or a step short of it while the drawing climbs to it.
    at = windowed ? steppedFrom(starts, from, reached !== null && reached.page === earlier.page ? reached : null) : from;
  }
  drawnWas.current = windowed ? { first: heldFirst, blocks: blocks.length, from, at } : null;
  const step = (): void => setReached(startAt(starts, Math.max(from, at - STEP), page));
  // The first entry drawn, for the rail: a lane started above it is drawn from the top (`AgentRail.tsx`).
  let drawnFrom = 0;
  for (let i = 0; i < at; i++) {
    const block = blocks[i]!;
    drawnFrom += block.kind === "work" ? block.entries.length : 1;
  }
  const anchorIndex = windowed ? (anchorAt !== null && anchorAt >= at && anchorAt < blocks.length ? anchorAt : at) : -1;
  // Above everything held, more of the thread to be asked for: the mark stays over the top.
  const fetchable = windowed && onEarlier !== undefined && (session?.first ?? 0) > 0;
  const more = (): void => {
    if (earlier === null || (from === 0 && !fetchable)) return;
    // Drawn flat, a phone's or this window's scroll view keeps the place itself; a browser does too.
    if (!flat || isWeb) earlier.keep(anchor.current);
    setAnchorAt(anchorIndex);
    // Asked of the conversation: what lands goes above, and where the drawing starts is found again by
    // its time — the next mark coming near draws from there.
    if (from === 0) onEarlier?.();
    else setStart(earlierThan(starts, from, earlier.page));
  };
  // The blocks of a stretch of the conversation, numbered from `offset` of `total`, its first entry `entry`.
  const marks = frame.on && frame.ctx.rail.columns > 0;
  // The room right of the trunk for the lanes running past entries `from` to `to`: the gutter is as wide
  // as the lanes beside each block, so a stretch after the outer lanes ended is drawn back in.
  const indentOver = (from: number, to: number): number => (marks ? frame.indent(from, to) : 0);
  const drawBlocks = (list: typeof blocks, offset: number, total: number, entry: number): ReactNode[] => {
    let next = entry;
    return list.map((block, j) => {
      const i = offset + j;
      const first = next;
      next += block.kind === "work" ? block.entries.length : 1;
      const indent = indentOver(first, next - 1);
        // Once a doomed message has gone by, everything under it goes too.
        const crossed = !doomed && doomedFrom !== undefined && block.kind === "message" && block.turn !== undefined && block.turn >= doomedFrom;
        if (crossed) doomed = true;
        // Above what is drawn: only what the blocks under it read of it (the last context reading).
        if (i < at) {
          if (block.kind === "compaction") compactedSince = true;
          else if (block.kind === "message" && block.context !== undefined) {
            lastContext = block.context;
            compactedSince = false;
          }
          return null;
        }
        const shared = {
          block,
          index: i,
          cut: crossed ? doomedCount : 0,
          doomed,
          // The pause before it, by the moments either side (the gap itself is made anew each time).
          after: endOfBlock(list[j - 1]),
          register: marks ? frame.ctx.register : undefined,
          slice: flat ? sliceLeft : undefined,
          indent,
          // Its own slot, so it stays the same view while blocks are drawn above it.
          anchor: i === anchorIndex ? anchor : undefined,
        };
        if (block.kind === "work") {
          return <BlockRow key={i} {...shared} open={openBlockOf(writing, i, total)} sidechainOf={sidechainOf} onOpenSidechain={onOpenSidechain} artifacts={artifacts} narrated={narrated} calls={callsHere} />;
        }
        if (block.kind === "compaction") {
          const window = lastContext?.window;
          compactedSince = true;
          return <BlockRow key={i} {...shared} window={window} />;
        }
        if (block.kind === "message") {
          const prior = lastContext;
          const context = block.context;
          // A reading far below the one before, with no compaction drawn between.
          const dropped = context !== undefined && prior !== undefined && !compactedSince && contextDropped(prior.used, context.used);
          if (context !== undefined) {
            lastContext = context;
            compactedSince = false;
          }
          return (
            <BlockRow
              key={i}
              {...shared}
              workflow={session?.stateId}
              rails={rails}
              onEdit={onEdit}
              scope={scope}
              pressed={pressed}
              held={railAt === i}
              setRailAt={setRailAt}
              touched={touched}
              contextBefore={context !== undefined ? prior : undefined}
              dropped={dropped ? prior : undefined}
            />
          );
        }
        const fade = doomed ? { opacity: 0.38 } : {};
        const Row = flat ? Slice : View;
        return (
          <Row key={i} minWidth={0} marginTop={RAIL_AIR} marginBottom={RAIL_AIR} paddingLeft={(flat ? sliceLeft : 0) + indent} {...fade}>
            {/* Markdown as it arrives, drawn as the answer it becomes will be (`Message`): the same
                document and the same room for the rail under it, so nothing moves when the turn ends.
                `streaming` keeps half-written marks and half a fenced block from showing, and draws
                again only the block still being written (`markdownStream.ts`). */}
            <Markdown text={block.text} streaming scale={12.5 / 12.5} lineHeight={1.65} trimEnd padding={[2, 2, 2, 2]} />
            <RailRoom>
              {writing ? (
                <>
                  <Pulse color="dim" />
                  <Txt spec={{ voice: "app", scale: 11 / 12.5, color: "dim" }}>writing…</Txt>
                </>
              ) : null}
            </RailRoom>
          </Row>
        );
    });
  };
  const drawn: ReactNode = ((): ReactNode => {
    if (together === undefined) return drawBlocks(blocks, 0, blocks.length, 0);
    const to = together.cross ?? together.back ?? shown.length;
    const first = blocksOf(shown.slice(0, together.fork + 1));
    const middle = shown.slice(together.fork + 1, to);
    const last = blocksOf(shown.slice(to));
    const total = first.length + 1 + last.length;
    return (
      <>
        {drawBlocks(first, 0, total, 0)}
        <View key="together" minWidth={0} paddingLeft={indentOver(together.fork + 1, to - 1)}>
          <TimeBand
            lane={together}
            ctx={frame.ctx}
            here={middle}
            draw={(inner) => <Transcript session={session} entries={inner} live={live} working={false} artifacts={artifacts} onOpenSidechain={onOpenSidechain} padding={[4, 10, 6, 10]} agentRail />}
          />
        </View>
        {drawBlocks(last, first.length + 1, total, to)}
      </>
    );
  })();
  // The slices the blocks draw, drawn flat: one each, as many as are drawn.
  const drawnSlices = Array.isArray(drawn) ? drawn.filter((one) => one !== null && one !== undefined && one !== false).length : 0;
  // Keyed by where the drawing starts: each mark says once that it came near — not before the drawing
  // is up to it.
  const mark =
    at > 0 || fetchable ? (
      at === from ? (
        <Near key={from} onNear={more}>
          <LoadEarlier onPress={more} />
        </Near>
      ) : (
        <LoadEarlier onPress={more} />
      )
    ) : null;
  const steps = (
    <>
      {/* Climbing to where it is asked to start: the next block, after this frame. */}
      {at > from ? <Step key={at} onStep={step} /> : null}
      {windowed ? <Placed drawn={`${at}:${blocks.length}`} placed={earlier.placed} page={page} at={at} from={from} blocks={blocks.length} /> : null}
    </>
  );
  // The slices above the blocks: the rail's mark, and the "Load earlier" mark.
  const heads = (frame.on ? 1 : 0) + (mark !== null ? 1 : 0);
  if (flat) {
    // On the page: no column, each block a slice of the sheet (the sheet's own edges are its top and
    // bottom room), and the mark one of its own — after which the blocks begin (`Earlier.head`).
    return (
      <RailProvider ctx={frame.ctx}>
        <Head index={sheetHead.head + heads} first={anchor} slices={heads + drawnSlices + (frame.on ? 1 : 0)} sheet={sheetHead} earlier={earlier} />
        {steps}
        {/* With the rail: a mark where its column would stand, which its lanes are drawn from; its trunk,
            down every slice of the thread. */}
        <SliceTrunkContext.Provider value={frame.trunk}>
          {/* Each slice tells the rail when it moves or changes size: its lanes are measured again. */}
          <SliceLayoutContext.Provider value={frame.on ? frame.moved : null}>
            {frame.on ? (
              <Slice inset={false}>
                <View height={0} {...frame.columnProps} />
              </Slice>
            ) : null}
            {mark !== null ? <Slice paddingLeft={sliceLeft + indentOver(drawnFrom, drawnFrom)}>{mark}</Slice> : null}
            {drawn}
          </SliceLayoutContext.Provider>
        </SliceTrunkContext.Provider>
        {frame.overlay(drawnFrom)}
      </RailProvider>
    );
  }
  const column = (
    <View flexDirection="column" width="100%" paddingTop={padding[0]} paddingRight={padding[1]} paddingBottom={padding[2]} paddingLeft={frame.on ? frame.gutter + 6 : padding[3]} minWidth={0} {...frame.columnProps}>
      <RailProvider ctx={frame.ctx}>
        {steps}
        {mark !== null ? <View paddingLeft={indentOver(drawnFrom, drawnFrom)}>{mark}</View> : null}
        {drawn}
      </RailProvider>
      {frame.overlay(drawnFrom)}
    </View>
  );
  // On a page's sheet drawn in slices, a column (the rail's) is one slice.
  return onPage ? <Slice inset={false}>{column}</Slice> : column;
}

const NO_ENTRIES: TranscriptEntry[] = [];

type Block = ReturnType<typeof blocksOf>[number];

/**
 * One block of the thread, with what it is drawn with, as plain values the thread works out as it
 * goes (the cut, the context reading before it): drawn again only when one of them changes (`memo`).
 * Drawing more above (`chat/earlier.ts`) and the last block growing leave the rest as they were — each
 * load had drawn every block again, 436 messages to draw 60 more (2026-12-01).
 */
interface BlockRowProps {
  block: Block;
  index: number;
  /** A slice of the page's sheet (`Slice`), the thread drawn flat on it: its room on the left. */
  slice?: number | undefined;
  /** Its room right of the trunk for the agents' lanes running past it (`useRailFrame`'s `indent`). */
  indent: number;
  /** The armed cut begins here: how many messages it takes; 0 where it does not. */
  cut: number;
  doomed: boolean;
  /** When the block before it ended: the pause between is marked (`GapMark`). */
  after: number | undefined;
  /** The rail's marker for where the block starts, when the rail has lanes down the gutter. */
  register: ReturnType<typeof useRailFrame>["ctx"]["register"] | undefined;
  /** The page's anchor (`Earlier.keep`), when it is this block's. */
  anchor: MutableRefObject<unknown> | undefined;
  // A stretch of work.
  open?: boolean;
  sidechainOf?: ((call: string) => TranscriptEntry[]) | undefined;
  onOpenSidechain?: ((call: string, name: string) => void) | undefined;
  artifacts?: ArtifactSurface | undefined;
  narrated?: boolean | undefined;
  calls?: CallSurface | undefined;
  // A compaction: the window the last reading named.
  window?: number | null | undefined;
  // A message.
  workflow?: string | undefined;
  rails?: boolean;
  onEdit?: EditMessage | undefined;
  scope?: string | undefined;
  pressed?: boolean;
  held?: boolean;
  setRailAt?: Dispatch<SetStateAction<number | null>>;
  touched?: MutableRefObject<number | null>;
  contextBefore?: ContextReading | undefined;
  /** The reading before, when this message's reading dropped far below it with no compaction between. */
  dropped?: ContextReading | undefined;
}

/** On a page's sheet drawn in slices (`FlatPaper`), each block is one: a child of the page itself. */
const BlockRow = memo(function BlockRow(p: BlockRowProps): JSX.Element | null {
  const row = blockRowOf(p);
  if (row === null) return null;
  if (p.slice !== undefined) return <Slice paddingLeft={p.slice + p.indent}>{row}</Slice>;
  // In the column: always a box of its own, so the row is not drawn anew when the lanes beside it change.
  return (
    <View minWidth={0} paddingLeft={p.indent}>
      {row}
    </View>
  );
});

function blockRowOf(p: BlockRowProps): JSX.Element | null {
  const { block, index: i } = p;
  const cutLine = p.cut > 0 ? <CutLine count={p.cut} /> : null;
  // When the block happened: what a step picked in the Steps index is found by (`stepBlockOf`).
  const span = spanOf(block);
  const gap = gapBetween(p.after, startOfBlock(block));
  const before = (
    <>
      {p.anchor !== undefined ? <View ref={p.anchor as never} height={0} collapsable={false} /> : null}
      {p.register !== undefined ? <View ref={p.register(`block:${i}`, { at: startOfBlock(block) ?? 0 }) as never} height={0} /> : null}
      {gap === undefined ? null : <GapMark gap={gap} />}
    </>
  );
  if (block.kind === "work") {
    return (
      <>
        {before}
        {cutLine}
        <Virtual>
          <MarkedBlock span={span} minWidth={0} {...(p.doomed ? { opacity: 0.38 } : {})}>
            <WorkBlockView entries={block.entries} working={p.open === true} sidechainOf={p.sidechainOf} onOpenSidechain={p.onOpenSidechain} artifacts={p.artifacts} narrated={p.narrated} calls={p.calls} />
          </MarkedBlock>
        </Virtual>
      </>
    );
  }
  if (block.kind === "compaction") {
    return (
      <>
        {before}
        {cutLine}
        <CompactionLine trigger={block.trigger} before={block.before} after={block.after} durationMs={block.durationMs} window={p.window} />
      </>
    );
  }
  if (block.kind !== "message") return null;
  const { setRailAt, touched } = p;
  const press = p.pressed === true && setRailAt !== undefined && touched !== undefined ? { held: p.held === true, toggle: () => setRailAt((was) => (was === i ? null : i)), touch: () => void (touched.current = i) } : undefined;
  const context = block.context;
  return (
    <>
      {before}
      {cutLine}
      {p.dropped !== undefined && context !== undefined ? <CompactionLine derived before={p.dropped.used} after={context.used} window={context.window ?? p.dropped.window} /> : null}
      {block.role === "user" && block.turn !== undefined ? <MoveAt turn={block.turn} /> : null}
      <Virtual>
        <MarkedBlock span={span} minWidth={0} {...(block.role === "user" ? { alignSelf: "flex-end", maxWidth: "78%" } : {})}>
          <Message
            entry={block}
            {...(p.workflow !== undefined ? { workflow: p.workflow } : {})}
            {...(p.rails === true ? { rails: { onEdit: p.onEdit, scope: p.scope, ...(press !== undefined ? { press } : {}) } } : {})}
            {...(p.contextBefore !== undefined ? { contextBefore: p.contextBefore } : {})}
            doomed={p.doomed}
          />
        </MarkedBlock>
      </Virtual>
    </>
  );
}

/** `value`, or the one before it while the two are the same (`same`): what a `memo` below compares by identity. */
function useSteady<T>(value: T, same: (a: T, b: T) => boolean): T {
  const kept = useRef(value);
  if (kept.current !== value && !same(kept.current, value)) kept.current = value;
  return kept.current;
}

const sameMembers = <T,>(a: ReadonlySet<T>, b: ReadonlySet<T>): boolean => a.size === b.size && [...a].every((one) => b.has(one));

/**
 * The thread's blocks, a stretch of work the same object as before while it holds the same entries:
 * `blocksOf` makes every stretch anew, and a message is its own entry already.
 */
function useSteadyBlocks(blocks: Block[]): Block[] {
  const was = useRef<Block[]>([]);
  const given = useRef<Block[] | null>(null);
  if (given.current === blocks) return was.current;
  given.current = blocks;
  const steady = blocks.map((block, i) => {
    const old = was.current[i];
    if (old === undefined || old.kind !== "work" || block.kind !== "work" || old.entries.length !== block.entries.length) return block;
    return old.entries.every((entry, k) => entry === block.entries[k]) ? old : block;
  });
  was.current = steady;
  return steady;
}

/**
 * Where the blocks begin among the page's content children, told to the page as it changes, with the mark
 * in the first block drawn (`Earlier.head`); and how many slices it draws, told to its sheet.
 */
function Head({ index, first, slices, sheet, earlier }: { index: number; first: { current: unknown }; slices: number; sheet: { count: (slices: number) => void }; earlier: Earlier }): null {
  const id = useId();
  useLayoutEffect(() => earlier.head(id, index, first), [earlier, id, index, first]);
  useLayoutEffect(() => () => earlier.drop(id), [earlier, id]);
  useLayoutEffect(() => sheet.count(slices), [sheet, slices]);
  return null;
}

/** What the page does as soon as more is drawn, in the same commit (`Earlier.placed`). */
function Placed({ drawn, placed, page, at, from, blocks }: { drawn: string; placed: () => void; page: string; at: number; from: number; blocks: number }): null {
  useLayoutEffect(placed, [drawn]); // eslint-disable-line react-hooks/exhaustive-deps
  // For a benchmark (`marks.ts`): the thread drew down from block `at` of `blocks`, climbing to `from`.
  useLayoutEffect(() => mark("thread:drawn", () => ({ page, at, from, blocks })), [drawn, page]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** One step of a thread drawn up to where it starts (`chat/earlier.ts`): `onStep` on the next frame. */
function Step({ onStep }: { onStep: () => void }): null {
  const latest = useRef(onStep);
  latest.current = onStep;
  useEffect(() => {
    const frame = requestAnimationFrame(() => latest.current());
    return () => cancelAnimationFrame(frame);
  }, []);
  return null;
}

const NO_STARTS: (number | undefined)[] = [];

/** The entry of the call a pending approval asks at (`approve_tool_call`), or -1. */
const approvalAtOf = (shown: readonly TranscriptEntry[], requestId: string | undefined): number => (requestId === undefined ? -1 : approvalCallIndex(shown, requestId));

/**
 * The first block a thread drawn from its end must draw, wherever it would start: the one holding a
 * call that asks the person something at its row — a gate (`CallGateContext`), the approval's call
 * (`approvalAt`) — and the one an armed cut begins at, whose line says what it takes. Each is drawn
 * only there (a gate whose call the conversation holds is not drawn under the page), so above what is
 * drawn it would be nowhere. `Infinity` when nothing is held.
 */
function heldFrom(blocks: readonly ReturnType<typeof blocksOf>[number][], approvalAt: number, gateAt: ((callId: string) => ReactNode | undefined) | undefined, doomedFrom: number | undefined): number {
  let entry = 0;
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]!;
    if (block.kind === "work") {
      for (const one of block.entries) {
        if (entry === approvalAt || (gateAt !== undefined && one.kind === "tool" && one.callId !== undefined && gateAt(one.callId) !== undefined)) return i;
        entry++;
      }
      continue;
    }
    if (entry === approvalAt) return i;
    if (doomedFrom !== undefined && block.kind === "message" && block.turn !== undefined && block.turn >= doomedFrom) return i;
    entry++;
  }
  return Infinity;
}

/**
 * The mark over a thread drawn from its end (`chat/earlier.ts`): coming near the view draws more above,
 * and it is a button for when that is not seen. Centred, 10 under; a pill, padding 4 12, app 11/12.5
 * --dim; hovered, --text on --panel-2.
 */
function LoadEarlier({ onPress }: { onPress: () => void }): JSX.Element {
  const t = useTokens();
  return (
    <View flexDirection="row" justifyContent="center" marginBottom={10} minWidth={0}>
      <Press onPress={onPress} fill={false} label="Load earlier" box={({ hovered }) => ({ paddingVertical: 4, paddingHorizontal: 12, borderRadius: 999, ...(hovered ? { backgroundColor: t.v("panel-2") } : {}) })}>
        {({ hovered }) => <Txt spec={{ voice: "app", scale: 11 / 12.5, color: hovered ? "text" : "dim" }}>Load earlier</Txt>}
      </Press>
    </View>
  );
}

/** A block's first and last moments; none for a block with no time. */
function spanOf(block: Parameters<typeof startOfBlock>[0]): { from: number; to: number } | undefined {
  const from = startOfBlock(block);
  return from === undefined ? undefined : { from, to: endOfBlock(block) ?? from };
}

/** A sub-transcript, for a subagent's conversation under its call — its own doorways walk on. */
const Inner: TranscriptOf = ({ entries, working, onOpenSidechain, artifacts }) => <Transcript session={null} entries={entries} working={working} onOpenSidechain={onOpenSidechain} artifacts={artifacts} />;

/**
 * The counted line over what an armed rewind would delete — a dashed rule each side of the words
 * (--bad 60% into --line), 6 above and 2 under, app 10.5/12.5 in --bad, lower case, 0.02em.
 */
function CutLine({ count }: { count: number }): JSX.Element {
  const t = useTokens();
  const rule = <View flex={1} {...(edge(t, { top: 1 }, t.mix(t.v("bad"), 60, t.v("line")), "dashed") as object)} />;
  return (
    <View flexDirection="row" alignItems="center" gap={10} marginTop={6} marginBottom={2} role="note">
      {rule}
      <Txt spec={{ voice: "app", scale: 10.5 / 12.5, color: "bad", ls: 0.02 }} numberOfLines={1}>
        {`${count} message${count === 1 ? "" : "s"} below this line will be deleted`.toLowerCase()}
      </Txt>
      {rule}
    </View>
  );
}

/**
 * `WorkBlockView`: a stretch of work between two messages — one line is its own row, more are
 * summarised (phases, chips and the latest rows).
 */
function WorkBlockView({
  entries,
  working,
  sidechainOf,
  onOpenSidechain,
  artifacts,
  narrated,
  calls,
}: {
  entries: WorkEntry[];
  working: boolean;
  sidechainOf?: ((call: string) => TranscriptEntry[]) | undefined;
  onOpenSidechain?: ((call: string, name: string) => void) | undefined;
  artifacts?: ArtifactSurface | undefined;
  narrated?: boolean | undefined;
  calls?: CallSurface | undefined;
}): JSX.Element | null {
  const look = useContext(WorkLookContext);
  // A call whose process still runs (decision 0032, "The view") keeps its row and card out of the summary.
  const liveCalls = useLiveProcessCalls(artifacts?.taskId ?? undefined, artifacts?.project ?? undefined);
  // On a rail, an agent's start, its crossover and its return are its lane's rows (`AgentRail.tsx`).
  const marks = useLaneMarks();
  const callGate = useContext(CallGateContext);
  // A UI function's call (decision 0035) is kept out of the fold too: what it drew is the point of it.
  const drawsUi = useDrawsUi(artifacts);
  const rowOf = (index: number): ReactNode => {
    const entry = entries[index]!;
    const mark = marks?.get(entry);
    if (mark !== undefined) return <AgentLaneRow entry={entry} mark={mark} />;
    // An approval's row opens to what was asked: the input is its call's, beside it (`settledApprovalOf`).
    const about = isApprovalCall(entry) ? entries[askedCallOf(entries, index)] : undefined;
    return <Work entry={entry} {...(about?.kind === "tool" && about !== entry ? { about } : {})} open={working} sidechainOf={sidechainOf} onOpenSidechain={onOpenSidechain} artifacts={artifacts} narrated={narrated} calls={calls} transcript={Inner} />;
  };
  const marked = marks !== undefined && entries.some((entry) => marks.has(entry));
  // A stretch of nothing but rate limits and notes did no work: hidden, it is not drawn at all.
  if (!marked && !entries.some((entry) => entry.kind === "event" && entry.notice !== undefined) && (look.notes === "hide-blocks" || look.notes === "hide") && isIdle(entries, entries.map((_, i) => i))) return null;
  // One line has nothing to summarise.
  if (entries.length === 1) return <WorkColumn>{rowOf(0)}</WorkColumn>;
  // A call that asks the person — a program's, or an agent's tool mid-call — keeps its row, and the
  // question under it, out of the fold.
  const asking = (entry: WorkEntry): boolean => entry.kind === "tool" && ((entry.callId !== undefined && callGate?.(entry.callId) !== undefined) || drawsUi(entry));
  const kept = entries.flatMap((entry, index) => (keptUnderSummary(entry, calls, liveCalls) || marks?.has(entry) === true || asking(entry) ? [index] : []));
  return <WorkSummary entries={entries} working={working} kept={kept} rowOf={rowOf} clock={clockOf} />;
}

/** The line before a message whose @ moved the conversation (decision 0041 §6), across the page. */
function MoveAt({ turn }: { turn: number }): JSX.Element | null {
  const move = useContext(MessageNamesContext)?.moves.get(turn);
  return move === undefined ? null : <MoveSeam move={move} />;
}

/**
 * `Message`: something that was said — an instruction as a bubble on the right, an answer as a
 * document, anything else as an aside with a rule down its left. Its reading is `viewsFor`'s first
 * when nobody has picked another.
 */
function Message({
  entry,
  workflow,
  rails,
  doomed = false,
  contextBefore,
}: {
  entry: MessageEntry;
  /** The reading on the answer before this one (the rail's context badge measures from it). */
  contextBefore?: ContextReading | undefined;
  workflow?: string | undefined;
  /**
   * The rail's controls, where the host draws them (`MessageRail.tsx`). `press`: there is no pointer
   * that hovers, so the message is pressed for them — whether its rail is the open one, the press that
   * opens or closes it, and the touch that says a touch landed on this message.
   */
  rails?: { onEdit: EditMessage | undefined; scope: string | undefined; press?: { held: boolean; toggle: () => void; touch: () => void } | undefined } | undefined;
  /** Past an armed cut: faded, the bubble on --panel-2 with a --line edge. */
  doomed?: boolean;
}): JSX.Element {
  const t = useTokens();
  const said = entry.text !== undefined && entry.text.length > 0;
  // What the app told the model of the workflows this conversation started is not the person's words.
  const told = entry.role === "user" && entry.by === undefined && entry.text !== undefined ? withoutNamedRuns(entry.text) : undefined;
  const whole = entry.output !== undefined ? entry.output.value : (told?.said ?? entry.text ?? "");
  // A picture is said in words, which a model reads; here it is drawn, under what else was said.
  const { text: words, pictures } = useMemo(() => (typeof whole === "string" ? splitPictures(whole) : { text: "", pictures: [] }), [whole]);
  const value = pictures.length > 0 ? words : whole;
  // A reading somebody picked on the rail, and a type somebody asserted — the rail's; absent, the
  // first reading of what JaiRA detected.
  const [picked, setPicked] = useState<ViewId | null>(null);
  const types = useMessageTypes();
  const [local, setLocal] = useState<string | null | undefined>(undefined);
  const msgKey = rails?.scope !== undefined && entry.turn !== undefined ? typeKeyOf(rails.scope, entry.turn) : undefined;
  const convKey = rails?.scope !== undefined ? typeKeyOf(rails.scope) : undefined;
  const forConversation = convKey === undefined ? undefined : types?.get(convKey);
  const own = local === undefined ? (msgKey === undefined ? undefined : types?.get(msgKey)) : (local ?? undefined);
  const override = rails !== undefined ? (own ?? forConversation) : undefined;
  const reading = messageReadingOf(entry, value, override, picked);
  const view = reading.view;
  const [hovered, hover] = useHover();
  // In a note row the rail stands in the row's own line, so the gap is margins as it was.
  const inNote = useContext(InNoteContext);
  const air = (above: number, below: number): { marginTop: number; marginBottom: number } => (inNote ? { marginTop: above, marginBottom: below } : { marginTop: RAIL_AIR, marginBottom: RAIL_AIR });
  const held = rails?.press?.held === true;
  const called = useContext(MessageNamesContext);
  const parts = entry.role === "user" && entry.by === undefined && called !== null && typeof value === "string" && value.length < 4000 ? saidParts(value, called.names, entry.turn !== undefined ? called.moves.get(entry.turn) : undefined) : undefined;
  const written =
    pictures.length > 0 && words === "" ? null : view === "markdown" && typeof value === "string" ? (
      <Markdown text={value} scale={12.5 / 12.5} lineHeight={1.65} trimEnd padding={[2, 2, inNote ? 12 : 2, 2]} />
    ) : view === "text" && parts?.some((part) => part.name) === true ? (
      <Txt spec={{ voice: "app", scale: 13 / 12.5, lineHeight: 1.6, color: "text" }} whiteSpace="pre-wrap" {...({ overflowWrap: "anywhere" } as object)} {...(Platform.OS === "web" ? { lineHeight: "1.6" } : {})} {...SELECTABLE}>
        {parts.map((part, i) =>
          part.name ? (
            <Txt key={i} spec={{ voice: "data", scale: 12 / 12.5, lineHeight: (1.6 * 13) / 12, color: "accent" }} backgroundColor={t.mix(t.v("accent"), 11, "transparent") as never} borderRadius={4}>
              {part.text}
            </Txt>
          ) : (
            part.text
          ),
        )}
      </Txt>
    ) : view === "text" && typeof value === "string" ? (
      // The line height as a factor (unitless) on web: Blink multiplies it out in float and floors to
      // its layout unit, so five lines of 13 × 1.6 are 103.98 tall, not 104.
      <LongText text={value} spec={{ voice: "app", scale: 13 / 12.5, lineHeight: 1.6, color: entry.role === "user" || entry.role === "assistant" ? "text" : "dim" }} whiteSpace="pre-wrap" {...({ overflowWrap: "anywhere" } as object)} {...(Platform.OS === "web" ? { lineHeight: "1.6" } : {})} />
    ) : (
      <ValueView value={value} hint={reading.hint} view={view} chrome={false} />
    );
  const body =
    pictures.length === 0 ? (
      written
    ) : (
      <View flexDirection="column" gap={words === "" ? 0 : 6} minWidth={0}>
        {written}
        <SaidPictures pictures={pictures} turn={entry.turn} mine={entry.role === "user"} />
      </View>
    );
  // The rail's room, which is the gap to the next message: invisible at rest. A row of 21px controls. With the host's controls it
  // shows under the pointer, or — with no pointer that hovers — once the message is pressed.
  const rail =
    rails === undefined ? (
      <RailRoom />
    ) : (
      <MessageRail
        entry={entry}
        value={whole}
        reading={reading}
        onPick={setPicked}
        picked={picked !== null}
        shown={hovered || held}
        onEdit={rails.onEdit}
        contextBefore={contextBefore}
        types={{
          own,
          override,
          conversation: convKey !== undefined,
          assert: (next, everywhere = false) => {
            if (everywhere) {
              if (convKey !== undefined) types?.set(convKey, next);
              if (msgKey !== undefined) types?.set(msgKey, undefined);
              setLocal(undefined);
              return;
            }
            setLocal(next);
            if (msgKey !== undefined) types?.set(msgKey, next);
          },
          clear: () => {
            setLocal(null);
            if (msgKey !== undefined) types?.set(msgKey, undefined);
            if (own === undefined && convKey !== undefined && forConversation !== undefined) types?.set(convKey, undefined);
          },
        }}
      />
    );
  /** Where the pointer, or a press, reaches the message (only with the host's rail). */
  const reach: Record<string, unknown> = rails === undefined ? {} : rails.press !== undefined ? { onPress: rails.press.toggle, onTouchStart: rails.press.touch } : hover;

  // What the day chip over the page reads.
  const day = dayLabelOf(entry.at);
  // The workflow's words open its definition — the file they were written in (`panel.openState`).
  const panel = useValuePanel();
  const openState = panel?.openState;
  const opens = entry.by === "workflow" && workflow !== undefined && openState !== undefined ? () => openState(workflow) : undefined;
  const source = (tagged: boolean): ReactNode => (entry.by !== undefined ? <Source by={entry.by} workflow={workflow} onOpen={opens} tagged={tagged} /> : null);
  if (entry.role === "user") {
    const sent = entry.by !== undefined;
    return (
      <Reach reach={reach} day={day} minWidth={0} {...air(14, 10)} {...(doomed ? { opacity: 0.38 } : {})} {...(sent ? { flexDirection: "column", alignItems: "flex-end" } : {})}>
        {source(false)}
        <View
          paddingVertical={8}
          paddingHorizontal={13}
          borderTopLeftRadius={16}
          borderTopRightRadius={16}
          borderBottomLeftRadius={16}
          borderBottomRightRadius={5}
          borderWidth={1}
          borderStyle={sent ? "dashed" : "solid"}
          borderColor={(doomed ? t.v("line") : t.mix(t.v("accent"), sent ? 30 : 24, t.v("line"))) as never}
          backgroundColor={(doomed ? t.v("panel-2") : t.mix(t.v("accent"), sent ? 5 : 13, t.v("panel"))) as never}
          maxWidth="100%"
          {...(told !== undefined && told.told.length > 0 ? { alignSelf: "flex-end" } : {})}
        >
          {said ? body : <Txt spec={{ voice: "app", scale: 13 / 12.5, color: "dim" }}>(empty)</Txt>}
        </View>
        {told !== undefined && told.told.length > 0 ? (
          <Txt spec={{ voice: "app", scale: 11.5 / 12.5, color: "dim" }} marginTop={4}>
            {`Sent with what ${listed(told.told)} came to`}
          </Txt>
        ) : null}
        {rail}
      </Reach>
    );
  }
  if (entry.role === "assistant") {
    return (
      <Reach reach={reach} day={day} minWidth={0} {...air(10, 14)} {...(doomed ? { opacity: 0.38 } : {})}>
        {entry.withdrawn === true ? <Withdrawn>{body}</Withdrawn> : said || entry.output !== undefined ? body : <Empty>(no answer was recorded)</Empty>}
        {rail}
      </Reach>
    );
  }
  return (
    <Reach reach={reach} day={day} minWidth={0} {...air(10, 14)} paddingTop={1} paddingBottom={1} paddingLeft={12} {...(doomed ? { opacity: 0.38 } : {})} {...(edge(t, { left: 2 }, "rule") as object)}>
      {entry.by !== undefined ? (
        <TagLine role={entry.role}>{source(true)}</TagLine>
      ) : (
        <Txt spec={{ voice: "app", scale: 10 / 12.5, weight: 600, upper: true, ls: 0.07, color: "warn" }} marginBottom={3}>
          {entry.role}
        </Txt>
      )}
      {said ? body : null}
      {rail}
    </Reach>
  );
}

/**
 * What the provider took back (`SessionTurn.withdrawn`): kept, faded behind a rule, and said to be so —
 * the words were on screen while they were written, and a reader looks for them.
 */
function Withdrawn({ children }: { children: ReactNode }): JSX.Element {
  const t = useTokens();
  return (
    <View minWidth={0} paddingLeft={12} {...(edge(t, { left: 2 }, "rule") as object)}>
      <View minWidth={0} opacity={0.5}>
        {children}
      </View>
      <View flexDirection="row" alignItems="center" gap={5}>
        <Icon name="note" size={12} color={String(t.v("dim"))} />
        <Txt spec={{ voice: "app", scale: 11.5 / 12.5, color: "dim" }}>Withdrawn by the provider and replaced by the reply below</Txt>
      </View>
    </View>
  );
}

/**
 * The badge on a message the person did not type — WHO wrote it, in a word, the rest on the tooltip
 * (`MESSAGE_SOURCE`). The workflow's words name the workflow and, where the shell can open its
 * definition, are a button that does.
 */
function Source({ by, workflow, onOpen, tagged }: { by: MessageAuthor; workflow: string | undefined; onOpen: (() => void) | undefined; tagged: boolean }): JSX.Element {
  const t = useTokens();
  const said = MESSAGE_SOURCE[by];
  const named = by === "workflow" && workflow !== undefined;
  const title = named ? workflowSourceTitleOf(workflow, onOpen !== undefined) : said.title;
  const pill = (hovered: boolean): Record<string, unknown> => ({
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingTop: 1,
    paddingRight: 7,
    paddingBottom: 1,
    paddingLeft: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: t.mix(t.v("accent"), hovered ? 45 : 28, t.v("line")),
    backgroundColor: t.mix(t.v("accent"), hovered ? 14 : 7, t.v("panel")),
  });
  const words = (hovered: boolean): JSX.Element => {
    const chip = { voice: "app" as const, scale: 10.5 / 12.5, weight: 500, color: hovered ? "text" : "dim" };
    return (
      <>
        <Icon name={said.icon} size={11} color={String(t.v("accent"))} />
        {/* Flex items: "From" and the name are the pill's own children, 4 apart. */}
        {named ? (
          <>
            <Txt spec={chip} numberOfLines={1}>
              From
            </Txt>
            <Txt spec={chip} numberOfLines={1}>
              {workflow}
            </Txt>
          </>
        ) : (
          <Txt spec={chip} numberOfLines={1}>
            {said.label}
          </Txt>
        )}
      </>
    );
  };
  const place = tagged ? { marginLeft: 8 } : { marginBottom: 4 };
  if (named && onOpen !== undefined) {
    return (
      // `fill={false}`: the pill is its words' size, in a message whose height is still being settled —
      // filling the pressable, Yoga gave it that height (JaiRA for Windows drew a pill 12,855 high, and
      // the scroll ended inside it, the conversation after it out of reach; 2026-12-02).
      <Press onPress={onOpen} title={title} fill={false} flexShrink={0} {...place} box={({ hovered }) => pill(hovered)}>
        {({ hovered }) => words(hovered)}
      </Press>
    );
  }
  return (
    <View {...(pill(false) as object)} {...place} {...(tip(title) as object)}>
      {words(false)}
    </View>
  );
}

/**
 * An aside's role with the badge beside it: the role, then the pill 8 after it on the same line, raised
 * 1px. The two stand on one baseline in a line as tall as the taller of them, placed as Blink places
 * inline boxes: the role's where DM Sans' rounded ascent puts it (`baselineOf`), the pill's at the foot
 * of its icon — an inline-flex box's baseline is its first item's, and an `svg` has none of its own;
 * 3 under.
 */
function TagLine({ role, children }: { role: string; children: ReactNode }): JSX.Element {
  const t = useTokens();
  const tag = Number(t.scaled("size-app", 10 / 12.5)) || 10;
  const chip = Number(t.scaled("size-app", 10.5 / 12.5)) || 10.5;
  const tagBase = baselineOf(tag, 0.992, 0.31);
  // The pill's 11px icon, centred on its text line, inside a 1px border and 1px of padding.
  const chipBase = 2 + (chip * 1.5 - 11) / 2 + 11;
  const line = Math.max(tagBase, chipBase + 1);
  return (
    <View flexDirection="row" alignItems="flex-start" marginBottom={3} minWidth={0}>
      <Txt spec={{ voice: "app", scale: 10 / 12.5, weight: 600, upper: true, ls: 0.07, color: "warn" }} marginTop={line - tagBase} flexShrink={0}>
        {role}
      </Txt>
      <View marginTop={line - 1 - chipBase} flexShrink={0}>
        {children}
      </View>
    </View>
  );
}

/**
 * A message's box, reachable: the pointer's hover, or — with no pointer that hovers — a press, which
 * shows the rail or puts it away. A plain box when the host draws no rail.
 */
function Reach({ reach, day, children, ...box }: { reach: Record<string, unknown>; day: string | undefined; children: ReactNode } & Record<string, unknown>): JSX.Element {
  const mark = usePageMark(day !== undefined ? { day } : {});
  if (typeof reach.onPress === "function") {
    return (
      <Pressable onPress={reach.onPress as () => void} onTouchStart={reach.onTouchStart as () => void} style={{ minWidth: 0 }}>
        <View ref={mark as never} {...(box as object)}>
          {children}
        </View>
      </Pressable>
    );
  }
  return (
    <View ref={mark as never} {...(reach as object)} {...(box as object)}>
      {children}
    </View>
  );
}
