import type { JSX } from "react";
import { View } from "react-native";
import Svg, { Path, Text as SvgText } from "react-native-svg";
import { MATH_SCALE, copiedAs, type MathDrawing } from "@jaira/ui/math";

export interface MathShapeProps {
  drawing: MathDrawing;
  tex: string;
  source: string;
  /** The text's size in pixels, and its colour. */
  size: number;
  color: string;
  /** In a line of text, rather than on its own. */
  inline?: boolean;
}

/** Room round the outlines, in thousandths of an em: a slanted letter leans out of its box, and is cut off at the drawing's edge here. */
const LEAN = 80;

/**
 * A formula off the web, through `react-native-svg`. A view in a line of text stands ON the baseline on
 * every platform (React Native has no `vertical-align`), so in a line its box is only what stands above it,
 * and what hangs below is drawn out of the box's foot.
 *
 * The drawing is a whole number of pixels each way, its `viewBox` as much larger: react-native-svg reads a
 * width with `parseInt`, and a formula 111.7 wide was fitted into 111, smaller and off the baseline.
 *
 * It takes no presses of its own: they are the text's round it or under it, which selects the formula.
 *
 * Each outline is given its own colour: React Native for Windows' react-native-svg does not pass a root's
 * paint down (`panel/Svg.tsx`).
 */
export function MathShape({ drawing, tex, source, size, color, inline = false }: MathShapeProps): JSX.Element {
  const { width, ascent, depth, paths, texts } = drawing;
  const px = size * MATH_SCALE;
  const lean = (LEAN / 1000) * px;
  const [w, h] = [Math.ceil(width * px + 2 * lean), Math.ceil((ascent + depth) * px + 2 * lean)];
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={tex} nativeID={copiedAs(tex, source)} pointerEvents="none" style={{ width: width * px, height: (inline ? ascent : ascent + depth) * px, overflow: "visible" }}>
      <Svg width={w} height={h} viewBox={`${-LEAN} ${-ascent * 1000 - LEAN} ${(w / px) * 1000} ${(h / px) * 1000}`} style={{ position: "absolute", left: -lean, top: -lean, width: w, height: h }}>
        {paths.map((p, i) => (
          <Path key={i} d={p.d} fill={p.color ?? color} />
        ))}
        {texts.map((t, i) => (
          <SvgText key={`t${i}`} x={t.x} y={t.y} fontSize={t.size} fill={t.color ?? color}>
            {t.text}
          </SvgText>
        ))}
      </Svg>
    </View>
  );
}
