import { useMemo, type JSX } from "react";
import { View } from "@tamagui/core";
import { taskNameOf, taskNamePending } from "@jaira/ui/taskNameModel";
import { FOLD, SHUT, shutOf } from "@jaira/ui/uiState";
import { groupOf, groupProjects } from "@jaira/ui/workspaceGroups";
import { HiddenColumns } from "../components/HiddenColumns";
import { NewTask } from "../components/NewTask";
import { RunModeToggle } from "../components/RunModeToggle";
import { SidebarToggle } from "../components/Sidebar";
import { TaskAddressBar } from "../components/TaskAddressBar";
import { FilesAddress } from "./FilesView";
import { DRAG_REGION, WINDOW_GUTTER } from "@mist-weaver-framework/ui";
import { useShell } from "./shell";
import { useColumnsFit } from "./columnsFit";
import { usePhone } from "./phone";
import { ChatTitle } from "../components/chat/ChatTitle";
import { useChatSurface } from "../components/chat/surface";
import { boardAt, newTaskOpener, panelTopKind, runMode } from "./viewState";

/**
 * What stands in the title bar: on the desktop the sidebar's toggle first ({@link TitleLead}), then the
 * ADDRESS of what is open. In Tasks, the task address bar (`TaskAddressBar.tsx`, with `Crumbs.tsx`); in
 * Files, the file address bar; in Chat, the conversation's name. Then the drag filler ({@link TitleDrag}).
 * The bar itself — 34 tall at least, `--panel`, a `--line` under it — is `UniversalApp`'s.
 */
export function ShellTitleBar(): JSX.Element {
  const { state } = useShell();
  // A phone has no window to drag: the bar is its address alone, which may take the whole width.
  if (usePhone() && state.view === "tasks") return <TasksAddress />;
  return (
    <>
      <TitleLead />
      <BarAddress />
    </>
  );
}

/**
 * The sidebar's toggle on the store (`SidebarToggle`), leading the window's top row on the desktop: the
 * title bar's first control, and over a room with panes the first in the head of the pane at the
 * window's left (`SplitPane.tsx`). Not in the rail's head, where macOS draws the window's three buttons
 * over it (the window buttons mockups, 2026-11-16: the person picked A). `▸|` while the column is its
 * rail, folded by the person or by a narrow window (`columnsFit.ts`). A phone draws none: its drawer is
 * closed from the drawer.
 */
export function ShellSidebarToggle(): JSX.Element | null {
  const { actions } = useShell();
  const fit = useColumnsFit();
  const phone = usePhone();
  if (phone) return null;
  return <SidebarToggle collapsed={!fit.sidebar} onCollapsed={(shut) => actions.setFold(FOLD.shellSidebar, !shut)} />;
}

/** The title bar's lead: the sidebar's toggle, centred in the bar's height, 6 in from its left as a pane head's is. */
function TitleLead(): JSX.Element | null {
  if (usePhone()) return null;
  return (
    <View flexDirection="row" alignItems="center" paddingLeft={6} flexShrink={0}>
      <ShellSidebarToggle />
    </View>
  );
}

/** The title bar after its lead: the address of what is open, then the drag filler. */
function BarAddress(): JSX.Element {
  const { state } = useShell();
  if (state.view === "chat") return <ChatAddress />;
  if (state.view === "files") {
    return (
      <>
        <FilesAddress />
        <TitleDrag />
      </>
    );
  }
  // Settings, Logs, Debug and Components have no address: the bar is its filler alone.
  if (state.view !== "tasks") return <TitleDrag />;
  return (
    <>
      <TasksAddress />
      <TitleDrag />
    </>
  );
}

/**
 * The room's address alone — the Tasks room's crumbs and tools (the run's reading toggle, New task), the
 * conversation's name, the file's — the crumbs of the room's own view in a pane's head (`SplitPane.tsx`):
 * a room with panes draws no title bar (decision 0025).
 */
export function RoomAddress(): JSX.Element | null {
  const { state } = useShell();
  if (state.view === "chat") return <ChatName />;
  if (state.view === "files") return <FilesAddress />;
  if (state.view === "tasks") return <TasksAddress />;
  return null;
}

/** The open conversation's name, on the store. */
function ChatName(): JSX.Element {
  return <ChatTitle surface={useChatSurface()} />;
}

/**
 * The filler the desktop's window is moved by — flex 1, at least 8 and the gutter the OS draws its
 * window buttons into (`WINDOW_GUTTER.right`), a drag region whose words cannot be selected. A separate
 * box and not the row: a drag region swallows presses, and the crumbs beside it are places to go. On a
 * phone it is the filler alone.
 */
function TitleDrag(): JSX.Element {
  return <View flex={1} minWidth={WINDOW_GUTTER.right(8) as never} style={DRAG_REGION as never} />;
}

