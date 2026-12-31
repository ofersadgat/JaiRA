/**
 * A phone as the System tools reach one (decision 0039): the same tools, over another backend. What a
 * phone has is a screen, apps and a little to say of itself; the rest of the tools refuse one before
 * anybody is asked (`PHONE_TOOLS`), and refuse here too.
 */
import { setTimeout as wait } from "node:timers/promises";
import { androidKey } from "@jaira/shared";
import type { JsonValue } from "@declarative-ai/json";
import { SystemToolRefusal, type InputDone, type InputOptions, type InputStep, type OpenRequest, type ScreenElement, type ScreenPicture, type ScreenTextRequest, type ScreenshotRequest, type SoftwareRow, type SystemBackend, type WindowRow } from "../system/types";
import { quoted, type Adb } from "./adb";
import { encodePng, readScreencap, scaled } from "./picture";
import type { PhoneSession } from "./scrcpy";

export interface PhoneReach {
  /** Where it is now, asked for each time it is used: it is unplugged, and comes back as another serial. Rejects, saying why, when it cannot be used. */
  find(): Promise<{ adb: Adb; serial: string; title: string }>;
  /** The phone being shown, for as long as `use` runs: the same one a person may be watching. */
  withSession<T>(use: (session: PhoneSession) => Promise<T>): Promise<T>;
}

/** An app open on the phone, from `am stack list`: its task is what brings it back, so it stands for a window. */
export function parseTasks(text: string): Array<{ task: number; app: string; activity: string; visible: boolean; bounds: WindowRow["bounds"] }> {
  const out: ReturnType<typeof parseTasks> = [];
  for (const line of text.split("\n")) {
    const at = /^\s*taskId=(\d+): ([\w.]+)\/(\S+) bounds=\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\].*?visible=(true|false)/.exec(line);
    if (at === null) continue;
    const [left, top, right, bottom] = at.slice(4, 8).map(Number) as [number, number, number, number];
    out.push({ task: Number(at[1]), app: at[2]!, activity: at[3]!, visible: at[8] === "true", bounds: { x: left, y: top, width: right - left, height: bottom - top } });
  }
  return out;
}

/** The apps a person can start, as `package/activity`. */
export const parseLaunchers = (text: string): string[] => [...text.matchAll(/^\s+([\w.]+\/[\w.$]+)\s*$/gm)].map((each) => each[1]!);

/** The app a name means: its package whole, or the one whose package has that word in it. */
export function launcherFor(name: string, launchers: readonly string[]): string {
  const want = name.trim().toLowerCase();
  const packageOf = (each: string): string => each.slice(0, each.indexOf("/")).toLowerCase();
  const whole = launchers.filter((each) => packageOf(each) === want || each.toLowerCase() === want);
  if (whole.length > 0) return whole[0]!;
  const word = want.replace(/[^a-z0-9]/g, "");
  const named = word === "" ? [] : launchers.filter((each) => packageOf(each).split(".").some((part) => part.replace(/_/g, "") === word));
  const near = named.length > 0 || word === "" ? named : launchers.filter((each) => packageOf(each).includes(word));
  if (near.length === 1) return near[0]!;
  if (near.length > 1) throw new SystemToolRefusal(`'${name}' could be ${near.map((each) => each.slice(0, each.indexOf("/"))).join(", ")}: name one`);
  throw new SystemToolRefusal(`no app '${name}' on this phone: list_programs says what there is, and an app is named by its package`);
}

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (text: string): string =>
  text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex?: string, dec?: string, name?: string) => (hex !== undefined ? String.fromCodePoint(parseInt(hex, 16)) : dec !== undefined ? String.fromCodePoint(Number(dec)) : (ENTITY[name!] ?? all)));

/** What the phone's screen says it shows, from `uiautomator dump`. Never what a password box holds. */
export function parseScreen(xml: string): ScreenElement[] {
  const out: ScreenElement[] = [];
  for (const [, inside] of xml.matchAll(/<node ([^>]*)>/g)) {
    const at = (name: string): string => plain(new RegExp(`(?:^| )${name}="([^"]*)"`).exec(inside!)?.[1] ?? "").trim();
    const secret = at("password") === "true";
    const text = (secret ? at("content-desc") : at("text") || at("content-desc") || at("hint")) || (secret ? "(password)" : "");
    const bounds = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/.exec(at("bounds"));
    if (text === "" || bounds === null) continue;
    const [left, top, right, bottom] = bounds.slice(1).map(Number) as [number, number, number, number];
    if (right <= left || bottom <= top) continue;
    const kind = at("class").split(".").pop()!.toLowerCase();
    out.push({ kind: kind === "edittext" ? "edit" : kind === "textview" ? "text" : kind === "imagebutton" ? "button" : kind || "element", text, x: Math.round((left + right) / 2), y: Math.round((top + bottom) / 2) });
  }
  return out;
}

const TAP_MS = 40;
const HOLD_MS = 700;

