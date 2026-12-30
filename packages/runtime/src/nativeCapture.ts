/**
 * Capturing the agent's OWN session file at operation close — the record's missing half.
 *
 * A delegated agent's record is built from its stream, and the stream is not the whole story: the
 * agent also writes a session file (`~/.claude/projects/<encoded-cwd>/<id>.jsonl`) holding lines
 * that never ride the wire — its context injections (`attachment` lines: deferred tools, skill
 * listings, task reminders), the structured `toolUseResult` beside every tool turn, its bookkeeping
 * (`queue-operation`, `ai-title`, `last-prompt`), and the uuid/parentUuid threading and timestamps
 * on every line. Nothing recovers those later, because the file is the AGENT'S: pruned on its
 * schedule, appended to across resumes, gone with the config dir. Copying at close is the honest
 * capture, and close is the one moment that sees every recorded call.
 *
 * Hence a {@link RecordStore} DECORATOR rather than executor work: the store's `close` is where a
 * settled call and its `providerSessionId` meet, on the prompt path (whole `LlmOutput` payload) and
 * the agent-function path (`SessionOutcome` only) alike. The captured lines are MERGED INTO the
 * payload's `entries` — annotating the turns they belong to, never stored beside them as a second
 * encoding of the same conversation, which is what `nativeLines` on the record used to be.
 *
 * Best-effort BY DESIGN: a capture failure logs and stores the record exactly as before. The record
 * is the run's memory and the capture is an enrichment of it; refusing to close a record because a
 * prunable file was unreadable would trade the whole memory for the annotation.
 */
import {
  nativeLinesOf,
  readNativeSession,
  readNativeSidechains,
  type AgentSessionReader,
  type NativeLine,
  type NativeSidechainFile,
} from "@declarative-ai/agents-api";
import type { JsonValue, RecordStore } from "@declarative-ai/exec";
import { entriesOfMessages, renderToolResult } from "@declarative-ai/llm";

type Settled = Parameters<RecordStore["finish"]>[1];

/** The captured delta: the main file's kept lines, and each subagent file's, keyed like `sidechains`. */
export interface Captured {
  nativeLines?: NativeLine[];
  /**
   * Each subagent file, by the spawning call. `bodies` holds its message lines WHOLE, by `uuid`, for a
   * chain the stream never carried: an agent a subagent starts streams no turn (`UnstreamedChains`),
   * so its file is the only place its conversation is.
   */
  nativeSidechains?: Record<string, { agentId: string; meta?: JsonValue; lines: NativeLine[]; bodies?: Record<string, JsonValue> }>;
  /**
   * The main chain's message lines WHOLE — bodies included — by `uuid`. Read only for a RECOVERY
   * ({@link captureNativeSession}'s `bodies`): at a close the stream carried every message and the
   * file adds only envelopes, but a call cut off mid-stream has messages the record never received —
   * the rest of the turn, the answer — and the file is the only place they are.
   */
  nativeBodies?: Record<string, JsonValue>;
}

export interface NativeCaptureOptions {
  /** The working directory the agent ran in (`ctx.workspace.root`) — what names its project folder. */
  cwd: string;
  /** The file reader. Default: the real `~/.claude/projects` reader. A seam because it is file I/O
   *  a test has to stand in for, exactly as `AgentQuery` is. */
  read?: AgentSessionReader;
  /** The subagent-file reader — same seam, same default rationale. */
  readSidechains?: (providerSessionId: string, cwd?: string) => Promise<NativeSidechainFile[]>;
  /** Told, not thrown: see the header on why a failed capture must not fail the close. */
  onError?: (error: Error) => void;
}

/** A payload value the lines can honestly ride on — a record-shaped object, not text or bytes. */
function recordShaped(value: unknown): value is Record<string, unknown> {
  return (
    value !== null && typeof value === "object" && !Array.isArray(value) && !(value instanceof Uint8Array) && !("getReader" in value)
  );
}

