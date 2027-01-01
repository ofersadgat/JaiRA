import { useContext, useEffect, useMemo, useRef, useState, type ContextType, type JSX, type ReactNode } from "react";
import { View, isWeb } from "@tamagui/core";
import type { ChatSurface } from "@jaira/ui/chatSurface";
import { KEPT, armingText, replyPlaceholder, useChatThread } from "@jaira/ui/chatThreadModel";
import { lookOf } from "@jaira/ui/appearanceLayer";
import { askDrawnAtItsCall } from "@jaira/ui/approvalCall";
import { routeDownOf, routeOf } from "@jaira/ui/composerModel";
import { keepLayersOf } from "@jaira/ui/composerCards";
import { facesOf } from "@jaira/ui/environmentModel";
import { placementSummaryOf, startNowOf } from "@jaira/ui/placementSummary";
import { clockOf } from "@jaira/ui/runActivityModel";
import { Press, Txt } from "@mist-weaver-framework/ui";
import { useLook, useTokens } from "@mist-weaver-framework/ui";
import { askingCallIdOf, type ProgramCall } from "@jaira/ui/programCalls";
import { answeredBy, comparePartsOf, comparisonsOf, replyToAll } from "@jaira/ui/askedModels";
import { movesOf, namesOfView } from "@jaira/ui/chatNames";
import { MessageNamesContext, useChatNames } from "@jaira/ui/chatNamesHost";
import { MessagePicturesContext } from "@jaira/ui/keptPictures";
import { splitPictures, type ChatThreadView, type SaidPicture } from "@jaira/shared/browser";
import type { ChatThreadModel } from "@jaira/ui/chatThreadModel";
import { keepDraft } from "@jaira/ui/composerDrafts";
import { taskPaneEntryOf, wentOnAs } from "@jaira/ui/splitModel";
import type { TranscriptEntry } from "@jaira/ui/transcript";
import { askedNow, type AskedModel } from "@jaira/shared/browser";
import { GateSurface } from "../panel/Gate";
import { Composer, RouteFixes } from "./Composer";
import { useMentions } from "@jaira/ui/chatMentions";
import { FlatPageContext, LiveStatusLine, LiveStatusPill, Paper } from "./Paper";
import { useShell, useShellOrNull } from "../../app/shell";
import { splitView } from "../../app/viewState";
import { ApprovalSurface } from "../floats/ApprovalSurface";
import { AnswerSources, Answers, AskedMark, type OwnAnswers } from "./Answers";
import { Asks } from "./Asks";
import { InlineHost } from "../panel/RunTranscript";
import { ForkMark, OriginMark } from "../panel/SessionBands";
import { WaitingHost } from "./Waiting";
import { FootFade } from "@mist-weaver-framework/ui";
import { EnvironmentBar } from "./EnvironmentBar";
import { PlacementSummary } from "./PlacementSummary";
import { QueuedMessage } from "./QueuedMessage";
import { Switch } from "@mist-weaver-framework/ui";
import { useChatEnvironment } from "./environment";
import { useChildRunHost } from "./childRunHost";
import { NoticeActContext } from "@jaira/ui/workSummaryContext";
import { PictureSizesContext } from "@mist-weaver-framework/ui";
import { AgentPage, AgentTranscript } from "./AgentPage";
import { AskSpot } from "./askSpot";
import { useZoomFoot } from "./ZoomBox";
import { SeenWhileShown } from "../../app/SeenWhileShown";

/**
 * One conversation: the thread on its sheet, the live status line, and the box under it. Everything it
 * holds and derives is `chatThreadModel.ts`'s `useChatThread`; this only draws it, and scrolls. How it
 * looks:
 *
 *   the thread       column, flex 1
 *   its scroller     flex 1, scrolls, follows the live edge while the reader is on it
 *   the foot         --bg, and an 18px fade into --bg over the thread's last pixels (`FootFade`), hung
 *                    from the top of all that stands under the thread, so it fades the thread alone
 *   what it is doing a pill first in the pills' row over the box, or the composer's first line
 *                    (`appearance.conversation.liveStatus`; `LiveStatusPill`, `LiveStatusLine`)
 *   what is armed    row, centred, gap 8, 900 at most, 8 above, padding 5 12, radius 8, --accent 10%
 *                    over transparent, app 12/12.5, --dim (a rewind: --bad's)
 *   an error         900 at most, 6 below, padding 6 12, radius 8, --bad 12% over transparent, --bad,
 *                    app 12/12.5
 *
 * Several models asked (decision 0040): each message asked of them ends its sheet, and their answers stand
 * under it, across the page (`Answers.tsx`), until one is chosen; from there the thread is that one's, with
 * a mark that brings the others back. The box says "Reply to all" meanwhile, and nothing is edited, forked
 * or interrupted for a queued message: each model's copy is sent what the conversation is sent.
 *
 * With it: the approval and question asked inline (`InlineHost`), a message waiting for the allowance
 * (`Waiting.tsx`), a conversation that divided (`ForkMark`) or was forked from another (`OriginMark`),
 * and the day chip over the thread (`DayChip`, web — a phone draws none yet).
 *
 * Where it runs (decision 0013 §5): a conversation that was placed says how above its first message
 * (`PlacementSummary`), and its shell environment in the tray under the box (`EnvironmentBar`). One that
 * has not started — it is being placed, or waits for a workspace with room — is that summary in
 * progress and the message it will open with, not sent yet (`QueuedMessage`); the box takes no reply
 * then, and its chips change the start it waits for.
 */
