import type { JSX } from "react";
import { Text, View } from "react-native";
import { View as TView } from "@tamagui/core";

/**
 * Development (`$TMPDIR/jaira-macos-screen.txt` saying `opacity`): what a view's `opacity` hides. The
 * shared tree measures a text's natural width from a copy drawn at opacity 0 (`OneLine`, `Crumbs`),
 * which must not be seen. Each row names what it should look like.
 */
export function OpacityTest(): JSX.Element {
  const box = { width: 220, height: 34, backgroundColor: "#c0392b", justifyContent: "center" as const, paddingHorizontal: 8 };
  return (
    <View style={{ flex: 1, padding: 24, gap: 10, backgroundColor: "#ffffff" }}>
      <Text>1. opaque (red box, white text):</Text>
      <View style={box}>
        <Text style={{ color: "#ffffff" }}>opacity 1</Text>
      </View>
      <Text>2. half (pink box):</Text>
      <View style={{ ...box, opacity: 0.5 }}>
        <Text style={{ color: "#ffffff" }}>opacity 0.5</Text>
      </View>
      <Text>3. nothing below this line until row 4 (opacity 0, with a background):</Text>
      <View style={{ ...box, opacity: 0 }}>
        <Text style={{ color: "#ffffff" }}>opacity 0 — must not be seen</Text>
      </View>
      <Text>4. nothing below this line until row 5 (opacity 0, no background, text only):</Text>
      <View style={{ height: 34, opacity: 0 }}>
        <Text>opacity 0, bare — must not be seen</Text>
      </View>
      <Text>5. nothing below this line until row 6 (Tamagui view, opacity 0, absolute, as OneLine measures):</Text>
      <View style={{ height: 34 }}>
        <TView position="absolute" left={0} top={0} width={4000} flexDirection="row" opacity={0} pointerEvents="none">
          <Text>Tamagui opacity 0 — must not be seen</Text>
        </TView>
      </View>
      <Text>6. nothing below this line until row 7 (opacity 0 and pointerEvents none, plain view):</Text>
      <View style={{ height: 34, opacity: 0 }} pointerEvents="none">
        <Text>plain, pointerEvents none — must not be seen</Text>
      </View>
      <Text>7. end.</Text>
    </View>
  );
}
