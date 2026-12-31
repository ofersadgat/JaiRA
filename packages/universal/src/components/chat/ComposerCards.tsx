import { useRef, useState, type JSX, type ReactNode } from "react";
import { View as RNView, useWindowDimensions, type HostInstance } from "react-native";
import { View, isWeb } from "@tamagui/core";
import type { SettingOrigin } from "@jaira/shared/browser";
import { EFFORT_HINTS, modalityIcon, originWordsOf } from "@jaira/ui/composerCards";
import type { FloatRect } from "@jaira/ui/floatPlace";
import { NO_STACK, Press, Txt } from "@mist-weaver-framework/ui";
import { useTokens, type Tokens } from "@mist-weaver-framework/ui";
import { Svg } from "@mist-weaver-framework/ui";
import { MenuLayer } from "@mist-weaver-framework/ui";
import { Float } from "../floats/Float";
import { Icon, type IconName } from "../panel/Icon";

/**
 * The composer's cards: what each chip opens — the thinking levels, the model picker (in
 * `ModelPicker.tsx`), the permission stack (in `ComposerStack.tsx`), and (in `ComposerTools.tsx`) the tools.
 * What they compute is `composerCards.ts`' and `composerModel.ts`'s. How they look:
 *
 *   a card             above the chip, its start edges lined up, 7 apart; at least 250, at most 560 (78% of
 *                      the window), as wide as its content; padding 10 12 11, 1px --line, radius 12,
 *                      --panel, --lift
 *   its head           row, baseline, gap 8, 7 under, at least 20 tall, 132 clear on the right; the title
 *                      app 600 11/12.5 --text; the origin app 10.5/12.5 --tok-hint (yours --accent; unset
 *                      italic); reset pushed right, padding 1 7, round, --panel-2, app 10.5/12.5 --dim
 *   the options        column, gap 1, margin 0 −4; a row: gap 8, padding 5 7, radius 7, --dim (hovered
 *                      --text 7% and --text; in force --accent 13%); its icon 14 --tok-hint (in force
 *                      --accent); name app 500 12/12.5 on 1.25, hint app 10.5/12.5 on 1.3 --tok-hint (in
 *                      force --dim); tag data 600 ×.76 on 1.45 in an --accent 45% pill; ✓ --accent 11/12.5
 *   the hint           at most 320, 7 above, app 10.5/12.5 on 1.5, --tok-hint
 *   the filters        the model picker's, over its card's head; a filter's button padding 2 7, 1px --line,
 *                      round, --dim; its label 9.5/12.5, upper, 0.06em, --tok-hint (on: --accent, the
 *                      button --accent 16% into --panel, its edge 45%)
 */

/** Where a box is in the window — what a card or a menu is placed against. */
export function useAnchorRect(): [React.MutableRefObject<HostInstance | null>, (then: (at: FloatRect) => void) => void] {
  const ref = useRef<HostInstance | null>(null);
  return [ref, (then) => ref.current?.measureInWindow((x, y, w, h) => then({ left: x, top: y, right: x + w, bottom: y + h }))];
}

const NAME = { voice: "app" as const, scale: 12 / 12.5, weight: 500, lineHeight: 1.25 };
const HINT = { voice: "app" as const, scale: 10.5 / 12.5, lineHeight: 1.3, color: "tok-hint" };

/** A chip's card — its head (title, what leads, the origin, what trails, reset) and body. */
export function ChipCard({
  anchor,
  label,
  origin,
  from,
  onReset,
  lead,
  trail,
  onClose,
  width,
  sections = false,
  align = "start",
  offset = 7,
  maxWidth,
  height,
  bare = false,
  children,
}: {
  anchor: FloatRect;
  label: string;
  origin?: SettingOrigin | undefined;
  from?: string | undefined;
  onReset?: (() => void) | undefined;
  lead?: ReactNode;
  trail?: ReactNode;
  onClose: () => void;
  /** A card of a fixed width (the context's 380, the account's 370). */
  width?: number | undefined;
  /** A usage card: no padding of its own — its head padded 10 14 4, its body sections of their own. */
  sections?: boolean;
  /** Which edges line up (the context ring's card: its end); how far above (a usage card: 8). */
  align?: "start" | "end";
  offset?: number;
  /** Wider than an ordinary card may be (the model picker's three columns). */
  maxWidth?: number | undefined;
  /** A card of a fixed height, whose content scrolls inside it. */
  height?: number | undefined;
  /** No head and no padding: what is in it draws its own. */
  bare?: boolean;
  children: ReactNode;
}): JSX.Element {
  const t = useTokens();
  const win = useWindowDimensions();
  return (
    <MenuLayer onClose={onClose}>
      <Float
        anchor={anchor}
        side="above"
        align={align}
        offset={offset}
        minWidth={sections ? 0 : 250}
        maxWidth={maxWidth !== undefined ? maxWidth : sections ? Math.min(width ?? 380, win.width * 0.86) : Math.min(560, win.width * 0.78)}
        {...(sections || bare ? {} : { paddingTop: 10, paddingHorizontal: 12, paddingBottom: 11 })}
        borderWidth={1}
        borderStyle="solid"
        borderColor={t.v("line") as never}
        borderRadius={12}
        backgroundColor={t.v("panel") as never}
        {...(width !== undefined ? { width } : {})}
        {...(height !== undefined ? { height, overflow: "hidden" } : {})}
        {...({ boxShadow: String(t.v("lift")) } as object)}
      >
        {bare ? null : <CardHead label={label} origin={origin} from={from} onReset={onReset} lead={lead} trail={trail} sections={sections} />}
        {children}
      </Float>
    </MenuLayer>
  );
}