/**
 * The settled record with `nativeLines` folded into its payload.
 *
 * Three payload shapes reach a close and each gets the same answer a reader expects:
 *  - a prompt-op record is `{ value: LlmOutput }` — the lines join the output object;
 *  - a delegated function op settles with a text value and reports its conversation on
 *    `sessionOutcome` — those turns become entries here, so the lines fold into the same one array
 *    every other record carries rather than into a second shape only this path would write;
 *  - anything else has nowhere honest to put them, and is stored untouched rather than wrapped in a
 *    shape nothing reads.
 */
function enriched(settled: Settled, captured: Captured): Settled {
  const result = settled.result;
  const value = result !== undefined && "value" in result ? result.value : undefined;
  if (recordShaped(value)) {
    // MERGED into the entries, not stored beside them. The captured file and the streamed log were
    // two encodings of one conversation with no key to join on, so the reader paired them by role
    // and order on every read and said so. Pairing once, here, where both halves are in hand, is
    // what makes the record one array — and the 62% of a capture that was `toolUseResult` restating
    // a tool result the entries already held stops being stored twice.
    return {
      ...settled,
      result: { ...result, value: foldIntoEntries(value, captured) } as unknown as Settled["result"],
    };
  }
  const messages = settled.sessionOutcome?.messages;
  if (messages !== undefined) {
    // Converted BEFORE the fold, so this branch and the one above produce the same thing: a record
    // whose conversation is `entries`. Storing `{ messages }` here made this the one path that
    // wrote a second encoding, and a reader that stopped speaking it would find the record empty.
    const entries = entriesOfMessages(messages as never, { provider: "unknown", at: new Date(0).toISOString() });
    return {
      ...settled,
      result: {
        ...(result ?? {}),
        value: foldIntoEntries({ entries: entries as unknown as JsonValue }, captured),
      } as unknown as Settled["result"],
    };
  }
  return settled;
}

/**
 * Read one provider session's native files — the main conversation and each subagent's.
 *
 * Extracted from the close decorator because RECOVERY needs exactly the same read: a call the
 * process died inside never reached a close, but its file is on disk and its handle is on the
 * record (streamed there while it ran). The two callers differ only in when they ask.
 *
 * `sinceMs` is the resumed-session cut: the file spans a whole conversation while a record spans
 * one call, so only lines stamped inside the call are kept — earlier ones belong to the records
 * that captured them at their own closes.
 *
 * `untilMs` is the other end, which a close never needs — the file ends where the call did — and a
 * recovery does: a conversation goes on after a call the app quit under, in the SAME file, and the
 * lines of the turns after it are theirs. `bodies` keeps the main chain's message lines whole too
 * ({@link Captured.nativeBodies}), for the messages a cut-off stream never delivered.
 */
export async function captureNativeSession(
  providerSessionId: string,
  options: {
    cwd: string;
    sinceMs?: number;
    untilMs?: number;
    bodies?: boolean;
    read?: AgentSessionReader;
    readSidechains?: NativeCaptureOptions["readSidechains"];
  },
): Promise<Captured> {
  const read = options.read ?? readNativeSession;
  const readSidechains = options.readSidechains ?? readNativeSidechains;
  const captured: Captured = {};
  const cut = options.sinceMs !== undefined ? { sinceMs: options.sinceMs } : {};
  const lines = before(await read(providerSessionId, options.cwd), options.untilMs);
  const native = nativeLinesOf(namingTools(lines), cut);
  if (native.length > 0) captured.nativeLines = native;
  if (options.bodies === true) {
    const bodies = bodiesOf(lines, options.sinceMs, false);
    if (Object.keys(bodies).length > 0) captured.nativeBodies = bodies;
  }
  // The subagents' files, keyed the way `sidechains` already is. The same cut applies per file: a
  // subagent spawned by an EARLIER call in a resumed session folds to nothing here, because that
  // call's own close captured it.
  const chains: NonNullable<Captured["nativeSidechains"]> = {};
  for (const chain of await readSidechains(providerSessionId, options.cwd)) {
    const kept = before(chain.lines, options.untilMs);
    const lines = nativeLinesOf(namingTools(kept), { ...cut, sidechain: true });
    if (lines.length === 0) continue;
    const bodies = bodiesOf(kept, options.sinceMs, true);
    chains[chain.toolUseId ?? `agent-${chain.agentId}`] = {
      agentId: chain.agentId,
      ...(chain.meta !== undefined ? { meta: chain.meta } : {}),
      lines,
      ...(Object.keys(bodies).length > 0 ? { bodies } : {}),
    };
  }
  if (Object.keys(chains).length > 0) captured.nativeSidechains = chains;
  return captured;
}

