/**
 * What a command does with its files, in a person's words (decision 0007 §4, amended 2026-12-30): the
 * approval card's "Describe pandoc…", the window it opens, and Settings → Tools → Commands you described.
 * A description allows nothing; it says which of a call's words are files, so the call is asked about by
 * the permissions those files need. Nothing here draws.
 */
import { CONFIG_LAYERS, describingRows, mergeConfigLayers, descriptionOf, type CommandDescription, type CommandPart, type CommandUses, type ConfigLayer, type ConfigView, type DescribeCommandRequest, type DescribingRow, type DescriptionReach, type FlagUse, type PathWrite, type PendingApproval } from "@jaira/shared/browser";

/** What a word may be, as the window offers it. */
export const USE_WORDS: Record<FlagUse, string> = {
  none: "not a file",
  read: "a file it reads",
  write: "a file it writes",
  "read-write": "a file it reads and writes",
  run: "code it reads and runs",
  switch: "takes no value",
};

export const REACH_WORDS: Record<DescriptionReach, string> = { conversation: "for this conversation", project: "for this project", everywhere: "for every project" };

/** What the card says of a command's files, and the words that open the window. */
export interface AboutCommand {
  /** Under its rows; absent where JaiRA knows the command and nobody described it. */
  text?: string;
  link: string;
  /** Beside the command's own words: it is known, so this is no part of the question. */
  quiet: boolean;
}

/**
 * Whether a waiting call's command can be described from its card: not where nothing would judge the call
 * again — one read back from the record, one a function asked about, one of no conversation.
 */
export function aboutCommandOf(pending: PendingApproval, part: CommandPart): AboutCommand | undefined {
  const { uses } = part;
  if (uses === undefined || pending.taskId === undefined || pending.recovered === true || pending.asker !== undefined) return undefined;
  // A call with no words has none to describe.
  if (uses.arguments.length === 0) return undefined;
  const name = uses.command;
  if (uses.by === undefined) return { text: `JaiRA does not know which files ${name} uses.`, link: `Describe ${name}\u2026`, quiet: false };
  const link = `What ${name} does\u2026`;
  return uses.by === "shipped" ? { link, quiet: true } : { text: `Files as you described ${name}, ${REACH_WORDS[uses.by]}`, link, quiet: true };
}

export interface DescribeRowView {
  key: string;
  text: string;
  /** Which words of any call it stands for, and why it is thought to be what it is. */
  how: string;
  use: FlagUse;
  options: ReadonlyArray<readonly [label: string, value: FlagUse]>;
}

export interface DescribeView {
  title: string;
  lead: string;
  rows: DescribeRowView[];
}

function howOf(row: DescribingRow, rows: readonly DescribingRow[]): string {
  const split = rows.some((each) => each.key === "first" || each.key === "last");
  const which = row.flag
    ? row.use === "switch" ? `the flag ${row.key}` : `the value of ${row.key}`
    : row.key === "first" ? "the first word" : row.key === "last" ? "the last word" : split ? "every other word" : "every word that is no flag";
  return row.guess !== undefined ? `${which} \u00b7 guessed: ${row.guess}` : which;
}

/** The window as it stands, with what was chosen in it. */
export function describeViewOf(uses: CommandUses, chosen: Readonly<Record<string, FlagUse>>): DescribeView {
  const rows = describingRows(uses, chosen);
  const { command, by } = uses;
  return {
    title: `What ${command} does with its files`,
    lead: `This describes ${command}. It allows nothing: the card still asks.${by === undefined ? " These are guesses." : by === "shipped" ? " This came with JaiRA; saving replaces it." : ""}`,
    rows: rows.map((row) => ({
      key: row.key,
      text: row.text,
      how: howOf(row, rows),
      use: row.use,
      options: (Object.keys(USE_WORDS) as FlagUse[]).filter((use) => use !== "switch" || row.flag).map((use) => [USE_WORDS[use], use] as const),
    })),
  };
}

/** A row set to something. Saying whether a flag takes a value moves the words round it, so what was said of those is let go. */
export function chooseUse(chosen: Readonly<Record<string, FlagUse>>, row: { key: string; use: FlagUse }, use: FlagUse): Record<string, FlagUse> {
  const moved = (row.use === "switch") !== (use === "switch");
  const kept = moved ? Object.fromEntries(Object.entries(chosen).filter(([key]) => key.startsWith("-"))) : chosen;
  return { ...kept, [row.key]: use };
}

/** What Save sends. */
export function describeRequestOf(pending: PendingApproval, uses: CommandUses, chosen: Readonly<Record<string, FlagUse>>, reach: DescriptionReach): DescribeCommandRequest {
  return { project: pending.project, taskId: pending.taskId!, command: uses.command, description: descriptionOf(uses, describingRows(uses, chosen)), reach };
}

/** What letting go of this conversation's word sends. */
export function forgetRequestOf(pending: PendingApproval, uses: CommandUses): DescribeCommandRequest {
  return { project: pending.project, taskId: pending.taskId!, command: uses.command, description: null, reach: "conversation" };
}

// --- Settings → Tools → Commands you described -----------------------------------------

export interface DescribedRow {
  command: string;
  /** `reads its words, writes -o`. */
  says: string;
  /** The page's own layer says it. */
  stated: boolean;
}

/**
 * What the settings come to at one layer: its own and those under it. A page about Shared is not about the
 * project that happens to be open, whose settings `ConfigView.effective` holds too.
 */
export function settledAt(config: ConfigView | null, layer: ConfigLayer): unknown {
  if (config === null) return {};
  return mergeConfigLayers([config.system ?? null, ...CONFIG_LAYERS.slice(0, CONFIG_LAYERS.indexOf(layer) + 1).map((each) => config[each])]) ?? {};
}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const commandsOf = (doc: unknown): Record<string, CommandDescription> => {
  const permissions = isObject(doc) ? doc["permissions"] : undefined;
  const commands = isObject(permissions) ? permissions["commands"] : undefined;
  return isObject(commands) ? (commands as Record<string, CommandDescription>) : {};
};

const DOES: Record<FlagUse, string> = { none: "", switch: "", read: "reads", write: "writes", "read-write": "reads and writes", run: "runs" };

/** A description in a line: what it reads, writes and runs, by which of its words. */
export function saysOf(description: CommandDescription): string {
  const by = new Map<string, string[]>();
  const add = (use: FlagUse | undefined, what: string): void => {
    if (use !== undefined && DOES[use] !== "") by.set(DOES[use], [...(by.get(DOES[use]) ?? []), what]);
  };
  const split = description.first !== undefined || description.last !== undefined;
  add(description.first, "its first word");
  add(description.words, split ? "its other words" : "its words");
  add(description.last, "its last word");
  for (const [flag, use] of Object.entries(description.flags ?? {})) add(use, flag);
  return by.size === 0 ? "uses no files" : [...by].map(([does, what]) => `${does} ${what.join(", ")}`).join(" \u00b7 ");
}

/** Every command the page's layer describes, or one under it does, by name. */
export function describedRowsOf(config: ConfigView | null, layer: ConfigLayer): DescribedRow[] {
  const stated = commandsOf(config?.[layer]);
  return Object.entries(commandsOf(settledAt(config, layer)))
    .map(([command, description]) => ({ command, says: saysOf(description), stated: Object.hasOwn(stated, command) }))
    .sort((a, b) => a.command.localeCompare(b.command));
}

/** The write that takes the layer's word on a command away. */
export const undescribeWrite = (command: string): PathWrite => [["permissions", "commands", command], undefined];