export function phoneBackend(phone: PhoneReach): SystemBackend {
  const shell = (line: string): Promise<string> => phone.find().then(({ adb, serial }) => adb.shell(serial, line));
  const bytes = (line: string): Promise<Buffer> => phone.find().then(({ adb, serial }) => adb.run(["exec-out", line], { serial, timeoutMs: 20_000 }));
  const cannot = (what: string) => (): Promise<never> => Promise.reject(new SystemToolRefusal(`${what} on a phone`));
  const tasks = async (): Promise<ReturnType<typeof parseTasks>> => parseTasks(await shell("am stack list"));
  const screen = async (): Promise<{ width: number; height: number }> => {
    const head = await bytes("screencap | head -c 8");
    return { width: head.readUInt32LE(0), height: head.readUInt32LE(4) };
  };

  return {
    os: "android",
    readSystem: async (about) => {
      if (about !== "summary") throw new SystemToolRefusal("a phone says only its summary: `about` is 'summary'");
      const [maker, model, version, api, battery, size] = (await shell("getprop ro.product.manufacturer; getprop ro.product.model; getprop ro.build.version.release; getprop ro.build.version.sdk; dumpsys battery | grep -m 1 ' level:'; wm size | tail -n 1")).split("\n");
      return { phone: (await phone.find()).title, maker: maker ?? "", model: model ?? "", os: `Android ${version ?? ""}`, api_level: Number(api), battery_percent: Number(/\d+/.exec(battery ?? "")?.[0] ?? NaN) || null, screen: /\d+x\d+/.exec(size ?? "")?.[0] ?? null };
    },
    power: cannot("power does nothing"),
    // None of its programs is JaiRA's, and none is told.
    processes: () => Promise.resolve([]),
    stopProcess: cannot("no process is stopped"),
    services: cannot("there are no services"),
    controlService: cannot("there are no services"),
    software: async (kind): Promise<SoftwareRow[]> => {
      if (kind !== "programs" && kind !== "apps") throw new SystemToolRefusal("a phone lists its apps: `kind` is 'apps'");
      const own = new Set((await shell("pm list packages -3")).split("\n").map((line) => line.replace(/^package:/, "").trim()));
      const seen = new Set<string>();
      return parseLaunchers(await launchers()).flatMap((each) => {
        const id = each.slice(0, each.indexOf("/"));
        if (seen.has(id)) return [];
        seen.add(id);
        return [{ name: id, id, kind: "app" as const, ...(own.has(id) ? {} : { publisher: "came with the phone" }) }];
      });
    },
    installSoftware: cannot("nothing is installed by this tool"),
    readSettings: cannot("no settings are read"),
    writeSettings: cannot("no settings are written"),
    readClipboard: cannot("the clipboard is not read"),
    writeClipboard: cannot("the clipboard is not written"),

    windows: async () => {
      const open = await tasks();
      const front = open.find((each) => each.visible);
      return open.map((each) => ({ window_id: each.task, title: each.activity.split(".").pop()!, app: each.app, pid: 0, focused: each === front, minimized: !each.visible, bounds: each.bounds }));
    },

    openApp: async (request: OpenRequest): Promise<JsonValue> => {
      if (request.action === "launch") return start(`-n ${quoted(launcherFor(request.app ?? "", parseLaunchers(await launchers())))}`);
      if (request.action === "open") {
        const link = request.target ?? "";
        if (!/^[a-z][a-z0-9+.-]+:/i.test(link)) throw new SystemToolRefusal("a phone opens links, and holds none of this machine's files: give `target` as a link");
        return start(`-a android.intent.action.VIEW -d ${quoted(link)}${request.app !== undefined ? ` ${quoted(launcherFor(request.app, parseLaunchers(await launchers())).split("/")[0]!)}` : ""}`);
      }
      const at = (await tasks()).find((each) => each.task === request.windowId);
      if (at === undefined) throw new SystemToolRefusal(`no app is open as ${request.windowId}: list_windows says what is`);
      if (request.action === "close") {
        await shell(`am force-stop ${quoted(at.app)}`);
        return { closed: at.app };
      }
      return start(`-n ${quoted(launcherFor(at.app, parseLaunchers(await launchers())))}`);
    },

    screenshot: async (request: ScreenshotRequest): Promise<ScreenPicture> => {
      if (request.windowId !== undefined) throw new SystemToolRefusal("a phone shows one app at a time: take the picture without `window_id`, after open_app focus");
      const whole = readScreencap(await bytes("screencap"));
      const small = scaled(whole, request.maxSide);
      return { png: encodePng(small), width: small.width, height: small.height, region: { x: 0, y: 0, width: whole.width, height: whole.height } };
    },

    screenText: async (request: ScreenTextRequest) => {
      const xml = (await bytes("uiautomator dump /dev/tty")).toString("utf8");
      // It waits for the screen to hold still, and one that never does is not told.
      if (!xml.includes("<hierarchy")) throw new SystemToolRefusal("the phone could not say what it shows, as when something on it keeps moving: take the picture");
      const all = parseScreen(xml);
      return { elements: all.slice(0, request.limit), more: all.length > request.limit };
    },

    input: async (steps, _guarded, options) => phone.withSession(async (session) => control(session, steps, await screen(), options)),
  };

  function launchers(): Promise<string> {
    return shell("cmd package query-activities --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER");
  }

  async function start(what: string): Promise<JsonValue> {
    const said = await shell(`am start ${what}`);
    const wrong = /^Error: (.+)$/m.exec(said)?.[1];
    if (wrong !== undefined) throw new SystemToolRefusal(wrong);
    return { opened: /cmp=(\S+)/.exec(said)?.[1] ?? true };
  }
}