/**
 * A file's message lines whole, by `uuid`: the main chain's, or (`sidechain`) a subagent file's own.
 * The same cut as the envelopes, stamped the same way: an unstamped line inherits the last stamp.
 */
function bodiesOf(lines: readonly unknown[], sinceMs: number | undefined, sidechain: boolean): Record<string, JsonValue> {
  const bodies: Record<string, JsonValue> = {};
  let stampMs: number | undefined;
  for (const raw of lines) {
    if (!isRecord(raw)) continue;
    const stamp = typeof raw["timestamp"] === "string" ? Date.parse(raw["timestamp"]) : Number.NaN;
    if (!Number.isNaN(stamp)) stampMs = stamp;
    if (sinceMs !== undefined && stampMs !== undefined && stampMs < sinceMs) continue;
    if ((raw["type"] === "user" || raw["type"] === "assistant") && (raw["isSidechain"] === true) === sidechain && typeof raw["uuid"] === "string") {
      bodies[raw["uuid"]] = raw as JsonValue;
    }
  }
  return bodies;
}

/**
 * The lines stamped before `untilMs` — a file's head, up to where the next call's lines begin. An
 * unstamped line inherits the last stamp seen, the rule `nativeLinesOf` applies at the other end.
 */
function before(lines: readonly unknown[], untilMs: number | undefined): unknown[] {
  if (untilMs === undefined) return [...lines];
  const out: unknown[] = [];
  let stampMs: number | undefined;
  for (const raw of lines) {
    const stamp = isRecord(raw) && typeof raw["timestamp"] === "string" ? Date.parse(raw["timestamp"]) : Number.NaN;
    if (!Number.isNaN(stamp)) stampMs = stamp;
    if (stampMs !== undefined && stampMs >= untilMs) break;
    out.push(raw);
  }
  return out;
}

/** True when a capture found nothing — stored as NOTHING rather than as an empty claim. */
export function isEmptyCapture(captured: Captured): boolean {
  return captured.nativeLines === undefined && captured.nativeSidechains === undefined;
}

/**
 * Wrap a record store so every close of a call that ended in a provider session captures that
 * session's native file into the stored payload.
 *
 * The RESUMED-session cut rides on the record's own `metrics.startMs`: the file spans the whole
 * conversation while this record spans one call, so only lines stamped inside the call are kept —
 * earlier lines belong to the records of the calls that produced them, which captured them at their
 * own closes.
 */
