/**
 * The permission set — what an agent may do, as one map from a SUBJECT to a MODE (decision 0007 §1).
 *
 * ```jsonc
 * { "read_file": "allow", "web_fetch": "ask", "shell": "deny", "git status": "allow", "other": "deny" }
 * ```
 *
 * Present means offered, with that mode. Absent means not offered. `other` is everything no entry
 * names. A value may be an object when whose code runs the tool is chosen too:
 * `{ "mode": "ask", "implementation": "native" }`.
 *
 * ## A line's value (decision 0023 §1)
 *
 *  - A STRING is a decision: `allow`, `ask`, `deny`, `unavailable` (the tool is not handed to the model
 *    at all — `UNAVAILABLE`), or any other non-empty string, which names a FUNCTION (`"web_fetch": "smart"`).
 *  - An OBJECT is either the entry wrapper `{ "mode": …, "implementation": "app" | "native" }` — an
 *    object whose keys are all among those two and which has at least one — or a PLACE MAP, place →
 *    decision: `"write_file": { "src": "allow", "infra": "deny", "**": "ask" }`. Any other object is a
 *    place map, so a path literally named `mode` is written `./mode`, and a place map that names `mode`
 *    or `implementation` beside other places is refused as the typo it almost always is. A map speaks
 *    only at its places; `**` is how it gives itself a default, and a map with no `**` has no mode of
 *    its own (`PermissionSetEntry.mode` absent — a call no place matches falls to a less specific line,
 *    §3.4). `unavailable` is never a place's decision. What a place IS belongs to the tool
 *    (`placeKindOf`, `ToolSpec.scope`), and a map on a line whose calls name no place is refused.
 *
 * ## Layers (decision 0023 §2)
 *
 * A set may be built from others: `{ "$ref": lower, …lines }` is the stack [lower, these lines], and a
 * file may name a whole stack, `"layers": [ref, …]`, oldest first, its own lines the newest. A stack is
 * merged LINE BY LINE, the newest saying ({@link mergePermissionMode}): a plain decision covers
 * everywhere and clears the places below it; a map over a plain decision makes that decision its `**`;
 * map over map combines, the same place taking the newer decision. A line a layer leaves out says
 * nothing and falls through. {@link resolvePermissionSetDecl} does that merge as it follows references;
 * `composePermissionSetLayers` (`permissionLayers.ts`) does it for a stack handed in, and keeps who set
 * each line and each place.
 *
 * The model itself — reading a set, merging layers, following references — is the framework's
 * (`@mist-weaver-framework/permissions`, moved 2026-12-14), bound here to JaiRA's vocabulary
 * (`permissionVocabulary.ts`). What stays is JaiRA's alone:
 *
 *  - {@link parsePermissionSet} reads the MAP an author writes in `environment.tools`;
 *  - {@link lowerStatePermissionSets} writes a state's maps out in the shape the upstream engine takes
 *    (`tools: string[]` + a `permissions` block), because the engine reads a non-array `tools` as a
 *    BINDING and refuses a map outright (`unrecognized binding form`);
 *  - {@link permissionSetOfEnvironment} reads that lowered shape back — what a loaded state, a message's
 *    inherited declaration and a run's resolved block all arrive as.
 *
 * A map is the only form of `tools`, and an authored `permissions` says nothing: a mode is an entry of
 * the permission set, and where it applies is a place map on its line. The linter refuses the rest,
 * the state table `permissions.scopes` included (decision 0023 §3.7).
 *
 * Pure: no filesystem and no upstream import, so the renderer can read a permission set too. Following a
 * `$ref` needs a file, and that is handed in as a {@link PermissionSetReader} — `@jaira/persistence` builds
 * one over the same reference resolver a workflow's other references use.
 *
 * ## The shell's entries
 *
 * A COMMAND subject (`git commit`, `git`) and `script` are kept on the {@link Permission set} and carried
 * through lowering under `permissions.subjects`, where the policy reads them at the moment a shell
 * line is decided: the line is taken apart and each part answers to its own subject (decision 0007
 * §4, `@jaira/runtime`'s `decideCommand`).
 *
 * The shell tool's OWN entry (`shell`) is the answer for "any other command" on such a line — not a
 * mode for the tool. So it lowers as `ask` in `permissions.tools` — no line runs before the host has
 * read it: the narrowing takes the line apart, and the approver JaiRA hands the engine lets a line
 * every part of which is allowed through without asking anybody — and its authored mode rides in
 * `subjects` beside the commands it stands behind. `"shell": "deny", "git status": "allow"` therefore
 * offers the shell and runs `git status`; every reader that wants the authored mode back goes through
 * {@link permissionSetOfEnvironment}.
 *
 * A shell the map denies OUTRIGHT — `"shell": "deny"` and no command subject or `script` that allows,
 * asks or names a function — is WITHHELD ({@link shellWithheld}): held as written, left off the
 * lowered list, `deny` at the gate, so an agent loses its own shell and codex's writing sandbox stays
 * off.
 *
 * ## A mode that is a function
 *
 * Any entry — a tool, a command, `script`, `shell`, `other` — may name a FUNCTION instead of a word:
 * `"shell": "smart"` (held in memory as a `FunctionMode`). It lowers as `ask` wherever the gate reads a
 * mode, and the reference rides in `permissions.functions`, by subject, which every lowered map
 * carries (empty when nothing is a function). The function is called per call — per PART of a shell
 * line — by the approver the host hands the engine, before any person is asked.
 *
 * ## An MCP server's tools
 *
 * `mcp__figma__get_code` is a line for one tool of a configured MCP server, and `mcp__figma` the
 * server's own line, standing for every tool of it no line names — bash's program groups again, for a
 * server (`./mcp`). Neither is offered: the agent the server is handed to calls the tool by that name,
 * and the line judges the call.
 *
 * ## What a run reads
 *
 * The engine hands a run's policy and its executor the state's RESOLVED block, host keys included
 * (upstream `literalPermissions` and `ExecServices.authored`, declarative-ai 3f5e5cc and later) — so
 * `subjects`, `source`, `implementations` and a written `other` reach a run exactly as they reach a
 * conversation turn, and `implementation: "native"` is honoured in a run too (`withAgentPermissionSet`).
 *
 * ## A state that declares no permission set
 *
 * A state whose `environment` chain names no permission set at all has said nothing about tools, which is
 * not the same statement as an empty map: an empty map offers nothing, and a delegated agent loses
 * every built-in; saying nothing leaves the agent as its executor built it, under the gate. Both
 * lower to a block with no tools in it, so a lowered map says it WAS one with {@link PERMISSION_SET_MARKERS},
 * two entries in `permissions.tools` that no tool is named by. A run reads them off the block it is
 * handed (`ExecServices.authored`); `permissions.tools` merges per key down the `environment` chain,
 * so a child that inherits its parent's map inherits its marks with it.
 */
