/**
 * A phone's screen and its touches, through scrcpy's server (Apache-2.0, bundled as one 0.7 MB file): a
 * program put on the phone for as long as it is shown, which encodes the screen as H.264 on one socket and
 * takes touches, keys and text on another. Nothing is installed there, and the file removes itself.
 *
 * The bytes on both sockets are that version's own, so the version is pinned with the file.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { homedir } from "node:os";
import { randomInt } from "node:crypto";
import { createConnection, type Socket } from "node:net";
import { androidKey, type PhoneInput } from "@jaira/shared";
import type { Adb } from "./adb";

export const SCRCPY_VERSION = "4.0";
export const SCRCPY_FILE = `scrcpy-server-v${SCRCPY_VERSION}`;

/** Longest side of the picture. An emulator encodes in software, and keeps 60 a second only below about a megapixel. */
const MAX_SIDE = 1280;
const BIT_RATE = 8_000_000;
const READY_MS = 20_000;

// --- what comes ----------------------------------------------------------------------------------------

export interface PhoneFrame {
  /** Stands on its own: a picture can start from it. */
  key: boolean;
  /** Microseconds, by the phone's clock. */
  at: number;
  data: Buffer;
}

export type ScrcpyEvent = { type: "size"; width: number; height: number } | { type: "frame"; frame: PhoneFrame };

const SESSION = 1n << 63n;
const CONFIG = 1n << 62n;
const KEY = 1n << 61n;
/** After the first byte: the phone's name, then the codec. */
const NAME_BYTES = 64;
const H264 = 0x68323634;
const MAX_FRAME = 16 * 1024 * 1024;

/** The video socket's bytes as events. A decoder's settings (SPS, PPS) are put before each picture that stands on its own. */
export class ScrcpyReader {
  private held: Buffer[] = [];
  private bytes = 0;
  private begun = false;
  private settings: Buffer | undefined;

  push(chunk: Buffer): ScrcpyEvent[] {
    this.held.push(chunk);
    this.bytes += chunk.length;
    const events: ScrcpyEvent[] = [];
    if (!this.begun) {
      const head = this.take(1 + NAME_BYTES + 4);
      if (head === undefined) return events;
      const codec = head.readUInt32BE(1 + NAME_BYTES);
      if (codec !== H264) throw new Error(`the phone sent a picture JaiRA cannot show (0x${codec.toString(16)})`);
      this.begun = true;
    }
    for (;;) {
      const head = this.peek(12);
      if (head === undefined) return events;
      const flags = head.readBigUInt64BE(0);
      if ((flags & SESSION) !== 0n) {
        this.take(12);
        events.push({ type: "size", width: head.readUInt32BE(4), height: head.readUInt32BE(8) });
        continue;
      }
      const length = head.readUInt32BE(8);
      if (length === 0 || length > MAX_FRAME) throw new Error("the phone's picture could not be read");
      const whole = this.take(12 + length);
      if (whole === undefined) return events;
      const data = whole.subarray(12);
      if ((flags & CONFIG) !== 0n) {
        this.settings = data;
        continue;
      }
      const key = (flags & KEY) !== 0n;
      events.push({ type: "frame", frame: { key, at: Number(flags & (KEY - 1n)), data: key && this.settings !== undefined ? Buffer.concat([this.settings, data]) : data } });
    }
  }

  private peek(n: number): Buffer | undefined {
    if (this.bytes < n) return undefined;
    if (this.held[0]!.length < n) this.held = [Buffer.concat(this.held)];
    return this.held[0]!.subarray(0, n);
  }

  private take(n: number): Buffer | undefined {
    const out = this.peek(n);
    if (out === undefined) return undefined;
    const first = this.held[0]!;
    if (first.length === n) this.held.shift();
    else this.held[0] = first.subarray(n);
    this.bytes -= n;
    return out;
  }
}

// --- what goes -----------------------------------------------------------------------------------------

const DOWN = 0;
const UP = 1;
const MOVE = 2;
export const NEW_PICTURE = Buffer.from([17]);
/** How much text one message to the phone holds. */
const TEXT_BYTES = 300;

function keyMessage(action: number, code: number, meta: number): Buffer {
  const out = Buffer.alloc(14);
  out[1] = action;
  out.writeInt32BE(code, 2);
  out.writeInt32BE(meta, 10);
  return out;
}

const HELD: ReadonlyArray<readonly [bit: number, code: number]> = [[0x1000, 113], [0x02, 57], [0x01, 59], [0x10000, 117]];

