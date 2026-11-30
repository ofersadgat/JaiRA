import type { JSX } from "react";
import { Text, View } from "react-native";
import { TamaguiProvider, Text as TText } from "@tamagui/core";
import { config } from "@jaira/universal";

/** Development: which text can be selected with the mouse (`%TEMP%\jaira-windows-screen.txt` saying `select`). */
export function SelectTest(): JSX.Element {
  return (
    <TamaguiProvider config={config} defaultTheme="light">
      <View style={{ flex: 1, padding: 40, gap: 40, backgroundColor: "#fff" }}>
        <Text selectable style={{ fontSize: 24 }}>
          React Native Text selectable: select these words.
        </Text>
        <TText selectable fontSize={24}>
          Tamagui Text selectable: select these words.
        </TText>
        <Text selectable style={{ fontSize: 24 }}>
          Nested: <Text style={{ fontWeight: "bold" }}>bold inside</Text> and after.
        </Text>
      </View>
    </TamaguiProvider>
  );
}