import { INLINE_PERMISSION_SET } from "./commandParts";
import { isMcpSubject } from "./mcp";
import { parseRunnerSubject } from "./commandRunners";
import {
  decisionsOf,
  deniesOutright,
  functionLines,
  isPlainObject,
  linePlaces,
  loosestModeOf,
  MODE_WHEN_UNSET,
  OTHER_SUBJECT,
  PERMISSION_SET_REF_KEY,
  permissionSetFunctions,
  readDecision,
  toolImplementations,
  type PermissionSet,
  type PermissionSetDecl,
  type PermissionSetEntry,
  type PermissionSetEntryDecl,
  type PermissionSetIssue,
  type PermissionSetReader,
  type PermissionSetSource,
} from "@mist-weaver-framework/permissions";
import {
  gateModeOf,
  loosestMode,
  modeWord,
  type ChatSettings,
  type PermissionMode,
  type PermissionsDecl,
  type PermissionStackDecl,
  type ToolImplementation,
  type PermissionSetMode,
} from "./operationVocabulary";
import { resolvePermissionStack, stackDeclOf } from "./permissionLayers";
import { PLACE_ANYWHERE } from "./places";
import { parseToolFlagSubject } from "./toolFlags";
import { TOOL_SPEC_BY_NAME } from "./toolVocabulary";
import { JAIRA_PERMISSIONS } from "./permissionVocabulary";
/** The model bound to JaiRA's vocabulary, for the framework's permissions UI (`@mist-weaver-framework/settings-ui`). */
export { JAIRA_PERMISSIONS, JAIRA_PERMISSION_VOCABULARY } from "./permissionVocabulary";

// --- the framework's model -----------------------------------------------------

export {
  decisionsOf,
  functionLines,
  functionReferencesOf,
  INLINE_LAYER,
  isPermissionSetInstructionKey,
  linePlaces,
  loosestModeOf,
  mergeEntryDecl,
  mergePermissionMode,
  MODE_WHEN_UNSET,
  OTHER_SUBJECT,
  PERMISSION_SET_DESCRIPTION_KEY,
  PERMISSION_SET_DESCRIPTION_MAX,
  PERMISSION_SET_ICON_KEY,
  PERMISSION_SET_LAYERS_KEY,
  PERMISSION_SET_REF_KEY,
  permissionSetFunctions,
  permissionSetLayersOf,
  readDecision,
  strictestModeOf,
  toolImplementations,
  toolModes,
  UNSAVED_LAYER_PREFIX,
  UNSAVED_LAYERS_KEY,
  UNSAVED_NAME_KEY,
  unsavedKeyOf,
  withoutPlaces,
} from "@mist-weaver-framework/permissions";
export type {
  EntryParts,
  LineProvenance,
  PermissionSet,
  PermissionSetDecl,
  PermissionSetEntry,
  PermissionSetEntryDecl,
  PermissionSetIssue,
  PermissionSetLayerDecl,
  PermissionSetReader,
  PermissionSetSource,
  SubjectKind,
} from "@mist-weaver-framework/permissions";

/** What a subject names — see {@link jairaSubjectKindOf}. */
export const subjectKindOf = JAIRA_PERMISSIONS.subjectKindOf;
/** A subject as one spelling — two spellings of one command are one line, and a tool's old name is its new one. */
export const normalizeSubject = JAIRA_PERMISSIONS.normalizeSubject;
/** Read a RESOLVED map into a permission set, saying what is wrong with it. Never throws. */
export const parsePermissionSet = JAIRA_PERMISSIONS.parsePermissionSet;
/** One authored entry as its parts, whichever spelling it was written in. */
export const entryOfDecl = JAIRA_PERMISSIONS.entryOfDecl;
/** A line's value as AUTHORED — the inverse of reading one. */
export const modeDeclOf = JAIRA_PERMISSIONS.modeDeclOf;
/** An entry as AUTHORED: its mode, in the wrapper when the implementation is the agent's own. */
export const entryDeclOf = JAIRA_PERMISSIONS.entryDeclOf;
/** A stack of layers' lines, oldest first, merged line by line, with who set what. */
export const mergeLayerDecls = JAIRA_PERMISSIONS.mergeLayerDecls;
/** Follow a permission set node's references down to one plain map. */
export const resolvePermissionSetDecl = JAIRA_PERMISSIONS.resolvePermissionSetDecl;
/** Does the permission set HOLD this tool — is its line ticked? */
export const holdsTool = JAIRA_PERMISSIONS.holdsTool;
/** Every tool the permission set holds, served or not, in authored order. */
export const heldTools = JAIRA_PERMISSIONS.heldTools;
/** A permission set as the MAP an author would write. */
export const declOfPermissionSet = JAIRA_PERMISSIONS.declOfPermissionSet;


/** The subject that answers for RUNNING A FILE — `./x.sh`, `npm run build` (decision 0007 §4). */
export const SCRIPT_SUBJECT = "script";
/** The shell tool: its entry answers for any command no other entry names (decision 0007 §4). */
export const SHELL_TOOL = "shell";
/**
 * The subject that answers for SETTING AN ENVIRONMENT VARIABLE a program after it reads (decision 0007
 * §4, amended 2026-11-25 (latest)) — `export NODE_ENV=x`, `$env:X = …`, `X=1 cmd`, `set X=…`. Narrowed
 * by the variable's name as a command by its subcommand: `set_env NODE_ENV`, then `set_env`.
 */
export const SET_ENV_SUBJECT = "set_env";
/**
 * The subject that answers for a piece of a shell line the parser could NOT read — a construct it does
 * not model, a command it cannot vouch for. Nothing can be known about such a piece, so no command, tool
 * or `shell` line speaks for it and it asks; but a person may still answer it once and for all, as for
 * any other line: `"unparsed": "allow"` (or `"deny"`), or "for this run" at this width. Only its own line
 * answers it — never `shell` or `other`, which were written about commands that could be read — and
 * never a function. A deny from a line that does match the line stands over it.
 */
export const UNPARSED_SUBJECT = "unparsed";

/**
 * WRITTEN BY LOWERING, never authored: the two `permissions.tools` entries that say "this block was
 * a permission set MAP" rather than a state that declared none — see the module header. Not tools, never
 * offered, and stripped by every reader. A pair only because that is what every block lowered since
 * the migration carries; one would do, and changing it would turn every pinned snapshot's map into
 * a state that declared nothing. That is also why the two keys still say `toolset`: they are DATA in
 * every lowered block a snapshot froze, not a name, and the rename to "permission set" (2026-09-23)
 * stops at them.
 */
