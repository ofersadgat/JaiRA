import { useMemo, useRef, useState, type JSX, type ReactNode } from "react";
import { ScrollView, TextInput, useWindowDimensions } from "react-native";
import { View, isWeb } from "@tamagui/core";
import { REASONING_EFFORTS, type ModelPin, type SettingOrigin } from "@jaira/shared/browser";
import { ASK_LIST, NEW_MODEL, type AskName } from "@jaira/ui/askedModels";
import { modalitiesOf, originWordsOf, tierOf, type PickModel } from "@jaira/ui/composerCards";
import type { FloatRect } from "@jaira/ui/floatPlace";
import { accountFor, useLimits, useNow } from "@jaira/ui/limitsStore";
import {
  DEFAULT_FAMILY,
  effortsOf,
  familiesOf,
  familyInForce,
  findModels,
  inForce,
  newestOf,
  pickerBack,
  pickerPath,
  pickerTitle,
  pickerWide,
  pinRowsOf,
  pinWordsOf,
  planRoute,
  repoint,
  routeGroupsOf,
  versionCostOf,
  versionHintOf,
  withPinToggled,
  type ModelHit,
  type PickFamily,
  type PickVersion,
  type PickerAsked,
  type PickerAt,
  type PinRow,
} from "@jaira/ui/modelPicker";
import { modelWindowOf } from "@jaira/ui/usageCards";
import { tip } from "@mist-weaver-framework/ui";
import { ENTER_KEEPS_FOCUS, Press, TITLE_BAND, Txt, edge, font, hoverProps, placeholderColor, scrollbarProps, useCanHover, useHover, useTokens, viewScrollbarProps } from "@mist-weaver-framework/ui";
import { usePhone } from "../../app/phone";
import { useShellOrNull } from "../../app/shell";
import { Icon } from "../panel/Icon";
import { BrandIcon } from "../settings/bits";
import { CardHint, ChipCard, ModalityFilter } from "./ComposerCards";
import { ModelWindow, RouteLeft } from "./UsageCards";

/**
 * The model picker: what the composer's Model chip opens. A route, one of its families, one of that
 * family's versions — three columns beside each other where there is room for them, and one at a time under
 * a path where there is not (a phone, the side panel, half a split). Over them the models the person
 * pinned, and Find for when the name is known. What it works out is `modelPicker.ts`'s. How it looks:
 *
 *   wide               720 at most; the card's own head, with the modality filters at its end
 *   the pins           a row, gap 6, scrolling sideways, then Find, 128 wide; a pin: gap 7, padding 5 10,
 *                      radius 8, 1px --line, app 500 12/12.5; in force --accent 13% with an --accent edge
 *   the columns        1px --line, radius 9, clipped, 352 tall or the room there is, never changing height
 *                      as they are moved through; routes 210, families 168, versions the rest on
 *                      --panel-2 45%; padding 5, each scrolling on its own
 *   a group's name     app 600 10.5/12.5, --tok-hint, padding 8 8 3
 *   a row              32 tall (44 under a finger), gap 8, padding 0 8, radius 7; shown or hovered --text
 *                      7%, in force --accent 13%; its mark 13; name app 500 12/12.5; figures at the end
 *   a version          42 tall: ✓ (--ok) · name over when it came out, app 10.5/12.5 --tok-hint · its price ·
 *                      the pin, 26 (in --accent once pinned)
 *   narrow             400 at most, 548 tall or the room there is; no head of its own:
 *   its path           46 tall, a --line under it: ‹, the steps to here (the last 600), Find's glyph, ×
 *   its first list     the pins two across, 46 tall; the routes in their groups, 44; a family 46 with its
 *                      newest at the end; a version 50 with a pin 42 wide
 *   what Find found    a row to a model, its routes as buttons after it (narrow: under it)
 *
 * Where a message may be asked of several models (decision 0040) it is headed by what a pick does — "Add a
 * model", "Change Opus 5.6" — and has besides:
 *
 *   wide, its foot     10 under the columns: "Thinking for {name}", app 11.5/12.5 --dim, then the levels, 26
 *                      tall, padding 0 9, radius 7 (in force --accent 13%, --accent)
 *   narrow, the list   "Asking {n}", as tall as it is: a model 56 — its mark 17, its name over its route, its
 *                      level a pill 34 tall, × 40 wide — a --panel-2 line under it; "Add a model" 50, --accent
 *   narrow, the levels 46 each, the one in force ticked
 */

const NAME = { voice: "app" as const, scale: 12 / 12.5, weight: 500, lineHeight: 1.25 };
const BIG = { voice: "app" as const, scale: 13.5 / 12.5, weight: 500, lineHeight: 1.25 };
const SMALL = { voice: "app" as const, scale: 10.5 / 12.5, lineHeight: 1.3, color: "tok-hint" };
const SMALL_BIG = { voice: "app" as const, scale: 12 / 12.5, lineHeight: 1.3, color: "tok-hint" };

const WIDE = 720;
const COLUMNS = 352;
const NARROW = 400;
const NARROW_TALL = 548;

const NONE = { input: [] as string[], output: [] as string[] };

/** The person's pins, where the engine keeps them; with no shell (a specimen), in the picker. */
function useModelPins(): [readonly ModelPin[], (pin: ModelPin) => void] {
  const shell = useShellOrNull();
  const [own, setOwn] = useState<readonly ModelPin[]>([]);
  if (shell !== null) return [shell.state.settings.modelPins ?? [], (pin) => void shell.actions.toggleModelPin(pin)];
  return [own, (pin) => setOwn((was) => withPinToggled(was, pin))];
}

