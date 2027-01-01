import { useRef, useState, type JSX, type ReactNode } from "react";
import { ScrollView, View as RNView, type HostInstance } from "react-native";
import { View } from "@tamagui/core";
import type { JsonValue } from "@declarative-ai/json";
import type { ChatAskedView, ChatRunView } from "@jaira/shared/browser";
import { choicesOf, needsOf, type Leading, type Moved, type NameGroup } from "@jaira/ui/chatNames";
import { RunInputsDialog } from "./RunInputsDialog";
import type { FloatRect } from "@jaira/ui/floatPlace";
import { Button, MenuLayer, NO_STACK, Press, Txt, useTokens } from "@mist-weaver-framework/ui";
import { Float } from "../floats/Float";
import { Icon, type IconName } from "../panel/Icon";

/**
 * The @s a message starts with, as the composer and the transcript draw them (decision 0041 §6).
 *
 *   the menu      over the box, at most 400 wide: a heading padding 6 10 2, app 600 11.5/12.5 --dim; a row
 *                 gap 8, padding 4 10, radius 6, the icon 13 --dim, the name app 12.5/12.5, what it comes to
 *                 at the right, 11.5/12.5 --dim; the one Enter takes on --accent 9%
 *   the line      over the foot: row, gap 8, padding 2 15 4, app 11.5/12.5 --dim, the arrow --accent; what
 *                 asks nobody --warn. A name nothing has: --warn, and what to do about it beside it
 *                 What a workflow still needs: the arrow, the words, a ghost button for each of a few
 *                 choices, and "All its inputs…", which opens them in a dialog
 *   a name kept   a pill after the thinking chip, one for each name laid over the model: 26 tall, gap 5,
 *                 padding 0 4 0 9, --accent 9%, app 11.5/12.5, × 18
 *   a move        a rule across with words in it, app 11.5/12.5 --dim, the names 600 --text
 */
export function NamesMenu({ groups, files, onName, onFile }: { groups: readonly NameGroup[]; files: readonly string[]; onName: (says: string) => void; onFile: (path: string) => void }): JSX.Element {
  const first = groups[0]?.rows[0]?.says;
  return (
    <ScrollView style={{ maxHeight: 372 }} keyboardShouldPersistTaps="handled">
      {groups.map((group) => (
        <View key={group.heading} flexDirection="column">
          <Heading>{group.heading}</Heading>
          {group.rows.map((row) => (
            <Row key={row.says} icon={row.words.startsWith("runs ") ? "workflow" : ICONS[group.heading] ?? (group.heading.startsWith("Models") ? "model" : "sliders")} name={row.name} words={row.words} on={row.says === first} onPress={() => onName(row.says)} />
          ))}
        </View>
      ))}
      {files.length > 0 && groups.length > 0 ? <Heading>Files</Heading> : null}
      {files.map((path, i) => (
        <Row key={path} icon="files" name={path} words={groups.length > 0 ? "attaches it" : ""} on={first === undefined && i === 0} onPress={() => onFile(path)} />
      ))}
    </ScrollView>
  );
}

const ICONS: Readonly<Record<string, IconName>> = { "Permission sets": "shield", Workflows: "workflow", "Pictures in this chat": "clip" };

function Heading({ children }: { children: string }): JSX.Element {
  return (
    <Txt spec={{ voice: "app", scale: 11.5 / 12.5, weight: 600, color: "dim" }} paddingTop={6} paddingBottom={2} paddingHorizontal={10} numberOfLines={1}>
      {children}
    </Txt>
  );
}

function Row({ icon, name, words, on, onPress }: { icon: IconName; name: string; words: string; on: boolean; onPress: () => void }): JSX.Element {
  const t = useTokens();
  return (
    <Press onPress={onPress} label={words === "" ? name : `${name}, ${words}`} flexDirection="row" alignItems="center" gap={8} paddingVertical={4} paddingHorizontal={10} borderRadius={6} box={({ hovered }) => ({ backgroundColor: on ? t.mix(t.v("accent"), 9, "transparent") : hovered ? t.v("panel-2") : "transparent" })}>
      <Icon name={icon} size={13} color={String(t.v("dim"))} />
      <Txt spec={{ voice: "app", scale: 1 }} ellip minWidth={0} flexShrink={1}>
        {name}
      </Txt>
      {words !== "" ? (
        /* Cut before the name is. */
        <Txt spec={{ voice: "app", scale: 11.5 / 12.5, color: "dim" }} ellip marginLeft="auto" minWidth={0} flexShrink={99}>
          {words}
        </Txt>
      ) : null}
    </Press>
  );
}

