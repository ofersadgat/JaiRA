import { memo, useEffect, useMemo, useRef, type JSX } from "react";
import { useWindowDimensions } from "react-native";
import { View, isWeb } from "@tamagui/core";
import { SHARED_SESSION } from "@jaira/shared/browser";
import { publishUsageFigures, useNow } from "@jaira/ui/limitsStore";
import { noticeToShow } from "@jaira/ui/noticesModel";
import { useNotices } from "@jaira/ui/noticesStore";
import { hueOf } from "@jaira/ui/pillModel";
import { lookOf } from "@jaira/ui/appearanceLayer";
import { invoke, subscribe, useApp } from "@jaira/ui/store";
import { ReadOnlyJudgeContext, WorkLookContext, forgetReadOnly, readOnlyJudgeOf } from "@jaira/ui/workSummaryContext";
import { PANE, paneDefault, paneOf } from "@jaira/ui/uiState";
import { chatProjectOf } from "@jaira/ui/chatWorkflow";
import { ROOM, taskPaneEntryOf } from "@jaira/ui/splitModel";
import { MessageTypeContext, type MessageTypeStore } from "@jaira/ui/messageTypes";
import { PANEL_FOLD, panelHomeOf, roomOf } from "@jaira/ui/panelHost";
import { openInSet, push, type ShownSet } from "@jaira/ui/panelStack";
import { windowTitle } from "@jaira/ui/shellModel";
import { isPhoneWidth, phoneTypography } from "@jaira/ui/phoneModel";
import { ValuePanelContext, type PinnedValue, type ValuePanel } from "@jaira/ui/valuePanel";
import { panelOnStack } from "../components/panel/panelBridge";
import { ActivityStrip } from "../components/ActivityStrip";
import { Splitter } from "../components/files/Splitter";
import { CrashBoundary, LooseErrorBanner } from "../components/floats/CrashScreen";
import { Disconnected } from "../components/floats/Disconnected";
import { ShellFloats } from "../components/floats/ShellFloats";
import { isDesktop } from "@mist-weaver-framework/ui";
import { DRAG_REGION, DragStrip, edge, landmark } from "@mist-weaver-framework/ui";
import { TokenRoot, useLook, useTokens } from "@mist-weaver-framework/ui";
import { TouchRoot, shellTouch } from "@mist-weaver-framework/ui";
import { ArtifactInMain } from "./ArtifactInMain";
import { BoardColumn } from "./BoardColumn";
import { ChatStartRoom } from "./ChatView";
import { DebugView } from "./DebugView";
import { DropZones } from "./DropZones";
import { FILES_ROOM_BOX, FilesRoom } from "./FilesView";
import { GalleryView } from "./GalleryView";
import { LogsView } from "./LogsView";
import { PanelColumn } from "./PanelColumn";
import { SettingsView } from "./SettingsView";
import { Panes } from "./SplitPane";
import { AppContext, useShell, useShellHub } from "./shell";
import { useColumnsFit } from "./columnsFit";
import { PhoneContext } from "./phone";
import { PhoneFrame, RemoteLine } from "./PhoneFrame";
import { ProjectIcons } from "../components/ProjectIcon";
import { ShellSidebar } from "./SidebarRegion";
import { ShellTitleBar } from "./TitleBar";
import { pageGround, useLayoutRest, usePageRules, useWindowTitle } from "./windowPage";

/**
 * The shell (decision 0015): the app's one frame, drawn by the desktop's window and a browser through
 * react-native-web and natively by a phone. One store drives it — `useApp()`, called once, here — and
 * every region reads it through `useShell`. Every `View` has a room here.
 *
 * `phone`: the host is a phone's window (decision 0015, amended 2026-10-04) — the shell lays itself out
 * for it (`PhoneFrame`), and its text is larger (`phoneModel.ts`' `phoneTypography`). A desktop window or
 * a browser narrower than a phone's (`PHONE_WIDTH`) takes the same layout at the desktop's own text size
 * (the narrow-window rulings, 2026-10-25: "A + E"); wider, its columns give way (`columnsFit.ts`).
 */
