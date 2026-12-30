/**
 * The record-close capture of the agent's own session file.
 *
 * The reader is faked — it is the same injected seam the executors use for their transports — so
 * what is under test is the decorator's own claims: which closes capture, which shapes carry the
 * lines, and that a failed or empty capture leaves the record exactly as it was.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToolResult } from "@declarative-ai/llm";
import type { RecordStore } from "@declarative-ai/exec";
import { captureNativeSession, foldIntoEntries, withNativeCapture } from "../src/nativeCapture";
import { withHostCalls } from "../src/hostCalls";

type Settled = Parameters<RecordStore["finish"]>[1];

/** An inner store that remembers what reached it. */
function recorder(withBySession = false): { store: RecordStore; closes: Array<{ id: string; settled: Settled }> } {
  const closes: Array<{ id: string; settled: Settled }> = [];
  const store: RecordStore = {
    append: (stub) => ({ id: stub.id }),
    finish: (ref, settled) => {
      closes.push({ id: ref.id, settled });
    },
    ...(withBySession ? { bySession: () => [] } : {}),
  };
  return { store, closes };
}

const FILE = [
  { cwd: "C:/w", version: "2.1.142", type: "user", uuid: "u1", timestamp: new Date(1000).toISOString(), message: { role: "user", content: "prompt" } },
  { cwd: "C:/w", version: "2.1.142", type: "attachment", uuid: "a1", timestamp: new Date(2000).toISOString(), attachment: { type: "skill_listing" } },
  { cwd: "C:/w", version: "2.1.142", type: "assistant", uuid: "s1", timestamp: new Date(3000).toISOString(), message: { role: "assistant", content: "hi" } },
];

const SID = "f8f054dc-0000-4ac7-8a14-c9a19a36209a";

