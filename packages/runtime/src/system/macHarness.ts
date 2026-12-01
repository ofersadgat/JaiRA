/**
 * The app harness on macOS (decision 0019 §The harness, macOS): what `open_app` launches and opens is
 * JaiRA's, and quits when JaiRA does.
 *
 * - **A Chromium browser or an Electron app is JaiRA's child**, started from its bundle's executable:
 *   a browser with a profile of its own under JaiRA's, the switches that keep it drawing while covered
 *   and a DevTools pipe on its descriptors 3 and 4 that only JaiRA holds ({@link DevtoolsPipe}); an
 *   Electron app with the drawing switches. One that ends at once handed off to a copy already running.
 * - **Any other app starts through Launch Services** (`open`), as macOS starts apps — a second copy of
 *   a Mac app started by hand is not one it expects — and is JaiRA's when it was not running before:
 *   the new process of that bundle is quit when JaiRA quits. An app already running only took the
 *   request, and stays.
 * - **Quitting.** On a quit each app is asked to quit as Command-Q asks (`NSRunningApplication.terminate`),
 *   and what is left after the grace is ended. macOS has no job that ends with its holder, so a
 *   {@link Watchdog} — a shell outside the engine's process group, reading the engine's pipe — ends what
 *   JaiRA started when that pipe closes without a word: the engine crashed or was killed.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { posix } from "node:path";
import type { Readable, Writable } from "node:stream";
import { createLogger } from "@declarative-ai/log";
import type { JsonValue } from "@declarative-ai/exec";
import { chromiumPlan, DRAW_COVERED, type HarnessStarted, type LaunchPlan } from "./harness";
import { SystemToolRefusal, type OpenRequest } from "./types";

const log = createLogger("jaira.runtime.harness.mac");

/** Chromium browsers by bundle identifier, and the name of their own profile under JaiRA's (as on Windows). */
export const MAC_CHROMIUM: Readonly<Record<string, string>> = {
  "com.google.Chrome": "chrome",
  "com.google.Chrome.beta": "chrome-beta",
  "com.google.Chrome.dev": "chrome-dev",
  "com.google.Chrome.canary": "chrome-canary",
  "com.microsoft.edgemac": "msedge",
  "com.microsoft.edgemac.Beta": "msedge-beta",
  "com.microsoft.edgemac.Dev": "msedge-dev",
  "com.microsoft.edgemac.Canary": "msedge-canary",
  "com.brave.Browser": "brave",
  "org.chromium.Chromium": "chromium",
  "com.vivaldi.Vivaldi": "vivaldi",
};

/** An app as macOS finds it: its bundle, and what is in it. */
export interface MacApp {
  /** The `.app` bundle. */
  path: string;
  bundleId?: string;
  /** The bundle's executable. */
  executable?: string;
}

/**
 * What JaiRA starts as its own child: a Chromium browser or an Electron app with its executable. Any
 * other app — `undefined` — starts through Launch Services.
 */
export function planMacLaunch(app: MacApp, args: readonly string[], profilesDir: string, exists: (path: string) => boolean = existsSync): LaunchPlan | undefined {
  if (app.executable === undefined) return undefined;
  const browser = app.bundleId !== undefined ? MAC_CHROMIUM[app.bundleId] : undefined;
  if (browser !== undefined) return chromiumPlan(app.executable, args, posix.join(profilesDir, browser));
  if (exists(posix.join(app.path, "Contents", "Resources", "app.asar"))) return { program: app.executable, args: [...DRAW_COVERED, ...args], kind: "electron", devtools: false };
  return undefined;
}

/**
 * A browser's DevTools pipe (`--remote-debugging-pipe`): JSON messages, each ended by a NUL, written
 * to the browser's descriptor 3 and read from its descriptor 4.
 */
export class DevtoolsPipe {
  private nextId = 1;
  private buffer = "";
  private closed = false;
  private readonly pending = new Map<number, (message: { result?: JsonValue; error?: { message?: string } }) => void>();

