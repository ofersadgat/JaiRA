import type { JSX } from "react";
import { steadyMemo } from "../../steady";
import NativeSvg, { Circle, Path } from "react-native-svg";
import { View } from "@tamagui/core";

/**
 * One shape of a drawing: a path, a circle or a line, with its own paint where it differs. `filter` is a
 * CSS filter on the shape (the rail's lane lit under the pointer, `Rail.tsx`) — web only: a phone has no
 * pointer to light a lane with.
 */
export type Shape =
  | { kind: "path"; d: string; fill?: string; stroke?: string; strokeWidth?: number; opacity?: number; dash?: string; linecap?: "round" | "butt" | "square"; nonScaling?: boolean; filter?: string }
  | { kind: "circle"; cx: number; cy: number; r: number; fill?: string; stroke?: string; strokeWidth?: number; opacity?: number; filter?: string };

export interface SvgProps {
  width: number;
  height: number;
  viewBox?: string;
  /** `currentColor`: the stroke, and a fill that says `currentColor`. */
  color?: string;
  fill?: string;
  strokeWidth?: number;
  linecap?: "round" | "butt" | "square";
  /** `round` (the icons) or the SVG default `miter` (the rail's curves say nothing, so they get it). */
  linejoin?: "round" | "miter";
  shapes: readonly Shape[];
  /** Box props for where the drawing stands (margins, alignment). */
  box?: Record<string, unknown>;
}

/**
 * A line drawing — the icons (`Icon.tsx`), the rail's caps and curves (`Rail.tsx`). On web it is the
 * `<svg>` itself (`Svg.web.tsx`); on a phone the same shapes through `react-native-svg`, with the same
 * defaults: stroked in the current colour, round caps and joins, no fill unless a shape asks.
 */
/** Drawn again only when its shapes or box move in content (`steady.ts`). */
export const Svg = steadyMemo(function Svg({ width, height, viewBox = "0 0 24 24", color = "#000", fill = "none", strokeWidth = 1.7, linecap = "round", linejoin = "round", shapes, box }: SvgProps): JSX.Element {
  const paint = (value: string | undefined): string | undefined => (value === "currentColor" ? color : value);
  // Each shape is given the drawing's paint itself, not left to inherit it from the root: React Native
  // for Windows' react-native-svg does not pass a root's `fill`/`stroke` down (measured 2026-11-27: an
  // icon's lines were not drawn, and a ring's `fill="none"` path was filled black). Elsewhere the same.
  const inherited = { fill: paint(fill), stroke: color, strokeWidth, strokeLinecap: linecap, strokeLinejoin: linejoin };
  return (
    <View width={width} height={height} flexShrink={0} {...(box as object)}>
      <NativeSvg width={width} height={height} viewBox={viewBox} preserveAspectRatio="none" fill={paint(fill)} stroke={color} strokeWidth={strokeWidth} strokeLinecap={linecap} strokeLinejoin={linejoin}>
        {shapes.map((s, i) =>
          s.kind === "path" ? (
            <Path
              key={i}
              {...inherited}
              d={s.d}
              {...(s.fill !== undefined ? { fill: paint(s.fill) } : {})}
              {...(s.stroke !== undefined ? { stroke: paint(s.stroke) } : {})}
              {...(s.strokeWidth !== undefined ? { strokeWidth: s.strokeWidth } : {})}
              {...(s.opacity !== undefined ? { opacity: s.opacity } : {})}
              {...(s.dash !== undefined ? { strokeDasharray: s.dash } : {})}
              {...(s.linecap !== undefined ? { strokeLinecap: s.linecap } : {})}
              {...(s.nonScaling === true ? { vectorEffect: "non-scaling-stroke" as const } : {})}
            />
          ) : (
            <Circle
              key={i}
              {...inherited}
              cx={s.cx}
              cy={s.cy}
              r={s.r}
              {...(s.fill !== undefined ? { fill: paint(s.fill) } : {})}
              {...(s.stroke !== undefined ? { stroke: paint(s.stroke) } : {})}
              {...(s.strokeWidth !== undefined ? { strokeWidth: s.strokeWidth } : {})}
              {...(s.opacity !== undefined ? { opacity: s.opacity } : {})}
            />
          ),
        )}
      </NativeSvg>
    </View>
  );
}, ["shapes", "box"]);
