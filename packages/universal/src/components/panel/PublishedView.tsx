import { useEffect, useMemo, useRef, useState, type JSX } from "react";
import { ScrollView, type GestureResponderEvent, type LayoutChangeEvent } from "react-native";
import { Text, View, isWeb } from "@tamagui/core";
import { publishedMime, type ArtifactComment, type PublishedVersion } from "@jaira/shared/browser";
import { artboardStamps, type CanvasPlace } from "@jaira/ui/canvasUpdate";
import { invoke } from "@jaira/ui/store";
import { shownKindOf, shownMimeOf, type PublishedRef } from "@jaira/ui/transcriptRows";
import type { ArtifactSurface } from "@jaira/ui/transcriptViewTypes";
import { PLACES, artifactEntryOf } from "@jaira/ui/splitModel";
import type { ShownSet } from "@jaira/ui/panelStack";
import { usePhone } from "../../app/phone";
import { dragFrom } from "../../app/placeDrag";
import { pressPlace, surfaceOf, usePlacesHere, useLitPlaces } from "../../app/places";
import { useConversationPublishes, useFollowPublishes } from "../../app/conversationPublishes";
import { ContextMenu, type MenuAt } from "../Menu";
import { Markdown } from "../Markdown";
import { LinkRootContext } from "../links/links";
import { PLAIN_SCROLLER, Press, Txt, scrollbarProps } from "@mist-weaver-framework/ui";
import { Island } from "../../islands";
import { useTokens } from "@mist-weaver-framework/ui";
import { PlaceButtons } from "./PlaceButtons";
import { SpIcon } from "./SidePanel";
import { ValueView } from "./ValueView";
import { callCardOf } from "./publishedCard";

/**
 * A published artifact in the conversation (decision 0020 §3–§4): the page Claude made, a Markdown
 * document, or a design canvas — at the version this call published, any other a press away.
 *
 *   the title bar    row, centred, gap 8, padding 6 2 4: the glyph, the title (600), and the version
 *                    and when, --dim; above the value view's head row, never instead of it
 *   the head row     the value view's own: Artifact (this view, first), its other views, and the
 *                    version picker as a segment of the same toggle, in its type
 *   Artifact         a page RUNNING in its frame (the grant is the whole artifact at this version, an
 *                    origin of its own); a document drawn as the conversation draws Markdown; a canvas
 *                    in its EDITOR at its newest version on a computer (decision 0024, as Claude Design
 *                    opens one for whoever can save: tools, panels, ▶ on its interactive artboards,
 *                    comments), and as a board of its artboards where nobody saves — a version a newer
 *                    one replaced, and the phone
 *   Rendered/Source  the entry file's (a canvas's: its first artboard's) as any value's
 *   the places       the title bar's right: the three place buttons (decision 0025, `PlaceButtons`) —
 *                    Main view, Split, Side panel — the place it is in lit, a press moving it there
 *                    (`places.ts`); no Split on a phone, no Side panel in a room without one. In the
 *                    main view, ‹ back before them
 *   the title bar,   dragged by a mouse (not from a button on it): the three places as drop zones over
 *   dragged          the room (`DropZones.tsx`); the bar says so with a grab cursor
 *
 * Where it stands is its caller's. In the conversation and a list it is as tall as its frame; `fill`, it
 * owns the column it is in (`ValueView`'s `pinned`), the frame as tall as the room measured for it and
 * full bleed: the side panel, and the main view, which also gives it `onBack`.
 *
 * What the call returned names the artifact and its version, never its files: those are read here.
 *
 * A place that goes on to a later version (`follows`) keeps this view: it is keyed by the artifact, and what
 * is on screen stays until the new version is read. A canvas then takes it in place, the person's pan,
 * zoom and page as they were (the person, 2026-12-29: "the entire canvas reloads and you lose your
 * position/zoom"); a page is loaded anew.
 */
