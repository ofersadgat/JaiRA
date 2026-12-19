import type { JSX } from "react";
import { Image, Text, View } from "react-native";

/**
 * A development check of how react-native-windows draws a bitmap at sizes other than its own
 * (`%TEMP%\jaira-windows-screen.txt` = `images:<the picture's address>`, an `http:` one a local server
 * answers): the picture small and large in each resize mode, tinted, blurred, and at half the window's
 * width, which follows the window as it is resized.
 *
 * A bitmap shown much smaller than it is came out jagged (2026-12-19: a 1024px project icon at 12px
 * lost the gaps between its shapes), because its surface held the whole bitmap and the compositor shrank
 * it with four samples a pixel. The image view now draws it at the size it is shown
 * (`ImageComponentView::shownPixels`, in the framework's react-native-windows patch). Compare this
 * screen before and after a change there: PrintWindow by the window's process id.
 */
const SIZES = [12, 16, 20, 30, 48, 96, 200];
const MODES = ["contain", "cover", "stretch", "center", "repeat"] as const;

const label = { color: "#111", fontSize: 12 } as const;
const box = { backgroundColor: "#f2efe8", borderColor: "#c9c4b8", borderWidth: 1 } as const;

export function ImageTest({ uri }: { uri: string }): JSX.Element {
  const source = { uri };
  return (
    <View style={{ flex: 1, padding: 16, backgroundColor: "#ffffff", gap: 14 }}>
      <Text style={label}>contain, at {SIZES.join(", ")}</Text>
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 12 }}>
        {SIZES.map((size) => (
          <Image key={size} source={source} resizeMode="contain" style={{ width: size, height: size }} />
        ))}
      </View>
      <Text style={label}>{MODES.join(" | ")}, each in 90 x 40 and in 24 x 40</Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        {MODES.map((mode) => (
          <View key={mode} style={{ flexDirection: "row", gap: 4 }}>
            <View style={box}>
              <Image source={source} resizeMode={mode} style={{ width: 90, height: 40 }} />
            </View>
            <View style={box}>
              <Image source={source} resizeMode={mode} style={{ width: 24, height: 40 }} />
            </View>
          </View>
        ))}
      </View>
      <Text style={label}>tinted at 16 and 30 | on a background at 16 and 30 | blurred at 64 | rounded at 30</Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Image source={source} tintColor="#2563eb" style={{ width: 16, height: 16 }} />
        <Image source={source} tintColor="#2563eb" style={{ width: 30, height: 30 }} />
        <Image source={source} style={{ width: 16, height: 16, backgroundColor: "#fde68a" }} />
        <Image source={source} style={{ width: 30, height: 30, backgroundColor: "#fde68a" }} />
        <Image source={source} blurRadius={4} style={{ width: 64, height: 64 }} />
        <Image source={source} style={{ width: 30, height: 30, borderRadius: 8 }} />
      </View>
      <Text style={label}>half the window's width, contain in a 3:1 box, and cover beside it</Text>
      <View style={{ flexDirection: "row", gap: 12 }}>
        <View style={[box, { width: "50%" }]}>
          <Image source={source} resizeMode="contain" style={{ width: "100%", aspectRatio: 3 }} />
        </View>
        <View style={[box, { flex: 1 }]}>
          <Image source={source} resizeMode="cover" style={{ width: "100%", aspectRatio: 3 }} />
        </View>
      </View>
    </View>
  );
}
