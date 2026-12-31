/** Phones (decision 0039) without one: what Android's tools say, read; what goes to it, written; and which phone is which. */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TOOL_IMAGES } from "@declarative-ai/json";
import type { Tool } from "@declarative-ai/exec";
import type { MachineDirectory } from "@jaira/shared";
import { shippedLayer } from "@jaira/testing";
import { AndroidPhones, createSystemTools, newRegistry, registerMachines, registerSystemTools, runForMachine, scrcpyServer, type PhoneSession } from "../src/index";
import { Adb, findAndroidSdk, madeEmulators, parseDevices, quoted } from "../src/phone/adb";
import { control, launcherFor, parseLaunchers, parseScreen, parseTasks } from "../src/phone/backend";
import { encodePng, readScreencap, scaled } from "../src/phone/picture";
import { controlMessages, ScrcpyReader } from "../src/phone/scrcpy";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "jaira-phone-"));
  dirs.push(dir);
  return dir;
};

describe("Android's tools", () => {
  it("are found where the environment says, and where Android Studio puts them", () => {
    const home = scratch();
    const exe = process.platform === "win32" ? ".exe" : "";
    expect(findAndroidSdk({}, home)).toBeUndefined();
    const sdk = join(home, "Android", "Sdk");
    mkdirSync(join(sdk, "platform-tools"), { recursive: true });
    writeFileSync(join(sdk, "platform-tools", `adb${exe}`), "");
    expect(findAndroidSdk({}, home)).toEqual({ adb: join(sdk, "platform-tools", `adb${exe}`), home: sdk });
    mkdirSync(join(sdk, "emulator"));
    writeFileSync(join(sdk, "emulator", `emulator${exe}`), "");
    expect(findAndroidSdk({ PATH: join(sdk, "platform-tools") }, scratch())?.emulator).toBe(join(sdk, "emulator", `emulator${exe}`));
  });
  it("say which emulators were made, and no other file beside them", () => {
    const dir = scratch();
    mkdirSync(join(dir, "p.avd"));
    writeFileSync(join(dir, "Pixel_9.ini"), `avd.ini.encoding=UTF-8\npath=${join(dir, "p.avd")}\n`);
    // As the emulator writes it again once it has run: with spaces.
    writeFileSync(join(dir, "p.avd", "config.ini"), "AvdId = Pixel_9\navd.ini.displayname = Pixel 9 API 36\n");
    writeFileSync(join(dir, "emu-update-last-check.ini"), "_version = 1\n");
    expect(madeEmulators({ ANDROID_AVD_HOME: dir })).toEqual([{ id: "Pixel_9", title: "Pixel 9 API 36" }]);
  });
  it("say what is connected", () => {
    const text = "List of devices attached\nemulator-5584          offline transport_id:2\nR5CT       device usb:1-2 product:p model:Pixel_9 device:tokay transport_id:7\n192.168.1.5:5555 unauthorized transport_id:9\n\n";
    expect(parseDevices(text)).toEqual([
      { serial: "emulator-5584", state: "offline", connection: "emulator-5584 2" },
      { serial: "R5CT", state: "device", model: "Pixel 9", connection: "R5CT 7" },
      { serial: "192.168.1.5:5555", state: "unauthorized", connection: "192.168.1.5:5555 9" },
    ]);
  });
  it("quotes one word for the phone's shell", () => expect(quoted("https://x/?a=1&b='$(rm)'")).toBe(`'https://x/?a=1&b='\\''$(rm)'\\'''`));
});

// --- the stream ------------------------------------------------------------------------------------------

