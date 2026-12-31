/**
 * Android's own tools, as far as showing and controlling a phone needs them (decision 0039): where the SDK
 * is, what `adb` says is connected, which emulators exist, and running one command.
 *
 * Nothing here is installed by JaiRA. A machine without the SDK holds no phones, and is told where to get it.
 */
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createConnection } from "node:net";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";

export interface AndroidSdk {
  adb: string;
  /** The emulator, when it is installed. */
  emulator?: string;
  home?: string;
}

const EXE = process.platform === "win32" ? ".exe" : "";

/** The SDK: where the environment says, then where Android Studio puts it, then an `adb` on the path. */
export function findAndroidSdk(env: NodeJS.ProcessEnv = process.env, home = homedir()): AndroidSdk | undefined {
  const homes = [env["ANDROID_HOME"], env["ANDROID_SDK_ROOT"], env["LOCALAPPDATA"] !== undefined ? join(env["LOCALAPPDATA"], "Android", "Sdk") : undefined, join(home, "Library", "Android", "sdk"), join(home, "Android", "Sdk")];
  for (const at of homes) {
    if (at === undefined || at === "") continue;
    const adb = join(at, "platform-tools", `adb${EXE}`);
    if (existsSync(adb)) return withEmulator(adb, at);
  }
  for (const dir of (env["PATH"] ?? env["Path"] ?? "").split(delimiter)) {
    const adb = dir === "" ? "" : join(dir, `adb${EXE}`);
    if (adb !== "" && existsSync(adb)) return basename(dirname(adb)) === "platform-tools" ? withEmulator(adb, dirname(dirname(adb))) : { adb };
  }
  return undefined;
}

function withEmulator(adb: string, home: string): AndroidSdk {
  const emulator = join(home, "emulator", `emulator${EXE}`);
  return { adb, home, ...(existsSync(emulator) ? { emulator } : {}) };
}

/** An emulator that has been made on this machine, running or not. */
export interface MadeEmulator {
  /** What the emulator program calls it. */
  id: string;
  title: string;
}

export function madeEmulators(env: NodeJS.ProcessEnv = process.env, home = homedir()): MadeEmulator[] {
  const dir = env["ANDROID_AVD_HOME"] ?? join(env["ANDROID_USER_HOME"] ?? join(home, ".android"), "avd");
  let files: string[];
  try {
    files = readdirSync(dir).filter((name) => name.endsWith(".ini"));
  } catch {
    return [];
  }
  return files.flatMap((file) => {
    const id = file.slice(0, -4);
    try {
      // The folder holds other files of the emulator's too: one that says where a phone is kept is a phone's.
      const at = /^path\s*=(.+)$/m.exec(readFileSync(join(dir, file), "utf8"))?.[1]?.trim();
      if (at === undefined) return [];
      const title = /^avd\.ini\.displayname\s*=(.+)$/m.exec(readFileSync(join(at, "config.ini"), "utf8"))?.[1]?.trim();
      return [{ id, title: title ?? id.replace(/_/g, " ") }];
    } catch {
      return [];
    }
  });
}

/** One line of `adb devices -l`. */
export interface AdbDevice {
  serial: string;
  state: string;
  model?: string;
  /** Changes each time it is connected, so what was read of it is read again. */
  connection: string;
}

export function parseDevices(text: string): AdbDevice[] {
  const out: AdbDevice[] = [];
  for (const line of text.split(/\r?\n/)) {
    const parts = /^(\S+)\s+(device|offline|unauthorized|authorizing|connecting|recovery|sideload|bootloader|no permissions)\b(.*)$/.exec(line.trim());
    if (parts === null) continue;
    const model = /\bmodel:(\S+)/.exec(parts[3]!)?.[1];
    out.push({ serial: parts[1]!, state: parts[2]!, connection: `${parts[1]} ${/\btransport_id:(\d+)/.exec(parts[3]!)?.[1] ?? ""}`, ...(model !== undefined ? { model: model.replace(/_/g, " ") } : {}) });
  }
  return out;
}

export interface AdbRun {
  serial?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export class Adb {
  constructor(readonly sdk: AndroidSdk) {}

  run(args: readonly string[], options: AdbRun = {}): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      execFile(
        this.sdk.adb,
        [...(options.serial !== undefined ? ["-s", options.serial] : []), ...args],
        // From the person's own folder: the server `adb` leaves running keeps the folder it was started in, which
        // on Windows could then not be renamed or deleted.
        { cwd: homedir(), encoding: "buffer", windowsHide: true, timeout: options.timeoutMs ?? 15_000, maxBuffer: 128 * 1024 * 1024, ...(options.signal !== undefined ? { signal: options.signal } : {}) },
        (error, stdout, stderr) => {
          if (error === null) return resolve(stdout);
          const said = stderr.toString("utf8").replace(/^adb(\.exe)?: /, "").trim() || stdout.toString("utf8").trim();
          reject(new Error((error as { killed?: boolean }).killed === true && said === "" ? "the phone did not answer" : said || error.message));
        },
      );
    });
  }

  /** A command line in the phone's shell. Quote what goes in it with {@link quoted}. */
  async shell(serial: string, line: string, options: Omit<AdbRun, "serial"> = {}): Promise<string> {
    return (await this.run(["shell", line], { ...options, serial })).toString("utf8").replace(/\r\n/g, "\n");
  }

  /** What is connected. `start: false` asks only a server already running: listing must not start one for a person who uses no phone. */
  async devices(start: boolean): Promise<AdbDevice[]> {
    if (start) return parseDevices((await this.run(["devices", "-l"], { timeoutMs: 20_000 })).toString("utf8"));
    return parseDevices((await askServer("host:devices-l")) ?? "");
  }
}

/** For the phone's shell: one word, whatever is in it. */
export const quoted = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

/** One question to the adb server that is running, in its own protocol; undefined when none is. */
export function askServer(request: string, port = Number(process.env["ANDROID_ADB_SERVER_PORT"]) || 5037): Promise<string | undefined> {
  return new Promise((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    const parts: Buffer[] = [];
    const end = (answer: string | undefined): void => {
      socket.destroy();
      resolve(answer);
    };
    socket.setTimeout(2_000, () => end(undefined));
    socket.on("connect", () => void socket.write(`${request.length.toString(16).padStart(4, "0")}${request}`));
    socket.on("data", (part: Buffer) => void parts.push(part));
    socket.on("error", () => end(undefined));
    socket.on("end", () => {
      const all = Buffer.concat(parts).toString("utf8");
      end(all.startsWith("OKAY") ? all.slice(8) : undefined);
    });
  });
}
