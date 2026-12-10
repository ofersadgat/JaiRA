import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type JSX } from "react";
import { isProcessTaskId, type BoardCard } from "@jaira/shared/browser";
import { isProcessBoard, processCardOf, processLanesOf, type ProcessScope } from "@jaira/ui/processTaskModel";
import { processes } from "@jaira/ui/processStore";
import { ProcessIndexContext, useProcessIndex } from "../components/process/ProcessBits";
import { ProcessStrip } from "../components/process/ProcessStrip";
import { ProcessTaskView } from "../components/process/ProcessTaskView";
import { Animated, ScrollView, type ScrollViewInstance } from "react-native";
import { View, isWeb } from "@tamagui/core";
import { boardCardOrderOf, pickCard, type BoardPick } from "@jaira/ui/boardModel";
import { openColumnMenu, openTaskMenu, type BoardMenuHost } from "@jaira/ui/boardMenus";
import type { AskSpec } from "@jaira/ui/menuTypes";
import { dragOffersOf, undoableOn } from "@jaira/ui/taskDrag";
import { askingTasksOf, groupOf, groupProjects, markAsking, markQueued, mergeBoards } from "@jaira/ui/workspaceGroups";
import { SHUT } from "@jaira/ui/uiState";
import { Board, StickyScroll, type Mods, type StickyScrollValue } from "../components/Board";
import { AskDialog } from "../components/files/AskDialog";
import { ContextMenu, type MenuAt } from "../components/Menu";
import { copyText } from "@mist-weaver-framework/ui";
import { TaskAddressBar } from "../components/TaskAddressBar";
import { PLAIN_SCROLLER, Txt, edge, scrollbarProps } from "@mist-weaver-framework/ui";
import { useTokens } from "@mist-weaver-framework/ui";
import { useShell } from "./shell";
import { RunView } from "../components/run/RunView";
import { useRunContext } from "../components/run/runContext";
import { useFileSurfaces } from "./FilesView";
import { boardAt } from "./viewState";

/**
 * The Tasks room's middle column: one board per project group, each after its own address bar but the
 * first, or the run the address has drilled into (`RunView`, `components/run/`). How it looks:
 *
 *   the column                      on --bg; scrolls (both ways) while every project is listed
 *   a group                         column, a --line under it; its own height while listing, the column's
 *                                   when narrowed to one project
 *   a group's address bar           `TaskAddressBar` standing on that group (`place="section"`), every
 *                                   group's but the first, and none when narrowed
 *   the tail                        a column's height of room past the last group, while there are several
 *   the empty words                 "Open a project to see its board." / "No board here yet.": the body's
 *                                   13/12.5 on --dim, padding 8 0, a paragraph's 1em margins
 *
 * Which group the column is scrolled to (`track`) is the last group whose top has reached the column's,
 * told to the title bar through `viewState.boardAt`.
 *
 * The right-click menus — a card's, a selection's, a column's (a long press on a phone) — and the Delete
 * they ask about (`taskMenu`, `taskAsk`): the items and what each does come from `boardMenus.ts`; the
 * menu is `Menu.tsx`'s and the dialog `AskDialog`'s, over everything.
 */
