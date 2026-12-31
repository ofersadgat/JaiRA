import { useMemo, useState, type JSX } from "react";
import { useWindowDimensions } from "react-native";
import { View } from "@tamagui/core";
import { ActivityBar } from "@mist-weaver-framework/threads-ui";
import { tip } from "@mist-weaver-framework/ui";
import { Press, Txt, landmark, useTokens } from "@mist-weaver-framework/ui";
import type { PendingApproval, PendingInteraction, PendingQuestion, ProjectSummary, ProjectTask } from "@jaira/shared/browser";
import { SHARED_SESSION } from "@jaira/shared/browser";
import { activityRowsOf, type ActivityTarget } from "@jaira/ui/activityRowsModel";
import { projectName } from "@jaira/ui/projects";
import { moreTitle, noticeMeta, noticeTitle, type ShownNotice } from "@jaira/ui/noticesModel";
import { ProjectChip } from "./ProjectChip";

/**
 * The activity bar at the foot of the window: the framework's `ActivityBar` (threads-ui) over the window's
 * run rows (`activityRowsModel.ts`). Closed, it is one line: what waits on you, what runs. Pressed, the
 * history opens UNDER it, like an accordion, and the window above gets shorter: what waits, each with
 * Open; what runs, each with Stop; then what ran before, by day. A row opens its chat or task where it
 * belongs. The newest unread notice stands at the bar's right end, with its ×, as it did on the inbox
 * strip this replaces (decision 0010 §4).
 *
 *   the notice      🔔, the project's chip, the text, its meta, "+N", and ×; at most 40% of the bar
 */
export function ActivityStrip({
  pending,
  approvals,
  questions,
  tasks,
  projects,
  hues,
  onOpen,
  onStop,
  notice,
  now = Date.now(),
  clock,
  startOpen = false,
  onOpenNotice,
  onDismissNotice,
}: {
  pending: PendingInteraction[];
  approvals: PendingApproval[];
  questions: PendingQuestion[];
  /** Every task the window holds: what runs and what ran, and the titles an ask is filed under. */
  tasks: readonly ProjectTask[];
  projects: ProjectSummary[];
  hues: Readonly<Record<string, string>>;
  onOpen: (target: ActivityTarget) => void;
  onStop: (target: ActivityTarget) => void;
  notice?: ShownNotice | undefined;
  now?: number;
  /** The time the bar's rows are read at (a specimen's); left out, its own clock, ticking while something runs. */
  clock?: number | undefined;
  /** Whether the history starts open (a specimen's). */
  startOpen?: boolean;
  onOpenNotice?: ((shown: ShownNotice["notice"]) => void) | undefined;
  onDismissNotice?: ((shown: ShownNotice["notice"]) => void) | undefined;
}): JSX.Element {
  const [open, setOpen] = useState(startOpen);
  const { height } = useWindowDimensions();
  const { rows, targets } = useMemo(() => activityRowsOf({ pending, approvals, questions, tasks, projects, now }), [pending, approvals, questions, tasks, projects, now]);
  const chipOf = (project: string): { label: string; hue: string; project?: string } => {
    const found = project === SHARED_SESSION ? projects.find((p) => p.kind === "shared") : projects.find((p) => p.project === project);
    if (project === SHARED_SESSION) return { label: found?.label ?? "Shared", hue: (found !== undefined ? hues[found.project] : undefined) ?? "var(--p0)" };
    return { label: found?.label ?? projectName(project), hue: hues[project] ?? "var(--p0)", project };
  };
  return (
    <View {...(landmark("contentinfo") as object)} flexShrink={0}>
      <ActivityBar
        rows={rows}
        open={open}
        onToggle={() => setOpen((was) => !was)}
        now={clock}
        maxHeight={Math.max(160, Math.round(height * 0.4))}
        onOpen={(row) => {
          const target = targets.get(row.id);
          if (target !== undefined) onOpen(target);
        }}
        onStop={(row) => {
          const target = targets.get(row.id);
          if (target !== undefined) onStop(target);
        }}
        empty="Nothing has run here yet. The tasks and conversations you start show here as they run, and after."
        end={notice !== undefined ? <NoticeItem shown={notice} chip={chipOf(notice.notice.project)} now={now} onOpen={onOpenNotice} onDismiss={onDismissNotice} /> : undefined}
      />
    </View>
  );
}

function NoticeItem({
  shown,
  chip,
  now,
  onOpen,
  onDismiss,
}: {
  shown: ShownNotice;
  chip: { label: string; hue: string; project?: string };
  now: number;
  onOpen?: ((notice: ShownNotice["notice"]) => void) | undefined;
  onDismiss?: ((notice: ShownNotice["notice"]) => void) | undefined;
}): JSX.Element {
  const t = useTokens();
  const { notice, more } = shown;
  const title = noticeTitle(notice);
  return (
    <View flexDirection="row" alignItems="center" gap={2} flexShrink={1} minWidth={0}>
      <Press
        onPress={() => onOpen?.(notice)}
        title={title}
        label={`Notice from ${chip.label}: ${title}`}
        flexDirection="row"
        alignItems="center"
        gap={6}
        minWidth={0}
        flexShrink={1}
        paddingVertical={2}
        paddingHorizontal={4}
        borderRadius={t.v("control-radius-sm") as never}
        box={({ hovered }) => ({ backgroundColor: hovered ? t.v("fill-ghost-hover") : "transparent" })}
      >
        <Txt spec={{ voice: "app", scale: (12 / 12.5) * 0.95, color: "dim" }} flexShrink={0}>
          🔔
        </Txt>
        <ProjectChip {...chip} />
        <Txt spec={{ voice: "app", scale: 12 / 12.5, color: "text" }} ellip minWidth={0} flexShrink={1}>
          {notice.text}
        </Txt>
        <Txt register="data-faint" spec={{ scale: 0.8 }} flexShrink={0}>
          {noticeMeta(notice, now)}
        </Txt>
        {more > 0 ? (
          <Txt register="app-secondary" flexShrink={0} {...(tip(moreTitle(more)) as object)}>
            +{more}
          </Txt>
        ) : null}
      </Press>
      <Press onPress={() => onDismiss?.(notice)} title="dismiss" label="Dismiss this notice" flexShrink={0} paddingHorizontal={6}>
        <Txt spec={{ voice: "app", scale: (12 / 12.5) * 1.05, color: "dim", lineHeight: 1.3 }}>×</Txt>
      </Press>
    </View>
  );
}
