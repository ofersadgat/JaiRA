import type { JSX } from "react";
import { View } from "@tamagui/core";
import { Txt, edge, useTokens } from "@mist-weaver-framework/ui";
import { colorOf } from "./Sidebar";

/** A project's chip: its name on its hue, with the hue as a dot before it. */
export function ProjectChip({ label, hue }: { label: string; hue: string }): JSX.Element {
  const t = useTokens();
  const color = colorOf(t, hue);
  return (
    <View
      flexDirection="row"
      alignItems="center"
      gap={4}
      flexShrink={0}
      paddingHorizontal={6}
      borderRadius={999}
      backgroundColor={t.mix(color, 16, "transparent") as never}
      {...(edge(t, { top: 1, right: 1, bottom: 1, left: 1 }) as object)}
    >
      <View width={5} height={5} borderRadius={999} flexShrink={0} backgroundColor={color as never} />
      <Txt spec={{ voice: "data", scale: 1, color: "dim", lineHeight: { px: 15 } }} {...({ fontSize: t.scaled("size-app", 10 / 12.5) } as object)} whiteSpace="nowrap">
        {label}
      </Txt>
    </View>
  );
}