/** The models a message is asked of, as the picker edits them: one of them, one more, or the list. */
export interface PickerAsking {
  names: readonly AskName[];
  /** The model a pick changes, by its id; `NEW_MODEL`: one is added; `ASK_LIST`: opened on the list. */
  edit: string;
  onEdit: (edit: string) => void;
  canAdd: boolean;
  canDrop: (id: string) => boolean;
  onDrop: (id: string) => void;
  onLevel: (id: string, level: string) => void;
}

/** Where the single column opens for a model: at its family's versions, on its route. */
function placeOfModel(model: string, familiesFor: (route: string) => PickFamily[]): PickerAt {
  const { route } = tierOf(model);
  if (route === "") return { at: "routes" };
  const family = familyInForce(familiesFor(route), model);
  return family === undefined || family.key === DEFAULT_FAMILY ? { at: "families", route } : { at: "versions", route, family: family.key };
}

export function ModelPicker({
  anchor,
  room,
  origin,
  from,
  note,
  routes,
  models,
  current,
  effort,
  asking,
  onReset,
  onClose,
  onPick,
}: {
  anchor: FloatRect;
  /** How wide the composer it opens from is: a side panel's gets the single column. */
  room: number;
  origin?: SettingOrigin | undefined;
  from?: string | undefined;
  /** Over the lists: why the route in force is down, and what fixes it. */
  note?: ReactNode;
  routes: readonly string[];
  models: readonly PickModel[];
  current: string;
  /** The thinking level in force, which a pin keeps. */
  effort: string | undefined;
  /** Set where several models may be asked. */
  asking?: PickerAsking | undefined;
  onReset: () => void;
  onClose: () => void;
  onPick: (model: string, effort?: string) => void;
}): JSX.Element {
  const t = useTokens();
  const win = useWindowDimensions();
  const phone = usePhone();
  const [kept, togglePin] = useModelPins();
  const [needs, setNeeds] = useState(NONE);
  const [query, setQuery] = useState("");
  // Wide or not is settled as it opens: a picker that changed shape under the pointer would lose its place.
  // The list of the models asked has no columns: from it, the lists are one at a time.
  const [wide] = useState(() => pickerWide(phone, room, win.width) && asking?.edit !== ASK_LIST);
  const several = asking !== undefined && asking.names.length > 1;
  const edited = asking?.names.find((one) => one.id === asking.edit);
  const asked: PickerAsked | undefined = asking === undefined ? undefined : { count: asking.names.length, name: edited?.name };
  // The library's, by model. Where it does not know them, every level there is: the call lowers one it lacks.
  const levels: readonly string[] = edited === undefined ? [] : (effortsOf(edited.model, models) ?? REASONING_EFFORTS);
  const pins = pinRowsOf(kept, routes, models, current, effort);
  const pinned = new Set(pins.map((p) => p.model));
  const groups = useMemo(() => routeGroupsOf(routes, models), [routes, models]);
  const hits = useMemo(() => findModels(query, routes, models, needs), [query, routes, models, needs]);
  // Over or under the chip, whichever has more: what a list may fill without the card being cut.
  const space = Math.max(anchor.top - TITLE_BAND, win.height - anchor.bottom) - 7 - 8;
  const shared: Shared = {
    groups,
    familiesFor: (route) => familiesOf(route, models, needs, [current, ...pinned]),
    models,
    current,
    effort,
    route: tierOf(current).route,
    pins,
    pinned,
    query,
    setQuery,
    hits,
    asked: needs.input.length + needs.output.length > 0,
    onPick,
    onPin: (id) => togglePin({ model: id, ...(effort !== undefined ? { effort } : {}) }),
  };
  const filters = (
    <View flexDirection="row" alignItems="center" gap={6} flexShrink={0}>
      {(["input", "output"] as const).map((side) => (
        <ModalityFilter key={side} side={side} options={modalitiesOf(models, side)} value={needs[side]} onChange={(next) => setNeeds({ ...needs, [side]: next })} />
      ))}
    </View>
  );
  const [at, setAt] = useState<PickerAt>(() => (asking?.edit === ASK_LIST ? { at: "asking" } : several && edited !== undefined ? placeOfModel(edited.model, shared.familiesFor) : { at: "routes" }));
  // The columns start over on another of the models, but not on the one a pick in them has just added:
  // drawn anew, they lost their scroll, and on Windows the keyboard went with the row pressed, so Escape no
  // longer closed the card (2026-12-30).
  const place = useRef({ edit: asking?.edit, at: 0, adding: false });
  if (place.current.edit !== asking?.edit) place.current = { edit: asking?.edit, at: place.current.at + (place.current.adding ? 0 : 1), adding: false };
  if (wide) {
    const thinks = several || asking?.edit === NEW_MODEL;
    return (
      <ChipCard anchor={anchor} label={pickerTitle(asked)} origin={origin} from={from} onReset={onReset} onClose={onClose} width={Math.min(WIDE, win.width - 24)} maxWidth={win.width - 16}>
        {/* Over the card's own head, hard right: the 0.58 more is where a button set inline sits on the body's strut (measured). */}
        <View position="absolute" top={9.58} right={12}>
          {filters}
        </View>
        {note}
        <Columns
          key={place.current.at}
          {...shared}
          onPick={(model, level) => {
            place.current.adding = asking?.edit === NEW_MODEL;
            onPick(model, level);
          }}
          height={Math.max(180, Math.min(COLUMNS, space - 100 - (note != null ? 90 : 0) - (thinks ? 36 : 0)))}
        />
        {thinks && asking !== undefined ? <ThinkingRow of={edited} levels={levels} onLevel={asking.onLevel} /> : null}
      </ChipCard>
    );
  }
  const words = origin !== undefined && origin !== "override" ? originWordsOf(origin, from).text : undefined;
  // The list of the models asked and one's levels are as tall as what is in them; every other list keeps one height.
  const tall = at.at === "asking" ? 60 + (asking?.names.length ?? 0) * 56 + (asking?.canAdd === true ? 50 : 0) : at.at === "thinking" ? 60 + Math.max(1, levels.length) * 46 : NARROW_TALL;
  return (
    <ChipCard anchor={anchor} label={pickerTitle(asked)} onClose={onClose} bare width={Math.min(NARROW, win.width - 16)} maxWidth={win.width - 16} height={Math.min(tall, Math.max(240, space))}>
      <Single {...shared} at={at} setAt={setAt} asking={asking} several={asked} levels={levels} filters={filters} onUnfilter={() => setNeeds(NONE)} note={note} foot={words !== undefined ? <CardHint>{words}</CardHint> : null} onReset={origin === "override" ? onReset : undefined} onClose={onClose} phone={phone} />
    </ChipCard>
  );
}

