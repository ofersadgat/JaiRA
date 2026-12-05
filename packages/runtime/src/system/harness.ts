/**
 * The app harness (Windows, decision 0019 §The harness): what `open_app` launches and opens runs as a
 * child of one long-lived helper per engine, which holds what a parent has over its child.
 *
 * - **A job that ends with JaiRA.** Every process the harness starts is put in one Job Object with
 *   `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` and no breakaway; the helper holds its only handle. The helper
 *   is a plain child of the engine, which libuv keeps in a kill-on-close job of its own, so when the
 *   engine ends — quit or crash — the helper ends, its handle closes, and every app it started ends
 *   too. On a quit {@link closeAppHarness} first asks their windows to close and waits a moment. An app
 *   opened through the shell (`harness: false`) joins the same job when the shell hands back a new
 *   process; one that handed off to a copy of itself already running is not JaiRA's, and stays.
 * - **Started suspended**, put in the job, then let run — so everything it starts is in the job from
 *   its first instruction. Between the two is where phase B's hooks would load ({@link HarnessHooks}).
 * - **What the parent gives its kind of app.** A Chromium browser gets a profile of its own under
 *   JaiRA's (a second instance, since a browser already running takes a new window into itself and the
 *   harness would hold nothing), keeps drawing while covered (`CalculateNativeWinOcclusion` off), and a
 *   DevTools pipe on its file descriptors 3 and 4 that only the harness holds (`--remote-debugging-pipe`).
 *   An Electron app keeps drawing while covered. Anything else is started as it is.
 *
 * Not a sandbox: the app runs as the person, with everything they can reach.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, win32 } from "node:path";
import { createLogger } from "@declarative-ai/log";
import type { JsonValue } from "@declarative-ai/exec";
import { SystemToolRefusal, type OpenRequest } from "./types";

const log = createLogger("jaira.runtime.harness");

/**
 * Phase B of the harness, not built (the person, 2026-11-28: "keep a stub for phase b"): a library
 * loaded into the app while it is still suspended, hooking how it reads the mouse and keyboard
 * (`GetCursorPos`, `GetAsyncKeyState`, `WindowFromPoint`, `TrackMouseEvent`) so posted input can carry
 * all of it. Only `none` is accepted; the helper refuses anything else where the hooks would load.
 */
export type HarnessHooks = "none";

/** Chromium browsers by program name: their own profile, a DevTools pipe, drawing while covered. */
export const CHROMIUM_BROWSERS = new Set(["chrome.exe", "msedge.exe", "brave.exe", "chromium.exe", "vivaldi.exe"]);

/** Programs a file's association may name that are not the app itself — opened through the shell instead. */
const NOT_APPS = new Set(["rundll32.exe", "explorer.exe", "cmd.exe", "powershell.exe", "pwsh.exe", "wscript.exe", "cscript.exe", "mshta.exe", "dllhost.exe"]);

/** Chromium's switches that keep a covered window drawing. */
export const DRAW_COVERED = ["--disable-features=CalculateNativeWinOcclusion", "--disable-backgrounding-occluded-windows"];

/** What the harness starts: the program, its arguments, and what it holds for it. */
export interface LaunchPlan {
  program: string;
  args: string[];
  kind: "chromium" | "electron" | "app";
  /** A DevTools pipe on fds 3 and 4. */
  devtools: boolean;
  /** A Chromium browser's own profile. */
  profile?: string;
}

/** Whether a program is an Electron app: its `resources\app.asar` beside it. */
export function isElectron(program: string, exists: (path: string) => boolean = existsSync): boolean {
  return exists(win32.join(win32.dirname(program), "resources", "app.asar"));
}

/** What the harness adds for a program's kind, before the arguments it was given (a browser's `--single-argument` must stay last). */
export function planLaunch(program: string, args: readonly string[], profilesDir: string, exists: (path: string) => boolean = existsSync): LaunchPlan {
  // A program is a Windows path wherever this is read (the helper runs only there): `path.win32`, so the
  // plan is the same when its tests run on Linux (CI, 2026-12-04: `msedge.exe` read as `app`).
  const name = win32.basename(program).toLowerCase();
  if (CHROMIUM_BROWSERS.has(name)) return chromiumPlan(program, args, join(profilesDir, name.replace(/\.exe$/, "")));
  if (isElectron(program, exists)) return { program, args: [...DRAW_COVERED, ...args], kind: "electron", devtools: false };
  return { program, args: [...args], kind: "app", devtools: false };
}

/** A Chromium browser's launch, on any system: its own profile (unless its arguments name one), drawing while covered, a DevTools pipe. */
export function chromiumPlan(program: string, args: readonly string[], profile: string): LaunchPlan {
  const own = args.some((a) => a.startsWith("--user-data-dir"));
  return {
    program,
    args: [...(own ? [] : [`--user-data-dir=${profile}`]), "--no-first-run", "--no-default-browser-check", ...DRAW_COVERED, "--remote-debugging-pipe", ...args],
    kind: "chromium",
    devtools: true,
    ...(own ? {} : { profile }),
  };
}

