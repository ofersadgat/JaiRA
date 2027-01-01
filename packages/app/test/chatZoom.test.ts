/** How large a conversation is drawn (`chatZoom.ts`), and what of it the settings file keeps. */
import { describe, expect, it } from "vitest";
import { CHAT_ZOOM_LIMIT, defaultUiState, parseUiState } from "@jaira/shared/browser";
import { CHAT_ZOOMS, chatZoomOf, chatZoomText, stepChatZoom, wheelSteps, withChatZoom, zoomAskOf } from "../src/renderer/chatZoom";

const key = (over: Partial<Parameters<typeof zoomAskOf>[0]>): Parameters<typeof zoomAskOf>[0] => ({ key: "", ctrlKey: true, metaKey: false, altKey: false, ...over });

describe("a conversation's zoom", () => {
  it("goes through every step up and back, and stops at the ends", () => {
    let zoom = 0.8;
    const up = [zoom];
    for (let i = 0; i < 9; i++) up.push((zoom = stepChatZoom(zoom, 1)));
    expect(up.slice(0, CHAT_ZOOMS.length)).toEqual([...CHAT_ZOOMS]);
    expect(zoom).toBe(2);
    expect(stepChatZoom(1, -1)).toBe(0.9);
    expect(stepChatZoom(0.8, -1)).toBe(0.8);
    expect(CHAT_ZOOMS.map(chatZoomText)).toEqual(["80%", "90%", "100%", "110%", "125%", "150%", "175%", "200%"]);
  });

  it("is each conversation's own, and 100% is not kept", () => {
    const ui = withChatZoom(defaultUiState(), "a", 1.5);
    expect([chatZoomOf(ui, "a"), chatZoomOf(ui, "b")]).toEqual([1.5, 1]);
    expect(withChatZoom(ui, "a", 1)).toEqual(defaultUiState());
    expect(withChatZoom(ui, "a", 1.5)).toBe(ui);
  });

  it("comes back from the settings file, what is not one dropped", () => {
    const ui = withChatZoom(withChatZoom(defaultUiState(), "a", 1.25), "b", 0.8);
    expect(parseUiState(JSON.parse(JSON.stringify(ui))).zoom).toEqual({ a: 1.25, b: 0.8 });
    expect(parseUiState({ zoom: { a: "big", b: 40, c: -1, d: null, e: 1 } }).zoom).toBeUndefined();
    // A step that is no longer one: the nearest.
    expect(chatZoomOf(parseUiState({ zoom: { a: 1.3 } }), "a")).toBe(1.25);
  });

  it("forgets the ones longest untouched past the limit", () => {
    let ui = defaultUiState();
    for (let i = 0; i <= CHAT_ZOOM_LIMIT; i++) ui = withChatZoom(ui, `t${i}`, 1.1);
    expect(Object.keys(ui.zoom!)).toHaveLength(CHAT_ZOOM_LIMIT);
    expect([chatZoomOf(ui, "t0"), chatZoomOf(ui, `t${CHAT_ZOOM_LIMIT}`)]).toEqual([1, 1.1]);
  });
});

describe("what asks for it", () => {
  it("is Ctrl or ⌘ with +, − and 0, wherever the keyboard has them", () => {
    expect([key({ key: "=" }), key({ key: "+" }), key({ key: "x", code: "NumpadAdd" }), key({ key: "=", ctrlKey: false, metaKey: true })].map(zoomAskOf)).toEqual([1, 1, 1, 1]);
    expect([key({ key: "-" }), key({ key: "", code: "Minus" })].map(zoomAskOf)).toEqual([-1, -1]);
    expect(zoomAskOf(key({ key: "0" }))).toBe("reset");
    expect([key({ key: "=", ctrlKey: false }), key({ key: "-", altKey: true }), key({ key: "9" })].map(zoomAskOf)).toEqual([undefined, undefined, undefined]);
  });

  it("is a notch of the wheel, or a pinch's many small turns", () => {
    const steps = wheelSteps();
    expect([steps(-100, 0), steps(100, 50)]).toEqual([1, -1]);
    expect([1, 2, 3, 4].map((i) => steps(-10, 1000 + i * 10))).toEqual([0, 0, 1, 0]);
    // Turned the other way, or after a rest, it starts again.
    expect([steps(25, 1100), steps(-25, 1110), steps(-25, 3000)]).toEqual([0, 0, 0]);
  });
});