/** In Tasks, `TaskAddressBar` on the store, with the run's reading toggle and New task as its tools. */
function TasksAddress(): JSX.Element {
  const { state, actions } = useShell();
  const ui = state.settings.ui;
  const groups = useMemo(() => groupProjects(state.projects, ui.groupWorkspaces !== false), [state.projects, ui.groupWorkspaces]);
  /** The projects as the address bar names them: a workspace by its group's name. */
  const namedProjects = useMemo(() => state.projects.map((p) => ({ ...p, label: groupOf(groups, p.project)?.label ?? p.label })), [state.projects, groups]);
  /**
   * `atProject`: the group the column is scrolled to. The column reports it (`viewState.boardAt`); until
   * it has, the first group it draws, which is the one at the top of an unscrolled column.
   */
  const scrolled = boardAt.use();
  const atProject = scrolled ?? groups.find((g) => state.taskFocus === null || g.members.some((m) => m.project === state.taskFocus))?.key ?? null;
  /** The tasks standing at the level the walk began from — the base run crumb's alternatives. */
  const taskLevelCards = useMemo(() => {
    const board = state.taskFocus === null ? null : state.boards[state.taskFocus];
    return board === null || board === undefined ? [] : [...board.atLevel, ...board.columns.flatMap((c) => c.cards)];
  }, [state.boards, state.taskFocus]);
  const detail = state.detail;
  const mode = runMode.use();
  const top = panelTopKind.use();
  const opener = newTaskOpener.use();
  const phone = usePhone();
  const openNewTask = (): void => {
    if (opener !== null) return opener();
    // No panel column to push the form onto yet: unfold it, as `openNewTaskWith` does after pushing.
    actions.setFold(FOLD.panelTasks, true);
  };
  // The board under the bar, while it is the workflows' own (no run walked into): what it hides, and
  // the way back to it (decision 0021).
  const boardKey = state.trail.length === 0 ? (state.taskFocus ?? atProject) : null;
  const rootBoard = boardKey !== null ? state.boards[boardKey] : undefined;
  const hiddenColumns = boardKey !== null ? shutOf(ui, SHUT.board(boardKey)) : new Set<string>();
  const hides = rootBoard?.level === "" && rootBoard.columns.some((column) => hiddenColumns.has(column.stateId));
  const tools = (
    <>
      {state.trail.length > 0 && state.taskFocus !== null ? <RunModeToggle mode={mode} onMode={runMode.set} /> : null}
      {hides && boardKey !== null ? (
        <HiddenColumns
          columns={rootBoard!.columns}
          hidden={hiddenColumns}
          onToggle={(stateId) => actions.toggleShut(SHUT.board(boardKey), stateId)}
          onShowAll={() => actions.setShut(SHUT.board(boardKey), [...hiddenColumns], false)}
        />
      ) : null}
      {(state.taskFocus ?? atProject) === state.at && state.at !== null ? <NewTask onOpen={openNewTask} open={top === "newTask"} /> : null}
    </>
  );
  // A phone's bar has no room for the crumbs and the tools side by side: the tools take a row under them.
  const hasTools = (state.trail.length > 0 && state.taskFocus !== null) || hides || ((state.taskFocus ?? atProject) === state.at && state.at !== null);
  const bar = (withTools: boolean): JSX.Element => (
    <TaskAddressBar
      projects={namedProjects}
      focus={state.taskFocus}
      at={atProject}
      boards={state.boards}
      trail={state.trail}
      {...(state.processOpen !== null && state.selected === state.processOpen
        ? { process: { taskId: state.processOpen, title: detail !== null && detail.taskId === state.processOpen ? detail.title : state.processOpen } }
        : {})}
      run={{
        instances: detail?.instances ?? [],
        runs: taskLevelCards,
        selectedTask: state.selected,
        ...(detail != null ? { taskTitle: taskNameOf(detail), taskTitlePending: taskNamePending(detail) } : {}),
        onWalkTo: actions.walkTo,
        onSelectTask: (taskId) => actions.select(taskId, state.selectedProject ?? undefined),
      }}
      seen={ui.seen}
      onSeen={actions.markProjectSeen}
      onFocus={actions.focusProject}
      onDrill={actions.drillProject}
      onWalkBack={actions.walkBackTo}
      onOpenProject={() => void actions.chooseProject("open")}
      tools={withTools ? tools : null}
    />
  );
  if (!phone || !hasTools || state.trail.length === 0) return bar(true);
  return (
    <View flex={1} minWidth={0} flexDirection="column">
      <View flexDirection="row" minWidth={0}>
        {bar(false)}
      </View>
      <View flexDirection="row" alignItems="center" justifyContent="flex-end" gap={8} paddingHorizontal={8} paddingBottom={6}>
        {tools}
      </View>
    </View>
  );
}

/** In Chat, the conversation's name, then the drag filler. */
function ChatAddress(): JSX.Element {
  return (
    <>
      <ChatTitle surface={useChatSurface()} />
      <TitleDrag />
    </>
  );
}