/** Windows' own splitting of a command line into arguments (CommandLineToArgvW's rules, for what an association says). */
export function splitCommandLine(line: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < line.length) {
    while (i < line.length && /\s/.test(line[i]!)) i++;
    if (i >= line.length) break;
    let arg = "";
    let quoted = false;
    for (; i < line.length; i++) {
      const c = line[i]!;
      if (c === "\\") {
        let n = 0;
        while (line[i + n] === "\\") n++;
        if (line[i + n] === '"') {
          arg += "\\".repeat(Math.floor(n / 2));
          if (n % 2 === 1) arg += '"';
          else quoted = !quoted;
          i += n;
        } else {
          arg += "\\".repeat(n);
          i += n - 1;
        }
      } else if (c === '"') quoted = !quoted;
      else if (/\s/.test(c) && !quoted) break;
      else arg += c;
    }
    out.push(arg);
  }
  return out;
}

/**
 * An association's command (`"C:\…\msedge.exe" --single-argument %1`) with the target in it: the
 * program and its arguments, `%1` and `%L` the target, other placeholders dropped. `undefined` when it
 * names no program the harness starts.
 */
export function commandFor(command: string, target: string): { program: string; args: string[] } | undefined {
  const parts = splitCommandLine(command.trim());
  const program = parts.shift();
  if (program === undefined || !/\.(exe|com)$/i.test(program) || NOT_APPS.has(win32.basename(program).toLowerCase())) return undefined;
  let placed = false;
  const args: string[] = [];
  for (const part of parts) {
    if (/%[1lL]/.test(part)) {
      args.push(part.replace(/%[1lL]/g, target));
      placed = true;
    } else if (/^%[*\dvVwWiIdDhH~]/.test(part)) continue;
    else args.push(part);
  }
  if (!placed) args.push(target);
  return { program, args };
}

/**
 * The helper: Windows PowerShell carrying C#, one request per line on stdin as JSON (`{id, op, …}`),
 * one answer per line on stdout (`{id, ok, result}` or `{id, ok: false, error}`), and a DevTools
 * message from an app as `{cdp: app, message}`. Started by a bootstrap that reads this script as the
 * first line of stdin (it is longer than a command line holds once encoded).
 */