const u32 = (n: number): Buffer => {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(n);
  return out;
};
const packet = (flags: bigint, data: Buffer): Buffer => {
  const head = Buffer.alloc(12);
  head.writeBigUInt64BE(flags, 0);
  head.writeUInt32BE(data.length, 8);
  return Buffer.concat([head, data]);
};
const STREAM = Buffer.concat([
  Buffer.alloc(65),
  u32(0x68323634),
  Buffer.concat([u32(0x80000000), u32(576), u32(1280)]),
  packet(1n << 62n, Buffer.from([0, 0, 0, 1, 0x67, 0x42, 0xc0, 0x2a])),
  packet((1n << 61n) | 1000n, Buffer.from([9, 9])),
  packet(2000n, Buffer.from([8])),
  Buffer.concat([u32(0x80000000), u32(1280), u32(576)]),
]);

describe("the stream", () => {
  it("is the same events however it is cut", () => {
    const whole = new ScrcpyReader().push(STREAM);
    expect(whole).toEqual([
      { type: "size", width: 576, height: 1280 },
      { type: "frame", frame: { key: true, at: 1000, data: Buffer.from([0, 0, 0, 1, 0x67, 0x42, 0xc0, 0x2a, 9, 9]) } },
      { type: "frame", frame: { key: false, at: 2000, data: Buffer.from([8]) } },
      { type: "size", width: 1280, height: 576 },
    ]);
    for (const size of [1, 7, 70]) {
      const reader = new ScrcpyReader();
      const events = [];
      for (let at = 0; at < STREAM.length; at += size) events.push(...reader.push(STREAM.subarray(at, at + size)));
      expect(events).toEqual(whole);
    }
  });
  it("refuses a picture it cannot show, and one that is no picture", () => {
    expect(() => new ScrcpyReader().push(Buffer.concat([Buffer.alloc(65), u32(0x68323635)]))).toThrow(/cannot show/);
    const reader = new ScrcpyReader();
    reader.push(STREAM.subarray(0, 81));
    expect(() => reader.push(packet(0n, Buffer.alloc(0)))).toThrow(/could not be read/);
  });
  it("ships the server it speaks to, unchanged", () => {
    shippedLayer();
    expect(createHash("sha256").update(readFileSync(scrcpyServer()!)).digest("hex")).toBe("84924bd564a1eb6089c872c7521f968058977f91f5ff02514a8c74aff3210f3a");
  });
});

describe("what is sent", () => {
  const size = { width: 500, height: 1000 };
  it("is a touch in the picture's own pixels, inside it", () => {
    const [down] = controlMessages({ type: "touch", action: "down", id: 3, x: 0.5, y: 1 }, size);
    expect([down!.length, down![0], down![1], down!.readBigUInt64BE(2), down!.readInt32BE(10), down!.readInt32BE(14), down!.readUInt16BE(18), down!.readUInt16BE(20), down!.readUInt16BE(22)]).toEqual([32, 2, 0, 3n, 250, 999, 500, 1000, 0xffff]);
    expect(controlMessages({ type: "touch", action: "up", id: 0, x: 0, y: 0 }, size)[0]!.readUInt16BE(22)).toBe(0);
  });
  it("is a key with what is held pressed round it", () => {
    const sent = controlMessages({ type: "key", keys: "ctrl+a" }, size).map((each) => [each[1], each.readInt32BE(2), each.readInt32BE(10)]);
    expect(sent).toEqual([[0, 113, 0x3000], [0, 29, 0x3000], [1, 29, 0x3000], [1, 113, 0]]);
  });
  it("is plain text typed, in parts the phone takes, and any other pasted", () => {
    const typed = controlMessages({ type: "text", text: "a".repeat(700) }, size);
    expect(typed.map((each) => [each[0], each.readUInt32BE(1)])).toEqual([[1, 300], [1, 300], [1, 100]]);
    const [pasted, ...none] = controlMessages({ type: "text", text: "é" }, size);
    expect([pasted![0], pasted![9], pasted!.readUInt32BE(10), pasted!.subarray(14).toString("utf8"), none.length]).toEqual([9, 1, 2, "é", 0]);
  });
});

// --- its screen -------------------------------------------------------------------------------------------

