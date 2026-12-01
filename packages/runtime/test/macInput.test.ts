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
type Posted = { kind: string; type?: number; point?: Point; code?: number; down?: boolean; ch?: string; flags?: number; pid?: number; window?: number; at?: Point };
type Win = { kCGWindowNumber: number; kCGWindowOwnerPID: number; kCGWindowLayer: number; kCGWindowOwnerName: string; kCGWindowBounds: { X: number; Y: number; Width: number; Height: number } };
const win = (id: number, pid: number, X: number, Y: number, Width = 400, Height = 300): Win => ({ kCGWindowNumber: id, kCGWindowOwnerPID: pid, kCGWindowLayer: 0, kCGWindowOwnerName: `app${pid}`, kCGWindowBounds: { X, Y, Width, Height } });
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
function runInput(
  steps: unknown[],
  options: { realInput?: Partial<RealInputPolicy>; lastInputAgoMs?: number; person?: Person[]; mode?: string; windows?: Win[]; front?: number; protected?: number[]; args?: Record<string, unknown> } = {},
) {
  let now = 1_000_000;
  const since = now;
  let pointer: Point = { x: 500, y: 500 };
  let lastEvent = now - (options.lastInputAgoMs ?? 60_000);
  const person = [...(options.person ?? [])].map((p) => ({ ...p, at: since + p.at })).sort((a, b) => a.at - b.at);
  const posted: Posted[] = [];
  const windows = options.windows ?? [];
  let front = options.front ?? 42;
  const activated: number[] = [];
  const passes: Record<string, unknown>[] = [];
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
    CGWindowListCopyWindowInfo: () => windows,
    NSWorkspace: {
      sharedWorkspace: {
        get frontmostApplication() {
          return { processIdentifier: front };
        },
      },
    },
    NSApplicationActivateIgnoringOtherApps: 2,
    NSRunningApplication: {
      runningApplicationWithProcessIdentifier: (pid: number) => ({
        activateWithOptions: () => {
          activated.push(pid);
          front = pid;
          return true;
        },
      }),
    },
    CGEventSetLocation: (e: Posted, at: Point) => {
      e.at = at;
    },
    CGEventPostToPid: (pid: number, e: Posted) => {
      posted.push({ ...e, pid });
    },
    CGWarpMouseCursorPosition: (at: Point) => {
      pointer = at;
    },
    CGAssociateMouseAndMouseCursorPosition: () => undefined,
    CGEventCreate: () => ({}),
    CGEventGetLocation: () => ({ ...pointer }),
    CGPointMake: (x: number, y: number) => ({ x, y }),
    CGEventCreateMouseEvent: (_: null, type: number, point: Point) => ({ kind: "mouse", type, point }),
    CGEventCreateKeyboardEvent: (_: null, code: number, down: boolean) => ({ kind: "key", code, down }),
    CGEventKeyboardSetUnicodeString: (e: Posted, _n: number, ch: string) => {
      e.ch = ch;
    },
    CGEventCreateScrollWheelEvent: () => ({ kind: "scroll" }),
    CGEventSetIntegerValueField: (e: Posted, field: number, value: number) => {
      if (field === 91) e.window = value;
    },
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
  const ObjC = { import: () => undefined, deepUnwrap: (list: unknown) => list };
  const FakeDate = { now: () => now };
  const mode = options.mode ?? "best_effort";
  const base = { steps, protected: options.protected ?? [], mode, realInput: { ...DEFAULT_REAL_INPUT, ...options.realInput }, ...options.args };
  const script = new Function("$", "ObjC", "delay", "Date", "$A", MAC_JXA.INPUT) as (...a: unknown[]) => Record<string, unknown>;
  let answer: Record<string, unknown> | undefined;
  let refused: string | undefined;
  try {
    // As the engine runs it: posted steps first, without the lock; from the first real step, again with it.
    let first: Record<string, unknown> | undefined;
    if (mode !== "real") {
      first = script($, ObjC, advance, FakeDate, { ...base, realAllowed: false, since });
      passes.push(first);
    }
    if (first !== undefined && first["needsReal"] === undefined) answer = first;
    else {
      const { needsReal, ...carry } = first ?? {};
      answer = script($, ObjC, advance, FakeDate, {
        ...base,
        realAllowed: true,
        since,
        startAt: needsReal ?? 0,
        carry,
        ...(first?.["window"] !== undefined ? { keysTo: first["window"] } : {}),
        ...(first !== undefined ? { pointer: first["cursor"] } : {}),
      });
      passes.push(answer);
    }
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    if (!m.startsWith("REFUSED: ")) throw e;
    refused = m.slice(9);
  }
  return { answer, refused, posted, waitedMs: now - since, pointer: () => pointer, activated, passes, front: () => front };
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
    expect(refused.refused).toMatch(/^step 1: the mouse and keyboard were in use - waited 3 s for 1\.5 s of quiet, and nothing was done\. Settings > Runs > Desktop/);
    expect(runInput([{ action: "key", keys: "enter" }], { lastInputAgoMs: 0, person: busy, realInput: { waitMs: 3000, whenBusy: "post" } }).refused).toMatch(/this step cannot be posted to a window on macOS/);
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
    const typing = runInput([{ action: "type", text: "ab" }, { action: "wait", seconds: 0.5 }, { action: "type", text: "cd" }], { person: [{ at: 300, key: true }] });
    expect(typing.refused).toMatch(/^step 2: the mouse or keyboard was used while the agent held them/);
    expect(typing.posted.map((e) => e.ch).filter(Boolean)).toEqual(["a", "a", "b", "b"]);
    // A wait before any real step is not watched: nothing is held then.
    expect(runInput([{ action: "wait", seconds: 0.5 }, { action: "type", text: "ab" }], { person: [{ at: 300, key: true }] }).refused).toBeUndefined();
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

  it("says a step went as real input when it was to be posted, and why", () => {
    expect(runInput([{ action: "key", keys: "tab" }]).answer!["fallbacks"]).toEqual(["step 1 (key tab): no window has the keyboard, so it went as real input"]);
    expect(runInput([{ action: "key", keys: "tab" }], { mode: "real" }).answer!["fallbacks"]).toBeUndefined();
  });

  it("still refuses JaiRA's own window", () => {
    const script = new Function("$", "ObjC", "delay", "Date", "$A", MAC_JXA.INPUT) as (...a: unknown[]) => unknown;
    const $ = { ...K, AXIsProcessTrusted: () => true, CGWindowListCopyWindowInfo: () => [], NSWorkspace: { sharedWorkspace: { frontmostApplication: { processIdentifier: 7 } } }, CGEventCreate: () => ({}), CGEventGetLocation: () => ({ x: 0, y: 0 }), CGEventSourceSecondsSinceLastEventType: () => 100 };
    expect(() => script($, { import: () => undefined, deepUnwrap: (l: unknown) => l }, () => undefined, Date, { steps: [{ action: "type", text: "x" }], protected: [7], mode: "real", realAllowed: true, realInput: DEFAULT_REAL_INPUT, since: Date.now() })).toThrow(
      /REFUSED: refused: the keyboard is in JaiRA's own window/,
    );
  });
});

