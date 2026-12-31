import type { MachinePhones, PhoneButton, PhoneStream, PhoneView } from "@jaira/shared/browser";
import { invoke } from "./store";

/**
 * The phones the window can show (decision 0039): read from the engine while the Phones tab is open, and
 * which one each conversation's tab was left at, so that coming back to it finds the same phone.
 */
export interface ShownPhone {
  /** The machine that holds it; absent: this engine's own. */
  machine?: string;
  phone: string;
}

const shown = new Map<string, ShownPhone>();

export const shownIn = (taskId: string): ShownPhone | undefined => shown.get(taskId);
export function showIn(taskId: string, phone: ShownPhone | undefined): void {
  if (phone === undefined) shown.delete(taskId);
  else shown.set(taskId, phone);
}

export const listPhones = (): Promise<MachinePhones[]> => invoke("phone:list", undefined as never);
export const actOnPhone = (at: ShownPhone, act: PhoneButton | "start" | "stop"): Promise<null> => invoke("phone:act", { ...at, act });
export const watchPhone = (at: ShownPhone, look: boolean): Promise<PhoneStream> => invoke("phone:watch", { ...at, ...(look ? { look } : {}) });

/** Where a page opens a stream: the engine's address on the network where it was reached there, else its port on this machine. */
export const streamUrl = (stream: PhoneStream): string => stream.url ?? `ws://127.0.0.1:${stream.port}${stream.path}`;

/** The engine's own words, without what the window's bridge puts before them. */
export const phoneError = (error: unknown): string => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, "");

/** What a row says under a phone's name. */
export function phoneSub(phone: PhoneView): string {
  const what = phone.kind === "emulator" ? "Emulator" : "Phone";
  return phone.why ?? [what, ...(phone.android !== undefined ? [`Android ${phone.android}`] : []), ...(phone.state === "starting" ? ["starting…"] : phone.state === "off" ? ["not running"] : [])].join(" · ");
}

/** How an agent is told of a phone. */
export const phoneAddress = (machine: MachinePhones | undefined, phone: string): string => `jaira-machine://${phone}.${machine?.machine === undefined ? "localhost" : machine.label}`;