describe("the phone's screen", () => {
  it("is a PNG no longer than asked, its colours kept", () => {
    const raw = Buffer.alloc(16 + 4 * 8 * 4);
    raw.writeUInt32LE(4, 0);
    raw.writeUInt32LE(8, 4);
    raw.writeUInt32LE(1, 8);
    for (let p = 16; p < raw.length; p += 4) raw.set([200, 100, p < 16 + 64 ? 0 : 50, 255], p);
    const small = scaled(readScreencap(raw), 4);
    expect([small.width, small.height]).toEqual([2, 4]);
    const png = encodePng(small);
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    const rows = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
    expect([...rows.subarray(0, 7)]).toEqual([1, 200, 100, 0, 0, 0, 0]);
    expect([...rows.subarray(21, 28)]).toEqual([1, 200, 100, 50, 0, 0, 0]);
    expect(() => readScreencap(Buffer.from("error: no display"))).toThrow(/no picture/);
  });
  it("says what it shows, and never what a password is", () => {
    const xml = `<?xml version='1.0'?><hierarchy rotation="0"><node index="0" text="" class="android.widget.FrameLayout" content-desc="" password="false" bounds="[0,0][1080,2400]"><node text="Tom &amp; &#10003;" class="android.widget.TextView" content-desc="" password="false" bounds="[0,100][200,200]" /><node text="hunter2" class="android.widget.EditText" content-desc="" password="true" bounds="[0,300][200,400]" /><node text="" class="android.widget.ImageButton" content-desc="Send" password="false" bounds="[10,500][30,520]" /><node text="gone" class="a.B" content-desc="" password="false" bounds="[0,0][0,0]" /></node></hierarchy>UI hierchary dumped to: /dev/tty`;
    const said = parseScreen(xml);
    expect(said).toEqual([{ kind: "text", text: "Tom & ✓", x: 100, y: 150 }, { kind: "edit", text: "(password)", x: 100, y: 350 }, { kind: "button", text: "Send", x: 20, y: 510 }]);
    expect(JSON.stringify(said)).not.toContain("hunter2");
  });
  it("lists the apps that are open", () => {
    const text = "RootTask id=8 bounds=[0,0][1080,2400]\n  taskId=8: com.android.settings/com.android.settings.Home bounds=[0,0][1080,2400] userId=0 visible=true topActivity=X\n  taskId=4: unknown bounds=[0,0][1080,2400] userId=0 visible=false\n";
    expect(parseTasks(text)).toEqual([{ task: 8, app: "com.android.settings", activity: "com.android.settings.Home", visible: true, bounds: { x: 0, y: 0, width: 1080, height: 2400 } }]);
  });
  it("finds the app a name means, or says which it could be", () => {
    const apps = parseLaunchers("3 activities found:\n  Activity #0:\n    priority=0 match=0x1\n    com.android.settings/.Settings\n    com.acme.shop/.Main\n    com.acme.shop.debug/.Main\n");
    expect(apps).toHaveLength(3);
    expect(launcherFor("Settings", apps)).toBe("com.android.settings/.Settings");
    expect(launcherFor("com.acme.shop", apps)).toBe("com.acme.shop/.Main");
    expect(() => launcherFor("shop", apps)).toThrow("'shop' could be com.acme.shop, com.acme.shop.debug: name one");
    expect(() => launcherFor("mail", apps)).toThrow(/no app 'mail'/);
  });
});

// --- which phone is which, and the tools over one ----------------------------------------------------------