export const PERMISSION_SET_MARKERS: Readonly<Record<string, PermissionMode>> = { "jaira:toolset+": "allow", "jaira:toolset-": "deny" };

/** Is this `permissions.tools` key one of the {@link PERMISSION_SET_MARKERS} rather than a tool? */
export function isPermissionSetMarkKey(name: string): boolean {
  return Object.hasOwn(PERMISSION_SET_MARKERS, name);
}

/** Does a block in the upstream shape carry the marks a lowered MAP leaves? */
export function isLoweredPermissionSet(permissions: Pick<PermissionsDecl, "tools"> | undefined): boolean {
  const tools = permissions?.tools;
  return tools !== undefined && Object.entries(PERMISSION_SET_MARKERS).every(([name, mode]) => Object.hasOwn(tools, name) && tools[name] === mode);
}

/**
 * A conversation's permission set as its SETTINGS keep it (`ChatSettings.permissionSet`, decision 0023
 * §2.6, decision 0034): a reference to one set, or its STACK — the layers by reference (`layers`, oldest
 * first; the bottom one may come as `$ref`), its unsaved layers' lines by key (`$unsaved`), and the tools
 * layer's own lines beside them. References not yet followed — the service follows them
 * (`resolveChatPermissionStack`) before a turn runs, into a {@link PermissionSetDecl}.
 *
 * Spelled out (2026-11-24) because a workflow script is handed this type (`builtin/types/chat.ts`) and
 * its run checks a value against it: typed as the followed map, a stack's `layers` was refused.
 */
export type ChatPermissionSetDecl = string | ChatPermissionStackDecl;

/** {@link ChatPermissionSetDecl}'s stack. */
export interface ChatPermissionStackDecl {
  /** The layers by reference, oldest first: `layers[0]` the bottom — usually a preset. */
  layers?: string[];
  /** The bottom layer, as a set starts from another. */
  $ref?: string;
  /** The unsaved layers' lines, by the key `layers` names them by (`$unsaved/<key>`). */
  $unsaved?: Record<string, PermissionSetDecl>;
  /** The tools layer's own lines, by subject. */
  [subject: string]: PermissionSetEntryDecl | string[] | Record<string, PermissionSetDecl> | undefined;
}

// --- what consumers read -----------------------------------------------------

/**
 * The GRANT: the tools offered, in authored order. Command subjects and `script` are not tools.
 *
 * What is HANDED to somebody — the list lowering writes for the engine to resolve against the
 * registry, and the set `viewOfPermissionSet` calls held — so a tool that is named and not yet served
 * (`ToolSpec.unserved`) is never in it. {@link heldTools} is the list a person reads.
 */
export function offeredTools(permissionSet: PermissionSet): string[] {
  const withheld = shellWithheld(permissionSet);
  return heldTools(permissionSet).filter((name) => TOOL_SPEC_BY_NAME.get(name)?.unserved !== true && !(withheld && name === SHELL_TOOL));
}

/**
 * Is this map's shell HELD and yet handed to nobody — a shell the permission set denies outright?
 *
 * Present means offered, and a map's `shell` entry is the answer for "any other command" on a line
 * taken apart (decision 0007 §4). When that answer is `deny` and no command subject and no `script`
 * entry allows, asks or names a function, every line the shell could run is refused — or duplicates a
 * standard tool the permission set serves directly (`cat` is `read_file`). A runner line that lets a runner through
 * (`runner:*`) counts as allowing, since `bash -c "cat x"` is then a read. Offering such a shell is a door
 * with nothing behind it that a RUN cannot see is shut: the gate is told `ask`, and on codex a held
 * shell turns the writing sandbox on. So it is withheld: {@link offeredTools} leaves it
 * out, {@link gateToolModes} answers `deny` for it, and an agent loses its own shell with it. The
 * entry is still HELD — it is what the author wrote, and it is what a person reads and matches.
 *
 * "Denies" means at every place: a shell, command or `script` line any place of which lets something
 * through keeps the shell. An `unavailable` shell is not held at all, so it is not withheld either.
 */
export function shellWithheld(permissionSet: PermissionSet): boolean {
  const shell = Object.hasOwn(permissionSet.entries, SHELL_TOOL) ? permissionSet.entries[SHELL_TOOL] : undefined;
  if (shell === undefined || shell.kind !== "tool" || shell.unavailable === true || !deniesOutright(shell)) return false;
  // Only what a LINE can run keeps the shell: a command, or `script`. A tool, or an MCP server's
  // line, is judged by name and never reaches the shell.
  return Object.values(permissionSet.entries).every((entry) => (entry.kind !== "command" && entry.kind !== "script" && entry.kind !== "runner") || deniesOutright(entry));
}

/** What a tool's call no place of its line matches falls to: `other`, else {@link MODE_WHEN_UNSET}. */
function toolElsewhere(permissionSet: PermissionSet): PermissionSetMode {
  return permissionSet.other ?? MODE_WHEN_UNSET;
}

/** Is this one of the lines a shell line's PARTS answer to — a command, `script`, a runner line, or the shell's own? */
function isShellLine(subject: string, entry: PermissionSetEntry): boolean {
  return entry.kind === "command" || entry.kind === "script" || entry.kind === "runner" || subject === SHELL_TOOL;
}

/**
 * Does the set say anything a shell line's parts answer to — a command, `script` or runner line, or
 * the shell's own, with a mode or with places? What decides whether a line is judged by the set at
 * all (`shellPermissionSetOf` in `@jaira/runtime`), and whether lowering writes `subjects`.
 */
export function holdsShellLines(permissionSet: PermissionSet): boolean {
  return Object.entries(permissionSet.entries).some(
    ([subject, entry]) => isShellLine(subject, entry) && entry.unavailable !== true && (entry.mode !== undefined || (entry.places !== undefined && Object.keys(entry.places).length > 0)),
  );
}

/**
 * The tools' modes as the GATE takes them: each line's LOOSEST answer ({@link loosestModeOf} —
 * decision 0023 §3.10), a function as `ask` (see `gateModeOf`), and the shell's entry as `ask` whatever
 * it says — or `deny` where the shell is withheld ({@link shellWithheld}), since there is then no line
 * to read.
 *
 * Any other mode would answer for the shell before its line was read — `deny` would refuse the
 * `git status` the same permission set allows, `allow` would pre-approve a delegated agent's shell so that
 * no line was ever judged at all. `ask` reaches the host with the line in hand, every time: the
 * narrowing takes it apart, and the approver the host hands the engine runs the functions it names
 * and lets through, without asking anybody, a line every part of which the permission set allows. The
 * authored mode is not lost: it is the `shell` subject a part falls to ({@link shellSubjects}).
 */
