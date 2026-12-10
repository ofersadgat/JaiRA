import { useEffect, useMemo, useState, type JSX } from "react";
import type { LayoutChangeEvent } from "react-native";
import { View } from "@tamagui/core";
import { mediaKindOf } from "@jaira/shared/browser";
import { invoke } from "@jaira/ui/store";
import { shownSetOf, type ShownSet } from "@jaira/ui/panelStack";
import { shownMimeOf, type PublishedRef, type ShownFiles } from "@jaira/ui/transcriptRows";
import type { ArtifactSurface } from "@jaira/ui/transcriptViewTypes";
import { useValuePanel } from "@jaira/ui/valuePanel";
import { PLACES } from "@jaira/ui/splitModel";
import { usePhone } from "../../app/phone";
import { pressPlace, pressSetPlace, surfaceOf, useLitPlaces, usePlacesHere, useSetPlaces } from "../../app/places";
import { useCanHover } from "@mist-weaver-framework/ui";
import { Press, Txt, useHover } from "@mist-weaver-framework/ui";
import { useTokens } from "@mist-weaver-framework/ui";
import { Picture } from "@mist-weaver-framework/ui";
import { PlaceButtons } from "./PlaceButtons";
import { PublishedView } from "./PublishedView";

/**
 * What one `show_artifact` call showed the person (2026-11-13), under its call:
 *
 *   the caption     the call's line over all of it, app 13.5, --text, padding 2 2 6; several shown
 *                   together, the set's three place buttons at its right (`SetPlaces`, the person,
 *                   2026-11-27): the whole set to the main view, a split or the side panel, opened on the
 *                   item it was showing with the others beside it, lit where it stands
 *   a gallery       several pictures in one call: tiles in rows of three (two under 640 wide, one under
 *                   380), gap 10; a tile is the picture in a --panel-2 frame 170 tall, radius 6, 1px
 *                   --line, its name and version under it (data 11.5, --dim), then its caption; pressing
 *                   it opens that picture in the side panel on the path conversation › the call's
 *                   pictures › it (`panelStack.ts`' `openInSet`), where ← and → step to the others.
 *                   Its own place buttons over its top right, 6 in: that picture alone to a place —
 *                   drawn while the tile is hovered or the picture is open somewhere (that place lit),
 *                   and always where nothing hovers
 *   otherwise       one card per file (`PublishedView`), stacked, gap 10, each under its own caption;
 *                   several are a set too, of any kind: a card's "Open in the side panel" opens it on
 *                   the path conversation › the set › it, as a tile does
 *   refused         one line per file that could not be shown, after the rest: ✕ and why, --bad
 *
 * A call that showed nothing failed, and its line already says why: it never reaches here.
 */
export function ShownFilesView({ shown, artifacts }: { shown: ShownFiles; artifacts?: ArtifactSurface | undefined }): JSX.Element {
  const gallery = shown.items.length > 1 && shown.items.every(isPicture);
  // Several shown together are a set, whatever they are: each opens in the side panel with the others beside it.
  const set = useMemo(
    () => (shown.items.length > 1 ? shownSetOf(shown.items, { caption: shown.caption, project: artifacts?.project, noun: setNounOf(shown.items) }) : undefined),
    [shown.items, shown.caption, artifacts?.project],
  );
  return (
    <View gap={6} minWidth={0}>
      {set !== undefined ? (
        <View flexDirection="row" alignItems="center" gap={8} minWidth={0}>
          <Txt spec={{ voice: "app", scale: 13.5 / 12.5 }} paddingTop={2} paddingHorizontal={2} flex={1} minWidth={0}>
            {shown.caption ?? ""}
          </Txt>
          <SetPlaces set={set} />
        </View>
      ) : shown.caption !== undefined ? (
        <Txt spec={{ voice: "app", scale: 13.5 / 12.5 }} paddingTop={2} paddingHorizontal={2}>
          {shown.caption}
        </Txt>
      ) : null}
      {gallery ? (
        <Gallery items={shown.items} set={set!} artifacts={artifacts} />
      ) : (
        <View gap={10} minWidth={0}>
          {shown.items.map((item, i) => (
            <View key={item.url} gap={2} minWidth={0}>
              {item.caption !== undefined ? (
                <Txt spec={{ voice: "app", scale: 13 / 12.5 }} paddingHorizontal={2}>
                  {item.caption}
                </Txt>
              ) : null}
              {/* Keyed by version: the card holds the version it shows, read once from what it is handed. */}
              <PublishedView key={`${item.id}@${String(item.version)}`} published={item} artifacts={artifacts} follows={item.version} within={set === undefined ? undefined : { set, index: i }} />
            </View>
          ))}
        </View>
      )}
      {shown.refused.map((refused, i) => (
        <View key={`${refused.source}-${i}`} flexDirection="row" gap={6} alignItems="baseline" paddingHorizontal={2} minWidth={0}>
          <Txt spec={{ voice: "app", scale: 12 / 12.5, color: "bad", weight: 700 }} flexShrink={0}>
            ✕
          </Txt>
          <Txt spec={{ voice: "app", scale: 12 / 12.5, color: "dim" }} flexShrink={1}>
            {refused.why}
          </Txt>
        </View>
      ))}
    </View>
  );
}