interface Shared {
  groups: readonly { title: string; routes: string[] }[];
  familiesFor: (route: string) => PickFamily[];
  models: readonly PickModel[];
  current: string;
  effort: string | undefined;
  /** The route in force. */
  route: string;
  pins: readonly PinRow[];
  pinned: ReadonlySet<string>;
  query: string;
  setQuery: (query: string) => void;
  hits: readonly ModelHit[];
  /** Something is asked of the model (the filters). */
  asked: boolean;
  onPick: (model: string, effort?: string) => void;
  onPin: (model: string) => void;
}

// --- three columns ---------------------------------------------------------------------------------------

function Columns({ height, ...p }: Shared & { height: number }): JSX.Element {
  const t = useTokens();
  const hover = useCanHover();
  const first = p.groups[0]?.routes[0] ?? "";
  const [route, setRoute] = useState(p.route !== "" ? p.route : first);
  const [key, setKey] = useState<string | undefined>(undefined);
  const families = p.familiesFor(route);
  const live = familyInForce(families, p.current);
  const shown = families.find((f) => f.key === key) ?? live ?? families[0];
  const show = (r: string): void => {
    if (r === route) return;
    setRoute(r);
    setKey(undefined);
  };
  const row = hover ? 32 : 44;
  /** A pick from outside the columns: they move to where it is. */
  const pickAt = (model: string, effort?: string): void => {
    setRoute(tierOf(model).route);
    setKey(undefined);
    p.setQuery("");
    p.onPick(model, effort);
  };
  return (
    <>
      <View flexDirection="row" alignItems="center" gap={10} marginBottom={9}>
        <Sideways>
          {p.pins.length === 0 ? (
            <Txt spec={SMALL} ellip>
              Pin a model below and it stays here, one press away.
            </Txt>
          ) : (
            p.pins.map((pin) => <PinButton key={pin.model} pin={pin} onPress={() => pickAt(pin.model, pin.effort)} />)
          )}
        </Sideways>
        <FindBox value={p.query} onChange={p.setQuery} width={128} onEnter={() => enterPicks(p.hits, route, pickAt)} />
      </View>
      <View flexDirection="row" marginHorizontal={-4} borderWidth={1} borderStyle="solid" borderColor={t.v("line") as never} borderRadius={9} overflow="hidden" height={height}>
        {p.query.trim() !== "" ? (
          <Rows key="found" grow>
            <Found {...p} onWay={(id) => pickAt(id)} />
          </Rows>
        ) : (
          <>
            <Rows key="routes" width={210} rule>
              {p.groups.map((group) => (
                <View key={group.title} flexDirection="column">
                  <Caption>{group.title}</Caption>
                  {group.routes.map((r) => (
                    <Row
                      key={r}
                      height={row}
                      on={r === route}
                      live={r === p.route}
                      onHover={() => show(r)}
                      onPress={() => {
                        // With no hover to look with, the first press on another route shows it.
                        // So does any on the way to one more model: there is none yet to carry over.
                        const there = p.current === "" || (!hover && r !== route) ? undefined : repoint(r, p.current, p.models);
                        show(r);
                        if (there !== undefined && there !== p.current) p.onPick(there);
                      }}
                    >
                      {(lit) => (
                        <>
                          <BrandIcon name={r} size={13} ink="tok-hint" />
                          <Name lit={lit}>{r}</Name>
                          <RouteLeft route={r} />
                        </>
                      )}
                    </Row>
                  ))}
                </View>
              ))}
            </Rows>
            {shown === undefined ? (
              <Rows key="none" grow tint>
                <Nothing asked={p.asked} />
              </Rows>
            ) : (
              <>
                <Rows key={`families:${route}`} width={168} rule to={live !== undefined ? families.indexOf(live) * row : 0}>
                  {families.map((f) => (
                    <Row
                      key={f.key}
                      height={row}
                      on={f === shown}
                      live={f === live}
                      title={f.key === DEFAULT_FAMILY ? `Whatever ${route} picks` : `The newest ${f.name}: ${newestOf(f)?.label ?? ""}`}
                      onHover={() => setKey(f.key)}
                      onPress={() => {
                        const newest = newestOf(f);
                        const look = !hover && f !== shown;
                        setKey(f.key);
                        // Already in this family: its version is not changed by a press on the family's name.
                        if (!look && f !== live && newest !== undefined) p.onPick(newest.id);
                      }}
                    >
                      {(lit) => (
                        <>
                          <BrandIcon name={f.maker} size={13} ink="tok-hint" />
                          <Name lit={lit}>{f.name}</Name>
                          {f.key === DEFAULT_FAMILY ? null : <Txt spec={{ ...SMALL, tabular: true }}>{String(f.versions.length)}</Txt>}
                        </>
                      )}
                    </Row>
                  ))}
                </Rows>
                <Rows key={`versions:${route}:${shown.key}`} grow tint to={Math.max(0, shown.versions.findIndex((v) => inForce(v, p.current))) * (row + 10)}>
                  {shown.versions.map((v) => (
                    <VersionRow key={v.id} row={v} route={route} live={inForce(v, p.current)} pinned={p.pinned.has(v.id)} height={row + 10} onPick={() => p.onPick(v.id)} onPin={() => p.onPin(v.id)} />
                  ))}
                </Rows>
              </>
            )}
          </>
        )}
      </View>
    </>
  );
}

