/**
 * The macOS harness (decision 0019 §The harness, macOS) and the lock on the real mouse and keyboard
 * there, on any machine: macOS stood in for by what the harness asks of it, and a browser by a Node
 * process that answers DevTools on its descriptors 3 and 4 as `--remote-debugging-pipe` does.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { describe, expect, it } from "vitest";
import { takeFileLock } from "../src/system/fileLock";
import { DRAW_COVERED } from "../src/system/harness";
import { MacAppHarness, planMacLaunch, Watchdog, WATCHDOG_SCRIPT, type MacApp, type MacHarnessDeps } from "../src/system/macHarness";
import { SystemToolRefusal } from "../src/system/types";

const CHROME: MacApp = { path: "/Applications/Google Chrome.app", bundleId: "com.google.Chrome", executable: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" };
const NOTES: MacApp = { path: "/System/Applications/Notes.app", bundleId: "com.apple.Notes", executable: "/System/Applications/Notes.app/Contents/MacOS/Notes" };

/** A browser's DevTools pipe, as a Node process: reads NUL-ended commands on fd 3, answers on fd 4. */
const FAKE_BROWSER = `
const fs = require("fs");
const out = fs.createWriteStream(null, { fd: 4 });
let buf = "";
fs.createReadStream(null, { fd: 3 }).on("data", (c) => {
  buf += c;
  let at;
  while ((at = buf.indexOf("\\0")) >= 0) {
    const m = JSON.parse(buf.slice(0, at)); buf = buf.slice(at + 1);
    out.write(JSON.stringify(m.method === "Browser.getVersion" ? { id: m.id, result: { product: "Fake/1", args: process.argv.slice(1) } } : { id: m.id, error: { message: "no " + m.method } }) + "\\0");
  }
});
setInterval(() => {}, 1000);
`;

class FakeWatchdog extends Watchdog {
  readonly seen: string[] = [];
  constructor() {
    super(() => {
      throw new Error("not started in a test");
    });
  }
  override add(pid: number): void {
    this.seen.push(`+${pid}`);
  }
  override forget(pid: number): void {
    this.seen.push(`-${pid}`);
  }
  override stop(): void {
    this.seen.push("stop");
  }
}

function harnessWith(overrides: Partial<MacHarnessDeps> & { apps?: Record<string, MacApp> } = {}) {
  const calls: string[] = [];
  const children: ChildProcess[] = [];
  const watchdog = new FakeWatchdog();
  const running = new Map<string, number[]>();
  const deps: MacHarnessDeps = {
    resolve: async (app) => (overrides.apps ?? { chrome: CHROME, notes: NOTES })[app.toLowerCase()] ?? null,
    appFor: async (target) => (target.startsWith("https:") ? CHROME : NOTES),
    running: async (id) => running.get(id) ?? [],
    terminate: async (pids) => {
      calls.push(`terminate ${pids.join(",")}`);
      for (const child of children) if (pids.includes(child.pid!)) child.kill();
    },
    open: async (args) => {
      calls.push(`open ${args.join(" ")}`);
    },
    spawn: (program, args, devtools) => {
      calls.push(`spawn ${program} ${args.join(" ")}`);
      const child = spawn(process.execPath, ["-e", FAKE_BROWSER, "--", ...args], { stdio: devtools ? ["ignore", "ignore", "ignore", "pipe", "pipe"] : "ignore" });
      children.push(child);
      return child;
    },
    watchdog,
    settleMs: 300,
    findMs: 300,
    ...overrides,
  };
  const harness = new MacAppHarness(deps, () => "/Users/me/.jaira/system/browsers");
  return { harness, calls, children, watchdog, running };
}

