import { engineUrlOf, machineFormOf, type ClientFrame, type HostFrame, type MachineForm, type PairingDevice } from "@jaira/shared/browser";
import type { SavedPairing } from "./pairingShape";
import type { Tailnet, TailnetDevice, TailnetDevices } from "./nearby";

/**
 * The phone on its tailnet with no machine to ask (decision 0022 §6, built 2026-12-04): the person's
 * iPhone and their PC were on one tailnet, both online, and neither listed the other.
 *
 * - **Looking.** The phone's own Tailscale lists the tailnet's devices (`Tailnet.devices`), and each
 *   online one is asked whether JaiRA runs there — its `/.well-known/jaira`, through the node's loopback
 *   proxy, in the places a machine asks (`Fleet.probe`): HTTPS on 443, 8443 and 10000, and HTTP on 80.
 * - **Pair.** A machine that allows auto pair, signed in to Tailscale as the account this phone is, pairs
 *   with no code: the phone sends `pair-auto` with its tailnet address and a nonce, and the machine asks
 *   it back there (`packages/tailnet/mobile/phone.go` answers). Otherwise — or when that is refused — the
 *   machine is asked to show a code (`pair-ask`), which the person types here (`pair` with it).
 * - **Said.** The phone answers at its own `/.well-known/jaira` as a phone (`Tailnet.announce`), so the
 *   machines list it as one, not as a device where JaiRA is not running.
 *
 * Nothing here is React Native's: it is driven by `Remote.tsx`, and tested in Node against real engines.
 */

/** A JaiRA machine found on the tailnet. */
export interface TailnetMachine {
  /** The tailnet device it runs on. */
  deviceId: string;
  dnsName: string;
  /** The machine's own id and name. */
  id: string;
  label: string;
  version: string;
  os?: "windows" | "mac" | "linux";
  form: MachineForm;
  /** It allows auto pair. */
  autoPair: boolean;
  /** Its device is signed in to Tailscale as the account this phone is. */
  sameAccount: boolean;
  /** The address that answered (`https://desk.tail4c2e.ts.net`): what pairing and the connection use. */
  address: string;
}

/** What one look at the tailnet found. */
export interface TailnetLook {
  /** This phone on the tailnet. */
  self: TailnetDevices["self"];
  machines: TailnetMachine[];
  /** Online devices where nothing answered as a JaiRA machine (other phones among them). */
  without: number;
  /** Every device's tailnet name, offline ones too. */
  names: string[];
  at: number;
}

/** How long one device has to answer `/.well-known/jaira`. */
const PROBE_MS = 4000;

/** Where Tailscale may serve a machine's JaiRA, as a machine asks (`Fleet.probe`). */
export function placesOf(dnsName: string): string[] {
  return [`https://${dnsName}`, `http://${dnsName}`, `https://${dnsName}:8443`, `https://${dnsName}:10000`];
}

/** The machine answering at `base`, through the phone's node, or nothing. */
async function machineAt(tailnet: Tailnet, base: string, fetchImpl: typeof fetch, timeoutMs: number): Promise<Omit<TailnetMachine, "deviceId" | "dnsName" | "sameAccount"> | undefined> {
  try {
    const port = await tailnet.proxy(base);
    const response = await withTimeout(fetchImpl(`http://127.0.0.1:${port}/.well-known/jaira`), timeoutMs);
    if (!response.ok) return undefined;
    const body = (await response.json()) as { jaira?: unknown; machineId?: unknown; label?: unknown; version?: unknown; os?: unknown; form?: unknown; autoPair?: unknown };
    if (body.jaira !== true || typeof body.machineId !== "string") return undefined;
    const os = body.os === "windows" || body.os === "mac" || body.os === "linux" ? body.os : undefined;
    return {
      id: body.machineId,
      label: String(body.label ?? body.machineId).slice(0, 80),
      version: String(body.version ?? "?"),
      ...(os !== undefined ? { os } : {}),
      form: machineFormOf(body.form),
      autoPair: body.autoPair === true,
      address: base,
    };
  } catch {
    return undefined;
  }
}

