import type { JSX } from "react";
import { Text, View } from "react-native";
import NativeSvg, { Circle, Path, Rect } from "react-native-svg";

/**
 * A development check of react-native-svg's Windows drawing (`%TEMP%\jaira-windows-screen.txt` = `svg`):
 * the colour forms the universal tree hands it, each in a labelled swatch.
 */
const FORMS: Array<[string, string]> = [
  ["#2563eb", "hex"],
  ["#2563eb80", "hex8"],
  ["rgb(37, 99, 235)", "rgb"],
  ["rgba(91, 95, 115, 0.28)", "rgba"],
  ["red", "name"],
  ["currentColor", "current"],
];

export function SvgTest(): JSX.Element {
  return (
    <View style={{ flex: 1, padding: 16, backgroundColor: "#ffffff", gap: 12 }}>
      {FORMS.map(([color, name]) => (
        <View key={name} style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <NativeSvg width={40} height={40} viewBox="0 0 40 40" color="#16a34a">
            <Circle cx={20} cy={20} r={15} fill="none" stroke={color} strokeWidth={4} />
          </NativeSvg>
          <NativeSvg width={40} height={40} viewBox="0 0 40 40">
            <Rect x={5} y={5} width={30} height={30} fill={color} />
          </NativeSvg>
          <NativeSvg width={40} height={40} viewBox="0 0 24 24" stroke={color} strokeWidth={2} fill="none">
            <Path d="M4 12h16M12 4v16" strokeLinecap="round" />
          </NativeSvg>
          <NativeSvg width={40} height={40} viewBox="0 0 40 40">
            <Circle cx={20} cy={20} r={15} fill="none" stroke={color} strokeWidth={4} strokeDasharray="20 10" />
          </NativeSvg>
          <Text style={{ color: "#111", fontSize: 14 }}>
            {name}: {color}
          </Text>
        </View>
      ))}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <NativeSvg width={40} height={40} viewBox="0 0 40 40">
          <Circle cx={20} cy={20} r={12} fill="#f59e0b" stroke="none" />
        </NativeSvg>
        <NativeSvg width={40} height={40} viewBox="0 0 40 40">
          <Circle cx={20} cy={20} r={12} fill="#f59e0b" stroke="transparent" />
        </NativeSvg>
        <NativeSvg width={40} height={40} viewBox="0 0 40 40">
          <Circle cx={20} cy={20} r={12} fill="#f59e0b" />
        </NativeSvg>
        <NativeSvg width={40} height={40} viewBox="0 0 24 24" fill="none">
          <Path d="M4 12h16M12 4v16" stroke="#2563eb" strokeWidth={2} strokeLinecap="round" />
        </NativeSvg>
        <Text style={{ color: "#111", fontSize: 14 }}>stroke none | transparent | unset | explicit path</Text>
      </View>
    </View>
  );
}