describe("macOS input posted to one app", () => {
  // Window 10 (app 100) under window 20 (app 200) at the left; window 30 (app 300) to the right.
  const desk = [win(20, 200, 0, 0), win(10, 100, 0, 0), win(30, 300, 600, 0)];

  it("posts a click to the app of the window under the point, as that window's, and leaves the pointer and the lock alone", () => {
    const run = runInput([{ action: "left_click", x: 700, y: 50, keys: "cmd" }], { windows: desk, lastInputAgoMs: 0 });
    expect(run.passes).toHaveLength(1);
    expect(run.answer).toMatchObject({ posted: 1, real: 0, cursor: { x: 700, y: 50 }, window: 30 });
    expect(run.answer!["waited_ms"]).toBeUndefined();
    expect(run.posted.map((e) => [e.pid, e.window, e.type, e.flags])).toEqual([
      [300, 30, K.kCGEventLeftMouseDown, K.kCGEventFlagMaskCommand],
      [300, 30, K.kCGEventLeftMouseUp, K.kCGEventFlagMaskCommand],
    ]);
    expect(run.pointer()).toEqual({ x: 500, y: 500 });
  });

  it("sends the steps after a screenshot of one window to it, even where another covers it", () => {
    const run = runInput([{ action: "left_click", x: 50, y: 50 }, { action: "scroll", x: 60, y: 60, direction: "down", amount: 2 }], { windows: desk, args: { windowId: 10 } });
    expect(run.posted.map((e) => [e.pid, e.window])).toEqual([
      [100, 10],
      [100, 10],
      [100, 10],
    ]);
    expect(run.posted.at(-1)).toMatchObject({ kind: "scroll", at: { x: 60, y: 60 } });
  });

  it("sends keys to the window the agent last worked in, not the one the person has in front", () => {
    const run = runInput([{ action: "type", text: "hi" }, { action: "key", keys: "cmd+s" }], { windows: desk, front: 200, args: { keysTo: 30 } });
    expect(new Set(run.posted.map((e) => e.pid))).toEqual(new Set([300]));
    expect(run.posted.at(-1)).toMatchObject({ code: 1, down: false, flags: K.kCGEventFlagMaskCommand });
    // Without one, the front app's window.
    expect(new Set(runInput([{ action: "key", keys: "enter" }], { windows: desk, front: 200 }).posted.map((e) => e.pid))).toEqual(new Set([200]));
  });

  it("refuses JaiRA's own window, posted too", () => {
    expect(runInput([{ action: "left_click", x: 700, y: 50 }], { windows: desk, protected: [300] }).refused).toMatch(/^refused: that point is on JaiRA's own window/);
  });

  it("sends what one app cannot be sent as the real input, taking the lock then, bringing the agent's app forward — and puts the person's pointer and app back after", () => {
    const run = runInput([{ action: "key", keys: "a" }, { action: "hold_key", keys: "shift", seconds: 0.2 }, { action: "left_click_drag", from: { x: 50, y: 50 }, x: 700, y: 50 }], { windows: desk, front: 42, args: { keysTo: 30 } });
    expect(run.passes).toHaveLength(2);
    expect(run.passes[0]).toMatchObject({ needsReal: 1, posted: 1 });
    expect(run.answer).toMatchObject({ posted: 1, real: 2, restored: ["pointer", "foreground"] });
    expect(run.answer!["fallbacks"]).toEqual([
      "step 2 (hold_key shift): a held key needs the real keyboard, so it went as real input, after bringing its app to the front",
      "step 3 (left_click_drag): a drag from one window to another needs the real mouse, so it went as real input",
    ]);
    expect(run.activated).toEqual([300, 42]);
    expect(run.pointer()).toEqual({ x: 500, y: 500 });
    expect(run.front()).toBe(42);
  });

  it("puts nothing back with emulated: false, or when the person's input is not watched", () => {
    const real = runInput([{ action: "left_click", x: 700, y: 50 }], { windows: desk, mode: "real" });
    expect(real.answer).toMatchObject({ posted: 0, real: 1 });
    expect(real.answer!["restored"]).toBeUndefined();
    expect(real.pointer()).toEqual({ x: 700, y: 50 });
    const unwatched = runInput([{ action: "hold_key", keys: "shift", seconds: 0.1 }, { action: "mouse_move", x: 1, y: 1 }], { windows: desk, realInput: { stopWhenTouched: false }, mode: "best_effort" });
    expect(unwatched.answer!["restored"]).toBeUndefined();
  });

  it("guarantee: every step as the real input, since none is known to work posted on macOS", () => {
    const run = runInput([{ action: "left_click", x: 700, y: 50 }], { windows: desk, mode: "guarantee" });
    expect(run.answer).toMatchObject({ posted: 0, real: 1 });
    expect(run.answer!["fallbacks"]).toEqual(["step 1 (left_click): no posted step is known to work on macOS yet (emulated: guarantee), so it went as real input"]);
  });

  it("refuses a window the last screenshot showed that is no longer on screen", () => {
    expect(runInput([{ action: "left_click", x: 5, y: 5 }], { windows: desk, args: { windowId: 99 } }).refused).toMatch(/^window 99, the one the last screenshot showed, is closed, minimized or on another Space/);
  });
});

describe("the macOS JXA scripts", () => {
  it("each parse", () => {
    for (const [name, script] of Object.entries(MAC_JXA)) expect(() => new Function("$", "ObjC", "delay", "$A", script), name).not.toThrow();
  });
});