export function BoardColumn(): JSX.Element {
  const t = useTokens();
  const { state, actions } = useShell();
  const ui = state.settings.ui;
  const groups = useMemo(() => groupProjects(state.projects, ui.groupWorkspaces !== false), [state.projects, ui.groupWorkspaces]);
  // The board's selection, one task or a set (`pickCard`).
  const [picked, setPicked] = useState<BoardPick>(null);
  const pickedSet = useMemo(() => (picked === null ? null : new Set(picked.ids)), [picked]);
  // A selection made somewhere other than the board replaces the set.
  useEffect(() => {
    setPicked((was) => (was !== null && state.selected !== null && !was.ids.includes(state.selected) ? null : was));
  }, [state.selected]);
  // The board's right-click menu, and the one confirmation inside it.
  const [taskMenu, setTaskMenu] = useState<MenuAt | null>(null);
  const [taskAsk, setTaskAsk] = useState<AskSpec | null>(null);
  const menuHost: BoardMenuHost<{ x: number; y: number }> = {
    actions,
    boards: state.boards,
    queue: state.queue,
    picked,
    setPicked,
    setTaskMenu,
    setTaskAsk,
    copy: (text) => void copyText(text),
  };
  const floats = (
    <>
      {taskMenu !== null ? <ContextMenu anchor={taskMenu} onClose={() => setTaskMenu(null)} /> : null}
      {taskAsk !== null ? <AskDialog spec={taskAsk} onCancel={() => setTaskAsk(null)} /> : null}
    </>
  );
  // The tail is as tall as the column: the scroller's own height, measured.
  const [height, setHeight] = useState(0);
  const scroller = useRef<ScrollViewInstance>(null);
  /** The projects as the address bar names them: a workspace by its group's name. */
  const namedProjects = useMemo(() => state.projects.map((p) => ({ ...p, label: groupOf(groups, p.project)?.label ?? p.label })), [state.projects, groups]);
  // One board per group, its workspaces merged by column (decision 0013 §4) — kept between draws, since
  // a merge or a queued mark makes new cards, and a card is drawn again only when it is a new one.
  // And every card whose task waits on the person — a gate, an agent's approval or question — marked so.
  const asking = useMemo(() => askingTasksOf(state.pending, state.approvals, state.questions, state.projects), [state.pending, state.approvals, state.questions, state.projects]);
  const merged = useMemo(
    () => new Map(groups.map((g) => [g.key, markAsking(markQueued(mergeBoards(g, state.boards), state.queue), asking)])),
    [groups, state.boards, state.queue, asking],
  );
  // What `track` reads: each group's top in the column's content, and how far the column is scrolled.
  const tops = useRef(new Map<string, number>());
  const scrolled = useRef(0);
  const track = useCallback(() => {
    // The LAST group whose top has passed the column's: the one under the bar.
    let at: string | null = null;
    let best = -Infinity;
    for (const [key, top] of tops.current) {
      if (top - scrolled.current <= 1 && top > best) {
        at = key;
        best = top;
      }
    }
    boardAt.set(at);
  }, []);
  // Groups arriving, or being narrowed away, move the boundaries without a scroll.
  useEffect(track, [track, state.projects, state.boards, state.taskFocus]);
  // A phone's sticky column headings (`Board.tsx`'s `StickyScroll`): the scroll, driven natively, and the
  // content to measure against. None on web, where the headings are `position: sticky`.
  const sticky = useMemo<StickyScrollValue | null>(
    () =>
      isWeb
        ? null
        : {
            y: new Animated.Value(0),
            content: () => (scroller.current as unknown as { getInnerViewRef?: () => unknown } | null)?.getInnerViewRef?.() ?? null,
            moved: new Set(),
            // A card held at the column's top or foot scrolls it (`useEdgeScroll`).
            edge: {
              measure: (done) => {
                const node = (scroller.current as unknown as { getNativeScrollRef?: () => { measureInWindow?: (to: (x: number, y: number, w: number, h: number) => void) => void } | null } | null)?.getNativeScrollRef?.();
                node?.measureInWindow?.((_x, y, _w, h) => done(y, h));
              },
              offset: () => scrolled.current,
              scrollTo: (y) => scroller.current?.scrollTo({ y, animated: false }),
            },
          },
    [],
  );
  const onScroll = (e: { nativeEvent: { contentOffset: { y: number } } }): void => {
    scrolled.current = e.nativeEvent.contentOffset.y;
    track();
  };
  const nativeScroll = useMemo(
    () => (sticky === null ? undefined : Animated.event([{ nativeEvent: { contentOffset: { y: sticky.y } } }], { useNativeDriver: true, listener: onScroll as never })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sticky],
  );
  const moved = (): void => sticky?.moved.forEach((measure) => measure());
  // The parents' counts and every task's name, for the cards (decision 0032, "The view").
  const processIndex = useProcessIndex();
  // How wide the opened `Process` workflow looks (board 7): this project, every project, and with Mine.
  const [processScope, setProcessScope] = useState<ProcessScope>("project");
  const [mine, setMine] = useState(false);
  const wider = useWiderProcesses(processScope, mine, groups.some((g) => isProcessBoard(merged.get(g.key))));
  // A process task opened (ruling 5): its task view is the column, the task that started it beside it.
  if (state.processOpen !== null && state.selected === state.processOpen && state.taskFocus !== null) {
    const project = state.selectedProject ?? state.taskFocus;
    return (
      <ProcessIndexContext.Provider value={processIndex}>
        <View flex={1} minWidth={0} minHeight={0} flexDirection="column" backgroundColor={t.v("bg") as never}>
          <ProcessTaskView taskId={state.processOpen} project={project} onParent={(taskId) => actions.select(taskId, project)} />
        </View>
        {floats}
      </ProcessIndexContext.Provider>
    );
  }
  // A RUN is on the path, so the column shows that run — its executions as cards, or what it said.
  if (state.trail.length > 0 && state.taskFocus !== null) {
    return (
      // The column scrolls (`overflow: auto`) even here, where what it holds never runs past it: the box
      // clips, and Chromium layers what is inside a clip apart from what is not — without it the run's
      // composer shared a layer with the side panel, and the conversation above it was greyscale.
      <View flex={1} minWidth={0} minHeight={0} flexDirection="column" backgroundColor={t.v("bg") as never} {...((isWeb ? { overflow: "auto" } : {}) as object)}>
        <DrilledRun />
        {floats}
      </View>
    );
  }

  const pickTask = (project: string, taskId: string, e?: Mods): void => {
    // A machine process nobody watches (+ Mine) is no task yet: it is not selected, only opened.
    if (taskId.includes("@")) return;
    const next = pickCard(picked, project, taskId, e, () => boardCardOrderOf(state.boards[project]).map((c) => c.taskId));
    setPicked(next.picked);
    if (next.select !== undefined) actions.select(next.select, project);
  };
  const narrowed = state.taskFocus !== null;
  const shown = groups.filter((g) => state.taskFocus === null || g.members.some((m) => m.project === state.taskFocus));
  // Groups narrowed away, or gone, are no longer places the column can stand on.
  for (const key of [...tops.current.keys()]) if (!shown.some((g) => g.key === key)) tops.current.delete(key);
  const empty = (words: string): JSX.Element => (
    <Txt spec={{ voice: "app", scale: 13 / 12.5, color: "dim" }} paddingVertical={8} marginVertical={t.scaled("size-app", 13 / 12.5) as number}>
      {words}
    </Txt>
  );
  // On a phone an Animated one, so the headings follow its scroll on the native driver.
  const Scroller = (sticky === null ? ScrollView : Animated.ScrollView) as typeof ScrollView;
  return (
    <ProcessIndexContext.Provider value={processIndex}>
    <StickyScroll.Provider value={sticky}>
      <Scroller
        {...(scrollbarProps(t) as object)}
        // On web it scrolls both ways — and is no stacking context of its own (`PLAIN_SCROLLER`): painted
        // where it stands in the page and not composited apart, which would draw its text greyscale.
        style={{ flex: 1, backgroundColor: t.v("bg") as string, ...PLAIN_SCROLLER, ...(isWeb ? { overflowX: "auto" } : {}) } as never}
        contentContainerStyle={{ flexGrow: 1, flexDirection: "column", ...PLAIN_SCROLLER } as never}
        scrollEventThrottle={16}
        onScroll={nativeScroll ?? onScroll}
        {...(sticky !== null ? { onContentSizeChange: moved } : {})}
        ref={scroller}
        testID="board-column"
        // On web the layout event rounds to whole pixels (`offsetHeight`); the tail is the exact height,
        // since half a pixel moves every rule under it on a fractional-scale screen.
        onLayout={(e) => {
          const node = isWeb ? (scroller.current as unknown as { getScrollableNode?: () => HTMLElement | null } | null)?.getScrollableNode?.() : null;
          setHeight(node?.getBoundingClientRect().height ?? e.nativeEvent.layout.height);
        }}
      >
        {state.projects.length === 0 ? empty("Open a project to see its board.") : null}
        {shown.map((g, i) => {
          // The workflows' own board without the columns hidden from it — a view setting of this window
          // (decision 0021); the title bar's "N hidden" brings them back.
          const hidden = ui.shut[SHUT.board(g.key)] ?? [];
          const whole = merged.get(g.key) ?? null;
          const shut = whole !== null && whole.level === "" && hidden.length > 0 ? { ...whole, columns: whole.columns.filter((c) => !hidden.includes(c.stateId)) } : whole;
          // The `Process` workflow opened: a lane per state, widened by the scope its head chose.
          const processBoard = isProcessBoard(shut);
          const board = processBoard ? processLanesOf(shut, wider) : shut;
          const own = (card: { project?: string }): string => card.project ?? g.key;
          const owner = (taskId: string): string =>
            [...(board?.columns.flatMap((c) => c.cards) ?? []), ...(board?.atLevel ?? []), ...(board?.finished ?? [])].find((c) => c.taskId === taskId)?.project ?? g.key;
          const holds = (project: string | null | undefined): boolean => g.members.some((m) => m.project === project);
          return (
            <View
              key={g.key}
              flexDirection="column"
              {...(narrowed ? { flexGrow: 1, flexShrink: 1, minHeight: 0 } : { flexShrink: 0 })}
              {...(edge(t, { bottom: 1 }) as object)}
              onLayout={(e) => {
                tops.current.set(g.key, e.nativeEvent.layout.y);
                track();
              }}
            >
              {/* A header per section but the first, and none when narrowed: the title bar's address is it. */}
              {i > 0 && state.taskFocus === null ? (
                <TaskAddressBar
                  place="section"
                  projects={namedProjects}
                  focus={null}
                  at={g.key}
                  boards={state.boards}
                  trail={[]}
                  seen={ui.seen}
                  onSeen={actions.markProjectSeen}
                  onFocus={actions.focusProject}
                  onDrill={actions.drillProject}
                  onWalkBack={actions.walkBackTo}
                  onOpenProject={() => void actions.chooseProject("open")}
                />
              ) : null}
              {processBoard && board !== null ? (
                <ProcessStrip cards={board.columns.flatMap((c) => c.cards)} scope={processScope} onScope={setProcessScope} mine={mine} onMine={setMine} />
              ) : null}
              {board !== null ? (
                <Board
                  board={board}
                  selected={holds(state.selectedProject) ? state.selected : null}
                  selectedSet={picked !== null && holds(picked.project) ? pickedSet! : undefined}
                  seen={ui.seen}
                  numbered={board.level !== ""}
                  onSelectTask={(taskId, e) => pickTask(owner(taskId), taskId, e)}
                  onOpenAt={(taskId, stateId) => {
                    setPicked({ project: owner(taskId), ids: [taskId], anchor: taskId });
                    actions.select(taskId, owner(taskId), stateId ?? null);
                  }}
                  onSelectColumn={(stateId) => actions.selectWorkflow(stateId, g.key)}
                  selectedColumn={state.taskWorkflowProject === g.key ? state.taskWorkflow : null}
                  onDrill={(level) => {
                    for (const m of g.members) actions.drillProject(m.project, level);
                  }}
                  onOpenTask={(card) => {
                    // A machine process nobody watches (+ Mine): opening it watches it, and it is a process task.
                    if (card.type === "process" && !isProcessTaskId(card.taskId) && card.process !== undefined) {
                      void processes.watch(card.process.pid, own(card)).then((p) => p.processTaskId !== undefined && actions.openTask(p.processTaskId, own(card), card.workflow), () => undefined);
                      return;
                    }
                    actions.openTask(card.taskId, own(card), board.level === "" ? card.workflow : board.level);
                  }}
                  onTaskMenu={(card, at) => openTaskMenu(menuHost, own(card), card, at)}
                  // The column's own right-click: the place, and every task standing in it.
                  onColumnMenu={(stateId, at) => openColumnMenu(menuHost, g.key, stateId, at)}
                  // What the running workflows are waiting for somebody to do, per board: a drop
                  // publishes `task_move`, and main answers the wait or moves the task itself.
                  dragOffers={dragOffersOf(board, state.userEvents)}
                  onTaskDrop={(_requestId, card, columnKey) => void actions.moveTask(own(card), card.taskId, columnKey)}
                  // A column no rule offered: the host finds or makes the workflow relating the two — the
                  // dry run asked once per column per drag, the drop the commit.
                  connect={{
                    ask: (card, column) => actions.connectPreview(own(card), card.taskId, column.stateId),
                    onDrop: (card, column, confirmed) => void actions.connectTask(own(card), card.taskId, column.stateId, confirmed === true ? { confirmed: true } : {}),
                    onMove: (card, move, confirmed) => void actions.connectTask(own(card), card.taskId, move.target, { path: move.path, ...(confirmed === true ? { confirmed: true } : {}) }),
                    undoable: undoableOn(board),
                    onUndo: (taskId) => void actions.undoConnect(taskId, owner(taskId)),
                  }}
                />
              ) : (
                empty("No board here yet.")
              )}
            </View>
          );
        })}
        {/* Room to scroll past the end, so the last group can reach the top of the column. */}
        {state.taskFocus === null && groups.length > 1 ? <View flexShrink={0} height={height} /> : null}
        {floats}
      </Scroller>
    </StickyScroll.Provider>
    </ProcessIndexContext.Provider>
  );
}

