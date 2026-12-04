import type { JSX } from "react";
import { ScrollView, Text, View } from "react-native";
import { TamaguiProvider, Text as TText } from "@tamagui/core";
import { config } from "@jaira/universal";

/**
 * Development: which text can be selected with the mouse (`%TEMP%\jaira-windows-screen.txt` saying
 * `select`): one text at a time, a drag across several (as Markdown's paragraphs are), a long text that
 * wraps, and a third click selecting a whole text.
 */
export function SelectTest(): JSX.Element {
  return (
    <TamaguiProvider config={config} defaultTheme="light">
      <ScrollView style={{ flex: 1, backgroundColor: "#fff" }} contentContainerStyle={{ padding: 40, gap: 24 }}>
        <Text testID="select-rn" selectable style={{ fontSize: 24 }}>
          React Native Text selectable: select these words.
        </Text>
        <TText selectable fontSize={24}>
          Tamagui Text selectable: select these words.
        </TText>
        <Text selectable style={{ fontSize: 24 }}>
          Nested: <Text style={{ fontWeight: "bold" }}>bold inside</Text> and after.
        </Text>
        <View style={{ gap: 12, maxWidth: 520 }}>
          <Text selectable style={{ fontSize: 18 }}>
            First paragraph: alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike
            november oscar papa quebec romeo sierra tango.
          </Text>
          <Text selectable style={{ fontSize: 18 }}>
            Second paragraph: one two three.
          </Text>
          <Text style={{ fontSize: 18, color: "#888" }}>Not selectable: skipped.</Text>
          <Text selectable style={{ fontSize: 18 }}>
            Third paragraph: <Text style={{ fontWeight: "bold" }}>bold run</Text> and the end.
          </Text>
        </View>
      </ScrollView>
    </TamaguiProvider>
  );
}
