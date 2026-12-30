import type { JSX, ReactNode } from "react";
import { ScrollView } from "react-native";
import { View } from "@tamagui/core";
import { Press, edge, isDesktop, useHover, useTokens } from "@mist-weaver-framework/ui";
import { Icon } from "./Icon";

/** How several things that ran at once are laid across a page. */
export type BandLook = "columns" | "tabs";

/**
 * Several sheets across one row of a page: beside each other, or one at a time under a row of tabs, with
 * the switch between the two. A run's concurrent sessions (`SessionBands`) and the answers of the models a
 * message was asked of (`chat/Answers.tsx`) are both laid out by this; what a tab says and what a sheet
 * holds is theirs. How it looks:
 *
 *   columns            side by side, equal, top-aligned, gap 12
 *   the switch         absolute, top −2 (or `switchTop`), right 0, a 1px --line box, radius 6, clipped, hidden until the
 *                      band is hovered (where nothing hovers, always there); its buttons padding 3 7 on --panel, --dim (on: --panel-2, --text),
 *                      the glyph 13
 *   the tabs           row, gap 2, 60 right, the sheet 4 under; a tab at most 220, 1px --line but the
 *                      bottom, radius 8 8 0 0, --bg, padding 4 12 (on: --panel)
 *   under a finger     (`fixed`) no switch; the tabs 38 tall, scrolling sideways, the sheet against them
 */
export function BandLayout({
  keys,
  look,
  onLook,
  shown,
  onShow,
  fixed = false,
  switchTop = -2,
  tab,
  sheet,
}: {
  keys: readonly string[];
  look: BandLook;
  onLook: (look: BandLook) => void;
  /** The tab chosen, by its place. */
  shown: number;
  onShow: (at: number) => void;
  /** A phone's: tabs, and nothing to switch to. */
  fixed?: boolean;
  /** Where the switch stands, for sheets with words at their top right that it would cover. */
  switchTop?: number;
  tab: (at: number, on: boolean) => ReactNode;
  /** A sheet; `tabbed`: under its tab, which has said whose it is. */
  sheet: (at: number, tabbed: boolean) => ReactNode;
}): JSX.Element {
  const t = useTokens();
  const [hovered, hover] = useHover();
  const at = Math.min(shown, keys.length - 1);
  const toggle = (which: BandLook, first: boolean): JSX.Element => (
    <Press
      onPress={() => onLook(which)}
      title={which === "columns" ? "Side by side" : "Tabbed"}
      {...({ "aria-pressed": look === which } as object)}
      flexDirection="row"
      alignItems="center"
      paddingVertical={3}
      paddingHorizontal={7}
      backgroundColor={t.v(look === which ? "panel-2" : "panel") as never}
      {...(first ? {} : (edge(t, { left: 0 }) as object))}
    >
      <Icon name={which} size={13} color={String(t.v(look === which ? "text" : "dim"))} />
    </Press>
  );
  const tabs = keys.map((key, i) => (
    <Press
      key={key}
      role="tab"
      onPress={() => onShow(i)}
      {...({ "aria-selected": i === at } as object)}
      flexGrow={0}
      flexShrink={fixed ? 0 : 1}
      minWidth={0}
      maxWidth={220}
      {...(fixed ? { height: 38, justifyContent: "center" } : { paddingVertical: 4 })}
      paddingHorizontal={12}
      borderTopLeftRadius={8}
      borderTopRightRadius={8}
      backgroundColor={t.v(i === at ? "panel" : "bg") as never}
      {...(edge(t, { top: 1, right: 1, left: 1 }) as object)}
    >
      {tab(i, i === at)}
    </Press>
  ));
  return (
    // Tabbed, the band's rows (the tabs, the sheet) are 4 apart.
    <View position="relative" flexDirection="column" width="100%" minWidth={0} {...(look === "tabs" && !fixed ? { gap: 4 } : {})} {...(hover as object)}>
      {fixed ? null : (
        <View position="absolute" top={switchTop} right={0} zIndex={1} flexDirection="row" borderWidth={1} borderStyle="solid" borderColor={t.v("line") as never} borderRadius={6} overflow="hidden" opacity={hovered || !isDesktop ? 1 : 0}>
          {toggle("columns", true)}
          {toggle("tabs", false)}
        </View>
      )}
      {look === "tabs" ? (
        <>
          {fixed ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 } as never} contentContainerStyle={{ flexDirection: "row", gap: 2 } as never}>
              {tabs}
            </ScrollView>
          ) : (
            <View role="tablist" flexDirection="row" gap={2} minWidth={0} paddingRight={60}>
              {tabs}
            </View>
          )}
          {sheet(at, true)}
        </>
      ) : (
        <View flexDirection="row" alignItems="flex-start" gap={12} minWidth={0}>
          {keys.map((key, i) => (
            <View key={key} flex={1} flexBasis={0} minWidth={0}>
              {sheet(i, false)}
            </View>
          ))}
        </View>
      )}
    </View>
  );
}
