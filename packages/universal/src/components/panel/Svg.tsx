import type { JSX } from "react";
import { steadyMemo } from "../../steady";
import NativeSvg, { Circle, Path } from "react-native-svg";
import { View } from "@tamagui/core";
import { filtered } from "./cssFilter";

/**
 * One shape of a drawing: a path, a circle or a line, with its own paint where it differs. `filter` is a
 * CSS filter on the shape (the rail's lane lit under the pointer, `AgentRail.tsx`): on web the shape's
 * style; off it, where react-native-svg has no filters, worked into the shape's paint (`cssFilter.ts`) —
 * JaiRA for Windows lights a lane under its pointer as a browser does.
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
        {shapes.map((s, i) => {
          // The shape's own paint, or the drawing's, with its filter worked in.
          const lit = (value: string | undefined): string | undefined => (value === undefined || s.filter === undefined ? value : filtered(value, s.filter));
          const strokeOf = lit(paint(s.stroke ?? color));
          const fillOf = lit(paint(s.fill ?? fill));
          const painted = { ...(strokeOf !== undefined ? { stroke: strokeOf } : {}), ...(fillOf !== undefined ? { fill: fillOf } : {}) };
          return s.kind === "path" ? (
            <Path
              key={i}
              {...inherited}
              d={s.d}
              {...painted}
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
              {...painted}
              {...(s.strokeWidth !== undefined ? { strokeWidth: s.strokeWidth } : {})}
              {...(s.opacity !== undefined ? { opacity: s.opacity } : {})}
            />
          );
        })}
      </NativeSvg>
    </View>
  );
}, ["shapes", "box"]);
