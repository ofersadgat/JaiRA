import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type JSX, type ReactNode } from "react";
import { View, isWeb } from "@tamagui/core";
import type { AskedModel } from "@jaira/shared/browser";
import { answersLayoutOf, answersWidthOf, answeredBy, askNamesOf, heldTo, columnsFit, OWN_MODEL, roundAt, tookOf, type AnswersLayout, type AskName, type Comparison } from "@jaira/ui/askedModels";
import type { ChatSurface } from "@jaira/ui/chatSurface";
import type { PickModel } from "@jaira/ui/composerCards";
import { useChatThread, type ChatThreadModel } from "@jaira/ui/chatThreadModel";
import { durationWords } from "@jaira/ui/panelViewsModel";
import { askingCallIdOf, CallGateContext, CallInterruptContext } from "@jaira/ui/programCalls";
import { useLiveTurnOf } from "@jaira/ui/taskRun";
import type { TranscriptEntry } from "@jaira/ui/transcript";
import { useView } from "@jaira/ui/useView";
import { ApprovalAskContext } from "@jaira/ui/workSummaryContext";
import { tip } from "@mist-weaver-framework/ui";
import { Press, Txt, edge, useLook, useTokens } from "@mist-weaver-framework/ui";
import { BandLayout } from "../panel/BandLayout";
import { GateSurface } from "../panel/Gate";
import { AgentHostContext } from "../panel/AgentRail";
import { OutcomeHostContext, StartedTaskHostContext } from "../panel/outcomeHost";
import { Transcript } from "../panel/SessionTranscript";
import { SubagentHostContext } from "../panel/subagentHost";
import { BrandIcon } from "../settings/bits";
import { Asks } from "./Asks";
import { AskSpot } from "./askSpot";
import { EarlierContext } from "./earlier";
import { FlatPageContext } from "./Paper";
import { usePhone } from "../../app/phone";
import { usePaneChatSurface } from "./surface";
import { WaitingHost } from "./Waiting";

/**
 * The answers of the models one message was asked of (decision 0040), under the message, across the
 * conversation's page. The conversation's own is first; each other is read from the copy of the
 * conversation that model answers in. How it looks:
 *
 *   the band           centred, 12 above; beside each other as wide as 560 an answer, as tabs the
 *                      thread's 900. Two are beside each other and more are tabs, until the switch says
 *                      otherwise; on a phone, and where an answer would be under 260, tabs (`BandLayout`)
 *   an answer          a sheet: --panel, 1px --line, radius 12 (under its tab, its corner there square)
 *   whose it is        row, gap 7, padding 11 14 0, app 12/12.5: the brand 13, the name 600 --text, its
 *                      route and level --dim, and at the right how long it took, --dim, tabular. Under a
 *                      tab, which has the name: the rest of it alone
 *   what it said       the transcript, padding 8 14 10; what its agent asks under it
 *   the choice         on the last message's answers: padding 0 14 14, a button 30 tall (a phone's 36),
 *                      1px --line, radius 8, app 12/12.5 500, "Continue with this one"
 */

// --- each other model's thread, read once ------------------------------------------------------------------

/** One copy of the conversation, as its columns read it. */
interface Answering {
  m: ChatThreadModel;
  surface: ChatSurface;
  /** Its copy is gone, or cannot be read. */
  failed: string | undefined;
}

/** What is known of every copy on the page: written by its feed, read by its columns. */
class AnswerFeeds {
  private readonly held = new Map<string, Answering>();
  private readonly listeners = new Set<() => void>();
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  get(task: string): Answering | undefined {
    return this.held.get(task);
  }
  put(task: string, value: Answering | undefined): void {
    if (value === undefined) this.held.delete(task);
    else this.held.set(task, value);
    for (const listener of [...this.listeners]) listener();
  }
}

const FeedsContext = createContext<AnswerFeeds | null>(null);

function useAnswering(task: string | undefined): Answering | undefined {
  const feeds = useContext(FeedsContext);
  const subscribe = feeds?.subscribe ?? NO_SUBSCRIBE;
  const read = (): Answering | undefined => (task === undefined ? undefined : feeds?.get(task));
  return useSyncExternalStore(subscribe, read, read);
}

