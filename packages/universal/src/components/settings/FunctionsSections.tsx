import { useMemo, useState, type JSX, type ReactNode } from "react";
import { ScrollView, type LayoutChangeEvent } from "react-native";
import { View } from "@tamagui/core";
import {
  BUILTIN_FUNCTIONS,
  COMPONENT_NAMES,
  DEFAULT_SMART_PROMPT,
  RUNNER_GROUP_SUBJECT,
  SHELL_TOOL,
  SMART_FUNCTION,
  TOOL_CATEGORIES,
  functionAllowed,
  parseFunctionRule,
  toolsInCategory,
  type ConfigLayer,
  type ConfigView,
  type PermissionSetsView,
} from "@jaira/shared/browser";
import { configWriter, type Writer } from "@jaira/ui/configWriter";
import { nameSuggestions } from "@jaira/ui/namesModel";
import {
  DEFAULTS_BLOCK,
  WORKFLOW_FUNCTION_WHAT,
  cellOf,
  columnsOf,
  commandProgramsOf,
  commandSubjectsOf,
  defaultsSchemaOf,
  defaultsSummary,
  isSubRow,
  modeSplitOf,
  rulesWords,
  runnerSubjectsOf,
  showsDefaultPrompt,
  usersOf,
  valueAt,
  withNameSuggestions,
  type SetColumn,
} from "@jaira/ui/functionsModel";
import { permissionSetLayersOf } from "@jaira/ui/permissionSetsHost";
import { PLAIN_SCROLLER, Press, Txt, edge, lengthToken } from "@mist-weaver-framework/ui";
import { RingEdge, shadowOf } from "@mist-weaver-framework/ui";
import { useTokens } from "@mist-weaver-framework/ui";
import { Icon } from "../panel/Icon";
import { Disclosure } from "../form/Field";
import { FormInput } from "../form/inputs";
import { SchemaForm } from "../form/SchemaForm";
import { Hint } from "./bits";
import { Button } from "@mist-weaver-framework/ui";
import { SelectInput } from "./fields";
import { SettingsSection } from "@mist-weaver-framework/settings-ui";
import { RoundText } from "@mist-weaver-framework/ui";

/**
 * Every function a run can call: the table of what each permission set gives a function an agent
 * calls, and the list of the functions a workflow calls with whether a run may reach them. What each
 * row, column and cell says is `functionsModel.ts`'s. The table is a row per category, opening to its
 * functions; its columns are fixed (`FunctionsTable`). How it looks:
 *
 *   the table            app 11.5/12.5; a --line under every row; the name 200 and defaults 72 wide, the
 *                        sets sharing the rest, each at least 58, padding 0 5
 *   a head cell          --panel-2, --dim, 500 at 10.5/12.5, to the bottom, up to two lines, padding 0 1; a
 *                        bucket's name data 600 --text from its first set's left, running on over the rest
 *   a bucket's first set a --line on its left
 *   a category's row     a 12 chevron, its name 600, its count --dim; each set a bar 8 high, round 3, on
 *                        --line: allow --ok, ask --rule, a function --accent, deny --bad, in proportion;
 *                        --panel-2 while open, hovered the ghost fill
 *   a function's name    500, --text; a command's 16 in, a program's subcommand 28; what it is --dim, 8 after
 *   its defaults         left, --dim, 10.5/12.5
 *   a cell's pill        the short words (`ask 3`), at least 40, padding 0 4 in a cell padded 0 3, round, 10.5/12.5 on 1.6, --text
 *                        on --panel-3; allow --ok on --tint-ok, deny --bad on --tint-bad, a function --accent
 *                        on --tint-accent, none --rule on nothing; in a set this layer states, ringed 1.5 --warn
 *   the open row         --tint-accent
 *   a workflow function  a row: its name (at least 110), what it does (the room left), its defaults,
 *                        the pill, a 14 chevron; centred, gap 12, padding 9 16
 *   the available pill   10.5/12.5, padding 0 7, round, line 1.6; yes --ok on --tint-ok, no --bad on --tint-bad
 */