export function withNativeCapture(inner: RecordStore, options: NativeCaptureOptions): RecordStore {
  return {
    append: (stub) => inner.append(stub),
    // Passed through when the inner store has one — presence is part of the contract, same as
    // `bySession`: a stub here would claim this store can hold a partial when the inner cannot.
    ...(inner.update !== undefined ? { update: (at, partial) => inner.update!.call(inner, at, partial) } : {}),
    // Presence is part of the contract — `bySession` absent MEANS the store cannot read, and a stub
    // that appeared here would claim a capability the inner store does not have.
    ...(inner.bySession !== undefined ? { bySession: (session, upTo) => inner.bySession!.call(inner, session, upTo) } : {}),
    // Where a record LANDED, when the inner store can move one: the caller continues the conversation from
    // what this answers. Left out, a reply that ran in another provider session was filed on its branch
    // while the run went on from the trunk, and the thread lost it (2026-12-29).
    ...(inner.positionOf !== undefined ? { positionOf: (ref) => inner.positionOf!.call(inner, ref) } : {}),
    finish: async (ref, settled) => {
      const providerSessionId = settled.sessionOutcome?.providerSessionId;
      if (providerSessionId === undefined) return inner.finish(ref, settled);
      let captured: Captured;
      try {
        captured = await captureNativeSession(providerSessionId, {
          cwd: options.cwd,
          ...(settled.metrics?.startMs !== undefined ? { sinceMs: settled.metrics.startMs } : {}),
          ...(options.read !== undefined ? { read: options.read } : {}),
          ...(options.readSidechains !== undefined ? { readSidechains: options.readSidechains } : {}),
        });
      } catch (e) {
        options.onError?.(e as Error);
        return inner.finish(ref, settled);
      }
      // An empty capture is stored as NOTHING rather than as `nativeLines: []` — a transport with no
      // native file (codex, a fake) would otherwise stamp every record with an empty claim.
      return inner.finish(ref, isEmptyCapture(captured) ? settled : enriched(settled, captured));
    },
  };
}

// --- folding the captured file into the entries ------------------------------

/** The per-line facts that are the RECORD's, not an entry's — one value each across a whole file. */
const RECORD_INVARIANTS = ["sessionId", "cwd", "version", "gitBranch", "entrypoint", "userType"] as const;

/** The line types the agent writes that are not messages, and are not worth an entry of their own. */
const DROPPED_LINE_TYPES = new Set(["last-prompt"]);

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * Merge a captured session file into the payload's entries.
 *
 * Three things come out of the file that the stream never carried, and each lands where it belongs:
 *
 *  - **`toolUseResult`** — the agent's structured record of a tool execution — onto the
 *    `tool_result` block it answers, as `data`. Where a registered renderer reproduces the rendered
 *    text from it, the text is dropped: measured across one run, 82 of 83 file reads round-tripped
 *    byte for byte, and that alone was 0.95 MB.
 *  - **threading** (`uuid`, `parentUuid`) and the per-line timestamp, onto the entry itself.
 *  - **non-message lines** — context injections, queued operations, the agent's own title — as
 *    `kind: "event"` entries at their woven position. Without a place for them they are simply lost;
 *    the transcript renders two of the three and names the conversation from the third.
 *
 * Paired by the TOOL CALL ID wherever a line names one (a call it makes, a result it answers), and by
 * role and order only for the lines that name none (a thought, a text). Order alone was the rule the
 * reader used, and it is wrong twice over: the file holds message lines the stream never carried
 * (the prompt itself), and parallel tool calls land in the file in the order they finished, which
 * is not the order the stream called them.
 */