export const HARNESS_HELPER = `
Add-Type -ReferencedAssemblies System.Web.Extensions -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using Microsoft.Win32;
public static class JairaHarness {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct STARTUPINFO {
    public int cb; public string lpReserved, lpDesktop, lpTitle;
    public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
    public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
  }
  [StructLayout(LayoutKind.Sequential)] struct STARTUPINFOEX { public STARTUPINFO StartupInfo; public IntPtr lpAttributeList; }
  [StructLayout(LayoutKind.Sequential)] struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }
  [StructLayout(LayoutKind.Sequential)] struct SECURITY_ATTRIBUTES { public int nLength; public IntPtr lpSecurityDescriptor; public bool bInheritHandle; }
  [StructLayout(LayoutKind.Sequential)] struct BASIC { public long PerProcessUserTimeLimit, PerJobUserTimeLimit; public uint LimitFlags; public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize; public uint ActiveProcessLimit; public UIntPtr Affinity; public uint PriorityClass, SchedulingClass; }
  [StructLayout(LayoutKind.Sequential)] struct IOCOUNTERS { public ulong a, b, c, d, e, f; }
  [StructLayout(LayoutKind.Sequential)] struct EXTENDED { public BASIC Basic; public IOCOUNTERS Io; public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct SHELLEXECUTEINFO {
    public int cbSize; public uint fMask; public IntPtr hwnd; public string lpVerb, lpFile, lpParameters, lpDirectory; public int nShow;
    public IntPtr hInstApp, lpIDList; public string lpClass; public IntPtr hkeyClass; public uint dwHotKey; public IntPtr hIcon, hProcess;
  }
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool CreateProcessW(string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string cwd, ref STARTUPINFOEX si, out PROCESS_INFORMATION pi);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attr, IntPtr value, IntPtr size, IntPtr prev, IntPtr ret);
  [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr list);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool CreatePipe(out IntPtr read, out IntPtr write, ref SECURITY_ATTRIBUTES sa, int size);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetHandleInformation(IntPtr h, uint mask, uint flags);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", SetLastError = true)] static extern uint ResumeThread(IntPtr thread);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateProcess(IntPtr process, uint code);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h, out uint code);
  [DllImport("kernel32.dll")] static extern int GetProcessId(IntPtr process);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObjectW(IntPtr attributes, string name);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref EXTENDED info, int length);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateJobObject(IntPtr job, uint code);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool QueryInformationJobObject(IntPtr job, int infoClass, IntPtr info, int length, IntPtr returned);
  [DllImport("shell32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ShellExecuteExW(ref SHELLEXECUTEINFO info);
  [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)] static extern int AssocQueryStringW(uint flags, int str, string assoc, string extra, StringBuilder output, ref uint size);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr h, uint msg, IntPtr w, IntPtr l);

  static readonly JavaScriptSerializer json = new JavaScriptSerializer();
  static readonly object writing = new object();
  static StreamWriter output;
  static IntPtr job;
  static int nextApp = 1;
  static readonly Dictionary<string, FileStream> pipes = new Dictionary<string, FileStream>();

  static void Write(Dictionary<string, object> value) { string line = json.Serialize(value); lock (writing) { output.Write(line + "\\n"); output.Flush(); } }

  static void MakeJob() {
    job = CreateJobObjectW(IntPtr.Zero, null);
    if (job == IntPtr.Zero) throw new Exception("CreateJobObject failed: " + Marshal.GetLastWin32Error());
    var info = new EXTENDED();
    info.Basic.LimitFlags = 0x2000; // KILL_ON_JOB_CLOSE, and no breakaway
    if (!SetInformationJobObject(job, 9, ref info, Marshal.SizeOf(typeof(EXTENDED)))) throw new Exception("the job's limits could not be set: " + Marshal.GetLastWin32Error());
  }

  static int[] Members() {
    int capacity = 64;
    while (true) {
      int size = 8 + IntPtr.Size * capacity;
      IntPtr buffer = Marshal.AllocHGlobal(size);
      try {
        if (QueryInformationJobObject(job, 3, buffer, size, IntPtr.Zero)) {
          int count = Marshal.ReadInt32(buffer, 4);
          var pids = new int[count];
          for (int i = 0; i < count; i++) pids[i] = (int)Marshal.ReadIntPtr(buffer, 8 + i * IntPtr.Size).ToInt64();
          return pids;
        }
        int error = Marshal.GetLastWin32Error();
        if (error != 234 || capacity >= 65536) return new int[0];
        capacity *= 4;
      } finally { Marshal.FreeHGlobal(buffer); }
    }
  }

  /** An argument as CommandLineToArgvW reads it back. */
  static string Quote(string arg) {
    if (arg.Length > 0 && arg.IndexOfAny(new[] { ' ', '\\t', '"' }) < 0) return arg;
    var sb = new StringBuilder("\\"");
    int slashes = 0;
    foreach (char c in arg) {
      if (c == '\\\\') { slashes++; continue; }
      if (c == '"') { sb.Append('\\\\', slashes * 2 + 1); sb.Append('"'); }
      else { sb.Append('\\\\', slashes); sb.Append(c); }
      slashes = 0;
    }
    sb.Append('\\\\', slashes * 2);
    return sb.Append('"').ToString();
  }

  /** A program by name, as the shell finds one: a path, then PATH, then App Paths. Null when none. */
  static string Resolve(string app) {
    var names = new List<string> { app };
    if (!Path.HasExtension(app)) { names.Add(app + ".exe"); names.Add(app + ".com"); }
    foreach (var name in names) if (Path.IsPathRooted(name) && File.Exists(name)) return name;
    if (Path.IsPathRooted(app)) return null;
    foreach (var dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';')) {
      if (dir.Trim().Length == 0) continue;
      foreach (var name in names) {
        try { string full = Path.Combine(Environment.ExpandEnvironmentVariables(dir.Trim().Trim('"')), name); if (File.Exists(full) && Path.HasExtension(full)) return full; } catch { }
      }
    }
    foreach (var hive in new[] { Registry.CurrentUser, Registry.LocalMachine }) {
      foreach (var name in names) {
        using (var key = hive.OpenSubKey(@"Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\" + name)) {
          string value = key == null ? null : key.GetValue("") as string;
          if (value == null) continue;
          value = Environment.ExpandEnvironmentVariables(value).Trim().Trim('"');
          if (File.Exists(value)) return value;
        }
      }
    }
    return null;
  }

  /** The command the shell runs to open a file or a link: by its extension or its scheme. Null when none says. */
  static string Associate(string target) {
    string assoc;
    int colon = target.IndexOf(':');
    if (colon > 1) assoc = target.Substring(0, colon);
    else { assoc = Path.GetExtension(target); if (string.IsNullOrEmpty(assoc)) return null; }
    var sb = new StringBuilder(2048); uint size = 2048;
    // ASSOCF_NOTRUNCATE | ASSOCF_INIT_IGNOREUNKNOWN, ASSOCSTR_COMMAND
    int hr = AssocQueryStringW(0x20 | 0x400, 1, assoc, null, sb, ref size);
    return hr == 0 && sb.Length > 0 ? sb.ToString() : null;
  }

  /** Phase B: hooks loaded into the app while it is suspended. Not built — only "none". */
  static string Hooks(string hooks, PROCESS_INFORMATION pi) {
    if (string.IsNullOrEmpty(hooks) || hooks == "none") return "none";
    throw new Exception("hooks '" + hooks + "' are phase B of the harness, which is not built");
  }

  static Dictionary<string, object> Launch(string program, object[] args, string cwd, bool devtools, string hooks) {
    var line = new StringBuilder(Quote(program));
    foreach (var a in args) line.Append(' ').Append(Quote(Convert.ToString(a)));
    var si = new STARTUPINFOEX();
    si.StartupInfo.cb = devtools ? Marshal.SizeOf(typeof(STARTUPINFOEX)) : Marshal.SizeOf(typeof(STARTUPINFO));
    IntPtr childRead = IntPtr.Zero, childWrite = IntPtr.Zero, ourWrite = IntPtr.Zero, ourRead = IntPtr.Zero, list = IntPtr.Zero, handles = IntPtr.Zero, crt = IntPtr.Zero;
    uint flags = 0x4 | 0x400; // CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT
    try {
      if (devtools) {
        var sa = new SECURITY_ATTRIBUTES(); sa.nLength = Marshal.SizeOf(typeof(SECURITY_ATTRIBUTES)); sa.bInheritHandle = true;
        if (!CreatePipe(out childRead, out ourWrite, ref sa, 0) || !CreatePipe(out ourRead, out childWrite, ref sa, 0)) throw new Exception("the DevTools pipe could not be made: " + Marshal.GetLastWin32Error());
        SetHandleInformation(ourWrite, 1, 0); SetHandleInformation(ourRead, 1, 0);
        // The C runtime's inherited descriptors: 0-2 closed, 3 the app reads, 4 it writes (FOPEN | FPIPE).
        int count = 5, crtSize = 4 + count + count * IntPtr.Size;
        crt = Marshal.AllocHGlobal(crtSize);
        Marshal.WriteInt32(crt, count);
        for (int i = 0; i < count; i++) Marshal.WriteByte(crt, 4 + i, (byte)(i >= 3 ? 0x09 : 0));
        IntPtr[] fds = { new IntPtr(-1), new IntPtr(-1), new IntPtr(-1), childRead, childWrite };
        for (int i = 0; i < count; i++) Marshal.WriteIntPtr(crt, 4 + count + i * IntPtr.Size, fds[i]);
        si.StartupInfo.cbReserved2 = (short)crtSize; si.StartupInfo.lpReserved2 = crt;
        // Only these two are inherited, nothing else of the helper's.
        IntPtr size = IntPtr.Zero;
        InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref size);
        list = Marshal.AllocHGlobal(size);
        if (!InitializeProcThreadAttributeList(list, 1, 0, ref size)) throw new Exception("the attribute list could not be made: " + Marshal.GetLastWin32Error());
        handles = Marshal.AllocHGlobal(IntPtr.Size * 2);
        Marshal.WriteIntPtr(handles, 0, childRead); Marshal.WriteIntPtr(handles, IntPtr.Size, childWrite);
        if (!UpdateProcThreadAttribute(list, 0, new IntPtr(0x20002), handles, new IntPtr(IntPtr.Size * 2), IntPtr.Zero, IntPtr.Zero)) throw new Exception("the inherited handles could not be named: " + Marshal.GetLastWin32Error());
        si.lpAttributeList = list;
        flags |= 0x80000; // EXTENDED_STARTUPINFO_PRESENT
      }
      PROCESS_INFORMATION pi;
      if (!CreateProcessW(program, line, IntPtr.Zero, IntPtr.Zero, devtools, flags, IntPtr.Zero, string.IsNullOrEmpty(cwd) ? null : cwd, ref si, out pi)) {
        int error = Marshal.GetLastWin32Error();
        throw new Exception(error == 740 ? program + " asks to run as administrator, which JaiRA does not start" : "it could not start " + program + " (" + error + ")");
      }
      bool joined = AssignProcessToJobObject(job, pi.hProcess);
      string loaded;
      try { loaded = Hooks(hooks, pi); }
      catch { TerminateProcess(pi.hProcess, 1); CloseHandle(pi.hThread); CloseHandle(pi.hProcess); throw; }
      ResumeThread(pi.hThread);
      CloseHandle(pi.hThread);
      var result = new Dictionary<string, object> { { "pid", pi.dwProcessId }, { "harnessed", joined }, { "hooks", loaded } };
      if (!joined) {
        int error = Marshal.GetLastWin32Error();
        result["why"] = error == 5 ? "Windows keeps it in a job of its own (a Store app does), so it could not join JaiRA's: it is not harnessed, and stays open after JaiRA quits" : "it could not join JaiRA's job (" + error + "), so it stays open after JaiRA quits";
      }
      if (devtools) {
        string app = "a" + (nextApp++);
        CloseHandle(childRead); childRead = IntPtr.Zero; CloseHandle(childWrite); childWrite = IntPtr.Zero;
        var toApp = new FileStream(new Microsoft.Win32.SafeHandles.SafeFileHandle(ourWrite, true), FileAccess.Write, 1, false);
        var fromApp = new FileStream(new Microsoft.Win32.SafeHandles.SafeFileHandle(ourRead, true), FileAccess.Read, 1, false);
        ourWrite = IntPtr.Zero; ourRead = IntPtr.Zero;
        lock (pipes) pipes[app] = toApp;
        var reader = new Thread(() => Relay(app, fromApp)); reader.IsBackground = true; reader.Start();
        result["app"] = app;
      }
      // A program that hands off to a copy of itself already running, or to what it starts, ends at once.
      if (WaitForSingleObject(pi.hProcess, 1500) == 0) { uint code; GetExitCodeProcess(pi.hProcess, out code); result["exited"] = (long)code; }
      CloseHandle(pi.hProcess);
      return result;
    } finally {
      if (childRead != IntPtr.Zero) CloseHandle(childRead);
      if (childWrite != IntPtr.Zero) CloseHandle(childWrite);
      if (ourWrite != IntPtr.Zero) CloseHandle(ourWrite);
      if (ourRead != IntPtr.Zero) CloseHandle(ourRead);
      if (list != IntPtr.Zero) { DeleteProcThreadAttributeList(list); Marshal.FreeHGlobal(list); }
      if (handles != IntPtr.Zero) Marshal.FreeHGlobal(handles);
      if (crt != IntPtr.Zero) Marshal.FreeHGlobal(crt);
    }
  }

  /** DevTools messages from an app: each ends with a NUL. */
  static void Relay(string app, FileStream from) {
    var message = new MemoryStream();
    var buffer = new byte[65536];
    try {
      int n;
      while ((n = from.Read(buffer, 0, buffer.Length)) > 0) {
        for (int i = 0; i < n; i++) {
          if (buffer[i] != 0) { message.WriteByte(buffer[i]); continue; }
          string text = Encoding.UTF8.GetString(message.ToArray());
          message.SetLength(0);
          lock (writing) { output.Write("{\\"cdp\\":\\"" + app + "\\",\\"message\\":" + text + "}\\n"); output.Flush(); }
        }
      }
    } catch { }
    lock (pipes) pipes.Remove(app);
    Write(new Dictionary<string, object> { { "cdpClosed", app } });
  }

  static Dictionary<string, object> Shell(string file, string parameters, string cwd) {
    var info = new SHELLEXECUTEINFO();
    info.cbSize = Marshal.SizeOf(typeof(SHELLEXECUTEINFO));
    info.fMask = 0x40 | 0x100 | 0x400; // NOCLOSEPROCESS | NOASYNC | FLAG_NO_UI
    info.lpVerb = "open"; info.lpFile = file; info.lpParameters = parameters; info.lpDirectory = cwd; info.nShow = 1;
    if (!ShellExecuteExW(ref info)) throw new Exception("Windows could not open " + file + " (" + Marshal.GetLastWin32Error() + ")");
    var result = new Dictionary<string, object>();
    if (info.hProcess != IntPtr.Zero) {
      result["pid"] = GetProcessId(info.hProcess);
      result["joined"] = AssignProcessToJobObject(job, info.hProcess);
      if (WaitForSingleObject(info.hProcess, 1500) == 0) { uint code; GetExitCodeProcess(info.hProcess, out code); result["exited"] = (long)code; }
      CloseHandle(info.hProcess);
    }
    return result;
  }

  /** Ask every window of the job's processes to close, wait up to graceMs, then end what is left. */
  static Dictionary<string, object> Quit(int graceMs) {
    var members = new HashSet<int>(Members());
    int asked = 0;
    EnumWindows((h, l) => { uint pid; GetWindowThreadProcessId(h, out pid); if (members.Contains((int)pid) && IsWindowVisible(h)) { PostMessageW(h, 0x0010, IntPtr.Zero, IntPtr.Zero); asked++; } return true; }, IntPtr.Zero);
    var clock = System.Diagnostics.Stopwatch.StartNew();
    while (Members().Length > 0 && clock.ElapsedMilliseconds < graceMs) Thread.Sleep(100);
    int left = Members().Length;
    if (left > 0) TerminateJobObject(job, 1);
    return new Dictionary<string, object> { { "asked", asked }, { "ended", left } };
  }

  static object[] Items(object value) {
    if (value == null) return new object[0];
    var array = value as object[];
    if (array != null) return array;
    var list = value as System.Collections.ArrayList;
    return list != null ? list.ToArray() : new object[0];
  }

  static object Handle(Dictionary<string, object> request) {
    string op = request["op"] as string;
    Func<string, string> text = key => request.ContainsKey(key) ? request[key] as string : null;
    switch (op) {
      case "resolve": return new Dictionary<string, object> { { "path", Resolve(text("app")) } };
      case "associate": return new Dictionary<string, object> { { "command", Associate(text("target")) } };
      case "launch": return Launch(text("program"), Items(request.ContainsKey("args") ? request["args"] : null), text("cwd"), request.ContainsKey("devtools") && (bool)request["devtools"], text("hooks"));
      case "shell": return Shell(text("file"), text("parameters"), text("cwd"));
      case "members": return Members();
      case "cdp": {
        FileStream to;
        lock (pipes) pipes.TryGetValue(text("app"), out to);
        if (to == null) throw new Exception("app " + text("app") + " has no DevTools pipe open");
        byte[] bytes = Encoding.UTF8.GetBytes(text("message"));
        lock (to) { to.Write(bytes, 0, bytes.Length); to.WriteByte(0); to.Flush(); }
        return true;
      }
      case "quit": return Quit(request.ContainsKey("graceMs") ? Convert.ToInt32(request["graceMs"]) : 3000);
      default: throw new Exception("unknown request " + op);
    }
  }

  public static void Serve() {
    output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
    var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
    MakeJob();
    Write(new Dictionary<string, object> { { "ready", true } });
    string line;
    while ((line = input.ReadLine()) != null) {
      Dictionary<string, object> request;
      try { request = (Dictionary<string, object>)json.DeserializeObject(line); } catch { continue; }
      object id = request.ContainsKey("id") ? request["id"] : null;
      try {
        object result = Handle(request);
        Write(new Dictionary<string, object> { { "id", id }, { "ok", true }, { "result", result } });
        if ((request["op"] as string) == "quit") return;
      } catch (Exception e) {
        Write(new Dictionary<string, object> { { "id", id }, { "ok", false }, { "error", e.Message } });
      }
    }
  }
}
'@
[JairaHarness]::Serve()
`;

