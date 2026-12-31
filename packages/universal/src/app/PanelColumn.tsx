import { useCallback, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore, type JSX } from "react";
import { terminals } from "@jaira/ui/terminalStore";
import { View } from "@tamagui/core";
import { SHARED_SESSION, type TaskDetail } from "@jaira/shared/browser";
import { isConversationTask } from "../components/chat/ConversationView";
import { EVENTS_STATE_ID } from "@jaira/ui/automationsModel";
import { projectName } from "@jaira/ui/projects";
import { chatProjectOf } from "@jaira/ui/chatWorkflow";
import { lookOf } from "@jaira/ui/appearanceLayer";
import { askOfTask } from "@jaira/ui/approvalCall";
import { closeFoldsOf, conversationInMainOf, openNewTaskWith, panelGeometryOf, panelHomeOf, panelRuleOf, parkedGateOf, rerunSurfaceFor, roomOf, runSurfaceFor, startAgainOf, useAdoptSubagent, useHeldStates, usePanelStacks, usePanelTween, useRoomRule, type PanelRoom } from "@jaira/ui/panelHost";
import { EMPTY_STACK, reconcile, topOf, type PanelEntry, type PanelStack } from "@jaira/ui/panelStack";
import { focusRuleOf, isRoom, leavePane, parentOf, pushPath, setPath, topOfPath, type PaneEntry } from "@jaira/ui/splitModel";
import { PANE, PANEL_MIN, PANE_WIDE, SHUT, paneDefault, paneOf, shutOf } from "@jaira/ui/uiState";
import type { PinnedValue } from "@jaira/ui/valuePanel";
import { useViews } from "@jaira/ui/useView";
import { faceOf, type FaceHost } from "../components/panel/faces";
import { EventsTaskAutomations } from "../components/workflow/ConfigPanel";
import { wantPart } from "../components/settings/parts";
import { ToolsFieldProvider, useToolsFieldRead } from "@jaira/ui/toolsFieldModel";
import { NewTaskForm } from "../components/panel/NewTaskForm";
import { panelOnStack, panelTop, panelUnfold, runFocus, runViewed } from "../components/panel/panelBridge";
import type { TranscriptSource } from "../components/panel/RunTranscript";
import { useRunContext } from "../components/run/runContext";
import { SidePanel } from "../components/panel/SidePanel";
import { PanelSheet } from "../components/panel/PanelSheet";
import { close as closeStack } from "@jaira/ui/panelStack";
import { paneTween } from "../components/panel/panelMotion";
import { Splitter } from "../components/files/Splitter";
import { usePlaceBox } from "./placeDrag";
import { edge, landmark } from "@mist-weaver-framework/ui";
import { useTokens } from "@mist-weaver-framework/ui";
import { useShell } from "./shell";
import { newTaskOpener, panelLeftOpen, panelOpenWidth, panelTopKind, phonePanelOpener, runMode, paneFaces, sheetAsk, splitHere, splitView } from "./viewState";
import { usePhone } from "./phone";
import { placeEntry } from "./places";
import { useColumnsFit } from "./columnsFit";

/**
 * A room's side panel: the splitter and the panel stack's top entry (`SidePanel.tsx`) — a task's run, a
 * conversation's context, a column's state, a value, the new-task form. Nothing while the stack is
 * empty. On a computer the Tasks, Files and Chat rooms stand one, drawn once beside their panes
 * (`UniversalApp.tsx`), and the Debug room its own; on a phone each room its own sheet (`panelHomeOf`).
 * The Chat room's rule is its conversation's, which it can hand in (`chat`).
 *
 * The stack, the room's rule and the column's width are `panelHost.ts`'s; what an entry says is
 * `faces.tsx`'s `faceOf`, over `panelFaceModel.ts`. How it looks:
 *
 *   the column     --panel, a --line on the left (--rule folded), clipped; the column's width, eased to
 *                  a new kind's or a fold's (`panelMotion.web.ts`)
 *   the splitter   6 wide, a 2px --line down its middle; dragged (`files/Splitter.tsx`)
 */