/** One key, its held keys pressed round it: an app that reads them from their own events sees them too. */
function keyMessages(keys: string, action: "down" | "up" | undefined): Buffer[] {
  const key = androidKey(keys);
  if (key === undefined) throw new Error(`'${keys}' is no key a phone has`);
  const held = HELD.filter(([bit]) => (key.meta & bit) !== 0);
  const down = [...held.map(([, code]) => keyMessage(DOWN, code, key.meta)), keyMessage(DOWN, key.code, key.meta)];
  const up = [keyMessage(UP, key.code, key.meta), ...held.map(([, code]) => keyMessage(UP, code, 0))];
  return action === "down" ? down : action === "up" ? up : [...down, ...up];
}

/** Plain text is typed. Anything a phone's key map has no key for is put on its clipboard and pasted, which is the only way in. */
function textMessages(text: string): Buffer[] {
  if (/^[\x20-\x7e\n\t]*$/.test(text)) {
    const out: Buffer[] = [];
    for (let at = 0; at < text.length; at += TEXT_BYTES) {
      const body = Buffer.from(text.slice(at, at + TEXT_BYTES), "utf8");
      const head = Buffer.alloc(5);
      head[0] = 1;
      head.writeUInt32BE(body.length, 1);
      out.push(Buffer.concat([head, body]));
    }
    return out;
  }
  const body = Buffer.from(text, "utf8");
  const head = Buffer.alloc(14);
  head[0] = 9;
  head[9] = 1; // and paste it
  head.writeUInt32BE(body.length, 10);
  return [Buffer.concat([head, body])];
}

/** A touch, a key or text as the phone's side reads it, against the picture's size, which it checks. */
export function controlMessages(input: PhoneInput, size: { width: number; height: number }): Buffer[] {
  switch (input.type) {
    case "touch": {
      const out = Buffer.alloc(32);
      out[0] = 2;
      out[1] = input.action === "down" ? DOWN : input.action === "up" ? UP : MOVE;
      out.writeBigUInt64BE(BigInt(input.id), 2);
      place(out, 10, input, size);
      out.writeUInt16BE(input.action === "up" ? 0 : 0xffff, 22);
      return [out];
    }
    case "scroll": {
      const out = Buffer.alloc(21);
      out[0] = 3;
      place(out, 1, input, size);
      const part = (amount: number): number => Math.max(-0x8000, Math.min(0x7fff, Math.round((amount / 16) * 0x8000)));
      out.writeInt16BE(part(input.dx), 13);
      out.writeInt16BE(part(input.dy), 15);
      return [out];
    }
    case "key":
      return keyMessages(input.keys, input.action);
    case "text":
      return textMessages(input.text);
  }
}

function place(out: Buffer, at: number, { x, y }: { x: number; y: number }, { width, height }: { width: number; height: number }): void {
  out.writeInt32BE(Math.min(width - 1, Math.round(x * width)), at);
  out.writeInt32BE(Math.min(height - 1, Math.round(y * height)), at + 4);
  out.writeUInt16BE(width, at + 8);
  out.writeUInt16BE(height, at + 10);
}

// --- the session ---------------------------------------------------------------------------------------

/** One phone being shown. */
export interface PhoneSession {
  size(): { width: number; height: number };
  send(input: PhoneInput): void;
  /** Ask for a picture that stands on its own: a viewer that has just come, or fell behind, needs one. */
  refresh(): void;
  listen(listener: (event: ScrcpyEvent) => void): () => void;
  onEnd(listener: (why: string) => void): void;
  readonly ended: boolean;
  close(): void;
}

