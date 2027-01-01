/**
 * What a run SAID, as one list of entries — the model behind the transcript view.
 *
 * Two records describe a run and neither is sufficient alone. The SESSION holds every model call
 * verbatim: the messages, the thinking, the tool calls and their results. The JOURNAL holds what
 * happened around those calls: a state entered, a policy escalation, a human gate, a failure, a
 * transition. The old panel showed both by stacking two components, one above the other, and left
 * the reader to interleave them by eye — which is also why selecting a task appeared to show "all
 * sessions": the lower half was a projection of the whole task, not of the state you were looking at.
 *
 * This normalises the two into one time-ordered list, so the renderer has no idea there were ever
 * two sources.
 *
 * ## What is a card and what is not
 *
 * Chrome marks a CHILD boundary. A leaf has no children, so its transcript is bare content. A
 * composite's own operation is also bare — it is this state speaking, not a child — and its
 * children's runs are cards below it. One rule, and it is why a leaf and a composite's own half look
 * identical: they are the same thing.
 */
import type { JsonValue } from "@declarative-ai/json";
// The `/entry` subpath, not the package: llm's barrel re-exports `weights.js` and `localServer.js`,
// which import `node:fs` and `node:child_process` — a browser bundle fails on them. `entry.js` has
// no imports at all, so the one implementation the capture side drops `text` against is the one that
// puts it back here, with no restatement to drift.
import { renderToolResult } from "@declarative-ai/llm/entry";
import {
  nativeShellDialect,
  takeApart,
  toolDisplayOf,
  workflowToolOf,
  workflowToolSummary,
  type CommandDialect,
  type TakenApart,
  type ToolIconName,
  writingPath,
  type ConversationTurn,
  type InstanceNode,
  type MessageAuthor,
  type SessionOutput,
  type SessionTurn,
  type SessionView,
  type SettledByView,
  type TurnKind,
  type WritingTool,
} from "@jaira/shared/browser";
import { aboutTokens, wordsOfEnding, wordsOfEvent, wordsOfLine, type EventNotice, type EventWords } from "./eventWords";
import { APPROVAL_PROMPT_FUNCTION, compactionOfEvent, CUT_OFF_EVENT, TURN_ENDED_EVENT, holdsSentMessage, knownText, permissionFunctionLabel, PERMISSION_CHECK, type ContextReading } from "@jaira/shared/browser";

// --- entries ------------------------------------------------------------------

/** A message somebody sent or a model returned. `system` is first in a conversation, never hidden. */
export interface MessageEntry {
  kind: "message";
  /** The provider took this message back and answered again — see `SessionTurn.withdrawn`. */
  withdrawn?: true;
  /** `system` · `user` · `assistant`, or whatever else the provider labelled it. */
  role: string;
  /**
   * Who wrote it, when the person did not — the record's own mark on the entry (`MessageAuthor`):
   * the app on the person's behalf, or the workflow (a state's prompt, a system prompt). It is still
   * drawn where what was said to the model is drawn; the mark names its source.
   */
  by?: MessageAuthor;
  at?: number;
  text?: string;
  /** Tool calls and results carried on the turn, kept structured — see {@link toolPartsOf}. */
  parts?: JsonValue;
  /**
   * Which TURN of the session this message came from, when it came from a stored one.
   *
   * The entries are a weave — journal facts, native lines and live fragments are in here too — so
   * the position of a message in this list says nothing about its position in the conversation. The
   * one surface that needs that number is the Chat view, which can only offer "edit this message"
   * for a message it can name a position for (`ChatThreadView.points`). Absent for anything the
   * record did not supply: a live fragment has no turn yet, and a journal entry never will.
   */
  turn?: number;
  /**
   * The program call that took this message (`input()`'s record id), when it was drawn from the
   * program's own record rather than a reply's — what an edit, rewind or fork of it is placed by
   * when pressed (`ChatThreadView.calls`), there being no {@link turn} to name yet.
   */
  call?: string;
  /**
   * Set when this message's text IS the operation's structured output, serialized — the value it was
   * read as, and the schema it was declared with. See `SessionOutput`.
   *
   * The message keeps its {@link text}, and that is the point rather than an oversight: the value is
   * what gets drawn, the text is what the model actually wrote, and the `Source` toggle already over
   * every assistant message is what moves between them. Only ever present when the two are provably
   * the same thing — main matches them by equality, never by shape.
   */
  output?: { value: JsonValue; schema?: JsonValue; name?: string };
  /** How full the conversation was after this turn — the rail's badge (usage-readings contract). */
  context?: ContextReading;
}

/**
 * A compaction: the agent folded the conversation to make room. Drawn as a line of its own rather
 * than a folded work row, because it changes what every turn after it is standing on. Claude reports
 * one (`compact_boundary`: automatic or asked for, the tokens before and after, how long it took).
 * `id` is the boundary's own: the stream and the session file each carry it, and it is drawn once.
 */
export interface CompactionEntry {
  kind: "compaction";
  at?: number;
  id?: string;
  trigger?: string;
  before?: number;
  after?: number;
  durationMs?: number;
}

/**
 * A call that did not do its work for a reason not its own (decision 0007, amended 2026-10-24): a rule,
 * a function or the person REFUSED it (`denied`, and `by` says who — "the permission set", "auto",
 * "you"), or it was put to the person and nobody answered before it ended (`not run`). Read off the
 * steps drawn under the call — `check_permission`, `approve_tool_call` — never off its result's words: a
 * refusal and a tool that broke both reach the agent as an error, and only the steps tell them apart.
 */
export type Refusal = { kind: "denied"; by: string } | { kind: "not run" };

/** One tool call and its result, paired. Collapsed to a line until asked. */
export interface ToolEntry {
  kind: "tool";
  at?: number;
  name: string;
  /**
   * The function a PROGRAM's call made (`ProgramCall.fn`), where `name` is the step's label — what a row
   * that draws by function (a UI function, decision 0035) reads. Absent on an agent's tool call, whose
   * `name` is the tool.
   */
  fn?: string;
  /** The task whose workflow answers this call, where the name it asked came to one (decision 0041 §8): drawn under it. */
  startedTask?: string;
  /** The first argument worth showing on the collapsed line — a path, a command. */
  summary: string;
  ok?: boolean;
  /** What it was called with. Absent means the record kept no arguments, which is not `null`. */
  args?: JsonValue;
  /** What came back, once it has. Absent while the call is still in flight. */
  result?: JsonValue;
  /**
   * The provider's own id for the call.
   *
   * Kept because a call and its result are frequently in DIFFERENT turns — an assistant turn holds
   * `tool_use`, the user turn after it holds `tool_result` — so pairing cannot be done inside one
   * turn and this is the only thing that connects them across two.
   */
  callId?: string;
  /** The call that made this one, when a tool made it — `approve_tool_call`. See `SessionTurn.calledBy`. */
  calledBy?: string;
  /** Set when the call did not do its work for a reason not its own — see {@link Refusal}. */
  refused?: Refusal;
  /**
   * Set when this call SPAWNED a subagent whose conversation the record kept — the key into
   * `SessionView.sidechains`. The row becomes the doorway: the subagent's turns render behind it,
   * never folded into the thread they did not happen in.
   */
  sidechain?: string;
  /**
   * The agent's OWN record of the execution — the native file's `toolUseResult`, when the record
   * captured it. Richer than {@link result}, which is the wire form the model saw: this is what the
   * agent kept for itself (split stdout/stderr, file metadata, structured patches).
   */
  detail?: JsonValue;
  /**
   * Set when this call's ARGUMENTS are the operation's structured output — the way an agent
   * transport delivers one. See `SessionOutput`.
   *
   * The row stays and the value is drawn beneath it, exactly as a page a call produced is: the call
   * happened, it has an id and a result, and matching it is the weaker of the two claims main makes
   * (a genuine tool whose arguments equalled the output would look identical). Drawing the value
   * under the row costs a duplicate if that ever happens; replacing the row would cost a call.
   */
  output?: { value: JsonValue; schema?: JsonValue; name?: string };
  /**
   * An agent's `AskUserQuestion` the CONTROL CONVERSATION answered (decision 0005 §4) — stamped by
   * {@link markAnsweredQuestions} from the instance's `jaira.answered` rows, so the question block
   * says who answered it, as a gate does.
   */
  settledBy?: SettledByView;
  /**
   * The agent's reports that the call was still running (`tool_progress`, one each half minute): how
   * many came, and how far in the last one was. Said on the call rather than as a row each — one call
   * left open overnight had 1,800 of them.
   */
  reported?: { count: number; lastMs: number };
  /** Held for permission — a check of it, or the person's answer, has not come — so it has not started. */
  held?: true;
  /** The subagent this call started is waiting to ask its model again: which try, of how many. */
  retrying?: { attempt: number; of?: number };
}

/**
 * A model's private reasoning, when the record kept it.
 *
 * Its own kind rather than a tool call whose name happens to be "thinking", which is what it used to
 * be: a thinking block has text and no arguments, so everything a tool line shows about it was empty
 * and the payload printed as `null`.
 */
export interface ThoughtEntry {
  kind: "thought";
  at?: number;
  text: string;
  /**
   * How long the model spent thinking, when the record timed it — the "thought for 12 s" number,
   * measured from the first thinking fragment to the first word of the answer.
   */
  durationMs?: number;
  /**
   * The thinking has STARTED and not stopped: the block is still being written. Its own state
   * rather than an inference from `durationMs` being absent — an untimed old record is not a model
   * that is still thinking, and rendering one as the other would leave a permanent live pulse in a
   * transcript from last week.
   */
  live?: boolean;
  /** When the live thinking began, so the row can count up while it runs. */
  startedAt?: number;
  /** About how many tokens it took — the provider's estimate as it went (`thinking_tokens`), not what was billed. */
  tokens?: number;
}

/** Something recorded that nobody said: a journal fact (a gate, a policy call, a failure, a
 *  transition), a pinned provider event, or a native session line (a context injection, a piece of
 *  the agent's bookkeeping). */
export interface EventEntry {
  kind: "event";
  at?: number;
  tone: "plain" | "warn" | "bad";
  text: string;
  /** The full line behind the fact, when {@link text} is a compression of it. Absent means the text
   *  IS the whole fact, and the row has nothing to open. */
  detail?: JsonValue;
  /** The agent's own bookkeeping: a row in the full list, and no chip counts it (`eventWords.ts`). */
  routine?: true;
  /** A usage limit that warns or blocks: what its chip says. */
  limit?: string;
  /** Said in the conversation itself, outside every fold: why a turn ended, a refusal. */
  notice?: EventNotice;
}

/** The answer being written right now, before it is a turn. */
export interface LiveEntry {
  kind: "live";
  text: string;
}

