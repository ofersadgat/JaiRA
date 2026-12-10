import { createContext, useContext, useRef, useState, type JSX, type ReactNode } from "react";
import { Linking, Platform, Text as NativeText } from "react-native";
import { View } from "@tamagui/core";
import { linkTargetOf, type LinkTarget } from "@jaira/ui/markdownParse";
import { fileEntryOf, webEntryOf, type LinkRoot, type PanelEntry } from "@jaira/ui/panelStack";
import { PLACES, type Place } from "@jaira/ui/splitModel";
import type { MenuItem } from "@jaira/ui/menuTypes";
import { moveEntry, placeEntry, useEntryPlaces, usePlacesHere } from "../../app/places";
import { usePhone } from "../../app/phone";
import { copyText } from "@mist-weaver-framework/ui";
import { contextMenuProps, useMenuPress, type MenuClick } from "@mist-weaver-framework/ui";
import { Txt, type FontSpec } from "@mist-weaver-framework/ui";
import { useTokens } from "@mist-weaver-framework/ui";
import { HoverFloatLayer, useHoverFloat } from "../floats/hoverFloat";
import { Float } from "../floats/Float";
import { ContextMenu, type MenuAt } from "../Menu";
import { PlaceButtons } from "../panel/PlaceButtons";
import { SpIcon } from "../panel/SidePanel";

/**
 * Links in markdown, opened in context (the person, 2026-12-09: "markdown links should work (they
 * should by default open in context, but should also have the same open in menu that exists
 * everywhere). http links should have an additional open in external browser button"):
 *
 *   a press           opens it in the side panel — a web page live (`web` entry, `WebPageView`), a file
 *                     read in the task's folder (`file` entry, `LinkedFileView`); a mail goes to the
 *                     system, as it always did. Ctrl/⌘-press, or a middle press, on a web link opens it
 *                     in the person's browser.
 *   hovered           a bar under it: what it opens (the address, the path) and the place buttons
 *                     (`PlaceButtons`: main view, split, side panel), and for a web page "open in your
 *                     browser"
 *   right-clicked     the same as a menu, and Copy link; held, on a phone
 *
 * A relative path is relative to {@link LinkRootContext}: the task whose conversation holds it (its
 * worktree, else its project), and inside a linked markdown file, that file's folder.
 */
export interface LinkContextValue extends LinkRoot {
  /** The folder a relative path starts in, relative to the root: a linked file's own folder. */
  base?: string | undefined;
}

export const LinkRootContext = createContext<LinkContextValue | null>(null);

/** Open an address in the person's browser: the window hands `_blank` to it (Electron, `setWindowOpenHandler`), a phone and Windows to the system. */
export function openExternal(url: string): void {
  if (Platform.OS === "web") window.open(url, "_blank", "noopener,noreferrer");
  else void Linking.openURL(url).catch(() => undefined);
}