export function gateToolModes(permissionSet: PermissionSet): Record<string, PermissionMode> {
  const modes: Record<string, PermissionMode> = {};
  for (const [name, entry] of Object.entries(permissionSet.entries)) {
    if (entry.kind !== "tool") continue;
    let mode = loosestModeOf(entry, toolElsewhere(permissionSet));
    // A tool refined by FLAG lines (decision 0032, ruling 1a) is handed the loosest of them all, as a
    // line with places is: the narrowing brings each call down to the line it matches, and only tightens
    // — `list_processes: ask` beside `list_processes --scope=session: allow` lets a session's list
    // through without asking only if the gate does not ask first.
    for (const [, line] of flagLinesOf(permissionSet, name)) {
      const flagged = loosestModeOf(line, toolElsewhere(permissionSet));
      if (mode !== undefined && flagged !== undefined) mode = loosestMode(mode, flagged);
    }
    if (mode !== undefined) modes[name] = gateModeOf(mode);
  }
  // A withheld shell has no line to read: nothing is offered, and the gate refuses it by name.
  if (Object.hasOwn(modes, SHELL_TOOL)) modes[SHELL_TOOL] = shellWithheld(permissionSet) ? "deny" : "ask";
  return modes;
}

/**
 * A tool's FLAG lines (decision 0032, ruling 1a) — `list_processes --scope=user`, `shell
 * --run_in_background` — as [subject, entry], in authored order: those a call's ARGUMENTS are matched
 * against. A shell flag line that goes on to name a command (`shell --run_in_background npm run dev`) is
 * not among them: it is a command line under the flag, which the shell's judge reads.
 */
export function flagLinesOf(permissionSet: PermissionSet, tool: string): Array<[string, PermissionSetEntry]> {
  return Object.entries(permissionSet.entries).filter(([subject, entry]) => {
    if (entry.kind !== "tool-flag" || entry.unavailable === true) return false;
    const parsed = parseToolFlagSubject(subject);
    return parsed?.tool === tool && parsed.command === undefined;
  });
}

/** Does any line of the set refine `tool` by its arguments? */
export function hasFlagLines(permissionSet: PermissionSet, tool: string): boolean {
  return flagLinesOf(permissionSet, tool).length > 0;
}

/**
 * Every flag line's OWN mode, by subject — the shell's command-naming ones among them — as
 * {@link toolModes} gives a tool's: what a shell line's judge reads `shell --run_in_background …` from.
 */
export function flagLineModes(permissionSet: PermissionSet): Record<string, PermissionSetMode> {
  const out: Record<string, PermissionSetMode> = {};
  for (const [subject, entry] of Object.entries(permissionSet.entries)) {
    if (entry.kind === "tool-flag" && entry.mode !== undefined) out[subject] = entry.mode;
  }
  return out;
}

/**
 * Every flag line's mode as the lowered block carries it: at its loosest ({@link loosestModeOf}), a
 * function as `ask`, under its own subject in `permissions.tools` — where no tool is called by that
 * name, so the upstream gate never reads it, and {@link permissionSetOfEnvironment} reads it back as the
 * flag line it is. Its places, and a function it names, ride in `places` and `functions` as any line's do.
 */
function flagLineGateModes(permissionSet: PermissionSet): Record<string, PermissionMode> {
  const out: Record<string, PermissionMode> = {};
  for (const [subject, entry] of Object.entries(permissionSet.entries)) {
    if (entry.kind !== "tool-flag" || entry.unavailable === true) continue;
    const mode = loosestModeOf(entry, toolElsewhere(permissionSet));
    if (mode !== undefined) out[subject] = gateModeOf(mode);
  }
  return out;
}

/**
 * Every MCP line's mode as the gate takes it — a function as `ask`, a line with places at its loosest
 * ({@link loosestModeOf}). An `unavailable` MCP line is `deny`: until what an agent is handed reads it
 * (decision 0023 §3.9), refusing every call is the nearest the gate can come to the tool not being
 * there — and dropping the line would let the server's line, or `other`, answer for it. See
 * {@link permissionsOfPermissionSet}.
 */
export function mcpGateModes(permissionSet: PermissionSet): Record<string, PermissionMode> {
  const out: Record<string, PermissionMode> = {};
  for (const [subject, entry] of Object.entries(permissionSet.entries)) {
    if (entry.kind !== "mcp") continue;
    if (entry.unavailable === true) {
      out[subject] = "deny";
      continue;
    }
    const mode = loosestModeOf(entry, toolElsewhere(permissionSet));
    if (mode !== undefined) out[subject] = gateModeOf(mode);
  }
  return out;
}

/**
 * What a shell line's parts answer to beyond the standard tools: the command subjects, `script`, and
 * the shell's own entry (`shell`) as the mode for any other command — see the module header.
 *
 * Each line's OWN mode — its plain decision or its `**` — as {@link toolModes} gives a tool's: a line
 * with places and no `**` has none here, and its places ({@link linePlaces}) are read beside this by
 * `decideCommand`, which takes a part no place matches to the next less specific line.
 */
export function shellSubjects(permissionSet: PermissionSet): Record<string, PermissionSetMode> {
  const out: Record<string, PermissionSetMode> = {};
  for (const [subject, entry] of Object.entries(permissionSet.entries)) {
    if (isShellLine(subject, entry) && entry.mode !== undefined) out[subject] = entry.mode;
  }
  return out;
}

/**
 * The permission set as the `permissions` block the upstream gate takes (`createToolGate`'s `authored`).
 *
 * `default` is never written: every offered tool carries its own mode by now, and what `default`
 * used to answer for a name nobody registered is what `other` says. A function is `ask` wherever the
 * block says a mode, and named in `functions` — see `PermissionsDecl.functions` for why that key is on
 * every lowered map.
 *
 * A line's PLACES (decision 0023 §3) ride in `places`, on every lowered map (empty when no line has
 * any), each line's whole map as authored with its own mode as `**` — see `PermissionsDecl.places`.
 * The gate is handed each tool line at its LOOSEST answer ({@link gateToolModes}, §3.10), `subjects`
 * a shell line's own mode where it has one, and the narrowing and `decideCommand` read the places to
 * tighten each call to its own answer. `subjects` is written whenever the set has a line a shell
 * line's parts answer to ({@link holdsShellLines}) — `{}` for a set whose only such line is a place map
 * with no `**` — since its presence is what says the set judges a shell line at all.
 */