export function UniversalApp({ phone = false }: { phone?: boolean } = {}): JSX.Element {
  const model = useApp();
  const { width } = useWindowDimensions();
  const layout = phone || isPhoneWidth(width);
  const { state } = model;
  // What every transcript is provided, however deep: how work between two messages is summarised
  // (the person's Appearance → Conversation), and the read-only judge that names a phase Changed —
  // asked of the project the window stands on, forgotten when a permission set changes.
  const look = useMemo(() => lookOf(state.config), [state.config]);
  const { workPhases, workRows, workThinking, workNotes } = look.conversation;
  const workLook = useMemo(() => ({ phases: workPhases, rows: workRows, thinking: workThinking, notes: workNotes }), [workPhases, workRows, workThinking, workNotes]);
  // How an account's usage is drawn, for every figure the setting governs (`limitsStore.ts`):
  // unpublished, every figure stays at the default whatever Appearance says.
  useEffect(() => publishUsageFigures(look.conversation.usageFigures), [look.conversation.usageFigures]);
  const readOnlyJudge = useMemo(() => readOnlyJudgeOf((calls) => invoke("permissionSets:judgeReadOnly", { project: state.at ?? SHARED_SESSION, calls })), [state.at]);
  useEffect(() => subscribe((message) => void (message.type === "store:invalidate" && message.scope === "workflows" && forgetReadOnly(readOnlyJudge))), [readOnlyJudge]);
  const { actions } = model;
  // Where a reader's "no, this message is markdown" is kept (`messageTypes.ts`): `ui.modes`, so a reading
  // switched in a message survives a reload — and cleared by writing "".
  const ui = state.settings.ui;
  const messageTypes = useMemo<MessageTypeStore>(
    () => ({
      get: (key) => {
        const held = ui.modes[key];
        return held === undefined || held === "" ? undefined : held;
      },
      set: (key, mime) => actions.setMode(key, mime ?? ""),
    }),
    [ui, actions],
  );
  // "Open in context panel" from any value (`valuePanel.ts`): PUSHED on the room's stack, which
  // the panel column holds (`panelBridge.ts`), and the panel unfolds.
  const at = useRef({ view: state.view, project: state.selectedProject ?? state.at });
  at.current = { view: state.view, project: state.selectedProject ?? state.at };
  const valuePanel = useMemo<ValuePanel>(() => {
    const unfold = (): void => {
      const home = panelHomeOf(roomOf(at.current.view), layout);
      if (home !== null) actions.setFold(PANEL_FOLD[home], true);
    };
    return {
      open: (item: PinnedValue) => {
        panelOnStack.get()?.((was) => push(was, { kind: "preview", key: `preview:${item.title}`, preview: item }));
        unfold();
      },
      openState: (stateId: string) => {
        const project = at.current.project;
        panelOnStack.get()?.((was) => push(was, { kind: "state", key: `state:${project ?? ""}:${stateId}`, stateId, project, tab: "configuration" }));
        unfold();
      },
      openInSet: (set: ShownSet, index: number) => {
        panelOnStack.get()?.((was) => openInSet(was, set, index));
        unfold();
      },
    };
  }, [actions, layout]);
  const appearance = useMemo(() => (phone ? { ...model.appearance, overrides: phoneTypography(model.appearance.overrides) } : model.appearance), [phone, model.appearance]);
  // The regions read the store from the hub, each drawn again only when what it read moves (`shell.ts`):
  // this component draws on every change, so what it holds is kept from drawing with it (`Body`, `Floats`).
  const hub = useShellHub(model);
  return (
    <PhoneContext.Provider value={layout}>
    <AppContext.Provider value={hub}>
      <ValuePanelContext.Provider value={valuePanel}>
        <MessageTypeContext.Provider value={messageTypes}>
          <WorkLookContext.Provider value={workLook}>
            <ReadOnlyJudgeContext.Provider value={readOnlyJudge}>
              <TokenRoot {...appearance}>
                <CrashBoundary>
                  <TouchRoot>
                    <Body layout={layout} />
                  </TouchRoot>
                </CrashBoundary>
                {/* Outside the boundary: a report about a failure must not go down with what it
                    reports. After the frame, so a phone draws them over it. */}
                <Floats />
              </TokenRoot>
            </ReadOnlyJudgeContext.Provider>
          </WorkLookContext.Provider>
        </MessageTypeContext.Provider>
      </ValuePanelContext.Provider>
    </AppContext.Provider>
    </PhoneContext.Provider>
  );
}