describe("withNativeCapture", () => {
  it("MERGES the captured file into the entries rather than storing it beside them", async () => {
    const { store, closes } = recorder();
    const read = vi.fn(async () => FILE);
    const wrapped = withNativeCapture(store, { cwd: "C:\\work\\proj", read });
    await wrapped.finish({ id: "r1" }, {
      result: {
        value: {
          entries: [{ kind: "message", role: "assistant", provider: "anthropic", timestamp: "t", content: "hi" }],
          finishReason: "stop",
        } as never,
      },
      metrics: { startMs: 500, durationMs: 10 },
      sessionOutcome: { providerSessionId: SID },
    });
    // The reader is addressed by the session AND the workspace it ran in — the file is per-cwd.
    expect(read).toHaveBeenCalledWith(SID, "C:\\work\\proj");
    const value = (closes[0]!.settled.result as { value: Record<string, unknown> }).value;
    expect(value["finishReason"]).toBe("stop");
    // ONE array, and no second encoding beside it.
    expect(value["nativeLines"]).toBeUndefined();
    const entries = value["entries"] as Array<Record<string, unknown>>;
    // The assistant line ANNOTATES the streamed entry — threading and clock, not a second copy.
    expect(entries[0]).toMatchObject({ kind: "message", role: "assistant", uuid: "s1" });
    // The attachment has no message to annotate, so it becomes an event of its own. The prompt
    // `user` line carries no tool result and is input the stream never returned, so it pairs with
    // nothing and adds nothing.
    expect(entries.filter((e) => e["kind"] === "event")).toMatchObject([{ event: { type: "attachment" } }]);
    // The facts that are one value per file live on the record, not on every entry.
    expect(value["session"]).toMatchObject({ cwd: expect.any(String) });
  });

  it("folds them into the session report for a delegated function op, whose payload is bare text", async () => {
    const { store, closes } = recorder();
    const wrapped = withNativeCapture(store, { cwd: "C:\\w", read: async () => FILE });
    const messages = [{ role: "assistant", content: "report" }];
    await wrapped.finish({ id: "r1" }, {
      result: { value: "report" as never },
      sessionOutcome: { providerSessionId: SID, messages },
    });
    const value = (closes[0]!.settled.result as { value: Record<string, unknown> }).value;
    // The reported turns become ENTRIES and the captured lines fold into the same array — this path
    // used to write `{ messages, nativeLines }`, a second encoding only it produced, which a reader
    // that speaks entries would have found empty.
    const entries = value["entries"] as Array<Record<string, unknown>>;
    expect(Array.isArray(entries)).toBe(true);
    expect(entries).toContainEqual(expect.objectContaining({ kind: "message", role: "assistant", content: "report" }));
    // Folded IN, not stored beside: nothing is left on a channel of its own.
    expect(value["nativeLines"]).toBeUndefined();
    expect(entries.length).toBeGreaterThan(1);
  });

  it("cuts the file at the record's own start — a resumed session's earlier lines belong to earlier records", async () => {
    const { store, closes } = recorder();
    const wrapped = withNativeCapture(store, { cwd: "C:\\w", read: async () => FILE });
    await wrapped.finish({ id: "r1" }, {
      result: {
        value: {
          entries: [{ kind: "message", role: "assistant", provider: "anthropic", timestamp: "t", content: "hi" }],
          finishReason: "stop",
        } as never,
      },
      metrics: { startMs: 2500, durationMs: 10 },
      sessionOutcome: { providerSessionId: SID },
    });
    const value = (closes[0]!.settled.result as { value: Record<string, unknown> }).value;
    // Only the assistant line survives the cut, and it annotates the entry it belongs to.
    const entries = value["entries"] as Array<Record<string, unknown>>;
    expect(entries.filter((e) => e["kind"] === "event")).toEqual([]);
    expect(entries[0]).toMatchObject({ uuid: "s1" });
  });

  it("leaves a close without a provider session untouched, and never reads", async () => {
    const { store, closes } = recorder();
    const read = vi.fn(async () => FILE);
    const wrapped = withNativeCapture(store, { cwd: "C:\\w", read });
    const settled: Settled = { result: { value: "plain" as never } };
    await wrapped.finish({ id: "r1" }, settled);
    expect(read).not.toHaveBeenCalled();
    expect(closes[0]!.settled).toBe(settled);
  });

  it("stores an empty capture as NOTHING — a transport with no native file must not stamp records with an empty claim", async () => {
    const { store, closes } = recorder();
    const wrapped = withNativeCapture(store, { cwd: "C:\\w", read: async () => [] });
    await wrapped.finish({ id: "r1" }, {
      result: { value: { messages: [], finishReason: "stop" } as never },
      sessionOutcome: { providerSessionId: "codex-conv-id" },
    });
    const value = (closes[0]!.settled.result as { value: Record<string, unknown> }).value;
    expect(value["nativeLines"]).toBeUndefined();
  });

  it("tells a failed capture and closes the record exactly as it was — the annotation must not cost the memory", async () => {
    const { store, closes } = recorder();
    const onError = vi.fn();
    const wrapped = withNativeCapture(store, {
      cwd: "C:\\w",
      read: async () => {
        throw new Error("EACCES");
      },
      onError,
    });
    const settled: Settled = {
      result: { value: { messages: [], finishReason: "stop" } as never },
      sessionOutcome: { providerSessionId: SID },
    };
    await wrapped.finish({ id: "r1" }, settled);
    expect(onError).toHaveBeenCalledOnce();
    expect(closes[0]!.settled).toBe(settled);
  });

  it("folds each subagent's own file onto the entries the stream tagged with the call that spawned it", async () => {
    const { store, closes } = recorder();
    const wrapped = withNativeCapture(store, {
      cwd: "C:\\w",
      read: async () => FILE,
      readSidechains: async () => [
        {
          agentId: "abc123",
          toolUseId: "toolu_01X",
          meta: { agentType: "Explore" },
          lines: [
            { type: "user", isSidechain: true, timestamp: new Date(2000).toISOString(), message: { role: "user", content: "task" } },
            { type: "attachment", isSidechain: true, timestamp: new Date(2100).toISOString(), attachment: { type: "skill_listing" } },
          ],
        },
        // Spawned by an earlier call of a resumed session: everything predates this record's start,
        // so ITS close captured it and this one stores nothing for it.
        { agentId: "old", toolUseId: "toolu_00", lines: [{ type: "user", isSidechain: true, timestamp: new Date(100).toISOString(), message: {} }] },
      ],
    });
    await wrapped.finish({ id: "r1" }, {
      result: {
        value: {
          entries: [
            {
              kind: "message",
              role: "user",
              provider: "anthropic",
              timestamp: "t",
              sidechain: { id: "toolu_01X", parentToolUseId: "toolu_01X" },
              content: "task",
            },
          ],
          finishReason: "stop",
        } as never,
      },
      metrics: { startMs: 500, durationMs: 10 },
      sessionOutcome: { providerSessionId: SID },
    });
    const value = (closes[0]!.settled.result as { value: Record<string, unknown> }).value;
    // ONE array: no second field, and no second key space either.
    expect(value["nativeSidechains"]).toBeUndefined();
    const entries = value["entries"] as Array<Record<string, unknown>>;
    // §5 closed: the marker now carries the AGENT id and the call that spawned it, which is what
    // the streamed turns and the captured file were keyed by separately.
    expect(entries[0]).toMatchObject({ kind: "message", sidechain: { id: "abc123", parentToolUseId: "toolu_01X" } });
    // The subagent's own attachment is an event OF that chain, and its sidecar rides beside it.
    const events = entries.filter((e) => e["kind"] === "event" && e["sidechain"] !== undefined);
    expect(events).toMatchObject([
      { event: { type: "attachment" }, sidechain: { id: "abc123" } },
      { event: { type: "sidechain", data: { agentId: "abc123", meta: { agentType: "Explore" } } } },
    ]);
    // The chain that predates this record's start was cut, so it contributes nothing at all.
    expect(JSON.stringify(entries)).not.toContain("old");
  });

  /**
   * t-wdxyhs1w6w, 2026-11-12: the main thread started a background agent, which started the agent that
   * did the work. That one streams no turn, so the record held none of its calls, and the approvals
   * they asked for had no call to stand beside.
   */
  describe("a subagent's subagent, which the stream never carried", () => {
    const at = (s: number): string => new Date(s * 1000).toISOString();
    const inner = [
      { type: "user", isSidechain: true, uuid: "i0", timestamp: at(10), message: { role: "user", content: "run the build" } },
      { type: "assistant", isSidechain: true, uuid: "i1", timestamp: at(11), message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_shell", name: "mcp__dai__shell", input: { command: "npm run build" } }] } },
      { type: "user", isSidechain: true, uuid: "i2", timestamp: at(20), toolUseResult: { exit: 0 }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_shell", content: "built" }] } },
      { type: "assistant", isSidechain: true, uuid: "i3", timestamp: at(21), message: { role: "assistant", content: [{ type: "text", text: "Built." }] } },
    ];
    const outerCall = { kind: "message", role: "assistant", provider: "unknown", sidechain: { id: "toolu_outer", parentToolUseId: "toolu_outer" }, content: [{ type: "tool_use", id: "toolu_inner", name: "Agent", input: { prompt: "run the build" } }] };
    const settle = async (store: RecordStore): Promise<void> =>
      store.finish({ id: "r1" }, {
        result: { value: { entries: [{ kind: "message", role: "assistant", provider: "unknown", content: [{ type: "tool_use", id: "toolu_outer", name: "Agent", input: {} }] }, outerCall], finishReason: "stop" } as never },
        metrics: { startMs: 5000, durationMs: 10 },
        sessionOutcome: { providerSessionId: SID },
      });
    const sidechains = async () => [{ agentId: "a2", toolUseId: "toolu_inner", meta: { spawnDepth: 2 }, lines: inner }];

    it("adds its turns whole from its file, on its chain, and not its prompt", async () => {
      const { store, closes } = recorder();
      await settle(withNativeCapture(store, { cwd: "C:\\w", read: async () => [], readSidechains: sidechains }));
      const entries = (closes[0]!.settled.result as { value: { entries: Array<Record<string, unknown>> } }).value.entries;
      const chain = entries.filter((e) => e["kind"] === "message" && (e["sidechain"] as { parentToolUseId?: string } | undefined)?.parentToolUseId === "toolu_inner");
      expect(chain.map((e) => e["uuid"])).toEqual(["i1", "i2", "i3"]);
      expect(chain[0]).toMatchObject({ role: "assistant", sidechain: { id: "a2", parentToolUseId: "toolu_inner" }, content: [{ type: "tool_use", id: "toolu_shell" }] });
      // The structured result is folded onto its block, as for any captured turn.
      expect(chain[1]!["content"]).toMatchObject([{ type: "tool_result", tool_use_id: "toolu_shell", data: { exit: 0 } }]);
    });

    it("lets an approval that call asked for stand beside it, merged after the capture", async () => {
      const { store, closes } = recorder();
      const approval = { kind: "message", role: "assistant", provider: "jaira", calledBy: "toolu_shell", content: [{ type: "tool_use", id: "approve_1", name: "approve_tool_call", input: {} }] };
      const kept: unknown[] = [];
      // The service's order: the host calls INSIDE the capture.
      const records = withNativeCapture(
        withHostCalls(store, () => [approval as never], (left) => kept.push(...left)),
        { cwd: "C:\\w", read: async () => [], readSidechains: sidechains },
      );
      await settle(records);
      const entries = (closes[0]!.settled.result as { value: { entries: Array<Record<string, unknown>> } }).value.entries;
      expect(kept).toEqual([]);
      const at = entries.findIndex((e) => e["calledBy"] === "toolu_shell");
      expect(entries[at - 1]).toMatchObject({ uuid: "i1" });
      expect(entries[at]).toMatchObject({ sidechain: { id: "a2", parentToolUseId: "toolu_inner" } });
    });

    it("adds nothing to a chain the stream did carry", async () => {
      const { store, closes } = recorder();
      const carried = [{ kind: "message", role: "assistant", provider: "unknown", sidechain: { id: "toolu_inner", parentToolUseId: "toolu_inner" }, content: [{ type: "tool_use", id: "toolu_shell", name: "mcp__dai__shell", input: { command: "npm run build" } }] }];
      await withNativeCapture(store, { cwd: "C:\\w", read: async () => [], readSidechains: sidechains }).finish({ id: "r1" }, {
        result: { value: { entries: carried, finishReason: "stop" } as never },
        metrics: { startMs: 5000, durationMs: 10 },
        sessionOutcome: { providerSessionId: SID },
      });
      const entries = (closes[0]!.settled.result as { value: { entries: Array<Record<string, unknown>> } }).value.entries;
      expect(entries.filter((e) => e["kind"] === "message")).toHaveLength(1);
    });
  });

  it("says where a record landed when the inner store can — a moved record is otherwise lost to its caller", () => {
    const inner = { append: () => ({ id: "r" }), finish: () => undefined, positionOf: (ref: { id: string }) => ({ id: `branch-of-${ref.id}`, seq: 1 }) };
    expect(withNativeCapture(inner as never, { cwd: "." }).positionOf?.({ id: "r" })).toEqual({ id: "branch-of-r", seq: 1 });
    expect(withNativeCapture({ append: () => ({ id: "r" }), finish: () => undefined } as never, { cwd: "." }).positionOf).toBeUndefined();
  });

  it("mirrors the inner store's `bySession` presence — absent MEANS the store cannot read", () => {
    expect(withNativeCapture(recorder(false).store, { cwd: "C:\\w", read: async () => [] }).bySession).toBeUndefined();
    expect(withNativeCapture(recorder(true).store, { cwd: "C:\\w", read: async () => [] }).bySession).toBeDefined();
  });
});

describe("recovering a call the app quit under", () => {
  /**
   * A chat on 2026-09-26: the app quit while a turn waited on an approval. The agent outlived it,
   * finished its answer into its own file 51 s later, and the turn after it went on in the SAME file
   * fourteen hours on. The record held only what had streamed before the quit — up to the `shell`
   * call — so the answer was on disk and nowhere on screen.
   */
  const at = (s: number): string => new Date(s * 1000).toISOString();
  const file = [
    { type: "user", uuid: "p", timestamp: at(10), message: { role: "user", content: "close it" } },
    { type: "assistant", uuid: "c", timestamp: at(12), message: { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "mcp__dai__bash", input: { command: "git fetch" } }] } },
    { type: "user", uuid: "r", timestamp: at(1300), toolUseResult: "denied", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "tool 'shell' denied by permission policy", is_error: true }] } },
    { type: "assistant", uuid: "a", timestamp: at(1350), message: { role: "assistant", content: [{ type: "text", text: "MR !6 is closed." }] } },
    { type: "user", uuid: "p2", timestamp: at(52000), message: { role: "user", content: "the next message" } },
    { type: "assistant", uuid: "a2", timestamp: at(52010), message: { role: "assistant", content: [{ type: "text", text: "the next answer" }] } },
  ];
  const streamed = {
    entries: [
      { kind: "message", role: "user", content: "close it", provider: "unknown" },
      { kind: "message", role: "assistant", provider: "unknown", content: [{ type: "tool_use", id: "t1", name: "mcp__dai__bash", input: { command: "git fetch" } }], timing: { at: 12_000 } },
    ],
  };

  it("adds what the record never received, whole, from the file — and stops where the next call began", async () => {
    const captured = await captureNativeSession(SID, { cwd: "C:/w", sinceMs: 9000, untilMs: 51_000_000, bodies: true, read: async () => file, readSidechains: async () => [] });
    const entries = foldIntoEntries(structuredClone(streamed), captured)["entries"] as Array<Record<string, unknown>>;
    const messages = entries.filter((e) => e["kind"] === "message");
    expect(messages.map((e) => e["role"])).toEqual(["user", "assistant", "user", "assistant"]);
    expect(messages[2]!["content"]).toEqual([{ type: "tool_result", tool_use_id: "t1", content: "tool 'shell' denied by permission policy", is_error: true, data: "denied" }]);
    expect(messages[3]!["content"]).toEqual([{ type: "text", text: "MR !6 is closed." }]);
    // Timed by the file, the only clock these messages have; the streamed one keeps its own.
    expect(messages[3]).toMatchObject({ uuid: "a", timing: { at: 1_350_000 } });
    expect(messages[1]).toMatchObject({ uuid: "c", timing: { at: 12_000 } });
    // The next turn's lines are the next record's.
    expect(JSON.stringify(entries)).not.toContain("the next");
  });

  it("adds nothing at a close — every message rode the stream, and a line with nothing to annotate is not invented", async () => {
    const captured = await captureNativeSession(SID, { cwd: "C:/w", sinceMs: 9000, untilMs: 51_000_000, read: async () => file, readSidechains: async () => [] });
    const entries = foldIntoEntries(structuredClone(streamed), captured)["entries"] as Array<Record<string, unknown>>;
    expect(entries.filter((e) => e["kind"] === "message")).toHaveLength(2);
  });
});