export function PublishedView({
  published,
  artifacts,
  fill = false,
  onBack,
  follows,
  within,
}: {
  published: PublishedRef;
  artifacts?: ArtifactSurface | undefined;
  fill?: boolean;
  onBack?: (() => void) | undefined;
  /**
   * The publish call this view goes on from (`splitModel.ts`' `artifactEntryOf`): a call's card passes
   * its own version, a place opened from one passes what it was opened with. A place put from here takes
   * it along, unless a version was picked off the menu (the person, 2026-11-14: a view opened on purpose
   * at a version stays there).
   */
  follows?: number | undefined;
  /** The set one `show_artifact` call showed it in: the side panel opens it there, the others a step away. */
  within?: { set: ShownSet; index: number } | undefined;
}): JSX.Element {
  const t = useTokens();
  const phone = usePhone();
  const here = usePlacesHere(phone);
  const [version, setVersion] = useState(published.version);
  /** A version was picked off the menu: what is put elsewhere from here stays at it. */
  const [picked, setPicked] = useState(false);
  const following = picked ? undefined : follows;
  // The places this view lights: where it is shown at the version on screen — a place's own view, at the
  // version that place holds (`published`), whatever its menu has turned to since.
  const lit = useLitPlaces({ id: published.id, version: fill ? published.version : version, follows: following });
  /** What is drawn: a version's files and the address of its grant, until another version's are read. */
  const [drawn, setDrawn] = useState<{ version: number; read: number; files: Record<string, string>; frame: string | null; downloads: boolean } | null>(null);
  const files = drawn?.files ?? null;
  const frame = drawn?.frame ?? null;
  /** Where the person has the canvas: the editor and the board, one drawn in the other's place, both go by it. */
  const place = useRef<CanvasPlace>({ view: null });
  const [versions, setVersions] = useState<PublishedVersion[] | null>(null);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  /** Whether the version declared the `downloads` capability: only then may the page offer a file. */
  const downloads = drawn?.downloads === true;
  /**
   * The artifact's newest version, once read. A call whose version a later one replaced draws its title
   * bar and no more until asked: a canvas published in six calls is six rows, and six running boards of
   * the same canvas is a conversation nobody can scroll.
   */
  const [newest, setNewest] = useState<number | null>(null);
  /**
   * The newest version CLAUDE published. Only that replaces a call: a version the person saved in the
   * editor is no call's, and counted it left the canvas drawn nowhere — every card "v16 is newer", and
   * v16 on none (2026-11-07). The newest call's card follows the person's saves to the newest version.
   */
  const [newestByModel, setNewestByModel] = useState<number | null>(null);
  // Brought here on purpose, at the version it was showing: drawn whatever came after it.
  const [opened, setOpened] = useState(fill);
  /** The comments on a canvas (decision 0024), read with it and again after each change. */
  const [comments, setComments] = useState<ArtifactComment[]>([]);
  /** Bumped to read the artifact again: after the editor saved, or a refused save asked to reload. */
  const [reread, setReread] = useState(0);
  /** The version it was given last. Given another, it shows that one, whatever was picked off the menu. */
  const [givenVersion, setGivenVersion] = useState(published.version);
  if (givenVersion !== published.version) {
    setGivenVersion(published.version);
    setVersion(published.version);
    setPicked(false);
    setVersions(null);
  }
  /** The height `fill` measured for the frame. */
  const [room, setRoom] = useState(0);
  const tall = (height: number): number => (fill ? room : height);
  const project = artifacts?.project !== undefined ? { project: artifacts.project } : {};
  const taskId = artifacts?.taskId ?? published.taskId;

  /**
   * Filling a place, it is drawn where its conversation may not be — the main view stands in the
   * conversation's place — so it reads the conversation's publishes itself (`useConversationPublishes`):
   * opened from a call, it goes on to the run's later publish as the conversation's card does (the person,
   * 2026-11-26: "if its rendering 3 / 10 and I open it full screen, I want the artifact to update as claude
   * continues"); and a version Claude published past the one on screen — a later turn's, which it does not
   * go on to — is said on its version picker (`newer`).
   */
  const said = useConversationPublishes(fill ? taskId : null, artifacts?.project);
  useFollowPublishes(said.successors);
  const claudes = said.newest.get(published.url);
  // One this view is about to go on to (the same run's) is not news: only a later turn's is.
  const goesOn = following !== undefined && said.successors.has(`${published.url}@${String(following)}`);
  const newer = claudes !== undefined && claudes > version && !goesOn ? claudes : null;
  useEffect(() => {
    if (newer === null) return undefined;
    let live = true;
    // The menu lists it, and a canvas's editor gives way to its board (a save over an older version is refused).
    void invoke("artifact:versions", { taskId, artifact: published.id, ...project })
      .then((list) => {
        if (!live) return;
        setVersions(list);
        setNewest(list.at(-1)?.version ?? newer);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newer, taskId, published.id]);

  useEffect(() => {
    let live = true;
    void invoke("artifact:versions", { taskId, artifact: published.id, ...project })
      .then((list) => {
        if (!live) return;
        const card = callCardOf(list, published.version);
        setNewest(card.newest);
        setNewestByModel(card.replacedBy ?? published.version);
        // The newest call's card shows the person's edits after it, as they left them.
        if (card.replacedBy === null) setVersion((was) => (was === published.version ? card.shows : was));
      })
      .catch(() => {
        if (!live) return;
        setNewest(published.version);
        setNewestByModel(published.version);
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId, published.id, published.version, reread]);
  const superseded = newestByModel !== null && newestByModel > published.version && !opened;

  useEffect(() => {
    if (newest === null || superseded) return;
    let live = true;
    setFailed(null);
    void invoke("artifact:files", { taskId, artifact: published.id, version, ...project })
      .then(async (read) => {
        if (!live) return;
        const next = { version, read: reread, files: read.files, downloads: read.capabilities !== undefined && "downloads" in read.capabilities };
        // The grant the Artifact view runs in: the whole artifact at this version - on a phone, at the
        // engine's HTTP route (the phone's engine bridge says where).
        // A document is drawn here, and a shown file by its value view: neither runs in a frame.
        const opens = published.kind === "canvas" ? "project/canvas.json" : published.entry;
        if (published.kind === "markdown" || published.kind === "file" || read.files[opens] === undefined) {
          setDrawn({ ...next, frame: null });
          return;
        }
        const granted = await invoke("artifact:serve", { taskId, artifact: published.id, version, path: opens, ...project });
        if (live) setDrawn({ ...next, frame: granted.url });
      })
      .catch((e: unknown) => live && setFailed(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
    // `project` is derived from `artifacts`, which the surface keeps stable per task.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId, published.id, published.kind, published.entry, version, reread, newest === null, superseded]);

  /**
   * The canvas opens in its editor where a person can save it: a computer, at the newest version (a
   * save over an older one would only be refused). Newer than `newest` counts too — the person's own saves
   * move the version past what was read when this opened.
   *
   * An editor going on with its run stays one while the version list is ahead of the conversation: Claude
   * published again, and this is about to go on to that too. A later turn's publish, which it does not go
   * on to (`newer`), and a version picked off the menu are drawn on the board.
   */
  const edited = useRef(false);
  const editing = published.kind === "canvas" && isWeb && !phone && newest !== null && (version >= newest || (edited.current && fill && following !== undefined && newer === null));
  edited.current = editing;
  const readComments = (): void =>
    void invoke("artifact:comments", { taskId, artifact: published.id, ...project })
      .then(setComments)
      .catch(() => undefined);
  useEffect(() => {
    if (editing) readComments();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, taskId, published.id, published.version]);

  const index = files?.["project/canvas.json"];
  const stamps = useMemo(() => (published.kind === "canvas" && files !== null ? artboardStamps(files) : undefined), [published.kind, files]);
  /** What Rendered and Source show: the entry file, or a canvas's first artboard. */
  const shownPath =
    published.kind !== "canvas"
      ? published.entry
      : (() => {
          try {
            const parsed = JSON.parse(index ?? "{}") as { order?: string[]; boards?: Record<string, unknown> };
            const first = parsed.order?.[0] ?? Object.keys(parsed.boards ?? {})[0];
            return first !== undefined ? `project/${first}` : "project/canvas.json";
          } catch {
            return "project/canvas.json";
          }
        })();
  const shownText = files?.[shownPath];
  /**
   * Where Rendered runs a canvas's artboard: from the canvas's grant, beside the runtime that fills its
   * template (`support.js`). Its text alone, drawn inert, is boxes and `{{item.name}}`s.
   */
  const artboardAt = published.kind === "canvas" && frame !== null && shownPath.endsWith(".dc.html") ? `${frame.slice(0, frame.lastIndexOf("project/canvas.json"))}${shownPath.split("/").map(encodeURIComponent).join("/")}` : null;

  const openVersions = (e: GestureResponderEvent): void => {
    const el = (e as unknown as { currentTarget?: { getBoundingClientRect?: () => DOMRect } }).currentTarget;
    const rect = isWeb && typeof el?.getBoundingClientRect === "function" ? el.getBoundingClientRect() : undefined;
    const at = rect !== undefined ? { x: rect.left, y: rect.bottom + 3 } : { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY + 12 };
    const show = (list: PublishedVersion[]): void =>
      setMenu({
        ...at,
        title: "Version",
        items: [...list].reverse().map((v) => ({
          label: `v${v.version}${v.version === published.version ? " · this call" : ""}${newer !== null && v.author === "model" && v.version > version ? " · new" : ""}`,
          note: `${v.author === "person" ? "your edit" : "Claude"} · ${when(v.createdAt)}`,
          checked: v.version === version,
          onSelect: () => {
            setVersion(v.version);
            setPicked(true);
          },
        })),
      });
    if (versions !== null) show(versions);
    else void invoke("artifact:versions", { taskId, artifact: published.id, ...project }).then((list) => {
      setVersions(list);
      show(list);
    });
  };

  // A shown file (2026-11-13): its type from its one file (a `data:` URI says), else from its source's name.
  const fileMime = published.kind === "file" ? shownMimeOf(published.entry, files?.[published.entry]) : undefined;
  const fileKind = fileMime !== undefined ? shownKindOf(fileMime) : undefined;
  const glyph = fileKind !== undefined ? fileKind.glyph : published.kind === "canvas" ? "◫" : published.kind === "markdown" ? "¶" : "▥";
  // At the version on screen: where it is opened shows what was being looked at.
  const atVersion: PublishedRef = { ...published, version };
  // The three places (decision 0025): those this room offers, and those it is in now, lit.
  const offered = PLACES.filter((place) => place === "main" || here[place] || lit.includes(place));
  const places =
    newest === null || superseded ? null : (
      <PlaceButtons offered={offered} lit={lit} onPlace={(place) => pressPlace(place, lit, atVersion, artifacts ?? surfaceOf(taskId, undefined), phone, following, within)} />
    );
  // Its title bar dragged takes it to a place (decision 0025, board 08; `placeDrag.ts`): web, not a phone,
  // and not from a button on the bar, which keeps its press.
  const bar = useRef<unknown>(null);
  const dragged = useRef({ ref: atVersion, project: artifacts?.project, follows: following });
  dragged.current = { ref: atVersion, project: artifacts?.project, follows: following };
  const draggable = isWeb && !phone && newest !== null && !superseded;
  useEffect(() => {
    if (!draggable) return undefined;
    return dragFrom(bar.current, (target) =>
      target.closest("button, [role='button'], [role='group']") !== null ? null : { entry: artifactEntryOf(dragged.current.ref, dragged.current.project, dragged.current.follows), label: dragged.current.ref.title ?? dragged.current.ref.entry, kind: "place" },
    );
  }, [draggable]);
  const verbs =
    onBack !== undefined ? (
      <>
        <SpIcon icon="back" label="Back out of this artifact" onPress={onBack} />
        {places}
      </>
    ) : (
      places
    );
  const titleBar = (
    <View ref={bar as never} flexDirection="row" alignItems="center" gap={8} paddingTop={6} paddingHorizontal={fill ? 10 : 2} paddingBottom={4} minWidth={0} {...((draggable ? { cursor: "grab", userSelect: "none" } : {}) as object)}>
      <View width={16} height={16} borderRadius={4} backgroundColor={t.v("panel-3") as never} alignItems="center" justifyContent="center" flexShrink={0}>
        <Text color={t.v("accent") as never} fontSize={10}>
          {glyph}
        </Text>
      </View>
      <Txt spec={{ voice: "app", scale: 12.5 / 12.5, weight: 600 }} numberOfLines={1} flexShrink={1}>
        {published.title ?? published.entry}
      </Txt>
      <Txt spec={{ voice: "app", scale: 11 / 12.5, color: "dim" }} numberOfLines={1} flexShrink={0}>
        {fileKind !== undefined ? fileKind.word : published.kind === "canvas" ? "canvas" : published.kind === "markdown" ? "document" : "page"} · v{version}
        {published.from !== undefined ? ` · from ${published.from}` : ""}
      </Txt>
      {verbs !== null ? (
        <>
          <View flex={1} minWidth={0} />
          {/* The icons' 26 stands out of the row, which keeps its height. */}
          <View flexDirection="row" gap={1} flexShrink={0} marginVertical={-5}>
            {verbs}
          </View>
        </>
      ) : null}
    </View>
  );

  // A newer version Claude published: a dot and "vN new" in --accent beside the version on screen.
  const segment = (
    <Press
      onPress={openVersions}
      title={newer !== null ? `Which version — Claude published v${String(newer)}` : "Which version"}
      {...({ "aria-haspopup": "menu" } as object)}
      flexDirection="row"
      alignItems="center"
      gap={5}
      paddingVertical={1}
      paddingHorizontal={7}
      box={({ hovered }) => ({ backgroundColor: hovered ? t.v("fill-ghost-hover") : "transparent" })}
    >
      {({ hovered }) => (
        <>
          <Txt spec={{ voice: "app", scale: 10.5 / 12.5, color: hovered ? "text" : "tok-hint" }} numberOfLines={1}>
            v{version} ▾
          </Txt>
          {newer !== null ? (
            <>
              <View width={6} height={6} borderRadius={3} backgroundColor={t.v("accent") as never} />
              <Txt spec={{ voice: "app", scale: 10.5 / 12.5, weight: 600, color: "accent" }} numberOfLines={1}>
                v{newer} new
              </Txt>
            </>
          ) : null}
        </>
      )}
    </Press>
  );

  const lead = ((): JSX.Element => {
    if (failed !== null) return <Txt spec={{ voice: "app", scale: 12 / 12.5, color: "dim" }}>Could not open this artifact: {failed}</Txt>;
    if (files === null) return <Txt spec={{ voice: "app", scale: 12 / 12.5, color: "tok-hint" }}>Opening…</Txt>;
    if (published.kind === "markdown") {
      // Its links start where the document was shown from (its `source`), in its task's folder — not
      // at the folder's root, where `../sources/x.md` beside a design doc was refused as outside it.
      const source = published.source;
      const base = source === undefined ? undefined : source.lastIndexOf("/") < 0 ? "" : source.slice(0, source.lastIndexOf("/"));
      return (
        <LinkRootContext.Provider value={{ taskId, ...project, base }}>
          <Markdown text={files[published.entry] ?? ""} scale={12.5 / 12.5} />
        </LinkRootContext.Provider>
      );
    }
    if (published.kind === "canvas") {
      // The version the create call made: the canvas exists, and nothing is on it yet.
      if (index === undefined) return <Txt spec={{ voice: "app", scale: 12 / 12.5, color: "dim" }}>The canvas is empty at v{version}: its artboards come in the calls after this one.</Txt>;
      if (frame === null) return <Txt spec={{ voice: "app", scale: 12 / 12.5, color: "dim" }}>{"Opening the canvas…"}</Txt>;
      // The grant's root: the address it opened on, less `project/canvas.json`.
      const frames = frame.slice(0, frame.lastIndexOf("project/canvas.json"));
      if (editing) {
        return (
          <Island
            // Read again because a save was refused: the person chose the newer files over their own.
            key={drawn!.read}
            component="canvasEditor"
            props={{
              files,
              base: drawn!.version,
              frames,
              place: place.current,
              style: { height: tall(640) },
              // A save is a version marked the person's; the view then follows it.
              onSave: async (changes: Record<string, string | null>, base: number) => {
                const answer = await invoke("artifact:save", { taskId, artifact: published.id, base, changes, ...project });
                if ("version" in answer) setVersions(null);
                return answer;
              },
              comments,
              // A version's grant root: where an artboard drawn in the editor is framed from once saved.
              serveVersion: async (at: number) => {
                const granted = await invoke("artifact:serve", { taskId, artifact: published.id, version: at, path: "project/canvas.json", ...project });
                return granted.url.slice(0, granted.url.lastIndexOf("project/canvas.json"));
              },
              // A comment kept, and sent into this conversation when it says so (decision 0024).
              onComment: async (draft: { file: string; x: number; y: number; element?: { id: number; tag: string; text?: string }; text: string; toClaude: boolean }, at: number) => {
                const answer = await invoke("artifact:comment", { taskId, artifact: published.id, version: at, ...draft, ...project });
                readComments();
                return answer.failure !== undefined ? { failure: answer.failure } : {};
              },
              onSettleComment: (id: string, change: { resolved?: boolean; removed?: boolean }) => {
                void invoke("artifact:settleComment", { taskId, id, ...change, ...project })
                  .then(readComments)
                  .catch(() => undefined);
              },
            }}
            onEvent={(name, value) => {
              if (name === "reload") {
                void invoke("artifact:versions", { taskId, artifact: published.id, ...project }).then((list) => {
                  setVersion(list.at(-1)?.version ?? version);
                  setReread((n) => n + 1);
                });
              } else if (name === "export") {
                const { file, format, size } = value as { file: string; format: "png" | "pdf"; size: { width: number; height: number } };
                void invoke("shell:exportArtboard", { url: `${frames}project/${file}`, width: size.width, height: size.height, format, name: file.replace(/\.dc\.html$/, "") }).catch(() => undefined);
              }
            }}
          />
        );
      }
      // Where nobody saves — an older version, the phone — the board: every artboard drawn, the interactive ones run with ▶.
      return <Island component="canvas" props={{ index: index ?? "{}", base: frames, stamps, ...(isWeb ? { place: place.current } : {}), style: { height: tall(440) } }} />;
    }
    const box = fill ? { height: room, border: 0, borderRadius: 0, display: "block" } : { height: 420, border: `1px solid ${String(t.v("line"))}`, borderRadius: 6 };
    return (
      <Island
        key={frame ?? ""}
        component="artifact"
        props={{ text: shownText ?? "", ...(frame !== null ? { url: frame, published: true, downloads } : {}), style: { ...box, width: "100%", background: "#fff", boxSizing: "border-box" } }}
        onEvent={(name: string, value: unknown) => {
          if (name === "prompt" && typeof value === "string") artifacts?.onPrompt?.(value);
          // A file the page offers (its declared `downloads`): saved where the person chooses.
          if (name === "download") {
            const file = value as { name: string; data: string; base64: boolean };
            const data = file.base64 ? file.data : base64OfText(file.data);
            void invoke("shell:saveFile", { name: file.name, data }).catch(() => undefined);
          }
        }}
      />
    );
  })();

  if (newest === null || superseded) {
    return (
      <View flexDirection="row" alignItems="center" gap={8} minWidth={0}>
        <View flexShrink={1} minWidth={0}>
          {titleBar}
        </View>
        {superseded ? (
          <Press onPress={() => setOpened(true)} title={`Show v${String(published.version)}`} paddingVertical={1} paddingHorizontal={8} borderWidth={1} borderStyle="solid" borderColor={t.v("line") as never} borderRadius={6} box={({ hovered }) => ({ backgroundColor: hovered ? t.v("panel-2") : "transparent" })}>
            <Txt spec={{ voice: "app", scale: 11 / 12.5, color: "dim" }}>
              v{newestByModel} is newer · Show v{published.version}
            </Txt>
          </Press>
        ) : null}
      </View>
    );
  }

  // A shown file is its value, read the ways a tool's result is (a picture, code, a table, a diff), the
  // version picker the toggle's last segment as on any card.
  if (published.kind === "file") {
    return (
      <View minWidth={0} {...(fill ? { flex: 1, minHeight: 0 } : {})}>
        {files === null || failed !== null ? (
          <>
            {titleBar}
            <View paddingHorizontal={fill ? 10 : 2}>{lead}</View>
          </>
        ) : (
          <ValueView value={{ path: published.entry, mediaType: fileMime, content: files[published.entry] ?? "" }} hint={{ mime: fileMime }} pinned={fill} titleBar={titleBar} segment={segment} />
        )}
        {menu !== null ? <ContextMenu anchor={menu} onClose={() => setMenu(null)} /> : null}
      </View>
    );
  }

  // Filling a column, a document scrolls in it (a ScrollView, the same on web and Windows: a box with
  // `overflow: auto` scrolls nothing off the web) and anything else is as tall as what was measured here.
  // A phone's place scrolls round it.
  return (
    <View minWidth={0} {...(fill ? { flex: 1, minHeight: 0 } : {})}>
      <ValueView
        value={{ path: shownPath, mediaType: publishedMime(shownPath), content: shownText ?? "" }}
        hint={{ mime: publishedMime(shownPath) }}
        runsAt={artboardAt}
        pinned={fill}
        titleBar={titleBar}
        lead={{
          label: "Artifact",
          hint: "The artifact as Claude published it",
          body: fill ? (
            published.kind === "markdown" && !phone ? (
              <ScrollView
                {...(scrollbarProps(t) as object)}
                style={{ flex: 1, minHeight: 0, ...PLAIN_SCROLLER } as never}
                contentContainerStyle={{ paddingHorizontal: 10, paddingBottom: 10, ...PLAIN_SCROLLER } as never}
                onLayout={(e: LayoutChangeEvent) => setRoom(e.nativeEvent.layout.height)}
              >
                {lead}
              </ScrollView>
            ) : (
              <View flex={1} minHeight={0} {...(published.kind === "markdown" ? { paddingHorizontal: 10, paddingBottom: 10 } : {})} onLayout={(e: LayoutChangeEvent) => setRoom(e.nativeEvent.layout.height)}>
                {lead}
              </View>
            )
          ) : (
            lead
          ),
        }}
        segment={segment}
      />
      {menu !== null ? <ContextMenu anchor={menu} onClose={() => setMenu(null)} /> : null}
    </View>
  );
}

/** Text as UTF-8 in base64, in chunks: spreading a large file into one call overflows the stack. */
function base64OfText(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** A version's time: today's as a time, an older one's as a date. */
function when(at: number): string {
  const d = new Date(at);
  const today = new Date();
  return d.toDateString() === today.toDateString() ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