/** The frame for this layout — drawn when its regions' own readings move, not with `UniversalApp`. */
const Body = memo(function Body({ layout }: { layout: boolean }): JSX.Element {
  return <ProjectIcons>{layout ? <PhoneFrame /> : <Frame />}</ProjectIcons>;
});

const Floats = memo(function Floats(): JSX.Element {
  return (
    <>
      <Disconnected />
      <LooseErrorBanner />
    </>
  );
});

/**
 * The frame's regions that are handed nothing: each reads the store itself (`useShell`), and is drawn
 * again when what it read moves — not because the frame was. Drawn with the frame, choosing another
 * conversation drew the sidebar, the room and the inbox again before anything of the conversation was
 * (999 components in the first commit after the press on Windows, none of them new, 2026-12-02).
 */
const Sidebar = memo(ShellSidebar);
const TitleBar = memo(ShellTitleBar);
const Remote = memo(RemoteLine);
const Board = memo(BoardColumn);
const Panel = memo(PanelColumn);
const Rooms = memo(RoomColumns);
const Settings = memo(SettingsView);
const Logs = memo(LogsView);
const Debug = memo(DebugView);
const Gallery = memo(GalleryView);
const Inbox = memo(ShellInbox);
const FrameFloats = memo(ShellFloats);

/**
 * The frame: the sidebar, its splitter, and the body — a row the height of the window. The body is the
 * address bar over the viewport, and the activity bar under both. Each region is a file of its own
 * (`SidebarRegion.tsx`, `TitleBar.tsx`, `BoardColumn.tsx`, `PanelColumn.tsx`, and a file per room:
 * `FilesView.tsx`, `ChatView.tsx`, `SettingsView.tsx`, …).
 */
function Frame(): JSX.Element {
  const t = useTokens();
  const look = useLook();
  const { state, actions } = useShell();
  const fit = useColumnsFit();
  // The window's name outside the window (`shellModel.ts`' `windowTitle`), and the page's own rules — the
  // keyboard's focus ring, the one scrollbar. Web only; a phone has neither.
  useWindowTitle(windowTitle(state.at, state.view, state.doc?.path ?? state.dir?.path ?? null));
  usePageRules(t);
  useLayoutRest();
  const paned = state.view === "tasks" || state.view === "files" || state.view === "chat";
  return (
    // The window's ground (--bg) is the page's own canvas on web (`usePageRules` gives it to `body`); a
    // phone paints it here. Positioned on web, so it is the box of last resort for whatever is placed
    // absolutely with no positioned box nearer (a hidden probe measuring a table's columns): it clips,
    // where the page itself would grow a scrollbar and lay the whole window out ten pixels narrower.
    <View flex={1} flexDirection="row" overflow="hidden" {...((isWeb ? { position: "relative" } : {}) as object)} {...((pageGround(t) ? {} : { backgroundColor: t.v("bg") }) as object)} {...(shellTouch as object)}>
      <Sidebar />
      {/* The sidebar's splitter: a drag writes `PANE.shellSidebar` (180–520). None on a collapsed
          sidebar — folded by the person or by a narrow window (`columnsFit.ts`): the rail is a fixed
          strip of glyphs. */}
      {fit.sidebar ? (
        <Splitter
          label="Resize the sidebar"
          value={paneOf(state.settings.ui, PANE.shellSidebar)}
          reset={paneDefault(PANE.shellSidebar)}
          min={180}
          max={520}
          onChange={(size) => actions.setPane(PANE.shellSidebar, size)}
        />
      ) : null}
      <View flex={1} minWidth={0} minHeight={0} flexDirection="column">
        {/* The title bar: at least 34 tall, --panel, a --line under it — 1.5px of --rule under the
            contrast palette, a --rule under blueprint. Not over a room with panes (decision 0025): each
            pane goes top to bottom, its head at the window's top, holding what the bar would. */}
        {paned ? null : (
        <View
          {...(landmark("banner") as object)}
          flexDirection="row"
          alignItems="stretch"
          flexShrink={0}
          minHeight={34}
          backgroundColor={t.v("panel") as never}
          {...(edge(t, { bottom: look.palette === "contrast" ? 1.5 : 1 }, look.palette === "contrast" || look.palette === "blueprint" ? "rule" : "line") as object)}
          style={DRAG_REGION as never}
        >
          {/* The whole bar moves the window but for its controls, which take themselves out (`DragStrip`). */}
          <DragStrip>
            <TitleBar />
          </DragStrip>
        </View>
        )}
        {/* A phone's machine while none is reached (a tablet draws this frame): nothing on the desktop. */}
        <Remote />
        {/* The viewport: the open room, taking the rest of the height. */}
        <View flex={1} minHeight={0} flexDirection="row">
          {paned ? (
            <Rooms />
          ) : state.view === "settings" ? (
            <Settings />
          ) : state.view === "logs" ? (
            <Logs />
          ) : state.view === "debug" ? (
            <Debug />
          ) : state.view === "gallery" ? (
            <Gallery />
          ) : null}
        </View>
        <Inbox />
      </View>
      {/* The dialogs the shell raises on its own, over any room: module and orphan approvals, the init prompt. */}
      <FrameFloats />
      {/* Where a thing dragged to a place can land (decision 0025): nothing until something is dragged. */}
      {isDesktop ? <DropZones /> : null}
    </View>
  );
}