describe("what the macOS harness starts as JaiRA's child", () => {
  it("a Chromium browser by its bundle: its own profile, drawing while covered, a DevTools pipe; an Electron app the drawing switches", () => {
    const plan = planMacLaunch(CHROME, ["https://example.com"], "/b", () => false)!;
    expect(plan).toMatchObject({ program: CHROME.executable, kind: "chromium", devtools: true, profile: "/b/chrome" });
    expect(plan.args[0]).toBe("--user-data-dir=/b/chrome");
    expect(plan.args).toEqual(expect.arrayContaining([...DRAW_COVERED, "--remote-debugging-pipe"]));
    expect(plan.args.at(-1)).toBe("https://example.com");
    const slack: MacApp = { path: "/Applications/Slack.app", bundleId: "com.tinyspeck.slackmacgap", executable: "/Applications/Slack.app/Contents/MacOS/Slack" };
    expect(planMacLaunch(slack, [], "/b", (p) => p === "/Applications/Slack.app/Contents/Resources/app.asar")).toEqual({ program: slack.executable, args: [...DRAW_COVERED], kind: "electron", devtools: false });
    expect(planMacLaunch(NOTES, [], "/b", () => false)).toBeUndefined();
    expect(planMacLaunch({ path: "/x.app", bundleId: "com.google.Chrome" }, [], "/b", () => false)).toBeUndefined();
  });

  it("launches a browser as its child, answers DevTools over the pipe, and quits it with JaiRA", async () => {
    const { harness, calls, children, watchdog } = harnessWith();
    const started = await harness.open({ action: "open", target: "https://example.com" });
    expect(started).toMatchObject({ harnessed: true, closes_with_jaira: true, kind: "chromium", profile: "/Users/me/.jaira/system/browsers/chrome" });
    expect(calls[0]).toMatch(/^spawn \/Applications\/Google Chrome\.app\/Contents\/MacOS\/Google Chrome --user-data-dir=/);
    const version = (await harness.devtools(started.devtools!, "Browser.getVersion")) as { product: string; args: string[] };
    expect(version.product).toBe("Fake/1");
    expect(version.args.at(-1)).toBe("https://example.com");
    await expect(harness.devtools(started.devtools!, "Nope.nothing")).rejects.toThrow("no Nope.nothing");
    await expect(harness.devtools("chromium-1", "Browser.getVersion")).rejects.toBeInstanceOf(SystemToolRefusal);
    expect(watchdog.seen).toEqual([`+${started.pid}`]);
    // The page check finds it by the pid its windows belong to.
    expect([...harness.browsers()]).toEqual([[started.pid, started.devtools]]);
    await harness.quit(2000);
    expect(harness.browsers().size).toBe(0);
    expect(calls.at(-1)).toBe(`terminate ${started.pid}`);
    expect(children[0]!.exitCode !== null || children[0]!.signalCode !== null || (await new Promise((r) => children[0]!.once("exit", r)), true)).toBe(true);
    expect(watchdog.seen).toContain("stop");
  });

  it("says a child that ended at once handed off, and does not keep it", async () => {
    const { harness, watchdog } = harnessWith({
      spawn: () => spawn(process.execPath, ["-e", "process.exit(0)"], { stdio: "ignore" }),
      // Long enough for a Node to start and exit: 300 ms was not, on a busy Windows machine.
      settleMs: 5_000,
    });
    const started = await harness.open({ action: "launch", app: "chrome" });
    expect(started).toMatchObject({ harnessed: false, closes_with_jaira: false });
    expect(started.why).toMatch(/ended at once \(0\): it handed what it opened to a copy of itself already running/);
    expect(watchdog.seen).toEqual([`+${started.pid}`, `-${started.pid}`]);
  });
});

