/**
 * JaiRA's own node on the tailnet (decisions 0013 §2 and 0022), for a machine without the Tailscale app:
 * `jaira-tailnet.node` (`packages/tailnet`), Tailscale's embeddable library as a Node-API addon. It runs
 * for as long as this machine is signed in, and is driven with one JSON object at a time each way (the
 * Go `driver` package lists them): sign in, sign out, the devices, publishing the engine, and doors to
 * other devices.
 *
 * It runs inside this process, whichever hosts the engine: Node (`jaira serve`, JaiRA for Windows) or
 * Electron (the desktop). The person, 2026-12-03: "tailscale should, by default be part of the process.
 * we can have an option make it spawn as a separate process, but that should be off by default". That
 * option, `engine.separateTailscale`, loads the same addon in a Node of its own (this process's
 * executable, as Node: {@link RELAY}), which relays the same objects over its stdin and stdout. Until
 * then it was always a program of its own, `jaira-tailnet[.exe]`.
 *
 * Found at `JAIRA_TAILNET_HELPER`, or beside the built-in layer: the installer ships it as
 * `resources/tailnet` next to `resources/builtin` (`packages/app/buildTailnet.mjs`), JaiRA for Windows as
 * `engine\tailnet` next to `engine\builtin`, and a development build puts it in `packages/app/dist/tailnet`
 * next to `dist/builtin` (`build:main` builds it when it is missing or older than its sources).
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { defaultBuiltInDir } from "@jaira/shared";
import type { TailnetEvent, TailnetPeer, TailnetPort } from "./tailnet";

export const TAILNET_ADDON = "jaira-tailnet.node";

/** Where the addon is, or undefined when this build has none. */
export function helperBinary(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const named = env["JAIRA_TAILNET_HELPER"];
  if (named !== undefined && named !== "" && existsSync(named)) return named;
  const resources = (process as { resourcesPath?: unknown }).resourcesPath;
  const candidates = [
    ...(typeof resources === "string" && resources.length > 0 ? [join(resources, "tailnet", TAILNET_ADDON)] : []),
    join(dirname(defaultBuiltInDir()), "tailnet", TAILNET_ADDON),
  ];
  return candidates.find((file) => existsSync(file));
}

/** What the addon gives JavaScript (`packages/tailnet/addon/napi.c`). */
interface TailnetAddon {
  /** A node, brought up; `hear` has each event ("line"), then once "end", with the reason it ended of itself on an error. */
  open(dir: string, hostname: string, target: string, hear: (kind: "line" | "end", text: string) => void): number;
  send(id: number, line: string): void;
  /** Take it off the tailnet, waiting a moment (at most 3 s) for it to let its files go. */
  close(id: number): void;
}

const loaded = new Map<string, TailnetAddon>();

/** The addon at `file`, loaded into this process once. By `process.dlopen`: Node's and Electron's `require` alike, from a CommonJS or an ES bundle. */
function loadAddon(file: string): TailnetAddon {
  const known = loaded.get(file);
  if (known !== undefined) return known;
  const module = { exports: {} as TailnetAddon };
  process.dlopen(module, file);
  if (typeof module.exports.open !== "function") throw new Error(`${file} is not JaiRA's Tailscale addon`);
  loaded.set(file, module.exports);
  return module.exports;
}

/**
 * The separate process (`engine.separateTailscale`): the addon loaded in a Node of its own, relaying its
 * events to stdout and stdin's commands to it, as the program it replaced did. It ends when stdin
 * closes, so it never outlives the engine that started it. Run as `<node> -e RELAY <addon> <dir>
 * <hostname> <target>`.
 */
export const RELAY = `
const [file, dir, hostname, target] = process.argv.slice(1);
const addon = { exports: {} };
process.dlopen(addon, file);
const t = addon.exports;
const id = t.open(dir, hostname, target, (kind, text) => {
  if (kind === "line") process.stdout.write(text + "\\n");
  else process.exit(text === "" ? 0 : 1);
});
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  for (let at = buffer.indexOf("\\n"); at >= 0; at = buffer.indexOf("\\n")) {
    const line = buffer.slice(0, at).trim();
    buffer = buffer.slice(at + 1);
    if (line !== "") t.send(id, line);
  }
});
process.stdin.on("end", () => { t.close(id); process.exit(0); });
`;