/**
 * The Tasks, Files and Chat rooms' middle column and side panel: ONE row of panes and ONE side panel for
 * the three (the person, 2026-12-04: "switching between the tasks view / chat view / files view shouldnt
 * affect the layout of the screens (or split screen, etc). it should simply switch that panel and the
 * main panel"). Going to another of them swaps the room's own view where it stands, in the pane holding
 * it (`roomSwitched`), and the sidebar its drawer; the split, the other pane and the side panel stay
 * mounted, as they were.
 *
 * Each room's own view: Tasks, the board (the focused pane's task is the selected one: the board stays
 * where it is); Files, the file; Chat, the start page — its conversation is a path (`here`), drawn as
 * any pane draws one.
 */
function RoomColumns(): JSX.Element {
  const { state, actions } = useShell();
  const view = state.view;
  const panes =
    view === "files" ? (
      <Panes view="files" at={state.doc?.path ?? state.dir?.path} roomBox={FILES_ROOM_BOX} room={<FilesRoom />} />
    ) : view === "chat" ? (
      <Panes
        view="chat"
        here={state.chat.taskId === null ? ROOM : taskPaneEntryOf(state.chat.taskId, chatProjectOf(state.chat.project, state.at) ?? undefined)}
        // The focused pane's conversation is the open one (or, on the start page, none).
        onFollow={(entry) => (entry.kind === "task" ? actions.openConversation(entry.taskId, entry.project) : entry.kind === "room" ? actions.openConversation(null) : undefined)}
        room={<ChatStartRoom />}
      />
    ) : (
      <Panes
        view="tasks"
        at={state.selected}
        onFollow={(entry) => (entry.kind === "task" ? actions.select(entry.taskId, entry.project) : undefined)}
        room={
          <>
            <Board />
            <ArtifactInMain at={state.selected} />
          </>
        }
      />
    );
  return (
    <>
      {panes}
      <Panel />
    </>
  );
}

/** The activity bar on the store: what awaits the person across projects, what runs, what ran, and the one notice to show. */
export function ShellInbox(): JSX.Element | null {
  const { state, actions } = useShell();
  const projectHues = useMemo(() => Object.fromEntries(state.projects.map((p, i) => [p.project, hueOf(p.kind, i)])), [state.projects]);
  const notices = useNotices();
  const now = useNow(30_000);
  const shownNotice = useMemo(
    () => noticeToShow(notices, state.settings.ui.noticesRead, (project) => project === SHARED_SESSION || state.projects.some((p) => p.project === project)),
    [notices, state.settings.ui.noticesRead, state.projects],
  );
  return (
    <ActivityStrip
      pending={state.pending}
      approvals={state.approvals}
      questions={state.questions}
      tasks={state.allTasks}
      projects={state.projects}
      hues={projectHues}
      // Where it belongs: a conversation in Chat, a task in Tasks with its conversation beside it.
      onOpen={({ taskId, project }) => actions.openAttention(taskId, project)}
      onStop={({ taskId, project }) => void actions.cancelTask(taskId, project)}
      notice={shownNotice}
      now={now}
      onOpenNotice={(notice) => {
        actions.openAttention(notice.taskId, notice.project, notice.stateId ?? null, notice.instanceId ?? null);
        actions.readNotice(notice, notices);
      }}
      onDismissNotice={(notice) => actions.readNotice(notice, notices)}
    />
  );
}
