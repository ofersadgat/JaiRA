import type { JSX } from "react";
import { View } from "@tamagui/core";
import { Txt, edge, useTokens } from "@mist-weaver-framework/ui";
import { colorOf } from "./Sidebar";
import { useProjectIcon } from "./ProjectIcon";
import { ProjectIconPlate } from "@mist-weaver-framework/projects/ui";

/**
 * A project's chip: its name on its hue, with its icon before it — or, for a project without one (and
 * for a chip not told which workspace it names), the hue as a dot.
 */
export function ProjectChip({ label, hue, project }: { label: string; hue: string; project?: string | undefined }): JSX.Element {
  const t = useTokens();
  const color = colorOf(t, hue);
  const icon = useProjectIcon(project);
  return (
    <View
      flexDirection="row"
      alignItems="center"
      gap={4}
      flexShrink={0}
      paddingLeft={icon !== undefined ? 3 : 6}
      paddingRight={6}
      borderRadius={999}
      backgroundColor={t.mix(color, 16, "transparent") as never}
      {...(edge(t, { top: 1, right: 1, bottom: 1, left: 1 }) as object)}
    >
      {icon !== undefined ? <ProjectIconPlate icon={icon} size={12} radius={3} /> : <View width={5} height={5} borderRadius={999} flexShrink={0} backgroundColor={color as never} />}
      <Txt spec={{ voice: "data", scale: 1, color: "dim", lineHeight: { px: 15 } }} {...({ fontSize: t.scaled("size-app", 10 / 12.5) } as object)} whiteSpace="nowrap">
        {label}
      </Txt>
    </View>
  );
}
