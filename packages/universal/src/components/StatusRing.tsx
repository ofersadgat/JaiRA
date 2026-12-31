import { useMemo, type JSX } from "react";
import { View } from "@tamagui/core";
import { useClock } from "@jaira/ui/clock";
import { ringLabel, ringOf, type Ring, type RingItem } from "@jaira/ui/ringModel";
import { Txt, tip, useTokens } from "@mist-weaver-framework/ui";
import { Icon } from "./panel/Icon";
import { RING_INK, RingDrawing, RingMiddle } from "@mist-weaver-framework/projects/ui";

/**
 * The ring of what a project or a conversation has working, asking and stopped. Drawing it is the
 * package's (`@mist-weaver-framework/projects/ui`: the ring, a project's tile); working out what it says
 * from the tasks (`ringModel.ts`) and keeping it on the clock is JaiRA's.
 */

/**
 * A clock for a ring: by the second while something on it works, by the half minute while it holds only
 * waits (their number moves by the minute), and still while it is empty.
 */
export function useRingClock(items: readonly RingItem[]): number {
  const running = items.some((i) => i.kind === "running");
  // The window's clocks (`clock.ts`): every ring ticking at once, in one draw.
  return useClock(running ? 1000 : items.length > 0 ? 30_000 : 0);
}

const UNSENT = "Unsent text in its message box";

/** What a ring of these items says now, and its tooltip (none while it is empty). */
export function useRing(items: readonly RingItem[]): { ring: Ring; label: string | undefined } {
  const now = useRingClock(items);
  return useMemo(() => ({ ring: ringOf(items, now), label: items.length > 0 ? ringLabel(items, now) : undefined }), [items, now]);
}

/**
 * The same ring, round, at the start of a conversation's row: in its middle the oldest ask's age, the
 * answer's clock, or a ✓ when all it holds is a finish unread; nothing when it is empty. `drafted`: its
 * composer holds words not sent — a pencil on the ring's lower right corner, 12 round, 3 past it, on
 * --panel with a 1px --line edge, the glyph 8, --text.
 */
export function RowRing({ items, size = 22, drafted = false }: { items: readonly RingItem[]; size?: number; drafted?: boolean }): JSX.Element {
  const t = useTokens();
  const { ring, label } = useRing(items);
  const middle = ring.center !== null ? { kind: ring.center.kind, text: ring.center.text } : ring.done ? { kind: "success" as const, text: "✓" } : null;
  const said = [label, drafted ? UNSENT : undefined].filter((each) => each !== undefined).join("\n");
  return (
    <View width={size} height={size} flexShrink={0} position="relative" {...((said !== "" ? tip(said) : {}) as object)}>
      <RingDrawing ring={ring} size={size} radius={size / 2} stroke={2.2} fill />
      {middle !== null ? (
        <RingMiddle>
          <Txt spec={{ voice: "data", scale: middle.text === "✓" ? 0.75 : 0.56, weight: 700, color: RING_INK[middle.kind] as never, lineHeight: { px: 9 }, tabular: true }}>{middle.text}</Txt>
        </RingMiddle>
      ) : null}
      {drafted ? (
        <View testID="row-drafted" position="absolute" right={-3} bottom={-3} width={12} height={12} borderRadius={6} alignItems="center" justifyContent="center" backgroundColor={t.v("panel") as never} borderWidth={1} borderStyle="solid" borderColor={t.v("line") as never}>
          <Icon name="pencil" size={8} color={String(t.v("text"))} />
        </View>
      ) : null}
    </View>
  );
}

/**
 * What a row says at its end beside its ring: the work's clock, `◷ 1:30`, when the ring's middle tells a
 * wait instead — so a conversation that asks while it works says both.
 */
export function RowRingClock({ items }: { items: readonly RingItem[] }): JSX.Element | null {
  const { ring } = useRing(items);
  if (ring.also === null) return null;
  return (
    <Txt spec={{ voice: "data", scale: 0.84, weight: 600, color: RING_INK.running as never, tabular: true }} flexShrink={0} whiteSpace="nowrap">
      {`◷ ${ring.also.text}`}
    </Txt>
  );
}