/** Look at the tailnet once: every online device asked whether a JaiRA machine runs there. */
export async function lookAtTailnet(tailnet: Tailnet, options: { fetch?: typeof fetch; timeoutMs?: number; places?: (device: TailnetDevice) => string[] } = {}): Promise<TailnetLook> {
  const fetchImpl = options.fetch ?? fetch;
  const { self, devices } = await tailnet.devices();
  const mine = self.user?.toLowerCase();
  const online = devices.filter((d) => d.online && d.dnsName !== self.dnsName);
  const found = await Promise.all(
    online.map(async (device) => {
      const answers = await Promise.all((options.places?.(device) ?? placesOf(device.dnsName)).map((base) => machineAt(tailnet, base, fetchImpl, options.timeoutMs ?? PROBE_MS)));
      const machine = answers.find((a) => a !== undefined);
      if (machine === undefined) return undefined;
      return { ...machine, deviceId: device.id, dnsName: device.dnsName, sameAccount: mine !== undefined && device.user?.toLowerCase() === mine };
    }),
  );
  const machines = found.filter((m): m is TailnetMachine => m !== undefined).sort((a, b) => a.label.localeCompare(b.label));
  return { self, machines, without: online.length - machines.length, names: devices.map((d) => d.dnsName.toLowerCase()), at: Date.now() };
}

/** What this phone says at `/.well-known/jaira` on its tailnet address. */
export function phoneWellKnown(device: PairingDevice, version: string, os: "ios" | "android" | undefined): { jaira: true; version: string; os?: "ios" | "android"; device: { id: string; label: string; kind: "phone" } } {
  return { jaira: true, version, ...(os !== undefined ? { os } : {}), device: { id: device.id, label: device.label, kind: "phone" } };
}

/** One frame to the engine at `url` before any hello, and its one answer. */
export function frameOnce(url: string, frame: ClientFrame, timeoutMs = 15_000, Socket: typeof WebSocket = WebSocket): Promise<HostFrame> {
  return new Promise((resolve, reject) => {
    let socket: WebSocket;
    try {
      socket = new Socket(url);
    } catch (e) {
      reject(new Error((e as Error).message));
      return;
    }
    let settled = false;
    const settle = (work: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      work();
      try {
        socket.close();
      } catch {
        // Already closing.
      }
    };
    const timer = setTimeout(() => settle(() => reject(new Error("no answer"))), timeoutMs);
    socket.onopen = () => socket.send(JSON.stringify(frame));
    socket.onmessage = (event) => {
      try {
        const answer = JSON.parse(String(event.data)) as HostFrame;
        settle(() => resolve(answer));
      } catch {
        settle(() => reject(new Error("that is not a JaiRA machine")));
      }
    };
    socket.onerror = () => settle(() => reject(new Error("nothing answered")));
    socket.onclose = () => settle(() => reject(new Error("it closed the connection")));
  });
}

/** What a pairing needs of the phone. */
export interface PhoneSide {
  tailnet: Tailnet;
  device: PairingDevice;
  os?: "ios" | "android";
  random: (count: number) => Uint8Array;
  /** Tests: the WebSocket to use. */
  Socket?: typeof WebSocket;
}

/** The engine at a machine's address, through the phone's node. */
async function engineThrough(tailnet: Tailnet, machine: TailnetMachine): Promise<string> {
  return `ws://127.0.0.1:${await tailnet.proxy(machine.address)}/engine`;
}

/** A pairing as the phone keeps it: reached through its Tailscale built in. */
function kept(machine: TailnetMachine, answer: HostFrame): SavedPairing {
  if (answer.t !== "paired") throw new Error(answer.t === "refused" ? answer.reason : `${machine.label} did not pair`);
  if (answer.machine.id !== machine.id) throw new Error(`another machine than ${machine.label} answered`);
  return { address: machine.address, url: engineUrlOf(machine.address), token: answer.token, machine: { id: machine.id, label: answer.machine.label }, tailnet: true };
}

const hex = (bytes: Uint8Array): string => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

/**
 * Auto pair with a machine: no code. The machine asks this phone back at `self` (its tailnet name) about
 * `nonce`, which the phone's node confirms only for this machine, for a minute.
 */