// --- one column and a path -------------------------------------------------------------------------------

function Single({ at, setAt, asking: asks, several, levels, filters, onUnfilter, note, foot, onReset, onClose, phone, ...p }: Shared & { at: PickerAt; setAt: (at: PickerAt) => void; asking: PickerAsking | undefined; several: PickerAsked | undefined; levels: readonly string[]; filters: ReactNode; onUnfilter: () => void; note?: ReactNode; foot: ReactNode; onReset?: (() => void) | undefined; onClose: () => void; phone: boolean }): JSX.Element {
  const t = useTokens();
  const [asking, setFinding] = useState(false);
  // A filter goes on narrowing the lists after Find is left, so its row stays up to say so.
  const finding = asking || p.asked;
  const families = at.at === "families" || at.at === "versions" ? p.familiesFor(at.route) : [];
  const family = at.at === "versions" ? families.find((f) => f.key === at.family) : undefined;
  const go = (to: PickerAt): void => {
    setAt(to);
    p.setQuery("");
    setFinding(false);
  };
  const back = pickerBack(at, several);
  const path = pickerPath(at, family?.name, several);
  // A choice is the end of it here: the card covers the message it is for. Of several, it is one in their
  // list, which is where the next is added.
  const pick = (model: string, effort?: string): void => {
    p.onPick(model, effort);
    if (asks !== undefined && (asks.names.length > 1 || asks.edit === NEW_MODEL)) go({ at: "asking" });
    else onClose();
  };
  /** The list of the models asked, or one's levels: nothing in them to find. */
  const listed = at.at === "asking" || at.at === "thinking";
  const found = !listed && finding && p.query.trim() !== "";
  return (
    <View flexDirection="column" flexGrow={1} flexShrink={1} minHeight={0}>
      <View flexDirection="row" alignItems="center" height={46} flexShrink={0} paddingHorizontal={4} {...(edge(t, { bottom: 1 }) as object)}>
        {back !== undefined ? <HeadButton icon="back" label="Back" onPress={() => go(back)} /> : <View width={8} />}
        <View flexDirection="row" alignItems="center" flexGrow={1} flexShrink={1} flexBasis={0} minWidth={0} overflow="hidden">
          {path.map((step, i) => {
            const last = i === path.length - 1;
            return (
              <View key={step.label} flexDirection="row" alignItems="center" flexShrink={last ? 1 : 0} minWidth={0}>
                {i > 0 ? (
                  <Txt spec={{ ...BIG, color: "tok-hint" }} marginHorizontal={5}>
                    ›
                  </Txt>
                ) : null}
                <Press onPress={() => go(step.to)} height={44} justifyContent="center" minWidth={0} flexShrink={1} {...({ "aria-current": last ? "step" : undefined } as object)}>
                  {({ hovered }) => (
                    <Txt spec={{ ...BIG, weight: last ? 600 : 500, color: last || hovered ? "text" : "dim" }} ellip>
                      {step.label}
                    </Txt>
                  )}
                </Press>
              </View>
            );
          })}
          {at.at === "routes" && onReset !== undefined ? (
            <Press onPress={onReset} marginLeft={10} height={44} justifyContent="center" flexShrink={0}>
              <Txt spec={{ ...SMALL_BIG, color: "dim" }}>reset</Txt>
            </Press>
          ) : null}
        </View>
        {listed ? null : (
          <HeadButton
            icon="search"
            label="Find a model"
            on={finding}
            onPress={() => {
              setFinding(!finding);
              p.setQuery("");
              if (finding) onUnfilter();
            }}
          />
        )}
        <HeadButton icon="cross" label="Close" onPress={onClose} />
      </View>
      {finding && !listed ? (
        <View flexDirection="row" alignItems="center" gap={8} paddingVertical={8} paddingHorizontal={10} flexShrink={0} {...(edge(t, { bottom: 1 }) as object)}>
          <FindBox value={p.query} onChange={p.setQuery} big={phone} auto={asking} onEnter={() => enterPicks(p.hits, at.at === "families" || at.at === "versions" ? at.route : p.route, pick)} />
          {filters}
        </View>
      ) : null}
      <Rows key={found ? "found" : at.at === "asking" || at.at === "thinking" || at.at === "routes" ? at.at : at.at === "families" ? `families:${at.route}` : `versions:${at.route}:${at.family}`} grow>
        {found ? (
          <Found {...p} stacked onWay={(id) => pick(id)} />
        ) : at.at === "asking" ? (
          asks === undefined ? null : (
            <AskList
              asks={asks}
              onChange={(one) => {
                asks.onEdit(one.id);
                go(placeOfModel(one.model, p.familiesFor));
              }}
              onThinking={(one) => {
                asks.onEdit(one.id);
                go({ at: "thinking" });
              }}
              onAdd={() => {
                asks.onEdit(NEW_MODEL);
                go({ at: "routes" });
              }}
            />
          )
        ) : at.at === "thinking" ? (
          levels.length === 0 ? (
            <Txt spec={SMALL_BIG} padding={8}>
              this model takes no thinking level
            </Txt>
          ) : (
            levels.map((level) => (
              <Row
                key={level}
                height={46}
                live={level === p.effort}
                onPress={() => {
                  asks?.onLevel(asks.edit, level);
                  go({ at: "asking" });
                }}
              >
                {() => (
                  <>
                    <Tick on={level === p.effort} />
                    <Name lit big>
                      {level}
                    </Name>
                  </>
                )}
              </Row>
            ))
          )
        ) : at.at === "routes" ? (
          <>
            {note != null ? <View padding={5}>{note}</View> : null}
            {p.pins.length > 0 ? (
              <>
                <Caption>Pinned</Caption>
                <View flexDirection="row" flexWrap="wrap" paddingHorizontal={2}>
                  {p.pins.map((pin) => (
                    <View key={pin.model} width="50%" padding={3} minWidth={0}>
                      <PinButton pin={pin} tall onPress={() => pick(pin.model, pin.effort)} />
                    </View>
                  ))}
                </View>
              </>
            ) : null}
            {p.groups.map((group) => (
              <View key={group.title} flexDirection="column">
                <Caption>{group.title}</Caption>
                {group.routes.map((r) => (
                  <Row key={r} height={44} live={r === p.route} onPress={() => go({ at: "families", route: r })}>
                    {() => (
                      <>
                        <BrandIcon name={r} size={16} ink="tok-hint" />
                        <Name lit big>
                          {r}
                        </Name>
                        <RouteLeft route={r} />
                        <Next />
                      </>
                    )}
                  </Row>
                ))}
              </View>
            ))}
            {foot !== null ? <View paddingHorizontal={8}>{foot}</View> : null}
          </>
        ) : at.at === "families" ? (
          families.length === 0 ? (
            <Nothing asked={p.asked} />
          ) : (
            families.map((f) => {
              const live = f.versions.some((v) => inForce(v, p.current));
              const only = f.key === DEFAULT_FAMILY ? f.versions[0] : undefined;
              return (
                <Row key={f.key} height={46} live={live} onPress={() => (only !== undefined ? pick(only.id) : go({ at: "versions", route: at.route, family: f.key }))}>
                  {() => (
                    <>
                      <BrandIcon name={f.maker} size={16} ink="tok-hint" />
                      <Name lit big>
                        {f.name}
                      </Name>
                      <Txt spec={SMALL_BIG} ellip flexShrink={1} minWidth={0}>
                        {only !== undefined ? versionHintOf({ ...(only.now !== undefined ? { now: only.now } : {}) }) || "whatever the CLI picks" : (newestOf(f)?.label ?? "")}
                      </Txt>
                      {only !== undefined ? <Tick on={live} /> : <Next />}
                    </>
                  )}
                </Row>
              );
            })
          )
        ) : (
          (family?.versions ?? []).map((v) => <VersionRow key={v.id} row={v} route={at.route} live={inForce(v, p.current)} pinned={p.pinned.has(v.id)} height={50} big onPick={() => pick(v.id)} onPin={() => p.onPin(v.id)} />)
        )}
      </Rows>
    </View>
  );
}