const NO_SUBSCRIBE = () => () => undefined;
const NO_MODELS: readonly PickModel[] = [];

/**
 * The copies whose answers are on the page, each read once however many of the page's messages it
 * answered, and followed as it writes. The feeds draw nothing and stand beside the page, so a model added
 * or let go never mounts the page again.
 */
export function AnswerSources({ asked, project, onOpen, children }: { asked: readonly AskedModel[]; project: string | undefined; onOpen: ChatSurface["onOpen"]; children: ReactNode }): JSX.Element {
  const [feeds] = useState(() => new AnswerFeeds());
  return (
    <FeedsContext.Provider value={feeds}>
      {asked.map((one) => (
        <AnswerFeed key={one.task} task={one.task} project={project} feeds={feeds} onOpen={onOpen} />
      ))}
      {children}
    </FeedsContext.Provider>
  );
}

function AnswerFeed({ task, project, feeds, onOpen }: { task: string; project: string | undefined; feeds: AnswerFeeds; onOpen: ChatSurface["onOpen"] }): null {
  const detail = useView("task:detail", useMemo(() => ({ taskId: task }), [task]));
  const conversation = useView("task:conversation", useMemo(() => ({ taskId: task }), [task]));
  const liveTurn = useLiveTurnOf(task, project);
  const surface = usePaneChatSurface(task, project, { detail: detail.value ?? null, conversation: conversation.value ?? null, liveTurn }, onOpen);
  const jump = useRef<() => void>(() => undefined);
  const m = useChatThread(surface, jump);
  const failed = detail.value === undefined ? detail.error : undefined;
  useLayoutEffect(() => feeds.put(task, { m, surface, failed }));
  useLayoutEffect(() => () => feeds.put(task, undefined), [feeds, task]);
  return null;
}

// --- the band ----------------------------------------------------------------------------------------------

/** The page's own thread, whose answers are the first of each band. */
export interface OwnAnswers {
  m: ChatThreadModel;
  /** What the conversation's next message is asked of: its model where a record does not say (`answeredBy`). */
  model: string;
  effort?: string | undefined;
  live: ChatThreadModel["afterglow"];
  asking: ReactNode;
}

export function Answers({
  own,
  k,
  question,
  entries,
  asked,
  last,
  onContinue,
}: {
  own: OwnAnswers;
  /** Which message, as `AskedModel` counts them. */
  k: number;
  question: TranscriptEntry | undefined;
  /** The conversation's own answer to it. */
  entries: TranscriptEntry[];
  asked: readonly AskedModel[];
  /** The conversation's last message: what is arriving is drawn here. */
  last: boolean;
  /** Choose one, by its task. Absent once one was, and on a message another followed. */
  onContinue?: ((task: string) => void) | undefined;
}): JSX.Element {
  const phone = usePhone();
  const feeds = useContext(FeedsContext);
  const [chosen, setChosen] = useState<AnswersLayout | null>(null);
  const [tab, setTab] = useState(0);
  const [room, setRoom] = useState(0);
  // Whose each is: by the call that answered, else what it was last asked under.
  const read = (): string => JSON.stringify(asked.map((one) => whoAnswered(one, feeds?.get(one.task), k)));
  const others = useSyncExternalStore(feeds?.subscribe ?? NO_SUBSCRIBE, read, read);
  const mine = answeredBy(question, own.m.thread?.calls, own.m.records) ?? { model: own.model, ...(own.effort !== undefined ? { effort: own.effort } : {}) };
  const models = own.m.plan?.available.models ?? NO_MODELS;
  const called = own.m.plan?.effective.names;
  // Each one's permission set is said where any has its own.
  const ownSet = asked.some((one) => one.permissions !== undefined) ? heldTo(own.m.overrides.permissionSet) : undefined;
  const names = useMemo(() => askNamesOf([{ id: OWN_MODEL, ...mine, permissions: ownSet }, ...(JSON.parse(others) as Array<{ id: string; model: string; effort?: string; permissions?: string }>)], models, called), [mine.model, mine.effort, others, models, called, ownSet]); // eslint-disable-line react-hooks/exhaustive-deps
  const count = names.length;
  const layout = answersLayoutOf(count, phone || !columnsFit(room, count), chosen);
  return (
    <View width="100%" alignSelf="center" maxWidth={answersWidthOf(layout, count)} marginTop={12} minWidth={0} onLayout={(e) => setRoom(e.nativeEvent.layout.width)}>
      <BandLayout
        keys={[own.m.taskId, ...asked.map((one) => one.task)]}
        look={layout}
        onLook={setChosen}
        switchTop={layout === "columns" ? -12 : -2}
        shown={tab}
        onShow={setTab}
        fixed={phone || !columnsFit(room, count)}
        tab={(i, on) => <AnswerTab name={names[i]!} on={on} />}
        sheet={(i, tabbed) => {
          const one = asked[i - 1];
          return (
            <Page key={one?.task ?? own.m.taskId}>
              {one === undefined ? (
                <Sheet name={names[0]!} tabbed={tabbed} at={i} took={last && own.m.answering ? undefined : tookOf(question, entries)} onContinue={onContinue !== undefined ? () => onContinue(own.m.taskId) : undefined}>
                  <Transcript
                    session={own.m.thread?.session ?? null}
                    entries={entries}
                    {...(last ? { live: own.live, working: own.m.answering } : {})}
                    empty={last && own.m.answering ? "Working…" : "It said nothing."}
                    artifacts={own.m.artifacts}
                    scope={own.m.taskId}
                    padding={BODY}
                    rails
                    agentRail
                  />
                  {last ? own.asking : null}
                </Sheet>
              ) : (
                <OtherAnswer one={one} name={names[i]!} k={k} last={last} tabbed={tabbed} at={i} onContinue={onContinue !== undefined ? () => onContinue(one.task) : undefined} />
              )}
            </Page>
          );
        }}
      />
    </View>
  );
}