/**
 * A tool call being WRITTEN — the row that stands in for it until it exists.
 *
 * Its own kind rather than a `ToolEntry` with no result, because it is not a call yet: it has no id,
 * nothing to pair a result with, and no arguments that would survive being read. What it has is the
 * two facts worth showing while it happens — what is being made, and that it is still being made.
 *
 * The row is replaced, not completed: the assembled call arrives as a turn a moment later and brings
 * its own {@link ToolEntry}. Both folds drop this the instant that happens, which is what keeps the
 * transcript from showing one call twice.
 */
export interface WritingEntry {
  kind: "writing";
  at?: number;
  /** The tool doing the writing. */
  name: string;
  /** The path it has named so far, when the arguments have got that far. */
  path?: string;
  /** How many characters of argument have arrived — the size of the thing, near enough. */
  chars: number;
}

export type TranscriptEntry = MessageEntry | ToolEntry | EventEntry | LiveEntry | ThoughtEntry | WritingEntry | CompactionEntry;

// --- work blocks --------------------------------------------------------------

/** An entry nobody SAID: a call, a call being written, a piece of reasoning, a fact the journal
 *  recorded. */
export type WorkEntry = ToolEntry | ThoughtEntry | EventEntry | WritingEntry;

/**
 * A run of consecutive work, between one message and the next.
 *
 * It exists because the interesting unit in an agent loop is not the individual call — it is the
 * stretch of forty of them between "do this" and "here is what I found". Grouping them lets the
 * renderer treat that stretch as one thing it can fold, which is the difference between a transcript
 * you scroll past and one you read.
 */
export interface WorkBlock {
  kind: "work";
  entries: WorkEntry[];
}

/** What the renderer walks: things that were said, and the work between them. */
export type TranscriptBlock = MessageEntry | LiveEntry | WorkBlock | CompactionEntry;

/**
 * Fold a flat entry list into messages and the work between them.
 *
 * Order is preserved exactly — this only decides where the seams are, never what is on which side
 * of one. A transcript that opens with fifteen tool calls before anybody speaks is one leading work
 * block, which is the right answer and also the common one.
 */
export function blocksOf(entries: readonly TranscriptEntry[]): TranscriptBlock[] {
  const out: TranscriptBlock[] = [];
  for (const entry of entries) {
    if (entry.kind === "message" || entry.kind === "live" || entry.kind === "compaction") {
      out.push(entry);
      continue;
    }
    const last = out[out.length - 1];
    if (last !== undefined && last.kind === "work") last.entries.push(entry);
    else out.push({ kind: "work", entries: [entry] });
  }
  return out;
}

/**
 * What a line of work IS, as far as a reader skimming the left margin is concerned.
 *
 * Declared here rather than beside the paths, because this is a fact about the transcript and not
 * about SVG: `iconPaths.ts` imports it and will not compile until it has a path for every member.
 */
export type WorkIconName = ToolIconName | "think" | "note" | "alert" | "shield" | "star";

/**
 * Which family of thing a tool name belongs to.
 *
 * Matched on the NAME rather than on the arguments, because the name is the one field every
 * provider agrees on and every tool has. It is a heuristic and it is allowed to be: the row says the
 * tool's name in words right beside the glyph, so the worst case of a wrong guess is a slightly
 * misleading silhouette, not a misread transcript.
 *
 * Order is the whole design. `WebSearch` and `WebFetch` both contain "search"/"fetch" AND "web", and
 * they are web things; `Glob` and `Grep` are searches. So the web family is tested first and the
 * search family after it. Likewise `NotebookEdit` is a write before it is anything else.
 */
function toolIconOf(name: string): WorkIconName {
  // The approval prompt: a tool the tool called, drawn as the permission it asks for.
  if (name === APPROVAL_PROMPT_FUNCTION) return "shield";
  // A permission function asked about the call: the star `smart` is drawn with wherever it is named.
  if (name === PERMISSION_CHECK) return "star";
  // The WORKFLOW tools first, and by exact name (decision 0005 §3): they are eight known names, not
  // a family to be guessed at, and three of them — `tasks`, `move`, `release` — would otherwise be
  // read by the patterns below as an agent, a write and a write. They draw as the forking path the
  // `made` and `entered` notes use, because that is what they do: they move work about.
  if (workflowToolOf(name) !== undefined) return "workflow";
  // A tool whose own entry says how it is drawn is drawn that way — the guesses below are for the rest.
  const known = toolDisplayOf(name).icon;
  if (known !== undefined) return known;
  const n = name.toLowerCase();
  if (/task|agent|spawn|delegate|dispatch/.test(n)) return "agent";
  if (/web|http|url|browser|fetch|navigate/.test(n)) return "web";
  if (/bash|shell|exec|command|terminal|powershell|process/.test(n)) return "terminal";
  if (/write|edit|patch|apply|replace|create|insert|append|delete|remove/.test(n)) return "write";
  if (/read|cat|view|open|show|inspect/.test(n)) return "read";
  if (/search|grep|glob|find|list|ls|query|lookup/.test(n)) return "search";
  return "tool";
}

/**
 * The glyph for one work row.
 *
 * A failed call keeps its own icon rather than turning into a warning sign — what it WAS is the
 * thing you are scanning the margin for, and whether it worked is already said twice on the row, by
 * the mark at the end and by the colour of the icon itself.
 */
export function iconOf(entry: WorkEntry): WorkIconName {
  if (entry.kind === "thought") return "think";
  if (entry.kind === "event") return entry.tone === "plain" ? "note" : "alert";
  const icon = toolIconOf(entry.name);
  // A shell line that runs git — as itself, or inside `cd x && …`, `sh -c "…"`, `env X=1 …` — is
  // drawn as the Git tools are: what the line DOES is version control, whatever tool carried it.
  if (icon === "terminal" && entry.kind === "tool") {
    const line = shellLineOf(entry);
    if (line !== undefined && runsGit(line, nativeShellDialect(entry.name))) return "git";
  }
  return icon;
}

// --- a shell call's line ------------------------------------------------------

/**
 * The line a shell call ran — its `command`, or an argv joined — when the tool is one of the shell
 * family (`Bash`, JaiRA's `shell`, codex's `shell`). `undefined` for every other call.
 */
export function shellLineOf(entry: ToolEntry): string | undefined {
  if (toolIconOf(entry.name) !== "terminal") return undefined;
  const args = entry.args;
  if (args === null || typeof args !== "object" || Array.isArray(args)) return typeof args === "string" && args.length > 0 ? args : undefined;
  const command = knownText((args as Record<string, unknown>)["command"]) ?? (args as Record<string, unknown>)["command"];
  if (typeof command === "string" && command.length > 0) return command;
  if (Array.isArray(command) && command.length > 0 && command.every((word) => typeof word === "string")) return command.join(" ");
  return undefined;
}

/** Lines already taken apart: a transcript draws the same call on every update. */
const takenLines = new Map<string, TakenApart>();

/**
 * A shell line as the requests it is made of — the same parse an approval draws its line from
 * (`takeApart`, decision 0007 §4) — in `dialect` when the tool that ran it says which (Claude's
 * `PowerShell`: `nativeShellDialect`). Otherwise POSIX first, which is what Claude's `Bash` is
 * everywhere; a line POSIX cannot read at all is tried as PowerShell, which is what JaiRA's `shell`
 * runs on Windows.
 */
/**
 * A command line with each of its commands on a line of its own — what a hover over a shell call
 * shows. Broken before each command the line runs (not those inside another, as a runner's), so what
 * joins them (`&&`, `|`, `;`) ends the line before; lines the command already had are kept. A line that
 * cannot be taken apart is given back as it is.
 */
export function commandLinesOf(line: string, dialect?: CommandDialect): string {
  let requests: TakenApart["requests"];
  try {
    requests = takenApartOf(line, dialect).requests;
  } catch {
    return line;
  }
  const commands = requests.filter((request) => request.kind === "command");
  const outer = commands.filter((one) => !commands.some((other) => other !== one && other.span.start <= one.span.start && other.span.end >= one.span.end && other.span.end - other.span.start > one.span.end - one.span.start));
  const starts = [...new Set(outer.map((one) => one.span.start))].filter((at) => at > 0 && at < line.length).sort((a, b) => a - b);
  const pieces: string[] = [];
  let from = 0;
  for (const at of [...starts, line.length]) {
    pieces.push(line.slice(from, at));
    from = at;
  }
  return pieces
    .flatMap((piece) => piece.split(/\r?\n/))
    .map((piece) => piece.trim())
    .filter((piece) => piece.length > 0)
    .join("\n");
}

export function takenApartOf(line: string, dialect?: CommandDialect): TakenApart {
  const key = dialect === undefined ? line : `${dialect}\0${line}`;
  const known = takenLines.get(key);
  if (known !== undefined) return known;
  let taken = takeApart(line, dialect ?? "posix");
  if (dialect === undefined && taken.unparsed && taken.commands.length === 0) {
    const other = takeApart(line, "powershell");
    if (other.commands.length > 0) taken = other;
  }
  if (takenLines.size > 2000) takenLines.clear();
  takenLines.set(key, taken);
  return taken;
}

/** Whether any command on the line — however deep inside a runner — is `git`. */
export function runsGit(line: string, dialect?: CommandDialect): boolean {
  return takenApartOf(line, dialect).requests.some((request) => request.kind === "command" && request.command.program === "git");
}

/**
 * A result that has not been attached to its call yet — an intermediate, never rendered.
 *
 * It exists because pairing is not a per-turn job: Anthropic's shape puts `tool_use` on the
 * assistant turn and `tool_result` on the user turn that follows, so the call this belongs to was
 * emitted by an earlier pass through {@link messagePartsOf}. {@link entriesOf} is where the two meet.
 */
export interface ResultPart {
  kind: "result";
  callId?: string;
  result: JsonValue;
  /**
   * The provider said so itself, on the part rather than in the payload.
   *
   * Anthropic's `is_error` travels beside the content, so a failed command whose output is the plain
   * string `exit 1` looks like a perfectly good result to anything reading only the payload.
   */
  failed?: boolean;
  /** The native `toolUseResult` for this result's turn, riding along to land on the paired call. */
  detail?: JsonValue;
}

export type MessagePart = ToolEntry | ThoughtEntry | ResultPart;

/**
 * Parts that carry nothing anybody reads — stream bookkeeping the SDKs emit between the real ones.
 *
 * Dropped by name rather than by "has no payload", because they are known noise and an unknown part
 * with no payload is a different thing: possibly a shape we should be showing and are not.
 */
const NOISE = new Set(["step-start", "step-finish", "start-step", "finish-step", "start", "finish"]);

/** The first key present, so one reader covers two spellings of the same field. */
function pick(part: Record<string, unknown>, keys: readonly string[]): unknown {
  for (const key of keys) if (part[key] !== undefined) return part[key];
  return undefined;
}

