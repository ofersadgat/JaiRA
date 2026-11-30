/**
 * The app harness's plans (decision 0019 §The harness): what it adds for a Chromium browser and an
 * Electron app, and how it reads the command a file's or a link's association names. The helper
 * itself runs only on Windows; these are the parts that decide what it is asked to start.
 */
import { describe, expect, it } from "vitest";
import { commandFor, DRAW_COVERED, isElectron, planLaunch, splitCommandLine } from "../src/system/harness";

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
