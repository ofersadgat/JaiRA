import { useState, type JSX } from "react";
import { useWindowDimensions } from "react-native";
import { View } from "@tamagui/core";
import type { MachineFace } from "@jaira/ui/environmentModel";
import type { FloatRect } from "@jaira/ui/floatPlace";
import type { StartChoice, StartNow as StartNowOffer } from "@jaira/ui/placementSummary";
import { Press, Txt, edge } from "@mist-weaver-framework/ui";
import { useTokens } from "@mist-weaver-framework/ui";
import { MachineIcon } from "../MachineIcon";
import { MenuLayer } from "@mist-weaver-framework/ui";
import { Float } from "../floats/Float";
import { Icon } from "../panel/Icon";
import { useAnchorRect } from "./ComposerCards";

/**
 * "Start in …", for a conversation that waits for a workspace (2026-12-03, the person: "there should be
 * a button / way to choose to force placement even if a workspace isnt free", then "1 + 3 with the same
 * split button behavior in both places"): drawn in the summary's Waiting for workspaces phase (`head`) and
 * in the pill under the waiting message (`pill`), the same in both. Its main part starts the conversation
 * now in the suggested workspace (`startNowOf`), beside whatever holds it; its ▾ opens every workspace
 * that refused it, with why, to start in another — one nothing could start in is listed, dimmed. How it
 * looks:
 *
 *   head            22 tall, radius 6, 1px --warn 45% into --line, --warn 11%; the main part padding 0 8,
 *                   a play 11 and "Start in <folder>" app 600 11.5/12.5 --warn; the ▾ padding 0 5 behind a
 *                   1px --warn 40% rule; each part --warn 22% hovered or open
 *   pill            the pill's own segment: 1px --warn 35% rule before it, padding 0 6, the same words
 *                   app 600 11/12.5, ▾ 10
 *   the menu        under the button, its end edges lined up, 6 apart; 400 wide (the window less 32 at
 *                   most); padding 4; 1px --line, radius 10, --panel, --lift
 *     its head      a caption, data 9.5/12 uppercase --dim, padding 6 8 3: "Start now in…"
 *     a row         padding 5 8, radius 7, gap 8, --fill-ghost-hover hovered: the machine's icon 14, the
 *                   workspace app 12/12.5, "suggested" (app 600 10/12.5 --accent on --accent 14%) on the
 *                   first, why it is held at the end app 11/12.5 --warn; one nothing could start in at .5,
 *                   its why --bad, not pressable
 *     its foot      a --line over it, app 11/12.5 --dim, padding 5 8: what starting anyway means
 */
export function StartNow({ offer, onStart, faces, variant }: { offer: StartNowOffer; /** Start it now in this workspace, by its project key. */ onStart: (project: string) => void; faces?: Readonly<Record<string, MachineFace>> | undefined; variant: "head" | "pill" }): JSX.Element {
  const t = useTokens();
  const [ref, measure] = useAnchorRect();
  const [menu, setMenu] = useState<FloatRect | null>(null);
  const head = variant === "head";
  const { suggested } = offer;
  const hot = (on: boolean): string => (on ? (t.mix(t.v("warn"), 22, "transparent") as string) : head ? (t.mix(t.v("warn"), 11, "transparent") as string) : "transparent");
  const words = { voice: "app" as const, scale: (head ? 11.5 : 11) / 12.5, weight: 600, color: "warn", lineHeight: 1 };
  const start = (c: StartChoice): void => {
    setMenu(null);
    onStart(c.project);
  };
  return (
    <View ref={ref as never} flexDirection="row" alignItems="stretch" flexShrink={0} {...(head ? { height: 22, borderRadius: 6, borderWidth: 1, borderStyle: "solid", borderColor: t.mix(t.v("warn"), 45, t.v("line")) as never, overflow: "hidden" } : { alignSelf: "stretch", marginLeft: 6, ...(edge(t, { left: 1 }, t.mix(t.v("warn"), 35, "transparent")) as object) })}>
      <Press
        testID="start-now"
        onPress={() => start(suggested)}
        title={`Start now in ${suggested.name}${suggested.words !== undefined ? `, ${suggested.words}` : ""}`}
        label={`Start now in ${suggested.name}`}
        flexDirection="row"
        alignItems="center"
        gap={4}
        paddingHorizontal={head ? 8 : 6}
        paddingVertical={head ? 0 : 1}
        box={({ hovered }) => ({ backgroundColor: hot(hovered) })}
      >
        <Icon name="play" size={head ? 11 : 10} color={String(t.v("warn"))} />
        <Txt spec={words} numberOfLines={1}>{`Start in ${suggested.folder}`}</Txt>
      </Press>
      <Press
        testID="start-now-more"
        onPress={() => (menu !== null ? setMenu(null) : measure(setMenu))}
        title="Start now in another workspace"
        label="Start now in another workspace"
        {...({ "aria-expanded": menu !== null, "aria-haspopup": "menu" } as object)}
        flexDirection="row"
        alignItems="center"
        paddingHorizontal={head ? 5 : 4}
        paddingVertical={head ? 0 : 1}
        {...(edge(t, { left: 1 }, t.mix(t.v("warn"), 40, "transparent")) as object)}
        box={({ hovered }) => ({ backgroundColor: hot(hovered || menu !== null) })}
      >
        <Icon name="chevron" size={head ? 11 : 10} color={String(t.v("warn"))} />
      </Press>
      {menu !== null ? <StartMenu anchor={menu} offer={offer} faces={faces} onStart={start} onClose={() => setMenu(null)} /> : null}
    </View>
  );
}

