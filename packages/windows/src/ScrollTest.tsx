import { useEffect, useRef, useState, type JSX } from "react";
import { ScrollView, Text, View } from "react-native";
import { log } from "./host";

/**
 * A development check of the GPU memory a long page of text costs as it is scrolled
 * (`%TEMP%\jaira-windows-screen.txt` = `scrolltest`, `scrolltest:local` or `scrolltest:fast`): 700 texts of
 * many sizes, scrolled a screen at a time by themselves, twelve rounds — the whole page top to bottom and
 * back, or (`local`) up and down within twelve screens of its middle, as one reads back and forth. Each
 * round logs "scrolltest: phase r<n>"; the window's GPU memory is sampled from outside (the counter
 * `\GPU Process Memory(pid_<pid>_*)\Dedicated Usage`). With React Native for Windows' text bands (this
 * package's patch, `ParagraphComponentView`), `local` stays flat once drawn (2026-12-08, with one store of
 * surfaces under one 256 MB budget: 778 MB throughout; 36 MB a round before far texts kept their bands)
 * and a whole-page round loses little (33 MB, all of it Windows' cost of drawing a surface again; 350 MB
 * before bands were sized to their text).
 */
const WORDS = "the agent's diff is the output and all three judges score it as you described complexity levels are a tag built from how big the change is".split(" ");
function para(i: number): string {
  const n = 4 + ((i * 37) % 90);
  const out: string[] = [];
  for (let k = 0; k < n; k++) out.push(WORDS[(i * 7 + k * 3) % WORDS.length]!);
  return out.join(" ");
}
const BLOCKS = Array.from({ length: 700 }, (_, i) => i);
const ROUNDS = 12;

/**
 * As a conversation opens (`scrolltest:launch`): drawn from its end, pinned there, earlier blocks put above
 * in batches and kept out of the way by `maintainVisibleContentPosition`, as the chat page does
 * (`AgentPage`, `chat/earlier.ts`); then scrolled up a screen at a time, each step logged ("phase u<n>").
 */
function LaunchTest({ wheel }: { wheel?: boolean }): JSX.Element {
  const ref = useRef<ScrollView>(null);
  const [from, setFrom] = useState(BLOCKS.length - 40);
  const [viewport, setViewport] = useState(0);
  useEffect(() => {
    if (from <= 0) return;
    const t = setTimeout(() => setFrom((f) => Math.max(0, f - 60)), 120);
    return () => clearTimeout(t);
  }, [from]);
  useEffect(() => {
    if (from > 0 || viewport === 0) return;
    let cancelled = false;
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    void (async () => {
      await wait(1500);
      log("scrolltest: phase idle0");
      await wait(1500);
      ref.current?.scrollTo({ y: 1e9, animated: false });
      await wait(300);
      // `wheel`: the test turns the mouse's wheel from outside (the window's test input), as a person does.
      if (wheel) return;
      for (let n = 0; n < 40 && !cancelled; n++) {
        log(`scrolltest: phase u${n}`);
        const y = Math.max(0, (pos.current ?? 0) - viewport * 0.8);
        ref.current?.scrollTo({ y, animated: false });
        await wait(1200);
        if (y === 0) break;
      }
      log("scrolltest: phase settle");
      await wait(3000);
      log("scrolltest: phase end");
    })();
    return () => {
      cancelled = true;
    };
  }, [from, viewport]);
  const pos = useRef<number | null>(null);
  return (
    <ScrollView
      ref={ref}
      style={{ flex: 1 }}
      maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
      onLayout={(e) => setViewport(e.nativeEvent.layout.height)}
      onScroll={(e) => void (pos.current = e.nativeEvent.contentOffset.y)}
      scrollEventThrottle={32}
      onContentSizeChange={() => {
        if (from > 0) ref.current?.scrollTo({ y: 1e9, animated: false });
      }}
    >
      {BLOCKS.slice(from).map((i) => (
        <View key={i} style={{ flexDirection: "row", paddingVertical: 4, paddingLeft: 20 + (i % 5) * 30, paddingRight: 20 + (i % 3) * 120 }}>
          <Text style={{ width: 40 }}>{i % 4 === 0 ? "•" : `${i}.`}</Text>
          <Text style={{ flex: 1, fontSize: 14 + (i % 3) * 2 }} selectable>
            {i % 2 === 0 ? <Text style={{ fontWeight: "bold" }}>Item {i}. </Text> : null}
            {para(i)}
          </Text>
        </View>
      ))}
    </ScrollView>
  );
}

export function ScrollTest({ fast, local, launch, wheel }: { fast?: boolean; local?: boolean; launch?: boolean; wheel?: boolean }): JSX.Element {
  if (launch) return <LaunchTest wheel={wheel} />;
  return <PageTest fast={fast} local={local} />;
}

function PageTest({ fast, local }: { fast?: boolean; local?: boolean }): JSX.Element {
  const ref = useRef<ScrollView>(null);
  const [height, setHeight] = useState(0);
  const [viewport, setViewport] = useState(0);
  useEffect(() => {
    if (height === 0 || viewport === 0) return;
    let cancelled = false;
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    void (async () => {
      log("scrolltest: phase idle0");
      await wait(6000);
      const step = viewport * 0.8;
      // `local`: up and down within twelve screens of the middle, as one reads back and forth in a
      // conversation; otherwise the whole page, top to bottom and back.
      const lo = local ? Math.max(0, height / 2 - viewport * 6) : 0;
      const max = local ? Math.min(height - viewport, height / 2 + viewport * 6) : height - viewport;
      if (local) ref.current?.scrollTo({ y: lo, animated: false });
      for (let r = 0; r < ROUNDS && !cancelled; r++) {
        log(`scrolltest: phase r${r}`);
        for (let y = lo; y <= max && !cancelled; y += step) {
          ref.current?.scrollTo({ y, animated: false });
          await wait(fast ? 60 : 200);
        }
        for (let y = max; y >= lo && !cancelled; y -= step) {
          ref.current?.scrollTo({ y, animated: false });
          await wait(fast ? 60 : 200);
        }
      }
      log("scrolltest: phase settle");
      await wait(8000);
      log("scrolltest: phase end");
    })();
    return () => {
      cancelled = true;
    };
  }, [height, viewport, fast, local]);
  return (
    <ScrollView
      ref={ref}
      style={{ flex: 1 }}
      onLayout={(e) => setViewport(e.nativeEvent.layout.height)}
      onContentSizeChange={(_, h) => setHeight((old) => (old === 0 ? h : old))}
    >
      {BLOCKS.map((i) => (
        <View key={i} style={{ flexDirection: "row", paddingVertical: 4, paddingLeft: 20 + (i % 5) * 30, paddingRight: 20 + (i % 3) * 120 }}>
          <Text style={{ width: 20 }}>{i % 4 === 0 ? "•" : `${i}.`}</Text>
          <Text style={{ flex: 1, fontSize: 14 + (i % 3) * 2 }} selectable>
            {i % 2 === 0 ? <Text style={{ fontWeight: "bold" }}>Item {i}. </Text> : null}
            {para(i)}
          </Text>
        </View>
      ))}
    </ScrollView>
  );
}
