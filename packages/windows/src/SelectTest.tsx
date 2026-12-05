import { useState, type JSX } from "react";
import { ScrollView, Text, TextInput, View } from "react-native";
import { TamaguiProvider, Text as TText } from "@tamagui/core";
import { config } from "@jaira/universal";

/**
 * Development: which text can be selected with the mouse (`%TEMP%\jaira-windows-screen.txt` saying
 * `select`): one text at a time, a drag across several (as Markdown's paragraphs are), a long text that
 * wraps, and a third click selecting a whole text. And a box as the composer's: a double click selects a
 * word, a third click its whole paragraph; what is selected shows under it, and in
 * `globalThis.__jairaSelectTestBox` for the debugger.
 */
export function SelectTest(): JSX.Element {
  const [box, setBox] = useState("First line of the box.\nSecond line, a whole block of words here.\nThird line.");
  const [selected, setSelected] = useState({ start: 0, end: 0 });
  (globalThis as { __jairaSelectTestBox?: unknown }).__jairaSelectTestBox = { ...selected, text: box.slice(selected.start, selected.end) };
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
        <TextInput
          testID="select-box"
          multiline
          value={box}
          onChangeText={setBox}
          onSelectionChange={(e) => setSelected(e.nativeEvent.selection)}
          style={{ fontSize: 18, maxWidth: 520, height: 120, padding: 10, borderWidth: 1, borderColor: "#ccc", textAlignVertical: "top" }}
        />
        <Text style={{ fontSize: 14, color: "#555" }}>
          Box selection {selected.start}–{selected.end}: “{box.slice(selected.start, selected.end)}”
        </Text>
      </ScrollView>
    </TamaguiProvider>
  );
}