function StartMenu({ anchor, offer, faces, onStart, onClose }: { anchor: FloatRect; offer: StartNowOffer; faces: Readonly<Record<string, MachineFace>> | undefined; onStart: (c: StartChoice) => void; onClose: () => void }): JSX.Element {
  const t = useTokens();
  const win = useWindowDimensions();
  const blocked = offer.choices.filter((c) => c.held === undefined);
  return (
    <MenuLayer onClose={onClose}>
      <Float
        anchor={anchor}
        side="below"
        align="end"
        offset={6}
        width={Math.min(400, win.width - 32)}
        padding={4}
        borderWidth={1}
        borderStyle="solid"
        borderColor={t.v("line") as never}
        borderRadius={10}
        backgroundColor={t.v("panel") as never}
        {...({ boxShadow: String(t.v("lift")), role: "menu", "aria-label": "Start now in" } as object)}
      >
        <Txt spec={{ voice: "data", scale: 9.5 / 12, color: "dim", tracking: 0.09 }} paddingTop={6} paddingHorizontal={8} paddingBottom={3} {...({ textTransform: "uppercase" } as object)}>
          Start now in…
        </Txt>
        {offer.choices.map((c, i) => {
          const can = c.held !== undefined;
          const face = faces?.[c.machineId];
          return (
            <Press
              key={c.project}
              onPress={() => can && onStart(c)}
              disabled={!can}
              {...(can ? { title: `Start now in ${c.name}, ${c.words ?? ""}` } : { title: `Nothing can start in ${c.name} now: ${c.why}` })}
              {...({ role: "menuitem" } as object)}
              flexDirection="row"
              alignItems="center"
              gap={8}
              minHeight={28}
              paddingVertical={5}
              paddingHorizontal={8}
              borderRadius={7}
              opacity={can ? 1 : 0.5}
              box={({ hovered }) => ({ backgroundColor: can && hovered ? t.v("fill-ghost-hover") : "transparent" })}
            >
              <View width={14} flexShrink={0} alignItems="center">
                {face !== undefined ? <MachineIcon face={{ shape: face.shape, ...(face.mark !== undefined ? { mark: face.mark } : {}) }} size={14} color={String(t.v("dim"))} /> : <Icon name="folder" size={14} color={String(t.v("dim"))} />}
              </View>
              <Txt spec={{ voice: "app", scale: 12 / 12.5, color: "text" }} numberOfLines={1} flexShrink={1} minWidth={0}>
                {c.name}
              </Txt>
              {i === 0 && can ? (
                <View flexShrink={0} paddingHorizontal={5} borderRadius={4} backgroundColor={t.mix(t.v("accent"), 14, "transparent") as never}>
                  <Txt spec={{ voice: "app", scale: 10 / 12.5, weight: 600, color: "accent" }}>suggested</Txt>
                </View>
              ) : null}
              <View flex={1} minWidth={8} />
              <Txt spec={{ voice: "app", scale: 11 / 12.5, color: can ? "warn" : "bad" }} numberOfLines={1} flexShrink={0}>
                {c.why}
              </Txt>
            </Press>
          );
        })}
        <View {...(edge(t, { top: 1 }) as object)} marginTop={4} paddingTop={5} paddingHorizontal={8} paddingBottom={4}>
          <Txt spec={{ voice: "app", scale: 11 / 12.5, color: "dim", lineHeight: 1.4 }}>
            {`It starts at once, beside whatever holds that workspace.${blocked.length > 0 ? ` Nothing can start in ${blocked.length === 1 ? blocked[0]!.name : `${blocked.length} of them`} now.` : ""}`}
          </Txt>
        </View>
      </Float>
    </MenuLayer>
  );
}
