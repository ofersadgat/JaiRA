/**
 * The System tools on macOS (decision 0019 §2, ruling 3: right after Windows) — macOS's own programs
 * and nothing to install: `ps`, `launchctl`, `defaults`, `pbcopy`/`pbpaste`, `pmset`, `screencapture`,
 * `sips`, `brew` where it is, and JavaScript for Automation (`osascript -l JavaScript`) where a program
 * does not reach: the windows, the screen's geometry and the mouse and keyboard, through its bridge to
 * CoreGraphics and AppKit.
 *
 * Two things macOS asks the person for, once, and the tools say so rather than fail quietly:
 *  - **Screen Recording** — a screenshot, and the titles of other apps' windows;
 *  - **Accessibility** — the mouse and keyboard. Without it macOS drops the events without a word, so
 *    `input` checks first (`AXIsProcessTrusted`) and refuses with where to grant it.
 *
 * Every program is started with its arguments as an array, and a JXA script reads the call's
 * arguments as JSON from its own argv — no value a call supplied is ever spliced into a script.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, networkInterfaces, tmpdir, userInfo } from "node:os";
import { basename, join } from "node:path";
import type { JsonValue } from "@declarative-ai/exec";
import { releaseFileLock, takeFileLock } from "./fileLock";
import { harnessProfilesDir, onAppHarnessClose } from "./harness";
import { MacAppHarness, type MacApp } from "./macHarness";
import { PageCheck, type CheckStep } from "./pageCheck";
import {
  DEFAULT_REAL_INPUT,
  REAL_INPUT_LOCK_FILE,
  SystemToolRefusal,
  type ClipboardContent,
  type ClipboardWrite,
  type InputDone,
  type InputOptions,
  type InputStep,
  type InstallRequest,
  type InstallResult,
  type LogQuery,
  type OpenRequest,
  type OutputTargets,
  type PowerAction,
  type ProcessRow,
  type ReadSettingsRequest,
  type ScreenPicture,
  type ScreenshotRequest,
  type ServiceAction,
  type ServiceRow,
  type SoftwareKind,
  type SoftwareRow,
  type StartType,
  type SystemAbout,
  type SystemBackend,
  type WindowRow,
  type WriteSettingsRequest,
} from "./types";
import { lsofTargets } from "../processOutput";

/** Run a program to its end, its arguments an array; `input` on stdin. */
export function run(program: string, args: readonly string[], options: { timeoutMs?: number; input?: string | Uint8Array; signal?: AbortSignal } = {}): Promise<{ code: number; stdout: string; stderr: string; bytes: Buffer }> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, [...args], { stdio: [options.input !== undefined ? "pipe" : "ignore", "pipe", "pipe"] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout!.on("data", (c: Buffer) => out.push(c));
    child.stderr!.on("data", (c: Buffer) => err.push(c));
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`${basename(program)} did not finish within ${Math.round((options.timeoutMs ?? 30_000) / 1000)} s`));
    }, options.timeoutMs ?? 30_000);
    const onAbort = (): void => {
      child.kill("SIGKILL");
      clearTimeout(timer);
      reject(new SystemToolRefusal("stopped by the person"));
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });
    child.on("error", (e) => {
      clearTimeout(timer);
      reject((e as NodeJS.ErrnoException).code === "ENOENT" ? new SystemToolRefusal(`${basename(program)} is not on this Mac`) : e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      const bytes = Buffer.concat(out);
      resolve({ code: code ?? -1, stdout: bytes.toString("utf8"), stderr: Buffer.concat(err).toString("utf8"), bytes });
    });
    if (options.input !== undefined) child.stdin!.end(options.input);
  });
}

/** Run a program and return what it wrote, raising its error output when it fails. */
async function out(program: string, args: readonly string[], options: { timeoutMs?: number; input?: string | Uint8Array } = {}): Promise<string> {
  const done = await run(program, args, options);
  if (done.code !== 0) throw new Error(`${basename(program)} ${args[0] ?? ""} failed (${done.code}): ${firstLines(done.stderr || done.stdout)}`);
  return done.stdout;
}

const firstLines = (text: string, n = 3): string =>
  text
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
    .slice(0, n)
    .join(" ");

/**
 * Run a JavaScript-for-Automation script with `args` as `$A`; the script returns its answer as the
 * last expression's value, which `osascript` prints — here as JSON. `null` answers nothing.
 */