  constructor(
    private readonly toBrowser: Writable,
    fromBrowser: Readable,
  ) {
    fromBrowser.setEncoding("utf8");
    fromBrowser.on("data", (text: string) => this.read(text));
    fromBrowser.on("close", () => this.close());
    fromBrowser.on("error", () => this.close());
    toBrowser.on("error", () => this.close());
  }

  private read(text: string): void {
    this.buffer += text;
    let at: number;
    while ((at = this.buffer.indexOf("\0")) >= 0) {
      const raw = this.buffer.slice(0, at);
      this.buffer = this.buffer.slice(at + 1);
      let message: { id?: number; result?: JsonValue; error?: { message?: string } };
      try {
        message = JSON.parse(raw) as typeof message;
      } catch {
        continue;
      }
      if (typeof message.id === "number") this.pending.get(message.id)?.(message);
    }
  }

  /** One DevTools command; its result, or its error thrown. */
  send(method: string, params: Record<string, unknown> = {}, sessionId?: string, deadlineMs = 15_000): Promise<JsonValue> {
    if (this.closed) return Promise.reject(new Error("the app's DevTools pipe closed"));
    const id = this.nextId++;
    return new Promise<JsonValue>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} got no answer within ${Math.round(deadlineMs / 1000)} s`));
      }, deadlineMs);
      this.pending.set(id, (message) => {
        clearTimeout(timer);
        this.pending.delete(id);
        if (message.error !== undefined) reject(new Error(message.error.message ?? `${method} failed`));
        else resolve(message.result ?? null);
      });
      this.toBrowser.write(`${JSON.stringify({ id, method, params, ...(sessionId !== undefined ? { sessionId } : {}) })}\0`);
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const settle of [...this.pending.values()]) settle({ error: { message: "the app's DevTools pipe closed" } });
    this.pending.clear();
  }
}

/**
 * The shell that ends what JaiRA started if the engine ends without a word. It reads a pid a line (a
 * `-pid` line forgets one) from the engine's pipe; at its end it asks each to stop, then ends them.
 * Detached, so a signal to the engine's process group does not take it too; on a clean quit the engine
 * has closed its apps already and ends it before closing the pipe.
 */
export const WATCHDOG_SCRIPT = [
  'pids=" "',
  'while IFS= read -r line; do case "$line" in -*) pids=$(printf "%s" "$pids" | sed "s/ ${line#-} / /");; *[!0-9]*|"") ;; *) pids="$pids$line ";; esac; done',
  'set -- $pids',
  '[ $# -gt 0 ] || exit 0',
  'kill -TERM "$@" 2>/dev/null',
  "sleep 3",
  'kill -KILL "$@" 2>/dev/null',
  "exit 0",
].join("\n");

export class Watchdog {
  private child: ChildProcess | undefined;

  constructor(private readonly start: () => ChildProcess = () => spawn("/bin/sh", ["-c", WATCHDOG_SCRIPT], { detached: true, stdio: ["pipe", "ignore", "ignore"] })) {}

  private ensure(): ChildProcess | undefined {
    if (this.child !== undefined && this.child.exitCode === null && this.child.signalCode === null) return this.child;
    try {
      const child = this.start();
      child.on("error", (e) => log.warn("the app watchdog failed", { error: e.message }));
      child.stdin?.on("error", () => undefined);
      // It never keeps the engine alive.
      child.unref();
      (child.stdin as unknown as { unref?: () => void } | null)?.unref?.();
      this.child = child;
      return child;
    } catch (e) {
      log.warn("the app watchdog did not start", { error: e instanceof Error ? e.message : String(e) });
      return undefined;
    }
  }

  add(pid: number): void {
    this.ensure()?.stdin?.write(`${pid}\n`);
  }

  forget(pid: number): void {
    if (this.child?.exitCode === null) this.child.stdin?.write(`-${pid}\n`);
  }

  /** Stop watching without ending anything (the engine closed its apps itself). */
  stop(): void {
    try {
      this.child?.kill("SIGKILL");
    } catch {
      // Gone already.
    }
    this.child = undefined;
  }
}

/** What the macOS harness asks of macOS — JXA and `open`, given by the backend (and by a test). */
export interface MacHarnessDeps {
  /** An app by name, bundle identifier or path; `null` when there is none. */
  resolve(app: string): Promise<MacApp | null>;
  /** The app that opens a file or a link; `null` when none does. */
  appFor(target: string): Promise<MacApp | null>;
  /** The processes of a bundle running now. */
  running(bundleId: string): Promise<number[]>;
  /** Ask each app to quit, as Command-Q does. */
  terminate(pids: readonly number[]): Promise<void>;
  /** `/usr/bin/open` with these arguments. */
  open(args: readonly string[]): Promise<void>;
  spawn?: (program: string, args: readonly string[], devtools: boolean) => ChildProcess;
  watchdog?: Watchdog;
  isAlive?: (pid: number) => boolean;
  /** How long a child that ends this soon is taken to have handed off, ms. */
  settleMs?: number;
  /** How long to look for the new process of an app Launch Services started, ms. */
  findMs?: number;
  /** How often to look for such an app having ended, ms. */
  pruneMs?: number;
}

interface Started {
  name: string;
  child?: ChildProcess;
  pipe?: DevtoolsPipe;
}

const spawnApp = (program: string, args: readonly string[], devtools: boolean): ChildProcess =>
  spawn(program, [...args], { stdio: devtools ? ["ignore", "ignore", "ignore", "pipe", "pipe"] : "ignore" });

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The engine's macOS harness: the apps it started, by pid. */
export class MacAppHarness {
  private readonly started = new Map<number, Started>();
  private readonly watchdog: Watchdog;
  private readonly isAlive: (pid: number) => boolean;
  /** Looks now and then for an app started through Launch Services that has ended, which no event reports. */
  private pruning: ReturnType<typeof setInterval> | undefined;

  /** Forget the apps that have ended, so the watchdog never signals a pid reused since. */
  prune(): void {
    for (const [pid, started] of [...this.started]) {
      if (started.child !== undefined || this.isAlive(pid)) continue;
      this.started.delete(pid);
      this.watchdog.forget(pid);
    }
  }

  constructor(
    private readonly deps: MacHarnessDeps,
    private readonly profilesDir: () => string,
  ) {
    this.watchdog = deps.watchdog ?? new Watchdog();
    this.isAlive = deps.isAlive ?? alive;
  }

  /** Launch or open, as `open_app` asks. */
  async open(request: OpenRequest): Promise<HarnessStarted> {
    const harness = request.harness !== false;
    const target = request.action === "open" ? request.target : undefined;
    if (request.action === "open" && target === undefined) throw new SystemToolRefusal("name what to open: `target`, a file or a link");
    let app: MacApp | null = null;
    if (request.app !== undefined) {
      app = await this.deps.resolve(request.app);
      if (app === null) throw new SystemToolRefusal(`there is no app '${request.app}' on this Mac — name it as Finder does ('Safari'), by its bundle identifier, or by its path`);
    } else if (target !== undefined) app = await this.deps.appFor(target);
    if (harness && app !== null) {
      const plan = planMacLaunch(app, target !== undefined ? [target] : [], this.profilesDir());
      if (plan !== undefined) return this.launch(plan);
    }
    return this.launchServices(app, target, harness);
  }

  private async launch(plan: LaunchPlan): Promise<HarnessStarted> {
    const child = (this.deps.spawn ?? spawnApp)(plan.program, plan.args, plan.devtools);
    const pid = await new Promise<number>((resolve, reject) => {
      child.once("spawn", () => resolve(child.pid!));
      child.once("error", (e) => reject(new SystemToolRefusal(`${posix.basename(plan.program)} did not start: ${e.message}`)));
    });
    const name = `${plan.kind}-${pid}`;
    const pipe = plan.devtools && child.stdio[3] && child.stdio[4] ? new DevtoolsPipe(child.stdio[3] as Writable, child.stdio[4] as Readable) : undefined;
    this.started.set(pid, { name, child, ...(pipe !== undefined ? { pipe } : {}) });
    this.watchdog.add(pid);
    let exited: number | undefined;
    child.once("exit", (code) => {
      exited = code ?? -1;
      pipe?.close();
      this.started.delete(pid);
      this.watchdog.forget(pid);
    });
    child.unref();
    await sleep(this.deps.settleMs ?? 1500);
    if (exited !== undefined) {
      return {
        pid,
        harnessed: false,
        closes_with_jaira: false,
        kind: plan.kind,
        why: `${posix.basename(plan.program)} ended at once (${exited}): it handed what it opened to a copy of itself already running — that one is not JaiRA's, and stays open after JaiRA quits`,
      };
    }
    return {
      pid,
      harnessed: true,
      closes_with_jaira: true,
      kind: plan.kind,
      ...(plan.profile !== undefined ? { profile: plan.profile } : {}),
      ...(pipe !== undefined ? { devtools: name } : {}),
    };
  }

  private async launchServices(app: MacApp | null, target: string | undefined, harness: boolean): Promise<HarnessStarted> {
    const before = app?.bundleId !== undefined ? new Set(await this.deps.running(app.bundleId)) : undefined;
    await this.deps.open([...(app !== null ? ["-a", app.path] : []), ...(target !== undefined ? [target] : [])]);
    let pid: number | undefined;
    if (app?.bundleId !== undefined && before !== undefined) {
      const until = Date.now() + (this.deps.findMs ?? 3000);
      while (pid === undefined) {
        pid = (await this.deps.running(app.bundleId)).find((p) => !before.has(p));
        if (pid !== undefined || Date.now() >= until) break;
        await sleep(150);
      }
    }
    const asMacOS = harness ? "a Mac app starts through Launch Services rather than as JaiRA's child" : undefined;
    if (pid === undefined) {
      return {
        harnessed: false,
        closes_with_jaira: false,
        why: before !== undefined && before.size > 0 ? "it was running already and took the request, so it is not JaiRA's and stays open after JaiRA quits" : "JaiRA did not see a new process of it, so it is not JaiRA's and stays open after JaiRA quits",
      };
    }
    this.started.set(pid, { name: `app-${pid}` });
    if (this.pruning === undefined) {
      this.pruning = setInterval(() => this.prune(), this.deps.pruneMs ?? 30_000);
      this.pruning.unref();
    }
    this.watchdog.add(pid);
    return { pid, harnessed: false, closes_with_jaira: true, ...(asMacOS !== undefined ? { why: `${asMacOS}; it is JaiRA's all the same, and quits when JaiRA quits` } : {}) };
  }

  /** The browsers this harness holds a DevTools pipe for, by pid (the pid their windows belong to): each pipe's name. */
  browsers(): ReadonlyMap<number, string> {
    return new Map([...this.started].filter(([, s]) => s.pipe !== undefined && s.child !== undefined && s.child.exitCode === null).map(([pid, s]) => [pid, s.name]));
  }

  /** A DevTools command over a browser's pipe (`app` as {@link HarnessStarted.devtools} names it). */
  devtools(app: string, method: string, params: Record<string, unknown> = {}, sessionId?: string, deadlineMs = 15_000): Promise<JsonValue> {
    const pipe = [...this.started.values()].find((s) => s.name === app)?.pipe;
    if (pipe === undefined) return Promise.reject(new SystemToolRefusal(`there is no DevTools pipe '${app}' — a browser open_app started names its own`));
    return pipe.send(method, params, sessionId, deadlineMs);
  }

  /** Quit what this harness started: each asked as Command-Q asks, what is left after `graceMs` ended. */
  async quit(graceMs = 3000): Promise<void> {
    const pids = [...this.started.keys()].filter((pid) => this.isAlive(pid));
    if (pids.length > 0) {
      try {
        await this.deps.terminate(pids);
      } catch (e) {
        log.warn("JaiRA could not ask its apps to quit", { error: e instanceof Error ? e.message : String(e) });
      }
      const until = Date.now() + graceMs;
      while (Date.now() < until && pids.some((pid) => this.isAlive(pid))) await sleep(100);
      for (const pid of pids) {
        if (!this.isAlive(pid)) continue;
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          // Gone meanwhile.
        }
      }
    }
    for (const started of this.started.values()) started.pipe?.close();
    this.started.clear();
    this.watchdog.stop();
    if (this.pruning !== undefined) clearInterval(this.pruning);
    this.pruning = undefined;
  }
}
