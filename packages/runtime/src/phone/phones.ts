/**
 * The phones this machine holds (decision 0039): what is connected, what emulators there are, starting and
 * stopping one, and one shared session per phone however many watch it.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { homedir } from "node:os";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { defaultBuiltInDir, phoneNameOf, type PhoneState, type PhoneView } from "@jaira/shared";
import { SystemToolRefusal, type SystemBackend } from "../system/types";
import { Adb, findAndroidSdk, madeEmulators, type AdbDevice, type AndroidSdk, type MadeEmulator } from "./adb";
import { phoneBackend } from "./backend";
import { SCRCPY_FILE, startScrcpy, type PhoneSession } from "./scrcpy";

/** scrcpy's server, which ships in the built-in layer as data. */
export function scrcpyServer(): string | undefined {
  const file = join(defaultBuiltInDir(), "phone", SCRCPY_FILE);
  return existsSync(file) ? file : undefined;
}

export interface AndroidPhone extends PhoneView {
  serial?: string;
  /** What the emulator program calls it. */
  made?: string;
}

/** How long a phone nobody uses goes on being shown: the next picture then comes at once. */
const LINGER_MS = 20_000;
/** How old a list may be for a reader that will not wait for one. */
const KNOWN_MS = 5_000;

export const NO_SDK = "Android's tools are not installed here: install Android Studio, or its platform-tools, and look again";

export interface AndroidPhonesOptions {
  /** scrcpy's server; undefined when this build has none. Default {@link scrcpyServer}. */
  server?: () => string | undefined;
  sdk?: () => AndroidSdk | undefined;
  made?: () => MadeEmulator[];
  adb?: (sdk: AndroidSdk) => Adb;
  startSession?: typeof startScrcpy;
}

export class AndroidPhones {
  /** What was read of a connected phone, until it is connected again. */
  private readonly read = new Map<string, { android?: string; made?: string; ready?: boolean }>();
  private readonly starting = new Map<string, ChildProcess>();
  private readonly failed = new Map<string, string>();
  private readonly shown = new Map<string, { session: Promise<PhoneSession>; users: number; timer?: ReturnType<typeof setTimeout> }>();
  private held: { at: number; phones: AndroidPhone[] } | undefined;
  private looking = false;

  constructor(private readonly options: AndroidPhonesOptions = {}) {}

  private adb(): Adb | undefined {
    const sdk = (this.options.sdk ?? findAndroidSdk)();
    return sdk === undefined ? undefined : (this.options.adb ?? ((found) => new Adb(found)))(sdk);
  }

  /** Whether phones can be shown here at all; else why not. */
  missing(): string | undefined {
    return this.adb() === undefined ? NO_SDK : undefined;
  }

  /** What there is. `start: false` starts nothing to find out: with no adb server running, nothing is connected. */
  async list(start = true): Promise<AndroidPhone[]> {
    const adb = this.adb();
    if (adb === undefined) return [];
    const connected = await adb.devices(start);
    const made = (this.options.made ?? madeEmulators)();
    const live = new Set(connected.map((each) => each.connection));
    for (const key of this.read.keys()) if (!live.has(key)) this.read.delete(key);
    const phones = await Promise.all(connected.map((each) => this.look(adb, each, made)));
    const running = new Set(phones.map((each) => each.made));
    for (const each of made) {
      if (running.has(each.id)) {
        this.starting.delete(each.id);
        continue;
      }
      const why = this.failed.get(each.id);
      phones.push({ name: phoneNameOf(each.title), title: each.title, kind: "emulator", made: each.id, state: this.starting.has(each.id) ? "starting" : "off", ...(why !== undefined ? { why } : {}) });
    }
    // Two of one model: told apart by the end of their serials, which stay theirs.
    const times = new Map<string, number>();
    for (const each of phones) times.set(each.name, (times.get(each.name) ?? 0) + 1);
    for (const each of phones) if (times.get(each.name)! > 1) each.name = `${each.name}-${phoneNameOf(each.made ?? each.serial ?? "").slice(-4).replace(/^-+/, "")}`;
    this.held = { at: Date.now(), phones };
    return phones;
  }

  /** The last list, a newer one asked for behind it: for a reader that cannot wait. */
  known(): AndroidPhone[] {
    if (!this.looking && Date.now() - (this.held?.at ?? 0) > KNOWN_MS) {
      this.looking = true;
      void this.list(false).catch(() => undefined).finally(() => void (this.looking = false));
    }
    return this.held?.phones ?? [];
  }

  private async look(adb: Adb, device: AdbDevice, made: readonly MadeEmulator[]): Promise<AndroidPhone> {
    const { serial, connection } = device;
    const emulator = /^emulator-\d+$/.test(serial);
    let known = this.read.get(connection);
    if (known === undefined) this.read.set(connection, (known = {}));
    const ask = (args: string[]): Promise<string> => adb.run(args, { serial, timeoutMs: 5_000 }).then((said) => said.toString("utf8").replace(/\r/g, "").trim(), () => "");
    if (emulator && known.made === undefined) {
      const said = (await ask(["emu", "avd", "name"])).split("\n")[0]!;
      if (said !== "" && said !== "OK") known.made = said;
    }
    if (device.state === "device" && known.ready !== true) {
      const [version, booted] = (await ask(["shell", "getprop ro.build.version.release; getprop sys.boot_completed"])).split("\n");
      if (version !== undefined && version !== "") known.android = version;
      known.ready = booted === "1";
    }
    const title = (known.made !== undefined ? (made.find((each) => each.id === known.made)?.title ?? known.made) : device.model) ?? serial;
    const state: PhoneState = device.state === "device" ? (known.ready === true ? "ready" : "starting") : device.state === "unauthorized" || device.state === "authorizing" ? "refusing" : emulator ? "starting" : "offline";
    return {
      name: phoneNameOf(title),
      title,
      kind: emulator ? "emulator" : "phone",
      state,
      serial,
      ...(known.made !== undefined ? { made: known.made } : {}),
      ...(known.android !== undefined ? { android: known.android } : {}),
      ...(state === "refusing" ? { why: "allow USB debugging on its screen" } : state === "offline" ? { why: "it is connected and does not answer: plug it in again" } : {}),
    };
  }

