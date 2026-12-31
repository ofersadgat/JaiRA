import type { JSX } from "react";
import { Text, View, isWeb } from "@tamagui/core";
import type { PillSlotProps } from "@jaira/ui/pillModel";
import { tip } from "@mist-weaver-framework/ui";
import { faceOf } from "@mist-weaver-framework/ui";
import { useTokens } from "@mist-weaver-framework/ui";
import { glyphFace } from "@mist-weaver-framework/ui";

/**
 * A status pill (SHELL.md §4): a glyph, then a count or a word. An ACTIVE pill (running, waiting) states
 * a live fact and is FILLED with a tint of its own colour; a STATUS pill (error, warning, success) is an
 * unseen count and is FLAT — fill is the second channel, so hue is never the only one. Which pill a
 * status is, and how many fit, is `pillModel.ts`'s. How it looks:
 *
 *   the pill       inline-flex, centred, gap 3, padding 1 6 1 5, radius 999, line-height 15px,
 *                  nowrap, flex none, data voice at 0.8 × --size-data, 600, tabular digits
 *   its glyph      0.78 × --size-data, line-height 1
 *   its colour     by kind: accent | warn | bad | warn | ok (`INK`)
 *   active         ground: its colour at 15% over transparent (running, waiting)
 *   status         no ground, padding 3 either side
 *
 * The two text runs are separate `Text`s because React Native has no text outside a `Text`; on web an
 * inline-flex makes each run its own flex item anyway, so the geometry is the same.
 */
const INK: Record<PillSlotProps["kind"], string> = {
  running: "accent",
  waiting: "warn",
  error: "bad",
  warning: "warn",
  success: "ok",
};

const GLYPH: Record<PillSlotProps["kind"], string> = {
  running: "▶",
  waiting: "⏸",
  error: "⛔",
  warning: "⚠",
  success: "✓",
};

export function Pill({ kind, n, word, title }: PillSlotProps): JSX.Element {
  const t = useTokens();
  const active = kind === "running" || kind === "waiting";
  const ink = t.v(INK[kind]);
  const run = {
    fontWeight: "600",
    ...faceOf(t, "data", 600, t.scaled("size-data", 0.8)),
    fontSize: t.scaled("size-data", 0.8),
    lineHeight: "15px",
    color: ink,
    ...(isWeb ? { whiteSpace: "nowrap", fontVariant: "tabular-nums" } : { fontVariant: ["tabular-nums"] }),
  } as object; // web values are CSS strings (`var(--x)`, `calc(…)`) that Tamagui's native-shaped types do not admit
  return (
    <View
      render="span"
      {...(tip(title) as object)}
      display={isWeb ? ("inline-flex" as "flex") : "flex"}
      flexDirection="row"
      alignItems="center"
      gap={3}
      paddingTop={1}
      paddingBottom={1}
      paddingLeft={active ? 5 : 3}
      paddingRight={active ? 6 : 3}
      borderRadius={999}
      flexGrow={0}
      flexShrink={0}
      backgroundColor={(active ? t.tint(INK[kind], 15) : "transparent") as never}
    >
      <Text render="span" {...run} {...({ fontSize: t.scaled("size-data", 0.78), lineHeight: isWeb ? "1" : `${Number(t.scaled("size-data", 0.78))}px`, ...glyphFace(GLYPH[kind]) } as object)}>
        {GLYPH[kind]}
      </Text>
      {word !== undefined ? (
        <Text render="span" {...run}>
          {word}
        </Text>
      ) : null}
      {n !== undefined ? (
        <Text render="span" {...run}>
          {n}
        </Text>
      ) : null}
    </View>
  );
}
