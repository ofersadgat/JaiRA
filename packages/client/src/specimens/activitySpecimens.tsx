import { View } from "@tamagui/core";
import type { EventsNotice, PendingApproval, PendingInteraction, PendingQuestion, ProjectSummary, ProjectTask } from "@jaira/shared/browser";
import { ActivityStrip } from "@jaira/universal";
import type { Specimen } from "./registry";

/**
 * The activity bar at the window's foot (`ActivityStrip.tsx`, the framework's `ActivityBar` over
 * `activityRowsModel.ts`) as specimens, over two projects at a fixed time: a gate under a conversation's
 * lesson review, a command approval, a run going, and what ended today, yesterday and before.
 *
 *  - `activity-bar` — closed: what waits, what runs, and the newest unread notice at its right end.
 *  - `activity-bar-open` — the history open under it.
 *  - `activity-bar-idle` — nothing waits and nothing runs.
 */

const NOW = Date.parse("2026-12-14T15:30:00");
const ago = (minutes: number): number => NOW - minutes * 60_000;
const TOPO = "C:/code/topodiff";
const JAIRA = "C:/code/JaiRA";

const PROJECTS = [
  { project: TOPO, kind: "user", label: "topodiff", live: [{ taskId: "lesson", kind: "waiting", since: ago(42) }, { taskId: "site", kind: "running", since: ago(3) }] },
  { project: JAIRA, kind: "user", label: "JaiRA", live: [] },
] as unknown as ProjectSummary[];
const HUES = { [TOPO]: "var(--p2)", [JAIRA]: "var(--p4)" };

const task = (taskId: string, project: string, title: string, more: Partial<ProjectTask>): ProjectTask =>
  ({ taskId, project, title, status: "completed", workflow: "feature", createdAt: new Date(ago(90)).toISOString(), updatedAt: ago(60), ...more }) as unknown as ProjectTask;

const TASKS: ProjectTask[] = [
  task("vercel", TOPO, "Vercel build failure debugging", { workflow: "session", startedBy: { by: "chat" } as never, newsAt: ago(50) }),
  task("lesson", TOPO, "Lesson: investigate first", { status: "running", workflow: "lesson", origin: { kind: "started", taskId: "vercel" } as never }),
  task("site", TOPO, "Landing page copy", { status: "running", workflow: "feature", createdAt: new Date(ago(3)).toISOString() }),
  task("lint", JAIRA, "Tighten the changeset lint", { status: "running", workflow: "feature" }),
  task("docs", JAIRA, "Document the activity bar", { newsAt: ago(20), createdAt: new Date(ago(35)).toISOString() }),
  task("flaky", JAIRA, "Find the flaky engine test", { status: "failed", newsAt: ago(24 * 60 + 30) }),
  task("old", JAIRA, "Rename the store's actions", { status: "canceled", newsAt: ago(4 * 24 * 60) }),
];

const PENDING = [
  { requestId: "g-lesson", taskId: "lesson", project: TOPO, component: "confirm_action", inputs: {}, config: { component: "confirm_action", prompt: "Apply this change to instructions?" } },
] as unknown as PendingInteraction[];
const APPROVALS = [{ requestId: "a-lint", taskId: "lint", project: JAIRA, tool: "Bash", command: "npm run lint -- --fix", input: {}, at: ago(6) }] as unknown as PendingApproval[];
const NO_QUESTIONS: PendingQuestion[] = [];

const NOTICE = { notice: { id: "events/1/0", project: TOPO, taskId: "events", text: "main is red: the build failed on 3f3a44c", at: ago(12), event: "pipeline", ref: "3f3a44c" } as EventsNotice, more: 1 };

const NOOP = (): void => undefined;

function Bar({ open = false, idle = false }: { open?: boolean; idle?: boolean }) {
  return (
    <View height={open ? 420 : 60} justifyContent="flex-end">
      <ActivityStrip
        pending={idle ? [] : PENDING}
        approvals={idle ? [] : APPROVALS}
        questions={NO_QUESTIONS}
        tasks={idle ? TASKS.filter((t) => t.status !== "running") : TASKS}
        projects={PROJECTS}
        hues={HUES}
        onOpen={NOOP}
        onStop={NOOP}
        notice={idle ? undefined : NOTICE}
        now={NOW}
        clock={NOW}
        startOpen={open}
        onOpenNotice={NOOP}
        onDismissNotice={NOOP}
      />
    </View>
  );
}

export const ACTIVITY_SPECIMENS: Record<string, Specimen> = {
  "activity-bar": { width: 1100, rn: () => <Bar /> },
  "activity-bar-open": { width: 1100, rn: () => <Bar open /> },
  "activity-bar-idle": { width: 1100, rn: () => <Bar idle /> },
};