// --- several models --------------------------------------------------------------------------------------

/** Under the columns: how hard the model being changed thinks. While one is being added, what the row is for. */
function ThinkingRow({ of, levels, onLevel }: { of: AskName | undefined; levels: readonly string[]; onLevel: (id: string, level: string) => void }): JSX.Element {
  const t = useTokens();
  const words = { voice: "app" as const, scale: 11.5 / 12.5, color: "dim" };
  return (
    <View flexDirection="row" alignItems="center" gap={8} height={26} marginTop={10}>
      <Icon name="think" size={13} color={String(t.v("tok-hint"))} />
      <Txt spec={words} flexShrink={0} numberOfLines={1}>
        {of === undefined ? "Pick a model to ask it too. How hard it thinks is set here." : levels.length === 0 ? `${of.name} takes no thinking level` : `Thinking for ${of.name}`}
      </Txt>
      {of === undefined || levels.length === 0 ? null : (
        <Sideways>
          {levels.map((level) => {
            const on = level === of.effort;
            return (
              <Press key={level} onPress={() => onLevel(of.id, level)} label={`${of.name}: ${level}`} {...({ "aria-pressed": on } as object)} height={26} paddingHorizontal={9} justifyContent="center" borderRadius={7} box={({ hovered }) => ({ backgroundColor: on ? t.mix(t.v("accent"), 13, "transparent") : hovered ? t.mix(t.v("text"), 7, "transparent") : "transparent" })}>
                {({ hovered }) => (
                  <Txt spec={{ ...words, color: on ? "accent" : hovered ? "text" : "dim" }} numberOfLines={1}>
                    {level}
                  </Txt>
                )}
              </Press>
            );
          })}
        </Sideways>
      )}
    </View>
  );
}

