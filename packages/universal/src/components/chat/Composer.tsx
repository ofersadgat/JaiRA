import { createContext, useContext, useEffect, useMemo, useRef, useState, type ComponentProps, type JSX, type ReactNode } from "react";
import { Keyboard, Modal, Platform, Text as RNText, TextInput, View as RNView, useWindowDimensions, type LayoutChangeEvent, type TextInputInstance, type HostInstance } from "react-native";
import { View, isWeb } from "@tamagui/core";
import { tip } from "@mist-weaver-framework/ui";
import { Reads, steadyMemo, useDictation, useHeld, useSteadyHandlers, withDictation } from "@mist-weaver-framework/ui";
import { transcribeHere, useDictationOffer } from "@jaira/ui/speechOffer";
import {
  REASONING_EFFORTS,
  contextFill,
  formatTokens,
  heldTools,
  isSpent,
  toneOfContext,
  type ChatPlanView,
  type ChatSettings,
  type ContextReading,
  type PermissionSet,
  type ReasoningEffort,
  type WritableSetLayer,
  type NamedRun,
} from "@jaira/shared/browser";
import { ASK_LIST, NEW_MODEL, OWN_MODEL, NAMES_ALONE, askNamesOf, askSlotsOf, canAskMore, newAskId, withModelAdded, withModelChanged, withModelDropped, type AskName } from "@jaira/ui/askedModels";
import { effortsOf } from "@jaira/ui/modelPicker";
import { mentionAt, withFiles, withMention, type ComposerFile } from "@jaira/ui/composerCards";
import { useKeptDraft } from "@jaira/ui/composerDrafts";
import { canSendOf, chipValuesOf, chipWordsAt, composerFactsOf, downChipWords, downFixWordsOf, mapOfSettings, routeDownOf, routeOf, sendTitleOf, shortChipWords, type ChipStep, type RouteDown } from "@jaira/ui/composerModel";
import { commandGroupsOf, type Parked } from "@jaira/ui/composerPermissionSet";
import {
  collapsedOf,
  decidedTagOf,
  footFitOf,
  foldableOf,
  runtimeAnswersOf,
  runtimeRowsOf,
  segmentsOf,
  stackBucketOf,
  withLayerAdded,
  withLayerMoved,
  withLayerRemoved,
  withLayerSwapped,
  type LayerSegment,
  type StackSegment,
} from "@jaira/ui/composerStack";
import { useComposerStack, type StackHost } from "@jaira/ui/composerStackHost";
import { usePermissionBoardHost } from "@jaira/ui/permissionBoardHost";
import type { FloatRect } from "@jaira/ui/floatPlace";
import { accountFor, useLimits, useNow, useUsageFigures } from "@jaira/ui/limitsStore";
import { levelsFooter, useModelParameters } from "@jaira/ui/modelParameters";
import type { ContextTotal } from "@jaira/ui/runConversationModel";
import { figureOf } from "@jaira/ui/usageFigure";
import { NO_STACK, PLAIN_SCROLLER, Press, Txt, edge, font } from "@mist-weaver-framework/ui";
import { enterByKeyHandler, enterEmpties, enterSubmits, isDesktop, pickFiles, useFileDropZone, useWindowFocused } from "@mist-weaver-framework/ui";
import { useTokens, type Tokens } from "@mist-weaver-framework/ui";
import { MenuLayer } from "@mist-weaver-framework/ui";
import { Float } from "../floats/Float";
import { Icon, type IconName } from "../panel/Icon";
import { Svg } from "@mist-weaver-framework/ui";
import { INK, Ring } from "../usage/Ring";
import { ChipCard, ThinkingBody } from "./ComposerCards";
import { SaveStack, StackBar, StackPanel, ToolsSwitch, useOpenSettingsTools, type LayerActions, type StackCardHost, type StackDoor } from "./ComposerStack";
import { ToolsBody } from "./ComposerTools";
import { ModelPicker } from "./ModelPicker";
import { AskedLine, NamesMenu, OverPills } from "./ComposerNames";
import { changedUnder, mayStart, nameMenuOf, pictureMenuOf, startsAt, withNear, withoutName } from "@jaira/ui/chatNames";
import { useAskedNames, type NamesHost } from "@jaira/ui/chatNamesHost";
import { isPictureFile, PICTURE_MOST, receivedFiles } from "@jaira/ui/keptPictures";
import type { PickedFile } from "@mist-weaver-framework/ui";
import type { SaidPicture } from "@jaira/shared/browser";
import { PictureThumb } from "./SaidPictures";
import { Pulse } from "@mist-weaver-framework/ui";
import { AccountCard, ContextCard, SpentLine } from "./UsageCards";
import { FigureFace } from "../usage/Figures";
import { useChatZoom } from "./ZoomBox";
import { BrandIcon } from "../settings/bits";
import { usePhone } from "../../app/phone";
import { useShellOrNull } from "../../app/shell";
import { useKeyboardShown } from "@mist-weaver-framework/ui";

/** Before the plan is read: one list each, so what is worked out from them is not worked out again. */
const NO_ROUTES: string[] = [];
const NO_MODELS: ChatPlanView["available"]["models"] = [];

/** The box's height from a text measured beside it, not from the box (JaiRA for Windows: see the box's `onLayout`). */
const MEASURED = Platform.OS === "windows";

const NO_PICTURES: readonly SaidPicture[] = [];

/** A file's bytes as base64, as the browser writes them: off the page's thread, and of any size. */
const base64Of = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^[^,]*,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/** One thing going with the message: what it is called, what is to be said of it, and its × where it can be taken out. */
function FileChip({ name, note, title, picture, project, onRemove }: { name: string; note?: string | undefined; title: string; picture?: string | undefined; project: string | undefined; onRemove: (() => void) | undefined }): JSX.Element {
  const t = useTokens();
  return (
    <View flexDirection="row" alignItems="center" gap={5} maxWidth={260} minHeight={24} paddingTop={2} paddingRight={onRemove === undefined ? 9 : 4} paddingBottom={2} paddingLeft={picture !== undefined ? 4 : 7} borderWidth={1} borderStyle="solid" borderColor={t.v("line") as never} borderRadius={999} backgroundColor={t.v("panel-2") as never} {...(tip(title) as object)}>
      {picture !== undefined ? <PictureThumb path={picture} project={project} /> : <Icon name="clip" size={12} color={String(t.v("dim"))} />}
      <Txt spec={{ voice: "app", scale: 11.5 / 12.5 }} ellip minWidth={0} flexShrink={1}>
        {name}
      </Txt>
      {note !== undefined ? (
        <Txt spec={{ voice: "app", scale: 11 / 12.5, color: "dim" }} ellip minWidth={0} flexShrink={1}>
          {note}
        </Txt>
      ) : null}
      {onRemove !== undefined ? (
        <Press onPress={onRemove} label={`Remove ${name}`} paddingHorizontal={4} flexShrink={0}>
          {({ hovered }) => <Txt spec={{ voice: "app", scale: 11.5 / 12.5, color: hovered ? "text" : "dim" }}>×</Txt>}
        </Press>
      ) : null}
    </View>
  );
}

/**
 * Where the box is measured, it is always its tallest and this cuts it to the draft's height. React
 * Native for Windows does not tell the box's text a new size, so a box that grows keeps scrolling its
 * text within the height it was made at, lifting the first lines out of sight.
 */
/**
 * The box's face where it is measured. React Native for Windows lays a box's lines out 2.7 of the size
 * apart in the app's bundled faces (DM Sans, JetBrains Mono - the same files lay out at 1.3 in a GDI
 * RichEdit), and it ignores a line height: the system's face at its own line, there.
 */
const BOX_FACE = MEASURED ? { fontFamily: "Segoe UI", fontWeight: "400", lineHeight: undefined } : {};

function Clip({ height, children }: { height: number; children: ReactNode }): JSX.Element {
  if (!MEASURED) return <>{children}</>;
  return <RNView style={{ height, overflow: "hidden" }}>{children}</RNView>;
}

/**
 * The composer: the box a message is typed into, what it will run as, and the button that sends it.
 * What the chips say and whether Enter sends are `composerModel.ts`'s; what the cards compute is
 * `composerCards.ts`' and every edit of the map `composerPermissionSet.ts`'s; the account's figure is
 * `usageFigure.ts`'s. Typing is a native `TextInput`; Enter sends on a keyboard (Shift+Enter breaks
 * the line), the button everywhere. Each chip opens its card (`ComposerCards.tsx`,
 * `ComposerTools.tsx`), the figure the account's and the ring the context's (`UsageCards.tsx`); `@`
 * completes a project path over the box; the clip attaches files (web — a phone has no picker here
 * yet).
 *
 *   the composer      padding 10 16 14, --bg
 *   its frame         900 at most, centred, padding 1, radius 22, --line (focused, in a window in front:
 *                     --accent 55% into --line; a file over it: --accent) — a ring rather than a border
 *   its shell         column, radius 21, --panel (off: --panel-2)
 *   the files         row, wrapping, gap 6, padding 9 12 0; a file a pill: padding 2 4 2 7, 1px --line,
 *                     --panel-2, at most 260, app 11.5/12.5; the clip 12 --dim; × --dim (hovered --text)
 *   its first line    what the agent is doing, when `liveStatus` puts it here (`LiveStatusLine`)
 *   the text          app 13.5/12.5, line 1.55, padding 13 15 6 (under a first line, 6 15 6), --text, at least 54 tall, at most
 *                     40% of the window, growing with what is typed; the placeholder --tok-hint
 *   the `@` list      over the box, its width, 4 apart: column, at most 240, padding 4, 1px --line,
 *                     radius 10, --panel, 0 8 24 rgb(0 0 0 / 18%); a path padding 4 8, radius 6, app
 *                     12/12.5 (hovered --panel-2)
 *   the foot          row, centred, gap 5, padding 5 7 7 8, ONE line at every width: as the room narrows the
 *                     permission stack folds its middle into `⋯ {n}` first, then the chips' words drop in
 *                     steps (`footFitOf`; the composer mockups, 2026-10-25, design 1) — every word;
 *                     shorter (the model without its route, "default"), and the stack collapses to the
 *                     shield, the bottom layer's icon and `+n`; the model's name and the other chip's
 *                     icon; icons alone — and the live note's words go at the third. The live note, the
 *                     meter, ⤢, the clip and send stand together at the right end. Each chip's width in
 *                     each look, and the stack's whole, folded and collapsed, is measured off screen (the
 *                     ruler)
 *   the stack         the Permissions chip as the stack (decision 0023 §4.1): `ComposerStack.tsx`'s bar,
 *                     the shield (the whole stack, in the browser), a segment per layer, `tools` (today's
 *                     Tools card, the run's answers marked on their lines) and `+`
 *   a chip            pill, padding 3 9, 1px transparent, gap 5, at most 210, app 11.5/12.5, --dim;
 *                     hovered --fill-ghost-hover and --text; open --fill-ghost-selected, a --line edge,
 *                     --text; overridden --accent; the icon 13, --tok-hint (overridden --accent)
 *   several models    where a message may go to several (decision 0040): a `+` after the model chip, 26 round,
 *                     --accent. With more than one, a pill each in the chip's place, 4 apart: 30 tall, 1px
 *                     --line, padding 0 4 0 10, gap 6; the brand 13, the name app 500 12/12.5 --text, its
 *                     route and level --dim (two only: with three or more they are its title), × 22; the one
 *                     its card is open on --accent 13% with an --accent edge; one whose route is down --bad.
 *                     Then `+ Model`, --accent. As the room narrows, the names and a `+`; then one chip: the
 *                     brands, `{n} models`, and the `+` joined to it. The thinking chip and the account's
 *                     figure go: each model has its own
 *   the figure        the account's figure: data 500 11/12, line 1, padding 2 5, radius 6, 2 in on
 *                     the left; its tone's colour (--dim for the accent tone)
 *   the meter         the context ring: 26 tall, padding 0 5, radius 13, gap 6; the ring 16
 *   the live note     row, gap 6, app 11/12.5, --accent (waiting: --dim)
 *   the clip          26 round, the paperclip 15, --dim; hovered --panel-2 and --text
 *   dictate           before the clip, where a dictation route is set and the window has a microphone:
 *                     26 round, the microphone 15, --dim (failed: --bad, the title says why); recording
 *                     --bad with a stop square of --panel; while it is written down, a pulse
 *   send              30 round, --accent, the arrow 16 in --panel; disabled --panel-2, --tok-hint, at
 *                     half opacity
 *   stop              30 round. FILLED --bad while something runs, its mark in --panel; the mark says what
 *                     is stopped: a 10 square (radius 2), the agent's reply; the power sign 16, the whole
 *                     workflow. OUTLINED (1.5px --bad on --panel, hovered a --bad wash) with the power sign in --bad: nothing
 *                     runs, and it ends the conversation (the person, 2026-12-31: "something is running" is
 *                     the solid colour, and the reply or the workflow is the stop or the power icon)
 *   on a phone        16 → 8 either side. While the keyboard is up the chips fold to the
 *                     model's and a ⋯ that puts the keyboard down to show them all, and the tray steps
 *                     aside (decision 0015, amended 2026-10-04). ⤢ writes in a full screen of its own.
 *   the tray          what is tucked under the frame (`EnvironmentBar.tsx`): the frame's width, its top
 *                     22 under the frame's foot, behind it; with one, 10 under the composer, not 14
 */
