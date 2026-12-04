import type { JSX } from "react";
import { ScrollView, View } from "react-native";
import { Markdown } from "../../universal/src/components/Markdown";

/**
 * A development check of a markdown table wider than its column (`%TEMP%\jaira-windows-screen.txt` =
 * `table`): a 360-wide column holding a table whose cells cannot be narrower than a path or a code span,
 * and a short one. The wide one must scroll sideways inside the column, the short one stay its own width.
 * Read through the debugger, not by looking: every horizontal scroll view under the column reports its
 * frame and content width in `globalThis.__tableTest`.
 */
const TEXT = [
  "Before the table.",
  "",
  "| File | Change | Owner |",
  "| --- | --- | --- |",
  "| `packages/universal/src/components/Markdown.tsx` | tables scroll sideways | universal |",
  "| packages/app/src/renderer/styles.css | the same, in the Electron renderer's own markdown | app |",
  "",
  "| Short | Table |",
  "| --- | --- |",
  "| fits | as wide as it needs |",
  "",
  "After the tables.",
].join("\n");

/** LOOPS.md's three tables: code spans and plain words side by side in a row, which once never settled. */
const LOOPS = [
  "| instance | request bytes | request sha |",
  "| --- | ---: | --- |",
  "| draft #1 (i10) | 15,849 | `f9797bbda5f5` |",
  "| draft #2 (i12) | 15,849 | `f9797bbda5f5` |",
  "| draft #3 (i14) | 15,849 | `f9797bbda5f5` |",
  "",
  "| | means |",
  "| --- | --- |",
  "| `.run.index` | transitions this instance has taken — today's `run.iteration` |",
  "| `.run.iteration` | backward jumps into an earlier sequence member — the pass number |",
  "",
  "| names | 1 | 2 | 3 | 4 | 5 |",
  "| --- | ---: | ---: | ---: | ---: | ---: |",
  "| declarations | 19 | 11 | 5 | 13 | 1 |",
].join("\n");

type Probe = { column?: unknown; strip?: unknown; y: number; x: number };
const probe = (): Probe => ((globalThis as { __tableTest?: Probe }).__tableTest ??= { y: 0, x: 0 });

export function TableTest(): JSX.Element {
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 40 }} scrollEventThrottle={16} onScroll={(e) => (probe().y = e.nativeEvent.contentOffset.y)}>
      <View testID="table-column" style={{ width: 360, borderWidth: 1, borderColor: "red" }} onLayout={(e) => (probe().column = e.nativeEvent.layout)}>
        <Markdown text={TEXT} />
      </View>
      <View style={{ width: 560, marginTop: 20 }}>
        <Markdown text={LOOPS} />
      </View>
      {/* The wheel, sideways: a strip that scrolls only that way (its offset in `x`), under a page that
          scrolls only up and down (`y`). A turn with Shift, or the wheel's tilt, moves the strip; a plain
          turn over it moves the page. */}
      <ScrollView
        horizontal
        style={{ width: 360, height: 60, marginTop: 20, flexGrow: 0, borderWidth: 1, borderColor: "blue" }}
        scrollEventThrottle={16}
        onScroll={(e) => (probe().x = e.nativeEvent.contentOffset.x)}
        onLayout={(e) => (probe().strip = e.nativeEvent.layout)}
      >
        <View style={{ width: 1200, height: 58, backgroundColor: "#eef" }} />
      </ScrollView>
      <View style={{ height: 2000 }} />
    </ScrollView>
  );
}
