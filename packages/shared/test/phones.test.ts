import { describe, expect, it } from "vitest";
import { androidKey, machineOfCall, phoneInputOf, phoneNameOf, TOOL_SPEC_BY_NAME, type MachineDirectory } from "../src/index";

const self = { id: "desk-id", name: "desk", here: true as const, folders: { "~": "C:/Users/me" } };
const mac = { id: "mac-id", name: "mac", os: "macos" };
const machines: MachineDirectory = { self, all: () => [self, mac, { id: "old-id", name: "old", away: "old is offline" }] };
const of = (tool: string, input: unknown) => machineOfCall(TOOL_SPEC_BY_NAME.get(tool), input, machines);

describe("a phone's address (decision 0039)", () => {
  it("names a phone on this machine and on another, for the tools that act on one", () => {
    expect(of("screenshot", { machine: "jaira-machine://pixel-9.localhost", text: true })).toMatchObject({ point: { machine: { id: "desk-id" }, device: "pixel-9" }, input: { text: true } });
    // Its folders need not be known: a phone has none of them.
    expect(of("control_input", { machine: "Pixel-9.mac", steps: [] })).toMatchObject({ point: { machine: { id: "mac-id" }, device: "pixel-9" } });
    expect(of("screenshot", { machine: "jaira-machine://pixel-9.old" })).toEqual({ refused: "old is offline" });
  });
  it("refuses a computer's tools there before anyone is asked", () => {
    for (const tool of ["power", "write_settings", "read_clipboard", "stop_process"]) expect(of(tool, { machine: "jaira-machine://pixel-9.localhost" })).toMatchObject({ refused: expect.stringMatching(new RegExp(`^${tool} does not act on a phone, and 'pixel-9' is one on this machine`)) });
    expect(of("shell", { command: "ls", cwd: "jaira-machine://pixel-9.mac/sdcard" })).toMatchObject({ refused: expect.stringContaining("shell does not act on a phone") });
  });
  it("is the phone's name, as an address can hold it", () => {
    expect(phoneNameOf("Pixel 9 Pro (work)")).toBe("pixel-9-pro-work");
    expect(phoneNameOf("—")).toBe("phone");
  });
});

describe("what goes to a phone", () => {
  it("reads keys by the names people and pages use", () => {
    expect(androidKey("enter")).toEqual({ code: 66, meta: 0 });
    expect(androidKey("ctrl+a")).toEqual({ code: 29, meta: 0x3000 });
    expect(androidKey("Ctrl+Shift+ArrowLeft")).toEqual({ code: 21, meta: 0x3041 });
    expect(androidKey("PageDown")).toEqual({ code: 93, meta: 0 });
    expect(androidKey("home")).toEqual({ code: 3, meta: 0 });
    expect(androidKey("f12")).toEqual({ code: 142, meta: 0 });
    for (const none of ["", "blah", "hyper+a", "ctrl+"]) expect(androidKey(none)).toBeUndefined();
  });
  it("takes a page's messages only as they should be", () => {
    expect(phoneInputOf({ type: "touch", action: "down", x: 0.5, y: 1, id: 0, more: 1 })).toEqual({ type: "touch", action: "down", x: 0.5, y: 1, id: 0 });
    for (const bad of [null, 1, {}, { type: "touch", action: "down", x: 2, y: 0, id: 0 }, { type: "touch", action: "tap", x: 0, y: 0, id: 0 }, { type: "touch", action: "up", x: 0, y: 0, id: 99 }, { type: "touch", action: "up", x: NaN, y: 0, id: 0 }, { type: "key", keys: "blah" }, { type: "text", text: "" }, { type: "text", text: "x".repeat(5001) }, { type: "scroll", x: 0, y: 0, dx: Infinity, dy: 0 }]) expect(phoneInputOf(bad)).toBeUndefined();
  });
});
