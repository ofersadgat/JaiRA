import { ModelInfo } from "@declarative-ai/llm";
import { describe, expect, it } from "vitest";
import type { PickModel } from "../src/renderer/composerCards";
import type { AskedModel, ChatSettings } from "@jaira/shared";
import {
  OWN_MODEL,
  SHEET,
  answeredBy,
  answersLayoutOf,
  answersWidthOf,
  askNamesOf,
  askSlotsOf,
  canAskMore,
  columnsFit,
  comparePartsOf,
  comparisonsOf,
  messagesAt,
  roundAt,
  roundsOf,
  tookOf,
  withModelAdded,
  withModelChanged,
  withModelDropped,
} from "../src/renderer/askedModels";
import type { TranscriptEntry } from "../src/renderer/transcript";

const OPUS = "claude-cli/claude-opus-5-6";
const ASTRA = "codex-cli/gpt-6.3-astra";
const RELAYED = "openrouter/anthropic/claude-opus-5.6";

const slots = (settings: ChatSettings) => askSlotsOf(settings, settings.model ?? OPUS, settings.reasoning?.effort);
const add = (settings: ChatSettings, id: string, model: string, effort?: string): ChatSettings => withModelAdded(settings, slots(settings), id, model, effort, ["low", "medium", "high", "xhigh"]);

describe("the models the composer asks", () => {
  it("lists the conversation's own first, and takes at most four", () => {
    let settings: ChatSettings = { model: OPUS, reasoning: { effort: "high" } };
    settings = add(settings, "a", ASTRA, "xhigh");
    expect(slots(settings)).toEqual([
      { id: OWN_MODEL, model: OPUS, effort: "high" },
      { id: "a", model: ASTRA, effort: "xhigh" },
    ]);
    settings = add(add(settings, "b", RELAYED), "c", "openai/gpt-5-mini");
    expect(canAskMore(slots(settings))).toBe(false);
    expect(add(settings, "d", OPUS)).toBe(settings);
  });

  it("asks a model added twice at another of the levels it takes", () => {
    const settings = add({ model: OPUS, reasoning: { effort: "high" } }, "a", OPUS, "high");
    expect(slots(settings)[1]).toMatchObject({ model: OPUS, effort: "xhigh" });
    expect(slots(add(settings, "b", OPUS, "high"))[2]).toMatchObject({ model: OPUS, effort: "medium" });
    // One whose levels are not known, or that takes none, is asked as it was added.
    expect(slots(withModelAdded({ model: OPUS }, slots({ model: OPUS }), "a", OPUS, undefined))[1]).toEqual({ id: "a", model: OPUS });
  });

  it("changes one and leaves the others, and what is not named of it", () => {
    const settings = add({ model: OPUS, reasoning: { effort: "high" } }, "a", ASTRA, "xhigh");
    expect(slots(withModelChanged(settings, "a", { effort: "low" }))[1]).toEqual({ id: "a", model: ASTRA, effort: "low" });
    expect(slots(withModelChanged(settings, "a", { model: RELAYED }))[1]).toEqual({ id: "a", model: RELAYED, effort: "xhigh" });
    expect(withModelChanged(settings, OWN_MODEL, { model: RELAYED })).toEqual({ ...settings, model: RELAYED });
  });

  it("puts the next in the conversation's own place when that is taken out", () => {
    const settings = add({ model: OPUS, reasoning: { effort: "high" } }, "a", ASTRA);
    expect(withModelDropped(settings, "a")).toEqual({ model: OPUS, reasoning: { effort: "high" } });
    expect(withModelDropped(settings, OWN_MODEL)).toEqual({ model: ASTRA });
    expect(withModelDropped({ model: OPUS }, OWN_MODEL)).toEqual({ model: OPUS });
  });
});