/** Start showing a phone. Resolves once its first size is known, which is before its first picture. */
export async function startScrcpy(adb: Adb, serial: string, file: string): Promise<PhoneSession> {
  const id = randomInt(0x7fffffff).toString(16).padStart(8, "0");
  const there = `/data/local/tmp/jaira-${id}.jar`;
  await adb.run(["push", file, there], { serial, timeoutMs: 30_000 });
  const port = Number((await adb.run(["forward", "tcp:0", `localabstract:scrcpy_${id}`], { serial })).toString("utf8").trim());
  // Only what differs from its defaults: some phones crash on a command line past 255 characters.
  const line = [`CLASSPATH=${there}`, "app_process", "/", "com.genymobile.scrcpy.Server", SCRCPY_VERSION, `scid=${id}`, "log_level=info", "audio=false", "tunnel_forward=true", `max_size=${MAX_SIDE}`, "max_fps=60", "clipboard_autosync=false"];
  const program = spawn(adb.sdk.adb, ["-s", serial, "shell", ...line], { cwd: homedir(), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  try {
    return await new Session(adb, serial, port, program).begin();
  } catch (error) {
    // It removes its own file, once it has run.
    void adb.shell(serial, `rm -f ${there}`).catch(() => undefined);
    throw error;
  }
}

class Session implements PhoneSession {
  private readonly listeners = new Set<(event: ScrcpyEvent) => void>();
  private readonly enders = new Set<(why: string) => void>();
  private readonly reader = new ScrcpyReader();
  private video: Socket | undefined;
  private control: Socket | undefined;
  private at: { width: number; height: number } | undefined;
  private said = "";
  private why: string | undefined;

  constructor(
    private readonly adb: Adb,
    private readonly serial: string,
    private readonly port: number,
    private readonly program: ChildProcess,
  ) {
    const hear = (text: Buffer): void => void (this.said = `${this.said}${text.toString("utf8")}`.slice(-4_000));
    program.stdout?.on("data", hear);
    program.stderr?.on("data", hear);
    program.on("error", (e) => this.end(e.message));
    program.on("exit", () => this.end(/ERROR: (.+)/.exec(this.said)?.[1] ?? "the phone stopped sending its screen"));
  }

  async begin(): Promise<PhoneSession> {
    try {
      const first = await this.connectVideo();
      this.control = await connect(this.port);
      this.control.on("error", () => this.end("the phone was disconnected"));
      this.control.on("close", () => this.end("the phone was disconnected"));
      // Both are open, and stay so without it: gone now, it is not left behind by an engine that ends at once.
      this.unforward();
      this.control.resume();
      await new Promise<void>((resolve, reject) => {
        const late = setTimeout(() => reject(new Error("the phone did not send its screen")), READY_MS);
        const off = this.listen((event) => event.type === "size" && done());
        const done = (): void => {
          clearTimeout(late);
          off();
          resolve();
        };
        this.enders.add((why) => {
          clearTimeout(late);
          reject(new Error(why));
        });
        this.video!.on("data", (chunk: Buffer) => this.take(chunk));
        this.take(first);
        this.video!.resume();
      });
      return this;
    } catch (error) {
      this.end((error as Error).message);
      throw error;
    }
  }

  /** `adb forward` answers before the program there listens, and hangs up: its first byte is what says it does. */
  private async connectVideo(): Promise<Buffer> {
    const until = Date.now() + READY_MS;
    while (Date.now() < until && this.why === undefined) {
      const socket = await connect(this.port);
      const first = await new Promise<Buffer | undefined>((resolve) => {
        socket.once("data", (chunk: Buffer) => {
          socket.pause();
          resolve(chunk);
        });
        socket.once("close", () => resolve(undefined));
        socket.once("error", () => resolve(undefined));
      });
      if (first !== undefined) {
        this.video = socket;
        socket.on("error", () => this.end("the phone was disconnected"));
        socket.on("close", () => this.end("the phone was disconnected"));
        return first;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(this.why ?? "the phone did not start sending its screen");
  }

  private forwarded = true;
  private unforward(): void {
    if (!this.forwarded) return;
    this.forwarded = false;
    void this.adb.run(["forward", "--remove", `tcp:${this.port}`], { serial: this.serial, timeoutMs: 5_000 }).catch(() => undefined);
  }

  private take(chunk: Buffer): void {
    let events: ScrcpyEvent[];
    try {
      events = this.reader.push(chunk);
    } catch (error) {
      return this.end((error as Error).message);
    }
    for (const event of events) {
      if (event.type === "size") this.at = { width: event.width, height: event.height };
      for (const listener of [...this.listeners]) listener(event);
    }
  }

  get ended(): boolean {
    return this.why !== undefined;
  }

  size(): { width: number; height: number } {
    return this.at ?? { width: 1, height: 1 };
  }

  send(input: PhoneInput): void {
    for (const message of controlMessages(input, this.size())) this.control?.write(message);
  }

  refresh(): void {
    this.control?.write(NEW_PICTURE);
  }

  listen(listener: (event: ScrcpyEvent) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  onEnd(listener: (why: string) => void): void {
    if (this.why !== undefined) listener(this.why);
    else this.enders.add(listener);
  }

  close(): void {
    this.end("closed");
  }

  private end(why: string): void {
    if (this.why !== undefined) return;
    this.why = why;
    // Its sockets closed, the program there ends and removes its file.
    this.video?.destroy();
    this.control?.destroy();
    setTimeout(() => this.program.kill(), 1_000).unref?.();
    this.unforward();
    for (const ender of this.enders) ender(why);
    this.listeners.clear();
    this.enders.clear();
  }
}

function connect(port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    socket.setNoDelay(true);
    socket.once("connect", () => {
      socket.off("error", reject);
      resolve(socket);
    });
    socket.once("error", reject);
  });
}
