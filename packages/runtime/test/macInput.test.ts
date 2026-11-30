/**
 * macOS's `control_input` script (decision 0019 §Posted input, macOS), run on any machine against a
 * stand-in for CoreGraphics with a clock of its own: it waits for the person's quiet within the wait,
 * says what `whenBusy` says when the quiet does not come, stops where it stands when the person moves
 * the pointer or presses a key while it holds them, and lets go of what it held. And every JXA script
 * the backend runs is JavaScript that parses.
 */
import { describe, expect, it } from "vitest";
import { MAC_JXA } from "../src/system/macos";
import { DEFAULT_REAL_INPUT, type RealInputPolicy } from "../src/system/types";

type Point = { x: number; y: number };
type Posted = { kind: string; type?: number; point?: Point; code?: number; down?: boolean; ch?: string; flags?: number };
type Person = { at: number; move?: Point; key?: true };

const K = {
  kCGHIDEventTap: 0,
  kCGEventLeftMouseDown: 1,
  kCGEventLeftMouseUp: 2,
  kCGEventRightMouseDown: 3,
  kCGEventRightMouseUp: 4,
  kCGEventMouseMoved: 5,
  kCGEventLeftMouseDragged: 6,
  kCGEventOtherMouseDown: 25,
  kCGEventOtherMouseUp: 26,
  kCGMouseButtonLeft: 0,
  kCGMouseButtonRight: 1,
  kCGMouseButtonCenter: 2,
  kCGMouseEventClickState: 1,
  kCGScrollEventUnitLine: 1,
  kCGEventFlagMaskCommand: 1 << 20,
  kCGEventFlagMaskControl: 1 << 18,
  kCGEventFlagMaskShift: 1 << 17,
  kCGEventFlagMaskAlternate: 1 << 19,
  kCGWindowListOptionOnScreenOnly: 1,
  kCGWindowListExcludeDesktopElements: 16,
  kCGNullWindowID: 0,
};

/** Run the input script on a Mac of its own: the person's input as `person` says, the clock moved only by `delay`. */
function runInput(steps: unknown[], options: { realInput?: Partial<RealInputPolicy>; lastInputAgoMs?: number; person?: Person[]; mode?: string } = {}) {
  let now = 1_000_000;
  const since = now;
  let pointer: Point = { x: 500, y: 500 };
  let lastEvent = now - (options.lastInputAgoMs ?? 60_000);
  const person = [...(options.person ?? [])].map((p) => ({ ...p, at: since + p.at })).sort((a, b) => a.at - b.at);
  const posted: Posted[] = [];
  const advance = (seconds: number): void => {
    const to = now + Math.round(seconds * 1000);
    while (person.length > 0 && person[0]!.at <= to) {
      const p = person.shift()!;
      lastEvent = p.at;
      if (p.move !== undefined) pointer = p.move;
    }
    now = to;
  };
  const $ = {
    ...K,
    AXIsProcessTrusted: () => true,
    CGWindowListCopyWindowInfo: () => [],
    NSWorkspace: { sharedWorkspace: { frontmostApplication: { processIdentifier: 42 } } },
    CGEventCreate: () => ({}),
    CGEventGetLocation: () => ({ ...pointer }),
    CGPointMake: (x: number, y: number) => ({ x, y }),
    CGEventCreateMouseEvent: (_: null, type: number, point: Point) => ({ kind: "mouse", type, point }),
    CGEventCreateKeyboardEvent: (_: null, code: number, down: boolean) => ({ kind: "key", code, down }),
    CGEventKeyboardSetUnicodeString: (e: Posted, _n: number, ch: string) => {
      e.ch = ch;
    },
    CGEventCreateScrollWheelEvent: () => ({ kind: "scroll" }),
    CGEventSetIntegerValueField: () => undefined,
    CGEventSetFlags: (e: Posted, flags: number) => {
      e.flags = flags;
    },
    CGEventPost: (_tap: number, e: Posted) => {
      posted.push(e);
      lastEvent = now;
      if (e.kind === "mouse" && e.point !== undefined) pointer = e.point;
    },
    CGEventSourceSecondsSinceLastEventType: () => (now - lastEvent) / 1000,
  };
  const ObjC = { import: () => undefined, deepUnwrap: () => [] };
  const FakeDate = { now: () => now };
  const $A = { steps, protected: [], mode: options.mode ?? "best_effort", realInput: { ...DEFAULT_REAL_INPUT, ...options.realInput }, since };
  const script = new Function("$", "ObjC", "delay", "Date", "$A", MAC_JXA.INPUT) as (...a: unknown[]) => Record<string, unknown>;
  let answer: Record<string, unknown> | undefined;
  let refused: string | undefined;
  try {
    answer = script($, ObjC, advance, FakeDate, $A);
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    if (!m.startsWith("REFUSED: ")) throw e;
    refused = m.slice(9);
  }
  return { answer, refused, posted, waitedMs: now - since };
}

