import { useMemo, useState, type ReactNode, useRef } from "react";
import type { ApprovalScope, InstanceNode, PendingApproval, PendingInteraction, SessionView, WorkflowOutcome } from "@jaira/shared/browser";
import type { ApprovalAnswerExtras } from "@jaira/ui/approvalSurfaceTypes";
import type { ChatSurface } from "@jaira/ui/chatSurface";
import { childRunFor, childRunsOf, keysTo, runningStepOf, scopedWaits, stepsIn, waitsOf, type RunWait } from "@jaira/ui/childRunModel";
import { chainScopedWaits, endedAgentsOf, subagentOfApproval, subagentOfCall, subagentsOf, withSubagentWaits, type Subagent } from "@jaira/ui/subagentModel";
import { sidechainEntriesOf, type LiveTail, type TranscriptEntry } from "@jaira/ui/transcript";
import { secondsOf } from "@jaira/ui/workSummary";
import { useNow } from "@jaira/ui/workSummaryContext";
import { useRunContext } from "../run/runContext";
import { OutcomeHostContext } from "../panel/outcomeHost";
import { RunTranscript, type TranscriptSource } from "../panel/RunTranscript";
import { Transcript } from "../panel/SessionTranscript";
import { ChildRunLine, WaitPills, WAIT_PILLS_HEIGHT } from "./ChildRun";
import { StartedTaskLine, type NestHandle } from "./StartedTaskLine";
import { SidechainConversation } from "../run/SidechainConversation";
import { View } from "@tamagui/core";
import { nodeAt } from "@jaira/ui/trail";
import { LIVE_PILL_HEIGHT } from "./Paper";
import type { AgentHost } from "../panel/AgentRail";
import type { PanelEntry, SubagentWalkStep } from "@jaira/ui/panelStack";
import { subagentEntryOf, topOfPath } from "@jaira/ui/splitModel";
import { placeEntry } from "../../app/places";
import { splitView } from "../../app/viewState";
import { panelTop } from "../panel/panelBridge";

/** A subagent of the conversation walked into, and what is asked that is its own. */
export interface WalkedSubagent {
  sub: Subagent;
  approval?: { pending: PendingApproval; onDecide: (decision: "allow" | "deny" | "continue", scope: ApprovalScope, extras?: ApprovalAnswerExtras) => void };
  gate?: { pending: PendingInteraction; onGate: (value: unknown) => void };
}

/** "9:37 PM": when a wait began, on a pill. */
const shortClock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

const keyOf = (run: InstanceNode): string => run.childKey ?? run.stateId;
const live = (run: InstanceNode): boolean => run.endedAt === undefined && (run.status === "running" || run.status === "waiting_for_user" || run.status === "blocked");

function idsIn(node: InstanceNode): string[] {
  return [node.instanceId, ...node.children.flatMap(idsIn)];
}

/**
 * The runs a conversation started (`start_task`, decision 0005), wired into the Chat view: the line each
 * call left and the run nested under it (`outcomeHost`), the run walked into as the main view
 * (`walkedIn`), and the pills over the box that say what is waited for from where you stand (`pills`).
 *
 * A run's conversation is read from what the selected task already holds (`useRunContext`) cut to the
 * run: its own sessions and journal turns, so the run's page does not also draw the conversation's
 * turns as pieces of its own. The agent's approval or question is the run's when its instance is in the
 * run — drawn in the run's page — and the conversation's otherwise, drawn where the thread asks it.
 */
