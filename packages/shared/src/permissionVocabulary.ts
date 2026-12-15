/**
 * JaiRA's permission vocabulary: what its permission sets are ABOUT, handed to the framework's model
 * (`@mist-weaver-framework/permissions`, moved out of this package 2026-12-14). The model reads any app's
 * tools; JaiRA's are its standard tools (`toolVocabulary.ts`), and beside them the lines only JaiRA has —
 * a shell line's commands and `script` (decision 0007 §4), the command runners (`runner:*`), MCP lines
 * (`mcp__figma__get_code`) and flag lines (`shell --run_in_background`, decision 0032 ruling 1a).
 *
 * Every permission function this package exports (`parsePermissionSet`, `composePermissionSetLayers`, …)
 * is the framework's, bound to this vocabulary as {@link JAIRA_PERMISSIONS}.
 */
import { createPermissionModel, isEntryWrapper, isPlainObject, PLACE_ANYWHERE, SMART_MODE, type PermissionToolSpec, type PermissionVocabulary, type ShippedSetWords, type SubjectKind, type VocabularyIssue } from "@mist-weaver-framework/permissions";
import { commandRunnerOf, parseRunnerSubject } from "./commandRunners";
import { isMcpSubject } from "./mcp";
import { placeKindOf } from "./places";
import { parseToolFlagSubject, toolFlagProblem } from "./toolFlags";
import { PLACE_KINDS, TOOL_ALIASES, TOOL_CATEGORIES, TOOL_SPEC_BY_NAME, TOOL_SPECS } from "./toolVocabulary";

/** The subject that answers for everything no entry names. */
const OTHER = "other";
/** The subject that answers for RUNNING A FILE — `./x.sh`, `npm run build` (decision 0007 §4). */
const SCRIPT = "script";
/** Setting an environment variable a program after it reads (decision 0007 §4, amended 2026-11-25). */
const SET_ENV = "set_env";

/**
 * What a subject names (JaiRA's reading). A standard tool is one the vocabulary holds. `other` and
 * `script` are themselves. Anything with a space in it is a command and its subcommand (`git commit`).
 * A single word that looks like a PROGRAM — lowercase, no underscore (`git`, `apt-get`) — is a command
 * subject for every command of that program. What is left looks like a tool name and is not one we know
 * (`reed_file`): nothing is offered under it. `mcp__figma` and `mcp__figma__get_code` are MCP subjects;
 * `runner:*` and `runner:npm` the command runners' gate. A tool's name followed by `--` flags is a FLAG
 * line, read before the space makes it a command.
 */
export function jairaSubjectKindOf(subject: string): SubjectKind {
  if (subject === OTHER) return "other";
  if (subject === SCRIPT) return "script";
  if (subject === SET_ENV) return "command";
  if (isMcpSubject(subject)) return "mcp";
  if (parseRunnerSubject(subject) !== undefined) return "runner";
  if (TOOL_SPEC_BY_NAME.has(subject)) return "tool";
  if (parseToolFlagSubject(subject) !== undefined) return "tool-flag";
  if (/\s/.test(subject)) return "command";
  return /^[a-z][a-z0-9.+-]*$/.test(subject) ? "command" : "unknown-tool";
}

/** The process tools, whose `--scope=` lines were permissions until 2026-11-23. */
const OWNER_SCOPED_TOOLS: ReadonlySet<string> = new Set(["list_processes", "stop_process", "read_process", "wait_process"]);
/** An old `--scope=` value, as the OWNER place it stands for. */
const OWNER_OF_SCOPE: Readonly<Record<string, string>> = { session: "session", jaira: "jaira", user: "user", system: "system", all: PLACE_ANYWHERE };

/**
 * A set's lines with each old `<process tool> --scope=<scope>` line folded into its tool's line as an
 * OWNER rule (decision 0023 §3.1, amended 2026-11-23): `"stop_process --scope=session": "allow"` beside
 * `"stop_process": "ask"` is `"stop_process": { "owner": { "session": "allow" }, "**": "ask" }`. Each is
 * said as a warning; a line that cannot be folded is refused, saying what to write.
 */
