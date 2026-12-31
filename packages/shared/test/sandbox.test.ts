import { describe, expect, it } from "vitest";
import { SANDBOX_LIMITS, parseSandbox, sandboxOf } from "../src/sandbox";

describe("the sandbox setting", () => {
  it("is off until it is turned on, with every limit on", () => {
    expect(sandboxOf(undefined)).toEqual({ provider: "off", limits: { reading: true, writing: true, sites: true, localhost: true, clipboard: true } });
    expect(sandboxOf({ sandbox: parseSandbox({ provider: "mxc", limits: { sites: false } }) })).toMatchObject({ provider: "mxc", limits: { reading: true, sites: false } });
    expect(Object.keys(sandboxOf(undefined).limits)).toEqual([...SANDBOX_LIMITS]);
  });

  it("refuses what it does not know, rather than leave a limit thought on", () => {
    for (const wrong of [{ provider: "srt" }, { limits: { reeding: false } }, { limits: { reading: "no" } }, { limit: {} }, [], null]) expect(() => parseSandbox(wrong)).toThrow(/config\.sandbox/);
  });
});
