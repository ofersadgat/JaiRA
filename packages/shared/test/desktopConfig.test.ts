/**
 * `desktop` (decision 0019 §Posted input) — when an agent may take the real mouse and keyboard: how
 * long the person must have left them alone, how long to wait for that, what to do when the wait runs
 * out, and whether the person touching them stops the agent. Offered in Settings → Runs.
 */
import { describe, expect, it } from "vitest";
import { CONFIG_SECTIONS, DEFAULT_DESKTOP, defaultConfig, mergeConfigDocuments, parseConfig } from "../src/index";

describe("desktop", () => {
  it("waits a moment for the person, at most half a minute, refuses then, and stops when touched — by default", () => {
    expect(DEFAULT_DESKTOP).toEqual({ idleSeconds: 1.5, waitSeconds: 30, whenBusy: "refuse", stopWhenTouched: true });
    expect(defaultConfig().desktop).toEqual(DEFAULT_DESKTOP);
    expect(parseConfig({}).desktop).toEqual(DEFAULT_DESKTOP);
  });

  it("layers key by key, and keeps the defaults it is not told", () => {
    const merged = mergeConfigDocuments({ desktop: { waitSeconds: 10 } }, { desktop: { whenBusy: "post" } });
    expect(parseConfig(merged).desktop).toEqual({ ...DEFAULT_DESKTOP, waitSeconds: 10, whenBusy: "post" });
    expect(parseConfig({ desktop: { idleSeconds: 0, stopWhenTouched: false } }).desktop).toEqual({ ...DEFAULT_DESKTOP, idleSeconds: 0, stopWhenTouched: false });
  });

  it("refuses what it cannot act on", () => {
    expect(() => parseConfig({ desktop: { waitSeconds: -1 } })).toThrow("config.desktop.waitSeconds must be a number of seconds, 0 to 600");
    expect(() => parseConfig({ desktop: { idleSeconds: "soon" } })).toThrow("config.desktop.idleSeconds must be a number of seconds, 0 to 600");
    expect(() => parseConfig({ desktop: { whenBusy: "grab" } })).toThrow("config.desktop.whenBusy must be one of refuse, proceed, post");
    expect(() => parseConfig({ desktop: { stopWhenTouched: "yes" } })).toThrow("config.desktop.stopWhenTouched must be true or false");
    expect(() => parseConfig({ desktop: [] })).toThrow("config.desktop must be an object");
  });

  it("is a section of the settings form, each field declared", () => {
    const section = CONFIG_SECTIONS.find((s) => s.key === "desktop")!;
    expect(Object.keys((section.schema as { properties: Record<string, unknown> }).properties)).toEqual(["idleSeconds", "waitSeconds", "whenBusy", "stopWhenTouched"]);
    expect((section.schema as { properties: { whenBusy: { enum: string[] } } }).properties.whenBusy.enum).toEqual(["refuse", "proceed", "post"]);
  });
});