const BODY = [8, 14, 10, 14] as const;

function whoAnswered(one: AskedModel, feed: Answering | undefined, k: number): { id: string; model: string; effort?: string; permissions?: string } {
  const round = feed === undefined ? undefined : roundAt(feed.m.entries, feed.m.thread, k);
  const by = round === undefined || feed === undefined ? undefined : answeredBy(round.question, feed.m.thread?.calls, feed.m.records);
  const effort = by !== undefined ? by.effort : one.reasoning?.effort;
  return { id: one.task, model: by?.model ?? one.model ?? feed?.m.plan?.effective.model ?? "", ...(effort !== undefined ? { effort } : {}), ...(one.permissions !== undefined ? { permissions: one.permissions } : {}) };
}

/** Off the page's own ways of drawing a thread: an answer is drawn whole, in its sheet, not in slices of the page's. */
function Page({ children }: { children: ReactNode }): JSX.Element {
  return (
    <FlatPageContext.Provider value={null}>
      <EarlierContext.Provider value={null}>{children}</EarlierContext.Provider>
    </FlatPageContext.Provider>
  );
}

/** Another model's answer, out of its copy of the conversation, with what it asks and why it has none. */
function OtherAnswer({ one, name, k, last, tabbed, at, onContinue }: { one: AskedModel; name: AskName; k: number; last: boolean; tabbed: boolean; at: number; onContinue: (() => void) | undefined }): JSX.Element {
  const feed = useAnswering(one.task);
  const m = feed?.m;
  const round = useMemo(() => (m === undefined ? undefined : roundAt(m.entries, m.thread, k)), [m?.entries, m?.thread, k]); // eslint-disable-line react-hooks/exhaustive-deps
  const surface = feed?.surface;
  const gate = surface?.gate;
  const onGate = surface?.onGate;
  const instances = surface?.detail?.instances;
  // A gate one of its calls asked is drawn at that call's row; one with no row here, under the answer.
  const gateCall = gate === undefined ? undefined : (gate.callId ?? (instances !== undefined ? askingCallIdOf(instances) : undefined));
  const gateHere = gateCall !== undefined && round?.answer.some((entry) => entry.kind === "tool" && entry.callId === gateCall) === true;
  const gateAt = useMemo(
    () =>
      gate === undefined || onGate === undefined || !gateHere
        ? undefined
        : (callId: string): ReactNode | undefined =>
            callId === gateCall ? (
              <AskSpot key={gate.requestId} id={gate.requestId}>
                <GateSurface pending={gate} onSubmit={(value) => onGate(gate.requestId, value)} plain />
              </AskSpot>
            ) : undefined,
    [gate, onGate, gateHere, gateCall],
  );
  if (feed?.failed !== undefined) return <Sheet name={name} tabbed={tabbed} at={at}><Said>{`This answer could not be read: ${feed.failed}`}</Said></Sheet>;
  if (m === undefined || surface === undefined || (m.reading && m.entries.length === 0)) return <Sheet name={name} tabbed={tabbed} at={at}><Said>Reading…</Said></Sheet>;
  const waiting = last && m.waitingHere.length > 0;
  const wrong = last && m.error !== null && !m.answering ? m.error : null;
  const working = last && m.answering;
  return (
    // What the page's rows reach for is the conversation's own: another model's are its copy's.
    <OutcomeHostContext.Provider value={undefined}>
      <StartedTaskHostContext.Provider value={undefined}>
        <SubagentHostContext.Provider value={undefined}>
          <AgentHostContext.Provider value={undefined}>
            <ApprovalAskContext.Provider value={last ? m.askValue : undefined}>
              <CallInterruptContext.Provider value={working ? m.interruptCall : undefined}>
                <CallGateContext.Provider value={gateAt}>
                  <Sheet name={name} tabbed={tabbed} at={at} took={working ? undefined : tookOf(round?.question, round?.answer ?? [])} onContinue={onContinue}>
                    {round === undefined ? (
                      waiting || wrong !== null ? null : <Said>{m.answering ? "Still on the message before this one…" : "Not asked yet…"}</Said>
                    ) : round.answer.length === 0 && (waiting || wrong !== null) ? null : (
                      <Transcript
                        session={m.thread?.session ?? null}
                        entries={round.answer}
                        {...(last ? { live: surface.live ?? m.afterglow, working } : {})}
                        empty={working ? "Working…" : "It said nothing."}
                        artifacts={m.artifacts}
                        scope={m.taskId}
                        padding={BODY}
                        rails
                        agentRail
                      />
                    )}
                    {last ? <Asks surface={surface} gate={gateHere ? undefined : gate} approval={m.approvalInThread ? undefined : surface.approval} question={surface.question} /> : null}
                    {waiting ? <WaitingHost items={m.waitingHere} /> : null}
                    {wrong !== null ? <Said bad>{wrong}</Said> : null}
                  </Sheet>
                </CallGateContext.Provider>
              </CallInterruptContext.Provider>
            </ApprovalAskContext.Provider>
          </AgentHostContext.Provider>
        </SubagentHostContext.Provider>
      </StartedTaskHostContext.Provider>
    </OutcomeHostContext.Provider>
  );
}