export function permissionsOfPermissionSet(permissionSet: PermissionSet, source?: string | undefined, stack?: PermissionStackDecl | undefined): PermissionsDecl {
  const subjects: Record<string, PermissionMode> = {};
  for (const [subject, mode] of Object.entries(shellSubjects(permissionSet))) subjects[subject] = gateModeOf(mode);
  const hasSubjects = holdsShellLines(permissionSet);
  // A MAP leaves its marks, so a run can tell it from a state that declared none. See the module
  // header and {@link PERMISSION_SET_MARKERS}.
  //
  // An MCP line (`mcp__figma__get_code`, `mcp__figma`) lowers into `tools` too, at its gate mode: the
  // gate reads a tool's line by the name the agent calls it, and a server's line is asked by the
  // server's name for a tool no line names (`@jaira/runtime`'s `translatedGate`). None of them is in
  // the lowered LIST — nothing JaiRA registers is offered under them — so reading the block back finds
  // them as MCP entries ({@link permissionSetOfEnvironment}).
  //
  // A FLAG line (`shell --run_in_background`, `list_processes --scope=user`) lowers into `tools` under its
  // own subject the same way: no tool is called by that name, so the gate never reads it, and the
  // narrowing and the shell's judge read it back from the block (decision 0032, ruling 1a).
  const tools = { ...gateToolModes(permissionSet), ...mcpGateModes(permissionSet), ...flagLineGateModes(permissionSet), ...PERMISSION_SET_MARKERS };
  // ALWAYS written, empty when every held tool is ours. Upstream merges `permissions` per key down the
  // `environment` chain, so a child whose map chose no implementation and so wrote no key inherited its
  // parent's whole `implementations` — a parent's `grep: native` kept claude's `Grep` on a child whose
  // own line said nothing of the kind. A map is the whole statement of what a state holds and whose code
  // serves it (decision 0007 §1); an empty key replaces the parent's.
  const implementations = toolImplementations(permissionSet);
  // Where the lines came from is what "add to the permission set" writes into — for a shell line's
  // parts, and for an MCP call, which is judged by name and answered the same way.
  const named = hasSubjects || Object.keys(mcpGateModes(permissionSet)).length > 0;
  return {
    ...(Object.keys(tools).length > 0 ? { tools } : {}),
    ...(permissionSet.other !== undefined ? { other: gateModeOf(permissionSet.other) } : {}),
    ...(hasSubjects ? { subjects } : {}),
    ...(named && source !== undefined ? { source } : {}),
    functions: permissionSetFunctions(permissionSet),
    // ALWAYS written, for the reason `implementations` and `functions` are.
    places: loweredPlaces(permissionSet),
    implementations,
    // Who said each line (decision 0023 §2.7), when the caller composed a stack — a state's lowering
    // always does, so a child's map never names its parent's layers.
    ...(stack !== undefined ? { stack } : {}),
  };
}

/**
 * Every line with places, as `PermissionsDecl.places` carries it: the whole map in authored words, the
 * own mode as `**`.
 *
 * And every tool refined by FLAG lines (decision 0032, ruling 1a), places or not: its `tools` mode is the
 * gate's loosest over its flag lines ({@link gateToolModes}), never its own — the case `places` exists
 * for, "where a line's gate mode is not its own, this is the line" — so its own mode rides here as `**`,
 * and {@link permissionSetOfEnvironment} reads the bare line back as it was written.
 */
function loweredPlaces(permissionSet: PermissionSet): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  const placed = linePlaces(permissionSet);
  for (const [subject, entry] of Object.entries(permissionSet.entries)) {
    const places = Object.hasOwn(placed, subject) ? placed[subject]! : undefined;
    const refined = entry.kind === "tool" && entry.unavailable !== true && entry.mode !== undefined && hasFlagLines(permissionSet, subject);
    if (places === undefined && !refined) continue;
    const map: Record<string, string> = entry.mode !== undefined ? { [PLACE_ANYWHERE]: modeWord(entry.mode) } : {};
    for (const [place, mode] of Object.entries(places ?? {})) map[place] = modeWord(mode);
    out[subject] = map;
  }
  return out;
}

/**
 * Read a block in the UPSTREAM shape back into a permission set — the inverse of {@link lowerPermissionSet}.
 *
 * What a loaded state holds is always this shape, so this is how the chat path and a run get from a
 * state's environment to the one map:
 *
 *  - every listed tool is an offered entry, at its `permissions.tools` mode — none where the block
 *    gives none (the always-granted tools of a turn that declared no permission set);
 *  - a `permissions.tools` mode for a tool the list does not offer is an un-offered entry
 *    ({@link PermissionSetEntry.offered});
 *  - `other`, and the carried `subjects` and `implementations`, come back as what they were — the
 *    shell's entry at its AUTHORED mode, which lowering carried in `subjects` beside the `ask` (or
 *    the withheld shell's `deny`) it wrote for the gate;
 *  - a subject `functions` names comes back as that function, over the `ask` the gate was told;
 *  - a line `places` carries comes back as its place map, its own mode the map's `**` (or none), over
 *    the loosest mode the gate was told — a function at a place by its name.
 *
 * `implementations` is the composer's map, folded over the block's own.
 */