/**
 * What one content part IS.
 *
 * Two families of spelling reach here and both have to work. The Vercel SDK writes `tool-call` /
 * `tool-result` with `toolName`, `args` and `toolCallId`; Anthropic — which is what a Claude CLI
 * session records — writes `tool_use` / `tool_result` with `name`, `input` and `id`. The old rule
 * was "anything that is not text is a tool call, and its payload is `args`", which for an Anthropic
 * record found no arguments on anything and printed `null` under every line, and turned every
 * `thinking` block into a nameless tool.
 *
 * Order matters: `tool_result` contains both "tool" and "result", and it is a result. A result is
 * matched on the END of the type rather than anywhere in it, because `tool-<name>` is also a legal
 * spelling for a CALL and a tool called `search_results` must not be read as somebody's answer.
 */
function kindOfPart(type: string): "text" | "thought" | "result" | "call" | "noise" | "other" {
  if (type === "text") return "text";
  if (NOISE.has(type)) return "noise";
  if (type.includes("thinking") || type.includes("reasoning")) return "thought";
  if (type === "result" || type.endsWith("-result") || type.endsWith("_result")) return "result";
  if (type.includes("tool")) return "call";
  return "other";
}

/** `tool-call` and `tool_use` both name a tool; `tool-search` names itself. */
function toolNameOf(part: Record<string, unknown>, type: string): string {
  const named = pick(part, ["toolName", "name", "tool_name"]);
  if (typeof named === "string" && named.length > 0) return named;
  // `tool-<name>` is the SDK's typed-tool spelling, where the type IS the name.
  const bare = type.replace(/^tool[-_]/, "");
  return bare.length > 0 && bare !== "call" && bare !== "use" && bare !== "invocation" ? bare : type;
}

/**
 * One turn's content parts, in the order they were written.
 *
 * Text is skipped — it is the message itself, and {@link messageOf} has already joined it. What is
 * left is what the old panel could not show: reasoning, calls, and results.
 */
export function messagePartsOf(parts: JsonValue | undefined): MessagePart[] {
  if (!Array.isArray(parts)) return [];
  const out: MessagePart[] = [];
  for (const part of parts) {
    if (part === null || typeof part !== "object" || Array.isArray(part)) continue;
    const p = part as Record<string, unknown>;
    const type = typeof p["type"] === "string" ? (p["type"] as string) : "";
    if (type === "") continue;
    const kind = kindOfPart(type);
    if (kind === "text" || kind === "noise") continue;

    if (kind === "thought") {
      const text = pick(p, ["thinking", "text", "reasoning", "content"]);
      // A redacted block is a real fact — the model thought and the provider withheld it — so it is
      // said rather than dropped.
      out.push({ kind: "thought", text: typeof text === "string" && text.length > 0 ? text : "(withheld by the provider)" });
      continue;
    }

    const callId = pick(p, ["toolCallId", "tool_use_id", "toolUseId", "id"]);
    if (kind === "result") {
      const flagged = pick(p, ["is_error", "isError"]) === true;
      // `data` is the agent's own structured record of the execution, folded onto this block at
      // capture. It used to arrive from the side, off a session-file envelope paired with this turn
      // by role and order; it is on the block that answered the call now, so there is nothing to
      // pair. Where a renderer covers the shape, `content` was dropped and comes back from it.
      const structured = p["data"] as JsonValue | undefined;
      const shown = pick(p, ["result", "output", "content"]) ?? (structured === undefined ? null : renderToolResult(structured));
      out.push({
        kind: "result",
        ...(typeof callId === "string" ? { callId } : {}),
        ...(flagged ? { failed: true } : {}),
        result: resultValueOf((shown ?? null) as JsonValue),
        ...(structured !== undefined ? { detail: structured } : {}),
      });
      continue;
    }

    const args = pick(p, ["args", "input", "arguments", "parameters"]);
    // An unrecognised part is shown only when it has something in it. A shape nobody anticipated
    // that carries a payload is worth seeing; one that carries nothing is noise we have not named.
    if (kind === "other" && args === undefined) continue;
    out.push({
      kind: "tool",
      name: kind === "other" ? type : toolNameOf(p, type),
      // A workflow tool says what it was CALLED WITH, in its own words: the first string argument
      // of `start` is a state id and of `move` a task id, neither of which is the line a reader
      // wants. See `workflowToolSummary`, which is shared so a record read a year from now draws the
      // same line.
      summary: summaryOfCall(kind === "other" ? type : toolNameOf(p, type), args),
      ...(typeof callId === "string" ? { callId } : {}),
      ...(args === undefined ? {} : { args: args as JsonValue }),
    });
  }
  return out;
}

/**
 * What a tool actually RETURNED, out of the envelope a transport wrapped it in.
 *
 * MCP has one content type on the wire, and it is text. A tool that returns
 * `{path, mediaType, bytes, uri, content}` reaches the record as
 * `[{type: "text", text: "{\"path\":…}"}]` — the value, serialized, inside a block, inside an array.
 * Every reader downstream was reading the envelope and none of them said so:
 *
 *   - the payload block printed a one-element array holding an escaped JSON string, which for a page
 *     is thirty thousand characters of `
` and `\"`;
 *   - `artifactOf` was handed an array, answered that there was no artifact, and a `show_artifact`
 *     result rendered as source instead of as the page it describes;
 *   - `isErrorish` looked for `{error}` one level below where it was, so a failed MCP call drew a
 *     tick.
 *
 * Unwrapping is RECOVERY, not interpretation — the transport serialized a value and this returns
 * that value — which is why it happens once, here, where the record is read, rather than in each of
 * the three readers separately guessing at the same envelope.
 *
 * Conservative in both directions. Only an array whose every element is a text block is unwrapped,
 * so an image, a resource link, or a mixed result keeps its shape and loses nothing. And the joined
 * text becomes a VALUE only if it parses as an object or an array: a tool whose whole answer is the
 * word `done` returns that word, and `12` stays the string a text block said it was.
 */
export function resultValueOf(raw: JsonValue): JsonValue {
  if (!Array.isArray(raw) || raw.length === 0) return raw;
  const texts: string[] = [];
  for (const block of raw) {
    if (block === null || typeof block !== "object" || Array.isArray(block)) return raw;
    const part = block as Record<string, JsonValue>;
    if (part["type"] !== "text" || typeof part["text"] !== "string") return raw;
    texts.push(part["text"] as string);
  }
  const text = texts.join("");
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return text;
  try {
    return JSON.parse(trimmed) as JsonValue;
  } catch {
    // A payload that begins like JSON and is not one is still the tool's answer. Truncated output is
    // the common case, and showing the text beats showing nothing.
    return text;
  }
}

/** What a call's collapsed line says: a workflow tool's own sentence, else the first argument. */
function summaryOfCall(name: string, args: unknown): string {
  const workflow = workflowToolOf(name);
  if (workflow !== undefined) return workflowToolSummary(workflow, args);
  return shownSourcesOf(name, args) ?? firstArgOf(args);
}

/**
 * What a `show_artifact` call that shows files says on its line (2026-11-13): the names of what it
 * shows — "before.png, after.png, menu.png" — rather than its caption, which the card draws.
 */