/** One running node, however it runs: what it is told, and how it is ended. */
interface Link {
  send(line: string): void;
  end(): void;
}

/** What a link reports: each line it says, and its end, with why when it ended of itself. */
interface Heard {
  line(text: string): void;
  ended(reason: string): void;
}

function inProcess(file: string, dir: string, hostname: string, target: string, heard: Heard): Link {
  const addon = loadAddon(file);
  let ended = false;
  const id = addon.open(dir, hostname, target, (kind, text) => {
    if (kind === "line") heard.line(text);
    else {
      ended = true;
      heard.ended(text === "" ? "Tailscale stopped" : `Tailscale stopped: ${text}`);
    }
  });
  return {
    send: (line) => {
      if (!ended) addon.send(id, line);
    },
    end: () => {
      if (!ended) addon.close(id);
    },
  };
}

function ownProcess(exe: string, args: string[], env: NodeJS.ProcessEnv, heard: Heard): Link {
  const child = spawn(exe, args, { windowsHide: true, stdio: ["pipe", "pipe", "ignore"], env });
  let buffer = "";
  let ended = false;
  const end = (reason: string): void => {
    if (ended) return;
    ended = true;
    heard.ended(reason);
  };
  child.stdout?.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    for (;;) {
      const newline = buffer.indexOf("\n");
      if (newline < 0) break;
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line !== "") heard.line(line);
    }
  });
  child.stdin?.on("error", () => undefined);
  child.on("exit", (code) => end(`Tailscale's process stopped (exit ${code ?? "?"})`));
  child.on("error", (e) => end(e.message));
  return {
    send: (line) => {
      child.stdin?.write(`${line}\n`);
    },
    end: () => {
      child.stdin?.end();
      child.kill();
    },
  };
}

interface HelperLine {
  state?: string;
  url?: string;
  message?: string;
  self?: { id?: string; name?: string; dnsName?: string; ips?: string[] };
  user?: { login?: string; name?: string };
  tailnet?: string;
  devices?: Array<{ id?: string; name?: string; dnsName?: string; os?: string; online?: boolean; lastSeen?: number; ips?: string[]; user?: string }>;
  door?: string;
  local?: string;
  error?: string;
}

export interface HelperOptions {
  /** Run it in a process of its own (`engine.separateTailscale`), asked at each start; absent ⇒ in this one. */
  separate?: () => boolean;
  /** Tests: a program that stands in for the separate process, and the arguments before `--dir … --hostname … --target …`. */
  command?: { exe: string; prefix: string[] };
}

export class HelperTailnet implements TailnetPort {
  readonly via = "helper" as const;
  private link: Link | undefined;
  private hear: ((event: TailnetEvent) => void) | undefined;
  private readonly doors = new Map<string, Promise<string>>();
  private readonly doorWaits = new Map<string, Array<{ resolve: (local: string) => void; reject: (e: Error) => void }>>();
  private leaving: (() => void) | undefined;

  constructor(
    private readonly baseDir: string,
    readonly nodeName: () => string,
    private readonly options: HelperOptions = {},
  ) {}

  private dir(): string {
    return join(this.baseDir, "system", "tailnet");
  }

  async unavailable(): Promise<{ reason: string } | undefined> {
    return this.options.command === undefined && helperBinary() === undefined ? { reason: "this build of JaiRA carries no Tailscale of its own, and the Tailscale app is not installed" } : undefined;
  }

  async start(port: number, hear: (event: TailnetEvent) => void): Promise<void> {
    const addon = helperBinary();
    if (this.options.command === undefined && addon === undefined) throw new Error("this build of JaiRA carries no Tailscale of its own");
    this.hear = hear;
    const target = `127.0.0.1:${port}`;
    if (this.link !== undefined) {
      this.send({ cmd: "serve", target });
      return;
    }
    mkdirSync(this.dir(), { recursive: true });
    let link: Link | undefined;
    const heard: Heard = {
      line: (text) => {
        if (this.link === link) this.heard(text);
      },
      ended: (reason) => {
        if (this.link !== link) return;
        this.link = undefined;
        this.failDoors(new Error(reason));
        const leaving = this.leaving;
        this.leaving = undefined;
        if (leaving !== undefined) leaving();
        else this.hear?.({ kind: "stopped", reason });
      },
    };
    const command = this.options.command;
    if (command !== undefined) {
      link = ownProcess(command.exe, [...command.prefix, "--dir", this.dir(), "--hostname", this.nodeName(), "--target", target], process.env, heard);
    } else if (this.options.separate?.() === true) {
      // This process's executable as Node: Node's own, or Electron's in Node mode.
      const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
      link = ownProcess(process.execPath, ["-e", RELAY, addon!, this.dir(), this.nodeName(), target], env, heard);
    } else {
      // What it says reaches this thread later, through Node's queue, never during `open`: by then `link` is set.
      link = inProcess(addon!, this.dir(), this.nodeName(), target, heard);
    }
    this.link = link;
  }