export function foldIntoEntries(value: Record<string, unknown>, captured: Captured): Record<string, unknown> {
  const entries = Array.isArray(value["entries"]) ? [...(value["entries"] as Record<string, unknown>[])] : [];
  const chains = captured.nativeSidechains ?? {};
  if ((captured.nativeLines ?? []).length === 0 && Object.keys(chains).length === 0) return value;

  const invariants: Record<string, unknown> = {};
  const folded: Record<string, unknown>[] = [];

  // The MAIN chain: entries with no `sidechain` marker.
  foldChain(entries, captured.nativeLines ?? [], undefined, invariants, folded, captured.nativeBodies);

  // Each SUBAGENT's own file, against the entries the stream already tagged with the call that
  // spawned it. This is where §5's two key spaces close: the streamed turns are keyed by the tool
  // call and the captured file by the agent id, and the fold is the one place that holds both — so
  // it writes them onto one marker, `{ id: <agent>, parentToolUseId: <call> }`, and the pair stops
  // being something a reader has to re-derive.
  for (const [key, chain] of Object.entries(chains)) {
    const marker = { id: chain.agentId, parentToolUseId: key };
    const mine = entries.filter((e) => isRecord(e["sidechain"]) && (e["sidechain"] as { id?: unknown }).id === key);
    for (const entry of mine) entry["sidechain"] = { ...marker };
    // A chain the stream carried none of is an agent a subagent started, which streams no turn
    // (`UnstreamedChains`): its file is its whole conversation, so its turns are added from it.
    const carried = mine.length;
    foldChain(mine, chain.lines, marker, invariants, folded, carried === 0 ? chain.bodies : undefined);
    entries.push(...mine.slice(carried));
    // The agent's own sidecar — why the subagent existed — has no message to hang on, so it is an
    // event of the chain it describes rather than a map on the side.
    folded.push({
      kind: "event",
      provider: "anthropic",
      timestamp: "",
      sidechain: { ...marker },
      event: { type: "sidechain", data: { agentId: chain.agentId, ...(chain.meta !== undefined ? { meta: chain.meta } : {}) } },
    });
  }

  const out: Record<string, unknown> = { ...value };
  // THE MARKER a recovery reads. The fold used to be recognizable by the `nativeLines` field it
  // left behind; there is no such field now, and without something saying so a re-open would
  // re-read the agent's files for a record that already has them. It is a fact about the record
  // either way — when its transport's own log was folded in — so it is recorded as one.
  out["capturedAt"] = new Date().toISOString();
  if (entries.length > 0 || folded.length > 0) out["entries"] = [...entries, ...folded];
  if (Object.keys(invariants).length > 0) out["session"] = { ...(isRecord(value["session"]) ? value["session"] : {}), ...invariants };
  // Neither capture survives as its own field: everything they carried is above, and keeping them
  // would restore the duplication this fold exists to remove.
  return out;
}

/**
 * Walk one file's lines against the entries of one chain.
 *
 * Message lines ANNOTATE — threading, clock, the structured tool result — and everything else
 * becomes an event at its woven position. A subagent's file marks its own message lines
 * `isSidechain: true`, which is the transport saying the same thing `marker` does; inside its own
 * chain those lines are the messages, so the test is against the chain being walked rather than
 * against the flag.
 */
function foldChain(
  entries: Record<string, unknown>[],
  lines: readonly { line: unknown }[],
  marker: { id: string; parentToolUseId: string } | undefined,
  invariants: Record<string, unknown>,
  folded: Record<string, unknown>[],
  /** A recovery's whole message lines — see {@link Captured.nativeBodies}. */
  bodies?: Record<string, JsonValue>,
): void {
  let cursor = 0;
  for (const { line } of lines) {
    if (!isRecord(line)) continue;
    for (const key of RECORD_INVARIANTS) {
      if (invariants[key] === undefined && line[key] !== undefined) invariants[key] = line[key];
    }
    const type = typeof line["type"] === "string" ? (line["type"] as string) : "";
    const inThisChain = marker !== undefined ? line["isSidechain"] === true : line["isSidechain"] !== true;
    const isMessageLine = (type === "user" || type === "assistant") && inThisChain;
    if (!isMessageLine) {
      if (DROPPED_LINE_TYPES.has(type) || (type !== "user" && type !== "assistant" && !inThisChain && marker !== undefined)) continue;
      folded.push({ ...eventEntryOf(line, type), ...(marker !== undefined ? { sidechain: { ...marker } } : {}) });
      continue;
    }
    // A line that names a tool call pairs BY THAT ID, wherever in the chain the call sits. The file
    // and the stream do not agree on order: when the agent calls several tools at once the file
    // writes each result as its own line, in the order the tools FINISHED, and a result can even
    // precede the line that called it. Walking both by role and order drifted the moment that
    // happened — one run put a file read's record on the agent's question, and the question's own
    // answers three calls later on a structured output.
    const ids = toolIdsOf(line);
    // A user line with no call to name pairs only when it carries a tool result: the PROMPT user
    // line is input, never rode the stream back, and pairing it would shift every annotation after
    // it by one.
    if (type === "user" && ids.length === 0 && line["toolUseResult"] === undefined) continue;
    const entry = ids.length > 0 ? entryNamingTool(entries, ids, type, marker) : nextEntryOfRole(entries, cursor, type, marker);
    if (entry === undefined) {
      // A message the record never received — the stream was cut off before it, or (a subagent's
      // subagent) never carried it — added from the file, where it is whole. Only those read bodies;
      // otherwise every message rode the stream, and a line with nothing to annotate is one this fold
      // has no business inventing.
      const body = typeof line["uuid"] === "string" ? bodies?.[line["uuid"]] : undefined;
      if (body === undefined) continue;
      const added = messageEntryOf(body as Record<string, unknown>);
      if (added === undefined) continue;
      if (marker !== undefined) added["sidechain"] = { ...marker };
      entries.push(added);
      cursor = entries.length;
      annotate(added, line, ids);
      continue;
    }
    // Only ever forward: a result that arrived before its call must not send the order-paired
    // lines after it (a thought, a text) back to entries already annotated.
    cursor = Math.max(cursor, entry.at + 1);
    annotate(entry.entry, line, ids);
  }
}