function ownerLinesFolded(decl: Record<string, unknown>, issues: VocabularyIssue[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const owners = new Map<string, Record<string, unknown>>();
  const normalize = (subject: string): string => JAIRA_PERMISSIONS.normalizeSubject(subject);
  for (const [rawSubject, value] of Object.entries(decl)) {
    const match = /^([a-z_]+)\s+--scope=([a-z]+)$/i.exec(normalize(rawSubject));
    const tool = match?.[1]?.toLowerCase();
    if (match === null || tool === undefined || !OWNER_SCOPED_TOOLS.has(tool)) {
      out[rawSubject] = value;
      continue;
    }
    const owner = OWNER_OF_SCOPE[match[2]!.toLowerCase()];
    if (owner === undefined || typeof value !== "string") {
      issues.push({
        path: rawSubject,
        severity: "error",
        message: `'${rawSubject}' decided by what the agent asked for; a permission decides by whose the process is — write it on '${tool}' as { "owner": { "session" | "jaira" | "user" | "system": … } }`,
      });
      continue;
    }
    issues.push({ path: rawSubject, severity: "warning", message: `'${rawSubject}' is read as '${tool}': { "owner": { "${owner}": ${JSON.stringify(value)} } } — what the agent asks for is no permission; whose the process is is` });
    const map = owners.get(tool) ?? {};
    map[owner] = value;
    owners.set(tool, map);
  }
  for (const [tool, map] of owners) {
    const key = Object.keys(out).find((k) => normalize(k) === tool) ?? tool;
    const bare = out[key];
    const base: Record<string, unknown> = typeof bare === "string" ? { [PLACE_ANYWHERE]: bare } : isPlainObject(bare) && !isEntryWrapper(bare) ? { ...bare } : bare === undefined ? {} : { ...(bare as Record<string, unknown>) };
    const existing = isPlainObject(base["owner"]) ? (base["owner"] as Record<string, unknown>) : {};
    out[key] = { ...base, owner: { ...map, ...existing } };
  }
  return out;
}

/**
 * What the SHIPPED permission sets are called and what each is for — a set file has nowhere to keep a
 * sentence about itself, so these are kept beside the code that ships them.
 */
export const SHIPPED_PERMISSION_SET_WORDS: Readonly<Record<string, ShippedSetWords>> = {
  "ask-first": { label: "ask first", hint: "stop and ask before every call", glyph: "ask" },
  "read-only": { label: "read-only", hint: "reading goes ahead, anything that writes is refused", glyph: "deny" },
  "read-only-scratch": { label: "read-only, with scratch", hint: "as read-only, but the agent may write in its own folder", glyph: "deny" },
  "auto": { label: "auto", hint: "each call judged by the smart function, which asks you when unsure", glyph: SMART_MODE },
  "full": { label: "full access", hint: "anything, without asking", glyph: "allow" },
  "control/ask-first": { label: "ask first", hint: "ask before starting, moving or answering anything", glyph: "ask" },
  "control/read-only": { label: "read-only", hint: "may look at tasks and workflows; starts and moves nothing", glyph: "deny" },
  "control/auto": { label: "auto", hint: "each call judged by the smart function, which asks you when unsure", glyph: SMART_MODE },
  "control/full": { label: "full access", hint: "steer without asking", glyph: "allow" },
};

let tools: readonly PermissionToolSpec[] | undefined;

/** JaiRA's permission vocabulary. */
export const JAIRA_PERMISSION_VOCABULARY: PermissionVocabulary = {
  app: "JaiRA",
  folder: ".jaira",
  // Read when first asked, not when this module is: the tool table may not be evaluated yet.
  get tools(): readonly PermissionToolSpec[] {
    tools ??= TOOL_SPECS.map((spec) => ({
      name: spec.name,
      label: spec.label,
      hint: spec.hint,
      glyph: spec.icon,
      group: spec.category,
      ...(spec.scope !== undefined ? { scope: spec.scope } : {}),
      ...(spec.dimensions !== undefined ? { dimensions: spec.dimensions } : {}),
      ...(spec.unserved === true ? { unserved: true } : {}),
    }));
    return tools;
  },
  get groups() {
    return TOOL_CATEGORIES.map((category) => ({ id: category.id, label: category.label, hint: category.hint }));
  },
  aliases: TOOL_ALIASES,
  get placeKinds(): readonly string[] {
    return PLACE_KINDS;
  },
  subjectKindOf: jairaSubjectKindOf,
  placeKindOf: (subject) => placeKindOf(subject),
  toolOfSubject: (subject) => parseToolFlagSubject(subject)?.tool,
  foldLines: ownerLinesFolded,
  lineProblem: (subject, kind) => (kind === "tool-flag" ? toolFlagProblem(parseToolFlagSubject(subject)!) : undefined),
  lineNotice: (subject, kind) => {
    if (kind !== "runner") return undefined;
    const program = parseRunnerSubject(subject)!.program;
    return program !== undefined && commandRunnerOf(program) === undefined ? { warning: `'${program}' is not a command runner JaiRA knows — nothing reads '${subject}'; a line for the program itself is '${program}'`, drop: true } : undefined;
  },
  shipped: SHIPPED_PERMISSION_SET_WORDS,
  shippedOrder: ["ask-first", "read-only", "read-only-scratch", "auto", "full"],
  shippedBucketHints: { control: "its own four — the task and workflow tools only" },
};

/** The framework's permission model, bound to JaiRA's vocabulary. */
export const JAIRA_PERMISSIONS = createPermissionModel(JAIRA_PERMISSION_VOCABULARY);