/** What starts the helper: a bootstrap on the command line that runs the helper's script, the first line of its stdin. */
const BOOTSTRAP = "$ErrorActionPreference = 'Stop'; $s = [Console]::In.ReadLine(); . ([ScriptBlock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($s))))";

export interface HarnessCommand {
  command: string;
  args: readonly string[];
}

const defaultCommand = (): HarnessCommand => ({
  command: "powershell.exe",
  args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-MTA", "-EncodedCommand", Buffer.from(BOOTSTRAP, "utf16le").toString("base64")],
});

interface Answer {
  ok: boolean;
  result?: unknown;
  error?: string;
}

export interface AppHarnessOptions {
  /** Where a Chromium browser's own profiles are kept. Default `~/.jaira/system/browsers`. */
  profilesDir?: string;
  command?: HarnessCommand;
  startMs?: number;
  requestMs?: number;
}

/** What a launch or an open did. */
export interface HarnessStarted {
  pid?: number;
  /** In JaiRA's job: it ends when JaiRA does. */
  closes_with_jaira: boolean;
  /** Started as the harness's child, suspended into the job. */
  harnessed: boolean;
  /** Why it is not harnessed, or not JaiRA's at all. */
  why?: string;
  kind?: LaunchPlan["kind"];
  /** A Chromium browser's own profile. */
  profile?: string;
  /** The app's DevTools pipe, by the harness's name for it. */
  devtools?: string;
}