async function jxa<T>(script: string, args: unknown, options: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<T> {
  const program = `function run(argv) { const $A = JSON.parse(argv[0]); ObjC.import("Cocoa"); ObjC.import("CoreGraphics"); const answer = (function () { ${script} })(); return JSON.stringify(answer === undefined ? null : answer); }`;
  const done = await run("/usr/bin/osascript", ["-l", "JavaScript", "-e", program, JSON.stringify(args ?? null)], options);
  if (done.code !== 0) {
    const why = firstLines(done.stderr);
    const refused = /REFUSED: (.*)$/m.exec(done.stderr);
    if (refused !== null) throw new SystemToolRefusal(refused[1]!.trim());
    throw new Error(why.length > 0 ? why : `osascript failed (${done.code})`);
  }
  const text = done.stdout.trim();
  return (text.length === 0 ? null : JSON.parse(text)) as T;
}

/** A refusal from inside a JXA script: thrown as `REFUSED: …`, said to the model as it is. */
const REFUSE = `function refuse(message) { throw new Error("REFUSED: " + message); }`;

/** What the person grants JaiRA in System Settings, named the way the page names it. */
const GRANT = {
  screen: "Screen Recording: System Settings → Privacy & Security → Screen & System Audio Recording → turn JaiRA on, then quit and reopen JaiRA",
  input: "Accessibility: System Settings → Privacy & Security → Accessibility → turn JaiRA on",
};

/** A scratch folder for one call, removed after. */
async function withScratch<T>(use: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "jaira-system-"));
  try {
    return await use(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// --- reading what programs answer --------------------------------------------------------------

/** `ps -axo pid=,ppid=,rss=,time=,lstart=,comm=`: pid, parent, kB, cpu time, a five-word start, the path. */
export function parsePs(text: string): ProcessRow[] {
  const rows: ProcessRow[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+\s+\S+\s+\d+\s+[\d:]+\s+\d{4})\s+(.+?)\s*$/.exec(line);
    if (m === null) continue;
    const [, pid, ppid, rss, time, lstart, comm] = m;
    const started = Date.parse(lstart!);
    rows.push({
      pid: Number(pid),
      parent_pid: Number(ppid),
      name: basename(comm!),
      memory_mb: Math.round((Number(rss) / 1024) * 10) / 10,
      cpu_seconds: cpuSeconds(time!),
      ...(Number.isNaN(started) ? {} : { started: new Date(started).toISOString() }),
      ...(comm!.startsWith("/") ? { path: comm! } : {}),
    });
  }
  return rows;
}

/** `ps`'s cpu time: `MM:SS.ss`, `HH:MM:SS` or `D-HH:MM:SS`. */
function cpuSeconds(time: string): number {
  const [days, rest] = time.includes("-") ? [Number(time.split("-")[0]), time.split("-")[1]!] : [0, time];
  const parts = rest.split(":").map(Number);
  const seconds = parts.reduce((sum, part) => sum * 60 + part, 0);
  return Math.round((days * 86_400 + seconds) * 10) / 10;
}

/** `launchctl list`: `PID Status Label`, a running job's pid or `-`. */
export function parseLaunchctlList(text: string): ServiceRow[] {
  const rows: ServiceRow[] = [];
  for (const line of text.split(/\r?\n/).slice(1)) {
    const m = /^(\S+)\s+(\S+)\s+(.+)$/.exec(line.trim());
    if (m === null) continue;
    rows.push({ name: m[3]!, status: m[1] !== "-" ? "running" : "stopped" });
  }
  return rows;
}

/** `df -kP`: the mounted volumes of real disks, by where they are mounted. */
export function parseDf(text: string): JsonValue[] {
  return text
    .split(/\r?\n/)
    .slice(1)
    .flatMap((line) => {
      const m = /^(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+\d+%\s+(.+)$/.exec(line.trim());
      if (m === null || !m[1]!.startsWith("/dev/")) return [];
      const gb = (kb: string): number => Math.round((Number(kb) / 1024 / 1024) * 10) / 10;
      return [{ name: m[5]!, device: m[1]!, size_gb: gb(m[2]!), free_gb: gb(m[4]!) }];
    });
}

/** `brew list --versions`: `name v1 v2`. */
export function parseBrewList(text: string, cask: boolean): SoftwareRow[] {
  return text
    .split(/\r?\n/)
    .flatMap((line) => {
      const [name, ...versions] = line.trim().split(/\s+/);
      return name !== undefined && name.length > 0 ? [{ name, id: name, ...(versions.length > 0 ? { version: versions[versions.length - 1]! } : {}), kind: "package" as const, ...(cask ? { publisher: "Homebrew cask" } : { publisher: "Homebrew" }) }] : [];
    });
}

/** A domain name `defaults` takes — reverse-DNS words, or `NSGlobalDomain`/`-g`. */
const DOMAIN = /^(-g|NSGlobalDomain|[A-Za-z0-9][A-Za-z0-9._-]*)$/;

// --- the JXA scripts -------------------------------------------------------------------------------

/**
 * The apps' windows, as CoreGraphics lists them: layer 0, with an owner. On screen, front to back; then
 * those not on screen — minimized, their app hidden, or on another Space; CoreGraphics does not say which —
 * as `minimized`, when they have a title and a size a person would see (an app keeps many unseen windows
 * of its own that are neither).
 */
const WINDOWS = `
const shown = ObjC.deepUnwrap($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, $.kCGNullWindowID)) || [];
const all = ObjC.deepUnwrap($.CGWindowListCopyWindowInfo($.kCGWindowListOptionAll | $.kCGWindowListExcludeDesktopElements, $.kCGNullWindowID)) || [];
const front = $.NSWorkspace.sharedWorkspace.frontmostApplication;
const frontPid = front ? front.processIdentifier : -1;
const on = {};
for (const w of shown) on[w.kCGWindowNumber] = true;
let first = true;
function row(w, focused, minimized) {
  const b = w.kCGWindowBounds || {};
  return { window_id: w.kCGWindowNumber, title: w.kCGWindowName || "", app: w.kCGWindowOwnerName, pid: w.kCGWindowOwnerPID, focused: focused, minimized: minimized, bounds: { x: b.X || 0, y: b.Y || 0, width: b.Width || 0, height: b.Height || 0 } };
}
const rows = shown.filter(w => w.kCGWindowLayer === 0 && w.kCGWindowOwnerName).map(w => {
  const focused = first && w.kCGWindowOwnerPID === frontPid;
  if (w.kCGWindowOwnerPID === frontPid) first = false;
  return row(w, focused, false);
});
for (const w of all) {
  const b = w.kCGWindowBounds || {};
  if (on[w.kCGWindowNumber] || w.kCGWindowLayer !== 0 || !w.kCGWindowOwnerName || !w.kCGWindowName || (b.Width || 0) < 50 || (b.Height || 0) < 50 || w.kCGWindowAlpha === 0) continue;
  rows.push(row(w, false, true));
}
return rows;
`;

/** The displays, in the points input is measured in, main first. */
const DISPLAYS = `
const screens = ObjC.deepUnwrap($.NSScreen.screens) ? $.NSScreen.screens : null;
const ids = [];
const max = 16;
const buffer = Ref();
const count = Ref();
$.CGGetActiveDisplayList(max, buffer, count);
const main = $.CGMainDisplayID();
const out = [];
for (let i = 0; i < count[0]; i++) {
  const id = buffer[i];
  const r = $.CGDisplayBounds(id);
  out.push({ id: id, main: id === main, x: r.origin.x, y: r.origin.y, width: r.size.width, height: r.size.height });
}
out.sort((a, b) => (b.main ? 1 : 0) - (a.main ? 1 : 0));
return out;
`;

/** A window brought to the front: its app, activated. */
const FOCUS = `
${REFUSE}
const list = ObjC.deepUnwrap($.CGWindowListCopyWindowInfo($.kCGWindowListOptionAll, $.kCGNullWindowID)) || [];
const w = list.find(x => x.kCGWindowNumber === $A.windowId);
if (!w) refuse("there is no window " + $A.windowId + " — list_windows lists them");
const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(w.kCGWindowOwnerPID);
if (!app) refuse("the app of window " + $A.windowId + " is not running");
if (app.isHidden) app.unhide;
// A minimized window comes back through Accessibility, found by its title among its app's windows.
let restored = false;
if (!w.kCGWindowIsOnscreen && w.kCGWindowName) {
  try {
    const proc = Application("System Events").processes.whose({ unixId: w.kCGWindowOwnerPID })[0];
    const win = proc.windows.whose({ name: w.kCGWindowName })[0];
    if (win.attributes["AXMinimized"].value()) { win.attributes["AXMinimized"].value = false; restored = true; }
  } catch (e) { }
}
const focused = app.activateWithOptions($.NSApplicationActivateIgnoringOtherApps);
return restored ? { focused: focused, restored: true } : { focused: focused };
`;

/**
 * Input through CoreGraphics events, in points — the computer-use action set. macOS drops events from a
 * process it has not been told to trust, so trust is checked first.
 *
 * **Posted** (`best_effort`, the default; decision 0019 §Posted input, macOS): each step goes to one app
 * (`CGEventPostToPid`) as the events the mouse or keyboard would make, marked as the window's under them
 * (the event's window fields) — the pointer stays where the person left it, the app need not be in front,
 * and ctrl, cmd, alt and shift ride on the event itself, so no one else's keys are touched. A pointer
 * step goes to the window the last screenshot showed, else the window under the point; a key step to the
 * window the agent last worked in (`$A.keysTo`), else the front one. What one app cannot be sent — a held
 * key, a drag from one window to another — goes as the real mouse and keyboard; so does every step with
 * `real`, and with `guarantee` every step but one to a browser JaiRA's harness started (`$A.check`, their
 * pids), which the page itself checks: the run ends before such a step with `arm`, the engine arms the
 * page (`pageCheck.ts`) and runs again with `$A.armed` its index, the step is posted and the run ends
 * with `check`; the engine asks the page and goes on from the next step. A step the page cannot be armed
 * for (the browser's own controls, a frame of another page) comes back in `$A.unchecked` and goes as real.
 * What a run must hand the next — whether the real mouse and keyboard are taken, what the person had then,
 * the apps worked in — goes in `pass`.
 *
 * **The real mouse and keyboard are the person's** (decision 0019 §Posted input). The first real step
 * ends a run without the lock (`$A.realAllowed` false) with `needsReal`, its index; the engine takes the
 * machine-wide lock ({@link REAL_INPUT_LOCK_FILE}) and runs the script again from there (`$A.startAt`,
 * `$A.carry`), which waits until the mouse and keyboard have been left alone for `$A.realInput.idleMs` —
 * all within `waitMs` from `$A.since` — else `whenBusy` says what happens (a step that comes here could not
 * be posted, so `post` refuses as `refuse` does). With `stopWhenTouched`, input the agent did not send —
 * the pointer away from where it left it, or any event newer than its own last one — stops the call where
 * it stands, and it lets go of what it held. After, in the posted modes and with nothing of anyone else's
 * seen, the pointer goes back where it was and the app the person had in front comes forward again.
 */
const INPUT = `
${REFUSE}
ObjC.import("ApplicationServices");
if (!$.AXIsProcessTrusted()) refuse("macOS has not let JaiRA use the mouse and keyboard — the person grants it in ${GRANT.input}");
const guarded = $A.protected || [];
const policy = $A.realInput;
const mode = $A.mode || "best_effort";
const carry = $A.carry || {};
// Any input event, as the session sees it: the person's, another program's, and ours.
function quietS() { return $.CGEventSourceSecondsSinceLastEventType(0, 4294967295); }
const pass = carry.pass || {};
const checkPids = $A.check || [];
const unchecked = $A.unchecked || [];
let ours = Date.now();
let expect = null;
// Taken in an earlier run of this call: the lock is held and the person's quiet was waited for then.
let taken = pass.taken === true;
let before = pass.before || null;
const held = { button: false, chord: null };
function stopped(why) { throw new Error("STOPPED: " + why); }
function check() {
  if (!taken || !policy.stopWhenTouched) return;
  if (expect !== null) { const p = here(); if (Math.abs(p.x - expect.x) > 2 || Math.abs(p.y - expect.y) > 2) stopped("the pointer was moved while the agent held it"); }
  // An event newer than our own last one by more than the system takes to note ours is someone else's.
  if (quietS() + 0.1 < (Date.now() - ours) / 1000) stopped("the mouse or keyboard was used while the agent held them");
}
function pause(seconds) { let left = seconds; while (left > 0) { const d = Math.min(left, 0.1); delay(d); left -= d; check(); } }
function onScreen() { return ObjC.deepUnwrap($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, $.kCGNullWindowID)) || []; }
function inside(w, x, y) { const b = w.kCGWindowBounds; return b && x >= b.X && y >= b.Y && x < b.X + b.Width && y < b.Y + b.Height; }
// The apps' own windows (layer 0), front to back.
function windowAt(x, y) { return onScreen().find(w => w.kCGWindowLayer === 0 && inside(w, x, y)) || null; }
function windowById(id) { return onScreen().find(w => w.kCGWindowNumber === id) || null; }
function frontPid() { const a = $.NSWorkspace.sharedWorkspace.frontmostApplication; return a ? a.processIdentifier : -1; }
function frontWindow() { const pid = frontPid(); return onScreen().find(w => w.kCGWindowLayer === 0 && w.kCGWindowOwnerPID === pid) || null; }
function pidAt(x, y) { const w = windowAt(x, y); return w ? w.kCGWindowOwnerPID : -1; }
function guard(pid, what) { if (guarded.indexOf(pid) >= 0) refuse("refused: " + what + " JaiRA's own window — an agent may not click or type into JaiRA. Focus another window first (open_app focus)"); }
function here() { const e = $.CGEventCreate(null); const p = $.CGEventGetLocation(e); return { x: p.x, y: p.y }; }
// Where an event goes: null, the real mouse and keyboard; else one app, as events of one of its windows.
let to = null;
function post(e) {
  if (to !== null) {
    $.CGEventSetIntegerValueField(e, 91, to.window);
    $.CGEventSetIntegerValueField(e, 92, to.window);
    $.CGEventPostToPid(to.pid, e);
  } else {
    $.CGEventPost($.kCGHIDEventTap, e);
    ours = Date.now();
  }
  delay(0.02);
}
function mouse(type, x, y, button, clicks, flags) {
  const e = $.CGEventCreateMouseEvent(null, type, $.CGPointMake(x, y), button);
  if (clicks) $.CGEventSetIntegerValueField(e, $.kCGMouseEventClickState, clicks);
  if (flags) $.CGEventSetFlags(e, flags);
  post(e);
  if (to !== null) return;
  expect = { x: x, y: y };
  if (button === $.kCGMouseButtonLeft && type === $.kCGEventLeftMouseDown) held.button = true;
  if (button === $.kCGMouseButtonLeft && type === $.kCGEventLeftMouseUp) held.button = false;
}
const BUTTONS = { left: [$.kCGEventLeftMouseDown, $.kCGEventLeftMouseUp, $.kCGMouseButtonLeft], right: [$.kCGEventRightMouseDown, $.kCGEventRightMouseUp, $.kCGMouseButtonRight], middle: [$.kCGEventOtherMouseDown, $.kCGEventOtherMouseUp, $.kCGMouseButtonCenter] };
function click(which, times, x, y, flags) {
  const b = BUTTONS[which];
  for (let i = 1; i <= times; i++) { mouse(b[0], x, y, b[2], i, flags); mouse(b[1], x, y, b[2], i, flags); }
}
const KEYS = { a:0,s:1,d:2,f:3,h:4,g:5,z:6,x:7,c:8,v:9,b:11,q:12,w:13,e:14,r:15,y:16,t:17,"1":18,"2":19,"3":20,"4":21,"6":22,"5":23,"=":24,"9":25,"7":26,"-":27,"8":28,"0":29,"]":30,o:31,u:32,"[":33,i:34,p:35,l:37,j:38,"'":39,k:40,";":41,"\\\\":42,",":43,"/":44,n:45,m:46,".":47,"\`":50,
  enter:36, return:36, tab:48, space:49, backspace:51, delete:117, del:117, escape:53, esc:53, home:115, end:119, page_up:116, pageup:116, page_down:121, pagedown:121, left:123, right:124, down:125, up:126,
  f1:122,f2:120,f3:99,f4:118,f5:96,f6:97,f7:98,f8:100,f9:101,f10:109,f11:103,f12:111, minus:27, equal:24, plus:24, comma:43, period:47, slash:44, semicolon:41, quote:39, apostrophe:39, bracketleft:33, bracketright:30, backslash:42, grave:50 };
const FLAGS = { cmd: $.kCGEventFlagMaskCommand, command: $.kCGEventFlagMaskCommand, super: $.kCGEventFlagMaskCommand, meta: $.kCGEventFlagMaskCommand, win: $.kCGEventFlagMaskCommand, ctrl: $.kCGEventFlagMaskControl, control: $.kCGEventFlagMaskControl, shift: $.kCGEventFlagMaskShift, alt: $.kCGEventFlagMaskAlternate, option: $.kCGEventFlagMaskAlternate };
function chord(keys) {
  let flags = 0; let code = -1;
  for (const part of keys.split("+")) {
    const k = part.trim().toLowerCase();
    if (FLAGS[k] !== undefined) flags |= FLAGS[k];
    else if (KEYS[k] !== undefined) code = KEYS[k];
    else refuse("'" + part + "' is not a key this knows — use a letter, a digit, a name like enter, tab, escape, f5, page_down, or a modifier cmd, ctrl, shift, alt");
  }
  return { flags: flags, code: code };
}
function key(c, down) { const e = $.CGEventCreateKeyboardEvent(null, c.code, down); $.CGEventSetFlags(e, c.flags); post(e); }
function press(keys) { const c = chord(keys); if (c.code < 0) refuse("'" + keys + "' names no key to press, only modifiers"); key(c, true); key(c, false); }
function type(text) {
  for (const ch of Array.from(text)) {
    if (ch === "\\n") { press("enter"); check(); continue; }
    const e = $.CGEventCreateKeyboardEvent(null, 0, true);
    $.CGEventKeyboardSetUnicodeString(e, ch.length, ch);
    post(e);
    const u = $.CGEventCreateKeyboardEvent(null, 0, false);
    $.CGEventKeyboardSetUnicodeString(u, ch.length, ch);
    post(u);
    check();
  }
}
function letGo() {
  to = null;
  try {
    if (held.chord !== null) { key(held.chord, false); held.chord = null; }
    if (held.button) { const p = here(); mouse($.kCGEventLeftMouseUp, p.x, p.y, $.kCGMouseButtonLeft, 1); }
  } catch (e) { }
}
// One step, through \`to\`: the real mouse and keyboard, or one app.
function run(step, at) {
  switch (step.action) {
    case "mouse_move": mouse($.kCGEventMouseMoved, at.x, at.y, $.kCGMouseButtonLeft, 0); break;
    case "left_click": click("left", 1, at.x, at.y, step.keys ? chord(step.keys).flags : 0); break;
    case "right_click": click("right", 1, at.x, at.y); break;
    case "middle_click": click("middle", 1, at.x, at.y); break;
    case "double_click": click("left", 2, at.x, at.y); break;
    case "triple_click": click("left", 3, at.x, at.y); break;
    case "left_mouse_down": mouse($.kCGEventLeftMouseDown, at.x, at.y, $.kCGMouseButtonLeft, 1); break;
    case "left_mouse_up": mouse($.kCGEventLeftMouseUp, at.x, at.y, $.kCGMouseButtonLeft, 1); break;
    case "left_click_drag": {
      // Posted, the drag goes in ten moves, as a hand would make it; the real mouse in one.
      const n = to !== null ? 10 : 1;
      mouse($.kCGEventLeftMouseDown, step.from.x, step.from.y, $.kCGMouseButtonLeft, 1); delay(0.08);
      for (let i = 1; i <= n; i++) { mouse($.kCGEventLeftMouseDragged, step.from.x + (step.x - step.from.x) * i / n, step.from.y + (step.y - step.from.y) * i / n, $.kCGMouseButtonLeft, 1); delay(n > 1 ? 0.015 : 0.08); }
      mouse($.kCGEventLeftMouseUp, step.x, step.y, $.kCGMouseButtonLeft, 1); break;
    }
    case "scroll": {
      if (to === null && step.x !== undefined) mouse($.kCGEventMouseMoved, at.x, at.y, $.kCGMouseButtonLeft, 0);
      const n = step.amount; const dy = step.direction === "up" ? n : step.direction === "down" ? -n : 0; const dx = step.direction === "left" ? n : step.direction === "right" ? -n : 0;
      const e = $.CGEventCreateScrollWheelEvent(null, $.kCGScrollEventUnitLine, 2, dy * 3, dx * 3);
      // Posted, the wheel says where it is, as the pointer would.
      if (to !== null) $.CGEventSetLocation(e, $.CGPointMake(at.x, at.y));
      post(e); break;
    }
    case "type": type(step.text); break;
    case "key": press(step.keys); break;
    case "hold_key": { const c = chord(step.keys); key(c, true); held.chord = c; pause(step.seconds); key(c, false); held.chord = null; break; }
  }
}
const POINTER = ["mouse_move", "left_click", "right_click", "middle_click", "double_click", "triple_click", "left_mouse_down", "left_mouse_up", "scroll", "left_click_drag"];
// Why a step cannot go to one app, or null.
function postWhy(step, win) {
  if (step.action === "hold_key") return "a held key needs the real keyboard";
  if (step.action === "left_click_drag" && target === null) {
    const a = windowAt(step.from.x, step.from.y), b = windowAt(step.x, step.y);
    if (!a || !b || a.kCGWindowNumber !== b.kCGWindowNumber) return "a drag from one window to another needs the real mouse";
  }
  if (win === null) return POINTER.indexOf(step.action) >= 0 ? "no window is at that point" : "no window has the keyboard";
  return null;
}
// Take the real mouse and keyboard (the engine holds the lock): the person's quiet, within what is left of the wait.
let waited = carry.waited_ms || 0;
function takeReal() {
  if (taken) return;
  if (policy.idleMs > 0 && quietS() * 1000 < policy.idleMs) {
    const from = Date.now();
    while (quietS() * 1000 < policy.idleMs) {
      if (Date.now() - $A.since >= policy.waitMs) {
        if (policy.whenBusy === "proceed") break;
        refuse("step " + index + ": the mouse and keyboard were in use - waited " + Math.round(policy.waitMs / 1000) + " s for " + (policy.idleMs / 1000) + " s of quiet" + (index > 1 ? "; " + (index - 1) + " steps were done before it" : ", and nothing was done") + (policy.whenBusy === "post" ? " (this step cannot be posted to a window on macOS)" : "") + ". Settings > Runs > Desktop says how long to wait and what to do then");
      }
      delay(0.1);
    }
    waited += Date.now() - from;
  }
  ours = Date.now();
  expect = here();
  before = { pid: frontPid(), at: expect };
  taken = true;
}
const worked = pass.worked || {};
const restored = [];
// Put back what the person had (posted modes; nothing of anyone else's seen): the pointer, and their app in front.
function restore() {
  if (!taken || mode === "real" || !policy.stopWhenTouched || before === null) return;
  try { check(); } catch (e) { return; }
  const p = here();
  if (Math.abs(p.x - before.at.x) > 1 || Math.abs(p.y - before.at.y) > 1) {
    $.CGWarpMouseCursorPosition($.CGPointMake(before.at.x, before.at.y));
    $.CGAssociateMouseAndMouseCursorPosition(true);
    restored.push("pointer");
  }
  const f = frontPid();
  if (f !== before.pid && worked[f] && before.pid > 0) {
    const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(before.pid);
    if (app && app.activateWithOptions($.NSApplicationActivateIgnoringOtherApps)) restored.push("foreground");
  }
}
const steps = $A.steps;
// The window the last screenshot showed: pointer steps go to it, covered or not.
let target = null;
if (mode !== "real" && $A.windowId) {
  target = windowById($A.windowId);
  if (target === null) refuse("window " + $A.windowId + ", the one the last screenshot showed, is closed, minimized or on another Space - bring it back with open_app focus, then take a new screenshot");
}
// The window the keys go to: the last one a step went to; before any, the one the agent's last call worked in.
let lastWin = target !== null ? target.kCGWindowNumber : null;
if (lastWin === null && mode !== "real" && $A.keysTo) { const w = windowById($A.keysTo); if (w && guarded.indexOf(w.kCGWindowOwnerPID) < 0) lastWin = w.kCGWindowNumber; }
let pointer = mode !== "real" && $A.pointer ? { x: $A.pointer.x, y: $A.pointer.y } : here();
if (taken) expect = here();
let index = $A.startAt || 0;
let posted = carry.posted || 0;
let real = carry.real || 0;
const fallbacks = (carry.fallbacks || []).slice();
function answer(extra) {
  const a = { cursor: pointer, posted: posted, real: real };
  if (fallbacks.length > 0) a.fallbacks = fallbacks;
  if (waited > 0) a.waited_ms = waited;
  if (lastWin !== null) a.window = lastWin;
  if (restored.length > 0) a.restored = restored;
  a.pass = { taken: taken, before: before, worked: worked };
  for (const k in extra || {}) a[k] = extra[k];
  return a;
}
// What the page check needs of a step: the window, in points; the point on the screen; what is held.
function checkStepOf(step, from, win) {
  const b = win.kCGWindowBounds;
  const c = { action: step.action, frame: { x: b.X, y: b.Y, width: b.Width, height: b.Height } };
  if (POINTER.indexOf(step.action) >= 0) c.point = { x: from.x, y: from.y };
  const keys = step.action === "key" || step.action === "left_click" ? step.keys : null;
  if (keys) { const f = chord(keys).flags; c.mods = { ctrl: (f & $.kCGEventFlagMaskControl) !== 0, shift: (f & $.kCGEventFlagMaskShift) !== 0, alt: (f & $.kCGEventFlagMaskAlternate) !== 0, meta: (f & $.kCGEventFlagMaskCommand) !== 0 }; }
  if (step.action === "double_click") c.times = 2;
  if (step.action === "triple_click") c.times = 3;
  return c;
}
// The call stopped after real steps (a page did not take one): only put back what the person had.
if ($A.finishOnly) { restore(); return answer(); }
try {
  for (let i = $A.startAt || 0; i < steps.length; i++) {
    const step = steps[i];
    index = i + 1;
    if (step.action === "wait") { pause(step.seconds); continue; }
    if (step.action === "cursor_position") continue;
    const at = step.x !== undefined ? { x: step.x, y: step.y } : pointer;
    const pointerStep = POINTER.indexOf(step.action) >= 0;
    const from = step.action === "left_click_drag" ? step.from : at;
    const win = pointerStep ? (target !== null ? target : windowAt(from.x, from.y)) : (lastWin !== null ? windowById(lastWin) : frontWindow());
    let why = null;
    let checked = false;
    if (mode !== "real") {
      why = postWhy(step, win);
      if (why === null && mode === "guarantee") {
        // A browser JaiRA's harness started says itself whether its page took the step: the engine arms it first.
        const browser = checkPids.indexOf(win.kCGWindowOwnerPID) >= 0 && unchecked.indexOf(i) < 0;
        if (browser && $A.armed !== i) { guard(win.kCGWindowOwnerPID, pointerStep ? "that point is on" : "the keyboard is in"); return answer({ arm: { index: i, pid: win.kCGWindowOwnerPID, step: checkStepOf(step, from, win) } }); }
        if (browser) checked = true;
        else why = unchecked.indexOf(i) >= 0 ? "the page cannot be checked there (the browser's own controls, or a frame of another page), and no other posted step is known to work on macOS yet (emulated: guarantee)" : "no posted step is known to work on macOS yet (emulated: guarantee)";
      }
      if (why === null) {
        guard(win.kCGWindowOwnerPID, pointerStep ? "that point is on" : "the keyboard is in");
        to = { pid: win.kCGWindowOwnerPID, window: win.kCGWindowNumber };
        try { run(step, at); } finally { to = null; }
        posted++;
        lastWin = win.kCGWindowNumber;
        worked[win.kCGWindowOwnerPID] = true;
        if (pointerStep) pointer = step.action === "left_click_drag" ? { x: step.x, y: step.y } : at;
        delay(0.05);
        if (checked) return answer({ check: { index: i, pid: win.kCGWindowOwnerPID, action: step.action } });
        continue;
      }
    }
    // The real mouse and keyboard: the engine takes the lock first.
    if (!$A.realAllowed) return answer({ needsReal: i });
    takeReal();
    if (why !== null) {
      let note = "step " + index + " (" + step.action + (step.keys ? " " + step.keys : "") + "): " + why + ", so it went as real input";
      // The real mouse and keyboard reach what is in front: bring the app this call works in forward first.
      const mine = lastWin !== null ? windowById(lastWin) : null;
      if (mine !== null && frontPid() !== mine.kCGWindowOwnerPID && (!pointerStep || pidAt(from.x, from.y) !== mine.kCGWindowOwnerPID)) {
        guard(mine.kCGWindowOwnerPID, "the window this call works in is");
        const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(mine.kCGWindowOwnerPID);
        if (app && app.activateWithOptions($.NSApplicationActivateIgnoringOtherApps)) { delay(0.2); note += ", after bringing its app to the front"; worked[mine.kCGWindowOwnerPID] = true; }
      }
      fallbacks.push(note);
    }
    if (["left_click", "right_click", "middle_click", "double_click", "triple_click", "left_mouse_down", "scroll"].indexOf(step.action) >= 0) guard(pidAt(at.x, at.y), "that point is on");
    if (step.action === "left_click_drag") { guard(pidAt(step.from.x, step.from.y), "the drag starts on"); guard(pidAt(step.x, step.y), "the drag ends on"); }
    if (["type", "key", "hold_key"].indexOf(step.action) >= 0) guard(frontPid(), "the keyboard is in");
    run(step, at);
    real++;
    pointer = here();
    const went = pointerStep ? windowAt(pointer.x, pointer.y) : frontWindow();
    if (went !== null) { lastWin = went.kCGWindowNumber; worked[went.kCGWindowOwnerPID] = true; }
    delay(0.05);
    check();
  }
  restore();
} catch (e) {
  letGo();
  const m = String(e && e.message || e);
  if (m.indexOf("STOPPED: ") === 0) refuse("step " + index + ": " + m.slice(9) + ", so the agent let go of the mouse and keyboard there - " + (index - 1) + " steps were done before it");
  if (m.indexOf("REFUSED: ") === 0) { try { restore(); } catch (x) { } refuse(m.slice(9)); }
  throw e;
}
return answer();
`;

// --- the backend ---------------------------------------------------------------------------------

export class MacSystem implements SystemBackend {
  readonly os = "macos" as const;
  /** A restart or shut-down counting down, which `cancel` stops. */
  private pending: ReturnType<typeof setTimeout> | undefined;

  async readSystem(about: SystemAbout, log: LogQuery): Promise<JsonValue> {
    switch (about) {
      case "summary": {
        const vers = await out("/usr/bin/sw_vers", []);
        const field = (name: string): string => new RegExp(`${name}:\\s*(.+)`).exec(vers)?.[1]?.trim() ?? "";
        const model = (await run("/usr/sbin/sysctl", ["-n", "hw.model"])).stdout.trim();
        return { os: { name: field("ProductName"), version: field("ProductVersion"), build: field("BuildVersion") }, model, elevated: process.getuid?.() === 0, time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone };
      }
      case "hardware": {
        const json = JSON.parse(await out("/usr/sbin/system_profiler", ["-json", "SPHardwareDataType", "SPDisplaysDataType"], { timeoutMs: 60_000 })) as Record<string, Array<Record<string, unknown>>>;
        const hw = json["SPHardwareDataType"]?.[0] ?? {};
        return {
          machine: { model: hw["machine_name"] ?? null, identifier: hw["machine_model"] ?? null, chip: hw["chip_type"] ?? hw["cpu_type"] ?? null, memory: hw["physical_memory"] ?? null, serial_hidden: true },
          gpus: (json["SPDisplaysDataType"] ?? []).map((gpu) => ({ name: gpu["sppci_model"] ?? gpu["_name"] ?? null, cores: gpu["sppci_cores"] ?? null })),
        } as JsonValue;
      }
      case "disks":
        return parseDf(await out("/bin/df", ["-kP"]));
      case "network": {
        const gateway = /gateway:\s*(\S+)/.exec((await run("/sbin/route", ["-n", "get", "default"])).stdout)?.[1];
        const dns = [...new Set([...(await run("/usr/sbin/scutil", ["--dns"])).stdout.matchAll(/nameserver\[\d+\]\s*:\s*(\S+)/g)].map((m) => m[1]!))];
        return Object.entries(networkInterfaces()).map(([name, addresses]) => ({
          name,
          addresses: (addresses ?? []).map((a) => a.address),
          mac: (addresses ?? []).find((a) => a.mac !== "00:00:00:00:00:00")?.mac ?? null,
          ...(name === "en0" && gateway !== undefined ? { gateways: [gateway] } : {}),
          ...(name === "en0" ? { dns } : {}),
        })) as JsonValue;
      }
      case "users": {
        const listed = await out("/usr/bin/dscl", [".", "-list", "/Users", "UniqueID"]);
        const users = listed.split(/\r?\n/).flatMap((line) => {
          const m = /^(\S+)\s+(-?\d+)$/.exec(line.trim());
          return m !== null && Number(m[2]) >= 500 ? [{ name: m[1]!, uid: Number(m[2]) }] : [];
        });
        return { current: userInfo().username, users };
      }
      case "logs": {
        const predicates = [
          ...(log.log !== undefined ? [`subsystem == ${JSON.stringify(log.log)}`] : []),
          ...(log.level === "critical" ? ["messageType == fault"] : log.level === "error" ? ["(messageType == error OR messageType == fault)"] : []),
        ];
        const args = ["show", "--style", "ndjson", "--last", `${log.sinceMinutes}m`, ...(predicates.length > 0 ? ["--predicate", predicates.join(" AND ")] : [])];
        const text = await out("/usr/bin/log", args, { timeoutMs: 120_000 });
        const entries = text
          .split(/\r?\n/)
          .flatMap((line) => {
            try {
              const e = JSON.parse(line) as Record<string, unknown>;
              return e["eventMessage"] !== undefined ? [{ time: String(e["timestamp"] ?? ""), level: String(e["messageType"] ?? ""), provider: String(e["subsystem"] || e["processImagePath"] || ""), message: String(e["eventMessage"]).slice(0, 2000) }] : [];
            } catch {
              return [];
            }
          });
        return entries.slice(-log.limit).reverse() as JsonValue;
      }
    }
  }

  async power(action: PowerAction, delaySeconds: number): Promise<JsonValue> {
    const say = async (verb: string): Promise<void> => {
      await out("/usr/bin/osascript", ["-e", `tell application "System Events" to ${verb}`]);
    };
    switch (action) {
      case "restart":
      case "shut_down": {
        if (this.pending !== undefined) clearTimeout(this.pending);
        const verb = action === "restart" ? "restart" : "shut down";
        // macOS's own restart asks each app to quit, as the Apple menu does; it waits here first.
        this.pending = setTimeout(() => {
          this.pending = undefined;
          void say(verb).catch(() => undefined);
        }, Math.max(0, delaySeconds) * 1000);
        return { done: `${action === "restart" ? "restarting" : "shutting down"} in ${Math.round(delaySeconds)} s — 'cancel' stops it until then` };
      }
      case "cancel":
        if (this.pending === undefined) throw new SystemToolRefusal("nothing is counting down — a restart or shut-down this did not start cannot be cancelled here");
        clearTimeout(this.pending);
        this.pending = undefined;
        return { done: "the pending restart or shut-down is cancelled" };
      case "sleep":
        await out("/usr/bin/pmset", ["sleepnow"]);
        return { done: "going to sleep" };
      case "hibernate":
        throw new SystemToolRefusal("a Mac does not hibernate on request — 'sleep' puts it to sleep, and macOS decides when to hibernate");
      case "sign_out":
        await say("log out");
        return { done: "signing out — apps are asked to quit first" };
      case "lock":
        await out("/usr/bin/pmset", ["displaysleepnow"]);
        return { done: "the display is asleep — it is locked when the Mac asks for the password on waking (Lock Screen settings)" };
    }
  }

  async processes(): Promise<ProcessRow[]> {
    return parsePs(await out("/bin/ps", ["-axo", "pid=,ppid=,rss=,time=,lstart=,comm="]));
  }

  /** Each process's account (decision 0032, ruling 4): `ps` reads every one's. */
  async owners(): Promise<Record<string, string>> {
    const owners: Record<string, string> = {};
    for (const line of (await out("/bin/ps", ["-axo", "pid=,user="])).split(/\r?\n/)) {
      const m = /^\s*(\d+)\s+(\S+)\s*$/.exec(line);
      if (m !== null) owners[m[1]!] = m[2]!;
    }
    return owners;
  }

  /**
   * Where `pid`'s stdout and stderr go (decision 0032, ruling 6): `lsof` on descriptors 1 and 2, each
   * one's type and name. `lsof` says nothing of another account's process without root.
   */
  async outputTargets(pid: number): Promise<OutputTargets> {
    const done = await run("/usr/sbin/lsof", ["-a", "-p", String(pid), "-d", "1,2", "-F", "ftn"], { timeoutMs: 15_000 });
    return lsofTargets(done.stdout, done.code === 0 ? undefined : firstLines(done.stderr) || `no descriptors of ${pid} could be listed — it has ended, or it is another account's`);
  }

  /** A group's members as Directory Services lists them (`users:`); those for whom it is only the primary group are not. */
  async groupMembers(group: string): Promise<string[]> {
    const text = await out("/usr/bin/dscacheutil", ["-q", "group", "-a", "name", group]);
    if (!/^name:/m.test(text)) throw new SystemToolRefusal(`there is no group '${group}' on this Mac`);
    const users = /^users:\s*(.*)$/m.exec(text)?.[1] ?? "";
    return users.split(/\s+/).filter((u) => u.length > 0);
  }

  async stopProcess(pid: number, options: { started?: string; tree: boolean; force: boolean }): Promise<{ stopped: boolean; how: string }> {
    const rows = await this.processes();
    const row = rows.find((r) => r.pid === pid);
    if (row === undefined) throw new SystemToolRefusal(`no process ${pid} is running`);
    if (options.started !== undefined && row.started !== options.started) throw new SystemToolRefusal(`process ${pid} is not the one listed: that one has ended, and the number is another program's now`);
    const pids = [pid];
    if (options.tree) {
      for (let i = 0; i < pids.length; i++) for (const child of rows) if (child.parent_pid === pids[i] && !pids.includes(child.pid)) pids.push(child.pid);
    }
    const signal = options.force ? "SIGKILL" : "SIGTERM";
    for (const target of pids) {
      try {
        process.kill(target, signal);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "EPERM") throw new SystemToolRefusal(`process ${target} belongs to another user — stopping it needs an administrator`);
      }
    }
    if (options.force) return { stopped: true, how: `killed${pids.length > 1 ? `, with ${pids.length - 1} it started` : ""}` };
    // Asked to end; what has not in 5 s is killed.
    for (let waited = 0; waited < 5000; waited += 250) {
      if (pids.every((p) => !alive(p))) return { stopped: true, how: "asked to end, and it did" };
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    for (const target of pids) if (alive(target)) process.kill(target, "SIGKILL");
    return { stopped: true, how: "asked to end; killed when it had not in 5 s" };
  }

  async services(): Promise<ServiceRow[]> {
    return parseLaunchctlList(await out("/bin/launchctl", ["list"]));
  }

  async controlService(name: string, action: ServiceAction, startType?: StartType): Promise<ServiceRow> {
    if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new SystemToolRefusal(`'${name}' is not a service's label — list_services lists them`);
    const target = `gui/${process.getuid?.() ?? 501}/${name}`;
    const args =
      action === "start"
        ? ["kickstart", target]
        : action === "restart"
          ? ["kickstart", "-k", target]
          : action === "stop"
            ? ["kill", "SIGTERM", target]
            : action === "set_start_type"
              ? [startType === "disabled" ? "disable" : "enable", target]
              : undefined;
    if (args === undefined) throw new SystemToolRefusal(`a launchd job cannot ${action} — start, stop, restart or set_start_type`);
    const done = await run("/bin/launchctl", args);
    if (done.code !== 0) {
      if (/Operation not permitted|not privileged|Permission denied/i.test(done.stderr)) throw new SystemToolRefusal(`changing '${name}' needs an administrator — a system service is changed with sudo launchctl, by the person`);
      throw new Error(`launchctl ${args[0]} failed (${done.code}): ${firstLines(done.stderr || done.stdout)}`);
    }
    return (await this.services()).find((s) => s.name === name) ?? { name, status: "unknown" };
  }

  async software(kind: SoftwareKind): Promise<SoftwareRow[]> {
    if (kind === "apps") throw new SystemToolRefusal("on macOS the App Store's apps are among the 'programs'");
    if (kind === "modules") throw new SystemToolRefusal("'modules' are PowerShell's — on macOS: 'programs' (the applications) or 'packages' (Homebrew's)");
    if (kind === "packages") {
      const formulae = await run("brew", ["list", "--versions", "--formula"], { timeoutMs: 60_000 });
      if (formulae.code !== 0) throw new SystemToolRefusal("Homebrew is not installed on this Mac — https://brew.sh");
      const casks = await run("brew", ["list", "--versions", "--cask"], { timeoutMs: 60_000 });
      return [...parseBrewList(formulae.stdout, false), ...(casks.code === 0 ? parseBrewList(casks.stdout, true) : [])];
    }
    const rows: SoftwareRow[] = [];
    for (const folder of ["/Applications", "/Applications/Utilities", join(homedir(), "Applications")]) {
      let names: string[] = [];
      try {
        names = readdirSync(folder).filter((n) => n.endsWith(".app"));
      } catch {
        continue;
      }
      for (const name of names) {
        const info = await run("/usr/bin/plutil", ["-convert", "json", "-o", "-", join(folder, name, "Contents", "Info.plist")]);
        let plist: Record<string, unknown> = {};
        try {
          plist = JSON.parse(info.stdout) as Record<string, unknown>;
        } catch {
          // A plist JSON cannot hold (a date, data) — the app is listed by its name.
        }
        const version = plist["CFBundleShortVersionString"] ?? plist["CFBundleVersion"];
        rows.push({ name: name.replace(/\.app$/, ""), ...(typeof plist["CFBundleIdentifier"] === "string" ? { id: plist["CFBundleIdentifier"] } : {}), ...(typeof version === "string" ? { version } : {}), kind: "program" });
      }
    }
    return rows;
  }

  async installSoftware(request: InstallRequest, timeoutMs: number): Promise<InstallResult> {
    if (request.manager !== "brew") throw new SystemToolRefusal(`'${request.manager}' is not a package manager on macOS — use brew`);
    if (request.version !== undefined) throw new SystemToolRefusal("Homebrew installs the current version — name a versioned formula instead (python@3.12)");
    const args = request.action === "install" ? ["install", request.id] : request.action === "upgrade" ? ["upgrade", request.id] : ["uninstall", request.id];
    const done = await run("brew", args, { timeoutMs });
    const text = `${done.stdout}\n${done.stderr}`.split(/\r?\n/).filter((l) => l.trim().length > 0);
    return { exit_code: done.code, output: text.slice(-40).join("\n") };
  }

  async readSettings(request: ReadSettingsRequest): Promise<JsonValue> {
    switch (request.area) {
      case "registry":
        throw new SystemToolRefusal("the registry is Windows' — on macOS a program's settings are its 'defaults' domain");
      case "environment":
        throw new SystemToolRefusal("macOS keeps no store of environment variables — a shell's are in its profile (~/.zprofile, ~/.zshrc): read them with read_file");
      case "time":
        return { now: new Date().toISOString(), time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone, utc_offset_minutes: -new Date().getTimezoneOffset() };
      case "defaults": {
        const domain = request.key;
        if (domain === undefined || !DOMAIN.test(domain)) throw new SystemToolRefusal("name the domain: `key`, like com.apple.dock, or NSGlobalDomain");
        if (request.name !== undefined) {
          const one = await run("/usr/bin/defaults", ["read", domain, request.name]);
          if (one.code !== 0) throw new SystemToolRefusal(`the domain ${domain} has no key '${request.name}'`);
          const type = (await run("/usr/bin/defaults", ["read-type", domain, request.name])).stdout.replace(/^Type is\s*/i, "").trim();
          return { domain, name: request.name, type, value: one.stdout.trim() };
        }
        const exported = await run("/usr/bin/defaults", ["export", domain, "-"]);
        if (exported.code !== 0) throw new SystemToolRefusal(`there is no defaults domain '${domain}'`);
        const asJson = await run("/usr/bin/plutil", ["-convert", "json", "-o", "-", "-"], { input: exported.bytes });
        if (asJson.code === 0) return { domain, values: JSON.parse(asJson.stdout) as JsonValue };
        // It holds a date or data, which JSON cannot: as macOS writes it, then.
        return { domain, plist: exported.stdout.slice(0, 50_000) };
      }
    }
  }

  async writeSettings(request: WriteSettingsRequest): Promise<JsonValue> {
    switch (request.area) {
      case "registry":
        throw new SystemToolRefusal("the registry is Windows' — on macOS a program's settings are its 'defaults' domain");
      case "environment":
        throw new SystemToolRefusal("macOS keeps no store of environment variables — a shell's are set in its profile (~/.zprofile): edit it with the file tools");
      case "time_zone": {
        const zone = typeof request.value === "string" ? request.value : "";
        const done = await run("/usr/sbin/systemsetup", ["-settimezone", zone]);
        if (done.code !== 0 || /administrator|privilege/i.test(done.stdout + done.stderr)) throw new SystemToolRefusal("setting the time zone needs an administrator on macOS — the person sets it in System Settings → General → Date & Time");
        return { time_zone: zone };
      }
      case "defaults": {
        const domain = request.key;
        if (domain === undefined || !DOMAIN.test(domain)) throw new SystemToolRefusal("name the domain: `key`, like com.apple.dock, or NSGlobalDomain");
        const name = request.name!;
        if (request.delete === true) {
          await out("/usr/bin/defaults", ["delete", domain, name]);
          return { deleted: true, domain, name };
        }
        const value = request.value;
        const type = request.type ?? (typeof value === "boolean" ? "bool" : typeof value === "number" ? (Number.isInteger(value) ? "int" : "float") : "string");
        if (!["string", "int", "float", "bool"].includes(type)) throw new SystemToolRefusal("a defaults value is a string, int, float or bool");
        await out("/usr/bin/defaults", ["write", domain, name, `-${type}`, String(value)]);
        return { set: true, domain, name, type, note: "an app that is running may keep its old value until it is restarted" };
      }
    }
  }

  async readClipboard(): Promise<ClipboardContent> {
    const text = (await run("/usr/bin/pbpaste", [])).stdout;
    const picture = await run("/usr/bin/osascript", ["-e", "try", "-e", "return (the clipboard as «class PNGf»)", "-e", "on error", "-e", 'return ""', "-e", "end try"]);
    const hex = /«data PNGf([0-9A-Fa-f]+)»/.exec(picture.stdout)?.[1];
    const png = hex !== undefined ? Buffer.from(hex, "hex") : undefined;
    return {
      ...(text.length > 0 ? { text } : {}),
      ...(png !== undefined && png.length > 24 ? { image: { png, width: png.readUInt32BE(16), height: png.readUInt32BE(20) } } : {}),
    };
  }

  async writeClipboard(write: ClipboardWrite): Promise<void> {
    if (write.text !== undefined) {
      await out("/usr/bin/pbcopy", [], { input: write.text });
      return;
    }
    if (write.imageFile !== undefined) {
      await jxa(`${REFUSE}
        const image = $.NSImage.alloc.initWithContentsOfFile($A.file);
        if (image.isNil()) refuse("that file is no picture macOS can read");
        const board = $.NSPasteboard.generalPasteboard; board.clearContents; board.writeObjects($([image]));
        return true;`, { file: write.imageFile });
      return;
    }
    if (write.files !== undefined) {
      await jxa(`const board = $.NSPasteboard.generalPasteboard; board.clearContents;
        board.writeObjects($($A.files.map(f => $.NSURL.fileURLWithPath(f)))); return true;`, { files: write.files });
    }
  }

  windows(): Promise<WindowRow[]> {
    return jxa<WindowRow[]>(WINDOWS, null);
  }

  async openApp(request: OpenRequest): Promise<JsonValue> {
    switch (request.action) {
      case "launch":
      case "open": {
        // Through the harness (decision 0019 §The harness, macOS): JaiRA's, and quit when JaiRA quits.
        const started = await macHarness().open(request);
        const what = request.action === "launch" ? { launched: request.app ?? "" } : { opened: request.target ?? "", ...(request.app !== undefined ? { with: request.app } : {}) };
        return { ...what, ...started } as unknown as JsonValue;
      }
      case "focus":
        return jxa<JsonValue>(FOCUS, { windowId: request.windowId });
      case "close": {
        // macOS closes a window through its app: bring it forward, then Command-W — what its close button does.
        await jxa<JsonValue>(FOCUS, { windowId: request.windowId });
        await this.input([{ action: "key", keys: "cmd+w" }], []);
        return { asked_to_close: true };
      }
    }
  }

  async screenshot(request: ScreenshotRequest): Promise<ScreenPicture> {
    return withScratch(async (dir) => {
      const file = join(dir, "screen.png");
      let region: ScreenPicture["region"];
      let kept = false;
      if (request.windowId !== undefined) {
        const window = (await this.windows()).find((w) => w.window_id === request.windowId);
        if (window === undefined) throw new SystemToolRefusal(`there is no window ${request.windowId} — list_windows lists them`);
        region = window.bounds;
        await this.capture(["-x", "-o", "-l", String(request.windowId), file]);
        // Not on screen: what the window server kept of it, which no other app can make it draw again unseen.
        if (window.minimized) kept = true;
      } else {
        const displays = await jxa<Array<{ x: number; y: number; width: number; height: number }>>(DISPLAYS, null);
        const index = request.display ?? 0;
        const display = displays[index];
        if (display === undefined) throw new SystemToolRefusal(`there are ${displays.length} displays, numbered from 0`);
        region = { x: display.x, y: display.y, width: display.width, height: display.height };
        await this.capture(["-x", "-D", String(index + 1), file]);
      }
      // Scaled so the long side is at most maxSide — a Retina picture is twice the points it shows.
      await out("/usr/bin/sips", ["-Z", String(request.maxSide), file]);
      const png = readFileSync(file);
      return { png, width: png.readUInt32BE(16), height: png.readUInt32BE(20), region, ...(kept ? { kept: true } : {}) };
    });
  }

  /** `screencapture`, which writes nothing — or a picture of the desktop alone — where Screen Recording is not granted. */
  private async capture(args: string[]): Promise<void> {
    const done = await run("/usr/sbin/screencapture", args);
    const file = args[args.length - 1]!;
    let written = 0;
    try {
      written = readFileSync(file).length;
    } catch {
      written = 0;
    }
    if (done.code !== 0 || written === 0) throw new SystemToolRefusal(`macOS did not let JaiRA take the picture — the person grants it in ${GRANT.screen}`);
  }

  /**
   * Always the real mouse and keyboard: posting to a window (`mode`) is built for Windows only so far.
   * The whole call holds the machine-wide lock ({@link REAL_INPUT_LOCK_FILE}) — every JaiRA engine on
   * this Mac, and any program that takes it — and the script waits for the person's quiet within what
   * is left of `waitMs` (decision 0019 §Posted input).
   */
  async input(steps: readonly InputStep[], guarded: readonly number[], options: InputOptions = {}): Promise<InputDone> {
    const { signal, mode = "best_effort", windowId, realInput = DEFAULT_REAL_INPUT } = options;
    const seconds = steps.reduce((sum, step) => sum + ("seconds" in step ? step.seconds : 0), 0);
    const timeoutMs = 30_000 + seconds * 1000 + realInput.waitMs;
    const base = { steps, protected: guarded, mode, realInput, ...(windowId !== undefined ? { windowId } : {}) };
    // `guarantee`: the browsers JaiRA's harness started check posted steps themselves.
    const browsers = mode === "guarantee" ? (sharedMacHarness?.browsers() ?? new Map<number, string>()) : new Map<number, string>();
    const checks = new Map<number, PageCheck>();
    try {
      return await driveMacInput(steps, options, {
        run: (args) => jxa<MacPass>(INPUT, { ...base, ...args }, { timeoutMs, ...(signal !== undefined ? { signal } : {}) }),
        lock: async () => {
          const fd = await takeFileLock(REAL_INPUT_LOCK_FILE, realInput.waitMs, signal);
          return fd === undefined ? undefined : () => releaseFileLock(fd);
        },
        browsers: [...browsers.keys()],
        checkFor: (pid) => {
          const app = browsers.get(pid);
          if (app === undefined) return undefined;
          let check = checks.get(pid);
          if (check === undefined) {
            check = new PageCheck((method, params, sessionId) => macHarness().devtools(app, method, params ?? {}, sessionId, 5000));
            checks.set(pid, check);
          }
          return check;
        },
      });
    } finally {
      await Promise.all([...checks.values()].map((check) => check.close()));
    }
  }
}

/** One run of the macOS input script, and why it ended before the last step, if it did. */
export type MacPass = InputDone & {
  /** The step that needs the real mouse and keyboard, which the engine takes first. */
  needsReal?: number;
  /** A step to a browser's page, to be armed before it is posted. */
  arm?: { index: number; pid: number; step: CheckStep };
  /** A step just posted to a browser's page, to be asked of it. */
  check?: { index: number; pid: number; action: string };
  /** What the next run carries on from. */
  pass?: unknown;
};

/** What {@link driveMacInput} runs the script with. */
export interface MacInputDeps {
  run: (args: Record<string, unknown>) => Promise<MacPass>;
  /** Take the machine-wide lock within the wait: how to let go of it, or nothing when another holds it. */
  lock: () => Promise<(() => void) | undefined>;
  /** `guarantee`: the pids of the browsers whose pages check posted steps. */
  browsers?: readonly number[];
  checkFor?: (pid: number) => PageCheck | undefined;
}

/**
 * The macOS input script, run as many times as the call needs (decision 0019 §Posted input, macOS): until
 * the first step that needs the real mouse and keyboard, then again holding the lock; and, with
 * `guarantee`, around each step to a browser's page — armed before, asked after. A step the page did not
 * take stops the call there: it was posted, and is not sent again.
 */
export async function driveMacInput(steps: readonly InputStep[], options: InputOptions, deps: MacInputDeps): Promise<InputDone> {
  const { mode = "best_effort", realInput = DEFAULT_REAL_INPUT } = options;
  let startAt = 0;
  let carry: Record<string, unknown> = {};
  let at = options.pointer;
  let keys = options.keysTo;
  let armed: number | undefined;
  const unchecked: number[] = [];
  let confirmed = 0;
  let release: (() => void) | undefined;
  let since = Date.now();
  const takeLock = async (index: number): Promise<void> => {
    since = Date.now();
    release = await deps.lock();
    if (release === undefined) {
      throw new SystemToolRefusal(
        `step ${index + 1}: another program held the real mouse and keyboard (${REAL_INPUT_LOCK_FILE}) — waited ${Math.round(realInput.waitMs / 1000)} s; ${index > 0 ? `${index} steps were done before it` : "nothing was done"}. Settings → Runs → Desktop says how long to wait`,
      );
    }
  };
  try {
    if (mode === "real") await takeLock(0);
    const args = (): Record<string, unknown> => ({
      realAllowed: release !== undefined,
      since,
      startAt,
      carry,
      unchecked,
      ...(armed !== undefined ? { armed } : {}),
      ...(deps.browsers !== undefined && deps.browsers.length > 0 ? { check: deps.browsers } : {}),
      ...(keys !== undefined ? { keysTo: keys } : {}),
      ...(at !== undefined && mode !== "real" ? { pointer: at } : {}),
    });
    // Each run ends at a step, or at the end; a step comes back at most three times (arm, check, real).
    for (let runs = 0; runs <= steps.length * 3 + 1; runs++) {
      const { needsReal, arm, check, pass, ...done } = await deps.run(args());
      carry = { ...done, pass };
      at = done.cursor ?? at;
      keys = done.window ?? keys;
      if (arm !== undefined) {
        const page = deps.checkFor?.(arm.pid);
        const ready = page !== undefined && (await page.arm(arm.step).catch(() => false));
        if (ready) armed = arm.index;
        else unchecked.push(arm.index);
        startAt = arm.index;
        continue;
      }
      if (check !== undefined) {
        armed = undefined;
        const verdict = (await deps.checkFor?.(check.pid)?.check().catch((e: unknown) => ({ status: "wrong" as const, why: `the page check failed (${e instanceof Error ? e.message : String(e)})` }))) ?? { status: "unseen" as const };
        if (verdict.status === "seen") {
          confirmed++;
          startAt = check.index + 1;
          continue;
        }
        // What the person had is put back, if real steps came before; then the call stops here.
        if ((pass as { taken?: boolean } | undefined)?.taken === true) await deps.run({ ...args(), finishOnly: true }).catch(() => undefined);
        const said = verdict.status === "unseen" ? "the page did not take it" : verdict.why;
        throw new SystemToolRefusal(
          `step ${check.index + 1} (${check.action}): posted to the browser, and ${said} (checked over DevTools; emulated: guarantee). It was not sent again, so as not to act twice - take a screenshot to see where it went. ${check.index} steps were done before it`,
        );
      }
      if (needsReal !== undefined) {
        await takeLock(needsReal);
        startAt = needsReal;
        continue;
      }
      return { ...(done as InputDone), ...(confirmed > 0 ? { confirmed } : {}) };
    }
    throw new Error("the input script did not finish its steps");
  } finally {
    release?.();
  }
}

/** An app's bundle as JXA reads it: from a bundle's path, its identifier and executable. */
const BUNDLE_OF = `
function bundleOf(path) {
  if (!path) return null;
  const b = $.NSBundle.bundleWithPath(path);
  if (!b || b.isNil()) return { path: path };
  const id = ObjC.unwrap(b.bundleIdentifier);
  const exe = ObjC.unwrap(b.executablePath);
  const out = { path: path };
  if (id) out.bundleId = id;
  if (exe) out.executable = exe;
  return out;
}
const ws = $.NSWorkspace.sharedWorkspace;
`;

/** An app by its path, bundle identifier or name (as Finder names it). */
const RESOLVE_APP = `
${BUNDLE_OF}
const a = $A.app;
if (a.indexOf("/") === 0) return $.NSFileManager.defaultManager.fileExistsAtPath(a) ? bundleOf(a) : null;
const byId = ws.URLForApplicationWithBundleIdentifier(a);
if (byId && !byId.isNil()) return bundleOf(ObjC.unwrap(byId.path));
const byName = ws.fullPathForApplication(a);
return byName && !byName.isNil() ? bundleOf(ObjC.unwrap(byName)) : null;
`;

/** The app that opens a file or a link. */
const APP_FOR = `
${BUNDLE_OF}
const t = $A.target;
const url = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(t) ? $.NSURL.URLWithString(t) : $.NSURL.fileURLWithPath(t);
if (!url || url.isNil()) return null;
const app = ws.URLForApplicationToOpenURL(url);
return app && !app.isNil() ? bundleOf(ObjC.unwrap(app.path)) : null;
`;

/** The processes of a bundle running now. */
const RUNNING_OF = `
const list = ObjC.unwrap($.NSRunningApplication.runningApplicationsWithBundleIdentifier($A.bundleId)) || [];
return list.map(a => a.processIdentifier);
`;

/** Ask apps to quit, as Command-Q does. */
const TERMINATE = `
for (const pid of $A.pids) { const a = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid); if (a && !a.isNil()) a.terminate; }
return true;
`;

let sharedMacHarness: MacAppHarness | undefined;

/** The engine's macOS harness, made on first use and closed with the Windows one ({@link onAppHarnessClose}). */
function macHarness(): MacAppHarness {
  if (sharedMacHarness === undefined) {
    const harness = new MacAppHarness(
      {
        resolve: (app) => jxa<MacApp | null>(RESOLVE_APP, { app }),
        appFor: (target) => jxa<MacApp | null>(APP_FOR, { target }),
        running: async (bundleId) => (await jxa<number[] | null>(RUNNING_OF, { bundleId })) ?? [],
        terminate: async (pids) => {
          await jxa<boolean>(TERMINATE, { pids });
        },
        open: async (args) => {
          await out("/usr/bin/open", args);
        },
      },
      harnessProfilesDir,
    );
    const forget = onAppHarnessClose(async (graceMs) => {
      forget();
      sharedMacHarness = undefined;
      await harness.quit(graceMs);
    });
    sharedMacHarness = harness;
  }
  return sharedMacHarness;
}

/** Is a process still there? */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** For a test: write a file a script reads. */
export function scratchFile(dir: string, name: string, text: string): string {
  const file = join(dir, name);
  writeFileSync(file, text);
  return file;
}

/** For a test: the JXA scripts, to parse and to run against a stand-in for macOS. */
export const MAC_JXA = { INPUT, RESOLVE_APP, APP_FOR, RUNNING_OF, TERMINATE };