/** Whether an entry belongs to the chain being walked — the main one, or one subagent's. */
function inChain(entry: Record<string, unknown>, marker: { id: string } | undefined): boolean {
  if (entry["kind"] !== "message") return false;
  // A call a TOOL made (`approve_tool_call`) is the host's, never in the agent's file: pairing a line
  // with it by role and order would hang the agent's own threading on the host's entry.
  if (entry["calledBy"] !== undefined) return false;
  const sidechain = entry["sidechain"];
  if (marker === undefined) return sidechain === undefined;
  return isRecord(sidechain) && sidechain["id"] === marker.id;
}

/**
 * The file's lines with the tool call ids each message names stamped on its envelope, as `toolIds`.
 *
 * The reducer (`nativeLinesOf`) drops a message line's body, rightly — it rode the stream — but the
 * body is where the `tool_use` ids and `tool_result` ids are, and those are what pairs a line to
 * its entry. So they are read off before the body goes: a few strings on the envelope, consumed by
 * the fold and never stored.
 */
function namingTools(lines: readonly unknown[]): unknown[] {
  return lines.map((raw) => {
    if (!isRecord(raw) || (raw["type"] !== "user" && raw["type"] !== "assistant")) return raw;
    const message = raw["message"];
    const ids = isRecord(message) ? toolIdsOfContent(message["content"]) : [];
    return ids.length > 0 ? { ...raw, toolIds: ids } : raw;
  });
}

/** The tool call ids a message's content names: the `tool_use` blocks it makes, the `tool_result` blocks it answers. */
function toolIdsOfContent(content: unknown): string[] {
  if (!Array.isArray(content)) return [];
  const ids: string[] = [];
  for (const block of content as unknown[]) {
    if (!isRecord(block)) continue;
    const id = block["type"] === "tool_use" ? block["id"] : block["type"] === "tool_result" ? block["tool_use_id"] : undefined;
    if (typeof id === "string") ids.push(id);
  }
  return ids;
}

/** The ids a reduced line names — see {@link namingTools}. */
function toolIdsOf(line: Record<string, unknown>): string[] {
  const ids = line["toolIds"];
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
}

/**
 * The chain's entry of `role` whose content names one of `ids` — the assistant entry that MADE the
 * call, or the user entry that ANSWERED it; the same id is on both, and the role tells them apart.
 */