/** The engine's one harness helper: started on first use; a helper that fails is started again next time. */
export class AppHarness {
  private child: ChildProcess | undefined;
  private starting: Promise<ChildProcess> | undefined;
  private readonly pending = new Map<number, (answer: Answer) => void>();
  private readonly devtoolsPending = new Map<string, (message: { result?: JsonValue; error?: { message?: string } }) => void>();
  private nextId = 1;
  private buffer = "";
  /** The browsers started with a DevTools pipe, by pid: the harness's name for each pipe. */
  private readonly pipes = new Map<number, string>();
  readonly profilesDir: string;

  constructor(private readonly options: AppHarnessOptions = {}) {
    this.profilesDir = options.profilesDir ?? join(homedir(), ".jaira", "system", "browsers");
  }

  private start(): Promise<ChildProcess> {
    this.starting ??= new Promise<ChildProcess>((resolve, reject) => {
      const command = this.options.command ?? defaultCommand();
      let child: ChildProcess;
      try {
        // Not detached: libuv keeps the engine's children in a kill-on-close job, so the helper — and its job of apps — ends with the engine.
        child = spawn(command.command, [...command.args], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
      } catch (e) {
        this.starting = undefined;
        reject(e instanceof Error ? e : new Error(String(e)));
        return;
      }
      const timer = setTimeout(() => {
        this.reset(`it did not start within ${this.options.startMs ?? 20_000} ms`);
        reject(new Error("JaiRA's app harness did not start"));
      }, this.options.startMs ?? 20_000);
      const ready = (): void => {
        clearTimeout(timer);
        this.child = child;
        resolve(child);
      };
      child.on("error", (e) => {
        clearTimeout(timer);
        this.reset(e.message);
        reject(e);
      });
      child.on("exit", (code) => {
        clearTimeout(timer);
        this.reset(`it exited (${code ?? "no code"})`);
        reject(new Error(`JaiRA's app harness exited (${code ?? "no code"})`));
      });
      child.stdout!.setEncoding("utf8");
      child.stdout!.on("data", (text: string) => this.read(text, ready));
      child.stdin!.on("error", () => undefined);
      child.stdin!.write(`${Buffer.from(HARNESS_HELPER, "utf8").toString("base64")}\n`);
      // The harness never keeps the engine alive: a request in flight holds its own timer.
      child.unref();
      (child.stdout as unknown as { unref?: () => void }).unref?.();
      (child.stdin as unknown as { unref?: () => void }).unref?.();
    });
    return this.starting;
  }

  private reset(why: string): void {
    if (why !== "closed" && (this.child !== undefined || this.starting !== undefined)) log.warn("JaiRA's app harness stopped", { why });
    this.child = undefined;
    this.starting = undefined;
    for (const settle of [...this.pending.values()]) settle({ ok: false, error: `JaiRA's app harness stopped: ${why}` });
    this.pending.clear();
    for (const settle of [...this.devtoolsPending.values()]) settle({ error: { message: "the app's DevTools pipe closed" } });
    this.devtoolsPending.clear();
    this.pipes.clear();
  }

  private read(text: string, ready: () => void): void {
    this.buffer += text;
    let at: number;
    while ((at = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, at).trim();
      this.buffer = this.buffer.slice(at + 1);
      if (line.length === 0) continue;
      let value: { ready?: boolean; id?: number; cdp?: string; message?: { id?: number; result?: JsonValue; error?: { message?: string } }; cdpClosed?: string } & Answer;
      try {
        value = JSON.parse(line) as typeof value;
      } catch {
        continue;
      }
      if (value.ready === true) ready();
      else if (typeof value.cdp === "string" && typeof value.message?.id === "number") this.devtoolsPending.get(`${value.cdp}:${value.message.id}`)?.(value.message);
      else if (typeof value.cdpClosed === "string") {
        for (const [pid, app] of [...this.pipes]) if (app === value.cdpClosed) this.pipes.delete(pid);
        for (const [key, settle] of [...this.devtoolsPending]) if (key.startsWith(`${value.cdpClosed}:`)) settle({ error: { message: "the app's DevTools pipe closed" } });
      } else if (typeof value.id === "number") this.pending.get(value.id)?.(value);
    }
  }

  /** One request to the helper. */
  async request<T>(op: string, payload: Record<string, unknown> = {}, deadlineMs = this.options.requestMs ?? 15_000): Promise<T> {
    const child = await this.start();
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`JaiRA's app harness did not answer '${op}' within ${Math.round(deadlineMs / 1000)} s`));
      }, deadlineMs);
      this.pending.set(id, (answer) => {
        clearTimeout(timer);
        this.pending.delete(id);
        if (answer.ok) resolve(answer.result as T);
        else reject(new SystemToolRefusal(answer.error ?? "JaiRA's app harness failed"));
      });
      child.stdin!.write(`${JSON.stringify({ id, op, ...payload })}\n`);
    });
  }

  /** The browsers this harness holds a DevTools pipe for, by pid (the pid their windows belong to). */
  browsers(): ReadonlyMap<number, string> {
    return this.pipes;
  }

  /** A DevTools command over an app's pipe (`app` as {@link HarnessStarted.devtools} names it). */
  devtools(app: string, method: string, params: Record<string, unknown> = {}, sessionId?: string, deadlineMs = 15_000): Promise<JsonValue> {
    const id = this.nextId++;
    return new Promise<JsonValue>((resolve, reject) => {
      const key = `${app}:${id}`;
      const timer = setTimeout(() => {
        this.devtoolsPending.delete(key);
        reject(new Error(`${method} got no answer within ${Math.round(deadlineMs / 1000)} s`));
      }, deadlineMs);
      this.devtoolsPending.set(key, (message) => {
        clearTimeout(timer);
        this.devtoolsPending.delete(key);
        if (message.error !== undefined) reject(new Error(message.error.message ?? `${method} failed`));
        else resolve(message.result ?? null);
      });
      this.request("cdp", { app, message: JSON.stringify({ id, method, params, ...(sessionId !== undefined ? { sessionId } : {}) }) }).catch((e: unknown) => {
        this.devtoolsPending.get(key)?.({ error: { message: e instanceof Error ? e.message : String(e) } });
      });
    });
  }

  /** Launch or open, as `open_app` asks (Windows). */
  async open(request: OpenRequest, cwd?: string): Promise<HarnessStarted> {
    const harness = request.harness !== false;
    const target = request.target;
    if (request.action === "launch" || request.app !== undefined) {
      const app = request.app!;
      const args = request.action === "open" && target !== undefined ? [target] : [];
      if (harness) {
        const { path } = await this.request<{ path: string | null }>("resolve", { app });
        if (path !== null) return this.launch(planLaunch(path, args, this.profilesDir), cwd);
        return this.shell(app, args, cwd, `${app} is not a program JaiRA found on PATH or in App Paths, so the shell started it`);
      }
      return this.shell(app, args, cwd);
    }
    if (target === undefined) throw new SystemToolRefusal("name what to open: `target`, a file or a link");
    if (harness) {
      const { command } = await this.request<{ command: string | null }>("associate", { target });
      const run = command !== null ? commandFor(command, target) : undefined;
      if (run !== undefined) return this.launch(planLaunch(run.program, run.args, this.profilesDir), cwd);
      return this.shell(target, [], cwd, "what opens it is not a program the harness starts (a Store app, or the shell's own), so the shell opened it");
    }
    return this.shell(target, [], cwd);
  }

  private async launch(plan: LaunchPlan, cwd?: string): Promise<HarnessStarted> {
    const started = await this.request<{ pid: number; harnessed: boolean; why?: string; app?: string; exited?: number }>("launch", {
      program: plan.program,
      args: plan.args,
      devtools: plan.devtools,
      hooks: "none" satisfies HarnessHooks,
      ...(cwd !== undefined ? { cwd } : {}),
    });
    if (started.exited !== undefined) {
      return {
        pid: started.pid,
        harnessed: false,
        closes_with_jaira: false,
        kind: plan.kind,
        why: `${win32.basename(plan.program)} ended at once (${started.exited}): it handed what it opened to a copy of itself already running, or to a program it started — that one is not JaiRA's, and stays open after JaiRA quits`,
      };
    }
    if (started.app !== undefined) this.pipes.set(started.pid, started.app);
    return {
      pid: started.pid,
      harnessed: started.harnessed,
      closes_with_jaira: started.harnessed,
      kind: plan.kind,
      ...(started.why !== undefined ? { why: started.why } : {}),
      ...(plan.profile !== undefined ? { profile: plan.profile } : {}),
      ...(started.app !== undefined ? { devtools: started.app } : {}),
    };
  }

  private async shell(file: string, args: readonly string[], cwd?: string, why?: string): Promise<HarnessStarted> {
    const started = await this.request<{ pid?: number; joined?: boolean; exited?: number }>("shell", {
      file,
      ...(args.length > 0 ? { parameters: args.map((a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, "")}"` : a)).join(" ") } : {}),
      ...(cwd !== undefined ? { cwd } : {}),
    });
    const ours = started.pid !== undefined && started.joined === true && started.exited === undefined;
    return {
      ...(started.pid !== undefined ? { pid: started.pid } : {}),
      harnessed: false,
      closes_with_jaira: ours,
      ...(why !== undefined
        ? { why }
        : !ours
          ? { why: "the shell handed it to an app already running, so it is not JaiRA's and stays open after JaiRA quits" }
          : {}),
    };
  }

  /** Close what the harness started — each window asked first, the rest ended after `graceMs` — and stop the helper. */
  async quit(graceMs = 3000): Promise<void> {
    if (this.child === undefined) return;
    try {
      await this.request("quit", { graceMs }, graceMs + 5000);
    } catch (e) {
      log.warn("JaiRA's app harness did not close its apps cleanly", { error: e instanceof Error ? e.message : String(e) });
    }
    try {
      this.child?.kill();
    } catch {
      // Gone already.
    }
    this.reset("closed");
  }
}

let shared: AppHarness | undefined;
let configured: AppHarnessOptions = {};
/** Other systems' harnesses (macOS), closed with this one. */
const closers = new Set<(graceMs: number) => Promise<void>>();

/** The engine's harness, made on first use. */
export function appHarness(): AppHarness {
  shared ??= new AppHarness(configured);
  return shared;
}

/** The browsers the engine's harness holds a DevTools pipe for, by pid — none when it has started nothing. */
export function harnessBrowsers(): ReadonlyMap<number, string> {
  return shared?.browsers() ?? new Map();
}

/** Where browsers' own profiles go — the service's base folder's (before the first launch). */
export function configureAppHarness(options: AppHarnessOptions): void {
  configured = options;
  if (shared === undefined) shared = new AppHarness(options);
}

/** Where a browser the harness starts keeps its own profile, on any system. */
export function harnessProfilesDir(): string {
  return configured.profilesDir ?? join(homedir(), ".jaira", "system", "browsers");
}

/** Another system's harness, closed when {@link closeAppHarness} is; the answer forgets it. */
export function onAppHarnessClose(close: (graceMs: number) => Promise<void>): () => void {
  closers.add(close);
  return () => closers.delete(close);
}

/** Close the apps JaiRA started, as the engine quits. */
export async function closeAppHarness(graceMs = 3000): Promise<void> {
  await Promise.all([shared?.quit(graceMs), ...[...closers].map((close) => close(graceMs))]);
  shared = undefined;
}