export function useChildRunHost(
  surface: ChatSurface,
  /** To the live edge; given an ask's request id, to that ask where the page draws it (`AgentPage`). */
  jump: (to?: string) => void,
  /** The conversation's own status pill, first in the pills' row (`appearance.conversation.liveStatus`). */
  lead: ReactNode | undefined,
  /** The conversation's own thread: where its subagents are (`subagentModel.ts`). */
  thread: { session: SessionView | null; entries: readonly TranscriptEntry[]; live: LiveTail | null; answering: boolean },
): {
  outcomeHost: ((outcome: WorkflowOutcome) => ReactNode | undefined) | undefined;
  /** A subagent's line under the call that started it, the way a run's is drawn (`subagentHost.ts`). */
  subagentHost: ((call: string) => ReactNode | undefined) | undefined;
  /** A task the conversation started of its own, under the call that started it (`StartedTaskLine`). */
  startedHost: (taskId: string, nest: NestHandle) => ReactNode | undefined;
  /** An agent's lane on the rail (`AgentRail.tsx`): what it is doing, and where it can be opened. */
  agentHost: AgentHost;
  /** A run walked into (its page), or a subagent of one; a subagent of the conversation's own is `walkedSub`. */
  walkedIn: ReactNode | null;
  /** The conversation's subagent walked into: drawn on the conversation's own page (`AgentPage`). */
  walkedSub: WalkedSubagent | null;
  pills: ReactNode | null;
  /** What the thread leaves free at its end so the pills cover none of it. */
  pillSpace: number;
  /** Whether the agent's approval, and its question, are the conversation's (so the thread draws them). */
  ownApproval: boolean;
  ownQuestion: boolean;
  /** Whether a gate an agent's tool call asked is the conversation's own call's — not a subagent's, whose page draws it. */
  ownGate: boolean;
} {
  const context = useRunContext();
  const detail = surface.detail;
  const instances = detail?.instances;
  const runs = useMemo(() => childRunsOf(instances), [instances]);
  // The surface as it is now, for what the hosts CALL (a press walks in, an answer is given): they are
  // kept while what they draw is the same (`hosts`, below), and the surface is made again far more often.
  const latest = useRef(surface);
  latest.current = surface;
  // The subagents the conversation's agent started, nested ones too, and which one an approval is asked by.
  const { session: threadSession, entries: threadEntries, live: threadLive, answering } = thread;
  const subagents = useMemo(() => {
    const chains = threadLive?.sidechains;
    return subagentsOf({
      entries: threadEntries,
      chainOf: (call) => sidechainEntriesOf(threadSession, call, chains?.[call], chains),
      streaming: new Set(Object.keys(chains ?? {})),
      ended: endedAgentsOf(threadLive?.entries),
      answering,
    });
  }, [threadSession, threadEntries, threadLive, answering]);
  const approvalSub = subagentOfApproval(subagents, surface.approval?.requestId);
  // A gate an agent's tool call asked (`git_push`'s publish question): the subagent whose call it is, if any.
  const gateSub = subagentOfCall(subagents, surface.gate?.callId);
  const waits = useMemo(
    () => withSubagentWaits(waitsOf({ instances, gate: surface.gate, approval: surface.approval, question: surface.question }), approvalSub, subagents, gateSub),
    [instances, surface.gate, surface.approval, surface.question, approvalSub, subagents, gateSub],
  );
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [focus, setFocus] = useState<{ instance: string; at: number } | undefined>(undefined);
  const [onScreen, setOnScreen] = useState<ReadonlySet<string> | undefined>(undefined);
  const now = useNow(runs.some(live) || [...subagents.values()].some((sub) => sub.running));
  // A subagent of a run the conversation started, walked into: its conversation is the run's, so the run
  // is where you stand for what waits (its scope), and the page reads the run's session.
  // A first step's host that is no run the conversation started is the conversation's own thread: a
  // subagent entry opened from its page names the instance it stands on, which is that thread's.
  const namedHost = surface.walkedChain?.[0]?.host;
  const hostRun = namedHost !== undefined ? runs.find((run) => keysTo([run], namedHost) !== undefined) : undefined;
  const runHost = hostRun !== undefined ? namedHost : undefined;
  const walked = surface.walkedInto !== undefined ? runs.find((run) => run.instanceId === surface.walkedInto) : hostRun;
  const scope = walked !== undefined ? [keyOf(walked)] : [];
  // The subagent walked into, while every call of the chain is still one this conversation holds.
  const walkedChain = runHost === undefined ? (surface.walkedChain ?? []).map((step) => step.call) : [];
  const walkedSub = walkedChain.length > 0 && walkedChain.every((call) => subagents.has(call)) ? subagents.get(walkedChain[walkedChain.length - 1]!) : undefined;
  /** A run's page going into a subagent of its own: walked into from the conversation, the run its first crumb. */
  const openRunSubagent = (node: InstanceNode, call: string, name: string): void => latest.current.onWalkIntoSubagent([{ call, name, host: node.instanceId }], { instanceId: node.instanceId, stateId: node.stateId });
  /** Where the conversation's own subagents are: its thread's instance. */
  const threadAt = threadSession !== null ? { instanceId: threadSession.instanceId, stateId: threadSession.stateId } : undefined;
  const chainOf = (sub: Subagent): SubagentWalkStep[] => sub.chain.map((call) => ({ call, name: subagents.get(call)?.name ?? "subagent" }));
  const walkInto = (sub: Subagent): void => latest.current.onWalkIntoSubagent(chainOf(sub), threadAt);
  const tookOf = (sub: Subagent): string =>
    sub.startedAt === undefined ? "" : `${secondsOf(Math.max(0, (sub.running ? now : (sub.lastAt ?? sub.startedAt)) - sub.startedAt))}${sub.running ? " so far" : ""}`;

  /** Whose the agent's ask is: a run's, by its instance, or the conversation's. */
  const askRun = (instanceId: string | undefined): InstanceNode | undefined => (instanceId === undefined ? undefined : runs.find((run) => keysTo([run], instanceId) !== undefined));
  const approvalRun = askRun(surface.approval?.instanceId);
  const questionRun = askRun(surface.question?.instanceId);

  /** A run's conversation, cut to the run, with the gate it asks and the agent asks that are its own. */
  const sourceOf = (run: InstanceNode): TranscriptSource => {
    const mine = new Set(idsIn(run));
    return {
      ...context,
      sessionHistory: context.sessionHistory.filter((ref) => mine.has(ref.instanceId)),
      conversation: context.conversation === null ? null : { ...context.conversation, turns: context.conversation.turns.filter((turn) => turn.instanceId === undefined || mine.has(turn.instanceId)) },
      ...(surface.project !== null ? { project: surface.project } : {}),
      ...(approvalRun?.instanceId === run.instanceId && surface.approval !== undefined && surface.onApproval !== undefined
        ? { approval: surface.approval, onApproval: (decision, scope, extras) => latest.current.onApproval?.(surface.approval!.requestId, decision, scope, extras) }
        : {}),
      ...(questionRun?.instanceId === run.instanceId && surface.question !== undefined && surface.onQuestion !== undefined
        ? { question: surface.question, onQuestion: (answers) => latest.current.onQuestion?.(surface.question!.requestId, answers) }
        : {}),
    } as TranscriptSource;
  };
  const gate = surface.gate !== undefined && surface.onGate !== undefined ? { gate: surface.gate, onGate: (value: unknown) => latest.current.onGate?.(surface.gate!.requestId, value) } : {};
  const took = (run: InstanceNode): string => `${secondsOf(Math.max(0, (run.endedAt ?? now) - run.startedAt))}${live(run) ? " so far" : ""}`;

  /** A press on a pill: the conversation's own wait is in its thread; a run's is in the run, at its step. */
  const go = (wait: RunWait): void => {
    if (wait.chain !== undefined) {
      const sub = subagents.get(wait.chain[wait.chain.length - 1]!);
      if (sub !== undefined) walkInto(sub);
      return;
    }
    const run = askRun(wait.instanceId);
    if (run === undefined) {
      surface.onWalkInto(null);
      setTimeout(() => jump(wait.requestId), 50);
      return;
    }
    if (surface.walkedInto !== run.instanceId) surface.onWalkInto(run.instanceId);
    setFocus({ instance: wait.instanceId, at: Date.now() });
  };

  const outcomeHost =
    detail === null || runs.length === 0
      ? undefined
      : (outcome: WorkflowOutcome): ReactNode | undefined => {
          const run = childRunFor(instances, outcome);
          if (run === undefined) return undefined;
          const own = scopedWaits(waits, [keyOf(run)]);
          const step = own.length === 0 ? runningStepOf(run) : undefined;
          const isOpen = open.has(run.instanceId);
          return (
            <ChildRunLine
              verb={outcome.verb}
              name={outcome.standsAt.split("/")[0] ?? outcome.standsAt}
              waits={own}
              running={step !== undefined ? { step: step.step, path: step.path.slice(1) } : undefined}
              steps={stepsIn(run)}
              took={took(run)}
              open={isOpen}
              onToggle={() =>
                setOpen((was) => {
                  const next = new Set(was);
                  if (next.has(run.instanceId)) next.delete(run.instanceId);
                  else next.add(run.instanceId);
                  return next;
                })
              }
              onWalkIn={() => latest.current.onWalkInto(run.instanceId)}
            >
              {isOpen ? (
                // A run inside the run answers for itself: the host's line is for the conversation's own calls.
                <OutcomeHostContext.Provider value={undefined}>
                  <RunTranscript detail={detail} parent={run} source={sourceOf(run)} {...gate} onOpenSidechain={openRunSubagent} nested />
                </OutcomeHostContext.Provider>
              ) : null}
            </ChildRunLine>
          );
        };

  /** A subagent under the call that started it: a run's line, its conversation opened in place under it. */
  const subagentHost =
    subagents.size === 0
      ? undefined
      : (call: string): ReactNode | undefined => {
          const sub = subagents.get(call);
          if (sub === undefined) return undefined;
          const own = chainScopedWaits(waits, sub.chain);
          const isOpen = open.has(call);
          return (
            <ChildRunLine
              verb={sub.kind ?? "agent"}
              name={sub.name}
              goTitle={`make ${sub.name}'s conversation the main view`}
              waits={own}
              running={own.length === 0 && sub.step !== undefined ? { step: sub.step.step, path: sub.step.path } : undefined}
              steps={sub.steps}
              took={tookOf(sub)}
              open={isOpen}
              onToggle={() =>
                setOpen((was) => {
                  const next = new Set(was);
                  if (next.has(call)) next.delete(call);
                  else next.add(call);
                  return next;
                })
              }
              onWalkIn={() => walkInto(sub)}
            >
              {isOpen ? <Transcript session={threadSession} entries={sub.entries} live={threadLive} working={sub.running} /> : null}
            </ChildRunLine>
          );
        };

  /** A task the conversation started of its own (decision 0029 §2): its line, and the task nested under it. */
  const startedHost = (taskId: string, nest: NestHandle): ReactNode | undefined => <StartedTaskLine taskId={taskId} project={surface.project ?? undefined} nest={nest} />;

  // An agent on the rail: what its line says, and the three places besides in place it opens in — the
  // main view (walked into, as a substate), a pane beside this one, the side panel.
  const split = splitView.use();
  const panelOnTop = panelTop.use();
  const agentEntry = (call: string, name: string): PanelEntry | undefined => {
    if (threadAt === undefined || surface.taskId === null || surface.taskId === undefined) return undefined;
    const sub = subagents.get(call);
    return subagentEntryOf(surface.taskId, surface.project ?? undefined, threadAt, sub !== undefined ? chainOf(sub) : [{ call, name }]);
  };
  const shownKeys = new Set([topOfPath(split.panes[1])?.key, panelOnTop?.key].filter((key): key is string => key !== undefined));
  const agentHost: AgentHost = {
    info: (call) => {
      const sub = subagents.get(call);
      if (sub === undefined) return undefined;
      const own = chainScopedWaits(waits, sub.chain);
      return {
        name: sub.name,
        ...(sub.kind !== undefined ? { kind: sub.kind } : {}),
        waits: own,
        ...(own.length === 0 && sub.step !== undefined ? { running: { step: sub.step.step, path: sub.step.path } } : {}),
        steps: sub.steps,
        took: tookOf(sub),
      };
    },
    walkIn: (call) => {
      const sub = subagents.get(call);
      if (sub !== undefined) walkInto(sub);
    },
    beside: (call, name) => {
      const entry = agentEntry(call, name);
      if (entry !== undefined) placeEntry("split", entry, false);
    },
    panel: (call, name) => {
      const entry = agentEntry(call, name);
      if (entry !== undefined) placeEntry("panel", entry, false);
    },
    litOf: (call) => {
      const key = threadSession !== null ? `subagent:${threadSession.instanceId}:${call}` : "";
      return { beside: topOfPath(split.panes[1])?.key === key, panel: panelOnTop?.key === key && shownKeys.has(key) };
    },
  };

  // What is waited for, from where you stand; while nothing is, the step a run in scope works on — or,
  // walked into a subagent, the call it is on. A run's scope holds no subagent's wait, nor the reverse.
  const here = walkedSub !== undefined ? chainScopedWaits(waits, walkedSub.chain) : scopedWaits(walked !== undefined ? waits.filter((wait) => wait.chain === undefined) : waits, scope);
  const working = here.length === 0 && walkedSub === undefined ? (walked !== undefined ? [walked] : runs).filter(live).map((run) => ({ run, step: runningStepOf(run) })).find((one) => one.step !== undefined) : undefined;
  // A subagent at work, while nothing waits and no run does: the one walked into, else the newest at the top.
  const busySub =
    here.length === 0 && working === undefined && walked === undefined
      ? walkedSub !== undefined
        ? walkedSub.running
          ? walkedSub
          : undefined
        : [...subagents.values()].filter((sub) => sub.chain.length === 1 && sub.running).pop()
      : undefined;
  const subRunning =
    busySub?.step !== undefined
      ? {
          step: busySub.step.step,
          path: walkedSub !== undefined ? busySub.step.path : [busySub.name, ...busySub.step.path],
          took: tookOf(busySub),
          onGo: () => walkInto(busySub),
        }
      : undefined;
  const running =
    subRunning !== undefined
      ? subRunning
      : working?.step !== undefined
      ? {
          step: working.step.step,
          path: working.step.path.slice(scope.length),
          took: secondsOf(Math.max(0, now - working.step.since)),
          onGo: () => {
            if (surface.walkedInto !== working.run.instanceId) surface.onWalkInto(working.run.instanceId);
            setFocus({ instance: working.step!.instanceId, at: Date.now() });
          },
        }
      : undefined;
  const showPills = here.length > 0 || running !== undefined;
  // Walked into a run, the run is the page: the conversation's own status is not drawn over it. Nor
  // beside the conversation's own wait, which says the same with its time (`RunWait.own`).
  const leading = walked === undefined && walkedSub === undefined && lead !== undefined && lead !== null && !here.some((wait) => wait.own === true) ? lead : undefined;
  const pills =
    showPills || leading !== undefined ? <WaitPills lead={leading} waits={here} running={running} {...(walked !== undefined ? { onScreen } : {})} clock={shortClock} onGo={go} /> : null;

  const hostNode = runHost !== undefined && detail !== null ? nodeAt(detail.instances, runHost) : undefined;
  const hostStep = surface.walkedChain?.[surface.walkedChain.length - 1];
  const walkedIn =
    hostRun !== undefined && hostNode !== undefined && hostStep !== undefined && detail !== null ? (
      // A run's subagent: the run's own session, the run's approval and a gate one of its calls asked
      // drawn in it when they are this subagent's (`SidechainConversation`).
      <View flex={1} minHeight={0} paddingBottom={showPills ? WAIT_PILLS_HEIGHT : 0}>
        <SidechainConversation
          step={{ instanceId: runHost!, stateId: hostNode.stateId, sidechain: hostStep.call, name: hostStep.name }}
          detail={detail}
          source={sourceOf(hostRun)}
          {...gate}
          onOpen={(node, call, name) =>
            surface.onWalkIntoSubagent([...(surface.walkedChain ?? []), { call, name, ...(node.instanceId !== runHost ? { host: node.instanceId } : {}) }], { instanceId: hostNode.instanceId, stateId: hostNode.stateId })
          }
        />
      </View>
    ) : walkedSub !== undefined ? null : walked === undefined || detail === null ? null : (
      <OutcomeHostContext.Provider value={undefined}>
        <RunTranscript
          detail={detail}
          parent={walked}
          source={sourceOf(walked)}
          {...gate}
          {...(focus !== undefined ? { focus } : {})}
          onHere={(_instance, seen) => setOnScreen(seen)}
          onOpenSidechain={openRunSubagent}
          bottomInset={showPills ? WAIT_PILLS_HEIGHT : 0}
        />
      </OutcomeHostContext.Provider>
    );

  /*
   * The three hosts, kept while nothing they read moves. They reach the transcript as contexts, and a
   * context that is a new function every render draws every row that reads it again: each keystroke in
   * the box, which redraws the conversation that holds the draft, and each word streamed in. What they
   * read is listed here — never `jump` or `lead`, which none of them touches.
   *
   * Of the surface, only what they draw: where the conversation is, what it asks, and whether an ask can
   * be answered. Not the surface itself, which is made again whenever anything of the room moves — the
   * list of conversations, another conversation chosen — and what the hosts call on it is read as it is
   * at the press (`latest`). Kept on the surface, choosing another conversation drew every tool row of
   * the one being left again, and opening one drew its rows again five times as its parts arrived (some
   * 2,000 component draws of an opening's 7,800 on Windows, 2026-12-02).
   */
  const canGate = surface.onGate !== undefined;
  const canApprove = surface.onApproval !== undefined;
  const canAnswer = surface.onQuestion !== undefined;
  // Each kept on what IT reads: the rows read the first three (every tool row asks whether it started a
  // run, a subagent or a task), and only the rail's agents read where an agent is shown beside — which
  // moves with every conversation chosen (`split`, `panelOnTop`).
  /* eslint-disable react-hooks/exhaustive-deps */
  const outcome = useMemo(() => outcomeHost, [surface.project, surface.gate, surface.approval, surface.question, canGate, canApprove, canAnswer, context, detail, runs, waits, open, now]);
  const subagent = useMemo(() => subagentHost, [subagents, waits, open, now, threadSession, threadLive]);
  const started = useMemo(() => startedHost, [surface.project]);
  const agent = useMemo(() => agentHost, [surface.taskId, surface.project, subagents, waits, now, threadSession, split, panelOnTop]);
  /* eslint-enable react-hooks/exhaustive-deps */
  const hosts = useMemo(() => ({ outcomeHost: outcome, subagentHost: subagent, agentHost: agent, startedHost: started }), [outcome, subagent, agent, started]);

  // The subagent walked into: the conversation's page draws it, as it draws the conversation's own agent
  // (`AgentPage`) — with the approval and the gate that are its own.
  const walkedPage: WalkedSubagent | null =
    walkedSub === undefined
      ? null
      : {
          sub: walkedSub,
          ...(approvalSub?.call === walkedSub.call && surface.approval !== undefined && surface.onApproval !== undefined
            ? { approval: { pending: surface.approval, onDecide: (decision, how, extras) => surface.onApproval!(surface.approval!.requestId, decision, how, extras) } }
            : {}),
          ...(gateSub?.call === walkedSub.call && surface.gate !== undefined && surface.onGate !== undefined
            ? { gate: { pending: surface.gate, onGate: (value: unknown) => surface.onGate!(surface.gate!.requestId, value) } }
            : {}),
        };

  return { ...hosts, walkedIn, walkedSub: walkedPage, pills, pillSpace: showPills ? WAIT_PILLS_HEIGHT : leading !== undefined ? LIVE_PILL_HEIGHT : 0, ownApproval: approvalRun === undefined && approvalSub === undefined, ownQuestion: questionRun === undefined, ownGate: surface.gate?.callId !== undefined && gateSub === undefined };
}