function entryNamingTool(
  entries: Record<string, unknown>[],
  ids: readonly string[],
  role: string,
  marker: { id: string } | undefined,
): { entry: Record<string, unknown>; at: number } | undefined {
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    if (!inChain(entry, marker) || entry["role"] !== role) continue;
    if (toolIdsOfContent(entry["content"]).some((id) => ids.includes(id))) return { entry, at: i };
  }
  return undefined;
}

/** The chain's next message entry of `role` at or after `from` — for a line that names no call. */
function nextEntryOfRole(
  entries: Record<string, unknown>[],
  from: number,
  role: string,
  marker: { id: string } | undefined,
): { entry: Record<string, unknown>; at: number } | undefined {
  for (let i = from; i < entries.length; i++) {
    const entry = entries[i]!;
    if (inChain(entry, marker) && entry["role"] === role) return { entry, at: i };
  }
  return undefined;
}

/**
 * Copy a line's threading, its clock and its structured tool result onto the entry it belongs to.
 *
 * The result lands on the `tool_result` block the line answers — named by `ids` — and on the first
 * one only when the line names none: a stream that bundles several results into one entry gets one
 * line per result, and each has to reach its own block.
 */
function annotate(entry: Record<string, unknown>, line: Record<string, unknown>, ids: readonly string[]): void {
  if (typeof line["uuid"] === "string") entry["uuid"] = line["uuid"];
  if (typeof line["parentUuid"] === "string") entry["parentUuid"] = line["parentUuid"];
  if (typeof line["timestamp"] === "string") entry["timestamp"] = line["timestamp"];
  const result = line["toolUseResult"];
  if (result === undefined) return;
  const content = entry["content"];
  if (!Array.isArray(content)) return;
  for (const block of content as Record<string, unknown>[]) {
    if (!isRecord(block) || block["type"] !== "tool_result") continue;
    if (ids.length > 0 && !ids.includes(block["tool_use_id"] as string)) continue;
    block["data"] = result;
    // The rendered text goes only where a renderer puts it back exactly. Unregistered shapes keep
    // theirs: a new tool or an unrecognized variant costs bytes, never fidelity.
    const rendered = renderToolResult(result as never);
    const shown = typeof block["content"] === "string" ? (block["content"] as string) : undefined;
    if (rendered !== undefined && shown !== undefined && rendered === shown) delete block["content"];
    return;
  }
}

/**
 * A whole message line as the entry the stream would have made of it — the shape `LiveTurnLog` gives a
 * streamed turn: the provider's own message content, and the host clock on `timing` (here the file's
 * stamp, the only clock this message has).
 */
function messageEntryOf(line: Record<string, unknown>): Record<string, unknown> | undefined {
  const message = line["message"];
  if (!isRecord(message)) return undefined;
  const at = typeof line["timestamp"] === "string" ? Date.parse(line["timestamp"]) : Number.NaN;
  return {
    kind: "message",
    role: typeof message["role"] === "string" ? message["role"] : line["type"],
    content: message["content"] ?? "",
    ...(typeof line["timestamp"] === "string" ? { timestamp: line["timestamp"] } : {}),
    provider: "anthropic",
    ...(Number.isNaN(at) ? {} : { timing: { at } }),
  };
}

/** A non-message line as an entry. Its own type is kept — the vocabulary is the agent's, and grows. */
function eventEntryOf(line: Record<string, unknown>, type: string): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(line)) {
    if (key === "type" || RECORD_INVARIANTS.includes(key as (typeof RECORD_INVARIANTS)[number])) continue;
    data[key] = v;
  }
  return {
    kind: "event",
    provider: "anthropic",
    ...(typeof line["timestamp"] === "string" ? { timestamp: line["timestamp"] } : { timestamp: "" }),
    ...(typeof line["uuid"] === "string" ? { uuid: line["uuid"] } : {}),
    event: { type, ...(Object.keys(data).length > 0 ? { data } : {}) },
  };
}