export function permissionSetOfEnvironment(
  tools: readonly string[] | undefined,
  permissions?: PermissionsDecl | undefined,
  implementations?: Readonly<Record<string, ToolImplementation>> | undefined,
): PermissionSet {
  const entries: Record<string, PermissionSetEntry> = {};
  const own = <T>(map: Readonly<Record<string, T>> | undefined, name: string): T | undefined =>
    map !== undefined && Object.hasOwn(map, name) ? map[name] : undefined;
  const chosen = { ...permissions?.implementations, ...implementations };
  for (const name of tools ?? []) {
    const mode = own(permissions?.tools, name);
    const implementation = own(chosen, name);
    entries[name] = { kind: "tool", ...(mode !== undefined ? { mode } : {}), ...(implementation !== undefined ? { implementation } : {}) };
  }
  for (const [name, mode] of Object.entries(permissions?.tools ?? {})) {
    if (Object.hasOwn(entries, name) || isPermissionSetMarkKey(name)) continue;
    // An MCP line is never listed — nothing JaiRA registers is offered under it — so its mode here IS
    // the line, not a tool held back.
    // A FLAG line is never listed either: it offers nothing, and refines the tool its bare line holds.
    entries[name] = isMcpSubject(name) ? { kind: "mcp", mode } : subjectKindOf(name) === "tool-flag" ? { kind: "tool-flag", mode } : { kind: "tool", mode, offered: false };
  }
  for (const [subject, mode] of Object.entries(permissions?.subjects ?? {})) {
    const held = Object.hasOwn(entries, subject) ? entries[subject] : undefined;
    if (subject === SHELL_TOOL) {
      // The shell's entry was lowered as `ask` (or, WITHHELD — {@link shellWithheld} — left off the
      // list with the gate's `deny`, and held all the same); its authored mode is the one carried
      // here. A block that carries the shell's mode and holds no entry for it keeps it un-offered.
      if (held === undefined) {
        entries[subject] = { kind: "tool", mode, offered: false };
      } else {
        const { offered, ...entry } = held;
        const restored = { ...entry, mode } as PermissionSetEntry;
        // Off the list because it is WITHHELD — it denies outright — the entry is still held, as written.
        // Off it because the tools picked leave it out (a composer's ticks), it is not offered: a mode
        // the set writes for it does not tick it again.
        entries[subject] = offered === false && !deniesOutright(restored) ? { ...restored, offered: false } : restored;
      }
      continue;
    }
    if (held !== undefined) continue;
    entries[subject] = { kind: subject === SCRIPT_SUBJECT ? "script" : parseRunnerSubject(subject) !== undefined ? "runner" : "command", mode };
  }
  // A function was lowered as `ask` wherever a mode is written; the reference is what it was.
  let other: PermissionSetMode | undefined = permissions?.other;
  for (const [subject, reference] of Object.entries(permissions?.functions ?? {})) {
    if (typeof reference !== "string" || reference.length === 0) continue;
    if (subject === OTHER_SUBJECT) {
      other = { function: reference };
      continue;
    }
    const held = Object.hasOwn(entries, subject) ? entries[subject] : undefined;
    if (held !== undefined) entries[subject] = { ...held, mode: { function: reference } };
  }
  // A line with places IS its map (`PermissionsDecl.places`): the mode `tools` gave it is the gate's
  // loosest, never the line's own, which is the map's `**` — or none.
  for (const [subject, map] of Object.entries(permissions?.places ?? {})) {
    if (map === null || typeof map !== "object") continue;
    let mode: PermissionSetMode | undefined;
    const places: Record<string, PermissionSetMode> = {};
    for (const [place, word] of Object.entries(map)) {
      const read = readDecision(word);
      if ("error" in read || "unavailable" in read) continue;
      if (place === PLACE_ANYWHERE) mode = read.mode;
      else places[place] = read.mode;
    }
    const held = Object.hasOwn(entries, subject) ? entries[subject] : undefined;
    const kind = subjectKindOf(subject);
    const base: PermissionSetEntry =
      held !== undefined
        ? held
        : kind === "command" || kind === "script" || kind === "runner" || kind === "tool-flag"
          ? { kind }
          : { kind: "tool", offered: false };
    const { mode: _lowered, places: _places, ...rest } = base;
    entries[subject] = { ...rest, ...(mode !== undefined ? { mode } : {}), ...(Object.keys(places).length > 0 ? { places } : {}) };
  }
  return { entries, ...(other !== undefined ? { other } : {}) };
}

// --- lowering: a map-form state, in the shape the engine takes ----------------

/** The two fields of a block a permission set lowers into. */
export interface LoweredPermissionSet {
  tools: string[];
  permissions?: PermissionsDecl;
}

/**
 * One permission set, as `tools: string[]` and a `permissions` block. Nothing of a block's own authored
 * `permissions` survives beside it: an author writes nothing there (`PermissionsDecl`).
 */
export function lowerPermissionSet(permissionSet: PermissionSet, source?: string | undefined, stack?: PermissionStackDecl | undefined): LoweredPermissionSet {
  const permissions = permissionsOfPermissionSet(permissionSet, source, stack);
  return { tools: offeredTools(permissionSet), ...(Object.keys(permissions).length > 0 ? { permissions } : {}) };
}

/** An issue against one state file, with the path where it was written. */
export interface StatePermissionSetIssue extends PermissionSetIssue {
  stateId: string;
}

/**
 * Is this `tools` value a PERMISSION_SET, as against the other things the position can hold?
 *
 *  - an ARRAY is the list form, which is gone — {@link lowerStatePermissionSets} refuses it;
 *  - an object carrying a `$`-instruction other than `$ref` (`$expr`, `$any`, `$binding`, …) is a
 *    binding or a scoped name, and is the engine's;
 *  - a string, or a `$ref`, that is NOT written as a path (`review`, as against `$/permission-sets/…`,
 *    `./x`, `a/b`) is a scoped NAME (NAMES.md §6), and is the engine's too.
 *
 * Everything else — a plain map, a path reference, a path `$ref` with siblings — is a permission set.
 */
function isPermissionSetNode(value: unknown): boolean {
  const pathLike = (s: string): boolean => s.startsWith("$") || s.includes("/") || s.startsWith(".");
  if (typeof value === "string") return pathLike(value);
  if (Array.isArray(value)) return false;
  if (!isPlainObject(value)) return false;
  for (const key of Object.keys(value)) if (key.startsWith("$") && key !== PERMISSION_SET_REF_KEY) return false;
  const reference = value[PERMISSION_SET_REF_KEY];
  return reference === undefined || (typeof reference === "string" && pathLike(reference));
}

/**
 * Lower every permission set in one state file, returning the file the engine is handed and what was wrong.
 *
 * The positions are the ones an `environment` block can sit in: the state's own `environment`, its
 * `operation`, and each child MOUNT's `environment` (§6.1).
 *
 * A block brought in whole by a reference — `"environment": "$/lib/env"`, or
 * `{ "$ref": "$/lib/env", …siblings }` with no `tools` of its own — is OPENED: the reference is
 * followed through `read`, down every reference its target starts from, to the `tools` and
 * `permissions` the block holds once expanded (the nearest `tools` wins whole and `permissions` merges
 * per key, as the engine's own `$ref` merge does). A permission set there lowers exactly as one written on
 * the state, and a permission set reference inside the target resolves from the target's file. The block
 * stays the reference it was — so every other field of the target, and every relative reference in
 * it, still means what it means where it lives — and the lowered `tools` and `permissions` ride
 * beside it as siblings, which the engine's `$ref` merge lets win: a sibling `tools` list REPLACES the
 * target's map, and the sibling `permissions` override the target's per key. A referenced block with
 * no permission set, or a reference that cannot be followed here, is left as it was for the engine, whose own
 * expansion reports a reference that names nothing.
 *
 * A file with no permission set in it comes back as the SAME object, untouched.
 *
 * The old forms are ERRORS: `tools` as a LIST (written, or in a file a reference names), and a
 * `permissions` block that says `tools`, `default`, `other` or `profile` — each was a mode, and a mode
 * is an entry of the map now (`default` is its `other`; a profile is the `deny` entries it meant) — or
 * `scopes`, the state table, whose places are a line's place map now (decision 0023 §3.7). A list
 * lowers to an empty map and the old keys are dropped, so a tolerant caller can go on.
 *
 * On an error the node lowers to what could be read (nothing, for a broken reference), so a tolerant
 * caller — the lint surface — can go on to load the rest; a strict one throws on the issues.
 *
 * `checkFunction`, when given, is asked about every function a permission set names — once per reference
 * per block — and what it answers is an ERROR at each entry naming it: a permission function that
 * does not resolve (a typo, a module nobody approved) must stop a run before it starts, not surface at
 * the first tool call. `@jaira/persistence` answers it by loading the call the way a run will.
 */