/** What sending it does, or the name that stops it. */
export function AskedLine({
  leading,
  asked,
  plain,
  files,
  wantsPicture,
  given,
  onGive,
  onNear,
  onPlain,
}: {
  leading: Leading | undefined;
  asked: ChatAskedView | undefined;
  plain: boolean;
  /** How many files go with the message. */
  files: number;
  /** It starts from a picture and has none: the chat never had one, or the person took it out. */
  wantsPicture?: "none" | "taken out" | undefined;
  /** What the box was asked for, of the workflow's inputs. */
  given: Readonly<Record<string, JsonValue>>;
  onGive: (inputs: Record<string, JsonValue>) => void;
  onNear: () => void;
  onPlain: () => void;
}): JSX.Element | null {
  const [asking, setAsking] = useState<ChatRunView>();
  const t = useTokens();
  const words = { voice: "app" as const, scale: 11.5 / 12.5 };
  const unknown = plain ? undefined : leading?.unknown;
  const line = (icon: IconName, ink: string, children: ReactNode, wraps = false): JSX.Element => (
    <View flexDirection="row" {...(wraps ? { flexWrap: "wrap" } : {})} alignItems="center" columnGap={8} rowGap={4} paddingTop={2} paddingBottom={4} paddingHorizontal={15}>
      <Icon name={icon} size={12} color={String(t.v(ink))} />
      {children}
    </View>
  );
  if (unknown !== undefined) {
    return line(
      "note",
      "warn",
      <>
        <Txt spec={{ ...words, color: "warn" }}>{`Nothing is named ${unknown.name}.`}</Txt>
        {unknown.near !== undefined ? (
          <Button kind="ghost" onPress={onNear} font={words} paddingVertical={3} paddingHorizontal={10}>
            {`Use ${unknown.near}`}
          </Button>
        ) : null}
        <Press onPress={onPlain} label="Send it as plain words" paddingVertical={3} paddingHorizontal={6} borderRadius={6}>
          {({ hovered }) => <Txt spec={{ ...words, color: hovered ? "text" : "dim" }}>Send it as plain words</Txt>}
        </Press>
      </>,
      true,
    );
  }
  if (asked?.refused !== undefined) return line("alert", "bad", <Txt spec={{ ...words, color: "bad" }} flexShrink={1}>{asked.refused}</Txt>);
  if (wantsPicture !== undefined) return line("clip", "warn", <Txt spec={{ ...words, color: "warn" }} flexShrink={1}>{wantsPicture === "none" ? "Attach the picture to change: this chat has none yet." : "Attach the picture to change."}</Txt>);
  const run = asked?.run;
  if (run !== undefined) {
    const needs = needsOf(run, files);
    const file = needs.find((input) => input.from === "files");
    const [first] = needs.filter((input) => input !== file);
    const said = Object.entries(given).map(([name, value]) => `${name}: ${typeof value === "string" ? value : JSON.stringify(value)}`);
    const all = run.inputs.some((input) => input.from !== "text" && input.from !== "files") && (first !== undefined || said.length > 0);
    return (
      <>
        {line(
          "arrow",
          "accent",
          <>
            <Txt spec={{ ...words, color: "dim" }} flexShrink={1}>
              {needs.length === 0 ? asked!.line : first !== undefined ? `${run.workflow} also needs ${needs.map((input) => (input === file ? "a file" : input.name)).join(" and ")}.` : `${run.workflow} needs a file: attach one.`}
              {needs.length === 0 && said.length > 0 ? ` With ${said.join(", ")}.` : ""}
              {needs.length === 0 && asked!.warns !== undefined ? <Txt spec={{ ...words, color: "warn" }}>{` ${asked!.warns}`}</Txt> : null}
            </Txt>
            {first !== undefined
              ? choicesOf(first).map(({ word, value }) => (
                  <Button key={word} kind="ghost" onPress={() => onGive({ ...given, [first.name]: value })} font={words} paddingVertical={3} paddingHorizontal={10}>
                    {word}
                  </Button>
                ))
              : null}
            {all ? (
              <Press onPress={() => setAsking(run)} label="All its inputs…" paddingVertical={3} paddingHorizontal={6} borderRadius={6}>
                {({ hovered }) => <Txt spec={{ ...words, color: hovered ? "text" : "dim" }}>All its inputs…</Txt>}
              </Press>
            ) : null}
          </>,
          true,
        )}
        {asking !== undefined ? <RunInputsDialog run={asking} onClose={() => setAsking(undefined)} onUse={onGive} /> : null}
      </>
    );
  }
  if (asked?.line === undefined) return null;
  return line(
    "arrow",
    "accent",
    <Txt spec={{ ...words, color: "dim" }} flexShrink={1}>
      {asked.line}
      {asked.warns !== undefined ? <Txt spec={{ ...words, color: "warn" }}>{` ${asked.warns}`}</Txt> : null}
    </Txt>,
  );
}