const SMALL = { voice: "app" as const, scale: 12 / 12.5 };

/** One line in place of an answer. */
function Said({ children, bad = false }: { children: string; bad?: boolean }): JSX.Element {
  return (
    <Txt spec={{ ...SMALL, color: bad ? "bad" : "dim" }} paddingHorizontal={14} paddingTop={8} paddingBottom={12}>
      {children}
    </Txt>
  );
}

function Sheet({ name, tabbed, at, took, onContinue, children }: { name: AskName; tabbed: boolean; at: number; took?: number | undefined; onContinue?: (() => void) | undefined; children: ReactNode }): JSX.Element {
  const t = useTokens();
  const phone = usePhone();
  const dark = useLook().scheme === "dark";
  const time = took !== undefined ? durationWords(took) : undefined;
  return (
    <View
      minWidth={0}
      backgroundColor={t.v("panel") as never}
      borderRadius={12}
      {...(tabbed && at === 0 ? { borderTopLeftRadius: 0 } : {})}
      {...(edge(t, { top: 1, right: 1, bottom: 1, left: 1 }) as object)}
      // In a browser alone, as the page's own sheet (`Paper.tsx`): react-native-windows draws it square, and
      // its corners stood out grey behind the rounded ones.
      {...((isWeb ? { boxShadow: dark ? "0px 1px 3px rgba(0, 0, 0, 0.35)" : "0px 1px 3px rgba(15, 20, 30, 0.06)" } : {}) as object)}
    >
      <View flexDirection="row" alignItems="center" gap={7} minWidth={0} paddingTop={11} paddingHorizontal={14}>
        {tabbed ? (
          <Txt spec={{ ...SMALL, color: "dim", tabular: true }} ellip minWidth={0} flexShrink={1}>
            {[name.sub, name.permissions, time].filter((word) => word !== undefined && word !== "").join(" · ")}
          </Txt>
        ) : (
          <>
            <BrandIcon name={name.maker} size={13} ink="tok-hint" />
            <Txt spec={{ ...SMALL, weight: 600, color: "text" }} ellip minWidth={0} flexShrink={1} {...(tip(name.model) as object)}>
              {name.name}
            </Txt>
            <Txt spec={{ ...SMALL, color: "dim" }} ellip minWidth={0} flexShrink={2} flexGrow={1}>
              {[name.sub, name.permissions].filter((word) => word !== undefined && word !== "").join(" · ")}
            </Txt>
            {time !== undefined ? (
              <Txt spec={{ ...SMALL, color: "dim", tabular: true }} flexShrink={0} numberOfLines={1}>
                {time}
              </Txt>
            ) : null}
          </>
        )}
      </View>
      {children}
      {onContinue !== undefined ? (
        <View flexDirection="row" paddingHorizontal={14} paddingBottom={14}>
          <Press
            onPress={onContinue}
            label={`Continue with ${name.name}${name.tag !== undefined ? `, ${name.tag}` : ""}`}
            title="The conversation goes on with this answer alone; the others stay here to read"
            height={phone ? 36 : 30}
            paddingHorizontal={12}
            alignItems="center"
            justifyContent="center"
            borderWidth={1}
            borderStyle="solid"
            borderRadius={8}
            borderColor={t.v("line") as never}
            box={({ hovered }) => ({ backgroundColor: hovered ? t.v("fill-ghost-hover") : "transparent" })}
          >
            <Txt spec={{ ...SMALL, weight: 500, color: "text" }} numberOfLines={1}>
              Continue with this one
            </Txt>
          </Press>
        </View>
      ) : null}
    </View>
  );
}

