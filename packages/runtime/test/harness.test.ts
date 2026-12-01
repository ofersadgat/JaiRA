/**
 * The app harness's plans (decision 0019 §The harness): what it adds for a Chromium browser and an
 * Electron app, and how it reads the command a file's or a link's association names. The helper
 * itself runs only on Windows; these are the parts that decide what it is asked to start, and — against a
 * stand-in that speaks its protocol — the browsers it holds a DevTools pipe for.
 */
import { describe, expect, it } from "vitest";
import { AppHarness, commandFor, DRAW_COVERED, isElectron, planLaunch, splitCommandLine } from "../src/system/harness";

const none = () => false;

describe("planLaunch", () => {
  it("gives a Chromium browser its own profile, drawing while covered and a DevTools pipe — before its own arguments", () => {
    const plan = planLaunch("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", ["--single-argument", "https://example.com"], "C:\\jaira\\browsers", none);
    expect(plan.kind).toBe("chromium");
    expect(plan.devtools).toBe(true);
    expect(plan.profile).toMatch(/browsers[\\/]msedge$/);
    expect(plan.args[0]).toMatch(/^--user-data-dir=.*msedge$/);
    expect(plan.args).toEqual(expect.arrayContaining([...DRAW_COVERED, "--remote-debugging-pipe", "--no-first-run"]));
    // `--single-argument` takes the rest of the line as the one link, so it stays last.
    expect(plan.args.slice(-2)).toEqual(["--single-argument", "https://example.com"]);
  });

  it("keeps a profile the arguments already name", () => {
    const plan = planLaunch("C:\\Chrome\\chrome.exe", ["--user-data-dir=D:\\mine"], "C:\\jaira\\browsers", none);
    expect(plan.profile).toBeUndefined();
    expect(plan.args.filter((a) => a.startsWith("--user-data-dir"))).toEqual(["--user-data-dir=D:\\mine"]);
  });

  it("keeps an Electron app drawing while covered, with no pipe; and starts anything else as it is", () => {
    const electron = planLaunch("C:\\Apps\\Thing\\Thing.exe", ["a.txt"], "C:\\jaira\\browsers", (p) => /resources[\\/]app\.asar$/.test(p));
    expect(electron).toEqual({ program: "C:\\Apps\\Thing\\Thing.exe", args: [...DRAW_COVERED, "a.txt"], kind: "electron", devtools: false });
    expect(planLaunch("C:\\Windows\\System32\\charmap.exe", [], "C:\\jaira\\browsers", none)).toEqual({ program: "C:\\Windows\\System32\\charmap.exe", args: [], kind: "app", devtools: false });
    expect(isElectron("C:\\Apps\\Thing\\Thing.exe", none)).toBe(false);
  });
});

describe("an association's command", () => {
  it("splits as Windows does", () => {
    expect(splitCommandLine('"C:\\Program Files\\App\\app.exe" --x "%1"')).toEqual(["C:\\Program Files\\App\\app.exe", "--x", "%1"]);
    expect(splitCommandLine('a "b c" d\\"e "f\\\\" g')).toEqual(["a", "b c", 'd"e', "f\\", "g"]);
  });

  it("puts the target where %1 or %L is, and after the rest where none is", () => {
    expect(commandFor('"C:\\Edge\\msedge.exe" --single-argument %1', "https://example.com")).toEqual({ program: "C:\\Edge\\msedge.exe", args: ["--single-argument", "https://example.com"] });
    expect(commandFor('C:\\Windows\\system32\\NOTEPAD.EXE "%1"', "C:\\a b\\x.txt")).toEqual({ program: "C:\\Windows\\system32\\NOTEPAD.EXE", args: ["C:\\a b\\x.txt"] });
    expect(commandFor('"C:\\App\\app.exe" /open %L %*', "C:\\x.doc")).toEqual({ program: "C:\\App\\app.exe", args: ["/open", "C:\\x.doc"] });
    expect(commandFor('"C:\\App\\app.exe"', "C:\\x.doc")).toEqual({ program: "C:\\App\\app.exe", args: ["C:\\x.doc"] });
  });

  it("leaves to the shell what is not an app the harness starts", () => {
    expect(commandFor('"C:\\Windows\\System32\\rundll32.exe" "C:\\Program Files\\Photo\\PhotoViewer.dll", ImageView_Fullscreen %1', "C:\\p.png")).toBeUndefined();
    expect(commandFor("%SystemRoot%\\System32\\cmd.exe /c %1", "C:\\x.bat")).toBeUndefined();
    expect(commandFor("", "C:\\x")).toBeUndefined();
  });
});

/** The helper, stood in for by a Node process that speaks its protocol: a browser started with a pipe, and the pipe closing. */
const FAKE_HELPER = `
const rl = require("readline").createInterface({ input: process.stdin });
let first = true;
const say = (v) => process.stdout.write(JSON.stringify(v) + "\\n");
rl.on("line", (line) => {
  if (first) { first = false; say({ ready: true }); return; }
  const r = JSON.parse(line);
  if (r.op === "resolve") say({ id: r.id, ok: true, result: { path: "C:\\\\Edge\\\\msedge.exe" } });
  else if (r.op === "launch") say({ id: r.id, ok: true, result: { pid: 4242, harnessed: true, app: "a1" } });
  else if (r.op === "cdp") { const m = JSON.parse(r.message); say({ id: r.id, ok: true }); say({ cdp: r.app, message: { id: m.id, result: { product: "Fake" } } }); }
  else if (r.op === "drop") { say({ cdpClosed: "a1" }); say({ id: r.id, ok: true }); }
  else say({ id: r.id, ok: true });
});
`;

describe("the browsers the harness holds a DevTools pipe for", () => {
  it("are known by pid from their launch until their pipe closes", async () => {
    const harness = new AppHarness({ profilesDir: "C:\jaira\browsers", command: { command: process.execPath, args: ["-e", FAKE_HELPER] } });
    try {
      expect(harness.browsers().size).toBe(0);
      const started = await harness.open({ action: "launch", app: "msedge" });
      expect(started).toMatchObject({ pid: 4242, devtools: "a1", kind: "chromium" });
      expect([...harness.browsers()]).toEqual([[4242, "a1"]]);
      expect(await harness.devtools("a1", "Browser.getVersion")).toEqual({ product: "Fake" });
      await harness.request("drop");
      expect(harness.browsers().size).toBe(0);
    } finally {
      await harness.quit(100);
    }
  });
});