export async function autoPairWith(phone: PhoneSide, machine: TailnetMachine, self: TailnetDevices["self"]): Promise<SavedPairing> {
  if (self.dnsName === undefined) throw new Error("this phone does not know its own tailnet name yet");
  const nonce = hex(phone.random(24));
  phone.tailnet.expectAutoCheck(machine.id, nonce);
  const answer = await frameOnce(await engineThrough(phone.tailnet, machine), { t: "pair-auto", device: phone.device, address: `http://${self.dnsName}`, nonce, ...(phone.os !== undefined ? { os: phone.os } : {}) }, 30_000, phone.Socket);
  return kept(machine, answer);
}

/** Ask a machine to show a code for this phone; until when it shows it. */
export async function askForCode(phone: PhoneSide, machine: TailnetMachine): Promise<number> {
  const answer = await frameOnce(await engineThrough(phone.tailnet, machine), { t: "pair-ask", device: phone.device, ...(phone.os !== undefined ? { os: phone.os } : {}) }, 15_000, phone.Socket);
  if (answer.t !== "asked") throw new Error(answer.t === "refused" ? answer.reason : `${machine.label} did not show a code`);
  return answer.expiresAt;
}

/** The code the person typed, for the machine asked. */
export async function pairByCode(phone: PhoneSide, machine: TailnetMachine, code: string): Promise<SavedPairing> {
  return kept(machine, await frameOnce(await engineThrough(phone.tailnet, machine), { t: "pair", code, device: phone.device }, 15_000, phone.Socket));
}

/** The asked machine stops showing its code. */
export async function cancelAsk(phone: PhoneSide, machine: TailnetMachine): Promise<void> {
  await frameOnce(await engineThrough(phone.tailnet, machine), { t: "pair-cancel", id: phone.device.id }, 5000, phone.Socket).catch(() => undefined);
}

/**
 * Pair was pressed for a machine: with no code when it allows auto pair and is this phone's account;
 * otherwise, or when that is refused, it is asked to show a code. Paired, or until when its code shows.
 */
export async function pairPressed(phone: PhoneSide, machine: TailnetMachine, self: TailnetDevices["self"]): Promise<{ paired: SavedPairing } | { asked: number; why?: string }> {
  let why: string | undefined;
  if (machine.autoPair && machine.sameAccount) {
    try {
      return { paired: await autoPairWith(phone, machine, self) };
    } catch (e) {
      why = (e as Error).message;
    }
  }
  return { asked: await askForCode(phone, machine), ...(why !== undefined ? { why } : {}) };
}

/** A tailnet pairing whose machine is not among the tailnet's devices at all: gone from the tailnet. */
export function goneFromTailnet(pairing: SavedPairing, look: TailnetLook | undefined): boolean {
  if (pairing.tailnet !== true || look === undefined) return false;
  let host: string;
  try {
    host = new URL(pairing.address.includes("://") ? pairing.address : `https://${pairing.address}`).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (!host.endsWith(".ts.net")) return false;
  return !look.names.includes(host) && !look.machines.some((m) => m.id === pairing.machine.id);
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("no answer")), ms);
    work.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

/** The node's JSON, as `TailnetDevices`: anything it does not say plainly is left out. */
export function devicesOf(text: string): TailnetDevices {
  const raw = JSON.parse(text) as { self?: { dnsName?: unknown; user?: unknown }; devices?: unknown[] };
  const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
  const devices: TailnetDevice[] = [];
  for (const d of raw.devices ?? []) {
    const o = d as Record<string, unknown>;
    const id = str(o["id"]);
    const dnsName = str(o["dnsName"]);
    if (id === undefined || dnsName === undefined) continue;
    const user = str(o["user"]);
    devices.push({
      id,
      name: str(o["name"]) ?? dnsName.split(".")[0]!,
      dnsName,
      os: str(o["os"]) ?? "",
      online: o["online"] === true,
      ...(typeof o["lastSeen"] === "number" ? { lastSeen: o["lastSeen"] } : {}),
      ...(Array.isArray(o["ips"]) ? { ips: o["ips"].filter((ip): ip is string => typeof ip === "string") } : {}),
      ...(user !== undefined ? { user } : {}),
    });
  }
  const selfName = str(raw.self?.dnsName);
  const selfUser = str(raw.self?.user);
  return { self: { ...(selfName !== undefined ? { dnsName: selfName } : {}), ...(selfUser !== undefined ? { user: selfUser } : {}) }, devices };
}
