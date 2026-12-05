/**
 * A phone and its machines on one tailnet, finding each other with no machine to ask first (decision 0022
 * §6, built 2026-12-04). The person's iPhone and PC were on one tailnet, both online, and neither listed
 * the other: the phone could only find a machine on its Wi-Fi, and the PC listed the phone as a device
 * where JaiRA is not running.
 *
 * Real engines in one process on a loopback stand-in for the tailnet (as `autoPair.test.ts`), and a phone:
 * its Tailscale built in stood in for by a loopback "node" — its devices, its proxy, and what it answers on
 * its tailnet address (`/.well-known/jaira`, and `/engine` for a machine asking back about an auto pair),
 * as `packages/tailnet/mobile/phone.go` answers them. The phone's side is the app's own
 * (`client/bridges/tailnetMachines.ts`).
 */
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { askOnce } from "@jaira/service/engineClient";
import { claimEngine, type EngineHost } from "@jaira/service/engineHost";
import { listenNetwork, type NetworkListener } from "@jaira/service/engineNet";
import { Fleet } from "@jaira/service/fleet";
import { updateMachineIdentity } from "@jaira/service/machine";
import { loopbackTailnet, type TailnetPeer, type TailnetPort } from "@jaira/service/tailnet";
import { acceptWebSocket } from "@jaira/service/wsServer";
import type { Tailnet, TailnetState } from "../../client/bridges/nearby";
import { askForCode, autoPairWith, goneFromTailnet, lookAtTailnet, pairByCode, pairPressed, phoneWellKnown, type PhoneSide, type TailnetMachine } from "../../client/bridges/tailnetMachines";
import { PHONE_PAIRS_ITSELF, machineRowsOf } from "../src/renderer/machinesModel";

interface Machine {
  base: string;
  host: EngineHost;
  net: NetworkListener;
  fleet: Fleet;
  account: string;
}

interface Phone {
  side: PhoneSide;
  server: Server;
  port: number;
  account: string;
  /** What it answers at /.well-known/jaira, once announced. */
  announced?: string;
  /** Auto pairs it asked for, by machine: the nonce. */
  expecting: Map<string, string>;
}

const machines: Machine[] = [];
const phones: Phone[] = [];

afterEach(async () => {
  for (const m of machines.splice(0)) {
    m.fleet.close();
    await m.net.close();
    await m.host.close();
    rmSync(m.base, { recursive: true, force: true });
  }
  for (const p of phones.splice(0)) await new Promise<void>((r) => p.server.close(() => r()));
});

const address = (m: Machine): string => `http://127.0.0.1:${m.net.port}`;

/** The tailnet as a machine sees it: the other machines and the phones, each signed in as its own account. */
function devicesSeenBy(self: () => Machine | undefined): TailnetPeer[] {
  return [
    ...machines
      .filter((m) => m !== self())
      .map((m) => ({ id: address(m), name: `n-${m.fleet.identity().label}`, dnsName: `127.0.0.1:${m.net.port}`, os: "linux", online: true, ips: ["127.0.0.1"], user: m.account, addresses: [address(m)] })),
    ...phones.map((p) => ({ id: `phone:${p.port}`, name: "jaira-an-iphone", dnsName: `127.0.0.1:${p.port}`, os: "iOS", online: true, ips: ["127.0.0.1"], user: p.account, addresses: [`http://127.0.0.1:${p.port}`] })),
  ];
}

async function machine(label: string, account = "you@example.com"): Promise<Machine> {
  const base = mkdtempSync(join(tmpdir(), `jaira-phonetn-${label}-`));
  updateMachineIdentity(base, { label });
  let me: Machine | undefined;
  const loopback = loopbackTailnet(() => devicesSeenBy(() => me));
  const tailnet: TailnetPort = { ...loopback, start: (port, hear) => loopback.start(port, (event) => hear(event.kind === "running" ? { ...event, user: account } : event)) };
  const fleet = new Fleet({ baseDir: base, version: "0.2.0", tailnet, announce: false, retryMs: 50, rescanMs: 100 });
  const host = (await claimEngine({
    baseDir: base,
    kind: "desktop",
    version: "0.2.0",
    handlers: {},
    authorizeNetwork: (token) => fleet.authorize(token),
    preAuth: (frame, transport) => fleet.preAuth(frame, transport),
    connect: (client) => ({ handlers: client.machine !== undefined ? fleet.handlersFor(client.machine) : {} }),
  }))!;
  const net = await listenNetwork({ host, identity: () => fleet.identity(), autoPair: () => fleet.allowsAutoPair(), version: "0.2.0", port: 0 });
  me = { base, host, net, fleet, account };
  machines.push(me);
  await fleet.attach(host, net.port);
  await fleet.signIn();
  return me;
}

/**
 * A phone on the loopback tailnet: its node lists the machines and dials them by their loopback port, and
 * its "tailnet address" answers as phone.go does.
 */