/** The models a message is asked of, one under another, each changed, set or taken out where it stands. */
function AskList({ asks, onChange, onThinking, onAdd }: { asks: PickerAsking; onChange: (one: AskName) => void; onThinking: (one: AskName) => void; onAdd: () => void }): JSX.Element {
  const t = useTokens();
  return (
    <>
      {asks.names.map((one) => (
        <View key={one.id} flexDirection="row" alignItems="center" height={56} flexShrink={0} {...(edge(t, { bottom: 1 }, "panel-2") as object)}>
          <Press onPress={() => onChange(one)} label={`Change ${one.name}`} title={one.model} flexDirection="row" alignItems="center" gap={11} flexGrow={1} flexShrink={1} flexBasis={0} minWidth={0} height={55} paddingLeft={8} paddingRight={6} borderRadius={7}>
            <BrandIcon name={one.maker} size={17} ink="tok-hint" />
            <View flexDirection="column" gap={1} flexGrow={1} flexShrink={1} flexBasis={0} minWidth={0}>
              <Txt spec={BIG} ellip>
                {one.name}
              </Txt>
              <Txt spec={SMALL_BIG} ellip>
                {one.route}
              </Txt>
            </View>
          </Press>
          <Press onPress={() => onThinking(one)} label={`How hard ${one.name} thinks: ${one.effort ?? "its default"}`} flexDirection="row" alignItems="center" gap={6} height={34} paddingHorizontal={11} borderRadius={999} flexShrink={0} backgroundColor={t.v("panel-2") as never}>
            <Icon name="think" size={13} color={String(t.v("dim"))} />
            <Txt spec={{ ...SMALL_BIG, color: "dim" }} numberOfLines={1}>
              {one.effort ?? "default"}
            </Txt>
          </Press>
          {asks.canDrop(one.id) ? (
            <Press onPress={() => asks.onDrop(one.id)} label={`Do not ask ${one.name}`} title="Do not ask this one" width={40} height={44} flexShrink={0} alignItems="center" justifyContent="center" borderRadius={8}>
              {({ hovered }) => <Icon name="cross" size={14} color={String(t.v(hovered ? "text" : "dim"))} />}
            </Press>
          ) : (
            <View width={8} />
          )}
        </View>
      ))}
      {asks.canAdd ? (
        <Press onPress={onAdd} label="Add a model" flexDirection="row" alignItems="center" gap={11} width="100%" height={50} flexShrink={0} paddingHorizontal={8} borderRadius={7} box={({ hovered }) => ({ backgroundColor: hovered ? t.mix(t.v("text"), 7, "transparent") : "transparent" })}>
          <Icon name="plus" size={17} color={String(t.v("accent"))} />
          <Txt spec={{ ...BIG, color: "accent" }}>Add a model</Txt>
        </Press>
      ) : null}
    </>
  );
}

// --- the pieces ------------------------------------------------------------------------------------------

/** Enter in Find takes the first model found, by the route being looked at when it has it. */
function enterPicks(hits: readonly ModelHit[], route: string, pick: (id: string) => void): void {
  const first = hits[0];
  const way = first?.ways.find((w) => w.route === route) ?? first?.ways[0];
  if (way !== undefined) pick(way.id);
}

/**
 * A list that scrolls inside the picker's fixed height. On web the box itself scrolls; elsewhere that style
 * is dropped and the box only clips, so a `ScrollView` fills it — without one, JaiRA for Windows showed a
 * route's first five models and no way to the rest (2026-12-19). `to` is where it opens: a row under the
 * fold is no use as the one in force.
 */
function Rows({ width, grow = false, rule = false, tint = false, to = 0, children }: { width?: number; grow?: boolean; rule?: boolean; tint?: boolean; to?: number; children: ReactNode }): JSX.Element {
  const t = useTokens();
  // Two rows over it, so it is plainly in the middle of a list and not the top of one.
  const top = useRef(Math.max(0, to - 90));
  const placed = useRef(false);
  const open = (el: unknown): void => {
    if (placed.current || el === null || !isWeb) return;
    placed.current = true;
    if (top.current > 0) (el as HTMLElement).scrollTop = top.current;
  };
  return (
    <View
      ref={open as never}
      flexDirection="column"
      minWidth={0}
      minHeight={0}
      {...(grow ? { flexGrow: 1, flexShrink: 1, flexBasis: 0 } : { width, flexShrink: 0 })}
      {...(tint ? { backgroundColor: t.mix(t.v("panel-2"), 45, "transparent") as never } : {})}
      {...((rule ? edge(t, { right: 1 }) : {}) as object)}
      {...((isWeb ? { padding: 5, overflowY: "auto", ...viewScrollbarProps(t) } : {}) as object)}
    >
      {isWeb ? (
        children
      ) : (
        <ScrollView {...(scrollbarProps(t) as object)} keyboardShouldPersistTaps="handled" {...(top.current > 0 ? { contentOffset: { x: 0, y: top.current } } : {})} style={{ flexGrow: 1, flexShrink: 1, minHeight: 0 } as never} contentContainerStyle={{ padding: 5 } as never}>
          {children}
        </ScrollView>
      )}
    </View>
  );
}

/** The pins' row: as wide as Find leaves, scrolling sideways when there are more. */
function Sideways({ children }: { children: ReactNode }): JSX.Element {
  const box = { flexDirection: "row", alignItems: "center", gap: 6 } as const;
  return (
    <View flexDirection="row" alignItems="center" flexGrow={1} flexShrink={1} flexBasis={0} minWidth={0}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 1, flexShrink: 1 } as never} contentContainerStyle={box as never}>
        {children}
      </ScrollView>
    </View>
  );
}

function Caption({ children }: { children: string }): JSX.Element {
  return (
    <Txt spec={{ voice: "app", scale: 10.5 / 12.5, weight: 600, color: "tok-hint" }} paddingTop={8} paddingHorizontal={8} paddingBottom={3}>
      {children}
    </Txt>
  );
}

