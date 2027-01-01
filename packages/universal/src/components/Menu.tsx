import type { JSX, ReactNode } from "react";
import { Platform } from "react-native";
import type { MenuItem } from "@jaira/ui/crumbModel";
import { View } from "@tamagui/core";
import { useCanHover } from "@mist-weaver-framework/ui";
import { Press, Txt, edge, useHover } from "@mist-weaver-framework/ui";
import { useTokens } from "@mist-weaver-framework/ui";
import { Float, pointRect } from "./floats/Float";
import { MenuLayer } from "@mist-weaver-framework/ui";

/**
 * A context menu: a flat list of items at a point (one level, no submenus), over everything, gone on any
 * press outside it (or Back, or Escape) — see `MenuLayer`. How it looks:
 *
 *   the menu           column, padding 5 0, --panel, 1px --line, radius 8, --lift; 232 wide (MENU_WIDTH)
 *   an item            row, gap 8, padding 5 12, app voice at 12.5/12.5, --text, one line; hovered:
 *                      --accent ground, --panel ink (note and mark too)
 *   "you are here"     weight 600, a "•" in --accent in the gutter (6 wide, -12 left)
 *   after a separator  a --line above, 4 above that, padding-top 8
 *   an item's note     --dim, app voice at 11/12.5, at most 45%
 *   disabled / danger  --dim / --bad (hovered: --bad ground), and still --bad when disabled
 *   a control's row    its own (`MenuLine`), padding 1 0; after a separator as an item is, padding-top 5
 *   the title          padding 5 12 4, data voice at 9.5/12, 0.09em, uppercase, --dim (`MenuAt.title`)
 *   an item's action   a small --accent button at the row's right, in place of the note, while the row
 *                      is under the pointer (always where nothing hovers): app 11.5/12.5 600, --panel
 *                      ink, padding 2 9, radius 6 — pressing it does the action, not the row
 *
 * Placement is `Float`'s below-start with no gap (`floats/Float.tsx`): kept inside the window, opening
 * upward from the point when there is more room above.
 */
export const MENU_WIDTH = 232;

/** An item, or a control of its own on the row (`ZoomRow`): pressing it leaves the menu open. */
export type MenuLine = MenuItem | { control: ReactNode; label: string; separator?: boolean };

export interface MenuAt {
  x: number;
  y: number;
  items: readonly MenuLine[];
  /** A dim caption above the items, for a menu that answers a question rather than offering verbs. */
  title?: string;
}

export function ContextMenu({ anchor, onClose }: { anchor: MenuAt; onClose: () => void }): JSX.Element {
  const t = useTokens();
  return (
    <MenuLayer onClose={onClose}>
      <Float
        anchor={pointRect(anchor.x, anchor.y)}
        side="below"
        align="start"
        offset={0}
        width={MENU_WIDTH}
        flexDirection="column"
        paddingVertical={5}
        backgroundColor={t.v("panel") as never}
        borderRadius={8}
        {...(edge(t, { top: 1, right: 1, bottom: 1, left: 1 }) as object)}
        {...({ boxShadow: t.v("lift") } as object)}
        role="menu"
      >
        {anchor.title !== undefined ? (
          <Txt spec={{ voice: "data", scale: 9.5 / 12, ls: 0.09, upper: true, color: "dim" }} paddingTop={5} paddingHorizontal={12} paddingBottom={4}>
            {anchor.title}
          </Txt>
        ) : null}
        {anchor.items.map((item, i) => "control" in item ? (
          <View key={`${item.label}-${i}`} paddingVertical={1} {...(item.separator === true ? { marginTop: 4, paddingTop: 5, ...edge(t, { top: 1 }) } : {})}>
            {item.control}
          </View>
        ) : (
          <MenuRow key={`${item.label}-${i}`} item={item} onClose={onClose}>
          <Press
            onPress={() => {
              onClose();
              item.onSelect();
            }}
            disabled={item.disabled === true}
            label={item.label}
            // `<button role="menuitem">` on web (a phone's are its own buttons).
            {...((Platform.OS === "web" ? { role: "menuitem" } : {}) as object)}
            flexDirection="row"
            alignItems="baseline"
            gap={8}
            paddingVertical={5}
            paddingHorizontal={12}
            {...(item.separator === true ? { marginTop: 4, paddingTop: 8, ...edge(t, { top: 1 }) } : {})}
            box={({ hovered }) => ({ backgroundColor: hovered && item.disabled !== true ? t.v(item.danger === true ? "bad" : "accent") : "transparent" })}
          >
            {({ hovered }) => {
              const lit = hovered && item.disabled !== true;
              // Danger outranks disabled: a disabled danger item stays --bad.
              const ink = lit ? "panel" : item.danger === true ? "bad" : item.disabled === true ? "dim" : "text";
              return (
                <>
                  {item.checked === true ? (
                    <Txt spec={{ voice: "app", scale: 1, color: lit ? "panel" : "accent" }} width={6} marginLeft={-12} flexShrink={0}>
                      •
                    </Txt>
                  ) : null}
                  <Txt spec={{ voice: "app", scale: 1, color: ink, weight: item.checked === true ? 600 : 400 }} ellip flexGrow={1} flexShrink={1} minWidth={0}>
                    {item.label}
                  </Txt>
                  {item.note !== undefined ? (
                    <Txt spec={{ voice: "app", scale: 11 / 12.5, color: lit ? "panel" : "dim", weight: item.checked === true ? 600 : 400 }} ellip flexShrink={0} maxWidth="45%">
                      {item.note}
                    </Txt>
                  ) : null}
                </>
              );
            }}
          </Press>
          </MenuRow>
        ))}
      </Float>
    </MenuLayer>
  );
}

/** An item, with its action's button over its right end while it is under the pointer. */
function MenuRow({ item, onClose, children }: { item: MenuItem; onClose: () => void; children: JSX.Element }): JSX.Element {
  const t = useTokens();
  const [hovered, hover] = useHover();
  const canHover = useCanHover();
  if (item.action === undefined) return children;
  const action = item.action;
  return (
    <View position="relative" {...(hover as object)}>
      {children}
      {hovered || !canHover ? (
        <View position="absolute" right={8} top={0} bottom={0} justifyContent="center">
          <Press
            onPress={() => {
              onClose();
              action.onSelect();
            }}
            label={`${action.label} — ${item.label}`}
            paddingVertical={2}
            paddingHorizontal={9}
            borderRadius={6}
            fill={false}
            box={({ hovered: over }) => ({ backgroundColor: t.v(over ? "fill-accent-hover" : "fill-accent") })}
          >
            <Txt spec={{ voice: "app", scale: 11.5 / 12.5, weight: 600, color: "on-accent" }}>{action.label}</Txt>
          </Press>
        </View>
      ) : null}
    </View>
  );
}