describe("what each model is called", () => {
  const row = (id: string): PickModel => ({ id, input: [], output: [], naming: ModelInfo.instance.naming(id) });
  const MODELS = [OPUS, ASTRA, RELAYED].map(row);
  const named = (...asked: [string, string?][]) => askNamesOf(asked.map(([model, effort], i) => ({ id: String(i), model, effort })), MODELS);

  it("by its name, with its way and thinking under it", () => {
    expect(named([OPUS, "high"], [ASTRA])).toMatchObject([
      { name: "Opus 5.6", sub: "claude-cli · high", maker: "anthropic" },
      { name: "GPT-6.3 Astra", sub: "codex-cli", maker: "openai" },
    ]);
    expect(named([OPUS], [ASTRA]).map((one) => one.tag)).toEqual([undefined, undefined]);
  });

  it("by its route too when two share a name, and by its level when they share that", () => {
    expect(named([OPUS, "high"], [RELAYED, "high"]).map((one) => one.tag)).toEqual(["claude-cli", "openrouter"]);
    expect(named([OPUS, "high"], [OPUS, "max"]).map((one) => one.tag)).toEqual(["high", "max"]);
    expect(named([OPUS, "high"], [OPUS, "max"], [RELAYED]).map((one) => one.tag)).toEqual(["claude-cli · high", "claude-cli · max", "openrouter"]);
    expect(named([OPUS, "high"], [OPUS, "high"]).map((one) => one.tag)).toEqual(["1", "2"]);
  });

  it("by the agent when its CLI picks, and says there is none when there is none", () => {
    expect(named(["claude-cli/default", "high"])[0]).toMatchObject({ name: "claude-cli", sub: "default · high" });
    expect(named([""])[0]).toMatchObject({ name: "No model" });
  });
});

const said = (role: "user" | "assistant", text: string, turn?: number, at?: number): TranscriptEntry => ({ kind: "message", role, text, ...(turn !== undefined ? { turn } : {}), ...(at !== undefined ? { at } : {}) });
/** A thread of `n` answered messages. */
const threadOf = (n: number): { entries: TranscriptEntry[]; turns: { opening: { turn: number }; points: { turn: number }[] } } => ({
  entries: Array.from({ length: n }, (_, k) => [said("user", `q${k}`, 2 * k), said("assistant", `a${k}`, 2 * k + 1)]).flat(),
  turns: { opening: { turn: 0 }, points: Array.from({ length: n - 1 }, (_, i) => ({ turn: 2 * (i + 1) })) },
});
const asked = (id: string, from: number, until?: number): AskedModel => ({ id, task: `t-${id}`, from, model: ASTRA, ...(until !== undefined ? { until } : {}) });
const shape = (parts: ReturnType<typeof comparePartsOf>): string[] =>
  parts.map((part) => (part.kind === "thread" ? `thread ${part.entries.map((e) => ("text" in e ? e.text : "?")).join(" ")}${part.end ? " (end)" : ""}` : part.kind === "answers" ? `answers ${part.k} ${part.asked.map((a) => a.id).join("+")}${part.open ? "" : " (over)"}` : `mark ${part.comparison.from}-${part.comparison.until}${part.shown ? " shown" : ""}`));