describe("what the macOS harness starts through Launch Services", () => {
  it("an app that was not running is JaiRA's: its new process quits when JaiRA quits", async () => {
    const { harness, calls, running, watchdog } = harnessWith({ isAlive: () => false });
    const opening = harness.open({ action: "launch", app: "notes" });
    setTimeout(() => running.set("com.apple.Notes", [77]), 50);
    const started = await opening;
    expect(calls).toEqual(["open -a /System/Applications/Notes.app"]);
    expect(started).toMatchObject({ pid: 77, harnessed: false, closes_with_jaira: true });
    expect(started.why).toMatch(/a Mac app starts through Launch Services rather than as JaiRA's child; it is JaiRA's all the same/);
    expect(watchdog.seen).toEqual(["+77"]);
  });

  it("forgets such an app once the person quits it, so the watchdog never signals its pid again", async () => {
    let up = true;
    const { harness, running, watchdog } = harnessWith({ isAlive: () => up, pruneMs: 20 });
    const opening = harness.open({ action: "launch", app: "notes" });
    setTimeout(() => running.set("com.apple.Notes", [88]), 50);
    await opening;
    up = false;
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(watchdog.seen).toEqual(["+88", "-88"]);
    await harness.quit(100);
  });

  it("an app already running only took the request, and stays", async () => {
    const { harness, running } = harnessWith();
    running.set("com.apple.Notes", [5]);
    const started = await harness.open({ action: "open", target: "/Users/me/a.txt" });
    expect(started).toEqual({ harnessed: false, closes_with_jaira: false, why: "it was running already and took the request, so it is not JaiRA's and stays open after JaiRA quits" });
  });

  it("`harness: false` opens even a browser through Launch Services, in the person's profile", async () => {
    const { harness, calls } = harnessWith();
    await harness.open({ action: "open", target: "https://example.com", harness: false });
    expect(calls).toEqual(["open -a /Applications/Google Chrome.app https://example.com"]);
  });

  it("refuses an app macOS does not know", async () => {
    const { harness } = harnessWith();
    await expect(harness.open({ action: "launch", app: "Nothing" })).rejects.toThrow("there is no app 'Nothing' on this Mac");
  });
});

describe("the lock on the real mouse and keyboard (macOS)", () => {
  const busy = (): never => {
    throw Object.assign(new Error("locked"), { code: "EAGAIN" });
  };

  it("opens the file with an exclusive lock, asked without blocking", async () => {
    let flags = -1;
    expect(await takeFileLock("/tmp/x.lock", 1000, undefined, (_p, f) => ((flags = f), 9))).toBe(9);
    expect(flags & 0x20).toBe(0x20);
    expect(flags & 0x4).toBe(0x4);
  });

  it("waits for another holder, and gives up at the end of the wait", async () => {
    let tries = 0;
    expect(await takeFileLock("/tmp/x.lock", 2000, undefined, () => (++tries < 3 ? busy() : 4))).toBe(4);
    const from = Date.now();
    expect(await takeFileLock("/tmp/x.lock", 250, undefined, busy)).toBeUndefined();
    expect(Date.now() - from).toBeGreaterThanOrEqual(240);
  });

  it("stops waiting when the person stops the call, and passes on other failures", async () => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 50);
    await expect(takeFileLock("/tmp/x.lock", 5000, stop.signal, busy)).rejects.toThrow("stopped by the person");
    await expect(
      takeFileLock("/tmp/x.lock", 5000, undefined, () => {
        throw Object.assign(new Error("denied"), { code: "EACCES" });
      }),
    ).rejects.toThrow("denied");
  });
});

describe.skipIf(process.platform === "win32")("the watchdog", () => {
  it("ends what it watches when the engine's pipe closes, but not what it was told to forget", async () => {
    const a = spawn("sleep", ["30"], { stdio: "ignore" });
    const b = spawn("sleep", ["30"], { stdio: "ignore" });
    const dog = spawn("/bin/sh", ["-c", WATCHDOG_SCRIPT], { stdio: ["pipe", "ignore", "ignore"] });
    dog.stdin!.write(`${a.pid}\n${b.pid}\n-${b.pid}\n`);
    dog.stdin!.end();
    await new Promise((resolve) => a.once("exit", resolve));
    expect(a.signalCode).toBe("SIGTERM");
    expect(b.exitCode === null && b.signalCode === null).toBe(true);
    b.kill();
  });
});