/** `a/b/../c` as `a/c`; a path that climbs past its start keeps its `..` (the engine refuses it if it leaves the folder). */
function joined(base: string, path: string): string {
  if (base === "" || /^([a-z]:)?\//i.test(path)) return path;
  const out: string[] = [];
  for (const part of `${base}/${path}`.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === ".." && out.length > 0 && out[out.length - 1] !== "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}

/** The panel entry a link opens, or none (a mail). */
export function linkEntryOf(target: LinkTarget, root: LinkContextValue | null): PanelEntry | undefined {
  if (target.kind === "web") return webEntryOf(target.url);
  if (target.kind === "mail") return undefined;
  return fileEntryOf(joined(root?.base ?? "", target.path), { taskId: root?.taskId, project: root?.project }, target.line, target.column);
}

/** Where a link goes, as its bar and menu say it. */
function whereOf(target: LinkTarget): string {
  if (target.kind !== "file") return target.url;
  return `${target.path}${target.line !== undefined ? `:${target.line}` : ""}`;
}

const PLACE_WORDS: Record<Place, string> = { main: "Open in the main view", split: "Open in a split", panel: "Open in the side panel" };

/** The places a link may be opened in here: a phone's main view draws only a task or an artifact, so there it is the panel. */
function usePlacesFor(entry: PanelEntry | undefined): { offered: Place[]; lit: Place[]; phone: boolean } {
  const phone = usePhone();
  const here = usePlacesHere(phone);
  const lit = useEntryPlaces(entry?.key ?? "");
  const offered = phone ? (["panel"] as Place[]) : PLACES.filter((place) => place === "main" || here[place] || lit.includes(place));
  return { offered, lit, phone };
}

/** The menu a link's right-click (a phone's hold) opens: the same places as its bar, the browser, and Copy link. */
function linkMenuItems(target: LinkTarget, entry: PanelEntry | undefined, offered: readonly Place[], lit: readonly Place[], phone: boolean): MenuItem[] {
  const items: MenuItem[] = [];
  if (entry !== undefined) for (const place of offered) items.push({ label: PLACE_WORDS[place], onSelect: () => moveEntry(place, entry, lit, phone) });
  if (target.kind === "web") items.push({ label: "Open in your browser", onSelect: () => openExternal(target.url) });
  if (target.kind === "mail") items.push({ label: "Write the mail", onSelect: () => openExternal(target.url) });
  items.push({ label: "Copy link", separator: items.length > 0, onSelect: () => void copyText(target.kind === "file" ? target.href : target.url) });
  return items;
}

/**
 * A link in markdown (`Markdown.tsx`'s `a`), drawn as the text it is — --accent, underlined — and
 * opened as {@link LinkRootContext}'s comment says. `href` is the link's own, as markdown-it read it;
 * with no target in it (a scheme that is not allowed) it is drawn as its words alone.
 *
 *   the bar        under the link, 4 below: row, centred, gap 6, padding 3 3 3 9, --panel, 1px --line,
 *                  radius 8, --lift; the address in data 10.5/12 --dim, one line, at most 320 wide,
 *                  then the place buttons, then (a web page) ↗ "Open in your browser"
 */
export function MarkdownLink({ href, spec, extra, children }: { href: string | undefined; spec: FontSpec; extra: Record<string, unknown>; children: ReactNode }): JSX.Element {
  const t = useTokens();
  const root = useContext(LinkRootContext);
  const target = href === undefined ? undefined : linkTargetOf(href);
  const entry = target === undefined ? undefined : linkEntryOf(target, root);
  const { offered, lit, phone } = usePlacesFor(entry);
  const hover = useHoverFloat(220);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  // Where the pointer came onto the link: where the bar goes when the link cannot be measured (a
  // nested text on a phone or Windows has no box of its own to ask).
  const point = useRef<{ x: number; y: number } | null>(null);

  const open = (outside: boolean): void => {
    if (target === undefined) return;
    if (target.kind !== "file" && (outside || entry === undefined)) return openExternal(target.url);
    if (entry !== undefined) placeEntry("panel", entry, phone);
  };
  const showMenu = (x: number, y: number): void => {
    if (target === undefined) return;
    hover.close();
    setMenu({ x, y, items: linkMenuItems(target, entry, offered, lit, phone) });
  };
  const menuProps = useMenuPressFor(
    (e) => {
      const native = (e as { nativeEvent?: { ctrlKey?: boolean; metaKey?: boolean; button?: number } } | undefined)?.nativeEvent;
      (e as { preventDefault?: () => void } | undefined)?.preventDefault?.();
      open(native?.ctrlKey === true || native?.metaKey === true || native?.button === 1);
    },
    contextMenuProps((e: MenuClick) => {
      e.preventDefault();
      e.stopPropagation();
      showMenu(e.clientX, e.clientY);
    }),
  );
  const enter = hover.bind["onMouseEnter"] as ((e: unknown) => void) | undefined;
  const bind = {
    ...hover.bind,
    ...(enter !== undefined
      ? {
          onMouseEnter: (e: { nativeEvent?: { clientX?: number; clientY?: number; pageX?: number; pageY?: number } }) => {
            const n = e?.nativeEvent;
            point.current = { x: n?.clientX ?? n?.pageX ?? 0, y: n?.clientY ?? n?.pageY ?? 0 };
            enter(e);
          },
        }
      : {}),
  };
  // No target (a scheme that is not allowed): its words alone, after every hook has run.
  if (target === undefined) return <Txt spec={{ ...spec, color: "accent" }} {...extra}>{children}</Txt>;
  // What the link hears. On web on the `<a>` itself. Elsewhere on a React Native text inside the styled one:
  // Tamagui makes its own pointer events out of touches, which carry no button (a right-click was a press),
  // and the RN text hears the native pointer and hover events, which a text inside a paragraph now gets on
  // Windows too (the react-native and react-native-windows patches).
  const hears: Record<string, unknown> = {
    ...menuProps,
    ...bind,
    ...(phone ? { onLongPress: (e: { nativeEvent: { pageX: number; pageY: number } }) => showMenu(e.nativeEvent.pageX, e.nativeEvent.pageY) } : {}),
  };
  const web = Platform.OS === "web";
  const anchor = hover.rect ?? (point.current !== null ? { left: point.current.x, right: point.current.x, top: point.current.y - 8, bottom: point.current.y + 8 } : null);

  return (
    <>
      <Txt
        // A text inside a paragraph has no box of its own to measure on native: the bar goes where the pointer came on.
        {...(Platform.OS === "web" ? { ref: hover.anchor } : {})}
        spec={{ ...spec, color: "accent" }}
        {...extra}
        textDecorationLine="underline"
        // On web still a real `<a>`: reached by Tab, opened by Enter, under a pointing hand, its address
        // in the status line — its default (a new window) cancelled by the press, which opens it here.
        {...(web ? { render: "a", href: target.kind === "file" ? target.href : target.url, rel: "noreferrer noopener", ...hears } : {})}
      >
        {web ? children : <NativeText {...hears}>{children}</NativeText>}
      </Txt>
      {hover.open && hover.hovers && anchor !== null && menu === null ? (
        <HoverFloatLayer hover={hover}>
          <Float
            anchor={anchor}
            side="below"
            align="start"
            offset={4}
            flexDirection="row"
            alignItems="center"
            gap={6}
            paddingVertical={3}
            paddingRight={3}
            paddingLeft={9}
            backgroundColor={t.v("panel") as never}
            borderRadius={8}
            {...({ boxShadow: t.v("lift") } as object)}
            borderWidth={1}
            borderStyle="solid"
            borderColor={t.v("line") as never}
            {...hover.cardBind}
          >
            <View flexShrink={1} maxWidth={320}>
              <Txt spec={{ voice: "data", scale: 10.5 / 12, color: "dim" }} numberOfLines={1}>
                {whereOf(target)}
              </Txt>
            </View>
            {entry !== undefined ? <PlaceButtons offered={offered} lit={lit} onPlace={(place) => (hover.close(), moveEntry(place, entry, lit, phone))} /> : null}
            {target.kind === "web" ? <SpIcon icon="external" label="Open in your browser" onPress={() => (hover.close(), openExternal(target.url))} /> : null}
          </Float>
        </HoverFloatLayer>
      ) : null}
      {menu !== null ? <ContextMenu anchor={menu} onClose={() => setMenu(null)} /> : null}
    </>
  );
}

/** `useMenuPress`, named for what it is here: a link's press, and its right-click (a right-button release on Windows). */
function useMenuPressFor(onPress: (e: unknown) => void, menu: Record<string, unknown>): Record<string, unknown> {
  return useMenuPress(onPress, menu);
}
