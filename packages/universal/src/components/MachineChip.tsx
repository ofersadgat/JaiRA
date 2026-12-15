import type { JSX } from "react";
import { Text, View, isWeb } from "@tamagui/core";
import type { MachineChipState } from "@jaira/ui/machinesModel";
import { faceOf } from "@mist-weaver-framework/ui";
import { useTokens } from "@mist-weaver-framework/ui";
import { tip } from "@mist-weaver-framework/ui";

/**
 * Where something runs (decision 0013): a machine's name after a dot that says its state. How it looks:
 *
 *   the chip         inline-flex, centred, gap 5; 10/12.5 of --size-app, --text, 1px --line, radius 999,
 *                    padding 0 6, nowrap, flex none
 *   off / none       --dim; none is dashed
 *   the dot          6×6 round, --ok; hollow (1px --dim) off, --warn warn, dashed hollow none
 *
 * The family, the weight and the line height are those of the line it sits in, so they are passed in: a
 * card's meta line is the data voice at 400 on 1.5 (the defaults); a settings row's name is the app voice
 * at 550 on 1.3.
 */
export function MachineChip({
  label,
  state = "on",
  title,
  voice,
  weight = 400,
  line = 1.5,
}: {
  label: string;
  state?: MachineChipState;
  title?: string;
  /** The family the chip sits in (`--font-data` in a card's meta line). */
  voice: string;
  /** The weight and line height of the line it sits in. */
  weight?: number;
  line?: number;
}): JSX.Element {
  const t = useTokens();
  const size = t.scaled("size-app", 10 / 12.5);
  const ink = state === "off" || state === "none" ? t.v("dim") : t.v("text");
  // On a phone the stack is no family: the cut face of whichever voice it is (`faceOf`).
  const face = isWeb ? { fontFamily: voice, ...(weight !== 400 ? { fontWeight: String(weight) } : {}) } : faceOf(t, voice === String(t.v("font-data")) ? "data" : "app", weight, size);
  const dot =
    state === "on"
      ? { backgroundColor: t.v("ok") }
      : state === "warn"
        ? { backgroundColor: t.v("warn") }
        : { backgroundColor: "transparent", borderWidth: 1, borderColor: t.v("dim"), borderStyle: state === "none" ? "dashed" : "solid" };
  return (
    <View
      render="span"
      {...((tip(title ?? label)) as object)}
      display={isWeb ? ("inline-flex" as "flex") : "flex"}
      flexDirection="row"
      alignItems="center"
      gap={5}
      paddingHorizontal={6}
      borderWidth={1}
      borderColor={t.v("line") as never}
      borderStyle={state === "none" ? "dashed" : "solid"}
      borderRadius={999}
      flexGrow={0}
      flexShrink={0}
    >
      <View width={6} height={6} borderRadius={3} flexShrink={0} {...(dot as object)} />
      <Text
        {...({ ...face, fontSize: size, lineHeight: isWeb ? String(line) : `${Number(size) * line}px` } as object)}
        {...((isWeb ? { whiteSpace: "nowrap" } : {}) as object)}
        color={ink as never}
      >
        {label}
      </Text>
    </View>
  );
}