export function ChatThread({
  surface,
  focus,
  onHere,
}: {
  surface: ChatSurface;
  /** A step to go to, picked in the Steps index beside the thread (a program read as its task); `at` changes on every pick. */
  focus?: { instance: string; at: number } | undefined;
  /** Where the reader is, as they scroll — the step being viewed, and every step on screen — for that index to mark. */
  onHere?: ((instance: string | undefined, onScreen?: ReadonlySet<string>) => void) | undefined;
}): JSX.Element {
  const t = useTokens();
  const look = useLook();
  // Whether the reader let go of the live edge, and "to the live edge": the page's (`AgentPage`).
  const [away, setAway] = useState(false);
  const onFoot = useZoomFoot();
  const jumpRef = useRef<(to?: string) => void>(() => undefined);
  const jump = (): void => jumpRef.current();
  const m = useChatThread(surface, jumpRef);
  // The gate a call of the conversation's own program asks, drawn under that call's row (`CallGateContext`),
  // as the task view draws a program's (`RunTranscript`'s `ProgramRows`) — or, asked by an agent's tool
  // mid-call (`git_push`'s publish question), under THAT call's row, here or in a subagent unfolded in place.
  const gate = surface.gate;
  const onGate = surface.onGate;
  const instances = surface.detail?.instances;
  const gateAt = useMemo(() => {
    if (gate === undefined || onGate === undefined) return undefined;
    const asking = gate.callId ?? (instances !== undefined ? askingCallIdOf(instances) : undefined);
    if (asking === undefined) return undefined;
    return (callId: string): ReactNode | undefined => (callId === asking ? (
      <AskSpot key={gate.requestId} id={gate.requestId}>
        <GateSurface pending={gate} onSubmit={(value) => onGate(gate.requestId, value)} plain />
      </AskSpot>
    ) : undefined);
  }, [gate, onGate, instances]);
  // The sizes the person gave its pictures: kept while the conversation is open, dropped when it is left.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const pictureSizes = useMemo(() => new Map<string, number>(), [m.taskId]);
  /** The runs this conversation started: their lines, the one walked into, and the waits over the box. */
  // Where it says what the agent is doing: a pill over the thread's end, or the composer's first line.
  const { state: shell } = useShell();
  const place = useMemo(() => lookOf(shell.config).conversation.liveStatus, [shell.config]);
  // Opened by arriving at its project, it is not read until the person presses or types in it (`ChatState.unseenHold`).
  const lookedAt = shell.chat.unseenHold !== undefined && shell.chat.unseenHold === surface.taskId ? () => surface.onLooked?.(shell.chat.unseenHold!) : undefined;
  const jumpIf = away ? { onJump: jump } : {};
  const live = surface.live ?? m.afterglow;
  // The models its messages were asked of besides its own (decision 0040), and whether they still are.
  const asked = surface.detail?.asked ?? NO_ASKED;
  const stretches = useMemo(() => comparisonsOf(asked), [asked]);
  const comparing = askedNow(asked).length > 0;
  const [unfolded, setUnfolded] = useState<ReadonlySet<number>>(NONE_SHOWN);
  // Whose copies are read: those still asked, and those of a stretch brought back.
  const sources = useMemo(() => stretches.flatMap((one) => (one.until === undefined || unfolded.has(one.from) ? one.members : [])), [stretches, unfolded]);
  const [refused, setRefused] = useState<string | null>(null);
  const choosingOne = useRef(false);
  // The conversation goes on as another task: that one stands where this did, and what was being typed goes with it.
  const goTo = (taskId: string): void => {
    wentFrom.set(taskId, m.taskId);
    if (m.draft !== "") keepDraft(`chat:${taskId}`, m.draft);
    splitView.set(wentOnAs(splitView.get(), m.taskId, taskPaneEntryOf(taskId, m.project)));
    surface.onOpen(taskId, m.project);
  };
  const goToRef = useRef(goTo);
  goToRef.current = goTo;
  // Chosen in another window: this one is left on a copy, and goes to the conversation it is a copy of.
  const copyOf = surface.detail?.taskId === m.taskId && surface.detail.origin?.kind === "compare" ? surface.detail.origin.taskId : undefined;
  useEffect(() => {
    if (copyOf !== undefined && wentFrom.get(m.taskId) !== copyOf) goToRef.current(copyOf);
  }, [copyOf, m.taskId]);
  // Chosen by an @: the message went to that one, and this page goes with it.
  useEffect(() => {
    if (m.wentOn !== null && m.wentOn !== m.taskId) goToRef.current(m.wentOn);
  }, [m.wentOn, m.taskId]);
  const messageNames = useMessageNames(m);
  const { pictures, held: picturesHeld } = useMessagePictures(m);
  const goOnWith = (answer: string): void => {
    if (surface.onContinueWith === undefined || choosingOne.current) return;
    choosingOne.current = true;
    setRefused(null);
    void surface
      .onContinueWith(m.taskId, answer, m.project)
      .then((chosen) => {
        if ("failure" in chosen) return setRefused(chosen.failure);
        if (chosen.taskId === m.taskId) return;
        goToRef.current(chosen.taskId);
      })
      .finally(() => {
        choosingOne.current = false;
      });
  };
  // One line can speak for one agent: with several at it, each says so in its own answer.
  const saysStatus = m.status !== null && !comparing;
  const runs = useChildRunHost(surface, (to) => jumpRef.current(to), saysStatus && m.status !== null && place === "pill" ? <LiveStatusPill status={m.status} {...jumpIf} /> : undefined, {
    session: m.thread?.session ?? null,
    entries: m.entries,
    live,
    answering: m.answering,
  });
  const mentions = useMentions(surface.hasProject, m.project);
  const env = useChatEnvironment(surface);
  // One element while what it shows is the same: made again at every piece of a reply, the bar under the
  // composer was drawn again each time.
  const tray = useMemo(() => <EnvironmentBar view={env.view} stage={env.stage} onChoose={env.onChoose} automatic={env.automatic} asking={surface.taskId ?? undefined} />, [env.view, env.stage, env.onChoose, env.automatic, surface.taskId]);
  const placement = placementSummaryOf({
    queued: m.queued,
    placed: surface.detail?.placed,
    starting: m.starting,
    failed: m.startFailure,
    agent: m.plan?.effective.model !== undefined && routeOf(m.plan.effective.model) !== "" ? routeOf(m.plan.effective.model) : undefined,
    selfId: env.view?.machines.find((machine) => machine.self)?.id,
  });
  // While it waits for workspaces, "Start in …" — in the summary's phase and in the message's pill alike.
  const offer = surface.onStartQueuedIn !== undefined ? startNowOf(m.queued, env.view?.machines.find((machine) => machine.self)?.id) : undefined;
  const startNow = offer !== undefined && surface.onStartQueuedIn !== undefined ? { offer, onStart: surface.onStartQueuedIn, faces: facesOf(env.view) } : undefined;
  const placed = placement !== undefined ? <PlacementSummary summary={placement} faces={facesOf(env.view)} clock={clockOf} startNow={startNow} /> : null;
  const narrated = saysStatus ? { narrated: true } : {};
  const doomed = m.doomedFrom !== undefined ? { doomedFrom: m.doomedFrom } : {};
  // What the agent is blocked on — the command it waits to run, the question it asked — drawn where the
  // turn is arriving, under what it said before asking. Keyed on the request.
  // A run the conversation started draws its own agent's asks in the run's page (`childRunHost.tsx`).
  const ownApproval = surface.approval !== undefined && surface.onApproval !== undefined && runs.ownApproval;
  const ownQuestion = surface.question !== undefined && surface.onQuestion !== undefined && runs.ownQuestion;
  // A gate the conversation's own tool call asked, whose call has no row here to hold it (not loaded,
  // or read back after a restart): drawn under the page, never nowhere.
  const strayGate =
    runs.ownGate && gate !== undefined && onGate !== undefined && !m.entries.some((entry) => entry.kind === "tool" && entry.callId === gate.callId) ? gate : undefined;
  const asking =
    (ownApproval && !m.approvalInThread) || ownQuestion || strayGate !== undefined ? (
      <Asks surface={surface} gate={strayGate} approval={ownApproval && !m.approvalInThread ? surface.approval : undefined} question={ownQuestion ? surface.question : undefined} />
    ) : null;
  const plain = m.split === null && (m.seam === null || m.seam.own.length === 0);
  const unsent =
    m.unsentHere.length > 0 ? (
      // Not taken by the conversation (`ChatThreadView.unsent`): the queued message's bubble,
      // with Send again — above what is queued, which was sent after it.
      <View paddingHorizontal={16} paddingBottom={m.queuedMessages.length > 0 ? 0 : 12} minWidth={0}>
        {m.unsentHere.map((one) => (
          <QueuedMessage key={one.id} about="unsent" message={one.message} why={one.reason} since={one.at ?? 0} waiting onSendNow={() => m.resendUnsent(one)} onEdit={() => m.editUnsent(one)} onDelete={m.deleteUnsentOf(one)} />
        ))}
      </View>
    ) : null;
  const held =
    m.queuedMessages.length > 0 ? (
      // Queued for the program's next `input()` (decision 0033 §9), in the transcript's column.
      <View paddingHorizontal={16} paddingBottom={12} minWidth={0}>
        {m.queuedMessages.map((item, i) => (
          <QueuedMessage
            key={item.id}
            about="reply"
            message={item.text}
            since={item.at}
            waiting
            onEdit={() => m.editQueued(item)}
            onDelete={() => m.actOnQueued(item.id, "drop")}
            {...(!comparing && (m.steerable || m.queueActs[item.id] === "sending") ? { onSendNow: () => m.actOnQueued(item.id, "sendNow") } : {})}
            // On the one the program takes next: it is what an interrupt lets through.
            {...(!comparing && i === 0 && m.answering && m.runningCalls.length > 0 ? { onInterrupt: () => m.interruptFor(item) } : {})}
            {...(m.queueActs[item.id] !== undefined ? { sendingNow: m.queueActs[item.id] } : {})}
          />
        ))}
      </View>
    ) : null;
  const edit = comparing ? {} : { onEdit: m.edit };
  const own: OwnAnswers = { m, model: m.plan?.effective.model ?? "", effort: m.overrides.reasoning?.effort, live, asking };
  /**
   * The thread's `entries` where some of its messages were asked of several models: a sheet up to each such
   * message, its answers under it, and so on. `end`: the last of the conversation, where what is arriving
   * is drawn; `name` tells one such stretch of the page from another; `over` and `under`: what stands above and below on its first and last sheet.
   */
  const compared = (name: string, entries: TranscriptEntry[], at: { end: boolean; viewport: number | undefined; over?: ReactNode; under?: ReactNode; more?: (() => void) | undefined }): ReactNode => {
    const parts = comparePartsOf(entries, m.thread, asked, unfolded);
    const drawn = parts.map((part, i) => {
      const lastPart = i === parts.length - 1;
      if (part.kind === "mark") {
        const from = part.comparison.from;
        return (
          <AskedMark
            key={`${name}:${part.key}`}
            comparison={part.comparison}
            shown={part.shown}
            onShow={(show) =>
              setUnfolded((was) => {
                const next = new Set(was);
                if (show) next.add(from);
                else next.delete(from);
                return next;
              })
            }
          />
        );
      }
      if (part.kind === "answers") {
        const before = parts[i - 1];
        return (
          <Answers
            key={`${name}:${part.key}`}
            own={own}
            k={part.k}
            question={before?.kind === "thread" ? before.entries.at(-1) : undefined}
            entries={part.own}
            asked={part.asked}
            last={part.last && at.end}
            onContinue={part.open && part.last && surface.onContinueWith !== undefined ? goOnWith : undefined}
          />
        );
      }
      return (
        <Paper key={`${name}:${part.key}`} minHeight={at.viewport} snug={!lastPart}>
          {i === 0 ? at.over : null}
          <AgentTranscript
            session={m.thread?.session ?? null}
            entries={part.entries}
            {...(at.end && part.end ? { live, working: m.answering } : {})}
            {...(i === 0 && at.more !== undefined ? { onEarlier: at.more } : {})}
            artifacts={m.artifacts}
            {...edit}
            scope={m.taskId}
            {...narrated}
            {...doomed}
          />
          {at.end && part.end ? asking : null}
          {lastPart ? at.under : null}
        </Paper>
      );
    });
    if (parts.at(-1)?.kind !== "thread" && at.under !== undefined && at.under !== null) {
      drawn.push(
        <Paper key={`${name}:under`} snug>
          <View paddingTop={12}>{at.under}</View>
        </Paper>,
      );
    }
    return (
      <>
        {drawn}
        {/* The page's own foot, under answers as under a sheet. */}
        {at.end && parts.at(-1)?.kind !== "thread" ? <View key={`${name}:foot`} height={22} flexShrink={0} /> : null}
      </>
    );
  };
  const anyCompared = stretches.length > 0 && !m.reading && m.queued === undefined && m.entries.length > 0;
  // The subagent walked into, and what it asks: its approval at its call's row where a summary draws it
  // (`askDrawnAtItsCall`), else under its page; a gate one of its calls asked under that call's row, or
  // under the page when no row holds it — never nowhere.
  const sub = runs.walkedSub;
  const subApproval = sub?.approval;
  const subAtItsCall = sub !== null && subApproval !== undefined && askDrawnAtItsCall(sub.sub.entries, subApproval.pending, sub.sub.running);
  const subAsk = subAtItsCall ? subApproval : undefined;
  const subGate = sub?.gate;
  const subGateSurface =
    subGate !== undefined ? (
      <AskSpot key={subGate.pending.requestId} id={subGate.pending.requestId}>
        <GateSurface pending={subGate.pending} onSubmit={subGate.onGate} plain />
      </AskSpot>
    ) : undefined;
  const subGateCall = subGate?.pending.callId;
  const subGateAt = useMemo(
    () => (subGateSurface === undefined || subGateCall === undefined ? undefined : (callId: string): ReactNode | undefined => (callId === subGateCall ? subGateSurface : undefined)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [subGate?.pending.requestId, subGateCall],
  );
  const subGateAtItsCall = sub !== null && subGateCall !== undefined && sub.sub.entries.some((entry) => entry.kind === "tool" && entry.callId === subGateCall);
  const subAsked =
    sub === null ? null : (
      <>
        {subApproval !== undefined && !subAtItsCall ? (
          <InlineHost>
            <AskSpot key={subApproval.pending.requestId} id={subApproval.pending.requestId}>
              <ApprovalSurface pending={subApproval.pending} onDecide={subApproval.onDecide} />
            </AskSpot>
          </InlineHost>
        ) : null}
        {subGateSurface !== undefined && !subGateAtItsCall ? <InlineHost>{subGateSurface}</InlineHost> : null}
      </>
    );
  return (
    <NoticeActContext.Provider value={m.noticeAct}>
    <PictureSizesContext.Provider value={pictureSizes}>
    <MessageNamesContext.Provider value={messageNames}>
    <MessagePicturesContext.Provider value={picturesHeld}>
    <AnswerSources asked={sources} project={m.project} onOpen={surface.onOpen}>
    <View flex={1} minHeight={0} minWidth={0} flexDirection="column" {...lookProps(lookedAt)}>
      {/* On screen is read: the task this conversation is, in every list at once. */}
      <SeenWhileShown taskId={surface.taskId} />
      {/* Walked into a run the conversation started: that run is the page, and nothing outside it. */}
      {runs.walkedIn !== null ? (
        <View flex={1} minHeight={0} flexDirection="column">
          {runs.walkedIn}
        </View>
      ) : sub !== null ? (
        // Walked into one of its subagents: that agent's conversation on the same page, drawn as the
        // conversation's own agent is — with what it asks, where it asks it.
        <AgentPage page={`subagent:${sub.sub.call}`} grew={[sub.sub.entries, live]} ask={subAsk} gateAt={subGateAt} hosts={runs} pillSpace={runs.pillSpace} jumpRef={jumpRef} onAway={setAway}>
          {(viewport) => (
            <Paper minHeight={viewport}>
              <AgentTranscript session={m.thread?.session ?? null} entries={sub.sub.entries} live={live} working={sub.sub.running} empty="This subagent has not said anything yet." artifacts={m.artifacts} scope={`${m.taskId}:${sub.sub.call}`} />
              {subAsked}
            </Paper>
          )}
        </AgentPage>
      ) : (
        <AgentPage
          page={m.taskId}
          grew={[m.thread, surface.live]}
          ask={m.askValue}
          gateAt={gateAt}
          interrupt={m.interruptCall}
          hosts={runs}
          pillSpace={runs.pillSpace}
          steps={{ root: surface.detail?.instances[0], entries: m.entries, focus, onHere }}
          jumpRef={jumpRef}
          onAway={setAway}
        >
          {(viewport) => (
            <>
              {anyCompared ? (
                compared("page", m.split !== null ? m.split.shared : m.seam !== null ? m.seam.shared : m.entries, {
                  end: plain,
                  viewport,
                  over: placed !== null ? <OverTranscript>{placed}</OverTranscript> : null,
                  under: plain && (unsent !== null || held !== null) ? <>{unsent}{held}</> : null,
                  more: m.earlier,
                })
              ) : (
              <Paper minHeight={viewport}>
                {m.queued !== undefined ? (
                  // Not started: the message it will open with, not sent until it has somewhere to run — in
                  // the transcript's own column (padding 12 16 22).
                  <View paddingTop={12} paddingHorizontal={16} paddingBottom={22} minWidth={0}>
                    {placed}
                    <QueuedMessage message={m.openingMessage ?? ""} since={m.queued.since} waiting={m.queued.phase === "waiting"} onEdit={m.takeBack} onDelete={() => surface.onDelete([m.taskId], m.project)} startNow={startNow} />
                  </View>
                ) : placed !== null ? (
                  <OverTranscript>{placed}</OverTranscript>
                ) : null}
                {m.queued !== undefined || m.reading ? null : (
                  <AgentTranscript
                    session={m.thread?.session ?? null}
                    entries={m.split !== null ? m.split.shared : m.seam !== null ? m.seam.shared : m.entries}
                    {...(plain ? { live, working: m.answering } : {})}
                    empty={m.answering ? "Working…" : "This conversation has not said anything yet."}
                    {...(m.earlier !== undefined ? { onEarlier: m.earlier } : {})}
                    artifacts={m.artifacts}
                    onEdit={m.edit}
                    scope={m.taskId}
                    {...narrated}
                    {...doomed}
                  />
                )}
                {unsent}
                {held}
                {plain ? asking : null}
              </Paper>
              )}
              {m.split === null && m.seam !== null && m.origin !== undefined ? (
                <>
                  {/* Where this conversation came from — the same torn edge an edit's seam uses. */}
                  <ChatFork>
                    <OriginMark origin={m.origin} onGo={() => surface.onOpen(m.origin!.taskId, m.project)} />
                  </ChatFork>
                  {m.seam.own.length > 0 && anyCompared ? (
                    compared("own", m.seam.own, { end: true, viewport, under: unsent !== null || held !== null ? <>{unsent}{held}</> : null })
                  ) : m.seam.own.length > 0 ? (
                    <Paper minHeight={viewport}>
                      <AgentTranscript session={m.thread?.session ?? null} entries={m.seam.own} live={live} working={m.answering} artifacts={m.artifacts} onEdit={m.edit} scope={m.taskId} {...narrated} {...doomed} />
                      {asking}
                    </Paper>
                  ) : null}
                </>
              ) : null}
              {m.split !== null && m.shown !== undefined ? (
                <>
                  <ChatFork>
                    <ForkMark sides={m.split.branches} shown={m.shown.key} onShow={m.setBranch} note="a message was replaced here" />
                  </ChatFork>
                  {anyCompared && m.shown.key === KEPT ? (
                    compared("side", m.shown.entries, { end: true, viewport, under: unsent !== null || held !== null ? <>{unsent}{held}</> : null })
                  ) : (
                  <Paper minHeight={viewport}>
                    <AgentTranscript
                      // Each side is drawn from its own end (`earlier.ts`), not from where the last one stood.
                      key={m.shown.key}
                      session={m.thread?.session ?? null}
                      entries={m.shown.entries}
                      artifacts={m.artifacts}
                      scope={m.taskId}
                      {...(m.shown.key === KEPT ? { live, working: m.answering, onEdit: m.edit } : {})}
                      {...(m.status !== null && m.shown.key === KEPT ? { narrated: true } : {})}
                      {...(m.shown.key === KEPT ? doomed : {})}
                    />
                    {m.shown.key === KEPT ? asking : null}
                  </Paper>
                  )}
                </>
              ) : null}
            </>
          )}
        </AgentPage>
      )}

      {/* The box and what stands over it: the pills hang from the top of all of it, painted last. */}
      <View flexShrink={0} position="relative" {...(onFoot !== undefined ? { onLayout: onFoot } : {})}>
      {/* The thread fading into the ground the box sits on, over its last 18. */}
      <FootFade color={String(t.v("bg"))} />

      {m.waitingHere.length > 0 ? <WaitingHost items={m.waitingHere} /> : null}

      {/* Positioned: painted after the thread above it, with what else is. */}
      <View flexShrink={0} position="relative" backgroundColor={t.v("bg") as never}>
        {m.arming !== null ? (
          <View
            flexDirection="row"
            flexWrap="wrap"
            alignItems="center"
            columnGap={8}
            rowGap={4}
            width="100%"
            maxWidth={900}
            alignSelf="center"
            marginTop={8}
            paddingVertical={5}
            paddingHorizontal={12}
            borderRadius={8}
            backgroundColor={t.mix(t.v(m.arming.kind === "rewind" ? "bad" : "accent"), 10, "transparent") as never}
          >
            {/* A rewind's words wrap: over something still running they say what, and what each button does. */}
            <Txt
              spec={{ voice: "app", scale: 12 / 12.5, color: m.arming.kind === "rewind" ? "bad" : "dim" }}
              {...(m.arming.kind === "rewind" ? {} : { ellip: true })}
              flexGrow={1}
              flexShrink={1}
              flexBasis={240}
              minWidth={0}
            >
              {armingText(m.arming, m.arming.kind === "rewind" ? m.runningSaid : null, m.hasWorktree)}
            </Txt>
            <View flexDirection="row" alignItems="center" gap={8} marginLeft="auto">
              <Press onPress={m.disarm} paddingVertical={3} paddingHorizontal={10} borderRadius={7} box={({ hovered }) => ({ backgroundColor: hovered ? t.v("fill-ghost-hover") : "transparent" })}>
                <Txt spec={{ voice: "app", scale: 12 / 12.5, color: "text" }}>Cancel</Txt>
              </Press>
              {m.arming.kind !== "rewind" ? null : m.runningSaid === null && m.arming.waiting !== true ? (
                <Press onPress={() => m.confirmRewind("now")} paddingVertical={3} paddingHorizontal={10} borderRadius={7} backgroundColor={t.v("bad") as never}>
                  <Txt spec={{ voice: "app", scale: 12 / 12.5, weight: 600, color: "panel" }}>Rewind</Txt>
                </Press>
              ) : (
                <>
                  {/* Waiting already, the wait is what Cancel ends; stopping is still on offer. */}
                  {m.arming.waiting === true ? null : (
                    <Press
                      onPress={() => m.confirmRewind("wait")}
                      paddingVertical={3}
                      paddingHorizontal={10}
                      borderRadius={7}
                      box={({ hovered }) => ({ backgroundColor: t.mix(t.v("bad"), hovered ? 22 : 14, "transparent") as never })}
                    >
                      <Txt spec={{ voice: "app", scale: 12 / 12.5, weight: 600, color: "bad" }}>Wait for agents to finish</Txt>
                    </Press>
                  )}
                  <Press onPress={() => m.confirmRewind("stop")} paddingVertical={3} paddingHorizontal={10} borderRadius={7} backgroundColor={t.v("bad") as never}>
                    <Txt spec={{ voice: "app", scale: 12 / 12.5, weight: 600, color: "panel" }}>Stop agents</Txt>
                  </Press>
                </>
              )}
            </View>
          </View>
        ) : null}
        {m.stepsOffered ? (
          // The program at the level of its calls, among its messages (decision 0033 §1): over the box, where
          // it stays in reach however far the thread has scrolled.
          <View flexDirection="row" alignItems="center" justifyContent="flex-end" gap={8} width="100%" maxWidth={900} alignSelf="center" paddingHorizontal={12} paddingTop={6}>
            <Txt spec={{ voice: "app", scale: 11.5 / 12.5, color: "dim" }}>Every step</Txt>
            <Switch on={m.everyStep} label="Every step" onChange={m.setEveryStep} />
          </View>
        ) : null}
        {m.error !== null ? <ChatError text={m.error} route={m.errorRoute} /> : null}
        {refused !== null ? <ChatError text={refused} /> : null}
        {m.titleError !== null ? <ChatError text={m.titleError.text} route={m.titleError.route} /> : null}
        {m.choosing !== null ? (
          <InterruptChoices calls={m.runningCalls} withMessage={m.choosing.reason !== undefined} onPick={(call) => m.interrupt(call, m.choosing!.reason)} onCancel={m.cancelChoosing} />
        ) : null}
        <Composer
          plan={m.queued !== undefined || m.stranded ? m.startPlan : (m.plan ?? null)}
          busy={m.sending > 0 || m.answering || (comparing && askedNow(asked).some((one) => (surface.producing[one.task] ?? 0) > 0))}
          // A program's conversation can be asked of several (a copy of one, read by itself, cannot).
          several={(m.program || m.queued !== undefined) && !m.ended && !m.stranded && m.origin?.kind !== "compare"}
          comparing={comparing}
          joinable={m.thread !== null}
          overrides={m.queued !== undefined ? m.queuedSettings : m.overrides}
          // Waiting, a chip changes the start it waits for; while it is being placed, nothing can.
          onOverrides={m.queued === undefined ? m.setOverrides : m.queued.phase === "waiting" ? surface.onQueuedSettings : () => undefined}
          value={m.draft}
          onValue={m.setDraft}
          onSend={m.send}
          onStop={m.stop}
          // The empty box's Stop ends it while it waits for the next message; ended, it takes nothing more.
          onEnd={m.arming === null ? m.end : undefined}
          placeholder={comparing && m.arming === null && (m.overrides.also?.length ?? 0) > 0 ? replyToAll(1 + m.overrides.also!.length) : replyPlaceholder(m.arming, m.stranded)}
          // Never disabled for being stranded: what is sent there starts a new conversation (`m.send`).
          {...(m.queued !== undefined
            ? { disabled: m.queued.phase === "waiting" ? "This conversation starts when a workspace has room." : "Finding somewhere for this conversation to run…" }
            : m.ended
              ? { disabled: "This conversation has ended." }
              : {})}
          tray={tray}
          head={saysStatus && m.status !== null && place === "composer" && runs.walkedIn === null && runs.walkedSub === null ? <LiveStatusLine status={m.status} {...jumpIf} /> : undefined}
          usage={{ context: m.lastContext, total: m.contextTotal, onCompact: m.onCompact, cost: m.thread?.costUsd }}
          stack={{ project: m.project, ...(surface.taskId !== null ? { taskId: surface.taskId } : {}) }}
          {...(m.program && m.queued === undefined && !m.stranded && !m.ended ? { names: { project: m.project, taskId: m.taskId, instanceId: m.thread?.instanceId } } : {})}
          pictures={pictures}
          saveLayers={keepLayersOf(surface.hasProject)}
          {...mentions}
        />
      </View>
      {runs.pills}
      </View>
    </View>
    </AnswerSources>
    </MessagePicturesContext.Provider>
    </MessageNamesContext.Provider>
    </PictureSizesContext.Provider>
    </NoticeActContext.Provider>
  );
}

/** The pictures its messages say, oldest first, and what made each one it was answered with. */
function useMessagePictures(m: Pick<ChatThreadModel, "project" | "entries" | "thread">): { pictures: readonly SaidPicture[]; held: ContextType<typeof MessagePicturesContext> } {
  const found = JSON.stringify(m.entries.flatMap((entry) => (entry.kind === "message" && entry.text !== undefined ? splitPictures(entry.text).pictures : [])));
  const made = JSON.stringify(m.thread?.made ?? []);
  return {
    pictures: useMemo(() => JSON.parse(found) as SaidPicture[], [found]),
    held: useMemo(() => ({ project: m.project, made: new Map((JSON.parse(made) as NonNullable<ChatThreadView["made"]>).map(({ turn, ...by }) => [turn, by])) }), [m.project, made]),
  };
}

/** The names its messages say, and where each moved the conversation: read only where one has an @. */
function useMessageNames(m: Pick<ChatThreadModel, "project" | "entries" | "thread" | "records">): ContextType<typeof MessageNamesContext> {
  const said = useMemo(() => m.entries.flatMap((entry) => (entry.kind === "message" && entry.role === "user" && entry.by === undefined && entry.turn !== undefined && entry.text !== undefined ? [{ turn: entry.turn, text: entry.text, model: answeredBy(entry, m.thread?.calls, m.records)?.model }] : [])), [m.entries, m.thread?.calls, m.records]);
  const view = useChatNames(m.project, m.entries.some((entry) => entry.kind === "message" && entry.role === "user" && entry.text?.includes("@") === true));
  const names = useMemo(() => (view === undefined ? undefined : namesOfView(view)), [view]);
  // Held while it says the same: every message of the page reads it, and a reply coming in makes `said` again.
  const key = JSON.stringify(said);
  return useMemo(() => (names === undefined ? null : { names, moves: movesOf(said, names) }), [names, key]); // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * Each conversation that goes on from another, by the one it was: what is held of it may still be from when
 * it was a copy of that one, and read as such the two would send each other back and forth.
 */
const wentFrom = new Map<string, string>();
const NO_ASKED: readonly AskedModel[] = [];
const NONE_SHOWN: ReadonlySet<number> = new Set();

/** What went wrong, over the box. */
export function ChatError({ text, route }: { text: string; route?: string | undefined }): JSX.Element {
  const t = useTokens();
  // While the route the message went to is still down, what fixes it is offered here too.
  const down = routeDownOf(route, useShellOrNull()?.state.probes);
  return (
    <View width="100%" maxWidth={900} alignSelf="center" marginBottom={6} paddingVertical={6} paddingHorizontal={12} borderRadius={8} backgroundColor={t.mix(t.v("bad"), 12, "transparent") as never} flexDirection="row" alignItems="center" flexWrap="wrap" gap={8} role="alert">
      <Txt spec={{ voice: "app", scale: 12 / 12.5, color: "bad" }} flexGrow={1} flexShrink={1} flexBasis={240} minWidth={0}>
        {text}
      </Txt>
      {down !== undefined ? <RouteFixes down={down} /> : null}
    </View>
  );
}

/** A mark between two pages of the thread — the page's width, 900 at most, centred. */
function ChatFork({ children }: { children: ReactNode }): JSX.Element {
  return (
    <View width="100%" maxWidth={900} alignSelf="center">
      {children}
    </View>
  );
}


/**
 * Which call to interrupt, asked when a program has several going (decision 0033 §7): one button each,
 * named by its title or its label, and "All of them".
 *
 *   the strip     row, wrapping, centred, gap 8 4, at most 900 wide, centred, 8 above, padding 5 12,
 *                 radius 8, --bad 10% over transparent; the question app 12/12.5 --bad
 *   a call        padding 3 10, radius 7, 1px --line, app 12/12.5 --text (hovered --fill-ghost-hover)
 */
function InterruptChoices({ calls, withMessage, onPick, onCancel }: { calls: readonly ProgramCall[]; withMessage: boolean; onPick: (call: ProgramCall | null) => void; onCancel: () => void }): JSX.Element {
  const t = useTokens();
  const choice = (key: string, label: string, onPress: () => void, title?: string): JSX.Element => (
    <Press key={key} onPress={onPress} {...(title !== undefined ? { title } : {})} paddingVertical={3} paddingHorizontal={10} borderRadius={7} borderWidth={1} borderStyle="solid" borderColor={t.v("line") as never} box={({ hovered }) => ({ backgroundColor: hovered ? t.v("fill-ghost-hover") : "transparent" })}>
      <Txt spec={{ voice: "app", scale: 12 / 12.5, color: "text" }} numberOfLines={1}>
        {label}
      </Txt>
    </Press>
  );
  return (
    <View flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={8} rowGap={4} width="100%" maxWidth={900} alignSelf="center" marginTop={8} paddingVertical={5} paddingHorizontal={12} borderRadius={8} backgroundColor={t.mix(t.v("bad"), 10, "transparent") as never}>
      <Txt spec={{ voice: "app", scale: 12 / 12.5, color: "bad" }} flexShrink={1}>
        {withMessage ? "Interrupt which, with your message?" : "Interrupt which?"}
      </Txt>
      {calls.map((call) => choice(call.instanceId, call.label, () => onPick(call), call.fn))}
      {choice("all", "All of them", () => onPick(null))}
      <View marginLeft="auto">{choice("cancel", "Cancel", onCancel)}</View>
    </View>
  );
}

/**
 * A press or a key inside the thread — its transcript or its composer — is the person looking at it. A
 * capture, so whatever the press is on still gets it; nothing while there is nothing to let go.
 */
function lookProps(looked: (() => void) | undefined): Record<string, unknown> {
  if (looked === undefined) return {};
  return isWeb
    ? { onPointerDownCapture: looked, onKeyDownCapture: looked }
    : {
        onStartShouldSetResponderCapture: () => {
          looked();
          return false;
        },
        // JaiRA for Windows' keys; a phone has none to hear.
        onKeyDownCapture: looked,
      };
}

/**
 * What stands over a conversation's transcript (how it was placed), in its column. A transcript in a
 * column of its own has 12 above its first row (`SessionTranscript`'s padding), which this takes back. One
 * drawn flat on a page, each block a slice of the sheet (`FlatPageContext`), has none: taken back there, the
 * slice under this one was drawn 12 over its foot, and covered the bottom of the placement's "Every step"
 * (2026-12-08, on Windows and in Electron alike).
 */
function OverTranscript({ children }: { children: ReactNode }): JSX.Element {
  const flat = useContext(FlatPageContext) !== null;
  return (
    <View paddingTop={12} paddingHorizontal={16} {...(flat ? {} : { marginBottom: -12 })} minWidth={0}>
      {children}
    </View>
  );
}
