/**
 * JaiRA for Windows (react-native-windows), driven as `driver.mts` drives Electron's window: found by what
 * it says, pressed, typed into and photographed. A feature works in both windows or it is not done
 * (AGENTS.md), and this is how the native one is checked without the person's screen or pointer.
 *
 * What it needs:
 *  - the development build, whose exe takes a test's mouse: `npm run dev:native` has made
 *    `packages/windows/windows/x64/Dev`. It is run from a copy, so a window of the person's own is left be;
 *  - Metro on 8081 serving the checkout to be checked: `npm --workspace @jaira/windows run start`. Where
 *    another session has that one, start it with `-- --port 8099` and set `JAIRA_METRO_PORT=8099`: the copy
 *    is then its own, and asks that port;
 *  - an engine already up on `world.home` (an `App.launch` of the same world): a native window is a client.
 *
 * Things are found in React's tree over Hermes's debugger (Metro relays it), by their accessible name, title
 * or text, and pressed where the native tree says they stand — so a thing drawn under another, or off the
 * window, is not pressed by mistake for being in the tree: {@link NativeApp.press} gives a real pointer.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { World } from "./world.mjs";

const WINDOWS = resolve(import.meta.dirname, "../../windows");
const PORT = Number(process.env["JAIRA_METRO_PORT"] ?? 8081);
const METRO = `http://localhost:${PORT}`;
/** Win32's mouse messages. */
const MOVE = 0x0200;
const DOWN = 0x0201;
const UP = 0x0202;
const RIGHT_DOWN = 0x0204;
const RIGHT_UP = 0x0205;
const WHEEL = 0x020a;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** What a thing is found by: its accessible name (whole, or its start with `starts`), or the text it draws. */
export interface Find {
  label?: string;
  text?: string;
  /** A box to type in. */
  box?: true;
  starts?: boolean;
  /** Also what is drawn and kept from a screen reader (`aria-hidden`): a chip that only decorates. */
  hidden?: true;
  /** The one to take of several, from the end when negative. */
  nth?: number;
}

/** In the window: every host view that matches, on the window, innermost first for a text. Run by Hermes. */
const FINDER = `(function (q) {
  var hook = globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__, out = [], ui = globalThis.nativeFabricUIManager;
  // The window answers before its interface has started: nothing is on it yet.
  if (!hook || !hook.renderers) return "[]";
  var is = function (s, want) { return typeof s === "string" && (q.starts ? s.indexOf(want) === 0 : s === want); };
  /** All a text draws, its nested ones' with it: a match marked in a title is a text within a text. */
  var textOf = function (f) {
    var said = "", stack = f.child ? [f.child] : [];
    while (stack.length) { var c = stack.pop(); if (c.sibling) stack.push(c.sibling); if (c.tag === 6) said += c.memoizedProps; else if (c.child) stack.push(c.child); }
    return said || (f.memoizedProps && typeof f.memoizedProps.children === "string" ? f.memoizedProps.children : "");
  };
  var boxOf = function (f) {
    var node = f.stateNode && (f.stateNode.node || (f.stateNode.canonical && f.stateNode.canonical.node));
    if (!node) return null;
    var b = ui.getBoundingClientRect(node, true);
    return b && b[2] > 0 && b[3] > 0 ? { x: b[0], y: b[1], w: b[2], h: b[3] } : null;
  };
  hook.renderers.forEach(function (_, id) { hook.getFiberRoots(id).forEach(function (root) {
    var stack = [{ f: root.current, dim: false }];
    while (stack.length) {
      var top = stack.pop(), f = top.f;
      for (; f; f = f.sibling) {
        var p = f.memoizedProps, dim = top.dim;
        if (p && typeof p === "object") {
          // A copy kept to be measured (a bar's folded and unfolded faces) is not on the window.
          var style = Object.assign.apply(null, [{}].concat(Array.isArray(p.style) ? p.style.flat(9) : p.style || {}));
          if (p.opacity === 0 || style.opacity === 0 || !q.hidden && (p["aria-hidden"] === true || p.accessibilityElementsHidden === true || p.importantForAccessibility === "no-hide-descendants")) dim = true;
          if (typeof f.type === "string" && !dim) {
            var hit = q.box ? /TextInput$/.test(f.type) : q.label !== undefined ? is(p.accessibilityLabel, q.label) || is(p["aria-label"], q.label) : /Text$|Paragraph$/.test(f.type) && is(textOf(f), q.text) || (/TextInput$/.test(f.type) && !p.value && !p.text && is(p.placeholder, q.text));
            if (hit) { var b = boxOf(f); if (b) out.push({ x: b.x, y: b.y, w: b.w, h: b.h, label: p.accessibilityLabel || p["aria-label"] || null, off: p.accessibilityState && p.accessibilityState.disabled === true || p["aria-disabled"] === true }); }
          }
        }
        if (f.child) stack.push({ f: f.child, dim: dim });
      }
    }
  }); });
  return JSON.stringify(out);
})`;

