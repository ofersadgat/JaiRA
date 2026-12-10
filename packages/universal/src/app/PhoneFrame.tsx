import { Activity, useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from "react";
import { atRightEdge, drawerEnds, edgeWidth, panelSwipeOpens } from "@jaira/ui/phoneModel";
import { Animated, Keyboard, PanResponder, Platform, View as RNView, useWindowDimensions, type HostInstance } from "react-native";
import { View, isWeb } from "@tamagui/core";
import { inboxItemsOf } from "@jaira/ui/inboxModel";
import { awaitingCount } from "@jaira/ui/noticesModel";
import { hueOf } from "@jaira/ui/pillModel";
import { windowTitle } from "@jaira/ui/shellModel";
import { InboxRoom } from "../components/InboxRoom";
import { Pill } from "../components/Pill";
import { ShellFloats } from "../components/floats/ShellFloats";
import { useKeyboardTop } from "@mist-weaver-framework/ui";
import { Press, Txt, WINDOW_GUTTER, edge, landmark } from "@mist-weaver-framework/ui";
import { useLook, useTokens } from "@mist-weaver-framework/ui";
import { shellTouch } from "@mist-weaver-framework/ui";
import { ArtifactInMain } from "./ArtifactInMain";
import { BoardColumn } from "./BoardColumn";
import { ChatView } from "./ChatView";
import { DebugView } from "./DebugView";
import { FilesView } from "./FilesView";
import { GalleryView } from "./GalleryView";
import { LogsView } from "./LogsView";
import { PanelColumn } from "./PanelColumn";
import { SettingsView } from "./SettingsView";
import { useShell } from "./shell";
import { useSheetInset } from "./columnsFit";
import { ShellSidebar } from "./SidebarRegion";
import { ShellTitleBar } from "./TitleBar";
import { phoneDrawer, phoneInbox, phonePanelOpener, rightEdgeTouch, sheetAsk, sheetCovers } from "./viewState";
import { remoteStatus, useOpenPhoneMachines } from "./remoteStatus";
import { pageGround, usePageRules, useWindowTitle } from "./windowPage";

/**
 * The frame on a phone (decision 0015, amended 2026-10-04: the mobile pass). The desktop's regions, each
 * where a phone has room for it:
 *
 * - **the title bar** on top, as on the desktop, with the sidebar's ▸| at its start — a dot on it while
 *   something waits for the person;
 * - **the room** under it, the whole width;
 * - **the sidebar** a drawer slid over the room from the left, the same column (`ShellSidebar`), with an
 *   INBOX row at its root beside All tasks and All conversations; a choice in it closes it, as does a
 *   press on what it covers;
 * - **the context panel** a sheet over the room (`PanelColumn` → `PanelSheet`);
 * - **the inbox strip** gone: the INBOX row opens the Inbox room (`InboxRoom`) in its place;
 * - **the machine**, while none is connected: a line under the title bar saying so, which opens the
 *   phone's machines in Settings → Machines (`RemoteLine`). The shell does not wait for a machine to be drawn.
 *
 * The keyboard: the frame stands clear of it, so what is at its foot — a composer, a sheet's field —
 * rides on it (`useKeyboardTop`, on iOS; Android resizes the window for it, `adjustResize`). How it looks:
 *
 *   the title bar   row, at least 44 tall, --panel, a --line under it
 *   ▸|              44 wide, app 13/12.5; the dot 8 round, --warn, 3 after it and 2 above its top
 *   the drawer      the sidebar at 86% of the width (330 at most), sliding in over 180ms; --scrim over the
 *                   rest, as dark as the drawer is out. A swipe right from the screen's left edge (its first
 *                   20) pulls it out under the finger, a swipe left on it pushes it back (`drawerSettles`);
 *                   a swipe the system cuts off puts it back where it stood (`drawerEnds`)
 *   the panel       a swipe left from the screen's right edge (its last 20) opens the room's context panel:
 *                   unfolded where it folds, its sheet raised to half at least (`panelSwipeOpens`: 48 in, or
 *                   a flick). Not while the drawer is out, nor where the room has no panel or nothing on it,
 *                   nor from a run's Steps rail, which owns that edge (`rightEdgeTouch`)
 */
export function PhoneFrame(): JSX.Element {
  const t = useTokens();
  const look = useLook();
  const { state } = useShell();
  useWindowTitle(windowTitle(state.at, state.view, state.doc?.path ?? state.dir?.path ?? null));
  usePageRules(t);
  const drawer = phoneDrawer.use();
  const inbox = phoneInbox.use();
  const awaiting = awaitingCount(state);
  // A choice made — a conversation, a file, a task, a Settings page, a run walked into — closes the drawer.
  useEffect(() => phoneDrawer.set(false), [state.chat.taskId, state.doc?.path, state.selected, state.section, state.trail.length]);
  // The keyboard's cover over the frame's foot, which the frame stands clear of.
  const frame = useRef<HostInstance>(null);
  const keyboardTop = useKeyboardTop();
  const [cover, setCover] = useState(0);
  useEffect(() => {
    // Android resizes the window for its keyboard (`adjustResize`): there is nothing to stand clear of.
    if (keyboardTop === null || Platform.OS !== "ios") return setCover(0);
    frame.current?.measureInWindow((_x, y, _w, h) => setCover(Math.max(0, y + h - keyboardTop)));
  }, [keyboardTop]);
  return (
    <RNView ref={frame} style={{ flex: 1, paddingBottom: cover, ...(pageGround(t) ? {} : { backgroundColor: t.v("bg") as string }), ...(isWeb ? { position: "relative", overflow: "hidden" } : {}) }} {...(shellTouch as object)}>
      <DrawerHost open={drawer}>
      <View
        {...(landmark("banner") as object)}
        flexDirection="row"
        alignItems="stretch"
        flexShrink={0}
        minHeight={44}
        backgroundColor={t.v("panel") as never}
        {...(edge(t, { bottom: look.palette === "contrast" ? 1.5 : 1 }, look.palette === "contrast" || look.palette === "blueprint" ? "rule" : "line") as object)}
      >
        {/* A desktop window narrower than a phone draws this frame too: clear of the buttons a Mac puts on the left. */}
        <View width={WINDOW_GUTTER.left(0) as never} flexShrink={0} />
        <Press onPress={() => phoneDrawer.set(true)} label="Open the sidebar" title="open the sidebar" width={44} flexShrink={0} alignItems="center" justifyContent="center" position="relative">
          <View flexDirection="row" alignItems="flex-start">
            <Txt spec={{ voice: "app", scale: 13 / 12.5, ls: -0.05 }}>▸|</Txt>
            {awaiting > 0 && !inbox ? <View width={8} height={8} marginLeft={3} marginTop={-2} borderRadius={4} backgroundColor={t.v("warn") as never} /> : null}
          </View>
        </Press>
        {inbox ? <InboxTitle n={awaiting} /> : <ShellTitleBar />}
      </View>
      <RemoteLine />
      <View flex={1} minHeight={0} flexDirection="column" {...((isWeb ? { position: "relative" } : {}) as object)}>
        {inbox ? <ShellInboxRoom /> : <Room />}
      </View>
      </DrawerHost>
      <ShellFloats />
    </RNView>
  );
}

/**
 * The phone's machine, while it is not connected (`remoteStatus`): the shell is drawn at once and its
 * projects come with the machine, so this line says why there are none yet — no machine paired, one being
 * reached, one not answering — and opens Settings → Machines, where the phone's machines are. How it looks: a row, 40 tall, padding 0 12,
 * gap 8, --panel-2, a --line under it; a dot 8 round (--dim, --accent reaching, --warn not answering), the
 * words app 13/12.5 one line, and Connect / Details app 13/12.5 600 --accent at the end.
 */
export function RemoteLine(): JSX.Element | null {
  const t = useTokens();
  const status = remoteStatus.use();
  const openMachines = useOpenPhoneMachines();
  if (status === null) return null;
  const words =
    status.state === "none" ? "No machine connected" : status.state === "connecting" ? `Connecting to ${status.label ?? "your machine"}…` : `${status.label ?? "Your machine"}: ${status.detail ?? "not answering"}`;
  return (
    <Press onPress={openMachines} label={`${words}. ${status.state === "none" ? "Connect" : "Details"}`} flexShrink={0} height={40} paddingHorizontal={12} flexDirection="row" alignItems="center" gap={8} box={({ pressed }) => ({ backgroundColor: t.v(pressed ? "panel-3" : "panel-2"), ...(edge(t, { bottom: 1 }) as object) })}>
      <View width={8} height={8} borderRadius={4} backgroundColor={t.v(status.state === "problem" ? "warn" : status.state === "connecting" ? "accent" : "dim") as never} />
      <Txt spec={{ voice: "app", scale: 13 / 12.5 }} ellip flex={1} minWidth={0}>
        {words}
      </Txt>
      <Txt spec={{ voice: "app", scale: 13 / 12.5, weight: 600, color: "accent" }}>{status.state === "none" ? "Connect" : "Details"}</Txt>
    </Press>
  );
}

/** The open room, the whole width. In Tasks the board, with the context panel as a sheet over it. */
function Room(): JSX.Element | null {
  const { state } = useShell();
  const inset = useSheetInset();
  // Under a full sheet the board is out of sight: hidden, its state kept and its draws put off until it
  // shows again, rather than drawn for nobody on every change (`sheetCovers`).
  const covered = sheetCovers.use();
  if (state.view === "tasks") {
    return (
      <>
        {/* The board stops above the sheet's head. */}
        <Activity mode={covered ? "hidden" : "visible"}>
          <View flex={1} minWidth={0} minHeight={0} paddingBottom={inset}>
            <BoardColumn />
          </View>
        </Activity>
        {/* Outside the Activity: hiding the board under a full sheet must not put the artifact away. */}
        <ArtifactInMain at={state.selected} />
        <PanelColumn />
      </>
    );
  }
  if (state.view === "files") return <FilesView />;
  if (state.view === "chat") return <ChatView />;
  if (state.view === "settings") return <SettingsView />;
  if (state.view === "logs") return <LogsView />;
  if (state.view === "debug") return <DebugView />;
  if (state.view === "gallery") return <GalleryView />;
  return null;
}

/** The Inbox room's title: its name and how many wait. */
function InboxTitle({ n }: { n: number }): JSX.Element {
  return (
    <View flex={1} flexDirection="row" alignItems="center" gap={8} paddingRight={12} minWidth={0}>
      <Txt register="app-title">Inbox</Txt>
      {n > 0 ? <Pill kind="waiting" n={n} title={`${n} waiting on you`} /> : null}
    </View>
  );
}

/** The Inbox room on the store: a card opens its task, standing on the question at its panel's foot. */
function ShellInboxRoom(): JSX.Element {
  const { state, actions } = useShell();
  const items = useMemo(() => inboxItemsOf(state), [state.pending, state.approvals, state.questions]); // eslint-disable-line react-hooks/exhaustive-deps
  const hues = useMemo(() => Object.fromEntries(state.projects.map((p, i) => [p.project, hueOf(p.kind, i)])), [state.projects]);
  return (
    <InboxRoom
      items={items}
      projects={state.projects}
      hues={hues}
      onOpen={(item) => {
        if (item.taskId === undefined) return;
        phoneInbox.set(false);
        actions.openAttention(item.taskId, item.project);
        sheetAsk.set({ detent: "half", at: Date.now() });
      }}
    />
  );
}

/** How much of either screen edge a swipe in from it starts in (`edgeWidth`: wider on Android, for its Back). */
const ANDROID = Platform.OS === "android";
const EDGE = edgeWidth(ANDROID);

/**
 * The sidebar, slid over the room from the left — by ▸|, or by a finger from the screen's left edge,
 * following it; a press on the rest closes it, and so does a swipe back to the left. A finger in from the
 * screen's right edge opens the room's context panel instead (`phonePanelOpener`).
 */
function DrawerHost({ open, children }: { open: boolean; children: ReactNode }): JSX.Element {
  const t = useTokens();
  const win = useWindowDimensions();
  const width = Math.min(330, Math.round(win.width * 0.86));
  // How far out the drawer is: 0 shut, `width` all the way.
  const out = useRef(new Animated.Value(open ? width : 0)).current;
  const [shown, setShown] = useState(open);
  /** A finger is moving it. */
  const [dragging, setDragging] = useState(false);
  const live = useRef({ width, open, screen: win.width });
  live.current = { width, open, screen: win.width };
  const animate = (to: number, done?: () => void): void => {
    Animated.timing(out, { toValue: to, duration: 180, useNativeDriver: !isWeb }).start(({ finished }) => {
      if (finished) done?.();
    });
  };
  // Opened or closed by the store (▸|, a choice made in it): slid in, or out and then gone — gone after the
  // slide's time whether or not the slide says it finished, since one that is cut short says it did not,
  // and a drawer left standing at nothing would still take every touch.
  useEffect(() => {
    if (open) {
      // Typing ends as the drawer comes out: the keyboard would stand over the sidebar's lower half.
      Keyboard.dismiss();
      setShown(true);
      animate(width);
      return undefined;
    }
    animate(0, () => setShown(false));
    const gone = setTimeout(() => setShown(false), 260);
    return () => clearTimeout(gone);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  // Where the touch began: a pan's own start is not known until it is granted, and the edge is asked before.
  const began = useRef(Number.POSITIVE_INFINITY);
  /**
   * A drag of the drawer is over, the drawer to stand out (`opened`) or in: slid there, the store told, and
   * the layer no longer held for a finger. Shut, it slides away and is gone after the slide's time.
   */
  const settle = (opened: boolean): void => {
    setDragging(false);
    if (opened) {
      animate(live.current.width);
      phoneDrawer.set(true);
    } else if (live.current.open) phoneDrawer.set(false);
    else {
      animate(0, () => setShown(false));
      setTimeout(() => setShown(live.current.open), 260);
    }
  };
  /**
   * A drag that moves the drawer: from where it stood, settled by `drawerEnds` — where it is let go, or,
   * cut off (iOS takes the touch when a scroll view under the finger starts to scroll), back where it was.
   */
  const dragger = (from: () => number) => {
    let start = 0;
    let wasOpen = false;
    const end =
      (cancelled: boolean) =>
      (_e: unknown, g: { dx: number; vx: number }): void =>
        settle(drawerEnds({ cancelled, at: start + g.dx, velocity: g.vx }, live.current.width, wasOpen));
    return {
      onPanResponderGrant: () => {
        // A finger pulling the drawer out ends typing, as ▸| does (the store's opening, above).
        Keyboard.dismiss();
        start = from();
        wasOpen = live.current.open;
        setShown(true);
        setDragging(true);
      },
      onPanResponderMove: (_e: unknown, g: { dx: number }) => out.setValue(Math.max(0, Math.min(live.current.width, start + g.dx))),
      onPanResponderRelease: end(false),
      onPanResponderTerminate: end(true),
      onPanResponderTerminationRequest: () => false,
    };
  };
  // Which edge the drag being taken came in from.
  const side = useRef<"left" | "right" | null>(null);
  const edge = useMemo(
    () => {
      const pull = dragger(() => 0);
      return PanResponder.create({
        // Asked of every drag before what is under it, and taken only from the screen's left edge going
        // right (the drawer) or its right edge going left (the panel): a tap, and every other drag, are
        // left to what is under the finger.
        onStartShouldSetPanResponderCapture: (e) => {
          began.current = e.nativeEvent.pageX;
          side.current = null;
          rightEdgeTouch.owned = false;
          return false;
        },
        onMoveShouldSetPanResponderCapture: (_e, g) => {
          if (live.current.open || Math.abs(g.dx) <= Math.abs(g.dy) * 1.5) return false;
          if (began.current < EDGE && g.dx > 8) side.current = "left";
          else if (atRightEdge(began.current, live.current.screen, ANDROID) && g.dx < -8 && !rightEdgeTouch.owned && phonePanelOpener.get() !== null) side.current = "right";
          return side.current !== null;
        },
        onPanResponderGrant: () => (side.current === "left" ? pull.onPanResponderGrant() : undefined),
        onPanResponderMove: (e, g) => (side.current === "left" ? pull.onPanResponderMove(e, g) : undefined),
        onPanResponderRelease: (e, g) => {
          if (side.current === "left") return pull.onPanResponderRelease(e, g);
          if (side.current === "right" && panelSwipeOpens(g.dx, g.vx)) phonePanelOpener.get()?.();
          return undefined;
        },
        onPanResponderTerminate: (e, g) => (side.current === "left" ? pull.onPanResponderTerminate(e, g) : undefined),
        onPanResponderTerminationRequest: pull.onPanResponderTerminationRequest,
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const back = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_e, g) => g.dx < -8 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
        ...dragger(() => live.current.width),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  // Shut through the store; and, were a drag ever left holding the layer over a shut drawer, the press on
  // the layer lets it go too, rather than asking the store for a close it already has.
  const close = (): void => settle(false);
  const slide = out.interpolate({ inputRange: [0, Math.max(1, width)], outputRange: [-width, 0], extrapolate: "clamp" });
  const dim = out.interpolate({ inputRange: [0, Math.max(1, width)], outputRange: [0, 1], extrapolate: "clamp" });
  return (
    <>
      <RNView {...edge.panHandlers} style={{ flex: 1, minHeight: 0 }}>
        {children}
      </RNView>
      {shown ? (
        // Shut, it takes no touch while it slides away.
        <RNView {...back.panHandlers} pointerEvents={open || dragging ? "auto" : "none"} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, flexDirection: "row", zIndex: 50 }}>
          <Animated.View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, opacity: dim }}>
            <Press onPress={close} label="Close the sidebar" position="absolute" top={0} left={0} right={0} bottom={0} box={() => ({ backgroundColor: t.v("scrim") })} />
          </Animated.View>
          <Animated.View style={{ width, height: "100%", flexDirection: "row", alignItems: "stretch", transform: [{ translateX: slide }], shadowColor: "#000", shadowOpacity: 0.25, shadowRadius: 16, elevation: 12 }}>
            <ShellSidebar
              phone={{
                width,
                inbox: phoneInbox.get(),
                onInbox: () => {
                  phoneInbox.set(true);
                  close();
                },
                onLeaveInbox: () => phoneInbox.set(false),
                // A room chosen is the room to look at: the panel's sheet goes down to its head.
                onRoom: () => sheetAsk.set({ detent: "peek", at: Date.now() }),
                onClose: close,
              }}
            />
          </Animated.View>
        </RNView>
      ) : null}
    </>
  );
}