describe("folding a tool result into the entry that asked for it", () => {
  const LINES = ["# Title", "", "Body line", "Another line"];
  const CONTENT = LINES.join("\n");
  /** What the model SAW: the file with `N<tab>` line numbers, exactly as the agent rendered it. */
  const RENDERED = LINES.map((line, i) => `${i + 1}\t${line}`).join("\n");

  const fileRead = (rendered: string) => [
    {
      cwd: "C:/w",
      type: "assistant",
      uuid: "s1",
      timestamp: new Date(1000).toISOString(),
      message: { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Read", input: {} }] },
    },
    {
      cwd: "C:/w",
      type: "user",
      uuid: "u2",
      timestamp: new Date(2000).toISOString(),
      toolUseResult: { type: "text", file: { filePath: "a.md", content: CONTENT, numLines: 4, startLine: 1, totalLines: 4 } },
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: rendered }] },
    },
  ];

  const entriesWith = (rendered: string) => [
    { kind: "message", role: "assistant", provider: "anthropic", timestamp: "t", content: [{ type: "tool_use", id: "t1", name: "Read", input: {} }] },
    { kind: "message", role: "user", provider: "anthropic", timestamp: "t", content: [{ type: "tool_result", tool_use_id: "t1", content: rendered }] },
  ];

  async function fold(rendered: string) {
    const { store, closes } = recorder();
    const wrapped = withNativeCapture(store, { cwd: "C:/w", read: async () => fileRead(rendered) as never });
    await wrapped.finish({ id: "r1" }, {
      result: { value: { entries: entriesWith(rendered), finishReason: "stop" } as never },
      metrics: { startMs: 500, durationMs: 10 },
      sessionOutcome: { providerSessionId: SID },
    });
    const value = (closes[0]!.settled.result as { value: Record<string, unknown> }).value;
    const entries = value["entries"] as Array<{ content?: Array<Record<string, unknown>> }>;
    return entries[1]!.content![0]!;
  }

  it("DROPS the rendered text a registered renderer reproduces, and keeps the structure", async () => {
    // The measured case: 82 of 83 file reads in one run round-trip byte for byte, and the rendered
    // half of them was 0.95 MB stored beside a structure that already held it.
    const block = await fold(RENDERED);
    expect(block["content"]).toBeUndefined();
    expect(block["data"]).toMatchObject({ file: { content: CONTENT } });
    // And it comes back exactly, which is the whole licence for dropping it.
    expect(renderToolResult(block["data"] as never)).toBe(RENDERED);
  });

  it("KEEPS text a renderer does not reproduce — an unrecognized rendering costs bytes, never fidelity", async () => {
    const block = await fold("something the renderer would never produce");
    expect(block["content"]).toBe("something the renderer would never produce");
    expect(block["data"]).toBeDefined();
  });

  it("pairs by the CALL ID, not by order — parallel calls land in the file as they finish, and a result can precede its call", async () => {
    // Verbatim shape from a feature run (2026-09-10): the file wrote `USE a`, then B's result, then
    // A's result, then `USE b`; the stream called a, b and answered a, b. Paired by order, A's block
    // got B's record and the later question got a file read's — its answers drew blank.
    const at = (ms: number) => new Date(ms).toISOString();
    const lines = [
      { cwd: "C:/w", type: "assistant", uuid: "s1", timestamp: at(1000), message: { role: "assistant", content: [{ type: "tool_use", id: "a", name: "Read", input: {} }] } },
      { cwd: "C:/w", type: "user", uuid: "u-b", timestamp: at(2000), toolUseResult: { mode: "files_with_matches", filenames: ["x"], numFiles: 1 }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "b", content: "x" }] } },
      { cwd: "C:/w", type: "user", uuid: "u-a", timestamp: at(2100), toolUseResult: { type: "text", file: { filePath: "a.md", content: CONTENT, numLines: 4, startLine: 1, totalLines: 4 } }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "a", content: RENDERED }] } },
      { cwd: "C:/w", type: "assistant", uuid: "s2", timestamp: at(2200), message: { role: "assistant", content: [{ type: "tool_use", id: "b", name: "Grep", input: {} }] } },
      { cwd: "C:/w", type: "assistant", uuid: "s3", timestamp: at(3000), message: { role: "assistant", content: [{ type: "text", text: "done" }] } },
    ];
    const entries = [
      { kind: "message", role: "assistant", provider: "anthropic", timestamp: "t", content: [{ type: "tool_use", id: "a", name: "Read", input: {} }] },
      { kind: "message", role: "assistant", provider: "anthropic", timestamp: "t", content: [{ type: "tool_use", id: "b", name: "Grep", input: {} }] },
      { kind: "message", role: "user", provider: "anthropic", timestamp: "t", content: [{ type: "tool_result", tool_use_id: "a", content: RENDERED }] },
      { kind: "message", role: "user", provider: "anthropic", timestamp: "t", content: [{ type: "tool_result", tool_use_id: "b", content: "x" }] },
      { kind: "message", role: "assistant", provider: "anthropic", timestamp: "t", content: [{ type: "text", text: "done" }] },
    ];
    const { store, closes } = recorder();
    const wrapped = withNativeCapture(store, { cwd: "C:/w", read: async () => lines as never });
    await wrapped.finish({ id: "r1" }, {
      result: { value: { entries, finishReason: "stop" } as never },
      metrics: { startMs: 500, durationMs: 10 },
      sessionOutcome: { providerSessionId: SID },
    });
    const value = (closes[0]!.settled.result as { value: Record<string, unknown> }).value;
    const out = value["entries"] as Array<{ uuid?: string; content?: Array<Record<string, unknown>> }>;
    // Each call's line reached the entry that made it, each result's the block that answered it.
    expect(out[0]!.uuid).toBe("s1");
    expect(out[1]!.uuid).toBe("s2");
    expect(out[2]).toMatchObject({ uuid: "u-a", content: [{ tool_use_id: "a", data: { file: { filePath: "a.md" } } }] });
    expect(out[3]).toMatchObject({ uuid: "u-b", content: [{ tool_use_id: "b", data: { mode: "files_with_matches" } }] });
    // And the text after them, which names no call, still pairs by order — past everything above.
    expect(out[4]!.uuid).toBe("s3");
  });

  it("puts one line's result on ITS block when the stream bundled several results into one entry", async () => {
    const at = (ms: number) => new Date(ms).toISOString();
    const lines = [
      { cwd: "C:/w", type: "user", uuid: "u-b", timestamp: at(2000), toolUseResult: { b: true }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "b", content: "x" }] } },
      { cwd: "C:/w", type: "user", uuid: "u-a", timestamp: at(2100), toolUseResult: { a: true }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "a", content: "y" }] } },
    ];
    const entries = [
      {
        kind: "message",
        role: "user",
        provider: "anthropic",
        timestamp: "t",
        content: [
          { type: "tool_result", tool_use_id: "a", content: "y" },
          { type: "tool_result", tool_use_id: "b", content: "x" },
        ],
      },
    ];
    const { store, closes } = recorder();
    const wrapped = withNativeCapture(store, { cwd: "C:/w", read: async () => lines as never });
    await wrapped.finish({ id: "r1" }, {
      result: { value: { entries, finishReason: "stop" } as never },
      metrics: { startMs: 500, durationMs: 10 },
      sessionOutcome: { providerSessionId: SID },
    });
    const value = (closes[0]!.settled.result as { value: Record<string, unknown> }).value;
    const out = value["entries"] as Array<{ content?: Array<Record<string, unknown>> }>;
    expect(out[0]!.content).toMatchObject([
      { tool_use_id: "a", data: { a: true } },
      { tool_use_id: "b", data: { b: true } },
    ]);
  });
});