/** A card's head. */
export function CardHead({ label, origin, from, onReset, lead, trail, sections = false }: { label: string; origin?: SettingOrigin | undefined; from?: string | undefined; onReset?: (() => void) | undefined; lead?: ReactNode; trail?: ReactNode; sections?: boolean }): JSX.Element {
  const t = useTokens();
  const words = origin !== undefined ? originWordsOf(origin, from) : undefined;
  return (
    <View flexDirection="row" alignItems="baseline" gap={8} marginBottom={7} minHeight={20} {...(sections ? { paddingTop: 10, paddingHorizontal: 14, paddingBottom: 4 } : { paddingRight: 132 })}>
      <Txt spec={{ voice: "app", scale: 11 / 12.5, weight: 600, color: "text" }} flexShrink={0}>
        {label}
      </Txt>
      {lead}
      {words !== undefined ? (
        <Txt spec={{ voice: "app", scale: 10.5 / 12.5, color: words.tone === "own" ? "accent" : "tok-hint", italic: words.tone === "unset" }} flexShrink={1} minWidth={0}>
          {words.text}
        </Txt>
      ) : null}
      {trail}
      {onReset !== undefined && origin === "override" ? (
        <Press onPress={onReset} marginLeft="auto" flexShrink={0} paddingVertical={1} paddingHorizontal={7} borderRadius={999} backgroundColor={t.v("panel-2") as never}>
          {({ hovered }) => <Txt spec={{ voice: "app", scale: 10.5 / 12.5, color: hovered ? "text" : "dim" }}>reset</Txt>}
        </Press>
      ) : null}
    </View>
  );
}

/** A card's hint. */
export function CardHint({ children }: { children: ReactNode }): JSX.Element {
  return (
    <Txt spec={{ voice: "app", scale: 10.5 / 12.5, lineHeight: 1.5, color: "tok-hint" }} marginTop={7} maxWidth={320}>
      {children}
    </Txt>
  );
}

/** The column of options. */
export function Opts({ children }: { children: ReactNode }): JSX.Element {
  return (
    <View flexDirection="column" gap={1} marginHorizontal={-4}>
      {children}
    </View>
  );
}

/** `Opt`: one option — its icon, its name (and tag) over the sentence that explains it, a tick in force. */
export function Opt({ on, icon, name, tag, hint, title, onPick }: { on: boolean; icon?: IconName | undefined; name: string; tag?: string | undefined; hint?: string | undefined; title?: string | undefined; onPick: () => void }): JSX.Element {
  const t = useTokens();
  return (
    <Press
      onPress={onPick}
      title={title ?? hint ?? name}
      flexDirection="row"
      alignItems="center"
      gap={8}
      width="100%"
      minWidth={0}
      paddingVertical={5}
      paddingHorizontal={7}
      borderRadius={7}
      box={({ hovered }) => ({ backgroundColor: on ? t.mix(t.v("accent"), 13, "transparent") : hovered ? t.mix(t.v("text"), 7, "transparent") : "transparent" })}
    >
      {({ hovered }) => (
        <>
          {icon !== undefined ? <Icon name={icon} size={14} color={String(t.v(on ? "accent" : "tok-hint"))} /> : null}
          <View flexDirection="column" gap={1} minWidth={0} flexShrink={1}>
            <Txt spec={{ ...NAME, color: on || hovered ? "text" : "dim" }} ellip>
              {name}
              {tag !== undefined ? (
                <Txt spec={{ voice: "data", scale: 0.76, weight: 600, lineHeight: 1.45, color: "accent" }} marginLeft={7} paddingHorizontal={6} borderWidth={1} borderStyle="solid" borderColor={t.mix(t.v("accent"), 45, "transparent") as never} borderRadius={999} {...({ display: "inline-block", verticalAlign: 1 } as object)}>
                  {isWeb ? null : "\u00a0\u00a0"}
                  {tag}
                </Txt>
              ) : null}
            </Txt>
            {hint !== undefined ? (
              <Txt spec={{ ...HINT, color: on ? "dim" : "tok-hint" }} ellip>
                {hint}
              </Txt>
            ) : null}
          </View>
          {on ? (
            <Txt spec={{ voice: "app", scale: 11 / 12.5, color: "accent" }} marginLeft="auto" flexShrink={0}>
              ✓
            </Txt>
          ) : null}
        </>
      )}
    </Press>
  );
}