function shownSourcesOf(name: string, args: unknown): string | undefined {
  if (name !== "show_artifact" && !name.endsWith("__show_artifact")) return undefined;
  if (args === null || typeof args !== "object" || Array.isArray(args)) return undefined;
  const raw = (args as Record<string, unknown>)["artifacts"];
  if (raw === undefined || raw === null) return undefined;
  const nameOf = (source: unknown): string | undefined => {
    if (source !== null && typeof source === "object" && !Array.isArray(source) && "artifact" in source) return nameOf((source as { artifact: unknown }).artifact);
    if (source !== null && typeof source === "object" && !Array.isArray(source)) {
      const named = (source as { name?: unknown }).name;
      return typeof named === "string" ? named : "data";
    }
    const text = knownText(source);
    if (text === undefined) return undefined;
    if (text.startsWith("data:")) return text.slice(0, text.search(/[;,]/) > 0 ? text.search(/[;,]/) : 16);
    const path = text.replace(/[?#].*$/, "").replace(/\\/g, "/").replace(/\/+$/, "");
    return /^https?:\/\//i.test(text) ? text : path.slice(path.lastIndexOf("/") + 1);
  };
  const names = (Array.isArray(raw) ? raw : [raw]).map(nameOf).filter((n): n is string => n !== undefined && n.length > 0);
  return names.length > 0 ? names.join(", ") : undefined;
}

/** The one argument worth putting on a collapsed line: a path, a command, the first string there is. */
function firstArgOf(args: unknown): string {
  // Some tools take a bare string, and it is the whole of what they were called with.
  if (typeof args === "string") return args;
  if (args === null || typeof args !== "object" || Array.isArray(args)) return "";
  const record = args as Record<string, unknown>;
  // A large value is a placeholder (decision 0018 §6): its preview is what the line can say of it.
  for (const key of ["command", "path", "file", "file_path", "pattern", "query", "url"]) {
    const text = knownText(record[key]);
    if (text !== undefined) return text;
  }
  for (const value of Object.values(record)) {
    const text = knownText(value);
    if (text !== undefined) return text;
  }
  return "";
}

function isErrorish(result: unknown): boolean {
  if (result === null || typeof result !== "object") return false;
  const r = result as Record<string, unknown>;
  // `is_error` is Anthropic's spelling and travels on a `tool_result` block — the one a Claude CLI
  // session actually records.
  return r["error"] !== undefined || r["isError"] === true || r["is_error"] === true || r["ok"] === false;
}

// --- building the list --------------------------------------------------------

/**
 * How a journal turn reads once it is not a message.
 *
 * ⚠️ Typed on `TurnKind` rather than `string`, so a kind added upstream fails to compile here rather
 * than silently rendering as nothing. That is not hypothetical: `operation` was three journal events
 * wearing one name, and splitting it into `entered` · `started` · `terminated` would have passed a
 * `Record<string, …>` without a word while quietly dropping two of the three.
 *
 * `started`, `tool` and `output` are the session's own material, told worse — keeping them would
 * double every model call, once as the turn it was and once as a line saying it happened. `entered`
 * and `terminated` are the machine moving, which the GREY between the panels draws (see `notesOf`);
 * inside a transcript they would annotate a conversation with the fact that it began.
 */
const EVENT_TONE: Record<TurnKind, EventEntry["tone"] | undefined> = {
  policy: "warn",
  interaction: "warn",
  failure: "bad",
  blocked: "bad",
  transition: "plain",
  entered: undefined,
  started: undefined,
  terminated: undefined,
  tool: undefined,
  output: undefined,
  // A task the machine made is the grey's to draw too — a line with a link (`MadeRow`), not a
  // transcript event.
  made: undefined,
  // What a conversation's workflow tool did is the rail's row too (`jaira.moved`), and the call's own
  // row is already in this transcript.
  moved: undefined,
  // A move's input question is drawn by the grey where it was asked (`RunTranscript.tsx`), as a gate.
  asked: undefined,
};

function eventOf(turn: ConversationTurn): EventEntry | undefined {
  const tone = EVENT_TONE[turn.kind];
  if (tone === undefined) return undefined;
  const text = turn.text ?? (turn.kind === "transition" ? `went to ${turn.stateId ?? "the next state"}` : turn.kind);
  return { kind: "event", at: turn.at, tone, text };
}

/**
 * One turn as entries: what it thought, what it said, what it then did.
 *
 * That is also the order, and it is the order the parts arrive in — a model reasons, answers, and
 * calls. Reasoning is lifted above the message rather than left in part order because the message is
 * assembled from every text part at once, so there is no single position left to interleave it at.
 */
function messageOf(
  turn: SessionTurn,
  at?: number,
  /** Which turn of the session this is — carried onto the message entry. See {@link MessageEntry.turn}. */
  index?: number,
  /** Set when this turn's text is the call's structured output. See {@link MessageEntry.output}. */
  output?: { value: JsonValue; schema?: JsonValue; name?: string },
): Array<TranscriptEntry | ResultPart> {
  const entries: Array<TranscriptEntry | ResultPart> = [];
  const hasText = turn.text !== undefined && turn.text.length > 0;
  const parts = messagePartsOf(turn.parts);
  // The turn's own clock, when the record timed it — `at` is the caller's override (the live path
  // stamps nothing), so a stored time is used only where none was passed in.
  at = at ?? turn.at;
  // The native `toolUseResult` is one record per user turn, so it can only be placed when the turn
  // holds exactly one result — ambiguity drops the annotation rather than guessing which call it
  // describes.
  const results = parts.filter((part): part is ResultPart => part.kind === "result");

  const stamp = <T extends { at?: number }>(entry: T): T => (at !== undefined ? { ...entry, at } : entry);

  // The thinking, above the answer it preceded. The turn's `thoughtMs` lands on the FIRST thought
  // row: it measures thinking-start → answer-start for the whole turn, so attaching it to every
  // block would report one duration several times.
  let firstThought = true;
  for (const part of parts) {
    if (part.kind !== "thought") continue;
    const timed = firstThought && turn.thoughtMs !== undefined ? { ...part, durationMs: turn.thoughtMs } : part;
    firstThought = false;
    entries.push(stamp(timed));
  }
  // A turn that is nothing but tool calls contributes no message — an empty assistant bubble above
  // three tool lines is a bubble that says only that the model spoke, which the lines already do.
  if (hasText || parts.length === 0) {
    entries.push({
      kind: "message",
      role: turn.role,
      ...(turn.by !== undefined ? { by: turn.by } : {}),
      ...(at !== undefined ? { at } : {}),
      ...(turn.text !== undefined ? { text: turn.text } : {}),
      ...(index !== undefined ? { turn: index } : {}),
      ...(output !== undefined ? { output } : {}),
      ...(turn.context !== undefined ? { context: turn.context } : {}),
      ...(turn.withdrawn === true ? { withdrawn: true } : {}),
    });
  }
  for (const part of parts) {
    if (part.kind === "thought") continue;
    entries.push(part.kind === "result" ? part : turn.calledBy !== undefined && part.kind === "tool" ? { ...stamp(part), calledBy: turn.calledBy } : stamp(part));
  }
  return entries;
}

/**
 * Attach each result to the call it answers, wherever that call was.
 *
 * A result is not an entry of its own: on screen it is the verdict on the line that made the call,
 * and the payload behind it. An ORPHAN — a result whose call is not in this conversation — becomes
 * its own line instead of vanishing, because a result nobody asked for is a fact about the record.
 */
/** Did it fail — because the provider flagged it, or because the payload says so. */
function failed(part: ResultPart): boolean {
  return part.failed === true || isErrorish(part.result);
}

/**
 * What the agent reports ABOUT a step while it runs, which is a figure on that step and no row of its
 * own: the tokens a thought has taken so far, and that a call is still running.
 */
export type ReportPart =
  | { kind: "report"; at?: number; of: "thinking"; tokens: number }
  | { kind: "report"; at?: number; of: "call"; calls: string[]; elapsedMs: number; retrying?: { attempt: number; of?: number }; detail: JsonValue };

type SaidPart = TranscriptEntry | ResultPart | ReportPart;

/** A `thinking_tokens` or `tool_progress` event as the report it is; anything else is not one. */
function reportOf(payload: Record<string, unknown>): ReportPart | undefined {
  if (payload["subtype"] === "thinking_tokens") {
    const more = payload["estimated_tokens_delta"];
    return { kind: "report", of: "thinking", tokens: typeof more === "number" && more > 0 ? more : 0 };
  }
  if (payload["type"] !== "tool_progress") return undefined;
  // A heartbeat names itself after its call (`<call>-heartbeat-3`); any other report, the call itself.
  // A call inside a subagent is not in this list, and its report is then the subagent's.
  const calls = [payload["tool_use_id"], payload["parent_tool_use_id"]].filter((id): id is string => typeof id === "string").map((id) => id.replace(/-heartbeat-\d+$/, ""));
  const seconds = payload["elapsed_time_seconds"];
  const retry = payload["subagent_retry"] as { attempt?: unknown; max_retries?: unknown } | undefined;
  return {
    kind: "report",
    of: "call",
    calls,
    elapsedMs: typeof seconds === "number" ? seconds * 1000 : 0,
    ...(typeof retry?.attempt === "number" ? { retrying: { attempt: retry.attempt, ...(typeof retry.max_retries === "number" ? { of: retry.max_retries } : {}) } } : {}),
    detail: payload as JsonValue,
  };
}

/**
 * Put each report on the step it is about. A thought's tokens are reported before the thought itself
 * lands, so they are held until it does; `thinking` is what is still held at the end — the thought in
 * progress. A report whose step is not here keeps a row: what the agent said is never left out.
 */
function foldReports(parts: readonly SaidPart[]): { parts: Array<TranscriptEntry | ResultPart>; thinking: number } {
  if (!parts.some((part) => part.kind === "report")) return { parts: parts as Array<TranscriptEntry | ResultPart>, thinking: 0 };
  const calls = new Map<string, ToolEntry>();
  for (const part of parts) if (part.kind === "tool" && part.callId !== undefined) calls.set(part.callId, part);
  const out: Array<TranscriptEntry | ResultPart> = [];
  let tokens = 0;
  // The model went on without its thought being kept: a stop, a failed request.
  const unclaimed = (): void => {
    if (tokens > 0) out.push(unkeptThinking(tokens));
    tokens = 0;
  };
  for (const part of parts) {
    if (part.kind === "report") {
      if (part.of === "thinking") {
        tokens += part.tokens;
        continue;
      }
      const id = part.calls.find((one) => calls.has(one));
      const call = id === undefined ? undefined : calls.get(id)!;
      if (call === undefined) {
        out.push({ ...rowOf(wordsOfEvent(part.detail), part.detail), ...(part.at !== undefined ? { at: part.at } : {}) });
        continue;
      }
      call.reported = { count: (call.reported?.count ?? 0) + 1, lastMs: Math.max(call.reported?.lastMs ?? 0, part.elapsedMs) };
      if (part.retrying !== undefined) call.retrying = part.retrying;
      else delete call.retrying;
      continue;
    }
    if (part.kind === "thought" && tokens > 0) {
      out.push({ ...part, tokens });
      tokens = 0;
      continue;
    }
    if (part.kind === "message" || (part.kind === "tool" && part.calledBy === undefined)) unclaimed();
    out.push(part);
  }
  // Held at the end of a record: nothing will claim it. (Of a stream: the thought still being thought.)
  return { parts: out, thinking: tokens };
}

const unkeptThinking = (tokens: number): EventEntry => ({ kind: "event", tone: "plain", routine: true, text: `Thinking that was not kept · ${aboutTokens(tokens)}` });

/** An event's words as its row, the whole payload behind it. */
function rowOf(words: EventWords, detail: JsonValue): EventEntry {
  return { kind: "event", ...words, detail };
}

function pairResults(entries: Array<TranscriptEntry | ResultPart>): TranscriptEntry[] {
  const byId = new Map<string, ToolEntry>();
  const unanswered: ToolEntry[] = [];
  const out: TranscriptEntry[] = [];
  for (const entry of entries) {
    if (entry.kind === "tool") {
      if (entry.callId !== undefined) byId.set(entry.callId, entry);
      unanswered.push(entry);
      out.push(entry);
      continue;
    }
    if (entry.kind !== "result") {
      out.push(entry);
      continue;
    }
    // By id where there is one; otherwise the oldest call still waiting, which is the only reading
    // available and the right one for a provider that answers in order.
    const call = entry.callId !== undefined ? byId.get(entry.callId) : unanswered[0];
    if (call === undefined) {
      out.push({
        kind: "tool",
        name: "result",
        summary: "",
        ok: !failed(entry),
        result: entry.result,
        ...(entry.detail !== undefined ? { detail: entry.detail } : {}),
      });
      continue;
    }
    call.result = entry.result;
    if (entry.detail !== undefined) call.detail = entry.detail;
    // Absent, not false: a call still in flight has no verdict, and rendering one as a failure is
    // the kind of wrong that gets acted on.
    call.ok = !failed(entry);
    const at = unanswered.indexOf(call);
    if (at >= 0) unanswered.splice(at, 1);
  }
  return out;
}

/** The answer being written right now: the text tail, the thinking tail, and every whole entry so far. */
export interface LiveTail {
  text: string;
  /** The reasoning being written, before its block lands on the finished turn. */
  thinking?: string;
  /**
   * When the reasoning tail began (host clock). Present with an EMPTY {@link LiveTail.text} it is
   * the "still thinking" state itself — the model has started reasoning and has not begun to
   * answer — which is what lets the row count up rather than merely pulse.
   */
  thinkingStartedAt?: number;
  /** When the answer tail began — the moment thinking stopped being the live state. */
  textStartedAt?: number;
  /** `{kind:"message", role, content}` turns and `{kind:"event", event}` passthroughs, in order. */
  entries?: readonly JsonValue[];
  /**
   * SUBAGENT turns streaming by, keyed by the spawning call — the live counterpart of
   * `SessionView.sidechains`, which does not exist until the record closes. Kept out of `entries`
   * because they are not this thread's; the doorway row and the sidechain panel are where they
   * render, while the run is still going.
   */
  sidechains?: Readonly<Record<string, readonly JsonValue[]>>;
  /**
   * The tool call whose ARGUMENTS are still being written, when one is — see `WritingTool`.
   *
   * The gap it fills is the one between a model deciding to make something and the call that makes
   * it existing. For a page of any size that gap is the bulk of the turn, and everything else on
   * this object is empty for the whole of it: the answer has not started, the thinking is over, and
   * the call is not a call yet.
   */
  writing?: WritingTool;
}

/**
 * One event as entries, wherever it came from — a live `{kind:"event"}` passthrough (the executor's
 * event, payload nested under `provider_event`) or a record's pinned provider event (the payload
 * itself). Shown rather than dropped, in words (`eventWords.ts`), and every row opens to the whole
 * payload. A report about a step is a figure on that step ({@link ReportPart}). TWO are not shown:
 * `stream_event` is delta bookkeeping whose content arrives again on the finished turn, and a row
 * per fragment would bury the conversation under it; `task_progress` restates a subagent's call,
 * which is a row of that subagent's own conversation.
 */
export function eventEntry(event: JsonValue): Array<TranscriptEntry | ReportPart> {
  const e = (event ?? {}) as Record<string, unknown>;
  if (e["type"] === "progress" && typeof e["message"] === "string") {
    return [{ kind: "event", tone: "plain", text: e["message"] as string }];
  }
  if (e["type"] === CUT_OFF_EVENT) {
    return [{ kind: "event", tone: "warn", text: "the app closed before this turn finished — everything above is what had been recorded" }];
  }
  if (e["type"] === TURN_ENDED_EVENT) {
    const words = wordsOfEnding(String(e["reason"]), typeof e["detail"] === "string" ? e["detail"] : undefined);
    return words === undefined ? [] : [{ kind: "event", ...words }];
  }
  if (e["type"] === "events_dropped") {
    return [{ kind: "event", tone: "warn", text: `${String(e["count"] ?? "?")} stream events were dropped before anything could show them` }];
  }
  const payload = e["type"] === "provider_event" ? ((e["payload"] ?? {}) as Record<string, unknown>) : e;
  if (payload["type"] === "stream_event") return [];
  const detail = payload as JsonValue;
  const subtype = typeof payload["subtype"] === "string" ? (payload["subtype"] as string) : "";
  const report = reportOf(payload);
  if (report !== undefined) return [report];
  // The second named exception: one per tool a subagent uses, naming the tool, and that call is a row
  // of the subagent's own conversation behind its doorway (streamed, or followed in its file:
  // `UnstreamedChains`). As rows of their own they were 95 lines in one conversation with nothing
  // else of that work beside them (t-wdxyhs1w6w, 2026-11-12).
  if (subtype === "task_progress") return [];
  if (subtype === "compact_boundary") {
    const said = compactionOfEvent(payload);
    return [
      {
        kind: "compaction",
        ...(said?.id !== undefined ? { id: said.id } : {}),
        ...(said?.trigger !== undefined ? { trigger: said.trigger } : {}),
        ...(said?.before !== undefined ? { before: said.before } : {}),
        ...(said?.after !== undefined ? { after: said.after } : {}),
        ...(said?.durationMs !== undefined ? { durationMs: said.durationMs } : {}),
      },
    ];
  }
  return [rowOf(wordsOfEvent(detail), detail)];
}

// --- native session lines -----------------------------------------------------

/**
 * What the agent's own session file said around the conversation — `SessionView.native`.
 *
 * EVENTS only. The file's message lines used to arrive here too, as position markers to be paired
 * with the record's turns by role and order so their `toolUseResult` could land on a tool line —
 * a weave that existed because the file and the stream were two encodings with no key joining them,
 * and that was off by one the moment a run began, since the file holds the prompt the stream never
 * carried. They are merged into the entries at capture now (RECORDS.md), so what is left is what
 * genuinely has no message to belong to: context injections, queued operations, the agent's own
 * name for the conversation. Those splice by index, the way the pinned provider events always did.
 */
function nativeRecordOf(raw: JsonValue): Record<string, JsonValue> | undefined {
  return raw !== null && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, JsonValue>) : undefined;
}

/** How a non-message native line reads as a row. `undefined` means it is not worth one. */
function nativeEventOf(raw: JsonValue): EventEntry | undefined {
  const line = nativeRecordOf(raw);
  // A line that would not parse was captured as the raw string — a fact about the file, shown as one.
  if (line === undefined) return { kind: "event", tone: "warn", text: "unreadable native line", detail: raw };
  const type = line["type"];
  // Bookkeeping that duplicates what the transcript already shows: the prompt is the conversation's
  // own first message. Stored faithfully, told never.
  if (type === "last-prompt") return undefined;
  // The agent's NAME for the conversation, which is not something that happened in it. It is also
  // re-emitted verbatim at every checkpoint — 57 identical lines in one observed file — so as a row
  // it was the same sentence stamped through the transcript at random intervals. The fact is not
  // lost: {@link agentTitleOf} reads it, and the Chat view puts it where a name belongs, on the
  // conversation.
  if (type === "ai-title") return undefined;
  return rowOf(wordsOfLine(raw), raw);
}

/**
 * What the AGENT called this conversation, when its session file said so.
 *
 * The LAST such line wins: the agent re-emits its title as the conversation goes and may revise it,
 * so the newest is the one it currently believes. Read off the record rather than pushed at rename
 * time, which is what makes it self-healing — a conversation whose run finished while nobody was
 * looking gets its name the next time somebody opens it.
 */
export function agentTitleOf(session: SessionView | null | undefined): string | undefined {
  let title: string | undefined;
  for (const { line } of session?.native ?? []) {
    const record = nativeRecordOf(line);
    if (record?.["type"] !== "ai-title") continue;
    if (typeof record["aiTitle"] === "string" && record["aiTitle"].trim() !== "") title = record["aiTitle"].trim();
  }
  return title;
}

/**
 * One live entry as transcript rows — the same reading a stored turn gets, before the record exists.
 *
 * A `message` entry is a finished turn and goes through {@link messageOf} exactly as a stored one
 * would, tool calls and all. Everything else is shown rather than dropped, named as well as it can
 * be, with the raw payload behind the row: the contract with the person watching is that the whole
 * stream reaches the screen in order, understood or not.
 *
 * `within` names the sidechain being rendered, when one is. A tagged turn renders only into ITS
 * chain and an untagged one only into the main flow — the same rule read from both sides, and the
 * reason a subagent's words can stream live without ever being misattributed to the thread that
 * spawned it.
 */
export function liveEntriesOf(entry: JsonValue, within?: string): SaidPart[] {
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
    return [{ kind: "tool", name: "stream", summary: "", args: entry }];
  }
  const rec = entry as Record<string, unknown>;
  if (rec["kind"] === "message") {
    // A turn belongs to exactly one flow: the chain its tag names, or the main thread if untagged.
    // Anywhere else it is withheld rather than misattributed.
    if (rec["parentToolUseId"] !== within) return [];
    const role = typeof rec["role"] === "string" ? (rec["role"] as string) : "assistant";
    // The content is the provider's whole message object — {role, content} with provider-shaped
    // parts — the very shape a stored turn holds, so it is read the same way.
    const message = (rec["content"] ?? {}) as { content?: unknown };
    /**
     * The stamps the stream measured, which live OUTSIDE the provider's message.
     *
     * `LiveTurnLog.apply` puts `at`, `startedAt` and `thoughtMs` on the ITEM — beside `content`,
     * never inside it, because `content` is the provider's own object and a replay sends it back
     * verbatim. This read them off nothing, so "thought for 12 s" was a number the live row carried
     * while the tail was still growing and lost the instant the turn finished: the tail row went
     * away and the settled turn that replaced it had never been told how long it took. The stored
     * record keeps them on the entry (`entry.timing`), which is why re-opening the run showed the
     * duration a watcher had just seen disappear.
     */
    const num = (key: string): number | undefined => (typeof rec[key] === "number" ? (rec[key] as number) : undefined);
    const times = {
      ...(num("at") !== undefined ? { at: num("at")! } : {}),
      ...(num("startedAt") !== undefined ? { startedAt: num("startedAt")! } : {}),
      ...(num("thoughtMs") !== undefined ? { thoughtMs: num("thoughtMs")! } : {}),
      // Not a time, but carried the same way: the entry's own fact, beside the provider's message.
      ...(typeof rec["calledBy"] === "string" ? { calledBy: rec["calledBy"] as string } : {}),
    };
    if (typeof message.content === "string") return messageOf({ role, text: message.content, ...times });
    const parts = Array.isArray(message.content) ? message.content : [];
    const text = parts
      .filter((p): p is { type: string; text: string } => (p as { type?: unknown })?.type === "text" && typeof (p as { text?: unknown }).text === "string")
      .map((p) => p.text)
      .join("");
    return messageOf({
      role,
      ...(text.length > 0 ? { text } : {}),
      ...(parts.length > 0 ? { parts: parts as JsonValue } : {}),
      ...times,
    });
  }
  if (rec["kind"] === "event") {
    // `LiveTurnLog.apply` stamps the item with when it arrived, which is how long a wait has gone on.
    const at = typeof rec["at"] === "number" ? rec["at"] : undefined;
    return eventEntry(rec["event"] as JsonValue).map((row) => ((row.kind === "event" || row.kind === "report") && at !== undefined && row.at === undefined ? { ...row, at } : row));
  }
  return [{ kind: "tool", name: "stream", summary: "", args: entry }];
}