function AnswerTab({ name, on }: { name: AskName; on: boolean }): JSX.Element {
  return (
    <View flexDirection="row" alignItems="center" gap={7} minWidth={0}>
      <BrandIcon name={name.maker} size={13} ink="tok-hint" />
      <Txt spec={{ ...SMALL, weight: on ? 600 : 400, color: on ? "text" : "dim" }} ellip minWidth={0} flexShrink={1} {...(tip(`${name.model} · ${name.sub}`) as object)}>
        {name.name}
      </Txt>
      {name.tag !== undefined ? (
        <Txt spec={{ ...SMALL, color: "dim" }} numberOfLines={1} flexShrink={0}>
          {name.tag}
        </Txt>
      ) : null}
    </View>
  );
}

/**
 * After messages asked of several models, one of whose answers was chosen: that they were, and the other
 * answers back. A line across the page, 900 at most: centred, 12 above, app 11.5/12.5 --dim, the word --accent.
 */
export function AskedMark({ comparison, shown, onShow }: { comparison: Comparison; shown: boolean; onShow: (shown: boolean) => void }): JSX.Element {
  const words = { voice: "app" as const, scale: 11.5 / 12.5 };
  return (
    <View width="100%" maxWidth={900} alignSelf="center" alignItems="center" marginTop={12}>
      <Press onPress={() => onShow(!shown)} {...({ "aria-expanded": shown } as object)} flexDirection="row" alignItems="center" gap={6} paddingVertical={3} paddingHorizontal={10} borderRadius={7}>
        <Txt spec={{ ...words, color: "dim" }} numberOfLines={1}>
          {`Asked ${comparison.members.length + 1} models`}
        </Txt>
        <Txt spec={{ ...words, weight: 500, color: "accent" }} numberOfLines={1}>
          {shown ? "Hide the others" : "Show"}
        </Txt>
      </Press>
    </View>
  );
}