/** The Thinking card's body: the levels this model takes, each with what it buys, and where they come from. */
export function ThinkingBody({ levels, effort, defaultLevel, takes, footer, onPick }: { levels: readonly { level: string; description?: string | undefined }[]; effort: string | undefined; defaultLevel: string | undefined; takes: boolean; footer: string; onPick: (level: string) => void }): JSX.Element {
  if (!takes) return <CardHint>this model takes no thinking level</CardHint>;
  return (
    <>
      <Opts>
        {levels.map(({ level, description }) => (
          <Opt key={level} on={effort === level} icon="think" name={level} {...(level === defaultLevel ? { tag: "default" } : {})} hint={description ?? EFFORT_HINTS[level]} onPick={() => onPick(level)} />
        ))}
      </Opts>
      <CardHint>{footer}</CardHint>
    </>
  );
}

const Tick = ({ on }: { on: boolean }): JSX.Element => (
  <Txt spec={{ voice: "app", scale: 11 / 12.5, color: "ok" }} width={10} flexShrink={0}>
    {on ? "✓" : ""}
  </Txt>
);

/** One side's modality filter (`ModalityFilter`): what is ticked, as glyphs, and a list below it. */
export function ModalityFilter({ side, options, value, onChange }: { side: "input" | "output"; options: readonly string[]; value: readonly string[]; onChange: (next: string[]) => void }): JSX.Element {
  const t = useTokens();
  const [ref, measure] = useAnchorRect();
  const [at, setAt] = useState<FloatRect | null>(null);
  const on = value.length > 0;
  const toggle = (mode: string): void => onChange(value.includes(mode) ? value.filter((m) => m !== mode) : [...value, mode]);
  return (
    <RNView ref={ref} collapsable={false} style={NO_STACK as never}>
      <Press
        onPress={() => (at !== null ? setAt(null) : measure(setAt))}
        title={value.length === 0 ? `any ${side}` : `${side}: ${value.join(" + ")}`}
        flexDirection="row"
        alignItems="center"
        gap={4}
        paddingVertical={2}
        paddingHorizontal={7}
        borderWidth={1}
        borderStyle="solid"
        borderRadius={999}
        borderColor={(on ? t.mix(t.v("accent"), 45, t.v("line")) : t.v("line")) as never}
        backgroundColor={(on ? t.mix(t.v("accent"), 16, t.v("panel")) : "transparent") as never}
      >
        {({ hovered }) => (
          <>
            <Txt spec={{ voice: "app", scale: 9.5 / 12.5, upper: true, ls: 0.06, color: on ? "accent" : "tok-hint" }}>{side === "input" ? "in" : "out"}</Txt>
            {value.length === 0 ? (
              <Txt spec={{ voice: "app", scale: 10.5 / 12.5, color: hovered ? "text" : "dim" }}>any</Txt>
            ) : (
              value.map((mode) => <Icon key={mode} name={modalityIcon(mode)} size={11} color={String(t.v("tok-hint"))} />)
            )}
          </>
        )}
      </Press>
      {at !== null ? (
        <MenuLayer onClose={() => setAt(null)}>
          <Float anchor={at} side="below" align="end" minWidth={128} padding={3} borderWidth={1} borderStyle="solid" borderColor={t.v("line") as never} borderRadius={9} backgroundColor={t.v("panel") as never} {...({ boxShadow: String(t.v("lift")) } as object)}>
            {options.map((mode) => (
              <Press key={mode} onPress={() => toggle(mode)} flexDirection="row" alignItems="center" gap={6} width="100%" paddingVertical={3} paddingHorizontal={6} borderRadius={6} box={({ hovered }) => ({ backgroundColor: hovered ? t.mix(t.v("accent"), 10, "transparent") : "transparent" })}>
                {({ hovered }) => (
                  <>
                    <Tick on={value.includes(mode)} />
                    <Icon name={modalityIcon(mode)} size={11} color={String(t.v("tok-hint"))} />
                    <Txt spec={{ voice: "app", scale: 11.5 / 12.5, color: hovered || value.includes(mode) ? "text" : "dim" }} ellip>
                      {mode}
                    </Txt>
                  </>
                )}
              </Press>
            ))}
          </Float>
        </MenuLayer>
      ) : null}
    </RNView>
  );
}

/** A menu under a card's head: column, gap 1, padding 4, 1px --line, radius 9, --panel, a 0 10 28 shadow at 28%. */
export function SubMenu({ anchor, align, minWidth, padding = 4, gap = 1, onClose, children }: { anchor: FloatRect; align: "start" | "end"; minWidth: number; padding?: number; gap?: number; onClose: () => void; children: ReactNode }): JSX.Element {
  const t = useTokens();
  return (
    <MenuLayer onClose={onClose}>
      <Float anchor={anchor} side="below" align={align} flexDirection="column" gap={gap} minWidth={minWidth} padding={padding} borderWidth={1} borderStyle="solid" borderColor={t.v("line") as never} borderRadius={9} backgroundColor={t.v("panel") as never} {...({ boxShadow: "0px 10px 28px rgba(0, 0, 0, 0.28)" } as object)}>
        {children}
      </Float>
    </MenuLayer>
  );
}