describe("macOS input waits for the person, and stops when they touch it", () => {
  it("waits for the person's quiet before the first event, and says how long", () => {
    const { answer, posted } = runInput([{ action: "type", text: "hi" }], { lastInputAgoMs: 200 });
    expect(posted.map((e) => e.ch).filter(Boolean)).toEqual(["h", "h", "i", "i"]);
    expect(answer).toMatchObject({ posted: 0, real: 1 });
    expect(answer!["waited_ms"]).toBeGreaterThanOrEqual(1300);
  });

  it("does not wait when the mouse and keyboard have been quiet long enough, or when told not to", () => {
    expect(runInput([{ action: "key", keys: "cmd+a" }]).answer!["waited_ms"]).toBeUndefined();
    expect(runInput([{ action: "key", keys: "cmd+a" }], { lastInputAgoMs: 0, realInput: { idleMs: 0 } }).answer!["waited_ms"]).toBeUndefined();
  });

  it("refuses when the quiet does not come within the wait, having done nothing — or goes ahead when told to", () => {
    const busy: Person[] = Array.from({ length: 40 }, (_, i) => ({ at: i * 500, key: true }));
    const refused = runInput([{ action: "key", keys: "enter" }], { lastInputAgoMs: 0, person: busy, realInput: { waitMs: 3000 } });
    expect(refused.posted).toEqual([]);
    expect(refused.refused).toMatch(/^the mouse and keyboard were in use - waited 3 s for 1\.5 s of quiet, and nothing was done\. Settings > Runs > Desktop/);
    expect(runInput([{ action: "key", keys: "enter" }], { lastInputAgoMs: 0, person: busy, realInput: { waitMs: 3000, whenBusy: "post" } }).refused).toMatch(/on macOS no step is posted to a window instead/);
    const ahead = runInput([{ action: "key", keys: "enter" }], { lastInputAgoMs: 0, person: busy, realInput: { waitMs: 3000, whenBusy: "proceed", stopWhenTouched: false } });
    expect(ahead.refused).toBeUndefined();
    expect(ahead.posted.filter((e) => e.kind === "key")).toHaveLength(2);
  });

  it("stops where it stands when the person moves the pointer, and lets go of the button it held", () => {
    const { refused, posted } = runInput(
      [
        { action: "left_mouse_down", x: 10, y: 10 },
        { action: "wait", seconds: 2 },
        { action: "left_mouse_up", x: 20, y: 20 },
      ],
      { person: [{ at: 1000, move: { x: 300, y: 300 } }] },
    );
    expect(refused).toBe("step 2: the pointer was moved while the agent held it, so the agent let go of the mouse and keyboard there - 1 steps were done before it");
    // The button it held went up where the pointer is now; the third step never ran.
    expect(posted.map((e) => [e.type, e.point])).toEqual([
      [K.kCGEventLeftMouseDown, { x: 10, y: 10 }],
      [K.kCGEventLeftMouseUp, { x: 300, y: 300 }],
    ]);
  });

  it("stops when the person presses a key mid-typing, and lets go of a key it held", () => {
    const typing = runInput([{ action: "wait", seconds: 0.5 }, { action: "type", text: "abcdef" }], { person: [{ at: 200, key: true }] });
    expect(typing.refused).toMatch(/^step 1: the mouse or keyboard was used while the agent held them/);
    const holding = runInput([{ action: "hold_key", keys: "shift", seconds: 2 }], { person: [{ at: 800, key: true }] });
    expect(holding.refused).toMatch(/^step 1: the mouse or keyboard was used/);
    // Shift went down, and came up when it stopped.
    expect(holding.posted.map((e) => [e.down, e.flags])).toEqual([
      [true, K.kCGEventFlagMaskShift],
      [false, K.kCGEventFlagMaskShift],
    ]);
  });

  it("carries on through the person's input when they turned that off", () => {
    const { refused, answer } = runInput([{ action: "wait", seconds: 1 }, { action: "type", text: "ok" }], { person: [{ at: 300, move: { x: 1, y: 1 } }], realInput: { stopWhenTouched: false } });
    expect(refused).toBeUndefined();
    expect(answer).toMatchObject({ real: 1 });
  });

  it("says the steps went as real input when they were to be posted", () => {
    expect(runInput([{ action: "key", keys: "tab" }]).answer!["fallbacks"]).toEqual(["on macOS every step goes as the real mouse and keyboard: posting to a window is built for Windows only so far"]);
    expect(runInput([{ action: "key", keys: "tab" }], { mode: "real" }).answer!["fallbacks"]).toBeUndefined();
  });

  it("still refuses JaiRA's own window", () => {
    const script = new Function("$", "ObjC", "delay", "Date", "$A", MAC_JXA.INPUT) as (...a: unknown[]) => unknown;
    const $ = { ...K, AXIsProcessTrusted: () => true, NSWorkspace: { sharedWorkspace: { frontmostApplication: { processIdentifier: 7 } } }, CGEventCreate: () => ({}), CGEventGetLocation: () => ({ x: 0, y: 0 }), CGEventSourceSecondsSinceLastEventType: () => 100 };
    expect(() => script($, { import: () => undefined }, () => undefined, Date, { steps: [{ action: "type", text: "x" }], protected: [7], mode: "real", realInput: DEFAULT_REAL_INPUT, since: Date.now() })).toThrow(
      /REFUSED: refused: the keyboard is in JaiRA's own window/,
    );
  });
});

describe("the macOS JXA scripts", () => {
  it("each parse", () => {
    for (const [name, script] of Object.entries(MAC_JXA)) expect(() => new Function("$", "ObjC", "delay", "$A", script), name).not.toThrow();
  });
});