/**
 * What the model is doing RIGHT NOW — one state, for one line that says so.
 *
 * The generalisation of the writing row, and the reason it is worth generalising: a run already
 * announces itself five different ways, in five different places, and every one of them is a row in
 * stream order. Rows in stream order are the right shape for a RECORD and the wrong shape for a
 * question about the present, because where the answer is depends on how much has happened — a
 * thinking row four screens up, a waiting tool call behind a closed fold, an artifact block tall
 * enough to push the live edge out of the viewport. "Is it still going, and on what" should be
 * answerable without hunting, and that means one fixed place rather than the newest of five.
 *
 * Derived, never accumulated. Everything here is already on screen somewhere; this is a reading of
 * it, so there is no second source of truth to drift — which is the failure a status bar invites
 * and the reason this is a pure function of the entries and the tail rather than its own state.
 */
export type LiveStatus =
  /** A tool call's arguments are streaming — see {@link WritingEntry}. Sized, not timed: what a
   *  reader wants to know about a page being written is how much of it there is. */
  | { kind: "writing"; name: string; path?: string; chars: number }
  /** The answer is being written. */
  | { kind: "answering"; since?: number }
  /** The model is reasoning and has not begun to answer. */
  | { kind: "thinking"; since?: number; tokens?: number }
  /** A request to the model failed and the agent is waiting to ask again: which try, and when. */
  | { kind: "retrying"; attempt?: number; of?: number; nextAt?: number }
  /**
   * A call has been made and its result has not come back — the wait that is somebody else's. `about`:
   * for a call a TOOL made (the approval prompt, a permission check), the call it is about — what a
   * person reads the wait by ("Fetch page · https://example.com"), not the host call's own arguments.
   */
  | { kind: "running"; name: string; summary: string; since?: number; about?: { name: string; summary: string }; checker?: string }
  /**
   * The agent is compacting its conversation — claude's own `status: "compacting"`, which it says before
   * a compaction and clears (`status: null`, then the `compact_boundary`) once it is done. A minute or
   * more in which nothing else arrives, and which used to read "Working" (the person, 2026-11-22).
   */
  | { kind: "compacting"; since?: number }
  /** The run is in a `sleep()` (decision 0038): nothing works, and it goes on by itself at `until`. */
  | { kind: "asleep"; until: number }
  /** Something is running and has said nothing yet. The honest floor: a turn that has started. */
  | { kind: "working" };