async function phone(account = "you@example.com", id = "d-phone0000000001"): Promise<Phone> {
  const expecting = new Map<string, string>();
  const me: Partial<Phone> = { account, expecting };
  const server = createServer((request, response) => {
    if (request.url === "/.well-known/jaira" && me.announced !== undefined) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(me.announced);
      return;
    }
    response.writeHead(404);
    response.end();
  });
  server.on("upgrade", (request, socket, head) => {
    const conn = request.url === "/engine" ? acceptWebSocket(request, socket, head) : undefined;
    if (conn === undefined) return void socket.destroy();
    conn.onMessage((text) => {
      const frame = JSON.parse(text) as { t?: string; nonce?: string; machine?: { id?: string } };
      const nonce = frame.machine?.id !== undefined ? expecting.get(frame.machine.id) : undefined;
      if (frame.t === "pair-auto-check" && nonce !== undefined && nonce === frame.nonce) {
        expecting.delete(frame.machine!.id!);
        conn.send(JSON.stringify({ t: "ok", id }));
      } else conn.send(JSON.stringify({ t: "refused", reason: "this phone did not ask to auto pair with that machine" }));
      conn.close(1000);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  const state: TailnetState = { state: "running", dnsName: `127.0.0.1:${port}` };
  const tailnet: Tailnet = {
    start: async () => undefined,
    state: () => state,
    onState: () => () => undefined,
    // The node dials a device over the tailnet; here, a machine's loopback port. Nothing serves HTTPS.
    async proxy(target) {
      const at = /^http:\/\/127\.0\.0\.1:(\d+)$/.exec(target);
      if (at === null) throw new Error(`the tailnet did not reach ${target}`);
      return Number(at[1]);
    },
    logout: async () => undefined,
    devices: async () => ({
      self: { dnsName: `127.0.0.1:${port}`, user: account },
      devices: machines.map((m) => ({ id: address(m), name: `n-${m.fleet.identity().label}`, dnsName: `127.0.0.1:${m.net.port}`, os: "linux", online: true, user: m.account })),
    }),
    async announce(wellKnown) {
      me.announced = JSON.stringify(wellKnown);
    },
    expectAutoCheck: (machineId, nonce) => void expecting.set(machineId, nonce),
  };
  let n = 0;
  const side: PhoneSide = { tailnet, device: { id, label: "Ofer's iPhone", kind: "phone" }, os: "ios", random: (count) => new Uint8Array(count).map(() => (n += 7) & 0xff) };
  Object.assign(me, { side, server, port });
  phones.push(me as Phone);
  await tailnet.announce(phoneWellKnown(side.device, "0.2.0", "ios"));
  return me as Phone;
}

/** Where the phone's look found `m`. */
async function found(p: Phone, m: Machine): Promise<TailnetMachine> {
  const look = await lookAtTailnet(p.side.tailnet, { places: (d) => [`https://${d.dnsName}`, `http://${d.dnsName}`] });
  const hit = look.machines.find((x) => x.id === m.fleet.identity().id);
  if (hit === undefined) throw new Error(`the phone did not find ${m.fleet.identity().label}`);
  return hit;
}

const phonesOf = (m: Machine): string[] => m.fleet.view().devices.map((d) => d.label);

describe("a phone and its machines on one tailnet", () => {
  it("each lists the other: the phone finds JaiRA on the machine, and the machine lists the phone as a JaiRA phone", async () => {
    const desk = await machine("desktop-jlotc3r");
    desk.fleet.setAutoPair(true);
    const p = await phone();
    const look = await lookAtTailnet(p.side.tailnet);
    expect(look.machines).toEqual([expect.objectContaining({ id: desk.fleet.identity().id, label: "desktop-jlotc3r", autoPair: true, sameAccount: true, address: address(desk) })]);
    // The machine asks the phone's address, as it asks every device, and the phone answers as a phone.
    await expect.poll(() => desk.fleet.view().tailnetDevices.find((d) => d.id === `phone:${p.port}`)?.jaira, { timeout: 5000 }).toMatchObject({ kind: "phone", label: "Ofer's iPhone", os: "ios" });
    const row = machineRowsOf(desk.fleet.view()).find((r) => r.key === `phone:${p.port}`);
    // Paired from the phone: the machine offers no Pair, and says where.
    expect(row).toMatchObject({ name: "Ofer's iPhone", kind: "iOS phone", sub: PHONE_PAIRS_ITSELF });
    expect(row?.action).toBeUndefined();
    await expect(desk.fleet.pairAsk(`phone:${p.port}`)).rejects.toThrow(/pair it from the phone/);
  });

  it("pairs with no code with a machine of its account that allows auto pair, checked back at the phone's address", async () => {
    const desk = await machine("desktop-jlotc3r");
    desk.fleet.setAutoPair(true);
    const p = await phone();
    const done = await pairPressed(p.side, await found(p, desk), (await p.side.tailnet.devices()).self);
    expect("paired" in done).toBe(true);
    const pairing = (done as { paired: { token: string; url: string; tailnet?: true; machine: { label: string } } }).paired;
    expect(pairing).toMatchObject({ url: `ws://127.0.0.1:${desk.net.port}/engine`, tailnet: true, machine: { label: "desktop-jlotc3r" } });
    expect(phonesOf(desk)).toEqual(["Ofer's iPhone"]);
    // The token is the phone's: the machine takes its hello.
    expect(desk.fleet.authorize(pairing.token)).toBeDefined();
    // And the paired phone's row says so.
    await expect.poll(() => machineRowsOf(desk.fleet.view()).find((r) => r.key === `phone:${p.port}`)?.action, { timeout: 5000 }).toMatchObject({ kind: "unpair" });
  });

  it("is asked for a code by a machine that does not allow auto pair, or is another account's, and pairs by it", async () => {
    const desk = await machine("desk");
    const studio = await machine("studio", "someone@else.com");
    studio.fleet.setAutoPair(true);
    const p = await phone();
    const self = (await p.side.tailnet.devices()).self;
    for (const m of [desk, studio]) {
      const target = await found(p, m);
      expect(target.sameAccount).toBe(m === desk);
      const done = await pairPressed(p.side, target, self);
      expect("asked" in done).toBe(true);
      const code = m.fleet.view().asked;
      expect(code?.by).toMatchObject({ label: "Ofer's iPhone", kind: "phone", os: "ios" });
      await expect(pairByCode(p.side, target, "WRONG · CODE · XXXX")).rejects.toThrow(/not the code/);
      const pairing = await pairByCode(p.side, target, code!.code);
      expect(pairing.machine.label).toBe(m.fleet.identity().label);
      expect(phonesOf(m)).toEqual(["Ofer's iPhone"]);
    }
  });

  it("refuses an auto pair the phone at that address did not ask for", async () => {
    const desk = await machine("desk");
    desk.fleet.setAutoPair(true);
    const p = await phone();
    // Something claiming the phone's address and id, with a nonce the phone never gave out.
    const answer = await askOnce({ url: `ws://127.0.0.1:${desk.net.port}/engine` }, { t: "pair-auto", device: p.side.device, address: `http://127.0.0.1:${p.port}`, nonce: "not-the-phones" }, 10_000);
    expect(answer).toMatchObject({ t: "refused", reason: expect.stringMatching(/did not confirm it asked/) });
    // An address that is no device on the tailnet.
    const nowhere = await askOnce({ url: `ws://127.0.0.1:${desk.net.port}/engine` }, { t: "pair-auto", device: p.side.device, address: "http://127.0.0.1:9", nonce: "n" }, 15_000);
    expect(nowhere).toMatchObject({ t: "refused", reason: expect.stringMatching(/not a device on/) });
    expect(phonesOf(desk)).toEqual([]);
  });

  it("does not auto pair a phone unpaired by hand on the machine again: it asks for a code, which takes it off the list", async () => {
    const desk = await machine("desk");
    desk.fleet.setAutoPair(true);
    const p = await phone();
    const target = await found(p, desk);
    const self = (await p.side.tailnet.devices()).self;
    await autoPairWith(p.side, target, self);
    await desk.fleet.forget(p.side.device.id);
    expect(phonesOf(desk)).toEqual([]);
    await expect(autoPairWith(p.side, target, self)).rejects.toThrow(/was unpaired from desk/);
    const done = await pairPressed(p.side, target, self);
    expect(done).toMatchObject({ asked: expect.any(Number), why: expect.stringMatching(/unpaired/) });
    await pairByCode(p.side, target, desk.fleet.view().asked!.code);
    expect(phonesOf(desk)).toEqual(["Ofer's iPhone"]);
    // Paired again by a code: no longer declined.
    await desk.fleet.forget(p.side.device.id);
    await pairByCode(p.side, target, (await askForCode(p.side, target), desk.fleet.view().asked!.code));
    expect(phonesOf(desk)).toEqual(["Ofer's iPhone"]);
  });

  it("says a paired machine is gone when nothing on the tailnet has its name any more", async () => {
    const desk = await machine("desk");
    const p = await phone();
    const look = await lookAtTailnet(p.side.tailnet);
    const old = { address: "http://jaira-desktop-vuvo7fl.tail0b4faa.ts.net", url: "ws://jaira-desktop-vuvo7fl.tail0b4faa.ts.net/engine", token: "t", machine: { id: "old-id", label: "desktop-vuvo7fl" }, tailnet: true as const };
    expect(goneFromTailnet(old, look)).toBe(true);
    expect(goneFromTailnet(old, { ...look, names: [...look.names, "jaira-desktop-vuvo7fl.tail0b4faa.ts.net"] })).toBe(false);
    expect(goneFromTailnet({ ...old, machine: { id: desk.fleet.identity().id, label: "desk" } }, look)).toBe(false);
    expect(goneFromTailnet({ ...old, tailnet: undefined } as never, look)).toBe(false);
    expect(goneFromTailnet(old, undefined)).toBe(false);
  });
});