/** The names laid over the model, each taken out by its ×; `folded`, one pill that opens them. */
export function OverPills({ names, folded = false, onDrop }: { names: readonly string[]; folded?: boolean; onDrop: (name: string) => void }): JSX.Element {
  const t = useTokens();
  const pill = { flexDirection: "row", alignItems: "center", height: 26, borderRadius: 999, flexShrink: 0, backgroundColor: t.mix(t.v("accent"), 9, "transparent") as never } as const;
  const words = { voice: "app" as const, scale: 11.5 / 12.5 };
  const [at, setAt] = useState<FloatRect | null>(null);
  const ref = useRef<HostInstance | null>(null);
  if (folded) {
    return (
      <>
        <RNView ref={ref} collapsable={false} style={{ flexShrink: 0, ...NO_STACK } as never}>
          <Press onPress={() => ref.current?.measureInWindow((x, y, w, h) => setAt({ left: x, top: y, right: x + w, bottom: y + h }))} {...pill} gap={4} paddingHorizontal={8} title={`With ${names.join(", ")}`} label={`With ${names.join(", ")}`}>
            <Icon name="sliders" size={13} color={String(t.v("accent"))} />
            {names.length > 1 ? <Txt spec={words}>{String(names.length)}</Txt> : null}
          </Press>
        </RNView>
        {at !== null ? (
          <MenuLayer onClose={() => setAt(null)}>
            <Float anchor={at} side="above" align="start" offset={6} padding={8} borderWidth={1} borderStyle="solid" borderColor={t.v("line") as never} borderRadius={10} backgroundColor={t.v("panel") as never} {...({ boxShadow: "0px 8px 24px rgba(0, 0, 0, 0.18)" } as object)}>
              <OverPills
                names={names}
                onDrop={(name) => {
                  setAt(null);
                  onDrop(name);
                }}
              />
            </Float>
          </MenuLayer>
        ) : null}
      </>
    );
  }
  return (
    <View flexDirection="row" gap={4} flexShrink={0}>
      {names.map((name) => (
        <View key={name} {...pill} gap={5} paddingLeft={9} paddingRight={4}>
          <Icon name="sliders" size={13} color={String(t.v("accent"))} />
          <Txt spec={words} numberOfLines={1}>
            {name}
          </Txt>
          <Press onPress={() => onDrop(name)} label={`Take ${name} out`} title={`Go on without ${name}`} width={18} height={26} alignItems="center" justifyContent="center">
            {({ hovered }) => <Icon name="cross" size={10} color={String(t.v(hovered ? "text" : "dim"))} />}
          </Press>
        </View>
      ))}
    </View>
  );
}

/** Where a conversation moved: "From here: opus_deep with checker · was everyday". */
export function MoveSeam({ move }: { move: Moved }): JSX.Element {
  const t = useTokens();
  const words = { voice: "app" as const, scale: 11.5 / 12.5, color: "dim" };
  const name = (text: string): JSX.Element => <Txt spec={{ ...words, weight: 600, color: "text" }}>{text}</Txt>;
  const rule = <View flex={1} height={1} minWidth={12} backgroundColor={t.v("line") as never} />;
  return (
    <View flexDirection="row" alignItems="center" gap={10} marginTop={12} marginBottom={4}>
      {rule}
      <Txt spec={words} flexShrink={1}>
        {"From here: "}
        {name(move.to)}
        {move.by.length > 0 ? " with " : null}
        {move.by.length > 0 ? name(move.by.join(", ")) : null}
        {move.still.length > 0 ? `, still with ${move.still.join(", ")}` : null}
        {move.was !== undefined && move.still.length === 0 ? ` · was ${move.was}` : null}
      </Txt>
      {rule}
    </View>
  );
}