function Row({ height, on = false, live, title, onPress, onHover, children }: { height: number; on?: boolean; live: boolean; title?: string; onPress: () => void; onHover?: () => void; children: (lit: boolean) => ReactNode }): JSX.Element {
  const t = useTokens();
  const hover = useCanHover();
  const looks = hover && onHover !== undefined;
  const pressed = (
    <Press
      onPress={onPress}
      {...(title !== undefined ? { title } : {})}
      {...(looks ? { onFocus: onHover } : {})}
      {...({ "aria-current": live ? "true" : undefined } as object)}
      flexDirection="row"
      alignItems="center"
      gap={height > 40 ? 10 : 8}
      width="100%"
      minWidth={0}
      height={height}
      flexShrink={0}
      paddingHorizontal={8}
      borderRadius={7}
      box={({ hovered }) => ({ backgroundColor: live ? t.mix(t.v("accent"), 13, "transparent") : on || hovered ? t.mix(t.v("text"), 7, "transparent") : "transparent" })}
    >
      {({ hovered }) => children(hovered || on || live)}
    </Press>
  );
  // The hover on a box around the pressable, never on the pressable: there it is its inner box's, which on
  // Windows then takes the press for itself, and a family pressed was only looked at (2026-12-30).
  return looks ? (
    <View flexShrink={0} {...hoverProps(onHover, () => undefined)}>
      {pressed}
    </View>
  ) : (
    pressed
  );
}

const Name = ({ lit, big = false, children }: { lit: boolean; big?: boolean; children: string }): JSX.Element => (
  <Txt spec={{ ...(big ? BIG : NAME), color: lit ? "text" : "dim" }} ellip minWidth={0} flexGrow={1} flexShrink={1} flexBasis={0}>
    {children}
  </Txt>
);

const Next = (): JSX.Element => (
  <Txt spec={{ ...BIG, color: "tok-hint" }} flexShrink={0}>
    ›
  </Txt>
);

function Tick({ on }: { on: boolean }): JSX.Element {
  const t = useTokens();
  return (
    <View width={13} flexShrink={0}>
      {on ? <Icon name="check" size={13} color={String(t.v("ok"))} /> : null}
    </View>
  );
}

/** Why a route shows no families. */
const Nothing = ({ asked }: { asked: boolean }): JSX.Element => (
  <Txt spec={{ ...SMALL, lineHeight: 1.5 }} padding={8} maxWidth={320}>
    {asked ? "nothing on this route takes and gives all of that" : "this route picks its own model"}
  </Txt>
);

function VersionRow({ row, route, live, pinned, height, big = false, onPick, onPin }: { row: PickVersion; route: string; live: boolean; pinned: boolean; height: number; big?: boolean; onPick: () => void; onPin: () => void }): JSX.Element {
  const t = useTokens();
  const [hovered, over] = useHover();
  const limits = useLimits();
  const now = useNow();
  const account = accountFor(limits, route);
  const cost = planRoute(route) && account !== undefined && account.kind !== "subscription" ? undefined : versionCostOf(route, row.price);
  const hint = versionHintOf(row);
  const small = big ? SMALL_BIG : SMALL;
  const own = modelWindowOf(account, row.id, now) !== undefined;
  return (
    <View flexDirection="row" alignItems="center" height={height} flexShrink={0} borderRadius={7} backgroundColor={(live ? t.mix(t.v("accent"), 13, "transparent") : hovered ? t.mix(t.v("text"), 7, "transparent") : "transparent") as never} {...(over as object)}>
      <Press onPress={onPick} title={row.id} {...({ "aria-current": live ? "true" : undefined } as object)} flexDirection="row" alignItems="center" gap={8} flexGrow={1} flexShrink={1} flexBasis={0} minWidth={0} height={height} paddingLeft={8} paddingRight={4} borderRadius={7}>
        <Tick on={live} />
        <View flexDirection="column" gap={1} flexGrow={1} flexShrink={1} flexBasis={0} minWidth={0}>
          <Txt spec={{ ...(big ? BIG : NAME), color: "text" }} ellip>
            {row.label}
          </Txt>
          {hint !== "" ? (
            <Txt spec={small} ellip>
              {hint}
            </Txt>
          ) : row.label === DEFAULT_FAMILY ? (
            <Txt spec={small} ellip>
              whatever the CLI picks
            </Txt>
          ) : null}
        </View>
        {own ? (
          <ModelWindow route={route} model={row.id} />
        ) : cost !== undefined ? (
          <Txt spec={{ ...small, color: "dim", tabular: true }} flexShrink={0} {...(tip(cost.title) as object)}>
            {cost.text}
          </Txt>
        ) : null}
      </Press>
      <Press onPress={onPin} label={pinned ? "Unpin" : "Pin"} title={pinned ? "Unpin" : "Pin: keep it at the top, with the thinking level set now"} {...({ "aria-pressed": pinned } as object)} width={big ? 42 : 30} height={big ? 46 : 30} flexShrink={0} alignItems="center" justifyContent="center" borderRadius={7}>
        {({ hovered: at }) => <Icon name="pin" size={big ? 16 : 13} color={String(t.v(pinned ? "accent" : at ? "text" : "tok-hint"))} />}
      </Press>
    </View>
  );
}