export function lowerStatePermissionSets(
  stateId: string,
  def: unknown,
  read: PermissionSetReader,
  checkFunction?: ((reference: string, stateId: string) => string | undefined) | undefined,
  /**
   * Each bucket's STANDING layers (`config.permissions.layers`, decision 0023 §2.6 step 2): laid over
   * the set a state names, by that set's bucket, and under the state's own lines. A map written on the
   * state names no bucket and takes none.
   */
  standing?: Readonly<Record<string, readonly string[]>> | undefined,
): { def: unknown; issues: StatePermissionSetIssue[] } {
  const issues: StatePermissionSetIssue[] = [];
  if (!isPlainObject(def)) return { def, issues };

  /**
   * One permission set node and the `permissions` beside it, lowered. `from` is the id a reference in the
   * node is relative to — the state's, or the referenced block's file — and `within` names that
   * block's reference in a message.
   */
  const lowerNode = (node: unknown, own: unknown, from: string, at: string, within: string | undefined): LoweredPermissionSet => {
    const modeKeys = isPlainObject(own) ? MODE_KEYS.filter((key) => own[key] !== undefined) : [];
    const found: PermissionSetIssue[] = [];
    let permissionSet: PermissionSet = { entries: {} };
    let stack: PermissionStackDecl | undefined;
    if (Array.isArray(node)) {
      found.push({ path: "", message: MAP_FORM_MESSAGE, severity: "error" });
    } else {
      // A reference that names a LIST fragment (`["shell"]` in a file) is the list form by reference.
      const reference = typeof node === "string" ? node : (node as Record<string, unknown>)[PERMISSION_SET_REF_KEY];
      let listed = false;
      if (typeof reference === "string") {
        try {
          listed = Array.isArray(read(reference, from).value);
        } catch {
          // Reported below, by the resolution that fails the same way.
        }
      }
      if (listed) {
        found.push({ path: "", message: `'${String(reference)}' names a list — ${MAP_FORM_MESSAGE}`, severity: "error" });
      } else {
        // The stack the node is (decision 0023 §2.6): the set it names, the bucket's standing layers,
        // the rest it names, its own lines — merged as `resolvePermissionSetDecl` merges, and who set
        // each line kept for the rows that name it.
        const resolved = resolvePermissionStack(node, read, from, found, { standing });
        const parsed = parsePermissionSet(resolved?.decl ?? {});
        if (resolved !== undefined) found.push(...parsed.issues);
        permissionSet = parsed.permissionSet;
        if (resolved !== undefined) stack = stackDeclOf(resolved);
      }
    }

    if (own !== undefined && !isPlainObject(own)) {
      found.push({ path: "", message: "a permission set cannot sit beside a bound or referenced `permissions` — write its modes as entries", severity: "error" });
    } else if (own !== undefined && modeKeys.length > 0) {
      found.push({ path: "", message: modeKeysMessage(modeKeys), severity: "error" });
    }
    if (checkFunction !== undefined) {
      const answered = new Map<string, string | undefined>();
      for (const [subject, reference] of functionLines(permissionSet)) {
        if (!answered.has(reference)) answered.set(reference, checkFunction(reference, stateId));
        const problem = answered.get(reference);
        if (problem !== undefined) found.push({ path: subject, message: `the function '${reference}' does not resolve: ${problem}`, severity: "error" });
      }
    }
    for (const issue of found) {
      issues.push({
        ...issue,
        ...(within !== undefined ? { message: `in the block '${within}' names: ${issue.message}` } : {}),
        stateId,
        path: issue.path === "" ? `${at}.tools` : `${at}.tools.${issue.path}`,
      });
    }
    // Where the shell's subjects came from, written beside them — see `PermissionsDecl.source`. A
    // bare reference names a FILE; a map, and a `$ref` that says more, are written where they stand.
    return lowerPermissionSet(permissionSet, typeof node === "string" ? node : INLINE_PERMISSION_SET, stack);
  };

  const lowerBlock = (block: unknown, at: string): unknown => {
    const reference = blockReference(block);
    if (reference !== undefined && !(isPlainObject(block) && block["tools"] !== undefined)) return lowerReferenced(block, reference, at);
    if (!isPlainObject(block)) return block;
    const node = block["tools"];
    const own = block["permissions"];
    if (!Array.isArray(node) && !isPermissionSetNode(node)) {
      // No permission set here. A `permissions` block that says modes is refused, and the modes dropped.
      const modeKeys = isPlainObject(own) ? MODE_KEYS.filter((key) => own[key] !== undefined) : [];
      if (modeKeys.length === 0) return block;
      issues.push({ stateId, path: `${at}.permissions`, message: modeKeysMessage(modeKeys), severity: "error" });
      const { permissions: _permissions, ...others } = block;
      const kept = withoutModeKeys(own as Record<string, unknown>);
      return { ...others, ...(Object.keys(kept).length > 0 ? { permissions: kept } : {}) };
    }
    const lowered = lowerNode(node, own, stateId, at, undefined);
    const { permissions: _permissions, ...others } = block;
    return { ...others, tools: lowered.tools, ...(lowered.permissions !== undefined ? { permissions: lowered.permissions } : {}) };
  };

  /**
   * A block that IS a reference and says no `tools` of its own: opened, and its permission set lowered
   * BESIDE the reference, as siblings the engine's `$ref` merge lets win — see the function header.
   */
  const lowerReferenced = (block: unknown, reference: string, at: string): unknown => {
    const expanded = expandedFields(block, stateId, read, []);
    if (expanded === undefined) return block;
    const node = expanded.tools?.node;
    if (node === undefined || (!Array.isArray(node) && !isPermissionSetNode(node))) {
      // No permission set in it. Modes in its `permissions` are refused as they are on the state; they
      // cannot be dropped from beside a reference, which is one more reason a run will not start.
      const own = expanded.permissions;
      const modeKeys = isPlainObject(own) ? MODE_KEYS.filter((key) => own[key] !== undefined) : [];
      if (modeKeys.length > 0) {
        issues.push({ stateId, path: `${at}.permissions`, message: `in the block '${reference}' names: ${modeKeysMessage(modeKeys)}`, severity: "error" });
      }
      return block;
    }
    const lowered = lowerNode(node, expanded.permissions, expanded.tools!.from, at, reference);
    const { permissions: _permissions, ...siblings } = typeof block === "string" ? { [PERMISSION_SET_REF_KEY]: block } : (block as Record<string, unknown>);
    return { ...siblings, tools: lowered.tools, ...(lowered.permissions !== undefined ? { permissions: lowered.permissions } : {}) };
  };

  let out: Record<string, unknown> = def;
  const set = (key: string, value: unknown): void => {
    if (value !== out[key]) out = { ...out, [key]: value };
  };
  set("environment", lowerBlock(def["environment"], "environment"));
  set("operation", lowerBlock(def["operation"], "operation"));
  const children = def["children"];
  if (isPlainObject(children)) {
    let mounts = children;
    for (const [key, mount] of Object.entries(children)) {
      if (!isPlainObject(mount)) continue;
      const environment = lowerBlock(mount["environment"], `children.${key}.environment`);
      if (environment !== mount["environment"]) mounts = { ...mounts, [key]: { ...mount, environment } };
    }
    set("children", mounts);
  }
  return { def: out, issues };
}

