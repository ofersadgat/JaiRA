import { useState, type JSX } from "react";
import { View as RNView } from "react-native";
import { View } from "@tamagui/core";
import type { ChatSurface } from "@jaira/ui/chatSurface";
import { chatTitleOf } from "@jaira/ui/chatListModel";
import { barFactsOf, titleChipOf } from "@jaira/ui/environmentModel";
import type { FloatRect } from "@jaira/ui/floatPlace";
import { NO_DRAG, NO_STACK, Press, Txt } from "@mist-weaver-framework/ui";
import { useTokens } from "@mist-weaver-framework/ui";
import { MachineIcon } from "../MachineIcon";
import { Icon } from "../panel/Icon";
import { useAnchorRect } from "./ComposerCards";
import { EnvironmentList } from "./EnvironmentBar";
import { useChatEnvironment } from "./environment";
import { childRunsOf, keysTo, waitCountsByLevel, waitsOf } from "@jaira/ui/childRunModel";
import { liveChainOfApproval } from "@jaira/ui/subagentModel";
import { CrumbBar } from "../Crumbs";

/**
 * The open conversation's name in the title bar: where the other rooms put their address, set as the
 * address's last crumb is — and beside it where the conversation runs (decision 0013 §5): the machine's
 * icon and `machine / workspace`, the same choice the bar under the composer states. Pressed, it opens
 * the same list: before the first message or while it waits, a choice is where it runs; once it runs, a
 * choice moves it there (decision 0013 ruling 7).
 * How it looks:
 *
 *   the title           row, centred, gap 7, padding 0 16; app 600 13/12.5, line 1.3, --text; it gives
 *                       way to the bar's width, and the name is cut with an ellipsis
 *   its glyph           14 square, --dim
 *   where it runs       a chip, 3 after the title: row, centred, gap 7, padding 2 9 2 7, 1px --line
 *                       (dashed while nothing is decided), round; the machine's icon 14, its words app
 *                       11/12.5 --text (--dim while nothing is decided), a ⌄ 11 when it opens the list;
 *                       hovered --fill-ghost-hover
 */