/** `control_input`'s steps as touches. A finger has one button: a right click is the touch held, which is what opens a menu there. */
export async function control(session: PhoneSession, steps: readonly InputStep[], screen: { width: number; height: number }, options: InputOptions = {}): Promise<InputDone> {
  let at = options.pointer;
  const { signal } = options;
  const pause = (ms: number): Promise<void> => wait(ms, undefined, signal !== undefined ? { signal } : {}).then(() => undefined, () => Promise.reject(new SystemToolRefusal("stopped")));
  const point = (step: { x?: number; y?: number }, n: number): { x: number; y: number } => {
    if (step.x !== undefined && step.y !== undefined) at = { x: step.x, y: step.y };
    if (at === undefined) throw new SystemToolRefusal(`step ${n}: say where, as \`x\` and \`y\``);
    return at;
  };
  const touch = (action: "down" | "move" | "up", where: { x: number; y: number }): void => session.send({ type: "touch", action, id: 0, x: Math.min(1, where.x / screen.width), y: Math.min(1, where.y / screen.height) });
  const tap = async (where: { x: number; y: number }, ms: number): Promise<void> => {
    touch("down", where);
    try {
      await pause(ms);
    } finally {
      touch("up", where);
    }
  };
  for (const [i, step] of steps.entries()) {
    if (signal?.aborted === true) throw new SystemToolRefusal("stopped");
    if (session.ended) throw new Error("the phone was disconnected");
    const n = i + 1;
    switch (step.action) {
      case "mouse_move":
        point(step, n);
        break;
      case "left_click":
      case "double_click":
      case "triple_click": {
        if ("keys" in step && step.keys !== undefined) throw new SystemToolRefusal(`step ${n}: no key is held during a touch`);
        const where = point(step, n);
        for (let left = step.action === "left_click" ? 1 : step.action === "double_click" ? 2 : 3; left > 0; left -= 1) {
          await tap(where, TAP_MS);
          if (left > 1) await pause(80);
        }
        break;
      }
      case "right_click":
        await tap(point(step, n), HOLD_MS);
        break;
      case "middle_click":
        throw new SystemToolRefusal(`step ${n}: a phone has no middle button`);
      case "left_mouse_down":
        touch("down", point({}, n));
        break;
      case "left_mouse_up":
        touch("up", point({}, n));
        break;
      case "left_click_drag": {
        const to = { x: step.x, y: step.y };
        touch("down", step.from);
        try {
          for (let part = 1; part <= 20; part += 1) {
            await pause(16);
            touch("move", { x: step.from.x + ((to.x - step.from.x) * part) / 20, y: step.from.y + ((to.y - step.from.y) * part) / 20 });
          }
          // Held a moment where it ends, so that the drag is let go there and not thrown.
          await pause(120);
        } finally {
          touch("up", to);
        }
        at = to;
        break;
      }
      case "scroll": {
        const where = point(step, n);
        const [dx, dy] = step.direction === "up" ? [0, 1] : step.direction === "down" ? [0, -1] : step.direction === "left" ? [1, 0] : [-1, 0];
        for (let left = step.amount; left > 0; left -= 1) {
          session.send({ type: "scroll", x: Math.min(1, where.x / screen.width), y: Math.min(1, where.y / screen.height), dx: dx!, dy: dy! });
          await pause(30);
        }
        break;
      }
      case "type":
        session.send({ type: "text", text: step.text });
        break;
      case "key":
      case "hold_key":
        if (androidKey(step.keys) === undefined) throw new SystemToolRefusal(`step ${n}: '${step.keys}' is no key a phone has — besides a keyboard's there are back, home, recents, power, volumeup and volumedown`);
        if (step.action === "key") session.send({ type: "key", keys: step.keys });
        else {
          session.send({ type: "key", keys: step.keys, action: "down" });
          try {
            await pause(step.seconds * 1000);
          } finally {
            session.send({ type: "key", keys: step.keys, action: "up" });
          }
        }
        break;
      case "wait":
        await pause(step.seconds * 1000);
        break;
      case "cursor_position":
        break;
    }
    // Enough for the phone to take one step before the next.
    if (i < steps.length - 1) await pause(50);
  }
  return at !== undefined ? { cursor: at } : {};
}