/** A shown file whose type is a picture, read off its source's name — the gallery's test, before any file is read. */
export const isPicture = (item: PublishedRef): boolean => item.kind === "file" && mediaKindOf(shownMimeOf(item.entry, undefined)) === "image";

/** What every item of a set is, for its crumb: pictures, pages, documents, designs, files; else none (`artifacts`). */
export function setNounOf(items: readonly PublishedRef[]): string | undefined {
  if (items.every(isPicture)) return "pictures";
  const kinds = new Set(items.map((item) => item.kind));
  if (kinds.size !== 1) return undefined;
  return ({ page: "pages", markdown: "documents", canvas: "designs", file: "files" } as const)[items[0]!.kind];
}

function Gallery({ items, set, artifacts }: { items: PublishedRef[]; set: ShownSet; artifacts?: ArtifactSurface | undefined }): JSX.Element {
  const [width, setWidth] = useState(0);
  const columns = width >= 640 ? 3 : width >= 380 ? 2 : 1;
  const gap = 10;
  const tile = width === 0 ? 0 : Math.floor((width - gap * (columns - 1)) / columns);
  return (
    <View flexDirection="row" flexWrap="wrap" gap={gap} minWidth={0} onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}>
      {tile > 0 ? items.map((item, i) => <Tile key={item.url} item={item} width={tile} artifacts={artifacts} set={set} index={i} />) : null}
    </View>
  );
}

/**
 * A shown picture's `data:` URI, read from the artifact store: what a tile, a tab's rail or a thumbnail
 * draws. `null` until it is read, and for a file that is not there.
 */
export function useShownSrc(item: PublishedRef, project: string | undefined, taskId: string = item.taskId): string | null {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void invoke("artifact:files", { taskId, artifact: item.id, version: item.version, ...(project !== undefined ? { project } : {}) })
      .then((read) => live && setSrc(read.files[item.entry] ?? null))
      .catch(() => live && setSrc(null));
    return () => {
      live = false;
    };
  }, [taskId, item.id, item.version, item.entry, project]);
  return src;
}

/**
 * The set's own place buttons (the person, 2026-11-27), at the right of the caption's line: the whole set
 * to the main view, a split or the side panel, lit where it stands (`useSetPlaces`), a press moving it
 * there (`pressSetPlace`) on the item it was showing, the others beside it.
 */
function SetPlaces({ set }: { set: ShownSet }): JSX.Element {
  const phone = usePhone();
  const here = usePlacesHere(phone);
  const lit = useSetPlaces(set.key);
  const offered = PLACES.filter((place) => place === "main" || here[place] || lit.includes(place));
  return <PlaceButtons offered={offered} lit={lit} onPlace={(place) => pressSetPlace(place, lit, set, phone)} />;
}

function Tile({ item, width, artifacts, set, index }: { item: PublishedRef; width: number; artifacts?: ArtifactSurface | undefined; set: ShownSet; index: number }): JSX.Element {
  const t = useTokens();
  const panel = useValuePanel();
  const phone = usePhone();
  const here = usePlacesHere(phone);
  const canHover = useCanHover();
  const [hovered, hover] = useHover();
  const lit = useLitPlaces({ id: item.id, version: item.version, follows: item.version });
  const project = artifacts?.project !== undefined ? { project: artifacts.project } : {};
  const src = useShownSrc(item, artifacts?.project, artifacts?.taskId ?? item.taskId);
  const name = item.title ?? item.entry;
  const offered = PLACES.filter((place) => place === "main" || here[place] || lit.includes(place));
  // The picture's own place buttons (the person, 2026-11-27): over its top right while it is hovered or
  // open somewhere (that place lit), and always where nothing hovers (a phone).
  const places =
    hovered || lit.length > 0 || !canHover ? (
      <View position="absolute" top={6} right={6}>
        <PlaceButtons offered={offered} lit={lit} onPlace={(place) => pressPlace(place, lit, item, artifacts ?? surfaceOf(item.taskId, undefined), phone, item.version, { set, index })} />
      </View>
    ) : null;
  return (
    <View width={width} gap={5} minWidth={0}>
      <View position="relative" {...(hover as object)}>
      <Press
        onPress={() => (panel?.openInSet !== undefined ? panel.openInSet(set, index) : panel?.open({ title: name, published: { ref: item, ...project } }))}
        title={`Open ${name} in the side panel, with the others beside it`}
        height={170}
        borderRadius={6}
        borderWidth={1}
        borderStyle="solid"
        borderColor={t.v("line") as never}
        backgroundColor={t.v("panel-2") as never}
        overflow="hidden"
        justifyContent="center"
      >
        {/* Stretched, not centred: the picture measures the width it is given, and a centred box gives it none. */}
        {src !== null ? <Picture src={src} alt={name} maxHeight={168} box={{ alignSelf: "center" }} /> : null}
      </Press>
      {/* Over the picture, not in its press: a button inside a button is no button at all. */}
      {places}
      </View>
      <Txt spec={{ voice: "data", scale: 11.5 / 12.5, color: "dim" }} numberOfLines={1}>
        {name} · v{item.version}
      </Txt>
      {item.caption !== undefined ? (
        <Txt spec={{ voice: "app", scale: 12.5 / 12.5 }} numberOfLines={3}>
          {item.caption}
        </Txt>
      ) : null}
    </View>
  );
}