/**
 * Read the live state off what is already being shown.
 *
 * Ordered by what SUPERSEDES what, not by importance. The stream moves thinking → answer →
 * arguments → call, each step ending the one before it, so the test that comes first is the one
 * furthest along: a text tail beside a running clock means the thinking is over, and a half-written
 * argument list means the answer is.
 *
 * `running` is asked rather than inferred, because an unanswered call is not proof of one. A record
 * that ended mid-flight keeps its last call forever unanswered, and a bar that read that as activity
 * would report a crashed run from last week as a run in progress.
 */
export function liveStatusOf(
  entries: readonly TranscriptEntry[],
  tail: LiveTail | null | undefined,
  running: boolean,
): LiveStatus | null {
  if (!running) return null;
  const compacting = compactingSince(entries);
  if (compacting !== undefined) return { kind: "compacting", ...(compacting !== null ? { since: compacting } : {}) };
  if (tail?.writing !== undefined) {
    const path = writingPath(tail.writing.head);
    return { kind: "writing", name: tail.writing.name, chars: tail.writing.chars, ...(path !== undefined ? { path } : {}) };
  }
  if (tail !== null && tail !== undefined && tail.text.length > 0) {
    return { kind: "answering", ...(tail.textStartedAt !== undefined ? { since: tail.textStartedAt } : {}) };
  }
  const retrying = retryingOf(tail);
  if (retrying !== undefined) return retrying;
  if (tail?.thinkingStartedAt !== undefined) {
    // The thought in progress is the last entry, but for what the turn writes after it.
    const tokens = [...entries].reverse().find((entry): entry is ThoughtEntry => entry.kind === "thought" && entry.live === true)?.tokens;
    return { kind: "thinking", since: tail.thinkingStartedAt, ...(tokens !== undefined ? { tokens } : {}) };
  }
  // The LAST unanswered call, because parallel calls settle one at a time and the newest is the one
  // still being waited on when the others have come back — and only in the stretch since the last
  // message: a call further up that never answered is not what this turn is doing (a chat whose old
  // turn ended on an unanswered `git fetch` would otherwise say "Running git fetch" for every turn
  // after it). A call held at a gate (the approval prompt, a permission check) wins over a newer one,
  // though: the calls after it are queued behind it, not running, and the turn waits on the gate (the
  // person, 2026-11-04: "Running Read file" beside the approval it was queued behind).
  let found: number | undefined;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i]!;
    if (entry.kind === "message") break;
    if (entry.kind !== "tool" || entry.ok !== undefined || entry.result !== undefined) continue;
    found ??= i;
    if (entry.name === APPROVAL_PROMPT_FUNCTION || entry.name === PERMISSION_CHECK) {
      found = i;
      break;
    }
  }
  if (found !== undefined) {
    const entry = entries[found] as ToolEntry;
    const until = wakesAt(entry);
    if (until !== undefined) return { kind: "asleep", until };
    const about = entry.calledBy !== undefined ? callerOf(entries, found, entry.calledBy) : undefined;
    // A permission check says which function is checking: "Checking with auto".
    const checker = entry.name === PERMISSION_CHECK ? (entry.args as { function?: unknown } | undefined)?.function : undefined;
    return {
      kind: "running",
      name: entry.name,
      summary: entry.summary,
      ...(entry.at !== undefined ? { since: entry.at } : {}),
      ...(about !== undefined ? { about: { name: about.name, summary: about.summary } } : {}),
      ...(typeof checker === "string" ? { checker } : {}),
    };
  }
  return { kind: "working" };
}

/** When a script's `sleep()` ends: the call names the moment. Its row reads by its step's name ("sleep 2 days"), so the function is `fn`. Undefined for any other call. */
function wakesAt(entry: ToolEntry): number | undefined {
  const until = (entry.fn ?? entry.name) === "sleep" ? (entry.args as { until?: unknown } | undefined)?.until : undefined;
  const at = typeof until === "string" ? Date.parse(until) : Number.NaN;
  return Number.isFinite(at) ? at : undefined;
}

/**
 * The wait before the agent asks its model again (`api_retry`), while that is the newest thing the
 * stream carried: whatever comes next — the answer, its thinking, another try — ends it.
 */
function retryingOf(tail: LiveTail | null | undefined): LiveStatus | undefined {
  const last = tail?.entries?.[tail.entries.length - 1] as { kind?: unknown; at?: unknown; event?: JsonValue } | undefined;
  if (last?.kind !== "event") return undefined;
  const event = (last.event ?? {}) as Record<string, unknown>;
  const said = (event["type"] === "provider_event" ? (event["payload"] ?? {}) : event) as Record<string, unknown>;
  if (said["subtype"] !== "api_retry") return undefined;
  const num = (key: string): number | undefined => (typeof said[key] === "number" ? (said[key] as number) : undefined);
  const delay = num("retry_delay_ms");
  return {
    kind: "retrying",
    ...(num("attempt") !== undefined ? { attempt: num("attempt")! } : {}),
    ...(num("max_retries") !== undefined ? { of: num("max_retries")! } : {}),
    ...(typeof last.at === "number" && delay !== undefined ? { nextAt: last.at + delay } : {}),
  };
}

/**
 * When the agent began compacting, when that is the newest thing it said since the last message: the
 * time of the first `status: "compacting"` in the run of them (claude says it more than once in one
 * compaction), `null` for one that carries no time, `undefined` when it is not compacting. Any other
 * status (`null` once done, `requesting`) or the boundary itself ends it.
 */
function compactingSince(entries: readonly TranscriptEntry[]): number | null | undefined {
  let since: number | null | undefined;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i]!;
    if (entry.kind === "message" || entry.kind === "compaction") break;
    const status = agentStatusOf(entry);
    if (status === undefined) continue;
    if (status !== "compacting") break;
    since = entry.kind === "event" && entry.at !== undefined ? entry.at : null;
  }
  return since;
}

/** An agent's `system`/`status` line's status: the word, `null` when it clears one, `undefined` for any other row. */
function agentStatusOf(entry: TranscriptEntry): string | null | undefined {
  if (entry.kind !== "event" || entry.detail === null || typeof entry.detail !== "object" || Array.isArray(entry.detail)) return undefined;
  const line = entry.detail as Record<string, unknown>;
  if (line["subtype"] !== "status") return undefined;
  return typeof line["status"] === "string" ? line["status"] : null;
}

/** The call a tool's call was made BY — searched back from it, since a caller comes before what it calls. */
function callerOf(entries: readonly TranscriptEntry[], from: number, callId: string): ToolEntry | undefined {
  for (let i = from - 1; i >= 0; i -= 1) {
    const entry = entries[i]!;
    if (entry.kind === "tool" && entry.callId === callId) return entry;
  }
  return undefined;
}

/**
 * One instance's transcript: its conversation, with the journal facts that belong to it.
 *
 * `journal` is filtered to THIS instance's state — the projection is per task, and dropping that
 * filter is precisely the bug where opening one state showed the whole run's events underneath it.
 * A journal turn carries a `stateId` and nothing finer, so a state that ran twice shows both passes'
 * events on both cards; the alternative is showing neither, and an event attributed to the right
 * state and the wrong iteration is still the right event.
 *
 * `live` is the stream so far — appended after the stored turns, in stream order, with the text
 * tail last: while the record is open the stream IS the conversation, and everything on it is
 * rendered whether or not it has a name here. A bare string is accepted for callers that only
 * carry the text.
 *
 * `pending` is a message that has been SENT and is not in the record yet (see `ChatThread`). It is
 * placed here rather than by the caller because only this function knows where the seam is: between
 * everything settled and everything streaming. Appended to the end — which is what the Chat view
 * used to do — it sat UNDER the thinking and the half-written answer it had provoked, and stayed
 * there until the turn landed and the record put it back where it belonged.
 *
 * A LIST of them, because a conversation takes more than one at a time: a message sent mid-turn joins
 * the turn in flight, so two can be outstanding at once, and a single slot showed the newer and lost
 * the older until the record caught up.
 */