  private heard(line: string): void {
    let said: HelperLine;
    try {
      said = JSON.parse(line) as HelperLine;
    } catch {
      return;
    }
    if (said.door !== undefined) {
      const waits = this.doorWaits.get(said.door) ?? [];
      this.doorWaits.delete(said.door);
      for (const wait of waits) {
        if (said.local !== undefined) wait.resolve(`http://${said.local}`);
        else wait.reject(new Error(said.error ?? "Tailscale opened no door"));
      }
      return;
    }
    if (said.devices !== undefined) {
      const devices: TailnetPeer[] = said.devices.flatMap((d) =>
        typeof d.id === "string" && typeof d.dnsName === "string"
          ? [{ id: d.id, name: d.name ?? d.dnsName.split(".")[0] ?? d.id, dnsName: d.dnsName, os: d.os ?? "", online: d.online === true, ...(typeof d.lastSeen === "number" ? { lastSeenAt: d.lastSeen } : {}), ips: d.ips ?? [], ...(typeof d.user === "string" && d.user !== "" ? { user: d.user } : {}) }]
          : [],
      );
      this.hear?.({ kind: "devices", devices });
      return;
    }
    switch (said.state) {
      case "needs-login":
        if (said.url !== undefined) this.hear?.({ kind: "sign-in", url: said.url });
        return;
      case "running":
        this.hear?.({
          kind: "running",
          self: { ...(said.self?.id !== undefined ? { id: said.self.id } : {}), name: said.self?.name ?? this.nodeName(), dnsName: said.self?.dnsName ?? "", ips: said.self?.ips ?? [] },
          ...(said.user?.login !== undefined ? { user: said.user.login } : {}),
          ...(said.tailnet !== undefined ? { tailnet: said.tailnet } : {}),
          ...(said.url !== undefined ? { url: said.url } : {}),
        });
        return;
      case "dropped":
        this.hear?.({ kind: "dropped" });
        return;
      case "error":
        this.hear?.({ kind: "error", message: said.message ?? "Tailscale failed" });
        return;
    }
  }

  private send(command: Record<string, unknown>): void {
    this.link?.send(JSON.stringify(command));
  }

  login(): void {
    this.send({ cmd: "login" });
  }

  logout(): Promise<void> {
    if (this.link === undefined) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.leaving = undefined;
        this.kill();
        resolve();
      }, 30_000);
      this.leaving = () => {
        clearTimeout(timer);
        resolve();
      };
      this.send({ cmd: "logout" });
    });
  }

  devices(): void {
    this.send({ cmd: "devices" });
  }

  door(base: string): Promise<string> {
    if (this.link === undefined) return Promise.reject(new Error("this machine is not signed in to Tailscale"));
    const known = this.doors.get(base);
    if (known !== undefined) return known;
    const opening = new Promise<string>((resolve, reject) => {
      this.doorWaits.set(base, [...(this.doorWaits.get(base) ?? []), { resolve, reject }]);
      this.send({ cmd: "door", url: base });
    });
    this.doors.set(base, opening);
    opening.catch(() => this.doors.delete(base));
    return opening;
  }

  private failDoors(error: Error): void {
    for (const waits of this.doorWaits.values()) for (const wait of waits) wait.reject(error);
    this.doorWaits.clear();
    this.doors.clear();
  }

  async stop(): Promise<void> {
    this.kill();
  }

  forget(): void {
    this.kill();
    // A separate process lets its files go only once it has ended, a moment after it is told to (Windows
    // will not remove a file it holds); the addon in this process has let them go already.
    rmSync(this.dir(), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }

  private kill(): void {
    const link = this.link;
    this.link = undefined;
    this.failDoors(new Error("Tailscale stopped"));
    link?.end();
  }

  close(): void {
    this.hear = undefined;
    this.kill();
  }
}