export function ChatTitle({ surface }: { surface: Pick<ChatSurface, "conversations" | "taskId" | "project" | "queued" | "runOn" | "detail" | "onRunOn" | "onMove" | "walkedInto" | "onWalkInto" | "walkedChain" | "onWalkIntoSubagent" | "live" | "gate" | "approval" | "question"> }): JSX.Element {
  const t = useTokens();
  const env = useChatEnvironment(surface);
  const chip = titleChipOf(barFactsOf(env.view, env.stage));
  const [ref, measure] = useAnchorRect();
  const [open, setOpen] = useState<FloatRect | null>(null);
  const opens = chip !== undefined && chip.open && env.onChoose !== undefined;
  const target = env.stage.kind === "choosing" ? env.stage.target : env.stage.kind === "running" ? { project: env.stage.project } : env.stage.queued.target;
  const inside =
    chip === undefined ? null : (
      <>
        <MachineIcon face={chip.face} size={14} ground="panel" />
        <Txt spec={{ voice: "app", scale: 11 / 12.5, color: chip.dashed ? "dim" : "text" }} numberOfLines={1}>
          {chip.text}
        </Txt>
        {opens ? <Icon name="chevron" size={11} color={String(t.v("dim"))} /> : null}
      </>
    );
  const title = chatTitleOf(surface.conversations, surface.taskId);
  const walked = surface.walkedInto !== undefined ? childRunsOf(surface.detail?.instances).find((run) => run.instanceId === surface.walkedInto) : undefined;
  const walkedKey = walked !== undefined ? (walked.childKey ?? walked.stateId) : undefined;
  const counts = walkedKey !== undefined ? waitCountsByLevel(waitsOf({ instances: surface.detail?.instances, gate: surface.gate, approval: surface.approval, question: surface.question }), [walkedKey]) : [];
  // Walked into subagents: the conversation, then a crumb per subagent walked through, each going back
  // to its level and carrying how many things wait inside it. The title bar holds no transcript, so the
  // approval's subagent is read off the live turn (`liveChainOfApproval`); an approval is the one wait a
  // subagent has.
  const chain = surface.walkedChain ?? [];
  const asking = chain.length > 0 ? liveChainOfApproval(surface.live?.sidechains, surface.approval?.requestId) : undefined;
  const waitingIn = (depth: number): number => (depth === 0 ? (surface.approval !== undefined ? 1 : 0) : asking !== undefined && chain.slice(0, depth).every((step, i) => asking[i] === step.call) ? 1 : 0);
  // A run's subagent: the run the conversation started is a crumb between them, going back into the run.
  const hostRun = chain[0]?.host !== undefined ? childRunsOf(surface.detail?.instances).find((run) => keysTo([run], chain[0]!.host!) !== undefined) : undefined;
  const chainCrumbs: Parameters<typeof CrumbBar>[0]["crumbs"] = [
    { text: title, kind: "run", title: "back to the conversation", go: () => surface.onWalkIntoSubagent(null), wide: true, ...(waitingIn(0) > 0 ? { counts: { waiting: waitingIn(0) } } : {}) },
    ...(hostRun !== undefined ? [{ text: hostRun.childKey ?? hostRun.stateId, kind: "run" as const, title: `back to the run of ${hostRun.stateId}`, go: () => surface.onWalkInto(hostRun.instanceId) }] : []),
    ...chain.map((step, i) => ({
      text: step.name,
      kind: "run" as const,
      title: i === chain.length - 1 ? "the subagent this conversation's agent started" : `back to ${step.name}`,
      ...(i < chain.length - 1 ? { go: () => surface.onWalkIntoSubagent(chain.slice(0, i + 1)) } : {}),
      ...(waitingIn(i + 1) > 0 ? { counts: { waiting: waitingIn(i + 1) } } : {}),
    })),
  ];
  const box = { flexDirection: "row", alignItems: "center", gap: 7, paddingVertical: 2, paddingLeft: 7, paddingRight: 9, borderWidth: 1, borderStyle: chip?.dashed === true ? "dashed" : "solid", borderColor: t.v("line"), borderRadius: 999 } as const;
  return (
    <View flexDirection="row" alignItems="center" gap={7} flexShrink={1} minWidth={0} paddingHorizontal={16}>
      <Icon name="comment" size={14} color={String(t.v("dim"))} />
      {chain.length > 0 ? (
        <View flexShrink={1} minWidth={0} marginLeft={-12}>
          <CrumbBar crumbs={chainCrumbs} />
        </View>
      ) : walked !== undefined ? (
        // Walked into a run the conversation started: the conversation and the run as run crumbs, the
        // way the Tasks view's address draws a run walked into — the first goes back out. Each carries
        // what waits inside it, as the sidebar's pills; the conversation's name gives way last.
        <View flexShrink={1} minWidth={0} marginLeft={-12}>
          <CrumbBar
            crumbs={[
              { text: title, kind: "run", title: "back to the conversation", go: () => surface.onWalkInto(null), wide: true, ...(counts[0]! > 0 ? { counts: { waiting: counts[0]! } } : {}) },
              { text: walkedKey!, kind: "run", title: `the run of ${walked.stateId} this conversation started`, ...(counts[1]! > 0 ? { counts: { waiting: counts[1]! } } : {}) },
            ]}
          />
        </View>
      ) : (
        <Txt spec={{ voice: "app", scale: 13 / 12.5, weight: 600, lineHeight: 1.3 }} ellip flexShrink={1} minWidth={0}>
          {title}
        </Txt>
      )}
      {chip !== undefined ? (
        <RNView ref={ref} collapsable={false} style={{ flexShrink: 0, marginLeft: 3, ...NO_STACK, ...NO_DRAG } as never}>
          {opens ? (
            <Press onPress={() => measure((at) => setOpen((was) => (was === null ? at : null)))} label={env.stage.kind === "running" ? "Where this conversation runs: move it" : "Where this conversation runs"} {...({ "aria-expanded": open !== null } as object)} {...(box as object)} box={({ hovered }) => ({ backgroundColor: hovered || open !== null ? t.v("fill-ghost-hover") : "transparent" })}>
              {inside}
            </Press>
          ) : (
            <View testID="chat-where" {...(box as object)}>{inside}</View>
          )}
        </RNView>
      ) : null}
      {open !== null && env.view !== undefined && env.onChoose !== undefined ? (
        <EnvironmentList
          anchor={open}
          view={env.view}
          target={target}
          scope={{ automatic: env.automatic }}
          onChoose={(next) => {
            setOpen(null);
            env.onChoose?.(next);
          }}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </View>
  );
}