export function entriesOf(
  session: SessionView | null,
  journal: readonly ConversationTurn[] = [],
  live?: LiveTail | string | null,
  pending?: string | readonly string[],
): TranscriptEntry[] {
  const said: SaidPart[] = [];
  // The record's pinned provider events, spliced where they happened — an event's index counts the
  // turns that preceded it, so it renders before the turn it interrupted. Unlike the native lines
  // below, these were measured against exactly the messages the turns came from: the index IS the seam.
  const stored = session?.providerEvents ?? [];
  let nextEvent = 0;
  // The agent's own session-file facts. They are EVENTS only now — the message envelopes were
  // folded onto the entries they annotate at capture — so they splice by index exactly as the pinned
  // provider events do, and the role-and-order weave that used to pair them is gone with them.
  const native = session?.native ?? [];
  let nextNative = 0;
  // Where the call's structured output actually is — see `SessionOutput`. Two indexes because there
  // are two places it can be, and a `SessionOutput` sets exactly one of them.
  const outputs = { turn: new Map<number, SessionOutput>(), call: new Map<string, SessionOutput>() };
  for (const out of session?.outputs ?? []) {
    if (out.turn !== undefined) outputs.turn.set(out.turn, out);
    else if (out.callId !== undefined) outputs.call.set(out.callId, out);
  }
  const turns = session?.turns ?? [];
  // Only the conversation's end, when it was sent from there (`SessionView.first`): every index still
  // counts from its start.
  const first = session?.first ?? 0;
  for (const [k, turn] of turns.entries()) {
    const i = first + k;
    for (; nextEvent < stored.length && stored[nextEvent]!.index <= i; nextEvent++) {
      said.push(...eventEntry(stored[nextEvent]!.event));
    }
    for (; nextNative < native.length && native[nextNative]!.index <= i; nextNative++) {
      const event = nativeEventOf(native[nextNative]!.line);
      if (event !== undefined) said.push(event);
    }
    const output = outputs.turn.get(i);
    said.push(
      ...messageOf(
        turn,
        undefined,
        i,
        output === undefined
          ? undefined
          : {
              value: output.value,
              ...(output.schema !== undefined ? { schema: output.schema } : {}),
              ...(output.name !== undefined ? { name: output.name } : {}),
            },
      ),
    );
  }
  // Whatever the file said after the last turn — a title, bookkeeping.
  for (; nextNative < native.length; nextNative += 1) {
    const event = nativeEventOf(native[nextNative]!.line);
    if (event !== undefined) said.push(event);
  }
  for (; nextEvent < stored.length; nextEvent++) said.push(...eventEntry(stored[nextEvent]!.event));
  // Across the whole conversation, not per turn: `tool_use` and its `tool_result` are on different
  // turns in every Anthropic-shaped record, which is most of them.
  // One compaction, one line: a record holds the stream's copy where it happened and the session file's
  // folded onto its end, so the first of an id is the one in the right place.
  const compacted = new Set<string>();
  const settled = foldReports(said);
  if (settled.thinking > 0) settled.parts.push(unkeptThinking(settled.thinking));
  const entries: TranscriptEntry[] = pairResults(settled.parts).filter((entry) => {
    if (entry.kind !== "compaction" || entry.id === undefined) return true;
    if (compacted.has(entry.id)) return false;
    compacted.add(entry.id);
    return true;
  });
  // What the journal says from where the thread held begins: what it says of the turns not held would
  // stand above them, alone, until they are.
  const since = first > 0 ? turns.find((turn) => turn.at !== undefined)?.at : undefined;
  for (const turn of journal) {
    const event = eventOf(turn);
    if (event === undefined) continue;
    if (since !== undefined && "at" in event && event.at !== undefined && event.at < since) continue;
    entries.push(event);
  }
  /**
   * Interleave the two sources by time, WITHOUT letting an unstamped entry jump the queue.
   *
   * An untimed entry inherits the last stamp seen before it, so it keeps the position it was
   * produced in rather than sorting to the front. Treating absent as zero was harmless only while
   * nothing in a session's own turns carried a clock; now that they do (`entry.timing`), a run's
   * tool rows, its native lines and its thought blocks would all have sorted above the conversation
   * they belong to — the exact inversion this comment used to warn about, arriving from the other
   * side. The sort is stable, so equal keys keep insertion order and a burst inside one millisecond
   * still reads in the order it happened.
   */
  let carried = 0;
  const keys = new Map<TranscriptEntry, number>();
  for (const entry of entries) {
    const at = "at" in entry ? entry.at : undefined;
    if (at !== undefined) carried = at;
    keys.set(entry, carried);
  }
  entries.sort((a, b) => (keys.get(a) ?? 0) - (keys.get(b) ?? 0));
  // After everything the record holds and before anything still arriving: it was said first, and the
  // stream below it is the answer to it. No `turn` — the record does not hold this message yet, so
  // there is no position to offer an edit at.
  const tail: LiveTail | null = typeof live === "string" ? { text: live } : (live ?? null);
  const streamed: SaidPart[] = [];
  for (const entry of tail?.entries ?? []) streamed.push(...liveEntriesOf(entry));
  // Not one the stream already holds: a message that JOINED the reply in flight (Send now) is in the
  // stream, at its place, from the moment it joined — and drawn here as well it read twice until the
  // record took both away (2026-12-05: "when i pressed it twice, it was added to the conversation twice").
  const joined = streamed.flatMap((entry) => ("kind" in entry && entry.kind === "message" && entry.role === "user" ? [entry.text] : []));
  for (const text of pending === undefined ? [] : typeof pending === "string" ? [pending] : pending) {
    if (joined.some((said) => holdsSentMessage(said, text))) continue;
    entries.push({ kind: "message", role: "user", text });
  }
  if (tail !== null) {
    // Paired within the stream: a live tool_result answers a live tool_use, and the record's own
    // entries are already settled above.
    const { parts, thinking: thinkingTokens } = foldReports(streamed);
    entries.push(...pairResults(parts));
    // Thinking before text, because that is the order a turn happens in — the model reasons, then
    // answers. The tail is a thought row like any settled one, growing as the deltas arrive — and
    // marked LIVE while the answer has not started, which is precisely "still thinking". Once text
    // begins the thinking is over: the row keeps the duration it took and stops pulsing.
    // A started clock is enough on its own: a WITHHELD think has no text to grow, and gating the row
    // on text is what made four minutes of reasoning render as nothing at all.
    if ((tail.thinking !== undefined && tail.thinking.length > 0) || tail.thinkingStartedAt !== undefined) {
      const thinking = tail.thinkingStartedAt;
      const answering = tail.text.length > 0;
      entries.push({
        kind: "thought",
        text: tail.thinking ?? "",
        ...(answering ? {} : { live: true }),
        ...(thinking !== undefined ? { startedAt: thinking } : {}),
        ...(thinkingTokens > 0 ? { tokens: thinkingTokens } : {}),
        ...(answering && thinking !== undefined && tail.textStartedAt !== undefined
          ? { durationMs: Math.max(0, tail.textStartedAt - thinking) }
          : {}),
      });
    }
    if (tail.text.length > 0) entries.push({ kind: "live", text: tail.text });
    // LAST, because it is the thing happening now: the thinking is over, the answer (if any) is
    // written, and what remains is a call being assembled. A `chars` of zero is still a row — the
    // block has opened and the tool is named, which is already more than a blank panel says.
    if (tail.writing !== undefined) {
      const path = writingPath(tail.writing.head);
      entries.push({
        kind: "writing",
        name: tail.writing.name,
        chars: tail.writing.chars,
        ...(path !== undefined ? { path } : {}),
      });
    }
  }
  // How the call ENDED, when it did not end well — last, because it is the thing that happened
  // after everything above it. A transcript that simply stops is indistinguishable from one that
  // was cut off, and the difference is exactly what a reader of a crashed run is trying to
  // establish: whether what they are looking at is all there was.
  //
  // A call that has not ended gets nothing, and that is not the same as saying nothing: `running`
  // is a status of its own now, and the live edge below already says the call is speaking. It used
  // to arrive here as `interrupted`, so watching a run meant reading its own death notice under
  // every state that was still talking.
  if (session?.status === "interrupted") {
    entries.push({
      kind: "event",
      tone: "warn",
      text: "the process ended before this call finished — everything above is what had been recorded",
    });
  } else if (session?.status === "error") {
    entries.push({ kind: "event", tone: "bad", text: "this call failed" });
  }
  markRefusals(entries);
  settleNotices(entries);
  // A call whose subagent conversation exists becomes the doorway to it — whether the record kept
  // the chain, or its turns are still streaming by. After the live append on purpose: while the run
  // is going the Task call itself is a live entry, and it is a doorway the moment its chain speaks.
  const chains = session?.sidechains ?? {};
  const liveChains = tail?.sidechains ?? {};
  for (const entry of entries) {
    if (entry.kind !== "tool" || entry.callId === undefined) continue;
    if (chains[entry.callId] !== undefined || liveChains[entry.callId] !== undefined) entry.sidechain = entry.callId;
    // And the call that DELIVERED the output, when a transport delivered it that way. Marked in the
    // same pass and by the same key as a doorway, because it is the same kind of fact: something
    // about this call that only the record either side of the conversation could know.
    const output = outputs.call.get(entry.callId);
    if (output !== undefined) {
      entry.output = {
        value: output.value,
        ...(output.schema !== undefined ? { schema: output.schema } : {}),
        ...(output.name !== undefined ? { name: output.name } : {}),
      };
    }
  }
  return entries;
}

/**
 * A subagent conversation's entries — the turns behind one spawning call, read exactly the way the
 * main thread is: same pairing, same thinking rows, same everything, because it IS a conversation
 * and differs only in who was speaking.
 *
 * `live` is the chain's turns still streaming by (see {@link LiveTail.sidechains}), appended after
 * whatever the record already holds — for an open record that is everything, because the sidechains
 * land with the record at close.
 *
 * A spawning call INSIDE the chain is marked as a doorway of its own: a subagent that spawned a
 * subagent keys the nested chain by its own call id in the same flat map, so the walk can continue.
 * `liveChains` is the whole live map, so a nested chain still streaming (or followed in its file:
 * `UnstreamedChains`) is a doorway before the record holds it.
 */
export function sidechainEntriesOf(
  session: SessionView | null,
  call: string,
  live?: readonly JsonValue[],
  liveChains?: Readonly<Record<string, readonly JsonValue[]>>,
): TranscriptEntry[] {
  const said: SaidPart[] = [];
  for (const turn of session?.sidechains?.[call] ?? []) said.push(...messageOf(turn));
  for (const entry of live ?? []) said.push(...liveEntriesOf(entry, call));
  const entries = pairResults(foldReports(said).parts);
  markRefusals(entries);
  settleNotices(entries);
  const chains = session?.sidechains ?? {};
  for (const entry of entries) {
    if (entry.kind === "tool" && entry.callId !== undefined && entry.callId !== call && (chains[entry.callId] !== undefined || liveChains?.[entry.callId] !== undefined)) {
      entry.sidechain = entry.callId;
    }
  }
  return entries;
}

/**
 * Mark each call the steps under it say was refused or never answered ({@link Refusal}). The later step
 * wins: auto unsure, then the person's no, is the person's.
 *
 * A step is read by what it came to: a check that denied names its function ("auto") or its rule ("the
 * permission set"); an approval the person denied is "you"; one answered by nobody — a stop, the app
 * closing, the call ending first — or never answered at all by a call that has its result is not run.
 */
export function markRefusals(entries: readonly TranscriptEntry[]): void {
  const calls = new Map<string, ToolEntry>();
  for (const entry of entries) if (entry.kind === "tool" && entry.callId !== undefined && entry.calledBy === undefined) calls.set(entry.callId, entry);
  for (const step of entries) {
    if (step.kind !== "tool" || step.calledBy === undefined) continue;
    const call = calls.get(step.calledBy);
    if (call === undefined) continue;
    const refusal = refusalOfStep(step, call);
    if (refusal !== undefined) call.refused = refusal;
    // Its answer, not the step's, says it is over: a call the app closed under is held by nothing now.
    if (step.ok === undefined && step.result === undefined && call.ok === undefined && call.result === undefined) call.held = true;
  }
}

/**
 * A notice drawn once and offering only what still helps. The agent's own "permission denied" for a call
 * whose row already says who refused it is a line of the full list and no more; and what a notice offers
 * to do (Continue) is offered only while it ends the conversation — a message after it has moved on.
 */
function settleNotices(entries: TranscriptEntry[]): void {
  const refused = new Set(entries.flatMap((entry) => (entry.kind === "tool" && entry.refused !== undefined && entry.callId !== undefined ? [entry.callId] : [])));
  let ended = true;
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i]!;
    if (entry.kind !== "event") {
      ended = false;
      continue;
    }
    if (entry.notice === undefined) continue;
    const call = entry.notice.denied?.callId;
    if (call !== undefined && refused.has(call)) delete entry.notice;
    else if (!ended && entry.notice.next !== undefined) {
      const { next: _, ...rest } = entry.notice;
      entry.notice = rest;
    }
  }
}