class FakeAdb extends Adb {
  asked: string[] = [];
  lines = "R5CT device model:Pixel_9 transport_id:1\nR5XX device model:Pixel_9 transport_id:2\nemulator-5554 device model:sdk transport_id:3\nLOCK unauthorized transport_id:4\n";
  constructor() {
    super({ adb: "adb", emulator: "emulator" });
  }
  override run(args: readonly string[], { serial }: { serial?: string } = {}): Promise<Buffer> {
    this.asked.push(`${serial ?? ""}:${args.join(" ")}`);
    const line = args.at(-1)!;
    if (args[0] === "devices") return Promise.resolve(Buffer.from(this.lines));
    if (args[0] === "emu") return Promise.resolve(Buffer.from("Pixel_9_API\r\nOK\r\n"));
    if (line.startsWith("getprop")) return Promise.resolve(Buffer.from(serial === "R5XX" ? "16\n\n" : "16\n1\n"));
    if (line.startsWith("screencap")) {
      const raw = Buffer.alloc(16 + 10 * 20 * 4);
      raw.writeUInt32LE(10, 0);
      raw.writeUInt32LE(20, 4);
      raw.writeUInt32LE(1, 8);
      return Promise.resolve(line.includes("head") ? raw.subarray(0, 8) : raw);
    }
    return Promise.resolve(Buffer.from(""));
  }
}

function fakeSession() {
  const sent: unknown[] = [];
  const enders: Array<(why: string) => void> = [];
  const session: PhoneSession = { size: () => ({ width: 5, height: 10 }), send: (input) => void sent.push(input), refresh: () => undefined, listen: () => () => undefined, onEnd: (each) => void enders.push(each), ended: false, close: () => enders.forEach((each) => each("closed")) };
  return { session, sent, enders };
}

function phonesOver(adb: FakeAdb, session = fakeSession()) {
  const startSession = vi.fn(async () => session.session);
  return { startSession, session, phones: new AndroidPhones({ sdk: () => adb.sdk, adb: () => adb, made: () => [{ id: "Pixel_9_API", title: "Test Pixel" }, { id: "Tab", title: "Tablet" }], server: () => "server", startSession }) };
}

describe("the phones of a machine", () => {
  it("each have a name of their own that stays theirs, and say why one cannot be shown", async () => {
    const { phones } = phonesOver(new FakeAdb());
    expect((await phones.list()).map(({ name, title, kind, state, why }) => [name, title, kind, state, why])).toEqual([
      ["pixel-9-r5ct", "Pixel 9", "phone", "ready", undefined],
      ["pixel-9-r5xx", "Pixel 9", "phone", "starting", undefined],
      ["test-pixel", "Test Pixel", "emulator", "ready", undefined],
      ["lock", "LOCK", "phone", "refusing", "allow USB debugging on its screen"],
      ["tablet", "Tablet", "emulator", "off", undefined],
    ]);
    await expect(phones.find("pixel-9-r5xx")).rejects.toThrow("Pixel 9 is still starting");
    await expect(phones.find("tablet")).rejects.toThrow("Tablet is not running: start it in the conversation's Phones tab");
    await expect(phones.find("lock")).rejects.toThrow("allow USB debugging on its screen");
    await expect(phones.find("iphone")).rejects.toThrow("no phone here is called 'iphone': there is pixel-9-r5ct");
  });
  it("are none, with why, where Android's tools are not", async () => {
    const phones = new AndroidPhones({ sdk: () => undefined });
    expect([await phones.list(), phones.missing()]).toEqual([[], expect.stringContaining("Android's tools are not installed here")]);
    await expect(phones.find("x")).rejects.toThrow(/not installed/);
  });
  it("are shown once however many look, and again after one ended", async () => {
    const { phones, startSession, session } = phonesOver(new FakeAdb());
    const [a, b] = await Promise.all([phones.hold("test-pixel"), phones.hold("test-pixel")]);
    expect([startSession.mock.calls.length, a.session === b.session]).toEqual([1, true]);
    session.enders.forEach((each) => each("the phone was disconnected"));
    await phones.hold("test-pixel");
    expect(startSession).toHaveBeenCalledTimes(2);
  });
  it("have only a real emulator stopped", async () => {
    const adb = new FakeAdb();
    const { phones } = phonesOver(adb);
    await expect(phones.stop("pixel-9-r5ct")).rejects.toThrow("only an emulator");
    await phones.stop("test-pixel");
    expect(adb.asked).toContain("emulator-5554:emu kill");
  });
});