const ComposerDrawn = steadyMemo(function ComposerDrawn({
  plan: givenPlan,
  busy,
  joinable,
  overrides: given,
  onOverrides: onGiven,
  onSend,
  onStop,
  stops = "turn",
  onEnd,
  disabled,
  placeholder,
  value,
  onValue,
  draftKey,
  usage,
  mentions,
  readMention,
  stack: stackHost,
  names: namesHost,
  pictures = NO_PICTURES,
  saveLayers,
  several = false,
  comparing = false,
  tray,
  head,
}: {
  plan: ChatPlanView | null;
  busy?: boolean | undefined;
  joinable?: boolean | undefined;
  overrides: ChatSettings;
  onOverrides: (next: ChatSettings) => void;
  /** Send it: `false` when nothing took it, so the box keeps what was typed; anything else empties it. */
  /** `run`: the workflow the message starts, with what the box was asked for of its inputs. */
  onSend: (message: string, run?: NamedRun) => boolean | void;
  onStop?: (() => void) | undefined;
  /** What `onStop` stops, which the button's mark says: the reply being written, or the whole workflow. */
  stops?: "turn" | "workflow" | undefined;
  /**
   * End the conversation: while nothing is answering and the box is empty, Stop stands where Send was
   * and ends it. Absent: no Stop then. Enter on an empty box is not this — it sends nothing.
   */
  onEnd?: (() => void) | undefined;
  disabled?: string | undefined;
  placeholder?: string | undefined;
  value?: string | undefined;
  onValue?: ((next: string) => void) | undefined;
  draftKey?: string | undefined;
  usage?: { context: ContextReading | null | undefined; total?: ContextTotal | undefined; onCompact?: ((focus?: string) => void) | undefined; cost?: number | undefined } | undefined;
  /** Project paths matching a query — what `@` completes against. Absent ⇒ `@` is an ordinary character. */
  mentions?: ((query: string) => Promise<string[]>) | undefined;
  /** One mentioned file's text, for inlining. Absent ⇒ a mention stays a path. */
  readMention?: ((path: string) => Promise<string>) | undefined;
  /**
   * Where the permission stack is read and written (decision 0023 §4.1): the project, and the
   * conversation's task for its run's answers. Absent ⇒ the stack is drawn from the settings alone, and
   * nothing is browsed, pinned or saved.
   */
  stack?: StackHost | undefined;
  /** Whose message it is, where one may start with names (decision 0041 §6). Absent: an `@` is a file's alone. */
  names?: NamesHost | undefined;
  /** The pictures this conversation has said, oldest first: an `@` names one of them. */
  pictures?: readonly SaidPicture[] | undefined;
  /** Where "save this stack as a set" may write; `project` also lets a layer be pinned to the project. */
  saveLayers?: readonly WritableSetLayer[] | undefined;
  /** A message may be asked of several models at once (decision 0040): the `+`. */
  several?: boolean | undefined;
  /** Several have answered already, and the next goes to all: the conversation's own is let go by choosing another's answer, not here. */
  comparing?: boolean | undefined;
  /** Whether there is a tray tucked under the frame, and a first line over what is typed: each is drawn by {@link ComposerSlot}. */
  tray: boolean;
  head: boolean;
}): JSX.Element {
  const t = useTokens();
  const win = useWindowDimensions();
  // Two fifths of the window, in the box's own points (`ZoomBox`).
  const tallest = (win.height * 0.4) / useChatZoom();
  const [own, setOwn] = useKeptDraft(value === undefined ? draftKey : undefined);
  const draft = value ?? own;
  const setDraft = (next: string): void => (onValue !== undefined ? onValue(next) : setOwn(next));
  // The names it starts with: what they make of the settings is what every chip shows, before it is sent.
  const standing = givenPlan?.settings.model;
  const { view: namesView, leading, asked: heard, given: filled, give } = useAskedNames(namesHost, draft, given, standing !== undefined && givenPlan?.effective.names?.[standing]?.workflow !== undefined ? standing : undefined, pictures.at(-1)?.path);
  const overrides = heard?.settings ?? given;
  const plan = useMemo(() => (heard?.plan === undefined ? givenPlan : { ...heard.plan, ...(givenPlan !== null ? { live: givenPlan.live } : {}) }), [heard?.plan, givenPlan]);
  const { onOverrides } = useSteadyHandlers({
    onOverrides: (next: ChatSettings): void => {
      if (heard?.settings === undefined) return onGiven(next);
      const { settings, said } = changedUnder(given, heard.settings, next);
      if (said) setDraft(leading?.words ?? draft);
      onGiven(settings);
    },
  });
  /** The name nothing has that was let go as plain words. */
  const [plainName, setPlainName] = useState<string>();
  const plain = leading?.unknown !== undefined && leading.unknown.name === plainName;
  const [focused, setFocused] = useState(false);
  /** The ring is lit only while the window is in front too: behind another window it is grey, as when another pane took the focus. */
  const windowFocused = useWindowFocused();
  const [height, setHeight] = useState(54);
  const [boxWidth, setBoxWidth] = useState(0);
  /** What is going with the message: dropped files, and mentioned ones — part of the draft. */
  const [files, setFiles] = useState<ComposerFile[]>([]);
  // A name that starts from a picture takes the chat's last one where none is attached, shown as attached.
  const standIn = files.some((file) => file.picture !== undefined || file.coming !== undefined) ? undefined : heard?.picture;
  const standKey = standIn?.from.map((picture) => picture.path).join("\n") ?? "";
  const [takenOut, setTakenOut] = useState<string>();
  const stood = standIn === undefined || (standIn.needed && takenOut === standKey) ? NO_PICTURES : standIn.from;
  const wantsPicture = standIn?.needed === true && stood.length === 0 ? (standIn.from.length > 0 ? "taken out" : "none") : undefined;
  const keptFor = namesHost?.project ?? stackHost?.project;
  /** The `@` completion: what is being typed after it, where it started, and what matched. */
  const [mention, setMention] = useState<{ at: number; query: string; paths: string[] } | null>(null);
  const [caret, setCaret] = useState(0);
  /** What an unticked tool would run under if ticked again. Never sent. */
  const [parked, setParked] = useState<Parked>({});
  // The permission STACK (decision 0023 §2.6, §4.1): the layers the settings name, composed by the
  // engine; the map the Tools card draws is what they come to, and what it writes is the tools layer.
  const planned = plan?.settings ?? EMPTY_SETTINGS;
  const inherited = useMemo(() => mapOfSettings(planned), [planned]);
  const stack = useComposerStack({ host: stackHost, settings: planned, inherited, overrides, onOverrides });
  const permissionBoard = usePermissionBoardHost({ stack, host: stackHost });
  const facts = composerFactsOf(plan, undefined, stack.map);
  const { settings, origin, offered, map, effective, route, current, cliRoute, toolsOrigin } = facts;
  const thinking = useModelParameters(effective.model);
  const chips = chipValuesOf(plan, facts, thinking);
  const limits = useLimits();
  const now = useNow();
  const account = accountFor(limits, route);
  const spent = account !== undefined && isSpent(account.reading, now);
  const off = disabled !== undefined;
  // The route a message would go to, when the last check found it down: it stays the route shown, red,
  // and nothing is sent to it until it is back (signed in again, or checked again).
  const shell = useShellOrNull();
  const down = off ? undefined : routeDownOf(route, shell?.state.probes);
  // Names alone say who is asked and not what; one that nothing has is settled first.
  const unsaid = (leading?.unknown !== undefined && !plain) || heard?.refused !== undefined || files.some((file) => file.coming !== undefined) || wantsPicture !== undefined || (heard?.run !== undefined ? !mayStart(heard.run, leading?.rest ?? draft, files.length) : leading !== undefined && leading.rest.trim() === "" && (files.length === 0 || heard?.picture !== undefined));
  const canSend = canSendOf(disabled, busy, joinable, down) && !unsaid;
  // Down, the model chip says who and what is wrong (its title still names the route), and a half joined
  // to it fixes it there: Sign in, or Check again (design B, 2026-12-04). No shell to act through, no half.
  const downWords = down !== undefined ? downChipWords(down) : undefined;
  const fixWords = down !== undefined && shell !== null ? downFixWordsOf(down, shell.state.signingIn.includes(down.route), shell.state.rechecking) : undefined;
  /** Stop ends the conversation in Send's place: nothing typed or attached, nothing answering, not disabled. */
  const ending = onEnd !== undefined && !off && busy !== true && draft.trim() === "" && files.length === 0;
  // The card open ({@link OpenCard}). Held, not state: opening or closing one draws the chip it opens from
  // and the card, where as state it drew the whole composer again first — a pause before every card and
  // after every close (2026-12-19).
  const cards = useHeld<OpenCard | null>(null);
  const setCard = cards.set;
  /** The Tools card on Everything (§7.4) rather than this conversation's lines. */
  const [everything, setEverything] = useState(false);
  // The `@` list stands over the box it completes into, at the box's width.
  const box = useRef<TextInputInstance | null>(null);
  const [boxAt, setBoxAt] = useState<FloatRect | null>(null);
  // Dictation (the framework's `useDictation`): offered where a dictation route is set and this window
  // has a microphone API; what was said goes in at the caret.
  const dictationOffered = useDictationOffer();
  const dictation = useDictation({
    transcribe: transcribeHere,
    onText: (said) => {
      // At the caret once the box has said where it is; a draft put there by the app (restored, or set
      // without a key, a click or a selection) has told nothing, and takes the words at its end.
      const next = withDictation(draftRef.current, said, caretSeen.current ? caretRef.current : draftRef.current.length);
      setDraft(next.value);
      setCaret(next.caret);
    },
  });
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const caretRef = useRef(caret);
  caretRef.current = caret;
  const caretSeen = useRef(false);

  /** Send what is typed (`said`: the box's own words, where its Enter hands them over): whether it went. */
  const send = (said = draft): boolean => {
    const message = withFiles(said.trim(), [...files, ...stood.map(({ name, path }) => ({ name, picture: path }))]);
    if (message === "" || !canSend) return false;
    // Emptied only once it went somewhere: a send nothing took used to clear the box all the same.
    const run = heard?.run !== undefined && Object.keys(filled).length > 0 ? { workflow: heard.run.workflow, inputs: filled } : undefined;
    if (onSend(message, run) === false) return false;
    setDraft("");
    setFiles([]);
    setTakenOut(undefined);
    setMention(null);
    return true;
  };

  /** Watch the box for an `@`, and offer paths under the caret (`mentionAt`). */
  const track = (text: string, at: number): void => {
    if (mentions === undefined && namesHost === undefined) return;
    const found = mentionAt(text, at);
    if (found === null) {
      setMention(null);
      return;
    }
    box.current?.measureInWindow((x, y, w, h) => setBoxAt({ left: x, top: y, right: x + w, bottom: y + h }));
    setMention({ at: found.at, query: found.query, paths: [] });
    void mentions?.(found.query).then((paths) => setMention((was) => (was !== null && was.at === found.at && was.query === found.query ? { ...was, paths } : was)));
  };
  /** Put a path in the box where the `@` was, and attach the file it names: what the box then says. */
  const pick = (path: string, said = draft): string => {
    if (mention === null) return said;
    const next = withMention(said, mention, path);
    setDraft(next);
    setMention(null);
    if (readMention === undefined) return next;
    void readMention(path).then(
      (text) => setFiles((was) => (was.some((f) => f.name === path) ? was : [...was, { name: path, text }])),
      (e: unknown) => setFiles((was) => [...was, { name: path, note: e instanceof Error ? e.message : "could not be read" }]),
    );
    return next;
  };
  /** Put a name in the box where the `@` was. */
  const pickName = (says: string, said = draft): string => {
    if (mention === null) return said;
    const next = withMention(said, mention, says);
    setDraft(next);
    setMention(null);
    return next;
  };
  const nameGroups = mention === null ? [] : [...(namesView !== undefined && startsAt(draft, mention.at, namesView.counts) ? nameMenuOf(namesView, mention.query, stack.layers.find((layer) => layer.role === "bottom")?.id) : []), ...(namesHost !== undefined ? pictureMenuOf(pictures, mention.query) : [])];
  const firstName = nameGroups[0]?.rows[0];
  const offering = mention !== null && (firstName !== undefined || mention.paths.length > 0);
  /** What goes back in a box its own Enter emptied (`enterEmpties`), when that Enter did not send it. */
  const putBack = useRef<string | null>(null);
  /** An Enter that came with letters not drawn yet, held until they are. */
  const owed = useRef<string | null>(null);
  /** Enter on a keyboard: the `@` list's first path while it is open, else the send. */
  const enter = (said = draft): void => {
    // The list and the names are still those of the older draft: judged by them, "@image a fox" picks @image again.
    if (said !== draft) {
      owed.current = said;
      if (enterEmpties) putBack.current = said;
      setDraft(said);
      return;
    }
    // A name written whole is not picked again: that Enter sends.
    const whole = firstName !== undefined && mention?.query === firstName.says && (leading === undefined || leading.rest.trim() !== "");
    const left = offering && !whole ? (firstName !== undefined ? pickName(firstName.says, said) : pick(mention!.paths[0]!, said)) : send(said) ? "" : said;
    if (enterEmpties && said !== "") putBack.current = left;
  };
  useEffect(() => {
    const said = owed.current;
    owed.current = null;
    if (said === null || said !== draft) return;
    // Whether the box has still to say it was emptied.
    const coming = putBack.current !== null;
    enter(said);
    if (!coming) putBack.current = null;
  }, [draft]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Files read: a picture's place is held while it is kept. */
  const receive = (read: readonly PickedFile[]): void => {
    const { now, later } = receivedFiles(read, keptFor);
    setFiles((was) => [...was, ...now]);
    for (const one of later) void one.then(({ coming, file }) => setFiles((was) => was.map((each) => (each.coming === coming ? file : each))));
  };
  /** Take files in (web: the File API reads them in the page). */
  const take = (list: FileList | null): void => {
    if (list === null) return;
    void Promise.all(
      [...list].map(async (file): Promise<PickedFile> => {
        const { name, size, type } = file;
        if (isPictureFile(file)) return { name, size, type, ...(size <= PICTURE_MOST ? { data: await base64Of(file) } : {}) };
        return { name, size, type, ...(size > 200_000 ? {} : { text: await file.text() }) };
      }),
    ).then(receive);
  };
  /** From the picker. */
  const attach = (): void => {
    // The window's own picker, where it has one (JaiRA for Windows): the same reading as web's.
    if (pickFiles !== undefined) {
      void pickFiles(200_000).then(receive);
      return;
    }
    if (!isWeb || typeof document === "undefined") return;
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.onchange = () => take(input.files);
    input.click();
  };
  /** Dropped on the composer: the frame is --accent while a file is over it. */
  const [dropping, setDropping] = useState(false);
  // Off the DOM (JaiRA for Windows) the window hears the drag, and the composer says where it stands.
  const fileDrop = useFileDropZone(setDropping, receive, off);
  // The WHOLE composer is the drop target: a file aimed at the box and dropped on the page behind it
  // is one Electron answers by navigating the window to it. `dragover` must be prevented or the drop
  // never fires.
  const drop = isWeb
    ? {
        onDragOver: (e: DragEvent) => {
          if (off) return;
          e.preventDefault();
          setDropping(true);
        },
        onDragLeave: () => setDropping(false),
        onDrop: (e: DragEvent) => {
          if (off) return;
          e.preventDefault();
          setDropping(false);
          take(e.dataTransfer?.files ?? null);
        },
      }
    : fileDrop;

  const set = (patch: ChatSettings): void => onOverrides({ ...overrides, ...patch });
  const clear = (key: keyof ChatSettings): void => {
    const next = { ...overrides };
    delete next[key];
    onOverrides(next);
  };
  /**
   * The Tools card's map, kept as the stack's TOOLS layer (§2.6 step 5, ruling 8): only what differs
   * from the layers under it, and `unavailable` for a tool unticked over a layer that offers it.
   */
  const write = (next: PermissionSet, nextParked: Parked = parked): void => {
    setParked(nextParked);
    stack.writeTools(next);
  };
  /** The whole stack resets together: it is one setting. */
  const resetPermissionSet = (): void => {
    const next = { ...overrides };
    delete next.permissionSet;
    setParked({});
    onOverrides(next);
  };
  const close = (): void => setCard(null);
  const opener = (which: OpenCard["which"]) => (at: FloatRect) => setCard((was) => (was?.which === which ? null : { which, at }));
  /** What a segment opens (2026-11-14): a layer its list, `+` the list to lay one on top, `⋯ n` the rows — the tools segment its card. */
  const doorOf = (segment: StackSegment): StackDoor | undefined =>
    segment.kind === "layer" ? { kind: "layer", layer: segment } : segment.kind === "fold" ? { kind: "rows" } : segment.kind === "add" ? { kind: "add" } : segment.kind === "tools" ? { kind: "board", order: "tools" } : undefined;
  /** A segment's panel, or closed when it was the one open. Another pressed while it is open carries the panel there. */
  const openSegment = (segment: StackSegment, at: FloatRect): void => {
    if (segment.kind === "tools") setEverything(false);
    const door = doorOf(segment);
    setCard((was) => (was?.which === "stack" && was.key === segment.key ? null : { which: "stack", at, key: segment.key, ...(door !== undefined ? { door } : {}) }));
  };
  const cardHost: StackCardHost = { treeRequest: stack.treeRequest, project: stackHost?.project, tools: offered };
  const openSettings = useOpenSettingsTools(stackHost?.project);
  const canPin = stackHost !== undefined && (saveLayers ?? ["project", "base"]).includes("project");
  /** What may be done to a layer — a standing layer is settings', and moves only by its pin. The panel says when it closes. */
  const actionsOf = (segment: LayerSegment): LayerActions => {
    const index = segment.index;
    const named = index !== undefined;
    return {
      ...(named && stackHost !== undefined ? { onSwap: (reference: string) => stack.write(withLayerSwapped(stack.form, index, reference)) } : {}),
      ...(named ? { onMove: (by: -1 | 1) => stack.write(withLayerMoved(stack.form, index, by)), onRemove: () => stack.write(withLayerRemoved(stack.form, index)) } : {}),
      canEarlier: index !== undefined && index > 0,
      canLater: index !== undefined && index < stack.form.layers.length - 1,
      ...(canPin && segment.reference !== undefined ? { onPin: () => stack.pin(segment, segment.role !== "standing") } : {}),
      pinned: segment.role === "standing",
      ...(openSettings !== undefined ? { onEdit: openSettings } : {}),
    };
  };
  // A phone's: the chips folded while the keyboard is up, and the full-screen writer.
  const phone = usePhone();
  const keyboard = useKeyboardShown();
  const folded = phone && keyboard;
  const tucked = tray && !folded;
  const [full, setFull] = useState(false);

  // The foot on one line, the stack folding and the chips' words dropping in steps as the room narrows
  // (`footFitOf`): the foot's width, the controls' (less the live note's words, which go with the
  // chips), the account's figure's, each chip's in each of its looks and the stack's — whole, folded,
  // and folded with its narrow words — measured off screen, in the ruler below.
  const [footWidth, setFootWidth] = useState(0);
  const [controls, setControls] = useState({ width: 0, words: 0 });
  const [figureWidth, setFigureWidth] = useState(0);
  const [ruler, setRuler] = useState<Readonly<Record<string, number>>>({});
  const measure = (key: string) => (e: LayoutChangeEvent) => {
    const width = e.nativeEvent.layout.width;
    setRuler((was) => (was[key] !== undefined && Math.abs(was[key] - width) < 0.5 ? was : { ...was, [key]: width }));
  };
  const figures = useUsageFigures();
  const figure = account !== undefined && figures !== "off";
  const live = plan?.live === "steerable" || plan?.live === "busy" ? plan.live : undefined;
  const chipLooks = {
    model:
      down !== undefined
        ? { lead: <Icon name="alert" size={13} color={String(t.v("bad"))} />, own: origin.model === "override", bad: down.why }
        : { lead: <BrandIcon name={routeOf(effective.model ?? "")} size={13} ink={origin.model === "override" ? "accent" : "tok-hint"} />, own: origin.model === "override" },
    thinking: { icon: "think" as IconName, own: origin.reasoning === "override" },
  };
  // What the chips' faces say: the model chip's words are the trouble while its route is down.
  const faces = downWords !== undefined ? { ...chips, model: downWords.full } : chips;
  const short = downWords !== undefined ? { ...shortChipWords(faces), model: downWords.short } : shortChipWords(faces);
  const noteWords = live !== undefined && ruler["note"] !== undefined ? ruler["note"] + 6 : 0;
  // The stack's segments: whole, folded (the first layer, `⋯ {n}`, tools, +), and collapsed to the shield.
  const answers = runtimeAnswersOf(stack.runtime);
  const runtimeCount = answers.length;
  const toolsCount = heldTools(map).length;
  const whole = segmentsOf(stack.layers, toolsCount, runtimeCount, false);
  const foldedBar = segmentsOf(stack.layers, toolsCount, runtimeCount, true);
  const collapsed = collapsedOf(stack.layers, Object.keys(stack.form.tools ?? {}).length, runtimeCount);
  // Where the Tools card marks each answer: the tools offered, the command lines, the programs grouping them.
  const groups = commandGroupsOf(map);
  const runRows = runtimeRowsOf(
    answers,
    offered.map((tool) => tool.name),
    groups.flatMap((group) => group.subs.map((sub) => sub.subject)),
    groups.map((group) => group.program),
  );
  const runtime = { rows: runRows, ...(stackHost?.taskId !== undefined ? { onForget: (keys: string[]) => void stack.forget(keys) } : {}) };
  const stackMeasured = ruler["stack:full"] !== undefined && ruler["stack:folded"] !== undefined && ruler["stack:collapsed"] !== undefined;
  const fixWidth = fixWords !== undefined ? ruler["fix"] : 0;
  // The models a message goes to (decision 0040). Several take the model chip's place, the thinking chip's
  // and the figure's; the foot fits them as it does the chip they stand for: their pills whole, by name,
  // and as one chip.
  const routes = plan?.available.routes ?? NO_ROUTES;
  const models = plan?.available.models ?? NO_MODELS;
  const asked = askNamesOf(askSlotsOf(several ? overrides : EMPTY_SETTINGS, current, settings.reasoning?.effort), models, effective.names);
  const many = asked.length > 1;
  // The names laid over the one model asked: a pill each, where several have them in their own.
  const named = settings.model === undefined ? undefined : effective.names?.[settings.model];
  const over = many || named === undefined ? NO_ROUTES : named.over;
  const dropName = (name: string): void => {
    const model = withoutName(settings.model!, name);
    onOverrides({ ...overrides, model });
  };
  const addable = several && canAskMore(asked);
  const plusWidth = addable && !many && !folded ? PLUS + 5 : 0;
  const footChips = many ? (["model"] as const) : FOOT_CHIPS;
  const modelIcon = many ? "model:folded" : "icon";
  const downOf = (one: AskName): RouteDown | undefined => (off ? undefined : routeDownOf(one.route, shell?.state.probes));
  /** A model taken out — of its pill or the list. Its card goes with it; the list stays. */
  const dropModel = (id: string): void => {
    setCard((was) => (was?.which === "Model" && was.key === id ? null : was));
    onOverrides(withModelDropped(overrides, id));
  };
  const canDrop = (id: string): boolean => many && !(comparing && id === OWN_MODEL);
  /** The picker on one of the models, one more or the list; pressed again, closed. */
  const askOpener = (key: string) => (at: FloatRect) => setCard((was) => (was?.which === "Model" && was.key === key ? null : { which: "Model", at, key }));
  const measured = footWidth > 0 && controls.width > 0 && ruler["icon"] !== undefined && fixWidth !== undefined && stackMeasured && ruler[modelIcon] !== undefined && (over.length === 0 || (ruler["over:full"] !== undefined && ruler["over:icon"] !== undefined)) && footChips.every((name) => ruler[`${name}:full`] !== undefined && ruler[`${name}:short`] !== undefined);
  // The foot's padding (8 + 7), the gap before the controls, and the figure with its gap.
  const room = footWidth - 15 - (controls.width - controls.words) - 5 - (figure && !many ? figureWidth + 5 : 0) - (many ? 0 : (fixWidth ?? 0)) - plusWidth;
  const fit = !measured
    ? { step: 0 as ChipStep, look: "whole" as const }
    : footFitOf(room, [...footChips.map((name) => ({ full: ruler[`${name}:full`]!, short: ruler[`${name}:short`]!, icon: ruler[name === "model" ? modelIcon : "icon"]! })), ...(over.length > 0 ? [{ full: ruler["over:full"]!, short: ruler["over:full"]!, icon: ruler["over:icon"]! }] : [])], { full: ruler["stack:full"]!, folded: ruler["stack:folded"]!, collapsed: ruler["stack:collapsed"]! }, 5, noteWords);
  const step = fit.step;
  const shownWords = chipWordsAt(faces, step);
  const shown = downWords !== undefined && (step === 1 || step === 2) ? { ...shownWords, model: downWords.short } : shownWords;
  const noteShown = live !== undefined && step <= 1;
  const bar = fit.look === "folded" && foldableOf(stack.layers) ? foldedBar : whole;
  /** The segment open, as the bar knows it — the fold's when a folded layer's card is open; any, collapsed. */
  const openKeyOf = (card: OpenCard | null): string | undefined => (card?.which !== "stack" ? undefined : fit.look === "collapsed" || card.key === "lead" || bar.some((segment) => segment.key === card.key) ? card.key : "fold");

  /** The Tools card's rows — this conversation's lines, or Everything — drawn in its card and in the shield's browser. */
  const toolsBody = (
    <>
      {everything ? (
        // Under the head, its right end: the head's own row holds the title, the switch and the origin.
        <View flexDirection="row" justifyContent="flex-end" marginTop={-3} marginBottom={4}>
          <SaveStack bucket={stackBucketOf(stack.form)} layers={stackHost !== undefined ? (saveLayers ?? ["project", "base"]) : []} onSave={stackHost !== undefined ? stack.saveStack : undefined} />
        </View>
      ) : null}
      {everything ? (
        <ToolsBody key="everything" offered={offered} map={map} parked={parked} cliRoute={cliRoute} write={NO_WRITE} setParked={NO_PARK} readOnly tagOf={(subject) => decidedTagOf(stack.view, subject)} runtime={runtime} />
      ) : (
        <ToolsBody key="own" offered={offered} map={map} parked={parked} cliRoute={cliRoute} write={write} setParked={setParked} runtime={runtime} />
      )}
    </>
  );

  return (
    <View paddingTop={10} paddingHorizontal={phone ? 8 : 16} paddingBottom={tucked ? 10 : phone ? 8 : 14} backgroundColor={t.v("bg") as never} {...(drop as object)}>
      <View
        width="100%"
        maxWidth={900}
        alignSelf="center"
        padding={1}
        borderRadius={22}
        // Over the tray tucked under it. Whether the tray is there NOW does not change this: on a phone the
        // tray steps aside while the keyboard is up, and a box that gains or loses its stacking is flattened
        // or not, which makes its native views again — the text box among them, which lost its focus and
        // put the keyboard straight back down.
        {...(tray ? { position: "relative", zIndex: 1 } : {})}
        backgroundColor={(dropping ? t.v("accent") : focused && windowFocused ? t.mix(t.v("accent"), 55, t.v("line")) : t.v("line")) as never}
      >
        {/* Positioned: painted after the conversation above it, with what else is. */}
        <View position="relative" flexDirection="column" borderRadius={21} backgroundColor={t.v(off ? "panel-2" : "panel") as never}>
          {!off ? <SpentLine route={route} /> : null}
          {head ? <ComposerSlot which="head" /> : null}
          {/* The ruler: each chip in each of its looks, and the live note's words, laid out where nothing
              shows them — a box of no size that clips — for the foot to be fitted by. */}
          <View position="absolute" left={0} top={0} width={0} height={0} overflow="hidden" pointerEvents="none" {...({ "aria-hidden": true, importantForAccessibility: "no-hide-descendants" } as object)}>
            <View flexDirection="row" alignItems="flex-start" width={4000}>
              {many
                ? (["full", "short", "folded"] as const).map((look) => (
                    <View key={`models:${look}`} onLayout={measure(`model:${look}`)}>
                      <ModelPills t={t} names={asked} look={look} addable={addable} canDrop={canDrop} downOf={downOf} open={undefined} onOpen={NO_ASK} onDrop={NO_PRESS} />
                    </View>
                  ))
                : null}
              {footChips.filter((name) => !(many && name === "model")).flatMap((name) =>
                (["full", "short"] as const).map((look) => (
                  <View key={`${name}:${look}`} {...CHIP_BOX} borderColor="transparent" onLayout={measure(`${name}:${look}`)}>
                    <ChipFace t={t} {...chipLooks[name]} words={look === "full" ? faces[name] : short[name]} lit={false} />
                  </View>
                )),
              )}
              {over.length > 0
                ? (["full", "icon"] as const).map((look) => (
                    <View key={`over:${look}`} onLayout={measure(`over:${look}`)}>
                      <OverPills names={over} folded={look === "icon"} onDrop={NO_PRESS} />
                    </View>
                  ))
                : null}
              <View onLayout={measure("stack:full")}>
                <StackBar segments={whole} open={undefined} onOpen={NO_OPEN} />
              </View>
              <View onLayout={measure("stack:folded")}>
                <StackBar segments={foldedBar} open={undefined} onOpen={NO_OPEN} />
              </View>
              <View onLayout={measure("stack:collapsed")}>
                <StackBar segments={foldedBar} collapsed={collapsed} open={undefined} onOpen={NO_OPEN} />
              </View>
              {fixWords !== undefined ? (
                <View onLayout={measure("fix")}>
                  <DownFix t={t} words={fixWords} busy={false} onPress={NO_PRESS} />
                </View>
              ) : null}
              <View {...CHIP_BOX} borderColor="transparent" onLayout={measure("icon")}>
                <ChipFace t={t} icon="think" own={false} words={null} lit={false} />
              </View>
              {live !== undefined ? (
                <Txt spec={{ voice: "app", scale: 11 / 12.5 }} numberOfLines={1} onLayout={measure("note")}>
                  {LIVE_WORDS[live]}
                </Txt>
              ) : null}
            </View>
          </View>
          {files.length > 0 || stood.length > 0 ? (
            <View flexDirection="row" flexWrap="wrap" gap={6} paddingTop={9} paddingHorizontal={12}>
              {stood.map((picture) => (
                <FileChip key={picture.path} name={picture.name} title="The last picture in this chat" picture={picture.path} project={keptFor} onRemove={standIn?.needed === true ? () => setTakenOut(standKey) : undefined} />
              ))}
              {files.map((file, i) => (
                <FileChip
                  key={`${file.name}:${i}`}
                  name={file.name}
                  note={file.coming !== undefined ? "attaching…" : file.note}
                  title={file.note ?? (file.picture !== undefined || file.coming !== undefined ? "A picture" : `${(file.text ?? "").length} characters`)}
                  picture={file.picture}
                  project={keptFor}
                  onRemove={() => setFiles(files.filter((_, at) => at !== i))}
                />
              ))}
            </View>
          ) : null}
          <Clip height={Math.max(54, Math.min(height, tallest))}>
          <TextInput
            ref={box}
            multiline
            value={draft}
            editable={!off}
            placeholder={disabled ?? placeholder ?? "Ask for more changes…"}
            placeholderTextColor={String(t.v("tok-hint"))}
            onChangeText={(next) => {
              // The box saying its Enter emptied it: words that were not sent go back in.
              const left = putBack.current;
              putBack.current = null;
              if (next === "" && left !== null && left !== "") {
                setDraft(left);
                return;
              }
              setDraft(next);
              const at = Math.max(0, Math.min(next.length, caret + (next.length - draft.length)));
              // The web's box says where its caret is at a key or a press, and not for what is pasted or composed.
              if (isWeb) setCaret(at);
              track(next, at);
            }}
            onSelectionChange={(e) => {
              const at = e.nativeEvent.selection.end;
              caretSeen.current = true;
              setCaret(at);
              // Typed fast, a letter is tracked at the caret of the one before it: here it is where it is.
              if (mention !== null && at !== mention.at + 1 + mention.query.length) track(draftRef.current, at);
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            // React Native for Windows says a box's content as at least the box (web's `scrollHeight`), so
            // fed back it only grows: there the draft is measured as a text of the same font and width
            // (`MEASURED` below) instead.
            {...(MEASURED
              ? {
                  onLayout: (e: LayoutChangeEvent) => setBoxWidth(e.nativeEvent.layout.width),
                }
              : { onContentSizeChange: (e: { nativeEvent: { contentSize: { height: number } } }) => setHeight(e.nativeEvent.contentSize.height) })}
            // Enter sends and Shift+Enter breaks the line, as every chat client does — on a keyboard. A
            // phone's return key is a newline, and the button sends. While the `@` list is open, Enter
            // takes its first path and Escape closes it.
            // In JaiRA for Windows Enter is the box's own submit (`enterSubmits`): its newline cannot be
            // cancelled from a key handler, as web's is.
            onKeyPress={(e) => {
              const key = e.nativeEvent as unknown as { key: string; shiftKey?: boolean };
              if (!isDesktop) return;
              if (offering && key.key === "Escape") {
                (e as unknown as { preventDefault?: () => void }).preventDefault?.();
                setMention(null);
                return;
              }
              if (enterByKeyHandler && key.key === "Enter" && key.shiftKey !== true) {
                (e as unknown as { preventDefault: () => void }).preventDefault();
                enter();
              }
            }}
            {...enterSubmits(enter)}
            {...(Platform.OS === "web" ? {} : { textAlignVertical: "top" as const })}
            style={{
              ...(font(t, { voice: "app", scale: 13.5 / 12.5, color: "text", lineHeight: 1.55 }) as object),
              ...BOX_FACE,
              // Under a first line, closer to it.
              paddingTop: head ? 6 : 13,
              paddingHorizontal: 15,
              paddingBottom: 6,
              minHeight: 54,
              maxHeight: tallest,
              // As tall as what is typed (`field-sizing: content`). On web the property itself: a textarea's
              // `scrollHeight` is never less than its own height, so a height fed back from it only grows.
              // In JaiRA for Windows the box is always its tallest, cut to the draft's height by `Clip`.
              ...(isWeb ? {} : { height: MEASURED ? tallest : Math.max(54, Math.min(height, tallest)) }),
              backgroundColor: "transparent",
              borderWidth: 0,
              ...(isWeb ? { outlineStyle: "none", resize: "none", fieldSizing: "content" } : {}),
            } as never}
          />
          </Clip>
          {MEASURED && boxWidth > 0 ? (
            // The draft as a text the box's width, unseen: its height is the box's.
            <RNText
              aria-hidden
              pointerEvents="none"
              onLayout={(e) => setHeight(Math.ceil(e.nativeEvent.layout.height))}
              style={{
                ...(font(t, { voice: "app", scale: 13.5 / 12.5, color: "text", lineHeight: 1.55 }) as object),
                ...BOX_FACE,
                position: "absolute",
                left: 0,
                top: 0,
                width: boxWidth,
                opacity: 0,
                paddingTop: head ? 6 : 13,
                paddingHorizontal: 15,
                paddingBottom: 6,
              } as never}
            >
              {draft === "" || draft.endsWith("\n") ? `${draft} ` : draft}
            </RNText>
          ) : null}
          {/* Not under the open list, which stands where the box was before the line lifted it. */}
          {offering ? null : (
            <AskedLine
              leading={leading}
              asked={heard}
              plain={plain}
              files={files.length}
              wantsPicture={wantsPicture}
              given={filled}
              onGive={(inputs) => {
                give(inputs);
                // Back to the words: Enter sends it from there.
                box.current?.focus();
              }}
              onNear={() => {
                if (leading?.unknown !== undefined) setDraft(withNear(draft, leading.unknown));
              }}
              onPlain={() => setPlainName(leading?.unknown?.name)}
            />
          )}
          {/* One line at every width: the chips' words drop in steps as the room narrows (`chipStepOf`).
              Folded, the model's chip and ⋯, the model's chip giving way. */}
          <View flexDirection="row" alignItems="center" gap={5} paddingTop={5} paddingRight={7} paddingBottom={7} paddingLeft={8} minWidth={0} onLayout={(e) => setFootWidth(e.nativeEvent.layout.width)}>
            {many ? (
              <Reads of={cards} as={(card) => (card?.which === "Model" ? card.key : undefined)}>
                {(open) => <ModelPills t={t} names={asked} look={folded || step === 3 ? "folded" : step === 0 ? "full" : "short"} addable={addable && !folded} canDrop={canDrop} downOf={downOf} open={open} onOpen={askOpener} onDrop={dropModel} />}
              </Reads>
            ) : down !== undefined && fixWords !== undefined && shell !== null ? (
              // The split chip: the model's (why, and the card with every fix) and its fix, one pill.
              <View flexDirection="row" alignItems="stretch" flexShrink={1} minWidth={0}>
                <Reads of={cards} as={(card) => card?.which === "Model" && card.key !== NEW_MODEL}>
                  {(open) => <Chip t={t} {...chipLooks.model} label="Model" value={chips.model} words={folded ? faces.model : shown.model} open={open} onOpen={askOpener(OWN_MODEL)} floor={ruler["icon"]} joined />}
                </Reads>
                <DownFix
                  t={t}
                  words={fixWords}
                  busy={down.signIn ? shell.state.signingIn.includes(down.route) : shell.state.rechecking}
                  title={down.signIn ? "Sign in, in the browser" : "Check this agent again"}
                  onPress={() => void (down.signIn ? shell.actions.signIn(down.route) : shell.actions.recheckAvailability())}
                />
              </View>
            ) : (
              <Reads of={cards} as={(card) => card?.which === "Model" && card.key !== NEW_MODEL}>
                {(open) => <Chip t={t} {...chipLooks.model} label="Model" value={chips.model} words={folded ? faces.model : shown.model} open={open} onOpen={askOpener(OWN_MODEL)} floor={ruler["icon"]} />}
              </Reads>
            )}
            {addable && !many && !folded ? (
              <Reads of={cards} as={(card) => card?.which === "Model" && card.key === NEW_MODEL}>
                {(open) => <PlusButton t={t} open={open} onOpen={askOpener(NEW_MODEL)} />}
              </Reads>
            ) : null}
            {folded ? (
              <Press onPress={() => Keyboard.dismiss()} label="Show every setting" title="show every setting" height={26} paddingHorizontal={8} flexShrink={0} alignItems="center" justifyContent="center" borderRadius={999} backgroundColor={t.v("panel-2") as never}>
                <Txt spec={{ voice: "app", scale: 1, color: "dim" }}>⋯</Txt>
              </Press>
            ) : (
              <>
                {many ? null : (
                  <>
                    <Reads of={cards} as={(card) => card?.which === "account"}>
                      {(open) => <Allowance t={t} route={route} model={effective.model} cost={usage?.cost} open={open} onOpen={opener("account")} onWidth={setFigureWidth} />}
                    </Reads>
                    <Reads of={cards} as={(card) => card?.which === "Thinking"}>
                      {(open) => <Chip t={t} {...chipLooks.thinking} label="Thinking" value={chips.thinking} words={shown.thinking} open={open} onOpen={opener("Thinking")} floor={ruler["icon"]} />}
                    </Reads>
                    {over.length > 0 ? <OverPills names={over} folded={step >= 2} onDrop={dropName} /> : null}
                  </>
                )}
                {/* A foot narrower than the icons alone: the bar's end is cut, under the controls' edge,
                    rather than anything being drawn over anything else. */}
                <View flexShrink={1} minWidth={0} overflow="hidden" borderRadius={999}>
                  <Reads of={cards} as={openKeyOf}>
                    {(openKey) => (
                      <StackBar
                        segments={bar}
                        collapsed={fit.look === "collapsed" ? collapsed : undefined}
                        loose={heard?.warns !== undefined && !many}
                        open={openKey}
                        onOpen={openSegment}
                        // The shield: the whole picture. The stack collapsed: a row per layer, as `⋯ n` opens.
                        onLead={(at) => setCard((was) => (was?.which === "stack" && was.key === "lead" ? null : { which: "stack", at, key: "lead", door: fit.look === "collapsed" ? { kind: "rows" } : { kind: "whole" } }))}
                      />
                    )}
                  </Reads>
                </View>
              </>
            )}
            {plan !== null && plan.unresolved.length > 0 ? (
              <Txt spec={{ voice: "app", scale: 11 / 12.5, color: "warn" }} ellip minWidth={0} flexShrink={1} paddingLeft={4}>
                {plan.unresolved.map((u) => u.field).join(", ")} {plan.unresolved.length === 1 ? "is" : "are"} an expression here
              </Txt>
            ) : null}
            {/* The controls, together at the right end. Measured with the live note's words in or out, so
                what they take is known whichever is drawn. */}
            <View
              flexDirection="row"
              alignItems="center"
              gap={5}
              marginLeft="auto"
              flexShrink={0}
              onLayout={(e) => setControls({ width: e.nativeEvent.layout.width, words: noteShown ? noteWords : 0 })}
            >
              {live !== undefined ? (
                // Its words go with the chips': drawn while they have words, the pulse alone after.
                <View flexDirection="row" alignItems="center" gap={6} flexShrink={0} {...(tip(live === "steerable" ? "A message now is queued for after this turn — its Send now joins it" : "A message now is queued for after this turn") as object)}>
                  <Pulse color={live === "busy" ? "dim" : "accent"} />
                  {noteShown ? (
                    <Txt spec={{ voice: "app", scale: 11 / 12.5, color: live === "busy" ? "dim" : "accent" }} numberOfLines={1}>
                      {LIVE_WORDS[live]}
                    </Txt>
                  ) : null}
                </View>
              ) : null}
              {usage !== undefined ? (
                <Reads of={cards} as={(card) => card?.which === "context"}>
                  {(open) => <ContextMeter t={t} context={usage.context} route={route} open={open} onOpen={opener("context")} />}
                </Reads>
              ) : null}
              {phone ? (
                <Press onPress={() => setFull(true)} disabled={off} title="Write in a full screen" label="Write in a full screen" width={30} height={30} flexShrink={0} alignItems="center" justifyContent="center" borderRadius={999}>
                  <Txt spec={{ voice: "app", scale: 1.1, color: "dim" }}>⤢</Txt>
                </Press>
              ) : null}
              {dictationOffered && dictation.available ? (
                <Press
                  onPress={dictation.toggle}
                  disabled={off || dictation.state === "transcribing"}
                  title={dictation.error ?? (dictation.state === "recording" ? "Stop, and put what was said in the box" : dictation.state === "transcribing" ? "Writing down what was said…" : "Dictate")}
                  label={dictation.state === "recording" ? "Stop dictating" : "Dictate"}
                  width={26}
                  height={26}
                  flexShrink={0}
                  alignItems="center"
                  justifyContent="center"
                  borderRadius={999}
                  box={({ hovered }) => ({ backgroundColor: dictation.state === "recording" ? t.v("bad") : hovered ? t.v("panel-2") : "transparent" })}
                >
                  {({ hovered }) =>
                    dictation.state === "transcribing" ? (
                      <Pulse />
                    ) : (
                      <Icon name={dictation.state === "recording" ? "stop" : "mic"} size={15} color={String(t.v(dictation.state === "recording" ? "panel" : dictation.error !== undefined ? "bad" : hovered ? "text" : "dim"))} />
                    )
                  }
                </Press>
              ) : null}
              <Press
                onPress={attach}
                disabled={off}
                title="Attach files"
                label="Attach files"
                width={26}
                height={26}
                flexShrink={0}
                alignItems="center"
                justifyContent="center"
                borderRadius={999}
                box={({ hovered }) => ({ backgroundColor: hovered ? t.v("panel-2") : "transparent" })}
              >
                {({ hovered }) => <Icon name="clip" size={15} color={String(t.v(hovered ? "text" : "dim"))} />}
              </Press>
              {busy === true && onStop !== undefined ? (
                <StopButton t={t} kind={stops} onPress={onStop} />
              ) : ending ? (
                <StopButton t={t} kind="end" onPress={onEnd!} />
              ) : null}
              {(busy === true && onStop !== undefined && !canSend) || ending ? null : (
                <SendButton t={t} spent={spent} title={sendTitleOf(spent, busy, down)} disabled={(draft.trim() === "" && files.length === 0) || !canSend} onPress={() => send()} />
              )}
            </View>
          </View>
        </View>
      </View>
      {tucked ? (
        <View width="100%" maxWidth={900} alignSelf="center" marginTop={-22} position="relative" zIndex={0}>
          <ComposerSlot which="tray" />
        </View>
      ) : null}
      {phone && full ? (
        <FullWriter
          t={t}
          value={draft}
          onValue={setDraft}
          placeholder={disabled ?? placeholder ?? "Ask for more changes…"}
          canSend={(draft.trim() !== "" || files.length > 0) && canSend}
          onSend={() => {
            send();
            setFull(false);
          }}
          onClose={() => setFull(false)}
        />
      ) : null}
      {mention !== null && offering && boxAt !== null ? (
        <MenuLayer onClose={() => setMention(null)}>
          <Float anchor={boxAt} side="above" align="start" offset={4} width={nameGroups.length > 0 ? Math.min(400, boxAt.right - boxAt.left) : boxAt.right - boxAt.left} padding={4} borderWidth={1} borderStyle="solid" borderColor={t.v("line") as never} borderRadius={10} backgroundColor={t.v("panel") as never} {...({ boxShadow: "0px 8px 24px rgba(0, 0, 0, 0.18)" } as object)}>
            <NamesMenu groups={nameGroups} files={mention.paths.slice(0, nameGroups.length > 0 ? 4 : 8)} onName={(says) => pickName(says)} onFile={(path) => pick(path)} />
          </Float>
        </MenuLayer>
      ) : null}
      <Reads of={cards} as={(card) => card}>
        {(card) => (
          <>
            {card?.which === "Model" ? (
              <AskPicker
                asking={
                  several
                    ? {
                        names: asked,
                        edit: card.key ?? OWN_MODEL,
                        onEdit: (key) => setCard((was) => (was === null ? null : { ...was, key })),
                        canAdd: addable,
                        canDrop,
                        onDrop: dropModel,
                        onLevel: (id, level) => onOverrides(withModelChanged(overrides, id, { effort: level })),
                      }
                    : undefined
                }
                onAdd={(model, effort) => {
                  const id = newAskId();
                  onOverrides(withModelAdded(overrides, asked, id, model, effort, effortsOf(model, models)));
                  // Added, it is the one the card is on: its thinking is set next.
                  setCard((was) => (was === null ? null : { ...was, key: id }));
                }}
                onChange={(id, model, effort) => onOverrides(withModelChanged(overrides, id, { model, ...(effort !== undefined ? { effort } : {}) }))}
                anchor={card.at}
                room={footWidth}
                origin={origin.model}
                from={plan?.from}
                onReset={() => clear("model")}
                onClose={close}
                note={down !== undefined ? <DownNote down={down} /> : undefined}
                routes={routes}
                models={models}
                current={named?.model ?? current}
                effort={settings.reasoning?.effort ?? named?.effort}
              />
            ) : null}
            {card?.which === "Thinking" ? (
              <ChipCard anchor={card.at} label="Thinking" origin={origin.reasoning} from={plan?.from} onReset={() => clear("reasoning")} onClose={close}>
                <ThinkingBody
                  takes={thinking?.reasoning !== false}
                  levels={thinking?.levels ?? REASONING_EFFORTS.map((level) => ({ level, description: undefined }))}
                  effort={settings.reasoning?.effort ?? named?.effort}
                  defaultLevel={thinking?.defaultLevel}
                  footer={levelsFooter(thinking)}
                  onPick={(level) => set({ reasoning: { effort: level as ReasoningEffort } })}
                />
              </ChipCard>
            ) : null}
            {card?.which === "stack" && card.key === "tools" && card.door === undefined ? (
              // `tools`, the stack's last layer: today's Tools card over what the stack comes to, what this
              // run answered marked on its lines — and its head's switch onto Everything, the same rows tagged
              // with who decided each (§7.4).
              <ChipCard
                anchor={card.at}
                label="Tools"
                origin={toolsOrigin}
                from={plan?.from}
                onReset={resetPermissionSet}
                onClose={close}
                lead={
                  <View flexDirection="row" alignItems="center" gap={8}>
                    <ToolsSwitch everything={everything} onEverything={setEverything} />
                    {/* The board, from the Result (decision 0034): the source permission sets a press away. */}
                    <Press onPress={() => setCard({ which: "stack", at: card.at, key: "board", door: { kind: "board", order: "tools" } })} label="Open the permission board" title="Every tool by the resource it touches, with the layers each answer comes from" fill={false} box={({ hovered }) => ({ paddingVertical: 3, paddingHorizontal: 8, borderRadius: 7, backgroundColor: hovered ? t.tint("accent", 9) : "transparent" })}>
                      <Txt spec={{ voice: "app", scale: 11.5 / 12.5, weight: 500, color: "accent" }}>Board</Txt>
                    </Press>
                  </View>
                }
              >
                {toolsBody}
              </ChipCard>
            ) : null}
            {card?.which === "stack" && card.door !== undefined ? (
              // ONE panel for a layer, `+`, `⋯ n` and the shield, in one place in the tree: pressing another of
              // them while it is open carries the same float there (2026-11-14, round 3).
              <StackPanel
                anchor={card.at}
                door={card.door}
                doorKey={`${card.key ?? ""}:${card.door.kind}`}
                host={cardHost}
                layers={stack.layers}
                bar={bar}
                actionsOf={actionsOf}
                onAdd={(reference) => stack.write(withLayerAdded(stack.form, reference))}
                tools={toolsCount}
                runtime={runtimeCount}
                toolsBody={
                  <>
                    <View flexDirection="row" alignItems="center" marginBottom={6}>
                      <ToolsSwitch everything={everything} onEverything={setEverything} />
                    </View>
                    {toolsBody}
                  </>
                }
                board={permissionBoard}
                onToolList={() => setCard((was) => (was === null ? null : { which: "stack", at: was.at, key: "tools" }))}
                onClose={close}
              />
            ) : null}
            {card?.which === "account" && account !== undefined ? <AccountCard anchor={card.at} account={account} cost={usage?.cost} others={limits.accounts.filter((a) => a.key !== account.key)} onClose={close} /> : null}
            {card?.which === "context" && usage !== undefined ? <ContextCard anchor={card.at} context={usage.context} total={usage.total} route={route} busy={busy} onCompact={usage.onCompact} onClose={close} /> : null}
          </>
        )}
      </Reads>
    </View>
  );
}, ["stack", "saveLayers", "names"]);

/** The card open, and the box it was opened from — for the stack, the segment's key and what its panel opens on (none: the tools segment's card). */
type OpenCard = { which: "Model" | "Thinking" | "Tools" | "account" | "context" | "stack"; at: FloatRect; key?: string; door?: StackDoor };

type ComposerDrawnProps = ComponentProps<typeof ComposerDrawn>;
export type ComposerProps = Omit<ComposerDrawnProps, "tray" | "head"> & {
  /** What is tucked under the frame: the session's environment bar. */
  tray?: ReactNode;
  /** The shell's first line, over what is typed: what the agent is doing (`LiveStatusLine`). */
  head?: ReactNode;
};

/** The tray and the first line as they are now, read where each is drawn. */
const ComposerSlots = createContext<{ tray: ReactNode; head: ReactNode }>({ tray: undefined, head: undefined });
function ComposerSlot({ which }: { which: "tray" | "head" }): JSX.Element {
  return <>{useContext(ComposerSlots)[which]}</>;
}

/**
 * The composer (`ComposerDrawn`), drawn again only when something it shows has moved (2026-12-19). The
 * page a conversation is on draws again at every piece of a reply coming in, and hands the composer new
 * handlers and new objects each time: it was drawn about seven times a second through a reply, with every
 * chip in it — and with a card or the permission panel open, all of that too, so a press on them waited
 * behind the reply. Here its handlers are kept one function each (calling the newest), what it is told is
 * compared by what it says, and the tray and first line — elements, new at every draw — go round it
 * through a context, to the one place each is drawn.
 */
export function Composer({ tray, head, usage, onOverrides, onSend, onStop, onEnd, onValue, mentions, readMention, ...rest }: ComposerProps): JSX.Element {
  const acts = useSteadyHandlers({ onOverrides, onSend, onStop, onEnd, onValue, mentions, readMention });
  const { onCompact } = useSteadyHandlers({ onCompact: usage?.onCompact });
  const told = usage !== undefined;
  const steadyUsage = useMemo(() => (told ? { context: usage.context, total: usage.total, onCompact, cost: usage.cost } : undefined), [told, usage?.context, usage?.total, usage?.cost, onCompact]);
  const slots = useMemo(() => ({ tray, head }), [tray, head]);
  return (
    <ComposerSlots.Provider value={slots}>
      <ComposerDrawn {...rest} {...acts} usage={steadyUsage} tray={has(tray)} head={has(head)} />
    </ComposerSlots.Provider>
  );
}

/**
 * A phone's full-screen writer (decision 0015, amended 2026-10-04): the composer's draft in a screen of
 * its own, for anything longer than a few lines — Cancel and Send on top, the text to the keyboard.
 * Cancel keeps the draft. How it looks: a bar 52 tall, --panel, a --line under it; the text app 15 on a
 * 1.55 line, padding 14 16.
 */
function FullWriter({ t, value, onValue, placeholder, canSend, onSend, onClose }: { t: Tokens; value: string; onValue: (next: string) => void; placeholder: string; canSend: boolean; onSend: () => void; onClose: () => void }): JSX.Element {
  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View flex={1} backgroundColor={t.v("panel") as never}>
        <View flexDirection="row" alignItems="center" height={52} paddingHorizontal={8} gap={8} {...(edge(t, { bottom: 1 }) as object)}>
          <Press onPress={onClose} label="Cancel" height={44} paddingHorizontal={8} justifyContent="center">
            <Txt spec={{ voice: "app", scale: 15 / 12.5, color: "accent" }}>Cancel</Txt>
          </Press>
          <View flex={1} />
          <Press onPress={onSend} disabled={!canSend} label="Send" height={36} paddingHorizontal={14} justifyContent="center" borderRadius={999} backgroundColor={t.v(canSend ? "accent" : "panel-2") as never}>
            <Txt spec={{ voice: "app", scale: 14 / 12.5, weight: 600, color: canSend ? "on-accent" : "dim" }}>Send</Txt>
          </Press>
        </View>
        <TextInput
          multiline
          autoFocus
          value={value}
          onChangeText={onValue}
          placeholder={placeholder}
          placeholderTextColor={String(t.v("tok-hint"))}
          {...(Platform.OS === "web" ? {} : { textAlignVertical: "top" as const })}
          style={{ ...(font(t, { voice: "app", scale: 15 / 12.5, color: "text", lineHeight: 1.55 }) as object), flex: 1, paddingVertical: 14, paddingHorizontal: 16, backgroundColor: "transparent", borderWidth: 0, ...(isWeb ? { outlineStyle: "none", resize: "none" } : {}) } as never}
        />
      </View>
    </Modal>
  );
}

/** Whether there is a tray to tuck under the frame, or a first line over the text. */
const has = (tray: ReactNode): boolean => tray !== undefined && tray !== null && tray !== false;

/** Measure a chip's box in the window and hand it to what opens from it. */
function useOpener(onOpen: (at: FloatRect) => void): [React.MutableRefObject<HostInstance | null>, () => void] {
  const ref = useRef<HostInstance | null>(null);
  return [ref, () => ref.current?.measureInWindow((x, y, w, h) => onOpen({ left: x, top: y, right: x + w, bottom: y + h }))];
}

/**
 * The live note's words: what a message sent now would do. Queued either way (decision 0033 §9); where
 * the turn can take one, the queued message's Send now joins it.
 */
const LIVE_WORDS = { steerable: "queued · can join this turn", busy: "queued for after this turn" } as const;

/** The `+` on its own, across. */
const PLUS = 26;
const NO_ASK = () => NO_PRESS;

/**
 * The picker on what the card is open on: the conversation's own model, another asked with it, or one
 * more — which has nothing in force, and no setting to reset.
 */
function AskPicker({ asking, onAdd, onChange, current, effort, origin, from, note, ...rest }: Omit<ComponentProps<typeof ModelPicker>, "onPick"> & { onAdd: (model: string, effort?: string) => void; onChange: (id: string, model: string, effort?: string) => void }): JSX.Element {
  const edit = asking?.edit ?? OWN_MODEL;
  const other = edit === OWN_MODEL ? undefined : asking?.names.find((one) => one.id === edit);
  const own = edit === OWN_MODEL || edit === ASK_LIST;
  return (
    <ModelPicker
      {...rest}
      asking={asking}
      current={own ? current : (other?.model ?? "")}
      effort={own || other === undefined ? effort : other.effort}
      {...(own ? { origin, from, note } : {})}
      onPick={(model, level) => (edit === NEW_MODEL ? onAdd(model, level ?? effort) : onChange(own ? OWN_MODEL : edit, model, level))}
    />
  );
}

/** Ask one more model: a `+` after the model chip. */
function PlusButton({ t, open, onOpen }: { t: Tokens; open: boolean; onOpen: (at: FloatRect) => void }): JSX.Element {
  const [ref, press] = useOpener(onOpen);
  return (
    <RNView ref={ref} collapsable={false} style={{ flexShrink: 0, ...NO_STACK } as never}>
      <Press onPress={press} label="Add a model" title="Ask another model too, and compare" {...({ "aria-expanded": open } as object)} width={PLUS} height={PLUS} alignItems="center" justifyContent="center" borderRadius={999} box={({ hovered }) => ({ backgroundColor: open ? t.mix(t.v("accent"), 13, "transparent") : hovered ? t.v("fill-ghost-hover") : "transparent" })}>
        <Icon name="plus" size={14} color={String(t.v("accent"))} />
      </Press>
    </RNView>
  );
}

type PillsLook = "full" | "short" | "folded";
interface PillsProps {
  t: Tokens;
  names: readonly AskName[];
  look: PillsLook;
  addable: boolean;
  canDrop: (id: string) => boolean;
  downOf: (one: AskName) => RouteDown | undefined;
  /** What the card is open on. */
  open: string | undefined;
  onOpen: (key: string) => (at: FloatRect) => void;
  onDrop: (id: string) => void;
}

/** The models a message goes to, in the model chip's place: a pill each, or one chip for them all. */
function ModelPills({ t, names, look, addable, canDrop, downOf, open, onOpen, onDrop }: PillsProps): JSX.Element {
  if (look === "folded") {
    const down = names.map(downOf).find((each) => each !== undefined);
    return (
      <View flexDirection="row" alignItems="center" gap={1} flexShrink={0}>
        <PillPart t={t} label={`${names.length} models`} title={names.map((one) => `${one.name} (${one.sub})`).join(", ")} on={open !== undefined && open !== NEW_MODEL} bad={down !== undefined} onOpen={onOpen(ASK_LIST)} left right={!addable}>
          {names.map((one) => (
            <BrandIcon key={one.id} name={one.maker} size={13} ink="tok-hint" />
          ))}
          <Txt spec={{ ...PILL_NAME, color: down !== undefined ? "bad" : "text" }} numberOfLines={1}>
            {`${names.length} models`}
          </Txt>
        </PillPart>
        {addable ? (
          <PillPart t={t} label="Add a model" title="Ask another model too" on={open === NEW_MODEL} onOpen={onOpen(NEW_MODEL)} right>
            <Icon name="plus" size={14} color={String(t.v("accent"))} />
          </PillPart>
        ) : null}
      </View>
    );
  }
  return (
    <View flexDirection="row" alignItems="center" gap={4} flexShrink={0}>
      {names.map((one) => (
        <ModelPill key={one.id} t={t} one={one} words={look === "full" && names.length < NAMES_ALONE} down={downOf(one)} open={open === one.id} onOpen={onOpen(one.id)} onDrop={canDrop(one.id) ? () => onDrop(one.id) : undefined} />
      ))}
      {addable ? (
        <PillPart t={t} label="Add a model" title="Ask another model too" on={open === NEW_MODEL} onOpen={onOpen(NEW_MODEL)} left right>
          <Icon name="plus" size={14} color={String(t.v("accent"))} />
          {look === "full" ? (
            <Txt spec={{ ...PILL_NAME, color: "accent" }} numberOfLines={1}>
              Model
            </Txt>
          ) : null}
        </PillPart>
      ) : null}
    </View>
  );
}

const PILL_NAME = { voice: "app" as const, scale: 12 / 12.5, weight: 500 };

/** One model of several. Two of one name say by what they differ, however little room there is. */
function ModelPill({ t, one, words, down, open, onOpen, onDrop }: { t: Tokens; one: AskName; words: boolean; down: RouteDown | undefined; open: boolean; onOpen: (at: FloatRect) => void; onDrop: (() => void) | undefined }): JSX.Element {
  const [ref, press] = useOpener(onOpen);
  const bad = down !== undefined;
  const small = words ? one.sub : one.tag;
  return (
    <RNView ref={ref} collapsable={false} style={{ flexShrink: 0, ...NO_STACK } as never}>
      <View
        flexDirection="row"
        alignItems="center"
        height={30}
        borderWidth={1}
        borderStyle="solid"
        borderRadius={999}
        borderColor={(bad ? t.mix(t.v("bad"), 45, "transparent") : open ? t.v("accent") : t.v("line")) as never}
        backgroundColor={(bad ? t.mix(t.v("bad"), 10, "transparent") : open ? t.mix(t.v("accent"), 13, "transparent") : "transparent") as never}
      >
        <Press onPress={press} label={`${one.name}, ${one.sub}`} title={bad ? `${one.model} — ${down.why}` : `${one.model} · ${one.sub}`} {...({ "aria-expanded": open } as object)} flexDirection="row" alignItems="center" gap={6} height={28} paddingLeft={10} paddingRight={onDrop !== undefined ? 2 : 10} borderRadius={999}>
          {bad ? <Icon name="alert" size={13} color={String(t.v("bad"))} /> : <BrandIcon name={one.maker} size={13} ink="tok-hint" />}
          <Txt spec={{ ...PILL_NAME, color: bad ? "bad" : "text" }} ellip maxWidth={170}>
            {one.name}
          </Txt>
          {small !== undefined && small !== "" ? (
            <Txt spec={{ ...PILL_NAME, weight: 400, color: "dim" }} ellip maxWidth={150}>
              {small}
            </Txt>
          ) : null}
          {words && one.permissions !== undefined ? (
            <>
              <Icon name="shield" size={12} color={String(t.v("tok-hint"))} />
              <Txt spec={{ ...PILL_NAME, weight: 400, color: "dim" }} ellip maxWidth={120}>
                {one.permissions}
              </Txt>
            </>
          ) : null}
        </Press>
        {onDrop !== undefined ? (
          <Press onPress={onDrop} label={`Do not ask ${one.name}`} title="Do not ask this one" width={22} height={28} marginRight={4} alignItems="center" justifyContent="center" borderRadius={999}>
            {({ hovered }) => <Icon name="cross" size={11} color={String(t.v(hovered ? "text" : "tok-hint"))} />}
          </Press>
        ) : null}
      </View>
    </RNView>
  );
}

/** A piece of the joined bar the folded chip is, drawn as the permission stack's segments are; alone, a pill. */
function PillPart({ t, label, title, on, bad = false, onOpen, left = false, right = false, children }: { t: Tokens; label: string; title: string; on: boolean; bad?: boolean; onOpen: (at: FloatRect) => void; left?: boolean; right?: boolean; children: ReactNode }): JSX.Element {
  const [ref, press] = useOpener(onOpen);
  const l = left ? 999 : 0;
  const r = right ? 999 : 0;
  return (
    <RNView ref={ref} collapsable={false} style={{ flexShrink: 0, ...NO_STACK } as never}>
      <Press
        onPress={press}
        label={label}
        title={title}
        {...({ "aria-expanded": on } as object)}
        flexDirection="row"
        alignItems="center"
        gap={5}
        height={30}
        paddingHorizontal={10}
        borderTopLeftRadius={l}
        borderBottomLeftRadius={l}
        borderTopRightRadius={r}
        borderBottomRightRadius={r}
        box={({ hovered }) => ({ backgroundColor: bad ? t.mix(t.v("bad"), 10, "transparent") : on ? t.mix(t.v("accent"), 13, "transparent") : hovered ? t.v("fill-ghost-selected") : t.v("panel-2") })}
      >
        {children}
      </Press>
    </RNView>
  );
}

/** The chips before the stack, whose words drop in steps; the stack is the Permissions and Tools chips now (decision 0023 §4.1). */
const FOOT_CHIPS = ["model", "thinking"] as const;
const EMPTY_SETTINGS: ChatSettings = {};
const NO_OPEN = (): void => undefined;
const NO_PRESS = (): void => undefined;
/** Everything is read, never written. */
const NO_WRITE = (): void => undefined;
const NO_PARK = (): void => undefined;

/** A chip's box: a pill, padding 3 9, a 1px edge, at most 210; its icon and its words 5 apart. */
const CHIP_BOX = { flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 3, paddingHorizontal: 9, borderRadius: 999, borderWidth: 1, borderStyle: "solid", maxWidth: 210 } as const;

/** What a chip shows: its icon (or `lead`), then its words — none at the narrowest steps. */
function ChipFace({ t, icon, lead, own, words, lit, bad }: { t: Tokens; icon?: IconName; lead?: ReactNode; own: boolean; words: string | null; lit: boolean; bad?: string | undefined }): JSX.Element {
  return (
    <>
      {lead ?? (icon !== undefined ? <Icon name={icon} size={13} color={String(t.v(own ? "accent" : "tok-hint"))} /> : null)}
      {words === null ? null : (
        <Txt spec={{ voice: "app", scale: 11.5 / 12.5, color: bad !== undefined ? "bad" : own ? "accent" : lit ? "text" : "dim" }} ellip minWidth={0} flexShrink={1}>
          {words}
        </Txt>
      )}
    </>
  );
}

/**
 * A chip: one question, its icon and its answer; open, its card's ground and edge. `words`: the answer
 * as the foot's step has it — shorter, or none — while its title says it in full.
 */
function Chip({ t, icon, lead, label, value, words, own, open, onOpen, floor = 0, bad, joined = false }: { t: Tokens; icon?: IconName; lead?: ReactNode; label: string; value: string; words: string | null; own: boolean; open: boolean; onOpen: (at: FloatRect) => void; floor?: number | undefined; bad?: string | undefined; joined?: boolean }): JSX.Element {
  const [ref, press] = useOpener(onOpen);
  return (
    // The chip stretches to its wrap rather than sizing to its words, so a wrap squeezed below them (the
    // folded foot's model chip; a foot narrower than the icons) cuts them — but never below its icon
    // (`floor`, the ruler's icon-only chip): squeezed past that, its glyph stood out of it over the
    // account's figure after it. What is still too wide then is the stack bar's to give: its end is cut.
    <RNView ref={ref} collapsable={false} style={{ minWidth: floor, flexShrink: 1, maxWidth: 210, ...NO_STACK } as never}>
    <Press
      onPress={press}
      title={bad !== undefined ? `${label}: ${value} — ${bad}` : `${label}: ${value}`}
      label={label}
      {...({ "aria-expanded": open } as object)}
      minWidth={0}
      flexShrink={1}
      {...CHIP_BOX}
      {...(joined ? { borderTopRightRadius: 0, borderBottomRightRadius: 0, borderRightWidth: 0 } : {})}
      box={({ hovered }) =>
        bad !== undefined
          ? { backgroundColor: t.mix(t.v("bad"), hovered || open ? 18 : 10, "transparent"), borderColor: t.mix(t.v("bad"), 45, "transparent") }
          : { backgroundColor: open ? t.v("fill-ghost-selected") : hovered ? t.v("fill-ghost-hover") : "transparent", borderColor: open ? t.v("line") : "transparent" }
      }
    >
      {({ hovered }) => <ChipFace t={t} {...(icon !== undefined ? { icon } : {})} {...(lead !== undefined ? { lead } : {})} own={own} words={words} lit={hovered || open} bad={bad} />}
    </Press>
    </RNView>
  );
}

/** The account's figure after the model chip — as a number, a ring, or both. `onWidth`: how wide it is drawn. */
function Allowance({ t, route, model, cost, open, onOpen, onWidth }: { t: Tokens; route: string | undefined; model: string | undefined; cost: number | undefined; open: boolean; onOpen: (at: FloatRect) => void; onWidth: (width: number) => void }): JSX.Element | null {
  const [ref, press] = useOpener(onOpen);
  const limits = useLimits();
  const mode = useUsageFigures();
  const now = useNow();
  const account = accountFor(limits, route);
  if (account === undefined || mode === "off") return null;
  const figure = figureOf(account, { model, cost, now });
  // The accent tone's number is --dim here, not `INK`'s --text — but money's is --text again.
  const ink = figure.tone === "accent" ? (figure.money ? "text" : "dim") : INK[figure.tone];
  const face = { voice: "data" as const, scale: 11 / 12, weight: 500, color: ink, tabular: true, lineHeight: 1 };
  // The wrap is one line of the body's type tall (13/12.5 at 1.5: 19.5), the button 2.67 below its top —
  // where an inline button sits on that line's baseline (measured) — and it is the WRAP the row centres.
  const line = Number(t.scaled("size-app", (13 / 12.5) * 1.5));
  return (
    <View flexShrink={0} position="relative" marginLeft={-2} {...(Number.isFinite(line) ? { height: line } : {})} onLayout={(e: LayoutChangeEvent) => onWidth(e.nativeEvent.layout.width - 2)}>
    <RNView ref={ref} collapsable={false} style={{ marginTop: 2.67, ...PLAIN_SCROLLER } as never}>
    <Press
      onPress={press}
      title={figure.title}
      flexShrink={0}
      
      flexDirection="row"
      alignItems="center"
      gap={5}
      paddingVertical={2}
      paddingHorizontal={5}
      borderRadius={6}
      box={({ hovered }) => ({ backgroundColor: hovered || open ? t.v("fill-ghost-hover") : "transparent" })}
    >
      <FigureFace t={t} figure={figure} mode={mode} text={<Txt spec={face}>{figure.text}</Txt>} />
    </Press>
    </RNView>
    </View>
  );
}

/** `ContextMeter`: how full the conversation is — the ring, and its number from 80%. */
function ContextMeter({ t, context, route, open, onOpen }: { t: Tokens; context: ContextReading | null | undefined; route: string | undefined; open: boolean; onOpen: (at: FloatRect) => void }): JSX.Element {
  const [ref, press] = useOpener(onOpen);
  const fill = context ? contextFill(context, route) : null;
  const tone = context ? toneOfContext(fill) : "none";
  const text = context === null || context === undefined ? null : fill === null ? formatTokens(context.used, true) : fill >= 80 ? `${Math.round(fill)}%` : null;
  const title =
    context === null || context === undefined
      ? "No reading yet — it fills after the first reply"
      : fill === null
        ? `This conversation holds ${formatTokens(context.used)} tokens`
        : `This conversation: ${Math.round(fill)}% of the context (${formatTokens(context.used)} of ${formatTokens(context.window ?? 0)} tokens)`;
  // The wrap is 26.5 tall, the 26px button at its top — an inline button on its line's baseline, with
  // half a pixel of the line's descent under it — and it is the wrap the row centres.
  return (
    <View flexShrink={0} position="relative" height={26.5}>
    <RNView ref={ref} collapsable={false} style={PLAIN_SCROLLER as never}>
    <Press
      onPress={press}
      title={title}
      flexShrink={0}
      height={26}
      flexDirection="row"
      alignItems="center"
      gap={6}
      paddingHorizontal={5}
      borderRadius={13}
      box={({ hovered }) => ({ backgroundColor: open ? t.v("fill-ghost-selected") : hovered ? t.v("fill-ghost-hover") : "transparent" })}
    >
      <Ring t={t} pct={fill} tone={tone} size={16} />
      {text !== null ? <Txt spec={{ voice: "data", scale: 10.5 / 12, weight: 500, color: INK[tone], tabular: true, lineHeight: 1 }}>{text}</Txt> : null}
    </Press>
    </RNView>
    </View>
  );
}

/** What each Stop is called, and says it does. */
const STOPS = {
  turn: { label: "Stop", title: "Stop what is running now" },
  workflow: { label: "Stop the workflow", title: "Stop the workflow" },
  end: { label: "End", title: "End this conversation" },
} as const;

/**
 * Stop, three ways (the composer's doc comment, "stop"): filled while something runs — a square for the
 * reply, the power sign for the workflow — and outlined where pressing it ends a conversation that waits.
 */
function StopButton({ t, kind, onPress }: { t: Tokens; kind: keyof typeof STOPS; onPress: () => void }): JSX.Element {
  const { label, title } = STOPS[kind];
  const running = kind !== "end";
  return (
    <Press
      onPress={onPress}
      label={label}
      title={title}
      width={30}
      height={30}
      flexShrink={0}
      alignItems="center"
      justifyContent="center"
      borderRadius={999}
      borderWidth={1.5}
      borderColor={t.v("bad") as never}
      box={({ hovered }) => ({ backgroundColor: running ? t.v("bad") : hovered ? t.mix(t.v("bad"), 12, t.v("panel")) : t.v("panel") })}
    >
      {kind === "turn" ? (
        <View width={10} height={10} borderRadius={2} backgroundColor={t.v("panel") as never} />
      ) : (
        <Icon name="power" size={16} color={String(t.v(running ? "panel" : "bad"))} />
      )}
    </Press>
  );
}

/** Send: the arrow (a clock while the account has nothing left). */
function SendButton({ t, spent, title, disabled, onPress }: { t: Tokens; spent: boolean; title: string; disabled: boolean; onPress: () => void }): JSX.Element {
  return (
    <Press
      onPress={onPress}
      disabled={disabled}
      label="Send"
      title={title}
      width={30}
      height={30}
      flexShrink={0}
      alignItems="center"
      justifyContent="center"
      borderRadius={999}
      opacity={disabled ? 0.5 : 1}
      backgroundColor={t.v(disabled ? "panel-2" : "accent") as never}
    >
      <Icon name={spent ? "clock" : "send"} size={16} color={String(t.v(disabled ? "tok-hint" : "panel"))} />
    </Press>
  );
}

/**
 * The route a message would go to is down, at the head of the Model card the down chip opens: why, and
 * what fixes it (`RouteFixes`) — the models under it are the other way to send. It used to stand over
 * the composer's box; the split chip (`DownFix`) says it there now.
 *
 *   a note   padding 8 10, radius 8, --bad at 10%, 8 under it; the alert icon in --bad, the words app
 *            12/12.5 --text, line 1.4; the fixes under them, at the right
 */
function DownNote({ down }: { down: RouteDown }): JSX.Element {
  const t = useTokens();
  return (
    <View role="alert" flexDirection="column" gap={8} marginBottom={8} paddingVertical={8} paddingHorizontal={10} borderRadius={8} backgroundColor={t.mix(t.v("bad"), 10, "transparent") as never}>
      <View flexDirection="row" alignItems="flex-start" gap={8}>
        <Icon name="alert" size={13} color={String(t.v("bad"))} />
        <Txt spec={{ voice: "app", scale: 12 / 12.5, lineHeight: 1.4 }} flexShrink={1} minWidth={0}>
          {down.why}
        </Txt>
      </View>
      <RouteFixes down={down} />
    </View>
  );
}

/**
 * The down chip's other half: what fixes it, at once — Sign in (again), or Check again. Joined to the
 * chip's right edge: its square left side against the chip, round on the right, --bad solid, the words
 * app 11.5/12.5 600 in --panel; busy (the browser open, a check running), at 60%.
 */
function DownFix({ t, words, busy, title, onPress }: { t: Tokens; words: string; busy: boolean; title?: string; onPress: () => void }): JSX.Element {
  return (
    <Press
      onPress={onPress}
      disabled={busy}
      {...(title !== undefined ? { title } : {})}
      label={words}
      flexShrink={0}
      flexDirection="row"
      alignItems="center"
      paddingHorizontal={10}
      borderTopLeftRadius={0}
      borderBottomLeftRadius={0}
      borderTopRightRadius={999}
      borderBottomRightRadius={999}
      borderWidth={1}
      borderStyle="solid"
      opacity={busy ? 0.6 : 1}
      box={({ hovered }) => ({ backgroundColor: hovered && !busy ? t.mix(t.v("bad"), 85, t.v("text")) : t.v("bad"), borderColor: t.v("bad") })}
    >
      <Txt spec={{ voice: "app", scale: 11.5 / 12.5, weight: 600, color: "panel" }} numberOfLines={1}>
        {words}
      </Txt>
    </Press>
  );
}

/**
 * What fixes a route that is down, as buttons: Check again (signed in from a terminal, or installed),
 * and Sign in where that is the fix. Nothing where there is no shell to act through.
 */
export function RouteFixes({ down }: { down: RouteDown }): JSX.Element | null {
  const t = useTokens();
  const app = useShellOrNull();
  if (app === null) return null;
  const signing = app.state.signingIn.includes(down.route);
  const checking = app.state.rechecking;
  return (
        <View flexDirection="row" alignItems="center" gap={6} marginLeft="auto">
          <Press
            onPress={() => void app.actions.recheckAvailability()}
            disabled={checking}
            title="Check this agent again — after signing in from a terminal"
            paddingVertical={3}
            paddingHorizontal={10}
            borderRadius={7}
            box={({ hovered }) => ({ backgroundColor: t.mix(t.v("bad"), hovered ? 22 : 14, "transparent") as never })}
          >
            <Txt spec={{ voice: "app", scale: 12 / 12.5, weight: 600, color: "bad" }}>{checking ? "Checking…" : "Check again"}</Txt>
          </Press>
          {down.signIn ? (
            <Press onPress={() => void app.actions.signIn(down.route)} disabled={signing} title="Sign in, in the browser" paddingVertical={3} paddingHorizontal={10} borderRadius={7} backgroundColor={t.v("bad") as never}>
              <Txt spec={{ voice: "app", scale: 12 / 12.5, weight: 600, color: "panel" }}>{signing ? "Waiting for the browser…" : down.again === true ? "Sign in again" : "Sign in"}</Txt>
            </Press>
          ) : null}
        </View>
  );
}