describe("a conversation's compared messages", () => {
  it("counts the messages of a thread, with one not recorded yet after those that are", () => {
    const { entries, turns } = threadOf(2);
    const written: TranscriptEntry = { ...(said("user", "the workflow's words") as object), by: "workflow" } as never;
    expect([...messagesAt([...entries, written, said("user", "q2")], turns)]).toEqual([[0, 0], [2, 1], [5, 2]]);
    expect([...messagesAt([said("user", "q0")], null)]).toEqual([[0, 0]]);
  });

  it("counts by the turns when only the end of a long thread is held", () => {
    const { entries, turns } = threadOf(4);
    const { before, rounds } = roundsOf(entries.slice(3), turns);
    expect(before).toHaveLength(1);
    expect(rounds.map((round) => round.k)).toEqual([2, 3]);
  });

  it("joins what was asked together, and keeps apart what was not", () => {
    expect(comparisonsOf([asked("a", 1, 3), asked("b", 2, 3), asked("c", 5)])).toMatchObject([
      { from: 1, until: 3, members: [{ id: "a" }, { id: "b" }] },
      { from: 5, members: [{ id: "c" }] },
    ]);
    // Taken out before it was asked anything.
    expect(comparisonsOf([asked("a", 1, 1)])).toEqual([]);
    expect(comparisonsOf(undefined)).toEqual([]);
  });

  it("draws the shared part, then each question once over its answers", () => {
    const { entries, turns } = threadOf(3);
    expect(shape(comparePartsOf(entries, turns, [asked("a", 1), asked("b", 2)], new Set()))).toEqual(["thread q0 a0 q1", "answers 1 a", "thread q2", "answers 2 a+b"]);
  });

  it("draws the answer that was chosen, with a mark that brings the others back", () => {
    const { entries, turns } = threadOf(3);
    const once = [asked("a", 1, 2)];
    expect(shape(comparePartsOf(entries, turns, once, new Set()))).toEqual(["thread q0 a0 q1 a1", "mark 1-2", "thread q2 a2 (end)"]);
    expect(shape(comparePartsOf(entries, turns, once, new Set([1])))).toEqual(["thread q0 a0 q1", "answers 1 a (over)", "mark 1-2 shown", "thread q2 a2 (end)"]);
    // Nothing said since: the chosen answer is the end of it, and the mark stands under it.
    expect(shape(comparePartsOf(entries.slice(0, 4), { ...turns, points: turns.points.slice(0, 1) }, once, new Set()))).toEqual(["thread q0 a0 q1 a1 (end)", "mark 1-2"]);
  });

  it("finds what one model said to one message, and nothing where it has not come to it", () => {
    const { entries, turns } = threadOf(2);
    expect(roundAt(entries, turns, 1)?.answer.map((e) => ("text" in e ? e.text : ""))).toEqual(["a1"]);
    expect(roundAt(entries, turns, 2)).toBeUndefined();
  });

  it("takes whose answer it is from the call that made it, and never from what is asked next", () => {
    const record = (model: string, effort: string | undefined, status = "succeeded", startedAt = 1) => ({ status, startedAt, request: { config: { model, ...(effort !== undefined ? { reasoning: { effort } } : {}) } } }) as never;
    const records = { one: record(OPUS, "high"), two: record(ASTRA, undefined), other: { status: "open", startedAt: 9, request: {} } as never };
    const calls = { one: { turn: 0, said: true }, other: { turn: 2 }, two: { turn: 2, said: true } } as never;
    expect(answeredBy(said("user", "q0", 0), calls, records)).toEqual({ model: OPUS, effort: "high" });
    expect(answeredBy(said("user", "q1", 2), calls, records)).toEqual({ model: ASTRA });
    expect(answeredBy(said("user", "q2", 4), calls, records)).toBeUndefined();
    // Not recorded yet: the call being made now.
    expect(answeredBy(said("user", "q3"), calls, records)).toBeUndefined();
    expect(answeredBy(said("user", "q3"), calls, { ...records, now: record(RELAYED, "low", "open", 5) })).toEqual({ model: RELAYED, effort: "low" });
  });

  it("gives answers beside each other more than a sheet, and tabs one sheet", () => {
    expect([answersWidthOf("tabs", 3), answersWidthOf("columns", 2), answersWidthOf("columns", 3)]).toEqual([SHEET, 1120, 1680]);
  });

  it("says how long an answer took, where the record gives times", () => {
    expect(tookOf(said("user", "q", 0, 1_000), [said("assistant", "a", 1, 9_000)])).toBe(8_000);
    expect(tookOf(said("user", "q", 0), [said("assistant", "a", 1, 9_000)])).toBeUndefined();
  });

  it("sets two beside each other and more as tabs, and tabs always where it is narrow", () => {
    expect([answersLayoutOf(2, false, null), answersLayoutOf(3, false, null), answersLayoutOf(3, false, "columns"), answersLayoutOf(2, true, "columns")]).toEqual(["columns", "tabs", "columns", "tabs"]);
    expect([columnsFit(900, 3), columnsFit(500, 2), columnsFit(0, 4)]).toEqual([true, false, true]);
  });
});
