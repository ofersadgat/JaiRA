import type { JSX } from "react";
import { ScrollView, View } from "react-native";
import { Markdown } from "../../universal/src/components/Markdown";
import { MATH } from "../../client/src/specimens/mathText";

/**
 * A development check of math in markdown (`%TEMP%\jaira-windows-screen.txt` = `math`): the specimen
 * `markdown-math` as Windows draws it. A formula in a line stands on the words' baseline and no line runs
 * into another; one wider than its column scrolls sideways.
 */
export function MathTest(): JSX.Element {
  return (
    <ScrollView style={{ flex: 1, backgroundColor: "#ffffff" }} contentContainerStyle={{ padding: 24 }}>
      <View style={{ width: 640 }}>
        <Markdown text={MATH} />
      </View>
    </ScrollView>
  );
}