export function FunctionsSections({
  data,
  layer,
  config,
  busy,
  onSave,
  agents,
  rules,
  onRules,
  onOpenSet,
}: {
  data: PermissionSetsView | null;
  layer: ConfigLayer;
  config: ConfigView | null;
  busy: boolean;
  onSave: (layer: ConfigLayer, doc: unknown, written?: readonly string[]) => void;
  agents: string[];
  rules: string[] | undefined;
  onRules: (next: string[] | undefined) => void;
  onOpenSet: (id: string) => void;
}): JSX.Element {
  const [open, setOpen] = useState<string | null>(null);
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(() => new Set());
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const columns = useMemo(() => columnsOf(data, data === null ? "base" : permissionSetLayersOf(layer, data.layers).reads), [data, layer]);
  const commands = useMemo(() => commandSubjectsOf(columns), [columns]);
  const programs = useMemo(() => commandProgramsOf(commands), [commands]);
  const runners = useMemo(() => runnerSubjectsOf(columns), [columns]);
  const toggle = (name: string): void => setOpen((current) => (current === name ? null : name));
  const fold = (program: string): void =>
    setUnfolded((held) => {
      const next = new Set(held);
      if (!next.delete(program)) next.add(program);
      return next;
    });
  const openCategory = (id: string): void =>
    setOpened((held) => {
      const next = new Set(held);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const writer = config !== null ? configWriter(config, layer, busy, onSave) : null;
  const detail = (name: string): JSX.Element => <FunctionDetail name={name} columns={columns} writer={writer} onOpenSet={onOpenSet} />;
  const workflowFunctions = [SMART_FUNCTION, ...COMPONENT_NAMES, ...agents];

  const rows: TableRow[] = [];
  // A row per category, its functions under it only while it is open (`opened`): the sets name hundreds
  // of commands between them, and a row for each function and command, in every set's column, made the
  // page tens of thousands of views — Windows took minutes to let go of them when the page was left
  // (2026-12-05). In Execution, shell's commands are folded under shell, a program's subcommands under
  // the program (`commandProgramsOf`), and the runners under their group's line; each opens on its count.
  const lone = runners.filter((name) => name !== RUNNER_GROUP_SUBJECT);
  const runnerGroup = runners.includes(RUNNER_GROUP_SUBJECT) && lone.length > 0;
  const fnRow = (name: string, more: Partial<FnRow> = {}): FnRow => ({ kind: "fn", name, sub: isSubRow(name), defaults: defaultsSummary(name, writer), ...more });
  for (const category of TOOL_CATEGORIES) {
    const tools = toolsInCategory(category.id).map((spec) => spec.name);
    const execution = category.id === "execution";
    if (tools.length === 0 && !execution) continue;
    // What the category's bars count: its tools, and in Execution the runners' line and script — not the commands.
    const names = [...tools, ...(execution ? [...(runnerGroup ? [RUNNER_GROUP_SUBJECT] : runners), "script"] : [])];
    const open = opened.has(category.id);
    rows.push({ kind: "group", id: category.id, label: category.label, names, open });
    if (!open) continue;
    const shellOpen = !tools.includes(SHELL_TOOL) || commands.length === 0 || unfolded.has(SHELL_TOOL);
    for (const name of tools) rows.push(fnRow(name, name === SHELL_TOOL && commands.length > 0 ? { fold: { count: commands.length, noun: "commands", open: shellOpen } } : {}));
    if (!execution) continue;
    if (shellOpen) {
      for (const { program, own, subs } of programs) {
        if (subs.length < 2) {
          for (const name of [...(own ? [program] : []), ...subs]) rows.push(fnRow(name, { sub: true }));
          continue;
        }
        const unfoldedProgram = unfolded.has(program);
        rows.push(fnRow(program, { sub: true, fold: { count: subs.length, noun: "commands", open: unfoldedProgram } }));
        if (unfoldedProgram) for (const name of subs) rows.push(fnRow(name, { sub: true, deep: true }));
      }
    }
    if (runnerGroup) {
      const unfoldedRunners = unfolded.has(RUNNER_GROUP_SUBJECT);
      rows.push(fnRow(RUNNER_GROUP_SUBJECT, { sub: false, fold: { count: lone.length, noun: "runners", open: unfoldedRunners } }));
      if (unfoldedRunners) for (const name of lone) rows.push(fnRow(name, { sub: true }));
    } else for (const name of runners) rows.push(fnRow(name));
    rows.push(fnRow("script"));
  }
  const otherOpen = opened.has("other");
  rows.push({ kind: "group", id: "other", label: "Everything not listed", names: ["other"], open: otherOpen });
  if (otherOpen) rows.push(fnRow("other", { sub: false, defaults: "—", what: "an agent's own tools with no equal here, and MCP" }));

  return (
    <>
      <SettingsSection
        id="functions"
        title="Functions an agent calls"
        info="Each row is a tool an agent may call, and each column a permission set this layer can see; the cell is the mode that set gives it. A dash is a set that does not offer the tool — a call to it falls to that set's other line. An outlined cell is in a set this layer states. A category's bars say how each set splits its functions between allow, ask, smart and deny; the category opens to them. A function's row opens the function; a cell opens that set above. The commands the sets name are under shell, and a program's under the program: a count opens them."
        wide
      >
        {data === null ? <Hint card>Reading the permission sets…</Hint> : <FunctionsTable columns={columns} rows={rows} open={open} onToggle={toggle} onCategory={openCategory} onFold={fold} onOpenSet={onOpenSet} detail={detail} />}
      </SettingsSection>
      <SettingsSection
        id="workflow-functions"
        title="Functions a workflow calls"
        info="Gates, the permission judge, and an agent reached as a function. A workflow state calls these, not an agent, so no permission set lists them; what decides whether a run may call one is the default executor's rules, below."
      >
        <View flexDirection="column" gap={2}>
          {workflowFunctions.map((name, i) => {
            const isAgent = agents.includes(name) && !(COMPONENT_NAMES as readonly string[]).includes(name);
            return (
              <WorkflowFunction
                key={name}
                first={i === 0}
                name={name}
                what={isAgent ? "agent — delegate a state to that runtime" : (WORKFLOW_FUNCTION_WHAT[name] ?? "")}
                defaults={defaultsSummary(name, writer)}
                available={functionAllowed(rules, name)}
                open={open === name}
                onToggle={() => toggle(name)}
                detail={detail}
              />
            );
          })}
        </View>
        <FxRules>
          <Disclosure summary="Which of them a run may reach" desc={rulesWords(rules)}>
            <Hint>Walked in order, last match winning. Start with a baseline — everything or nothing — then add or subtract; the available column above is what they come to.</Hint>
            <RuleList
              rules={rules ?? []}
              known={[...BUILTIN_FUNCTIONS, ...agents.map((name) => ({ name, what: "agent — delegate this state to that runtime" }))]}
              disabled={busy}
              onChange={(next) => onRules(next.length > 0 ? next : undefined)}
            />
          </Disclosure>
        </FxRules>
      </SettingsSection>
    </>
  );
}

/** The rules under the list: padding 4 16 12. The --line above them is the card's own, between its children. */
function FxRules({ children }: { children: ReactNode }): JSX.Element {
  return (
    <View paddingTop={4} paddingHorizontal={16} paddingBottom={12}>
      {children}
    </View>
  );
}

/**
 * A table row: a category's (its functions' modes in each set, as a bar, opening to the functions), or a
 * function's. A program's folded row has `fold`; its subcommands, shown while it is open, are `deep`.
 */
type TableRow =
  | { kind: "group"; id: string; label: string; names: string[]; open: boolean }
  | { kind: "fn"; name: string; sub: boolean; defaults: string; what?: string; fold?: { count: number; noun: string; open: boolean }; deep?: boolean };
type FnRow = Extract<TableRow, { kind: "fn" }>;
type GroupRow = Extract<TableRow, { kind: "group" }>;

const CELL = { voice: "app", scale: 11.5 / 12.5 } as const;
/** A sub-row (a command's or a runner's, under its tool) is set smaller: 11/12.5. */
const SUB = { voice: "app", scale: 11 / 12.5 } as const;

/** The columns: the function's name, its defaults, then each set sharing what is left, never under SET_MIN. */
const NAME_W = 200;
const DEFAULTS_W = 72;
const SET_MIN = 58;

/** A set's head: its bucket's name over the first of the bucket's sets, then its own, up to two lines. */
function HeadCell({ column, first }: { column: SetColumn; first: boolean }): JSX.Element {
  return (
    <View alignItems="center" paddingTop={18} position="relative">
      {/* The bucket's name runs on over its other sets' heads, which leave it the room. */}
      {first ? (
        <Txt spec={{ voice: "data", scale: (10.5 / 12.5) * (12.5 / 12), weight: 600, lineHeight: 1.5 }} numberOfLines={1} position="absolute" top={0} left={4} width={160}>
          {column.bucket}
        </Txt>
      ) : null}
      <Txt spec={{ voice: "app", scale: 10.5 / 12.5, weight: 500, color: "dim" }} numberOfLines={2} textAlign="center">
        {column.name}
      </Txt>
    </View>
  );
}

/** A function's mode in one set, as a pill (the short words: `ask 3`), which opens that set. */
function Cell({ column, name, onOpenSet }: { column: SetColumn; name: string; onOpenSet: (id: string) => void }): JSX.Element {
  const t = useTokens();
  const { short, title, kind } = cellOf(column, name);
  const ground = kind === "allow" ? t.v("tint-ok") : kind === "deny" ? t.v("tint-bad") : kind === "fn" ? t.v("tint-accent") : kind === "none" || kind === "unavailable" ? "transparent" : t.v("panel-3");
  const ink = kind === "allow" ? "ok" : kind === "deny" ? "bad" : kind === "fn" ? "accent" : kind === "none" ? "rule" : kind === "unavailable" ? "tok-hint" : "text";
  return (
    <Press
      onPress={() => onOpenSet(column.id)}
      title={title}
      minWidth={40}
      maxWidth="100%"
      alignSelf="center"
      alignItems="center"
      justifyContent="center"
      paddingHorizontal={4}
      borderRadius={999}
      backgroundColor={ground as never}
      {...(kind === "unavailable" ? { borderWidth: 1, borderStyle: "dashed", borderColor: t.v("line") as never } : {})}
      {...(column.here && kind !== "none" ? (shadowOf(`inset 0 0 0 1.5px ${String(t.v("warn"))}`) as object) : {})}
    >
      {column.here && kind !== "none" ? <RingEdge shadow={`inset 0 0 0 1.5px ${String(t.v("warn"))}`} radius={999} /> : null}
      <Txt spec={{ voice: "app", scale: 10.5 / 12.5, lineHeight: 1.6, color: ink }} numberOfLines={1} textAlign="center">
        {short}
      </Txt>
    </Press>
  );
}

/**
 * A category's mode in one set, as a bar: how many of its functions the set allows (--ok), asks of
 * (--rule), hands to a function (--accent) and denies (--bad), in proportion, on --line for the ones it
 * does not offer. Six views at most, where a row of pills was one press and its words per function.
 */
function SplitBar({ column, names }: { column: SetColumn; names: readonly string[] }): JSX.Element {
  const t = useTokens();
  const split = modeSplitOf(column, names);
  const parts: Array<[number, unknown]> = [
    [split.allow, t.v("ok")],
    [split.ask, t.v("rule")],
    [split.fn, t.v("accent")],
    [split.deny, t.v("bad")],
    [split.none, "transparent"],
  ];
  return (
    <View height={8} borderRadius={3} overflow="hidden" flexDirection="row" backgroundColor={t.v("line") as never} alignSelf="stretch">
      {parts.map(([n, color], i) => (n > 0 ? <View key={i} flexGrow={n} flexBasis={0} backgroundColor={color as never} /> : null))}
    </View>
  );
}

/**
 * A function's name cell: the name (which opens the function), and on a program's folded row the count
 * of its subcommands, which opens or closes them. A program's subcommand is set in 28 (`deep`).
 */
function FnCell({ row, open, onToggle, onFold }: { row: FnRow; open: boolean; onToggle: () => void; onFold: () => void }): JSX.Element {
  const t = useTokens();
  const name = <FnName name={row.name} sub={row.sub} deep={row.deep === true} what={row.what} open={open} onToggle={onToggle} />;
  if (row.fold === undefined) return name;
  const { count, noun, open: unfolded } = row.fold;
  return (
    <View flexDirection="row" alignItems="center" gap={8} alignSelf="flex-start" maxWidth="100%">
      {name}
      <Press onPress={onFold} title={unfolded ? `Hide ${row.name}'s ${noun}` : `Show ${row.name}'s ${noun}`} {...({ "aria-expanded": unfolded } as object)} flexDirection="row" alignItems="center" gap={3} flexShrink={0}>
        {({ hovered }) => (
          <>
            <Txt spec={{ ...SUB, color: hovered ? "accent" : "dim" }} numberOfLines={1}>
              {`${count} ${noun}`}
            </Txt>
            <View width={12} height={12} transform={[{ rotate: unfolded ? "0deg" : "-90deg" }]}>
              <Icon name="chevron" size={12} color={String(t.v(hovered ? "accent" : "dim"))} />
            </View>
          </>
        )}
      </Press>
    </View>
  );
}

function FnName({ name, sub, deep = false, what, onToggle, open }: { name: string; sub: boolean; deep?: boolean; what?: string | undefined; onToggle: () => void; open: boolean }): JSX.Element {
  return (
    <Press onPress={onToggle} {...({ "aria-expanded": open } as object)} flexDirection="row" alignItems="baseline" gap={8} alignSelf="flex-start" flexShrink={1} minWidth={0} {...(deep ? { paddingLeft: 28 } : sub ? { paddingLeft: 16 } : {})}>
      {({ hovered }) => (
        <>
          <Txt spec={{ ...(sub ? SUB : CELL), weight: 500, color: hovered ? "accent" : "text" }} numberOfLines={1} flexShrink={0}>
            {name}
          </Txt>
          {what !== undefined ? (
            <Txt spec={{ ...(sub ? SUB : CELL), color: "dim" }} numberOfLines={1} flexShrink={1} minWidth={0}>
              {what}
            </Txt>
          ) : null}
        </>
      )}
    </Press>
  );
}

/**
 * The table: a row per category, each set's cell a bar of how the set splits the category's functions
 * between the modes; a category opens to its functions, a pill per set. Its columns are fixed — the
 * name and defaults at their widths, the sets sharing the rest — so nothing is measured: a table measured
 * first, each column as wide as its widest cell, drew every cell twice, and with every function and
 * command a row it was tens of thousands of views, which Windows took minutes to let go of when the page
 * was left (2026-12-05). Narrower than the sets need, it scrolls sideways.
 */
function FunctionsTable({ columns, rows, open, onToggle, onCategory, onFold, onOpenSet, detail }: { columns: SetColumn[]; rows: TableRow[]; open: string | null; onToggle: (name: string) => void; onCategory: (id: string) => void; onFold: (program: string) => void; onOpenSet: (id: string) => void; detail: (name: string) => JSX.Element }): JSX.Element {
  const t = useTokens();
  const [width, setWidth] = useState<number | undefined>(undefined);
  const starts = columns.map((column, i) => i === 0 || columns[i - 1]!.bucket !== column.bucket);
  const tableWidth = width === undefined ? undefined : Math.max(width, NAME_W + DEFAULTS_W + columns.length * SET_MIN);
  const line = edge(t, { bottom: 1 }) as object;
  /** A set's column: its share of the room, a --line on its left where its bucket starts. */
  const setCol = (c: number, pad = 5): object => ({ flexGrow: 1, flexBasis: 0, minWidth: SET_MIN, paddingHorizontal: pad, ...(starts[c] === true ? (edge(t, { left: 1 }) as object) : {}) });
  const groupRow = (row: GroupRow): JSX.Element => (
    <Press
      key={`g:${row.id}`}
      onPress={() => onCategory(row.id)}
      title={row.open ? `Close ${row.label}` : `Open ${row.label}: its functions in every set`}
      {...({ "aria-expanded": row.open } as object)}
      flexDirection="row"
      alignItems="center"
      {...line}
      box={({ hovered }: { hovered: boolean }) => ({ backgroundColor: row.open ? t.v("panel-2") : hovered ? t.v("fill-ghost-hover") : "transparent" })}
    >
      <View width={NAME_W + DEFAULTS_W} flexDirection="row" alignItems="center" gap={8} paddingVertical={8} paddingHorizontal={7}>
        <View width={12} height={12} transform={[{ rotate: row.open ? "0deg" : "-90deg" }]}>
          <Icon name="chevron" size={12} color={String(t.v("dim"))} />
        </View>
        <Txt spec={{ ...CELL, weight: 600 }} numberOfLines={1} flexShrink={1}>
          {row.label}
        </Txt>
        <Txt spec={{ ...SUB, color: "dim" }} numberOfLines={1} flexShrink={0}>
          {String(row.names.length)}
        </Txt>
      </View>
      {columns.map((column, c) => (
        <View key={column.id} {...setCol(c)} alignSelf="stretch" justifyContent="center">
          <SplitBar column={column} names={row.names} />
        </View>
      ))}
    </Press>
  );
  const fnRow = (row: FnRow): JSX.Element => (
    <View key={row.name}>
      <View flexDirection="row" alignItems="stretch" minHeight={26} {...line} backgroundColor={open === row.name ? (t.v("tint-accent") as never) : "transparent"}>
        <View width={NAME_W} paddingHorizontal={7} justifyContent="center" overflow="hidden">
          <FnCell row={row} open={open === row.name} onToggle={() => onToggle(row.name)} onFold={() => onFold(row.name)} />
        </View>
        <View width={DEFAULTS_W} paddingHorizontal={7} justifyContent="center">
          <Txt spec={{ voice: "app", scale: 10.5 / 12.5, color: "dim" }} numberOfLines={1}>
            {row.defaults}
          </Txt>
        </View>
        {columns.map((column, c) => (
          <View key={column.id} {...setCol(c, 3)} justifyContent="center">
            <Cell column={column} name={row.name} onOpenSet={onOpenSet} />
          </View>
        ))}
      </View>
      {open === row.name ? <View {...line}>{detail(row.name)}</View> : null}
    </View>
  );
  return (
    <View onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}>
      {tableWidth === undefined ? null : (
        <Sideways on={tableWidth > (width ?? 0)}>
          <View width={tableWidth} flexDirection="column">
            <View flexDirection="row" alignItems="flex-end" {...line} backgroundColor={t.v("panel-2") as never}>
              <View width={NAME_W} paddingHorizontal={7} paddingVertical={4}>
                <Txt spec={{ voice: "app", scale: 10.5 / 12.5, weight: 500, color: "dim" }}>Function</Txt>
              </View>
              <View width={DEFAULTS_W} paddingHorizontal={7} paddingVertical={4}>
                <Txt spec={{ voice: "app", scale: 10.5 / 12.5, weight: 500, color: "dim" }}>Defaults</Txt>
              </View>
              {columns.map((column, c) => (
                <View key={column.id} {...setCol(c, 1)} paddingVertical={4}>
                  <HeadCell column={column} first={starts[c]!} />
                </View>
              ))}
            </View>
            {rows.map((row) => (row.kind === "group" ? groupRow(row) : fnRow(row)))}
          </View>
        </Sideways>
      )}
    </View>
  );
}

/** The table's box: a sideways scroll view only while the table is wider than its column. */
function Sideways({ on, children }: { on: boolean; children: ReactNode }): JSX.Element {
  return on ? (
    <ScrollView horizontal style={PLAIN_SCROLLER as never} contentContainerStyle={PLAIN_SCROLLER as never}>
      {children}
    </ScrollView>
  ) : (
    <>{children}</>
  );
}

/** A function, opened: its defaults as rows of the schema form, and every permission set that uses it. */
function FunctionDetail({ name, columns, writer, onOpenSet }: { name: string; columns: SetColumn[]; writer: Writer | null; onOpenSet: (id: string) => void }): JSX.Element {
  const t = useTokens();
  const declared = defaultsSchemaOf(name);
  const schema = name === SMART_FUNCTION && declared !== undefined && writer !== null ? withNameSuggestions(declared, nameSuggestions(writer.effective)) : declared;
  const users = usersOf(name, columns);
  const title = (words: string): JSX.Element => <Txt spec={{ voice: "app", scale: 11.5 / 12.5, weight: 600 }}>{words}</Txt>;
  return (
    <View flexDirection="column" gap={8} paddingTop={10} paddingHorizontal={14} paddingBottom={14} maxWidth={740}>
      {schema !== undefined && writer !== null ? (
        <View>
          {title("Defaults")}
          <SchemaForm
            schema={schema}
            value={valueAt(writer.effective, `${DEFAULTS_BLOCK}.${name}`)}
            onChange={(next) => writer.set(`${DEFAULTS_BLOCK}.${name}`, next)}
            ctx={{ path: `${DEFAULTS_BLOCK}.${name}`, disabled: writer.locked, isSet: writer.stated, setAt: writer.set }}
          />
          {name === SMART_FUNCTION && showsDefaultPrompt(writer) ? (
            <View>
              <Txt spec={{ voice: "app", scale: 11 / 12.5, color: "dim" }}>The prompt it uses now — the one JaiRA ships. The call being judged is appended as JSON.</Txt>
              <RoundText
                spec={{ voice: "data", scale: 11 / 12, lineHeight: 1.55 }}
                marginTop={4}
                paddingVertical={10}
                paddingHorizontal={12}
                borderRadius={8}
                maxHeight={240}
                overflow="hidden"
                backgroundColor={t.v("panel-2") as never}
                {...(edge(t, { top: 1, right: 1, bottom: 1, left: 1 }) as object)}
              >
                {DEFAULT_SMART_PROMPT}
              </RoundText>
            </View>
          ) : null}
        </View>
      ) : (
        <Hint>{`No defaults — ${name === "other" ? "a set's other line is all there is to it" : "it takes nothing a layer could set"}.`}</Hint>
      )}
      {title("Used by")}
      {users.length === 0 ? (
        <Hint>{`No permission set this layer can see ${name === SMART_FUNCTION ? "hands a call to it" : "offers it"}.`}</Hint>
      ) : (
        <View flexDirection="column" gap={2}>
          {users.map((user) => (
            <View key={user.id} flexDirection="row" gap={10} alignItems="baseline">
              <Press onPress={() => onOpenSet(user.id)}>
                {({ hovered }) => (
                  <Txt spec={{ voice: "data", scale: 11 / 12, color: "accent" }} textDecorationLine={hovered ? "underline" : "none"}>
                    {user.id}
                  </Txt>
                )}
              </Press>
              <Txt spec={{ voice: "app", scale: 11 / 12.5, color: "dim" }}>{user.says}</Txt>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

/** One function a workflow calls: its name, what it does, its defaults, whether a run may reach it. */
function WorkflowFunction({
  first,
  name,
  what,
  defaults,
  available,
  open,
  onToggle,
  detail,
}: {
  first: boolean;
  name: string;
  what: string;
  defaults: string;
  available: boolean;
  open: boolean;
  onToggle: () => void;
  detail: (name: string) => JSX.Element;
}): JSX.Element {
  const t = useTokens();
  return (
    <View {...(first ? {} : (edge(t, { top: 1 }) as object))}>
      <Press
        onPress={onToggle}
        {...({ "aria-expanded": open } as object)}
        flexDirection="row"
        alignItems="center"
        gap={12}
        paddingVertical={9}
        paddingHorizontal={16}
        box={({ hovered }) => ({ backgroundColor: hovered ? t.v("fill-ghost-hover") : "transparent" })}
      >
        <Txt spec={{ voice: "app", scale: 13 / 12.5, weight: 500 }} minWidth={110} flexShrink={0}>
          {name}
        </Txt>
        <Txt spec={{ voice: "app", scale: 13 / 12.5, color: "dim" }} numberOfLines={1} flexGrow={1} flexShrink={1} flexBasis={0} minWidth={0}>
          {what}
        </Txt>
        <Txt spec={{ voice: "app", scale: 10.5 / 12.5, color: "dim" }} flexShrink={0}>
          {defaults}
        </Txt>
        <RoundText spec={{ voice: "app", scale: 10.5 / 12.5, lineHeight: 1.6, color: available ? "ok" : "bad" }} flexShrink={0} paddingHorizontal={7} borderRadius={999} backgroundColor={t.v(available ? "tint-ok" : "tint-bad") as never}>
          {available ? "available" : "not reachable"}
        </RoundText>
        <View width={14} height={14} flexShrink={0} transform={[{ rotate: open ? "0deg" : "-90deg" }]}>
          <Icon name="chevron" size={14} color={String(t.v("dim"))} />
        </View>
      </Press>
      {open ? <View {...(edge(t, { top: 1 }) as object)}>{detail(name)}</View> : null}
    </View>
  );
}

/** An ordered list of `everything` / `nothing` / `+name` / `-name`, last match winning — and a row to add one. */
export function RuleList({ rules, known, disabled, onChange }: { rules: string[]; known: Array<{ name: string; what: string }>; disabled: boolean; onChange: (next: string[]) => void }): JSX.Element {
  const t = useTokens();
  const [sign, setSign] = useState<"+" | "-">("-");
  const [name, setName] = useState("");
  const replace = (index: number, rule: string): void => onChange(rules.map((r, i) => (i === index ? rule : r)));
  const move = (index: number, by: number): void => {
    const next = [...rules];
    const target = index + by;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target]!, next[index]!];
    onChange(next);
  };
  const SIGNS: ReadonlyArray<readonly [string, string]> = [
    ["allow", "+"],
    ["deny", "-"],
  ];
  return (
    <View flexDirection="column" gap={8} width="100%">
      {rules.length === 0 ? <Hint>No rules — everything the workflow registers.</Hint> : null}
      <View flexDirection="column" gap={5}>
        {rules.map((rule, index) => {
          const parsed = parseFunctionRule(rule);
          const base = parsed?.kind === "everything" || parsed?.kind === "nothing";
          const kind = parsed?.kind ?? "bad";
          const ground = kind === "everything" || kind === "allow" ? t.v("tint-ok") : kind === "nothing" || kind === "deny" ? t.v("tint-bad") : kind === "bad" ? t.v("tint-warn") : t.v("panel");
          return (
            <View
              key={`${index}:${rule}`}
              flexDirection="row"
              alignItems="center"
              gap={6}
              flexWrap="wrap"
              paddingVertical={5}
              paddingHorizontal={8}
              borderRadius={lengthToken(t, "control-radius", 7)}
              backgroundColor={ground as never}
              {...(edge(t, { top: 1, right: 1, bottom: 1, left: 1 }) as object)}
            >
              <View width={18} height={18} borderRadius={999} alignItems="center" justifyContent="center" flexShrink={0} {...(edge(t, { top: 1, right: 1, bottom: 1, left: 1 }) as object)}>
                <Txt spec={{ voice: "app", scale: 10 / 12.5, color: "dim" }}>{String(index + 1)}</Txt>
              </View>
              {base ? (
                <Txt spec={{ voice: "data", scale: 1, weight: 600 }} flexGrow={1}>
                  {parsed?.kind === "everything" ? "everything" : "nothing"}
                </Txt>
              ) : (
                <>
                  <View width={86}>
                    <SelectInput fill value={parsed?.kind === "deny" ? "-" : "+"} options={SIGNS} disabled={disabled} onChange={(v) => replace(index, `${v}${parsed?.pattern ?? ""}`)} />
                  </View>
                  <View flexGrow={1} flexShrink={1} flexBasis={140} minWidth={110}>
                    <FormInput value={parsed?.pattern ?? ""} mono placeholder="name or pattern" disabled={disabled} onChange={(v) => replace(index, `${parsed?.kind === "deny" ? "-" : "+"}${v}`)} />
                  </View>
                </>
              )}
              <Button kind="ghost" disabled={disabled || index === 0} onPress={() => move(index, -1)} title="earlier">
                ↑
              </Button>
              <Button kind="ghost" disabled={disabled || index === rules.length - 1} onPress={() => move(index, 1)} title="later">
                ↓
              </Button>
              <Button kind="danger" disabled={disabled} onPress={() => onChange(rules.filter((_, i) => i !== index))}>
                Remove
              </Button>
            </View>
          );
        })}
      </View>
      <View flexDirection="row" alignItems="center" gap={6} flexWrap="wrap" paddingTop={4}>
        <Button kind="ghost" disabled={disabled} onPress={() => onChange([...rules, "everything"])}>
          + everything
        </Button>
        <Button kind="ghost" disabled={disabled} onPress={() => onChange([...rules, "nothing"])}>
          + nothing
        </Button>
        <SelectInput value={sign} options={SIGNS} disabled={disabled} onChange={(v) => setSign(v as "+" | "-")} />
        <SelectInput
          value=""
          options={[["— pick a function", ""], ...known.map((k): [string, string] => [`${k.name} — ${k.what}`, k.name])]}
          disabled={disabled}
          onChange={(v) => {
            if (v !== "") onChange([...rules, `${sign}${v}`]);
          }}
        />
        <View flexGrow={0} flexShrink={1} flexBasis={200}>
          <FormInput value={name} mono placeholder="…or type a name / pattern" disabled={disabled} onChange={setName} />
        </View>
        <Button
          disabled={disabled || name.trim().length === 0}
          onPress={() => {
            onChange([...rules, `${sign}${name.trim()}`]);
            setName("");
          }}
        >
          Add
        </Button>
      </View>
    </View>
  );
}
