import type { EnvironmentView, RunTarget } from "@jaira/shared/browser";
import type { ChatSurface } from "@jaira/ui/chatSurface";
import { stageOf, type EnvironmentStage } from "@jaira/ui/environmentModel";
import { useEnvironment } from "@jaira/ui/environmentStore";
import { sameContent, useSteadyHandlers } from "@mist-weaver-framework/ui";
import { useRef } from "react";

/**
 * The open conversation's shell environment, for whatever shows it — the bar under the composer, the
 * chip beside the title, the start page's sentence: where it can run (`environmentStore.ts`), which
 * stage it is in (`stageOf`), and the verb that chooses where — before it starts, while it waits, and
 * once it runs, by moving it.
 */
export function useChatEnvironment(surface: Pick<ChatSurface, "taskId" | "project" | "queued" | "runOn" | "detail" | "onRunOn" | "onMove">): {
  view: EnvironmentView | undefined;
  stage: EnvironmentStage;
  /** Choose where it runs: before it starts or while it waits, or — once it runs — move it there. */
  onChoose: ((target: RunTarget | undefined) => void) | undefined;
  /** Whether "Automatic" is a choice: not for a conversation that runs somewhere already. */
  automatic: boolean;
} {
  const project = surface.project ?? undefined;
  const view = useEnvironment(project);
  const now = stageOf({ taskId: surface.taskId, project, queued: surface.queued, runOn: surface.runOn, detail: surface.detail });
  // The stage as one object while it says the same, and the verb as one function: this is read at every
  // draw of the thread (a reply streaming is a draw per chunk), and what is under it (the bar's tray in the
  // composer) is drawn again only for a stage or a verb that is new (2026-12-19).
  const kept = useRef(now.stage);
  if (!sameContent(kept.current, now.stage)) kept.current = now.stage;
  const stage = kept.current;
  // A conversation that has started is MOVED (decision 0013 ruling 7, the person: "move it there").
  const { onMove, taskId } = surface;
  const acts = useSteadyHandlers({
    onRunOn: surface.onRunOn,
    move: (target: RunTarget | undefined): void => {
      if (target !== undefined && taskId !== null && project !== undefined) onMove(taskId, project, target);
    },
  });
  const moves = stage.kind === "running" && taskId !== null && project !== undefined;
  return { view, stage, onChoose: now.choosable ? acts.onRunOn : moves ? acts.move : undefined, automatic: stage.kind !== "running" };
}
