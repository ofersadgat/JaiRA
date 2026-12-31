/** Phones shown over the engine's own listener (decision 0039), and a paired machine's phone through this one's. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AndroidPhones, PhoneFrame, PhoneSession } from "@jaira/runtime";
import { AppService, hostEngine, loopbackTailnet, type HostedEngine } from "@jaira/service";
import { follow } from "@jaira/service/phoneHub";
import { PHONE_FRAME_HEAD, type PhoneInput, type PhoneStream } from "@jaira/shared";
import { codecOf, inputOfKey } from "../src/renderer/phoneScreen";
import { pairMachines } from "./pairMachines";

type Heard = Parameters<Parameters<PhoneSession["listen"]>[0]>[0];

class FakePhone {
  sent: PhoneInput[] = [];
  refreshed = 0;
  held = 0;
  acted: string[] = [];
  /** Each time its phones were read: whether that may start `adb`. */
  asked: boolean[] = [];
  private readonly listeners = new Set<(event: Heard) => void>();
  private readonly enders = new Set<(why: string) => void>();
  readonly session: PhoneSession = {
    size: () => ({ width: 576, height: 1280 }),
    send: (input) => void this.sent.push(input),
    refresh: () => void (this.refreshed += 1),
    listen: (each) => (this.listeners.add(each), () => void this.listeners.delete(each)),
    onEnd: (each) => void this.enders.add(each),
    ended: false,
    close: () => undefined,
  };
  readonly phones = {
    missing: () => undefined,
    list: async (start = true) => (this.asked.push(start), [{ name: "pixel-9", title: "Pixel 9", kind: "phone", state: "ready", serial: "secret-serial" }]),
    known: () => [{ name: "pixel-9", title: "Pixel 9", kind: "phone", state: "ready" }],
    find: async (name: string) => {
      if (name !== "pixel-9") throw new Error(`no phone here is called '${name}'`);
      return {};
    },
    hold: async () => ((this.held += 1), { session: this.session, release: () => void (this.held -= 1) }),
    start: async (name: string) => void this.acted.push(`start ${name}`),
    stop: async (name: string) => void this.acted.push(`stop ${name}`),
    close: () => undefined,
  } as unknown as AndroidPhones;
  frame(frame: Partial<PhoneFrame> = {}): void {
    for (const each of [...this.listeners]) each({ type: "frame", frame: { key: true, at: 1234, data: Buffer.from([1, 2, 3]), ...frame } });
  }
  end(why: string): void {
    for (const each of this.enders) each(why);
  }
}

const made: Array<{ hosted: HostedEngine; base: string }> = [];
const pages: WebSocket[] = [];
afterEach(async () => {
  for (const page of pages.splice(0)) page.close();
  for (const { hosted } of made) await hosted.close();
  for (const { base } of made.splice(0)) rmSync(base, { recursive: true, force: true });
});

async function machine(label: string, phone = new FakePhone()) {
  const base = mkdtempSync(join(tmpdir(), "jaira-ph-"));
  const service = new AppService({ baseDir: base, version: "0.2.0", tailnet: loopbackTailnet(), announce: false, watchWorkflows: false, phones: phone.phones });
  const hosted = (await hostEngine({ baseDir: base, kind: "desktop", version: "0.2.0", service, network: { port: 0 } }))!;
  service.fleet.rename(label);
  await service.fleet.signIn();
  made.push({ hosted, base });
  return { service, hosted, phone };
}

async function watching(stream: PhoneStream) {
  const heard: unknown[] = [];
  const page = new WebSocket(`ws://127.0.0.1:${stream.port}${stream.path}`);
  pages.push(page);
  page.binaryType = "arraybuffer";
  page.onmessage = ({ data }) => void heard.push(typeof data === "string" ? JSON.parse(data) : Buffer.from(data as ArrayBuffer));
  const opened = await new Promise<boolean>((resolve) => {
    page.onopen = () => resolve(true);
    page.onerror = () => resolve(false);
  });
  return { page, heard, opened, tell: (value: unknown) => page.send(JSON.stringify(value)), pictures: () => heard.filter((each): each is Buffer => Buffer.isBuffer(each)) };
}
const DOWN = { type: "touch", action: "down", id: 0, x: 0.5, y: 0.5 };