/**
 * What the opened `Process` workflow adds past this project (board 7): every project's process tasks
 * (`process:list` scope `projects`), and with + Mine the person's own processes on this machine (`user`),
 * as cards. Listed when the scope widens, kept current by the pushes the process store hears.
 */
function useWiderProcesses(scope: ProcessScope, mine: boolean, shown: boolean): BoardCard[] {
  useSyncExternalStore(processes.subscribe, processes.version, processes.version);
  const [mineKeys, setMineKeys] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!shown) return;
    if (scope === "projects") void processes.list({ scope: "projects" }).catch(() => undefined);
    if (!mine) {
      setMineKeys(new Set());
      return;
    }
    void processes
      .list({ scope: "user" })
      .then((list) => setMineKeys(new Set(list.map((p) => p.key))))
      .catch(() => undefined);
  }, [scope, mine, shown]);
  if (!shown || (scope === "project" && !mine)) return [];
  return processes
    .all()
    .filter((p) => (scope === "projects" && p.processTaskId !== undefined) || (mine && (mineKeys.has(p.key) || p.origin === "watched")))
    .map(processCardOf);
}

/**
 * A drilled run, for `RunView`: the Files room's context, and the run's own over it — read here, where
 * the run is drawn, so the board does not draw again for each of the selected task's views (its
 * conversation, sessions, records) while it shows cards.
 */
function DrilledRun(): JSX.Element {
  const context = { ...useFileSurfaces(), ...useRunContext() };
  return <RunView context={context} />;
}