/** A pinned model. In the row its route is its tooltip; in the grid, the line under its name. */
function PinButton({ pin, tall = false, onPress }: { pin: PinRow; tall?: boolean; onPress: () => void }): JSX.Element {
  const t = useTokens();
  return (
    <Press
      onPress={onPress}
      title={pinWordsOf(pin)}
      label={`${pin.title}, ${pinWordsOf(pin)}`}
      flexDirection="row"
      alignItems="center"
      gap={tall ? 9 : 7}
      minWidth={0}
      flexShrink={0}
      {...(tall ? { width: "100%", height: 46, paddingHorizontal: 10 } : { height: 28, paddingHorizontal: 10 })}
      borderWidth={1}
      borderStyle="solid"
      borderRadius={tall ? 10 : 8}
      box={({ hovered }) => ({ borderColor: pin.on ? t.v("accent") : t.v("line"), backgroundColor: pin.on ? t.mix(t.v("accent"), 13, "transparent") : hovered ? t.mix(t.v("text"), 7, "transparent") : "transparent" })}
    >
      <BrandIcon name={pin.maker} size={tall ? 16 : 13} ink="tok-hint" />
      {tall ? (
        <View flexDirection="column" flexGrow={1} flexShrink={1} flexBasis={0} minWidth={0}>
          <Txt spec={{ ...NAME, scale: 1 }} ellip>
            {pin.title}
          </Txt>
          <Txt spec={SMALL} ellip>
            {pinWordsOf(pin)}
          </Txt>
        </View>
      ) : (
        <Txt spec={{ ...NAME, color: pin.on ? "accent" : "text" }} numberOfLines={1}>
          {pin.title}
        </Txt>
      )}
    </Press>
  );
}

function HeadButton({ icon, label, on = false, onPress }: { icon: "back" | "search" | "cross"; label: string; on?: boolean; onPress: () => void }): JSX.Element {
  const t = useTokens();
  return (
    <Press onPress={onPress} label={label} title={label} width={40} height={44} flexShrink={0} alignItems="center" justifyContent="center" borderRadius={8}>
      {({ hovered }) => <Icon name={icon} size={16} color={String(t.v(on ? "accent" : hovered ? "text" : "dim"))} />}
    </Press>
  );
}

function FindBox({ value, onChange, onEnter, width, big = false, auto = false }: { value: string; onChange: (value: string) => void; onEnter: () => void; width?: number; big?: boolean; auto?: boolean }): JSX.Element {
  const t = useTokens();
  return (
    <View flexDirection="row" alignItems="center" gap={7} height={big ? 40 : 28} paddingHorizontal={9} borderRadius={8} borderWidth={1} borderStyle="solid" borderColor={t.v("line") as never} backgroundColor={t.v("bg") as never} {...(width !== undefined ? { width, flexShrink: 0 } : { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 })}>
      <Icon name="search" size={13} color={String(t.v("tok-hint"))} />
      <TextInput
        {...(ENTER_KEEPS_FOCUS as object)}
        value={value}
        onChangeText={onChange}
        onSubmitEditing={onEnter}
        placeholder="Find"
        placeholderTextColor={placeholderColor("light")}
        accessibilityLabel="Find a model"
        spellCheck={false}
        autoCorrect={false}
        autoCapitalize="none"
        autoFocus={auto}
        // 16 under a finger: a phone's browser zooms the page into a smaller box.
        style={{ ...(font(t, { voice: "app", scale: big ? 16 / 12.5 : 12 / 12.5, color: "text" }) as object), flex: 1, minWidth: 0, padding: 0, borderWidth: 0, backgroundColor: "transparent", ...(isWeb ? { outlineStyle: "none" } : {}) } as never}
      />
    </View>
  );
}

/** What Find found: each model once, its routes as the buttons that pick it. */
function Found({ hits, query, current, asked, stacked = false, onWay }: Pick<Shared, "hits" | "query" | "current" | "asked"> & { stacked?: boolean; onWay: (id: string) => void }): JSX.Element {
  const t = useTokens();
  if (hits.length === 0) {
    return (
      <Txt spec={{ ...SMALL, lineHeight: 1.5 }} padding={8}>
        {`No model matches “${query.trim()}”${asked ? " and takes and gives what is asked" : ""}.`}
      </Txt>
    );
  }
  return (
    <>
      {hits.map((hit) => (
        <View key={hit.key} flexDirection={stacked ? "column" : "row"} gap={8} flexShrink={0} {...(stacked ? { paddingVertical: 9, paddingHorizontal: 8, ...edge(t, { bottom: 1 }, "panel-2") } : { alignItems: "center", minHeight: 40, paddingHorizontal: 8 })}>
          <View flexDirection="row" alignItems="center" gap={9} minWidth={0} {...(stacked ? {} : { flexGrow: 1, flexShrink: 1, flexBasis: 0 })}>
            <BrandIcon name={hit.maker} size={stacked ? 16 : 14} ink="tok-hint" />
            <Name lit big={stacked}>
              {hit.title}
            </Name>
          </View>
          <View flexDirection="row" gap={6} {...(stacked ? { flexWrap: "wrap", paddingLeft: 25 } : { flexShrink: 0 })}>
            {hit.ways.map((way) => {
              const on = way.id === current;
              return (
                <Press key={way.route} onPress={() => onWay(way.id)} title={way.id} label={`${hit.title} on ${way.route}`} height={stacked ? 34 : 26} paddingHorizontal={stacked ? 12 : 9} justifyContent="center" borderWidth={1} borderStyle="solid" borderRadius={8} flexShrink={0} box={({ hovered }) => ({ borderColor: on ? t.v("accent") : t.v("line"), backgroundColor: on ? t.mix(t.v("accent"), 13, "transparent") : hovered ? t.mix(t.v("text"), 7, "transparent") : t.v("panel") })}>
                  <Txt spec={{ ...(stacked ? SMALL_BIG : { ...SMALL, scale: 11.5 / 12.5 }), color: on ? "accent" : "dim" }} numberOfLines={1}>
                    {way.route}
                  </Txt>
                </Press>
              );
            })}
          </View>
        </View>
      ))}
    </>
  );
}
