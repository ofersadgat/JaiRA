/**
 * Words handed to a composer that is already open (`keepDraft`, `onDraftKept`).
 *
 * 2026-12-18: a conversation rewound to before its opening message is deleted, and its message goes to
 * the start page's box. The start page had opened while the rewind was still being answered, its box
 * holding what the window last typed there — nothing: the message was sent from it — and words kept
 * after a composer opened never reached it. The person: "it took me back to the new conversation screen
 * and didnt populate the composer with the message".
 */
import { describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn((_channel: string, _request: unknown) => Promise.resolve(null)));
vi.mock("../src/renderer/store", () => ({ invoke, subscribe: vi.fn(() => () => undefined), syncCache: vi.fn() }));

import { keepDraft, onDraftKept } from "../src/renderer/composerDrafts";

describe("words handed to a composer", () => {
  it("reach the composer open on that key, and are written to the engine at once", () => {
    const heard: string[] = [];
    const stop = onDraftKept("chat:new:proj", (text) => heard.push(text));
    keepDraft("chat:new:proj", "make it an option");
    expect(heard).toEqual(["make it an option"]);
    expect(invoke).toHaveBeenCalledWith("draft:put", { key: "chat:new:proj", text: "make it an option" });
    stop();
  });

  it("reach only that key's composers, each of them, and none that closed", () => {
    const heard: string[] = [];
    const one = onDraftKept("chat:new:a", (text) => heard.push(`one: ${text}`));
    const two = onDraftKept("chat:new:a", (text) => heard.push(`two: ${text}`));
    const other = onDraftKept("chat:new:b", (text) => heard.push(`other: ${text}`));
    keepDraft("chat:new:a", "first");
    one();
    keepDraft("chat:new:a", "second");
    two();
    keepDraft("chat:new:a", "third");
    expect(heard).toEqual(["one: first", "two: first", "two: second"]);
    other();
  });
});