export function PanelColumn({ chat }: { chat?: { taskId: string | null; project: string; detail: TaskDetail | null } | undefined } = {}): JSX.Element | null {
  const t = useTokens();
  const { state, actions } = useShell();
  const ui = state.settings.ui;
  const look = useMemo(() => lookOf(state.config), [state.config]);
  // The Tools field's permission sets and tools, for the workflow editor in a state's Configuration.
  const toolsFieldData = useToolsFieldRead(state.at, state.tree);
  const room = roomOf(state.view);
  // The panes (decision 0025, `SplitPane.tsx`), in the rooms whose middle column splits.
  const phone = usePhone();
  // Whose panel this is: on a computer Tasks, Files and Chat stand one (`panelHomeOf`), so going from
  // one to another leaves it where it stood.
  const home = panelHomeOf(room, phone);
  const { setStacks, onStack, panelStack, roomRef } = usePanelStacks(home);
  // Which reading of a drilled run the column shows — the title bar's toggle (`viewState.ts`).
  const mode = runMode.use();
  const conversationInMain = conversationInMainOf(state, mode);
  const chatAt = chat !== undefined ? { taskId: chat.taskId, project: chat.project } : { taskId: state.chat.taskId, project: chatProjectOf(state.chat.project, state.at) };
  const splits = room !== null && room !== "debug" && !phone;
  const split = splitView.use();
  useEffect(() => {
    splitHere.set(splits);
    return () => splitHere.set(false);
  }, [splits]);
  // With the right pane focused on a task, the panel is that task's context (board 10); else the room's rule.
  // So with the left pane's own path on a task (something dropped on it, or swapped in).
  const focusRule = splits ? focusRuleOf(split) : null;
  // A link inside a pane's face is a step in that pane's history. The face steps a panel stack (whose
  // push goes back to what is lower down, a trail); here what it lands on is all that is taken: the same
  // place changed (a tab, a step, a version) is changed where it stands; somewhere else is a step there;
  // the stack walked back (a fork, a form done) goes up to where what it showed stands, or back a step.
  const onPaneStack = useCallback(
    (pane: number) =>
      (step: (stack: PanelStack) => PanelStack): void => {
        const now = splitView.get();
        const path = now.panes[pane];
        if (path === undefined) return;
        const was: PanelStack = { ...EMPTY_STACK, entries: path.entries as readonly PanelEntry[], ahead: path.ahead as readonly PanelEntry[] };
        const next = step(was);
        if (next === was) return;
        const from = topOfPath(path);
        const to = next.entries[next.entries.length - 1] as PaneEntry | undefined;
        if (to === undefined || from === undefined) return splitView.set(leavePane(now, pane));
        if (to.key === from.key) return splitView.set(setPath(now, pane, { entries: [...path.entries.slice(0, -1), to], ahead: path.ahead }));
        // A step sideways (another item of a shown set, `stepInSet`): in place of the one on top, not a step in the history.
        const sideways = next.entries.length === path.entries.length && next.entries.slice(0, -1).every((entry, i) => entry.key === path.entries[i]?.key);
        if (sideways) return splitView.set(setPath(now, pane, { entries: [...path.entries.slice(0, -1), to], ahead: [] }));
        const walkedBack = next.entries.length < path.entries.length && next.entries.every((entry, i) => entry.key === path.entries[i]?.key);
        const up = walkedBack ? parentOf(from) : to;
        splitView.set(up === undefined ? leavePane(now, pane) : setPath(now, pane, pushPath(path, up)));
      },
    [],
  );
  const rule = room === null ? null : (focusRule ?? panelRuleOf(room, state, chatAt, conversationInMain));
  const detail = state.detail;
  const inlineGate = state.view === "tasks" && detail !== null ? parkedGateOf(state.pending, detail.taskId) : undefined;
  useRoomRule(home, room, rule, inlineGate?.requestId, setStacks);
  // A task opened from what awaits the person (`openAttention`): once the panel stands on it, its
  // Conversation tab, unfolded — and the ask is let go.
  const convoAsk = state.conversationAsk;
  const askedHere = convoAsk !== null && room === "tasks" && rule?.kind === "task" && rule.taskId === convoAsk.taskId;
  useEffect(() => {
    if (!askedHere || home === null || rule === null) return;
    setStacks((was) => ({ ...was, [home]: reconcile({ ...was[home], closedOn: null }, rule, { tab: "conversation" }) }));
    panelUnfold.get()?.();
    actions.clearConversationAsk();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askedHere, convoAsk?.at]);
  const hostGate = detail !== null ? parkedGateOf(state.pending, detail.taskId) : undefined;

  const selectedProject = state.selectedProject ?? undefined;
  const startAgain = useCallback((taskId: string) => startAgainOf(actions, detail, selectedProject, taskId), [actions, detail, selectedProject]);
  const top = topOf(panelStack);
  // Published as the person left it, for the window to fit its columns by (`columnsFit.ts`); drawn as
  // the window has it — folded to its rail where the room between the columns would be too narrow.
  const left = panelGeometryOf(ui, home, top);
  const openWidth = panelGeometryOf(ui, home, top, true).width;
  useLayoutEffect(() => {
    panelOpenWidth.set(openWidth);
    panelLeftOpen.set(left.open);
  }, [openWidth, left.open]);
  useEffect(
    () => () => {
      panelOpenWidth.set(0);
      panelLeftOpen.set(true);
    },
    [],
  );
  const fit = useColumnsFit();
  const geometry = phone ? left : panelGeometryOf(ui, home, top, fit.panel);
  // The width animates when the kind on top changes or the panel folds, not while it is dragged.
  const tween = usePanelTween(geometry.widthKey, geometry.open, top === undefined);
  // What the panel shows, for the place buttons to light: nothing while it is folded to its rail.
  const shownTop = geometry.open ? top : undefined;
  useEffect(() => panelTop.set(shownTop), [shownTop]);
  useEffect(() => () => panelTop.set(undefined), []);
  // The New-task button's side of the stack (`viewState.ts`): what is on top, and how to open the form.
  const topKind = top?.kind ?? null;
  useEffect(() => panelTopKind.set(topKind), [topKind]);
  useEffect(() => {
    newTaskOpener.set(() => openNewTaskWith(onStack, actions.setFold));
    return () => newTaskOpener.set(null);
  }, [onStack, actions]);
  // A re-run with changes needs its workflow's form, which is read on demand like the New-task form's.
  const rerunOf = top?.kind === "rerun" ? (detail?.taskId === top.taskId ? detail.workflow : null) : null;
  useEffect(() => {
    if (rerunOf !== null && state.workflowForms[rerunOf] === undefined) actions.pickWorkflow(rerunOf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rerunOf]);
  // The stack, for the middle column's links into the panel (`panelBridge.ts`), and how to unfold it for
  // what is put in it from elsewhere (a place button, `places.ts`).
  useEffect(() => {
    panelOnStack.set(onStack);
    return () => panelOnStack.set(null);
  }, [onStack]);
  const foldKeyLeft = left.foldKey;
  useEffect(() => {
    panelUnfold.set(() => foldKeyLeft !== null && actions.setFold(foldKeyLeft, true));
    return () => panelUnfold.set(null);
  }, [foldKeyLeft, actions]);
  // The step the middle column's conversation is showing, for the Steps index beside it.
  const viewed = runViewed.use();
  // The values somebody asked to HOLD — the Held tab.
  const [held, setHeld] = useState<PinnedValue[]>([]);
  const hold = useCallback((item: PinnedValue) => setHeld((was) => (was.some((one) => one.title === item.title) ? was : [...was, item])), []);
  const unhold = useCallback((item: PinnedValue) => setHeld((was) => was.filter((one) => one.title !== item.title)), []);

  /**
   * The detail of a task the panel shows that is not the selection — a subtask pushed on the stack, an
   * entry left under a pushed card. Fetched once per task and dropped when nothing shows it.
   */
  // What the split's panes show on their paths is read the same way: their faces are this host's.
  const shownEntries = splits ? [...panelStack.entries, ...split.panes.flatMap((path) => path.entries.filter((entry): entry is PanelEntry => !isRoom(entry)))] : panelStack.entries;
  const shownTasks = [...new Set(shownEntries.flatMap((entry) => ("taskId" in entry && entry.taskId !== undefined ? [entry.taskId] : [])))]
    .filter((taskId) => taskId !== detail?.taskId)
    .sort();
  // Held in the window's store (decision 0018) while the panel shows them, kept current from the change
  // log, by id — wherever the task is.
  const shownDetails = useViews("task:detail", useMemo(() => shownTasks.map((taskId) => ({ taskId })), [shownTasks.join("|")]));
  const heldDetails = useMemo(() => {
    const out: Record<string, TaskDetail> = {};
    shownTasks.forEach((taskId, i) => {
      const found = shownDetails[i]?.value;
      if (found !== undefined) out[taskId] = found;
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownDetails]);

  // A state the panel shows that the store is not holding — a pinned one, one a value opened here
  // (`panelHost.ts`' `useHeldStates`).
  const heldStates = useHeldStates(shownEntries, state, actions.pickWorkflow);

  // The run's verbs and links as the middle column has them: both read the one context.
  const run = useRunContext();
  // ⇤ on a subagent's conversation: into the main view, once its task's run is walked.
  const adoptSubagent = useAdoptSubagent(state, detail, actions);
  const source: TranscriptSource = {
    conversation: state.conversation,
    sessions: state.sessions,
    sessionHistory: state.sessionHistory,
    records: state.records,
    liveTurn: state.liveTurn,
    onLoadSessions: actions.loadSessions,
    shutStates: shutOf(ui, SHUT.runStates),
    onToggleShutState: (key: string) => actions.toggleShut(SHUT.runStates, key),
    onSetShutStates: (keys: readonly string[], shut: boolean) => actions.setShut(SHUT.runStates, keys, shut),
    batches: lookOf(state.config).conversation.sequentialBatches,
    userEvents: state.userEvents,
    onDeliverUserEvent: actions.deliverUserEvent,
    // The conversation gets both of a cut's verbs, the workflow's link and the task links.
    onRewind: run.onRewind,
    onFork: run.onFork,
    onOpenWorkflow: run.onOpenWorkflow,
    onSelectTask: actions.select,
    // What the shell lends a gate that mounts the changeset reviewer (`panelHost.ts`' `reviewerServicesOf`).
    gateServices: run.runGateServices,
    project: selectedProject,
    // The questions MOVES parked in task conversations: each drawn where its move asked it.
    moveQuestions: state.pending.filter((p) => p.moves === true),
    onMoveQuestion: (requestId: string, value: unknown) => actions.answer(requestId, value),
    // The selected task's agent's approval and question, drawn where they were asked — the panel is
    // where the board and the inbox open a task, so it is where a person finds what it waits on.
    ...(run.runApproval !== undefined && run.onRunApproval !== undefined ? { approval: run.runApproval, onApproval: run.onRunApproval } : {}),
    ...(run.runQuestion !== undefined && run.onRunQuestion !== undefined ? { question: run.runQuestion, onQuestion: run.onRunQuestion } : {}),
  };

  const host: FaceHost = {
    detail,
    // The selected task's detail, else one fetched for the panel (`heldDetails`); its run is read by its
    // own entry's body (`OwnRun`).
    detailOf: (taskId) => (detail?.taskId === taskId ? detail : chat?.detail?.taskId === taskId ? chat.detail : (heldDetails[taskId] ?? null)),
    project: selectedProject,
    source,
    onStack,
    // The selected task's gate in whichever room its panel stands: the Files room's panel is parked at
    // it too, not "Running".
    gate: hostGate,
    onGate: (value) => hostGate !== undefined && actions.answer(hostGate.requestId, value),
    landing: state.landing,
    // The gate a task is parked on, wherever its panel is — not only the selected one's.
    gateOf: (taskId) => {
      const asking = parkedGateOf(state.pending, taskId);
      return asking === undefined ? undefined : { gate: asking, onGate: (value: unknown) => actions.answer(asking.requestId, value) };
    },
    // Which tasks are drawn as conversations: the rule a pane draws them by.
    isConversation: (taskId, known) => isConversationTask({ chatTaskId: state.chat.taskId, conversations: state.allConversations }, taskId, known),
    // Any task's agent's approval, wherever its subagent's page is — not only the selected one's.
    approvalOf: (taskId) => {
      const asking = askOfTask(state.approvals, taskId);
      return asking === undefined ? undefined : { approval: asking, onApproval: (decision, scope, extras) => actions.decideApproval(asking.requestId, decision, scope, extras) };
    },
    startAgain,
    resume: (taskId) => void actions.resumeTask(taskId, selectedProject),
    cancel: (taskId) => actions.cancelTask(taskId, selectedProject),
    reviewChanges: (taskId) => actions.reviewChanges(taskId, selectedProject),
    // ⇤: the conversation into the main view, which hands the panel to its context.
    adoptTask: (taskId, at, workflow) => {
      runMode.set("conversation");
      if (state.trail.length > 0 && state.selected === taskId) return;
      actions.setView("tasks");
      actions.openTask(taskId, at ?? state.at ?? "", workflow);
    },
    // A conversation's subagent goes on the main pane's path, drawn as that pane walks into one; a phone
    // has no panes, and a run's subagent is walked into in the Tasks room.
    adoptSubagent: (taskId, at, step, entry) => {
      const known = detail?.taskId === taskId ? detail : (heldDetails[taskId] ?? null);
      const conversation = isConversationTask({ chatTaskId: state.chat.taskId, conversations: state.allConversations }, taskId, known);
      if (entry !== undefined && conversation && !phone) placeEntry("main", entry, phone);
      else adoptSubagent(taskId, at, step);
    },
    ...(conversationInMain && detail !== null
      ? {
          // ⇥: back out of the main view — the board with the task selected, its conversation here.
          giveBack: () => {
            const taskId = detail.taskId;
            actions.setView("tasks");
            actions.walkBackTo(-1);
            actions.select(taskId, selectedProject);
          },
          goTo: (instanceId: string) => runFocus.set({ instance: instanceId, at: Date.now() }),
          viewed,
        }
      : {}),
    // The open file's state, the board column's, or one read for the panel.
    stateOf: (stateId, project) => {
      if (state.doc?.stateId === stateId && state.stateId === stateId) return { view: state.state };
      if (state.taskWorkflow === stateId) {
        const run = runSurfaceFor(state, actions, detail, stateId, state.taskWorkflowProject, state.taskWorkflowRun);
        return { view: state.taskState, ...(run !== undefined ? { run } : {}) };
      }
      const held = heldStates[`${stateId}\u0000${project ?? ""}`];
      if (held === undefined) return undefined;
      const run = runSurfaceFor(state, actions, detail, stateId, project ?? null, null);
      return { view: held, ...(run !== undefined ? { run } : {}) };
    },
    inEditor: (stateId) => state.view === "files" && state.doc?.stateId === stateId,
    onEnable: (stateId, layer, project) => void actions.setWorkflowDisabled(stateId, layer, false, project),
    openInFiles: (stateId) => {
      actions.setView("files");
      actions.selectState(stateId, { run: false });
    },
    held,
    hold,
    unhold,
    stepsHeight: paneOf(ui, PANE.panelSteps),
    setStepsHeight: (height) => actions.setPane(PANE.panelSteps, height),
    newTask: (
      <NewTaskForm
        workflows={state.workflows}
        forms={state.workflowForms}
        values={state.runValues}
        sources={state.inputSources}
        busy={state.busy}
        onPick={actions.pickWorkflow}
        onChange={actions.setRunValues}
        onCreate={(workflow, inputs, sources) => void actions.createTask(workflow, inputs, sources)}
        onDone={() => onStack((was) => (topOf(was)?.kind === "newTask" ? (was.entries.length > 1 ? { ...was, entries: was.entries.slice(0, -1), motion: "pop" } : { ...EMPTY_STACK, motion: "replace" }) : was))}
      />
    ),
    rerunSurface: (task) => rerunSurfaceFor(state, actions, task, selectedProject, onStack),
    onFork: (taskId, seq) => void actions.forkTask(taskId, seq, selectedProject),
    onRewind: run.onRewind,
    turns: state.conversation?.turns ?? [],
    // The workflow editor's, in a configuration card and a state's Configuration.
    config: {
      tree: state.tree,
      executors: state.executors,
      busy: state.busy,
      wrapJson: look.editors.json.wrap,
      onWrapJson: actions.setWrapJson,
      services: {
        readFile: actions.readFile,
        readState: actions.readState,
        loadStateSlots: actions.stateSlots,
        validateSchema: actions.validateSchema,
        wrapJson: look.editors.json.wrap,
        onWrapJson: actions.setWrapJson,
      },
      readState: actions.readState,
      saveState: actions.saveState,
      copyStateTo: actions.copyStateTo,
      hasProject: state.at !== null,
      ui: {
        pane: (id, fallback) => ui.panes[id] ?? fallback,
        setPane: actions.setPane,
        open: (id, fallback) => ui.open[id] ?? fallback,
        setOpen: actions.setFold,
      },
    },
    // The events task's Configuration tab: Settings' Automations editor on the task's layer. Its links
    // open Settings on the page, standing on the task's project, and at the part within it where one is
    // named (`parts.ts`' `wantPart`: gone to once the page has drawn it).
    automationsOf: (project, onOpenConversation) => {
      const at = project ?? state.at ?? SHARED_SESSION;
      const shared = at === SHARED_SESSION;
      const toSettings = (section: Parameters<typeof actions.setSection>[0], part?: string): void => {
        if (!shared) actions.standOn(at);
        actions.setConfigLayer(shared ? "base" : "project");
        actions.setSection(section);
        actions.setView("settings");
        if (part !== undefined) wantPart(part);
      };
      return (
        <EventsTaskAutomations
          project={at}
          projectName={shared ? "Shared" : (state.projects.find((p) => p.project === at)?.label ?? projectName(at))}
          busy={state.busy}
          workflows={state.workflows.map((entry) => ({ id: entry.rootId, label: entry.label }))}
          forms={state.workflowForms}
          onWorkflow={actions.pickWorkflow}
          onOpenConversation={onOpenConversation}
          onEditFile={(layer) => void actions.openWorkflow(EVENTS_STATE_ID, layer)}
          onOpenEvents={() => toSettings("tools", "events")}
          onOpenConnections={() => toSettings("connections")}
        />
      );
    },
  };
  // A conversation's Terminals tab counts what runs and what waits (decision 0028): redrawn as a terminal
  // starts, waits or ends — not on its output, which only the terminal's own view hears.
  useSyncExternalStore(terminals.subscribe, terminals.stateVersion, terminals.stateVersion);
  const face = (entry: PanelEntry): ReturnType<typeof faceOf> => faceOf(host, entry);
  // The panes' faces, for what they draw that is not a conversation or an artifact (`PaneBody`): this
  // host over each pane's own path, so a link inside one goes on that pane's path.

  useEffect(() => {
    paneFaces.set(splits ? [0, 1].map((pane) => (entry: PanelEntry) => faceOf({ ...host, onStack: onPaneStack(pane) }, entry)) : null);
  });
  useEffect(() => () => paneFaces.set(null), []);
  void roomRef;
  const ask = sheetAsk.use();
  // A phone's swipe in from the right edge (`PhoneFrame`): unfold the panel where it folds, and raise its
  // sheet to half at least. Nothing on the stack, nothing to open.
  const { foldKey, open: unfolded } = geometry;
  const canOpen = phone && top !== undefined;
  useEffect(() => {
    if (!canOpen) return undefined;
    phonePanelOpener.set(() => {
      if (foldKey !== null && !unfolded) actions.setFold(foldKey, true);
      sheetAsk.set({ detent: "half", at: Date.now(), atLeast: true });
    });
    return () => phonePanelOpener.set(null);
  }, [canOpen, foldKey, unfolded, actions]);

  // Where a drag finds the panel to drop on (`placeDrag.ts`), while it stands open.
  const panelBox = usePlaceBox(top !== undefined && geometry.open && !phone ? "panel" : undefined);

  if (top === undefined) return null;
  // A phone's panel is a sheet over the room (`PanelSheet`). Tasks always has it, at its head at least; a
  // room whose panel folds to a rail (Chat, Files) has it while it is unfolded, and folding it closes it.
  if (phone) {
    if (room !== "tasks" && !geometry.open) return null;
    const minimise = (): void => (room === "tasks" ? sheetAsk.set({ detent: "peek", at: Date.now() }) : geometry.foldKey !== null ? actions.setFold(geometry.foldKey, false) : undefined);
    const adopt = face(top).verbs?.find((verb) => verb.icon === "adopt" && verb.disabled !== true);
    return (
      <PanelSheet ask={ask} {...(adopt !== undefined ? { onMain: adopt.onClick } : {})} onClose={() => (room === "tasks" ? onStack(closeStack) : minimise())}>
        <ToolsFieldProvider value={toolsFieldData}>
          <SidePanel stack={panelStack} onStack={onStack} face={face} folded={false} onFold={(folded) => folded && minimise()} closeFolds={closeFoldsOf(panelStack)} />
        </ToolsFieldProvider>
      </PanelSheet>
    );
  }
  return (
    <>
      {/* The side panel's splitter: a drag writes the width of the kind on top (`widthKey`) — it sizes
          the pane after it, so a drag left widens it. */}
      {geometry.open ? (
        <Splitter
          label="Resize the side panel"
          value={paneOf(ui, geometry.widthKey)}
          reset={paneDefault(geometry.widthKey)}
          invert
          min={PANEL_MIN}
          max={PANE_WIDE}
          onChange={(size) => actions.setPane(geometry.widthKey, size)}
        />
      ) : null}
      <View
        {...(landmark("complementary") as object)}
        width={geometry.width}
        flexShrink={0}
        minHeight={0}
        flexDirection="column"
        overflow="hidden"
        backgroundColor={t.v("panel") as never}
        {...(edge(t, { left: 1 }, geometry.open ? "line" : "rule") as object)}
        {...(paneTween(tween) as object)}
        ref={panelBox as never}
      >
        <ToolsFieldProvider value={toolsFieldData}>
          <SidePanel stack={panelStack} onStack={onStack} face={face} folded={!geometry.open} onFold={(folded) => geometry.foldKey !== null && actions.setFold(geometry.foldKey, !folded)} closeFolds={closeFoldsOf(panelStack)} top={splits} />
        </ToolsFieldProvider>
      </View>
    </>
  );
}

export type { PanelRoom };