/** The reference a block is brought in by — `"$/lib/env"`, or `{ "$ref": "$/lib/env", … }` — when it is one. */
function blockReference(block: unknown): string | undefined {
  if (typeof block === "string") return block;
  if (isPlainObject(block) && typeof block[PERMISSION_SET_REF_KEY] === "string") return block[PERMISSION_SET_REF_KEY] as string;
  return undefined;
}

/** The two fields lowering reads off a block, as they stand once its references are expanded. */
interface ExpandedFields {
  /** The nearest `tools`, and the id a reference written inside it is relative to. */
  tools?: { node: unknown; from: string };
  permissions?: unknown;
}

/**
 * Follow a block's references to its `tools` and `permissions`, assembled as the engine's expansion
 * assembles them: the target first, then each layer of siblings over it — `tools` nearest-wins whole,
 * `permissions` per key with its own `tools` per key, a bound block on either side replacing. The
 * block's other fields are not read; they stay the engine's.
 *
 * `undefined` when a reference cannot be followed here — no filesystem, a file that is not there, a
 * cycle — which the engine's own expansion then meets and reports in its own words.
 */
function expandedFields(block: unknown, from: string, read: PermissionSetReader, active: readonly string[]): ExpandedFields | undefined {
  const reference = blockReference(block);
  let base: ExpandedFields = {};
  if (reference !== undefined) {
    let source: PermissionSetSource;
    try {
      source = read(reference, from);
    } catch {
      return undefined;
    }
    if (active.includes(source.key)) return undefined;
    const inner = expandedFields(source.value, source.from, read, [...active, source.key]);
    if (inner === undefined) return undefined;
    base = inner;
  }
  if (!isPlainObject(block)) return reference !== undefined ? base : {};
  const tools = block["tools"] !== undefined ? { node: block["tools"], from } : base.tools;
  const permissions = mergePermissionsBlock(base.permissions, block["permissions"]);
  return { ...(tools !== undefined ? { tools } : {}), ...(permissions !== undefined ? { permissions } : {}) };
}

/** `over` onto `base`, as the engine merges a `permissions` field down a `$ref` or an `environment` chain. */
function mergePermissionsBlock(base: unknown, over: unknown): unknown {
  if (over === undefined) return base;
  const bound = (p: unknown): boolean => !isPlainObject(p) || "$expr" in p || "$binding" in p;
  if (base === undefined || bound(base) || bound(over)) return over;
  const prior = base as Record<string, unknown>;
  const next = over as Record<string, unknown>;
  const priorTools = isPlainObject(prior["tools"]) ? prior["tools"] : undefined;
  const nextTools = isPlainObject(next["tools"]) ? next["tools"] : undefined;
  return { ...prior, ...next, ...(priorTools !== undefined || nextTools !== undefined ? { tools: { ...priorTools, ...nextTools } } : {}) };
}

/**
 * Keys of an authored `permissions` block that are refused: those that say a MODE — which only a
 * permission set's entries say — and `scopes`, the state table whose places moved onto lines (decision
 * 0023 §3.7). An author writes nothing in `permissions` now; every key in a lowered block is lowering's.
 */
const MODE_KEYS = ["tools", "default", "other", "profile", "scopes"] as const;

const MAP_FORM_MESSAGE = "`tools` is a permission set: a map from a tool, a command, `script` or `other` to a mode, or a reference to one";

function modeKeysMessage(keys: readonly string[]): string {
  const modes = keys.filter((key) => key !== "scopes");
  const sentences: string[] = [];
  if (modes.length > 0) {
    sentences.push(
      `permissions.${modes.join(", permissions.")} ${modes.length === 1 ? "is" : "are"} not a setting of \`permissions\` — a mode is an entry of the permission set in \`tools\` (decision 0007)`,
    );
  }
  if (keys.includes("scopes")) {
    sentences.push(
      'permissions.scopes is gone — where a tool may act is a map of places on its line in `tools`, e.g. "read_file": { "**": "deny", "docs/product": "allow" }, with `**` for everywhere else (decision 0023 §3.7)',
    );
  }
  return sentences.join("; ");
}

function withoutModeKeys(permissions: Record<string, unknown>): Record<string, unknown> {
  const out = { ...permissions };
  for (const key of MODE_KEYS) delete out[key];
  return out;
}

// --- the composer's settings -------------------------------------------------

/** The four fields of a message's settings a permission set is read from. */
type ToolSettings = Pick<ChatSettings, "tools" | "permissions" | "implementations" | "permissionSet">;

/**
 * Whether these settings say anything about WHICH tools are offered.
 *
 * Absent is a real answer on the chat path — "the message said nothing, the state's declaration
 * stands" — and it is not the same as an empty grant, which offers nothing.
 */
export function declaresTools(settings: ToolSettings): boolean {
  return settings.permissionSet !== undefined || settings.tools !== undefined;
}

/**
 * A message's settings as the one map — from `permission set` when it is there, else folded from the list,
 * the `permissions` block and the `implementations` map a state's own declaration arrives as (the
 * composer writes `permission set` — decision 0007 step 5).
 *
 * A `permission set` that does not parse keeps what could be read; the issues are the caller's to show.
 */
export function permissionSetOfSettings(settings: ToolSettings): { permissionSet: PermissionSet; issues: PermissionSetIssue[] } {
  if (settings.permissionSet !== undefined) return parsePermissionSet(settings.permissionSet);
  return { permissionSet: permissionSetOfEnvironment(settings.tools, settings.permissions, settings.implementations), issues: [] };
}