/** A point of the window's content. */
export interface Point {
  x: number;
  y: number;
}

export interface Found {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string | null;
  off: boolean;
}

/** Metro's port is in react-native-windows' code, as a number it loads (`mov eax|ecx, 8081`), and in no setting. */
function askPort(dll: string): void {
  const code = readFileSync(dll);
  let found = 0;
  for (let at = 0; (at = code.indexOf(Buffer.from([0x91, 0x1f, 0, 0]), at + 1)) > 0; ) {
    if (code[at - 1] !== 0xb8 && code[at - 1] !== 0xb9) continue;
    code.writeUInt32LE(PORT, at);
    found++;
  }
  if (found === 0) throw new Error(`Metro's port was not found in ${dll}`);
  writeFileSync(dll, code);
}

export class NativeApp {
  private id = 0;
  private readonly pending = new Map<number, (reply: { result?: { result?: { value?: unknown }; exceptionDetails?: unknown } }) => void>();
  private readonly answers: ((line: string) => void)[] = [];
  readonly complaints: string[] = [];
  private scale = 1;
  private width = 0;
  private height = 0;

  private constructor(
    private readonly exe: ChildProcess,
    private readonly win32: ChildProcess,
    private readonly out: string,
  ) {}

  /** Open one on `world`'s engine, at a size in points. */
  static async launch(world: World, options: { out: string; width?: number; height?: number; build?: string }): Promise<NativeApp> {
    if (!(await fetch(`${METRO}/status`).then((r) => r.ok, () => false))) throw new Error(`no Metro on ${PORT}: start "npm --workspace @jaira/windows run start" in the checkout to be checked`);
    const build = options.build ?? process.env["JAIRA_NATIVE_BUILD"] ?? join(WINDOWS, "windows/x64/Dev");
    if (!existsSync(join(build, "JaiRA.exe"))) throw new Error(`no development build at ${build}: \`npm run dev:native\` makes one (or name one in JAIRA_NATIVE_BUILD)`);
    const copy = join(tmpdir(), PORT === 8081 ? "jaira-native-check" : `jaira-native-check-${PORT}`);
    if (!existsSync(join(copy, "JaiRA.exe")) || statSync(join(copy, "JaiRA.exe")).mtimeMs !== statSync(join(build, "JaiRA.exe")).mtimeMs) {
      cpSync(build, copy, { recursive: true, preserveTimestamps: true, filter: (from) => !/\.pdb$|WebView2$|[\\/]sourcemaps$/.test(from) });
      if (PORT !== 8081) askPort(join(copy, "Microsoft.ReactNative.dll"));
    }
    mkdirSync(options.out, { recursive: true });
    const seen = new Set((await NativeApp.targets()).map((t) => t.webSocketDebuggerUrl));
    const exe = spawn(join(copy, "JaiRA.exe"), [], {
      cwd: copy,
      // Never an engine of its own, and never the person's: only the world's.
      env: { ...process.env, JAIRA_HOME: world.home, JAIRA_ENGINE_COMMAND: "cmd.exe /c exit 1", JAIRA_JS: "dev", JAIRA_DEBUGGER: "on" },
      stdio: "ignore",
    });
    const win32 = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(import.meta.dirname, "nativeWindow.ps1")], { stdio: ["pipe", "pipe", "inherit"] });
    const app = new NativeApp(exe, win32, options.out);
    let rest = "";
    const ready = new Promise<string>((r) => app.answers.push(r));
    win32.stdout!.on("data", (d: Buffer) => {
      const lines = (rest + String(d)).split(/\r?\n/);
      rest = lines.pop()!;
      for (const line of lines) app.answers.shift()?.(line);
    });
    try {
      await ready;
      await app.until(async () => (await app.ask(`window ${exe.pid}`)) !== "none", "the native window", 60);
      await app.resize(options.width ?? 1280, options.height ?? 860);
      let url: string | undefined;
      await app.until(async () => (url = (await NativeApp.targets()).map((t) => t.webSocketDebuggerUrl).find((u) => !seen.has(u))) !== undefined, "its debugger", 90);
      const WebSocket = createRequire(join(WINDOWS, "package.json"))("ws") as new (url: string, options: object) => { on(e: string, f: (d: unknown) => void): void; send(s: string): void };
      const ws = new WebSocket(url!, { headers: { Origin: METRO } });
      await new Promise<void>((done, fail) => (ws.on("open", () => done()), ws.on("error", (e) => fail(e as Error))));
      ws.on("message", (d) => {
        const m = JSON.parse(String(d)) as { id?: number; method?: string; params?: { type?: string; args?: { value?: unknown; description?: string }[] } };
        if (m.id !== undefined) app.pending.get(m.id)?.(m as never);
        else if (m.method === "Runtime.consoleAPICalled" && m.params?.type === "error") app.complaints.push((m.params.args ?? []).map((a) => String(a.value ?? a.description ?? "")).join(" ").slice(0, 400));
      });
      app.say = (s) => ws.send(s);
      void app.cdp("Runtime.enable");
    } catch (e) {
      app.close();
      throw e;
    }
    return app;
  }

  private say: (s: string) => void = () => undefined;
  private static async targets(): Promise<{ webSocketDebuggerUrl: string }[]> {
    return fetch(`${METRO}/json/list`).then((r) => r.json() as Promise<{ webSocketDebuggerUrl: string }[]>, () => []);
  }

  private cdp(method: string, params: object = {}): Promise<{ result?: { result?: { value?: unknown }; exceptionDetails?: unknown } }> {
    const id = ++this.id;
    return new Promise((done, fail) => {
      const late = setTimeout(() => (this.pending.delete(id), fail(new Error(`the native window did not answer ${method} in 20 s`))), 20_000);
      this.pending.set(id, (reply) => (clearTimeout(late), this.pending.delete(id), done(reply)));
      this.say(JSON.stringify({ id, method, params }));
    });
  }

  private ask(command: string): Promise<string> {
    return new Promise((done) => (this.answers.push(done), this.win32.stdin!.write(`${command}\n`)));
  }

  async evaluate<T>(expression: string): Promise<T> {
    const reply = await this.cdp("Runtime.evaluate", { expression, returnByValue: true });
    if (reply.result?.exceptionDetails !== undefined) throw new Error(`the native window threw: ${JSON.stringify(reply.result.exceptionDetails).slice(0, 600)}`);
    return reply.result?.result?.value as T;
  }

  /** What matches and stands on the window, top to bottom. */
  async find(what: Find): Promise<Found[]> {
    const all = JSON.parse(await this.evaluate<string>(`${FINDER}(${JSON.stringify(what)})`)) as Found[];
    // The part of it that is on the window: a box may run on under the window's edge.
    return all
      .map((b) => {
        const [x, y] = [Math.max(0, b.x), Math.max(0, b.y)];
        return { ...b, x, y, w: Math.min(this.width, b.x + b.w) - x, h: Math.min(this.height, b.y + b.h) - y };
      })
      .filter((b) => b.w > 1 && b.h > 1)
      .sort((a, b) => a.y - b.y || a.x - b.x);
  }

  async until(ok: () => Promise<boolean>, what: string, seconds = 30): Promise<void> {
    const end = Date.now() + seconds * 1000;
    while (Date.now() < end) {
      if (this.exe.exitCode !== null) throw new Error(`JaiRA for Windows ended (${this.exe.exitCode}) before ${what}`);
      if (await ok()) return;
      await sleep(200);
    }
    throw new Error(`still waiting for ${what} after ${seconds} s`);
  }

  /** Every text in the window, as React holds it: what to read where a wait ran out. */
  words(): Promise<string> {
    return this.evaluate<string>(`(function () {
      var hook = globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__, said = [];
      hook.renderers.forEach(function (_, id) { hook.getFiberRoots(id).forEach(function (root) {
        var stack = [root.current];
        while (stack.length) for (var f = stack.pop(); f; f = f.sibling) { if (f.tag === 6) said.push(f.memoizedProps); if (f.child) stack.push(f.child); }
      }); });
      return said.join(" | ");
    })()`);
  }

  shows(text: string): Promise<boolean> {
    return this.find({ text, starts: true }).then((found) => found.length > 0);
  }

  async says(text: string, seconds?: number): Promise<void> {
    await this.until(() => this.shows(text), `"${text}"`, seconds);
  }

  /** Where what matches stands, once it has stood still: a bar still laying itself out moves the thing from under the pointer. */
  async place(what: Find): Promise<Found> {
    let at: Found | undefined;
    let still = 0;
    await this.until(async () => {
      const was = at;
      at = (await this.find(what)).at(what.nth ?? 0);
      still = at !== undefined && was !== undefined && at.x === was.x && at.y === was.y && at.w === was.w ? still + 1 : 0;
      return still >= 2;
    }, `${what.label ?? what.text ?? "a box"} to press`, 20);
    return at!;
  }

  /** The middle of what matches, or the point itself. */
  private async at(where: Find | Point): Promise<Point> {
    if ("x" in where) return where;
    const box = await this.place(where);
    return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  }

  /** A mouse message at a point of the content: `held` is what is down with it (1 left, 2 right), or the wheel's turn. */
  async mouse(message: number, at: Point, held = 0): Promise<void> {
    await this.ask(`mouse ${Math.round(at.x * this.scale)} ${Math.round(at.y * this.scale)} ${message} ${held}`);
    await sleep(60);
  }

  /** A press on the page (a web view, an island) that stands there, or a drag over it through the points given. */
  async pagePress(from: Point, through: Point[] = []): Promise<void> {
    const tell = async (message: number, at: Point, held = 0): Promise<void> => {
      const said = await this.ask(`page ${Math.round(at.x * this.scale)} ${Math.round(at.y * this.scale)} ${message} ${held}`);
      if (said !== "ok") throw new Error(`the page there does not take the pointer: ${said}`);
      await sleep(16);
    };
    await tell(MOVE, from);
    await tell(DOWN, from, 1);
    let last = from;
    for (const next of through) {
      for (let i = 1; i <= 8; i++) await tell(MOVE, { x: last.x + ((next.x - last.x) * i) / 8, y: last.y + ((next.y - last.y) * i) / 8 }, 1);
      last = next;
    }
    await tell(UP, last);
    await sleep(350);
  }

  /** The wheel over a page: `turns` notches, down it when positive. */
  async pageWheel(at: Point, turns: number): Promise<void> {
    for (let i = 0; i < Math.abs(turns); i++) {
      await this.ask(`page ${Math.round(at.x * this.scale)} ${Math.round(at.y * this.scale)} ${WHEEL} ${((turns > 0 ? -120 : 120) << 16) >>> 0}`);
      await sleep(60);
    }
  }

  /** Letters typed to the page last pressed, as keys. */
  async pageType(text: string): Promise<void> {
    for (const letter of text) {
      const said = await this.ask(`pagekey ${letter.toUpperCase().charCodeAt(0)} ${letter.charCodeAt(0)}`);
      if (said !== "ok") throw new Error(`the page has no window for keys: ${said}`);
      await sleep(40);
    }
  }

  /** Press what matches, as a pointer does: over it, down, up. */
  async press(what: Find | Point): Promise<void> {
    const at = await this.at(what);
    await this.mouse(MOVE, at);
    await this.mouse(DOWN, at, 1);
    await this.mouse(UP, at);
    await sleep(350);
  }

  async rightPress(what: Find | Point): Promise<void> {
    const at = await this.at(what);
    await this.mouse(MOVE, at);
    await this.mouse(RIGHT_DOWN, at, 2);
    await this.mouse(RIGHT_UP, at);
    await sleep(350);
  }

  /** Two presses close enough to be a double-click. */
  async doublePress(what: Find | Point): Promise<void> {
    const at = await this.at(what);
    await this.mouse(MOVE, at);
    // Sent one after another, not waited between: a double press has 300 ms or so to be one.
    const [x, y] = [Math.round(at.x * this.scale), Math.round(at.y * this.scale)];
    for (let i = 0; i < 2; i++) {
      await this.ask(`mouse ${x} ${y} ${DOWN} 1`);
      await this.ask(`mouse ${x} ${y} ${UP} 0`);
    }
    await sleep(350);
  }

  /** The pointer over what matches, and left there. */
  async hover(what: Find | Point): Promise<void> {
    const at = await this.at(what);
    await this.mouse(MOVE, { x: at.x - 2, y: at.y });
    await this.mouse(MOVE, at);
    await sleep(350);
  }

  /** The wheel over a point: `turns` notches, down the page when positive; `ctrl` with Control held. */
  async wheel(at: Point, turns: number, ctrl = false): Promise<void> {
    await this.mouse(MOVE, at);
    for (let i = 0; i < Math.abs(turns); i++) await this.mouse(WHEEL, at, ((turns > 0 ? -120 : 120) & 0xffff) * 0x10000 + (ctrl ? 8 : 0));
    await sleep(350);
  }

  /**
   * The button held on `from` and carried over `through`, let go on the last of them once `hold` has
   * looked at it. The press is a real pointer's; the way it goes is told to the script as
   * `JairaHost.trackMouse` tells it (`jairaMouseTrack`), since that one reads the person's own mouse.
   */
  async drag(from: Find | Point, through: (Find | Point)[], hold?: () => Promise<void>): Promise<void> {
    const start = await this.at(from);
    const to: Point[] = [];
    for (const one of through) to.push(await this.at(one));
    const tell = (phase: "move" | "up", p: Point): Promise<void> => this.evaluate(`globalThis.__jairaDrag.emit("jairaMouseTrack", ${JSON.stringify({ phase, x: p.x, y: p.y })})`);
    await this.evaluate(`(function () {
      if (globalThis.__jairaDrag) return;
      var emitter;
      __r.getModules().forEach(function (m) {
        if (m.isInitialized && /RCTDeviceEventEmitter\\.js$/.test(m.verboseName || "")) emitter = m.publicModule.exports.default;
      });
      // The window's own word of the person's mouse is not heard, only this script's.
      var emit = emitter.emit.bind(emitter);
      emitter.emit = function (name) {
        if (name !== "jairaMouseTrack") return emit.apply(null, arguments);
      };
      globalThis.__jairaDrag = { emit: emit };
    })()`);
    await this.mouse(MOVE, start);
    await this.mouse(DOWN, start, 1);
    let last = start;
    for (const next of to) {
      for (let i = 1; i <= 8; i++) {
        await tell("move", { x: last.x + ((next.x - last.x) * i) / 8, y: last.y + ((next.y - last.y) * i) / 8 });
        await sleep(16);
      }
      last = next;
    }
    await sleep(300);
    await hold?.();
    await tell("up", last);
    await this.mouse(UP, last);
    await sleep(350);
  }

  /** The size of the tooltip showing once the pointer has rested ({@link hover}) — its words are drawn, not a window's text — or null with none. */
  async tooltip(): Promise<string | null> {
    await sleep(1200);
    const said = await this.ask(`tooltip ${this.exe.pid}`);
    return said === "none" ? null : said;
  }

  /** The box with these words before its text is (`placeholder`) given the keyboard, and typed into: as a pointer in it, which only the window in front keeps. */
  async typeInto(placeholder: string, text: string): Promise<void> {
    const took = await this.evaluate<boolean>(`(function (want) {
      var hook = globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__, took = false;
      hook.renderers.forEach(function (_, id) { hook.getFiberRoots(id).forEach(function (root) {
        var stack = [root.current];
        while (stack.length) for (var f = stack.pop(); f; f = f.sibling) {
          var p = f.memoizedProps, node = f.stateNode && f.stateNode.canonical && f.stateNode.canonical.publicInstance;
          if (typeof f.type === "string" && /TextInput$/.test(f.type) && p.placeholder && p.placeholder.indexOf(want) === 0 && node) {
            var b = node.getBoundingClientRect();
            if (b.width > 0) { node.focus(); took = true; }
          }
          if (f.child) stack.push(f.child);
        }
      }); });
      return took;
    })(${JSON.stringify(placeholder)})`);
    if (!took) throw new Error(`no box says "${placeholder}"`);
    await sleep(200);
    await this.type(text);
  }

  async type(text: string): Promise<void> {
    for (const c of text) if ((await this.ask(`char ${c.codePointAt(0)}`)) !== "ok") throw new Error("nothing in the native window has the keyboard");
    await sleep(300);
  }

  /** The file dialog a press has opened, given this file and told to open it. */
  async pickFile(path: string): Promise<void> {
    await this.until(async () => (await this.ask(`pick ${this.exe.pid} ${path}`)) === "ok", "the file dialog");
    await sleep(600);
  }

  /** A key by its virtual code: 13 Enter, 27 Escape. */
  async key(code: number): Promise<void> {
    await this.ask(`key ${code}`);
    await sleep(300);
  }

  /** The same with Control held. */
  async ctrlKey(code: number): Promise<void> {
    const said = await this.ask(`ctrlkey ${code}`);
    if (said !== "ok") throw new Error(`the native window took no key: ${said}`);
    await sleep(300);
  }

  async resize(width: number, height: number): Promise<void> {
    await this.ask(`size ${width} ${height}`);
    await sleep(500);
    const [, scale, w, h] = (await this.ask(`window ${this.exe.pid}`)).split(" ").map(Number);
    this.scale = scale!;
    this.width = w! / scale!;
    this.height = h! / scale!;
  }

  async shot(name: string): Promise<void> {
    await sleep(400);
    const said = await this.ask(`shot ${join(this.out, `${name}.png`)}`);
    if (said !== "ok") throw new Error(`no picture of the native window: ${said}`);
  }

  /** Ended at once: closed politely, a window may stop the engine it is a client of. */
  close(): void {
    this.exe.kill("SIGKILL");
    this.win32.stdin?.end();
    this.win32.kill();
  }
}
