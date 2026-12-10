import type { JSX } from "react";
import { steadyMemo } from "@mist-weaver-framework/ui";
import type { Shape } from "@mist-weaver-framework/ui";
import { PATHS } from "@jaira/ui/iconPaths";
import { Svg } from "@mist-weaver-framework/ui";

export type IconName = keyof typeof PATHS;

/**
 * An icon: `iconPaths.ts`'s path data, stroked with the colour given at 1.7 on a 24 grid, at `size`
 * (each caller states its own). Brand marks are filled.
 */
export const Icon = steadyMemo(function Icon({ name, size, color, box }: { name: IconName; size: number; color?: string; box?: Record<string, unknown> }): JSX.Element {
  const brand = name === "anthropic" || name === "openai";
  return (
    <Svg
      width={size}
      height={size}
      {...(color !== undefined ? { color } : {})}
      fill={brand ? "currentColor" : "none"}
      strokeWidth={brand ? 0 : 1.7}
      shapes={shapesOf(name)}
      {...(box !== undefined ? { box } : {})}
    />
  );
}, ["box"]);

/** An icon's shapes, made once per name rather than on every draw. */
const SHAPES = new Map<IconName, readonly Shape[]>();
function shapesOf(name: IconName): readonly Shape[] {
  let shapes = SHAPES.get(name);
  if (shapes === undefined) {
    shapes = PATHS[name].map((d) => ({ kind: "path" as const, d }));
    SHAPES.set(name, shapes);
  }
  return shapes;
}