describe("the System tools over a phone", () => {
  it("take its picture and put a click where the picture has it", async () => {
    const { phones, session } = phonesOver(new FakeAdb());
    const tools = createSystemTools({ backend: phones.backend("test-pixel") });
    const run = (name: string, input: object): Promise<Record<string, unknown>> => tools[name]!.run(input as never, undefined as never) as never;
    expect(await run("control_input", { steps: [{ action: "left_click", x: 5, y: 5 }] })).toMatchObject({ error: expect.stringContaining("take a screenshot first") });
    const shot = await run("screenshot", {});
    expect([shot["width"], shot["height"], (shot[TOOL_IMAGES] as unknown[]).length]).toEqual([10, 20, 1]);
    expect(await run("control_input", { steps: [{ action: "left_click", x: 5, y: 5 }, { action: "key", keys: "back" }] })).toEqual({ done: 2, cursor: { x: 5, y: 5 } });
    expect(session.sent).toEqual([{ type: "touch", action: "down", id: 0, x: 0.5, y: 0.25 }, { type: "touch", action: "up", id: 0, x: 0.5, y: 0.25 }, { type: "key", keys: "back" }]);
    expect(await run("open_app", { action: "open", target: "https://x.y/?a='b'" })).toEqual({ opened: true });
    expect(await run("read_system", { about: "disks" })).toEqual({ error: "a phone says only its summary: `about` is 'summary'" });
  });
  it("let go of the screen when they are stopped", async () => {
    const { session, sent } = fakeSession();
    const stop = new AbortController();
    const held = control(session, [{ action: "right_click", x: 1, y: 1 }], { width: 10, height: 20 }, { signal: stop.signal });
    stop.abort();
    await expect(held).rejects.toThrow("stopped");
    expect(sent.map((each) => (each as { action: string }).action)).toEqual(["down", "up"]);
  });

  it("are reached by an address, this machine's own phone too, and the agent is told of it", async () => {
    const { phones } = phonesOver(new FakeAdb());
    const self = { id: "desk-id", name: "desk", here: true as const, folders: { "~": "C:/Users/me" }, phones: [{ name: "test-pixel", title: "Test Pixel" }] };
    const machines: MachineDirectory = { self, all: () => [self] };
    const registry = newRegistry();
    registerSystemTools(registry, { backend: null });
    const kept: string[] = [];
    registerMachines(registry, { machines, task: "t", keep: (name) => (kept.push(name), { path: name }), run: (to, call, signal) => runForMachine(call, { baseDir: scratch(), from: to.id, ...(signal !== undefined ? { signal } : {}), phone: (name) => phones.backend(name) }) });
    const tool = (name: string): Tool => registry.tools.get(name)!;
    const described = (name: string): string => JSON.stringify(tool(name).inputSchema);
    expect(described("screenshot")).toContain("Phones: jaira-machine://test-pixel.localhost.");
    expect(described("power")).not.toContain("test-pixel");
    const shot = (await tool("screenshot").run({ machine: "jaira-machine://test-pixel.localhost" } as never, undefined as never)) as Record<string, unknown>;
    expect(shot).toMatchObject({ width: 10, height: 20, path: kept[0] });
    expect(kept[0]).toMatch(/^system\/screenshot-test-pixel-on-desk-.*\.png$/);
    // The next call lands where that picture was taken, and a phone that is not there says so.
    expect(await tool("control_input").run({ machine: "test-pixel.localhost", steps: [{ action: "left_click", x: 1, y: 1 }] } as never, undefined as never)).toMatchObject({ done: 1 });
    expect(await tool("screenshot").run({ machine: "jaira-machine://nope.localhost" } as never, undefined as never)).toMatchObject({ error: expect.stringContaining("no phone here is called 'nope'") });
    // The machine itself is still its own.
    expect(await tool("screenshot").run({} as never, undefined as never)).toMatchObject({ error: expect.stringContaining("built for Windows and macOS") });
  });
});