/** What one step under a call says of it — see {@link markRefusals}. */
function refusalOfStep(step: ToolEntry, call: ToolEntry): Refusal | undefined {
  const args = (step.args ?? {}) as { function?: unknown; rule?: unknown };
  const data = (step.detail ?? {}) as { verdict?: unknown; decision?: unknown; by?: unknown };
  if (step.name === PERMISSION_CHECK) {
    if (data.verdict !== "deny") return undefined;
    const fn = typeof args.function === "string" ? args.function : "a permission function";
    return { kind: "denied", by: args.rule === true ? fn : permissionFunctionLabel(fn) };
  }
  if (step.name !== APPROVAL_PROMPT_FUNCTION) return undefined;
  if (data.decision === undefined) return call.ok !== undefined || call.result !== undefined ? { kind: "not run" } : undefined;
  if (data.decision !== "deny") return undefined;
  return data.by === undefined || data.by === "person" ? { kind: "denied", by: "you" } : { kind: "not run" };
}

/** Journal turns belonging to one state. See {@link entriesOf} on why this is by state, not instance. */
export function journalFor(turns: readonly ConversationTurn[], stateId: string | undefined): ConversationTurn[] {
  if (stateId === undefined) return [];
  return turns.filter((turn) => turn.stateId === stateId);
}

// --- the signature line -------------------------------------------------------

/** How long a previewed value may be before it is cut. Roughly one line of a card header. */
const PREVIEW = 48;

/**
 * A value as it appears in a card header — short enough for one line.
 *
 * A preview, not a description: the first words of a 4 kB document tell you which document it is,
 * where `markdown, 4.2 kB` tells you only that documents exist. The full value is shown in the
 * conversation, so this never has to be the whole story.
 */
export function previewOf(value: JsonValue | undefined): string {
  if (value === undefined) return "—";
  if (value === null) return "null";
  if (typeof value === "string") {
    const flat = value.replace(/\s+/g, " ").trim();
    return flat.length > PREVIEW ? `"${flat.slice(0, PREVIEW)}…"` : `"${flat}"`;
  }
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    const printed = JSON.stringify(value);
    return printed.length > PREVIEW ? `${value.length} items` : printed;
  }
  const printed = JSON.stringify(value);
  return printed.length > PREVIEW ? `${Object.keys(value).length} fields` : printed;
}

/** One parameter of a card's signature. */
export interface SignatureParam {
  name: string;
  preview: string;
}

/**
 * The call-signature line for a run: `draft {goals=3 items, context="# Context…"}`.
 *
 * It is the same information a board card carries, in the same shape, because they are the same
 * object seen twice — a run, and what it was called with.
 *
 * When the state named itself (see `resolveLabel`), that name IS the signature and the parameters
 * are dropped: a label of `.inputs.description` already shows the input that identifies the run, and
 * repeating the rest is noise on a line with no room for it. With no label, every parameter is
 * listed, which is the honest fallback — something has to tell four runs apart.
 */
export function signatureOf(node: Pick<InstanceNode, "childKey" | "stateId" | "label" | "inputs">): {
  name: string;
  label?: string;
  params: SignatureParam[];
} {
  // The child KEY, not the state id: one state file can be mounted under several keys, and the key
  // is what the parent called it. Falls back to the last segment of the id for a state entered as a
  // root, which has no key.
  const name = node.childKey ?? node.stateId.split("/").pop() ?? node.stateId;
  if (node.label !== undefined && node.label.length > 0) return { name, label: node.label, params: [] };
  const inputs = node.inputs ?? {};
  return { name, params: Object.entries(inputs).map(([key, value]) => ({ name: key, preview: previewOf(value) })) };
}

// --- how long a pause was -----------------------------------------------------

/**
 * A silence between two messages, when it was long enough to be worth saying.
 *
 * The transcript used to answer "when" with a hover clock and nothing else, so two messages an hour
 * apart looked exactly like two messages a second apart. The fix is not a timestamp on every line —
 * a permanent grey clock above every paragraph the model wrote is a line nobody reads and everybody
 * sees. It is to draw the PAUSE, because the pause is the part that carries meaning: you left, you
 * came back, you picked it up the next morning.
 *
 * So the space between two messages is sized to the silence and the label is elapsed time, not a
 * date — a floating chip carries the day (see `DayChip`), and a label that repeated it would be the
 * ruled separator this replaced. The one exception is the boundary between two days, which is the
 * only gap whose label is not a duration: `15 hours later` is arithmetic nobody wants to do, and
 * the weekday is the one thing neither the chip nor a duration says on its own.
 */
export type GapSize = "mins" | "hours" | "day";

export interface Gap {
  size: GapSize;
  /** `26 minutes later`, `3 hours later`, `Tuesday`, `Mon 17 Aug`. */
  label: string;
}

/** Under this, a pause is just the rhythm of a conversation and annotating it is noise. */
const GAP_FLOOR_MS = 5 * 60_000;
/** Past this, a weekday name has stopped locating anything and the label takes the date back. */
const WEEKDAY_HORIZON_MS = 7 * 24 * 60 * 60_000;

/** Whether two moments fell on different calendar days, in the reader's own zone. */
function differentDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() !== b.getFullYear() || a.getMonth() !== b.getMonth() || a.getDate() !== b.getDate()
  );
}

/**
 * The gap between two messages, or `undefined` where there is nothing worth drawing.
 *
 * `now` is a parameter rather than a call, because "is this within the last week" is the one thing
 * here that is not a function of its inputs — and a formatter that reads the clock is a formatter
 * that cannot be tested.
 */
export function gapBetween(before: number | undefined, after: number | undefined, now = Date.now()): Gap | undefined {
  if (before === undefined || after === undefined || before <= 0 || after <= 0) return undefined;
  const delta = after - before;
  // Not `< 0`: records arrive out of order often enough (a journal fact stamped by main, a live
  // fragment stamped by the renderer) that a negative delta means "these two are the same moment as
  // far as anybody reading is concerned", not "time went backwards".
  if (delta < GAP_FLOOR_MS) return undefined;

  const start = new Date(before);
  const end = new Date(after);
  if (differentDay(start, end)) {
    const far = now - after >= WEEKDAY_HORIZON_MS;
    return {
      size: "day",
      label: far
        ? end.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })
        : end.toLocaleDateString(undefined, { weekday: "long" }),
    };
  }
  const hours = Math.round(delta / 3_600_000);
  if (delta >= 3_600_000) return { size: "hours", label: `${hours} ${hours === 1 ? "hour" : "hours"} later` };
  const mins = Math.round(delta / 60_000);
  return { size: "mins", label: `${mins} minutes later` };
}

/** The day a moment fell on, as the floating chip says it: `Today`, or `Mon 24 Aug`. */
export function dayLabelOf(at: number | undefined, now = Date.now()): string | undefined {
  if (at === undefined || at <= 0) return undefined;
  const when = new Date(at);
  if (!differentDay(when, new Date(now))) return "Today";
  return when.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

/**
 * When a block began and when it ended — what a gap is measured between.
 *
 * A work block is a stretch of activity with a first call and a last one, so a pause is the distance
 * from the END of one block to the START of the next. Measuring message-to-message instead would
 * count the run itself as a silence: forty tool calls and three minutes of thinking would be drawn
 * as "3 minutes later", as though nobody had been at the keyboard when in fact nobody was supposed
 * to be. The gap this app wants to show is the one where NOTHING was happening.
 */
export function startOfBlock(block: TranscriptBlock | undefined): number | undefined {
  if (block === undefined) return undefined;
  if (block.kind === "work") return block.entries.find((entry) => entry.at !== undefined)?.at;
  return block.kind === "live" ? undefined : block.at;
}

export function endOfBlock(block: TranscriptBlock | undefined): number | undefined {
  if (block === undefined) return undefined;
  if (block.kind === "work") {
    for (let i = block.entries.length - 1; i >= 0; i -= 1) {
      const at = block.entries[i]?.at;
      if (at !== undefined) return at;
    }
    return undefined;
  }
  return block.kind === "live" ? undefined : block.at;
}

/**
 * The stretch of a turn's entries a piece draws when a note cut the turn at a tool call — see
 * `PiecePart`: after the call `after`, through the call `through`, each named by the model's id for
 * it. A bound whose call is not in the entries (a transcript still being written) is taken as the
 * turn's END, never its start, so the two halves of one turn cannot both draw the same entries.
 */
export function entriesOfPart(entries: TranscriptEntry[], part: { after?: string; through?: string } | undefined): TranscriptEntry[] {
  if (part === undefined) return entries;
  const at = (id: string): number => entries.findIndex((entry) => entry.kind === "tool" && entry.callId === id);
  const from = part.after === undefined ? 0 : at(part.after) < 0 ? entries.length : at(part.after) + 1;
  const to = part.through === undefined ? entries.length : at(part.through) < 0 ? entries.length : at(part.through) + 1;
  return from === 0 && to === entries.length ? entries : entries.slice(from, Math.max(from, to));
}

/** Is this call an agent's question to the person — `AskUserQuestion`, bare or as a transport prefixes it? */
export function isAskUserQuestion(entry: ToolEntry): boolean {
  return entry.name === "AskUserQuestion" || entry.name.endsWith("__AskUserQuestion");
}


/**
 * Mark the `AskUserQuestion` blocks the control conversation answered — decision 0005 §4, the agent's
 * half of "Answered for you".
 *
 * The marks are the instance's (`InstanceNode.answeredQuestions`, one per `jaira.answered` row of kind
 * `question`), and each names the CALL it answered (`toolCallId`): the agent's transport reports the
 * `AskUserQuestion` call's id with the question, the hub parks it, and the row keeps it. The block
 * whose `callId` is that id is marked; one the person answered is not, however alike its questions.
 * A mark naming no call is drawn nowhere.
 *
 * The same array back when nothing is marked; new entries (never mutated ones) where something is.
 */
export function markAnsweredQuestions(entries: TranscriptEntry[], marks: readonly SettledByView[] | undefined): TranscriptEntry[] {
  if (marks === undefined || marks.length === 0) return entries;
  const byCall = new Map<string, SettledByView>();
  for (const mark of marks) if (mark.toolCallId !== undefined && !byCall.has(mark.toolCallId)) byCall.set(mark.toolCallId, mark);
  if (byCall.size === 0) return entries;
  let marked = false;
  const out = entries.map((entry) => {
    const by = entry.kind === "tool" && entry.callId !== undefined && isAskUserQuestion(entry) ? byCall.get(entry.callId) : undefined;
    if (by === undefined || entry.kind !== "tool") return entry;
    marked = true;
    return { ...entry, settledBy: by };
  });
  return marked ? out : entries;
}