describe("a phone shown here", { timeout: 30_000 }, () => {
  it("sends its picture to who holds a grant, takes their touches, and stops when they leave", async () => {
    const { service, phone } = await machine("desk");
    const view = await watching(await service.phones.watch({ phone: "pixel-9" }));
    await expect.poll(() => view.heard).toEqual([{ type: "size", width: 576, height: 1280 }]);
    expect(phone.refreshed).toBe(1);
    phone.frame({ key: false });
    phone.frame();
    await expect.poll(() => view.pictures().length).toBe(1);
    const [picture] = view.pictures();
    expect([picture![0], picture!.readDoubleBE(1), [...picture!.subarray(PHONE_FRAME_HEAD)]]).toEqual([1, 1234, [1, 2, 3]]);
    view.tell(DOWN);
    view.page.send("not json");
    view.tell({ type: "touch", action: "down", id: 0, x: 7, y: 0 });
    view.tell({ type: "text", text: "hi" });
    await expect.poll(() => phone.sent).toEqual([DOWN, { type: "text", text: "hi" }]);
    phone.end("the phone was disconnected");
    await expect.poll(() => view.heard.at(-1)).toEqual({ type: "ended", why: "the phone was disconnected" });
    await expect.poll(() => phone.held).toBe(0);
  });

  it("is known of on another machine without starting anything there", async () => {
    const desk = await machine("desk");
    const mac = await machine("mac-mini");
    await pairMachines(desk.service.fleet, mac.service.fleet);
    const id = mac.service.fleet.identity().id;
    await expect.poll(() => desk.service.phones.known(id)).toEqual([{ name: "pixel-9", title: "Pixel 9" }]);
    expect(mac.phone.asked).toEqual([false]);
  });

  it("takes nothing from who only looks, and shows nothing without a grant", async () => {
    const { service, phone } = await machine("desk");
    const stream = await service.phones.watch({ phone: "pixel-9", look: true });
    const view = await watching(stream);
    view.tell(DOWN);
    phone.frame();
    await expect.poll(() => view.pictures().length).toBe(1);
    expect(phone.sent).toEqual([]);
    expect((await watching({ port: stream.port, path: `/phone/${"0".repeat(32)}/stream` })).opened).toBe(false);
    await expect(service.phones.watch({ phone: "nope" })).rejects.toThrow("no phone here is called 'nope'");
  });

  it("is another machine's too, by that machine's own grant, and nobody is told its serial", async () => {
    const desk = await machine("desk");
    const mac = await machine("mac-mini");
    await pairMachines(desk.service.fleet, mac.service.fleet);
    const id = mac.service.fleet.identity().id;
    await expect.poll(async () => (await desk.service.phones.list()).map((each) => [each.machine, each.label, each.phones.length, each.why])).toEqual([[undefined, "desk", 1, undefined], [id, "mac-mini", 1, undefined]]);
    expect(JSON.stringify(await desk.service.phones.list())).not.toContain("secret-serial");
    expect(mac.phone.asked).not.toContain(false);
    const view = await watching(await desk.service.phones.watch({ machine: id, phone: "pixel-9" }));
    await expect.poll(() => view.heard.length).toBe(1);
    mac.phone.frame({ data: Buffer.alloc(100_000, 7) });
    await expect.poll(() => view.pictures()[0]?.length).toBe(100_000 + PHONE_FRAME_HEAD);
    view.tell(DOWN);
    await expect.poll(() => mac.phone.sent).toEqual([DOWN]);
    expect(desk.phone.sent).toEqual([]);
    const only = await watching(await desk.service.phones.watch({ machine: id, phone: "pixel-9", look: true }));
    await expect.poll(() => only.heard.length).toBe(1);
    only.tell(DOWN);
    await desk.service.phones.act({ machine: id, phone: "pixel-9", act: "home" });
    await desk.service.phones.act({ machine: id, phone: "pixel-9", act: "start" });
    expect(mac.phone.sent).toEqual([DOWN, { type: "key", keys: "home" }]);
    expect(mac.phone.acted).toEqual(["start pixel-9"]);
    view.page.close();
    only.page.close();
    await expect.poll(() => mac.phone.held).toBe(0);
  });
});

describe("a viewer that falls behind", () => {
  it("is sent nothing more until a picture that stands on its own", () => {
    const phone = new FakePhone();
    const sent: number[] = [];
    const page = { buffered: 0, send: () => undefined, sendBytes: (_head: Buffer, data: Buffer) => void sent.push(data[0]!) };
    const off = follow(phone.session, page);
    const frame = (n: number, key = false): void => phone.frame({ key, data: Buffer.from([n]) });
    frame(1);
    frame(2, true);
    frame(3);
    page.buffered = 5_000_000;
    frame(4);
    frame(5, true);
    page.buffered = 0;
    frame(6);
    frame(7, true);
    frame(8);
    off();
    frame(9);
    expect(sent).toEqual([2, 3, 7, 8]);
  });
});

describe("the page's side", () => {
  const key = (name: string, held: object = {}) => inputOfKey({ key: name, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...held });
  it("types what is typed, presses what is pressed, and leaves Tab and a paste to the window", () => {
    expect(key("é")).toEqual({ type: "text", text: "é" });
    expect(key("A", { shiftKey: true })).toEqual({ type: "text", text: "A" });
    expect(key("a", { ctrlKey: true })).toEqual({ type: "key", keys: "ctrl+a" });
    expect(key("@", { ctrlKey: true, altKey: true, getModifierState: (k: string) => k === "AltGraph" })).toEqual({ type: "text", text: "@" });
    expect(key("Home")).toEqual({ type: "key", keys: "linestart" });
    expect(key("ArrowLeft", { shiftKey: true })).toEqual({ type: "key", keys: "shift+ArrowLeft" });
    for (const none of [key("Tab"), key("v", { ctrlKey: true }), key("Shift", { shiftKey: true }), key("Dead"), key("Process")]) expect(none).toBeUndefined();
  });
  it("names the decoder from the stream's own settings", () => {
    expect(codecOf(Uint8Array.from([0, 0, 0, 1, 0x67, 0x42, 0xc0, 0x2a, 1]))).toBe("avc1.42c02a");
    expect(codecOf(Uint8Array.from([0, 0, 0, 1, 0x65, 1, 2, 3]))).toBeUndefined();
  });
});
