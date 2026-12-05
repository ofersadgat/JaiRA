import type { LanAnnouncement } from "@jaira/shared/browser";

/**
 * JaiRA machines on this device's local network, and Tailscale built in (decision 0013, amended
 * 2026-10-04) — what a phone has (`nearby.native.ts`, the `JairaNet` native module) and a browser does
 * not: a page cannot browse the network, and has no tailnet of its own. A browser pairs by address, as
 * before.
 */

/** A machine announcing a pairing code nearby. */
export interface NearbyMachine extends LanAnnouncement {
  /** Its name in the announcement: unique on the network. */
  key: string;
}

export interface NearbyState {
  machines: NearbyMachine[];
  /**
   * Where the browse stands: `starting`, `browsing` (looking, and listening for changes), `waiting` (the
   * system cannot look now, and says why), `retrying` (it failed and starts again by itself), `denied`
   * (local-network access was refused in Settings).
   */
  state: "starting" | "browsing" | "waiting" | "retrying" | "denied";
  /** Why it is not looking, in the system's words (`denied` when access was refused). */
  problem?: string;
}

/** The node's state, as the native module says it (packages/tailnet/mobile). */
export interface TailnetState {
  state: "stopped" | "starting" | "needs-login" | "running" | "error" | "unavailable";
  url?: string;
  dnsName?: string;
  message?: string;
}

/** One of the tailnet's devices, as the node says it: the desktop helper's fields (`TailnetPeer`). */
export interface TailnetDevice {
  id: string;
  /** Its host name: `jaira-desk`. */
  name: string;
  /** `jaira-desk.tail4c2e.ts.net`. */
  dnsName: string;
  /** Tailscale's word for its system: `windows`, `macOS`, `iOS`, … */
  os: string;
  online: boolean;
  lastSeen?: number;
  ips?: string[];
  /** The Tailscale login it is signed in as. */
  user?: string;
}

/** The tailnet as this phone's node sees it: itself, and every other device. */
export interface TailnetDevices {
  self: { dnsName?: string; user?: string };
  devices: TailnetDevice[];
}

/** Tailscale built into the app. */
export interface Tailnet {
  /** Start the node (again: no harm), named `hostname` on the tailnet. */
  start(hostname: string): Promise<void>;
  state(): TailnetState;
  onState(listener: (state: TailnetState) => void): () => void;
  /** A loopback port forwarding to the engine at `target` (`https://desk.tail4c2e.ts.net`) through the node. */
  proxy(target: string): Promise<number>;
  logout(): Promise<void>;
  /** The tailnet's devices now; rejects while the node is not running. */
  devices(): Promise<TailnetDevices>;
  /**
   * What this phone answers at `/.well-known/jaira` on its tailnet address (decision 0022 §6), so the
   * machines list it as a JaiRA phone — and from then on, answering there.
   */
  announce(wellKnown: PhoneWellKnown): Promise<void>;
  /** This phone asks `machineId` to auto pair with `nonce`: that machine's check back is confirmed for a minute. */
  expectAutoCheck(machineId: string, nonce: string): void;
}

/** A phone's `/.well-known/jaira`: what a machine's probe reads (`Fleet.wellKnownAt`). */
export interface PhoneWellKnown {
  jaira: true;
  version: string;
  os?: "ios" | "android";
  device: { id: string; label: string; kind: "phone" };
}

/** Whether this device can look for machines nearby. */
export const NEARBY_SUPPORTED = false;

/** Look for machines nearby until the returned function is called. */
export function browseNearby(_listener: (state: NearbyState) => void): () => void {
  return () => undefined;
}

/** This device's IPv4 addresses on its networks, Wi-Fi first: what a machine nearby sees it as. */
export function localAddresses(): string[] {
  return [];
}

/** Tailscale built in, where this build has it. */
export const tailnet: Tailnet | undefined = undefined;

/** Random bytes from the platform's secure source. */
export function randomBytes(count: number): Uint8Array {
  const out = new Uint8Array(count);
  globalThis.crypto.getRandomValues(out);
  return out;
}