  /** The phone an address or a page names, ready to be used. */
  async find(name: string): Promise<{ phone: AndroidPhone & { serial: string }; adb: Adb }> {
    const adb = this.adb();
    if (adb === undefined) throw new SystemToolRefusal(NO_SDK);
    const phones = await this.list();
    const phone = phones.find((each) => each.name === name.toLowerCase());
    if (phone === undefined) throw new SystemToolRefusal(`no phone here is called '${name}'${phones.length === 0 ? "; there is none" : `: there is ${phones.map((each) => each.name).join(", ")}`}`);
    if (phone.state !== "ready" || phone.serial === undefined)
      throw new SystemToolRefusal(`${phone.title} is ${phone.state === "off" ? "not running: start it in the conversation's Phones tab" : phone.state === "starting" ? "still starting: try again in a moment" : `not ready: ${phone.why}`}`);
    return { phone: phone as AndroidPhone & { serial: string }, adb };
  }

  /** Start an emulator, its screen shown here and in no window of its own. */
  async start(name: string): Promise<void> {
    const sdk = (this.options.sdk ?? findAndroidSdk)();
    const phone = (await this.list()).find((each) => each.name === name);
    if (sdk?.emulator === undefined || phone?.made === undefined) throw new Error(phone === undefined ? `no phone here is called '${name}'` : "Android's emulator is not installed here");
    if (phone.state !== "off") return;
    const { made } = phone;
    this.failed.delete(made);
    const program = spawn(sdk.emulator, ["-avd", made, "-no-window", ...(process.platform === "linux" ? [] : ["-gpu", "host"])], { cwd: homedir(), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    this.starting.set(made, program);
    let said = "";
    const hear = (text: Buffer): void => void (said = `${said}${text.toString("utf8")}`.slice(-4_000));
    program.stdout.on("data", hear);
    program.stderr.on("data", hear);
    const gone = (why: string | undefined): void => {
      if (this.starting.get(made) !== program) return;
      this.starting.delete(made);
      this.failed.set(made, why ?? (/^(?:FATAL|ERROR)\s*\|\s*(.+)$/m.exec(said)?.[1] ?? "it stopped while starting"));
    };
    program.on("error", (e) => gone(e.message));
    program.on("exit", () => gone(undefined));
  }

  /** Stop an emulator, its state kept for the next start as closing its window does. A real phone is not turned off from here. */
  async stop(name: string): Promise<void> {
    const phone = (await this.list()).find((each) => each.name === name);
    if (phone?.kind !== "emulator") throw new Error("only an emulator is stopped from here");
    if (phone.serial !== undefined) await this.adb()!.run(["emu", "kill"], { serial: phone.serial });
    else if (phone.made !== undefined) {
      const program = this.starting.get(phone.made);
      this.starting.delete(phone.made);
      program?.kill();
    }
  }

  /** The phone being shown, until `release`: one session, however many ask. */
  async hold(name: string): Promise<{ session: PhoneSession; release: () => void }> {
    const { phone, adb } = await this.find(name);
    const { serial } = phone;
    let entry = this.shown.get(serial);
    if (entry === undefined) {
      const server = (this.options.server ?? scrcpyServer)();
      if (server === undefined) throw new Error("this build of JaiRA is missing the part that shows a phone");
      const begun = { session: (this.options.startSession ?? startScrcpy)(adb, serial, server), users: 0 };
      const forget = (): void => {
        if (this.shown.get(serial) === begun) this.shown.delete(serial);
      };
      begun.session.then((session) => session.onEnd(forget), forget);
      this.shown.set(serial, (entry = begun));
    }
    const held = entry;
    held.users += 1;
    clearTimeout(held.timer);
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      held.users -= 1;
      if (held.users > 0) return;
      held.timer = setTimeout(() => {
        void held.session.then((session) => session.close(), () => undefined);
      }, LINGER_MS);
      held.timer.unref?.();
    };
    try {
      return { session: await held.session, release };
    } catch (error) {
      release();
      throw error;
    }
  }

  /** A phone as the System tools reach one. */
  backend(name: string): SystemBackend {
    return phoneBackend({
      find: async () => {
        const { phone, adb } = await this.find(name);
        return { adb, serial: phone.serial, title: phone.title };
      },
      withSession: async (use) => {
        const { session, release } = await this.hold(name);
        try {
          return await use(session);
        } finally {
          release();
        }
      },
    });
  }

  close(): void {
    for (const { session, timer } of this.shown.values()) {
      clearTimeout(timer);
      void session.then((each) => each.close(), () => undefined);
    }
    this.shown.clear();
    for (const program of this.starting.values()) program.kill();
    this.starting.clear();
  }
}
