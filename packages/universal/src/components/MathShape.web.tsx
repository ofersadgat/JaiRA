import type { JSX } from "react";
import { MathSvg } from "@jaira/ui/mathSvg";
import type { MathShapeProps } from "./MathShape";

/** On web, an `<svg>` in the line of text, sized by the text's own `em` — see `MathShape.tsx`. */
export function MathShape({ drawing, tex, source }: MathShapeProps): JSX.Element {
  return <MathSvg drawing={drawing} tex={tex} source={source} />;
}
