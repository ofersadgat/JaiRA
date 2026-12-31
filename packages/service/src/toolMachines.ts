/**
 * The machines a tool call can name (decision 0037), and the calls carried between them: this engine's
 * side as the one that asks ({@link ToolMachines.directoryFor}, {@link ToolMachines.run}) and as the one
 * that is asked ({@link ToolMachines.handlersFor}).
 *
 * A call goes over the link the two machines already have (decision 0013). It was judged where the
 * conversation is; what holds it here is this machine's own sandbox, and what is this machine's alone.
 */
import { randomUUID } from "node:crypto";
import { foldersHere, namedPlacesOf, runForMachine, type MachineCall, type RunForMachineOptions } from "@jaira/runtime";
import type { AddressedMachine, MachineDirectory, MachineFolders, MachineOsTag } from "@jaira/shared";
import type { JsonValue } from "@declarative-ai/json";
import type { EngineClient } from "./engineClient";

/** A call as it crosses: which conversation it is in is said twice, for the tools and for the person. */
export interface CarriedCall {
  id: string;
  call: MachineCall;
  /** The project, as the asking machine's folder, and the task: what the band over a driven desktop opens. */
  project: string;
  taskId: string;
  /** How often the person has written to that task: what they stopped it doing holds until they next do. */
  turn: number;
}

export interface ToolMachinesOptions {
  baseDir: string;
  self: () => { id: string; label: string };
  peers: () => Array<{ id: string; label: string; state: string; os: MachineOsTag }>;
  client: (machineId: string) => EngineClient | undefined;
  onPeerState: (listener: (machineId: string, online: boolean) => void) => void;
  /** That machine's own copy of the project a conversation is in: its folder there. */
  projectOn: (machineId: string, project: string) => string | undefined;
  /** What a carried call runs with here: this machine's sandbox, and its desktop. */
  runWith: (from: { id: string; label: string }, carried: CarriedCall) => Pick<RunForMachineOptions, "sandbox" | "system" | "phone">;
  /** The phones a machine was last heard to hold; this one's when none is named (decision 0039). */
  phonesOn?: (machineId?: string) => Array<{ name: string; title: string }>;
}

/** A call for a phone goes by a name of its own: a JaiRA from before phones would do it to the machine instead. */
const PHONE_TOOL = "fleet:phoneTool";

const OLDER = "runs an older JaiRA that cannot run tools for another machine: update it there";

export class ToolMachines {
  private readonly folders = new Map<string, MachineFolders | "older">();
  private readonly asking = new Map<string, Promise<void>>();
  private readonly running = new Map<string, AbortController>();

  constructor(private readonly options: ToolMachinesOptions) {
    options.onPeerState((id, online) => {
      if (online) void this.learn(id);
      // Nobody is left to hear the answer, or to stop it.
      else for (const [key, abort] of this.running) if (key.startsWith(`${id}\n`)) abort.abort();
    });
  }

  /** Ask a machine where its folders are: what `~` in an address of it means. */
  private learn(id: string): Promise<void> {
    const held = this.asking.get(id);
    if (held !== undefined) return held;
    const client = this.options.client(id);
    if (client === undefined) return Promise.resolve();
    const asked = client.invoke("fleet:folders").then(
      (answer) => void this.folders.set(id, answer as MachineFolders),
      // It answered, and knows no such question; a link that dropped is asked again when it is back.
      () => void (client.open && this.folders.set(id, "older")),
    );
    this.asking.set(id, asked);
    return asked.finally(() => this.asking.delete(id));
  }

  /** The machines a conversation in `project` can name. Read at each call: a machine comes and goes. */
  directoryFor(project: string, root: string, worktree?: string): MachineDirectory {
    const { options, folders } = this;
    const self = (): AddressedMachine => {
      const { id, label } = this.options.self();
      const phones = options.phonesOn?.() ?? [];
      return { id, name: label, here: true, ...(phones.length > 0 ? { phones } : {}), folders: { ...foldersHere(), ...namedPlacesOf(root, worktree) } as MachineFolders };
    };
    const learn = (id: string): void => void this.learn(id);
    return {
      get self() {
        return self();
      },
      all: () => [
        self(),
        ...options.peers().map((peer): AddressedMachine => {
          const held = folders.get(peer.id);
          if (held === undefined && peer.state === "online") learn(peer.id);
          const there = options.projectOn(peer.id, project);
          const phones = peer.state === "online" ? (options.phonesOn?.(peer.id) ?? []) : [];
          const away = peer.state !== "online" ? `${peer.label} is offline` : held === "older" ? `${peer.label} ${OLDER}` : undefined;
          return {
            id: peer.id,
            name: peer.label,
            os: peer.os === "mac" ? "macos" : peer.os,
            ...(away !== undefined ? { away } : {}),
            ...(phones.length > 0 ? { phones } : {}),
            ...(held !== undefined && held !== "older" ? { folders: { ...held, ...(there !== undefined ? { $PROJECT: there } : {}) } } : {}),
          };
        }),
      ],
    };
  }

  /** Carry a call to the machine it names, and bring its answer back. One for a phone this machine holds stays here. */
  async run(machine: AddressedMachine, carried: Omit<CarriedCall, "id">, signal: AbortSignal | undefined): Promise<JsonValue> {
    if (machine.here === true) return this.carryOut(this.options.self(), { id: randomUUID(), ...carried }, signal);
    const client = this.options.client(machine.id);
    if (client === undefined) throw new Error(`${machine.name} is offline`);
    if (signal?.aborted === true) throw new Error("stopped");
    const id = randomUUID();
    const stop = (): void => void client.invoke("fleet:toolStop", { id }).catch(() => undefined);
    signal?.addEventListener("abort", stop, { once: true });
    try {
      return (await client.invoke(carried.call.phone !== undefined ? PHONE_TOOL : "fleet:tool", { id, ...carried } satisfies CarriedCall)) as JsonValue;
    } finally {
      signal?.removeEventListener("abort", stop);
    }
  }

  private carryOut(from: { id: string; label: string }, carried: CarriedCall, signal: AbortSignal | undefined): Promise<JsonValue> {
    return runForMachine(carried.call, { baseDir: this.options.baseDir, from: from.id, ...(signal !== undefined ? { signal } : {}), ...this.options.runWith(from, carried) });
  }

  /** What a paired machine may ask of this one's tools. */
  handlersFor(caller: { id: string; label: string }): Record<string, (request: never) => unknown> {
    const key = (id: unknown): string => `${caller.id}\n${String(id)}`;
    const tool = (async (carried: CarriedCall) => {
      const abort = new AbortController();
      this.running.set(key(carried.id), abort);
      try {
        return await this.carryOut(caller, carried, abort.signal);
      } finally {
        this.running.delete(key(carried.id));
      }
    }) as (request: never) => unknown;
    return {
      "fleet:folders": () => foldersHere(),
      "fleet:tool": tool,
      [PHONE_TOOL]: tool,
      "fleet:toolStop": ((request: { id: string }) => {
        this.running.get(key(request.id))?.abort();
        return null;
      }) as (request: never) => unknown,
    };
  }
}
