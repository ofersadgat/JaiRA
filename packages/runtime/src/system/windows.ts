/**
 * The System tools on Windows (decision 0019 §2): PowerShell, .NET and the programs every Windows has —
 * and no WMI, because a hung WMI is what hangs `taskkill` (`killTree.ts`). What PowerShell 5.1 does
 * not expose (parent pids, windows, input, the screen) is reached through `Add-Type`, as the tree
 * walk already does, so nothing native ships.
 *
 * Every script reads the call's arguments from `$A` (see `powershell.ts`): no value a call supplied is
 * ever spliced into a script.
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JsonValue } from "@declarative-ai/exec";
import { TREE_WALK } from "../killTree";
import { appHarness, harnessBrowsers } from "./harness";
import { PageCheck, pipePath, serveChecks } from "./pageCheck";
import { listOf, PowerShellRefusal, runPowerShell } from "./powershell";
import {
  DEFAULT_REAL_INPUT,
  REAL_INPUT_LOCK,
  SystemToolRefusal,
  VERIFIED_POSTED,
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
  type ScreenElement,
  type ScreenshotRequest,
  type ScreenTextRequest,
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

/** Run a script, saying a script's own refusal as a refusal. */
async function ps<T>(script: string, args: unknown, options: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<T> {
  try {
    return await runPowerShell<T>(script, args, options);
  } catch (e) {
    if (e instanceof PowerShellRefusal) throw new SystemToolRefusal(e.message);
    throw e;
  }
}

/**
 * The script's way of saying "this needs an administrator": a .NET access-denied anywhere in the
 * exception, which is how the Service Control Manager and the registry refuse a process without one.
 */
const ADMIN_CHECK = `
function Test-Denied($err) { return ($err.Exception.ToString() -match 'Access is denied|AccessDenied|UnauthorizedAccess|PermissionDenied|requested registry access is not allowed') }
`;

/**
 * Per-monitor DPI awareness, so window bounds, the screen and the mouse are all in the screen's own
 * pixels — PowerShell is otherwise DPI-unaware, and Windows would hand it scaled coordinates.
 */
const DPI_AWARE = `
[void][JairaDesk]::Aware()
`;

/** The window, screen and input calls, compiled once a script. */
const DESK_TYPE = `
Add-Type -ReferencedAssemblies System.Drawing, System.Management -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
public static class JairaDesk {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern int GetWindowTextLengthW(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int value, int size);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT value, int size);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr h, int index);
  [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int attr, ref int value, int size);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
  [DllImport("user32.dll")] static extern bool GetLayeredWindowAttributes(IntPtr h, out uint key, out byte alpha, out uint flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
  [DllImport("gdi32.dll")] static extern IntPtr CreateRectRgn(int l, int t, int r, int b);
  [DllImport("gdi32.dll")] static extern int CombineRgn(IntPtr dest, IntPtr a, IntPtr b, int mode);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr o);

  public static bool Aware() {
    try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return true; } catch { }
    try { return SetProcessDPIAware(); } catch { return false; }
  }

  static bool Cloaked(IntPtr h) { int v; return DwmGetWindowAttribute(h, 14, out v, 4) == 0 && v != 0; }

  /** The bounds a window is drawn at, without the invisible resize border Windows 10 adds. */
  public static RECT Bounds(IntPtr h) {
    RECT r;
    if (DwmGetWindowAttribute(h, 9, out r, Marshal.SizeOf(typeof(RECT))) == 0) return r;
    GetWindowRect(h, out r);
    return r;
  }

  /** What Alt-Tab leaves out: tool windows, and windows that never take the keyboard unless they say they are apps. */
  static bool Tool(IntPtr h) { int ex = GetWindowLongW(h, -20); return (ex & 0x80) != 0 || ((ex & 0x08000000) != 0 && (ex & 0x40000) == 0); }

  /** The top-level windows a person sees: visible, titled, not cloaked, owned by nobody — as Alt-Tab lists them. */
  public static string[] List() {
    var rows = new List<string>();
    IntPtr focused = GetForegroundWindow();
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero || Cloaked(h) || Tool(h)) return true;
      int n = GetWindowTextLengthW(h);
      if (n == 0) return true;
      var s = new StringBuilder(n + 1);
      GetWindowTextW(h, s, s.Capacity);
      uint pid; GetWindowThreadProcessId(h, out pid);
      RECT r = Bounds(h);
      rows.Add(h.ToInt64() + "|" + pid + "|" + (h == focused ? 1 : 0) + "|" + (IsIconic(h) ? 1 : 0) + "|" + r.Left + "|" + r.Top + "|" + (r.Right - r.Left) + "|" + (r.Bottom - r.Top) + "|" + s.ToString());
      return true;
    }, IntPtr.Zero);
    return rows.ToArray();
  }

  public static uint PidOf(long handle) { uint pid; GetWindowThreadProcessId(new IntPtr(handle), out pid); return pid; }
  public static bool Exists(long handle) { return IsWindow(new IntPtr(handle)); }
  public static bool Minimized(long handle) { return IsIconic(new IntPtr(handle)); }

  /** Bring a window forward. Windows lets only the foreground process do that, so an Alt press first makes this one count as having had input. */
  public static bool Focus(long handle) {
    IntPtr h = new IntPtr(handle);
    if (IsIconic(h)) ShowWindow(h, 9);
    keybd_event(0x12, 0, 0, UIntPtr.Zero);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
    return SetForegroundWindow(h);
  }

  public static bool Close(long handle) { return PostMessageW(new IntPtr(handle), 0x0010, IntPtr.Zero, IntPtr.Zero); }

  /** A Chromium or Electron window: one that stops drawing while nothing of it can be seen. */
  public static bool Chromium(long handle) { var s = new StringBuilder(256); GetClassNameW(new IntPtr(handle), s, 256); return s.ToString().StartsWith("Chrome_WidgetWin_"); }

  /** A window that hides what is under it, by Chromium's own rule: shown, not cloaked or minimized, not see-through. */
  static bool Opaque(IntPtr h) {
    if (!IsWindowVisible(h) || IsIconic(h) || Cloaked(h)) return false;
    int ex = GetWindowLongW(h, -20);
    if ((ex & 0x20) != 0) return false;
    if ((ex & 0x80000) == 0) return true;
    uint key, flags; byte alpha;
    return GetLayeredWindowAttributes(h, out key, out alpha, out flags) && (flags & 2) != 0 && alpha == 255 && (flags & 1) == 0;
  }

  /** Whether no part of a window can be seen: off the screens, or under opaque windows above it. */
  public static bool Hidden(long handle) {
    IntPtr h = new IntPtr(handle);
    RECT r = Bounds(h);
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77);
    IntPtr left = CreateRectRgn(r.Left, r.Top, r.Right, r.Bottom), screen = CreateRectRgn(vx, vy, vx + GetSystemMetrics(78), vy + GetSystemMetrics(79));
    try {
      int kind = CombineRgn(left, left, screen, 1);
      for (IntPtr above = GetWindow(h, 3); above != IntPtr.Zero && kind > 1; above = GetWindow(above, 3)) {
        if (!Opaque(above)) continue;
        RECT a = Bounds(above);
        IntPtr cover = CreateRectRgn(a.Left, a.Top, a.Right, a.Bottom);
        kind = CombineRgn(left, left, cover, 4);
        DeleteObject(cover);
      }
      return kind == 1;
    } finally { DeleteObject(left); DeleteObject(screen); }
  }

  static void Transitions(IntPtr h, bool on) { int off = on ? 0 : 1; DwmSetWindowAttribute(h, 3, ref off, 4); }
  [DllImport("user32.dll")] static extern int SetWindowLongW(IntPtr h, int index, int value);
  [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr h, uint key, byte alpha, uint flags);

  /** Whether a minimized window can be shown unseen for its picture: one that is not layered already (its own see-through would be lost). */
  public static bool CanShowUnseen(long handle) { return (GetWindowLongW(new IntPtr(handle), -20) & 0x80000) == 0; }

  /**
   * A minimized window shown again where it opens, without being activated and unseen — see-through
   * (alpha 0) and letting clicks through, its open animation off — so it draws itself for a picture.
   * Setting a window SetWindowPlacement puts past the screens' edge comes back onto a screen, so it is
   * not moved: it is made invisible instead. Returns its extended style, for HideAgain.
   */
  public static int ShowUnseen(long handle) {
    IntPtr h = new IntPtr(handle);
    int ex = GetWindowLongW(h, -20);
    Transitions(h, false);
    SetWindowLongW(h, -20, ex | 0x80000 | 0x20);
    SetLayeredWindowAttributes(h, 0, 0, 2);
    ShowWindow(h, 4); // SW_SHOWNOACTIVATE
    return ex;
  }
  /** Minimized again without being activated, and as it was. */
  public static void HideAgain(long handle, int ex) {
    IntPtr h = new IntPtr(handle);
    ShowWindow(h, 7); // SW_SHOWMINNOACTIVE
    SetWindowLongW(h, -20, ex);
    Transitions(h, true);
  }

  /** Whether a Chromium window's program was started drawing while covered (the harness starts it so). */
  public static bool DrawsCovered(uint pid) {
    try {
      foreach (System.Management.ManagementObject p in new System.Management.ManagementObjectSearcher("SELECT CommandLine FROM Win32_Process WHERE ProcessId = " + pid).Get()) {
        string line = p["CommandLine"] as string;
        return line != null && line.Contains("CalculateNativeWinOcclusion");
      }
    } catch { }
    return false;
  }

  /** A window's own picture, drawn by the window (it may be behind others); null when it will not draw. */
  public static Bitmap Window(long handle, out int x, out int y) {
    IntPtr h = new IntPtr(handle);
    RECT r = Bounds(h);
    RECT full; GetWindowRect(h, out full);
    x = r.Left; y = r.Top;
    int w = full.Right - full.Left, ht = full.Bottom - full.Top;
    if (w <= 0 || ht <= 0) return null;
    var whole = new Bitmap(w, ht, PixelFormat.Format32bppArgb);
    using (var g = Graphics.FromImage(whole)) {
      IntPtr dc = g.GetHdc();
      bool ok = PrintWindow(h, dc, 2);
      g.ReleaseHdc(dc);
      if (!ok) { whole.Dispose(); return null; }
    }
    var crop = new Rectangle(r.Left - full.Left, r.Top - full.Top, r.Right - r.Left, r.Bottom - r.Top);
    crop.Intersect(new Rectangle(0, 0, w, ht));
    var shot = whole.Clone(crop, PixelFormat.Format32bppArgb);
    whole.Dispose();
    return shot;
  }

  /** A rectangle of the screen, as the screen shows it. */
  public static Bitmap Screen(int x, int y, int w, int h) {
    var shot = new Bitmap(w, h, PixelFormat.Format32bppArgb);
    using (var g = Graphics.FromImage(shot)) g.CopyFromScreen(x, y, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy);
    return shot;
  }

  /** Scaled so the long side is at most \`maxSide\`, as a PNG. */
  public static byte[] Png(Bitmap shot, int maxSide, out int width, out int height) {
    double scale = Math.Min(1.0, (double)maxSide / Math.Max(shot.Width, shot.Height));
    width = Math.Max(1, (int)Math.Round(shot.Width * scale));
    height = Math.Max(1, (int)Math.Round(shot.Height * scale));
    Bitmap output = shot;
    if (scale < 1.0) {
      output = new Bitmap(width, height, PixelFormat.Format24bppRgb);
      using (var g = Graphics.FromImage(output)) {
        g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
        g.DrawImage(shot, 0, 0, width, height);
      }
    }
    using (var ms = new System.IO.MemoryStream()) {
      output.Save(ms, ImageFormat.Png);
      if (!object.ReferenceEquals(output, shot)) output.Dispose();
      return ms.ToArray();
    }
  }
}
'@
`;

/** The toolhelp snapshot's parent pids — PowerShell 5.1 has no parent pid of its own, and WMI is out. */
const PARENTS_TYPE = `
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class JairaParents {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct Entry {
    public uint dwSize; public uint cntUsage; public uint th32ProcessID; public IntPtr th32DefaultHeapID;
    public uint th32ModuleID; public uint cntThreads; public uint th32ParentProcessID; public int pcPriClassBase;
    public uint dwFlags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szExeFile;
  }
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr snapshot, ref Entry entry);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr snapshot, ref Entry entry);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  public static Dictionary<int, int> All() {
    var parents = new Dictionary<int, int>();
    IntPtr snapshot = CreateToolhelp32Snapshot(2, 0);
    if (snapshot == new IntPtr(-1)) return parents;
    try {
      Entry entry = new Entry(); entry.dwSize = (uint)Marshal.SizeOf(typeof(Entry));
      for (bool more = Process32FirstW(snapshot, ref entry); more; more = Process32NextW(snapshot, ref entry)) parents[(int)entry.th32ProcessID] = (int)entry.th32ParentProcessID;
    } finally { CloseHandle(snapshot); }
    return parents;
  }
}
'@
`;

const READ_SYSTEM = `
$about = $A.about
function Reg($path) { Get-ItemProperty -LiteralPath $path -ErrorAction SilentlyContinue }
switch ($about) {
  'summary' {
    $cv = Reg 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion'
    $name = [string]$cv.ProductName
    # Windows 11 still writes "Windows 10" here; the build says which it is.
    if ([int]$cv.CurrentBuild -ge 22000) { $name = $name -replace 'Windows 10', 'Windows 11' }
    $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    Out-Result @{
      os = @{ name = $name; version = [string]$cv.DisplayVersion; build = "$($cv.CurrentBuild).$($cv.UBR)"; edition = [string]$cv.EditionID }
      elevated = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
      time_zone = [TimeZoneInfo]::Local.Id
    }
  }
  'hardware' {
    $cpu = Reg 'HKLM:\\HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0'
    $bios = Reg 'HKLM:\\HARDWARE\\DESCRIPTION\\System\\BIOS'
    $gpus = @()
    $class = 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}'
    foreach ($key in (Get-ChildItem -LiteralPath $class -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -match '^\\d{4}$' })) {
      $p = Get-ItemProperty -LiteralPath $key.PSPath -ErrorAction SilentlyContinue
      if ($p.DriverDesc) {
        $mem = $p.'HardwareInformation.qwMemorySize'
        $gpus += @{ name = [string]$p.DriverDesc; driver = [string]$p.DriverVersion; memory_mb = $(if ($mem) { [math]::Round([double]$mem / 1MB) } else { $null }) }
      }
    }
    Out-Result @{
      cpu = [string]$cpu.ProcessorNameString
      gpus = @($gpus)
      machine = @{ manufacturer = [string]$bios.SystemManufacturer; model = [string]$bios.SystemProductName; bios = [string]$bios.BIOSVersion }
    }
  }
  'disks' {
    $rows = foreach ($d in [System.IO.DriveInfo]::GetDrives()) {
      if (-not $d.IsReady) { @{ name = $d.Name; type = "$($d.DriveType)".ToLower(); ready = $false }; continue }
      @{ name = $d.Name; label = $d.VolumeLabel; type = "$($d.DriveType)".ToLower(); format = $d.DriveFormat; size_gb = [math]::Round($d.TotalSize / 1GB, 1); free_gb = [math]::Round($d.AvailableFreeSpace / 1GB, 1); ready = $true }
    }
    Out-Result @($rows)
  }
  'network' {
    $rows = foreach ($n in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
      $ip = $n.GetIPProperties()
      @{
        name = $n.Name; description = $n.Description; type = "$($n.NetworkInterfaceType)"; status = "$($n.OperationalStatus)".ToLower()
        mac = ($n.GetPhysicalAddress().ToString() -replace '(..)(?!$)', '$1:')
        addresses = @($ip.UnicastAddresses | ForEach-Object { $_.Address.ToString() })
        gateways = @($ip.GatewayAddresses | ForEach-Object { $_.Address.ToString() })
        dns = @($ip.DnsAddresses | ForEach-Object { $_.ToString() })
      }
    }
    Out-Result @($rows)
  }
  'users' {
    $me = [Security.Principal.WindowsIdentity]::GetCurrent()
    $users = @()
    if (Get-Command Get-LocalUser -ErrorAction SilentlyContinue) {
      $users = @(Get-LocalUser | ForEach-Object { @{ name = $_.Name; enabled = $_.Enabled; description = $_.Description; last_logon = $(if ($_.LastLogon) { $_.LastLogon.ToUniversalTime().ToString('o') } else { $null }) } })
    }
    Out-Result @{ current = $me.Name; users = $users }
  }
  'logs' {
    $filter = @{ LogName = $(if ($A.log) { [string]$A.log } else { 'System' }); StartTime = (Get-Date).AddMinutes(-[double]$A.sinceMinutes) }
    $levels = @{ critical = @(1); error = @(1, 2); warning = @(1, 2, 3); information = @(1, 2, 3, 4, 0) }
    if ($A.level) { $filter.Level = $levels[[string]$A.level] }
    try {
      $events = Get-WinEvent -FilterHashtable $filter -MaxEvents ([int]$A.limit) -ErrorAction Stop
    } catch {
      if ($_.FullyQualifiedErrorId -match 'NoMatchingEventsFound') { Out-Result @(); return }
      throw
    }
    $rows = foreach ($e in $events) {
      $message = [string]$e.Message
      if ($message.Length -gt 2000) { $message = $message.Substring(0, 2000) + '…' }
      @{ time = $e.TimeCreated.ToUniversalTime().ToString('o'); level = [string]$e.LevelDisplayName; provider = $e.ProviderName; id = $e.Id; message = $message }
    }
    Out-Result @($rows)
  }
}
`;

const PROCESSES = `
${PARENTS_TYPE}
$parents = [JairaParents]::All()
$rows = foreach ($p in Get-Process) {
  $row = @{ pid = $p.Id; name = $p.ProcessName; memory_mb = [math]::Round($p.WorkingSet64 / 1MB, 1) }
  if ($parents.ContainsKey($p.Id)) { $row.parent_pid = $parents[$p.Id] }
  try { $row.started = $p.StartTime.ToUniversalTime().ToString('o') } catch { }
  try { $row.cpu_seconds = [math]::Round($p.TotalProcessorTime.TotalSeconds, 1) } catch { }
  try { if ($p.Path) { $row.path = $p.Path } } catch { }
  if ($p.MainWindowTitle) { $row.window_title = $p.MainWindowTitle }
  $row
}
Out-Result @($rows)
`;

/**
 * Each process's account (decision 0032, ruling 4), read from its token. A process of another account
 * cannot be opened without an administrator, and is left out: the tools place it under `system`.
 */
const OWNERS = `
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Principal;
public static class JairaOwners {
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  public static Dictionary<string, string> All() {
    var owners = new Dictionary<string, string>();
    foreach (var p in Process.GetProcesses()) {
      IntPtr h = OpenProcess(0x1000, false, p.Id);
      if (h == IntPtr.Zero) continue;
      try {
        IntPtr t;
        if (!OpenProcessToken(h, 0x0008, out t)) continue;
        try { using (var id = new WindowsIdentity(t)) owners[p.Id.ToString()] = id.Name; } catch { } finally { CloseHandle(t); }
      } finally { CloseHandle(h); }
    }
    return owners;
  }
}
'@
Out-Result ([JairaOwners]::All())
`;

/** The accounts in a local group: `Get-LocalGroupMember`, or ADSI where that module is missing. */
const GROUP_MEMBERS = `
$g = [string]$A.group
$members = @()
try { $members = @(Get-LocalGroupMember -Group $g -ErrorAction Stop | ForEach-Object { [string]$_.Name }) }
catch {
  try {
    $grp = [ADSI]"WinNT://./$g,group"
    $members = @($grp.psbase.Invoke('Members') | ForEach-Object { [string]$_.GetType().InvokeMember('Name', 'GetProperty', $null, $_, $null) })
  } catch { Out-Refusal "there is no group '$g' on this machine"; return }
}
Out-Result @($members)
`;

const STOP_PROCESS = `
${TREE_WALK}
$p = Get-Process -Id ([int]$A.pid) -ErrorAction SilentlyContinue
if (-not $p) { Out-Refusal "no process $($A.pid) is running"; return }
if ($A.started) {
  $started = $null
  try { $started = $p.StartTime.ToUniversalTime().ToString('o') } catch { }
  if ($started -ne [string]$A.started) { Out-Refusal "process $($A.pid) is not the one listed: that one has ended, and the number is another program's now"; return }
}
if ($A.tree) {
  $code = [JairaTree]::Kill([int]$A.pid, [long]([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()))
  if ($code -ne 0) { throw "the process tree could not be walked (code $code)" }
  Out-Result @{ stopped = $true; how = 'stopped, with every process it started' }
  return
}
if (-not $A.force -and $p.MainWindowHandle -ne [IntPtr]::Zero) {
  [void]$p.CloseMainWindow()
  if ($p.WaitForExit(5000)) { Out-Result @{ stopped = $true; how = 'closed its window, and it exited' }; return }
}
$p.Kill()
[void]$p.WaitForExit(5000)
Out-Result @{ stopped = $true; how = 'terminated' }
`;

const SERVICE_ROW = `
function Row($s) {
  $state = switch ("$($s.Status)") { 'Running' { 'running' } 'Stopped' { 'stopped' } 'Paused' { 'paused' } 'StartPending' { 'start_pending' } 'StopPending' { 'stop_pending' } 'ContinuePending' { 'continue_pending' } 'PausePending' { 'pause_pending' } default { 'unknown' } }
  $row = @{ name = $s.Name; display_name = $s.DisplayName; status = $state; can_stop = $s.CanStop }
  try { $row.start_type = "$($s.StartType)".ToLower() } catch { }
  $row
}
`;

const SERVICES = `
${SERVICE_ROW}
Out-Result @(Get-Service -ErrorAction SilentlyContinue | ForEach-Object { Row $_ })
`;

const CONTROL_SERVICE = `
${SERVICE_ROW}
${ADMIN_CHECK}
$s = Get-Service -Name ([string]$A.name) -ErrorAction SilentlyContinue
if (-not $s) { Out-Refusal "there is no service named '$($A.name)' — list_services lists them"; return }
try {
  switch ([string]$A.action) {
    'start' { Start-Service -InputObject $s }
    'stop' { Stop-Service -InputObject $s }
    'restart' { Restart-Service -InputObject $s }
    'pause' { Suspend-Service -InputObject $s }
    'resume' { Resume-Service -InputObject $s }
    'set_start_type' {
      $type = switch ([string]$A.startType) { 'automatic' { 'Automatic' } 'manual' { 'Manual' } 'disabled' { 'Disabled' } }
      Set-Service -Name $s.Name -StartupType $type
    }
  }
} catch {
  if (Test-Denied $_) { Out-Refusal "changing the service '$($s.Name)' needs an administrator, and JaiRA is not running as one — run JaiRA as administrator, or change it yourself in Services"; return }
  throw
}
$s.Refresh()
Out-Result (Row (Get-Service -Name $s.Name))
`;

const SOFTWARE = `
switch ([string]$A.kind) {
  'programs' {
    $keys = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', 'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
    $rows = foreach ($p in (Get-ItemProperty -Path $keys -ErrorAction SilentlyContinue)) {
      if (-not $p.DisplayName -or $p.SystemComponent -eq 1 -or $p.ParentKeyName) { continue }
      $row = @{ name = [string]$p.DisplayName; kind = 'program'; id = $p.PSChildName }
      if ($p.DisplayVersion) { $row.version = [string]$p.DisplayVersion }
      if ($p.Publisher) { $row.publisher = [string]$p.Publisher }
      if ($p.InstallDate) { $row.installed = [string]$p.InstallDate }
      $row
    }
    Out-Result @($rows)
  }
  'apps' {
    $rows = foreach ($p in (Get-AppxPackage -ErrorAction SilentlyContinue)) {
      if ($p.IsFramework -or $p.SignatureKind -eq 'System') { continue }
      @{ name = $p.Name; id = $p.PackageFamilyName; version = "$($p.Version)"; publisher = $p.Publisher; kind = 'app' }
    }
    Out-Result @($rows)
  }
  'modules' {
    $seen = @{}
    $rows = foreach ($m in (Get-Module -ListAvailable -ErrorAction SilentlyContinue)) {
      $key = "$($m.Name)@$($m.Version)"
      if ($seen.ContainsKey($key)) { continue }
      $seen[$key] = $true
      @{ name = $m.Name; id = $m.Name; version = "$($m.Version)"; kind = 'module' }
    }
    Out-Result @($rows)
  }
}
`;

const READ_SETTINGS = `
function Secret([string]$name) { return $name -match '(TOKEN|SECRET|PASSWORD|PASSWD|PWD|API_?KEY|ACCESS_?KEY|PRIVATE|CREDENTIAL)' }
switch ([string]$A.area) {
  'registry' {
    $key = Get-Item -LiteralPath ([string]$A.path) -ErrorAction SilentlyContinue
    if (-not $key) { Out-Refusal "there is no registry key '$($A.key)'"; return }
    $names = if ($A.name) { @([string]$A.name) } else { @($key.GetValueNames()) }
    $values = foreach ($n in $names) {
      if ($A.name -and -not ($key.GetValueNames() -contains $n)) { Out-Refusal "the key '$($A.key)' has no value named '$n'"; return }
      $kind = $key.GetValueKind($n)
      $data = $key.GetValue($n, $null, 'DoNotExpandEnvironmentNames')
      if ($kind -eq 'Binary') { $data = [Convert]::ToBase64String([byte[]]$data) }
      @{ name = $(if ($n -eq '') { '(default)' } else { $n }); type = "$kind".ToLower(); value = $data }
    }
    $subkeys = @($key.GetSubKeyNames())
    Out-Result @{ key = [string]$A.key; values = @($values); subkeys = @($subkeys | Select-Object -First 500); subkey_count = $subkeys.Count }
  }
  'environment' {
    $rows = foreach ($scope in 'User', 'Machine') {
      $vars = [Environment]::GetEnvironmentVariables($scope)
      foreach ($name in ($vars.Keys | Sort-Object)) {
        if ($A.name -and $name -ne [string]$A.name) { continue }
        $value = [string]$vars[$name]
        if (Secret $name) { @{ name = $name; scope = $scope.ToLower(); withheld = 'its name says it holds a secret' } }
        else { @{ name = $name; scope = $scope.ToLower(); value = $value } }
      }
    }
    Out-Result @($rows)
  }
  'time' {
    $zone = [TimeZoneInfo]::Local
    $now = [DateTimeOffset]::Now
    Out-Result @{ now = $now.ToString('o'); time_zone = $zone.Id; display_name = $zone.DisplayName; utc_offset = $now.Offset.ToString(); daylight_saving = $zone.IsDaylightSavingTime($now) }
  }
}
`;

const WRITE_SETTINGS = `
${ADMIN_CHECK}
try {
  switch ([string]$A.area) {
    'registry' {
      $path = [string]$A.path
      if ($A.delete) {
        if (-not (Test-Path -LiteralPath $path)) { Out-Refusal "there is no registry key '$($A.key)'"; return }
        Remove-ItemProperty -LiteralPath $path -Name ([string]$A.name)
        Out-Result @{ deleted = $true; key = [string]$A.key; name = [string]$A.name }
        return
      }
      if (-not (Test-Path -LiteralPath $path)) { New-Item -Path $path -Force | Out-Null }
      $kind = switch ([string]$A.type) { 'expand_string' { 'ExpandString' } 'multi_string' { 'MultiString' } 'dword' { 'DWord' } 'qword' { 'QWord' } 'binary' { 'Binary' } default { 'String' } }
      $value = switch ($kind) {
        'DWord' { [int32]$A.value }
        'QWord' { [int64]$A.value }
        'MultiString' { [string[]]@($A.value) }
        'Binary' { [Convert]::FromBase64String([string]$A.value) }
        default { [string]$A.value }
      }
      New-ItemProperty -LiteralPath $path -Name ([string]$A.name) -Value $value -PropertyType $kind -Force | Out-Null
      Out-Result @{ set = $true; key = [string]$A.key; name = [string]$A.name; type = $kind.ToLower() }
    }
    'environment' {
      $scope = if ($A.scope -eq 'machine') { 'Machine' } else { 'User' }
      $value = if ($A.delete) { $null } else { [string]$A.value }
      [Environment]::SetEnvironmentVariable([string]$A.name, $value, $scope)
      Out-Result @{ name = [string]$A.name; scope = $scope.ToLower(); set = (-not $A.delete); note = 'programs started from now on see it; running ones keep what they had' }
    }
    'time_zone' {
      try { $zone = [TimeZoneInfo]::FindSystemTimeZoneById([string]$A.value) } catch { Out-Refusal "there is no time zone '$($A.value)' — read_settings area 'time' shows the current one's id"; return }
      Set-TimeZone -Id $zone.Id
      Out-Result @{ time_zone = $zone.Id; display_name = $zone.DisplayName }
    }
  }
} catch {
  if (Test-Denied $_) { Out-Refusal "that change needs an administrator, and JaiRA is not running as one — run JaiRA as administrator, or make it yourself"; return }
  throw
}
`;

const READ_CLIPBOARD = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$result = @{}
if ([Windows.Forms.Clipboard]::ContainsText()) { $result.text = [Windows.Forms.Clipboard]::GetText() }
if ([Windows.Forms.Clipboard]::ContainsFileDropList()) { $result.files = @([Windows.Forms.Clipboard]::GetFileDropList()) }
if ([Windows.Forms.Clipboard]::ContainsImage()) {
  $image = [Windows.Forms.Clipboard]::GetImage()
  if ($image) {
    $image.Save([string]$A.imageFile, [System.Drawing.Imaging.ImageFormat]::Png)
    $result.image = @{ width = $image.Width; height = $image.Height }
    $image.Dispose()
  }
}
Out-Result $result
`;

const WRITE_CLIPBOARD = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
if ($A.imageFile) {
  $image = [System.Drawing.Image]::FromFile([string]$A.imageFile)
  [Windows.Forms.Clipboard]::SetImage($image)
  $image.Dispose()
} elseif ($A.files) {
  $list = New-Object System.Collections.Specialized.StringCollection
  foreach ($f in @($A.files)) { [void]$list.Add([string]$f) }
  [Windows.Forms.Clipboard]::SetFileDropList($list)
} elseif ([string]$A.text -eq '') {
  [Windows.Forms.Clipboard]::Clear()
} else {
  [Windows.Forms.Clipboard]::SetText([string]$A.text)
}
Out-Result @{ ok = $true }
`;

const WINDOWS = `
${DESK_TYPE}
${DPI_AWARE}
$names = @{}
foreach ($p in Get-Process) { $names[$p.Id] = $p.ProcessName }
$rows = foreach ($line in [JairaDesk]::List()) {
  $f = $line -split '\\|', 9
  @{ window_id = [long]$f[0]; pid = [int]$f[1]; focused = ($f[2] -eq '1'); minimized = ($f[3] -eq '1'); bounds = @{ x = [int]$f[4]; y = [int]$f[5]; width = [int]$f[6]; height = [int]$f[7] }; title = $f[8]; app = [string]$names[[int]$f[1]] }
}
Out-Result @($rows)
`;

const WINDOW_ACTION = `
${DESK_TYPE}
switch ([string]$A.action) {
  'focus' {
    if (-not [JairaDesk]::Exists([long]$A.windowId)) { Out-Refusal "there is no window $($A.windowId) — list_windows lists them"; return }
    Out-Result @{ focused = [JairaDesk]::Focus([long]$A.windowId) }
  }
  'close' {
    if (-not [JairaDesk]::Exists([long]$A.windowId)) { Out-Refusal "there is no window $($A.windowId) — list_windows lists them"; return }
    Out-Result @{ asked_to_close = [JairaDesk]::Close([long]$A.windowId) }
  }
}
`;

const WINDOW_PID = `
${DESK_TYPE}
Out-Result @{ pid = [JairaDesk]::PidOf([long]$A.windowId); exists = [JairaDesk]::Exists([long]$A.windowId) }
`;

/**
 * What a window tells a screen reader (UI Automation): each named control inside the region, once. On a
 * whole monitor only what is not covered: the window at a control's middle has to be its own. A window
 * that does not answer is left out rather than waited for past the script's own time.
 */
const SCREEN_TEXT = `
${DESK_TYPE}
${DPI_AWARE}
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Windows.Automation;
public static class JairaRead {
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int X; public int Y; }
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int index);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, System.Text.StringBuilder name, int max);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr result);
  public static bool More;
  // A box that hides what is typed, by either of the ways Windows has to say so: its reader's word, and the box's own style.
  static bool Hides(AutomationElement.AutomationElementInformation c) {
    if (c.IsPassword) return true;
    var h = new IntPtr(c.NativeWindowHandle); if (h == IntPtr.Zero) return false;
    var name = new System.Text.StringBuilder(256); GetClassName(h, name, 256);
    if (name.ToString().IndexOf("edit", StringComparison.OrdinalIgnoreCase) < 0) return false;
    if ((GetWindowLong(h, -16) & 0x20) != 0) return true;
    IntPtr shown; return SendMessageTimeout(h, 0xD2, IntPtr.Zero, IntPtr.Zero, 2, 200, out shown) == IntPtr.Zero || shown != IntPtr.Zero;
  }
  public static List<object[]> Read(IntPtr[] tops, bool uncovered, double left, double top, double right, double bottom, int limit) {
    var rows = new List<object[]>(); var seen = new HashSet<string>(); More = false;
    var cache = new CacheRequest(); cache.AutomationElementMode = AutomationElementMode.Full;
    foreach (var p in new AutomationProperty[] { AutomationElement.NameProperty, AutomationElement.ControlTypeProperty, AutomationElement.BoundingRectangleProperty, AutomationElement.IsOffscreenProperty, AutomationElement.IsPasswordProperty, AutomationElement.NativeWindowHandleProperty, AutomationElement.IsValuePatternAvailableProperty }) cache.Add(p);
    foreach (var h in tops) {
      AutomationElementCollection found;
      try { using (cache.Activate()) found = AutomationElement.FromHandle(h).FindAll(TreeScope.Subtree, Automation.ControlViewCondition); } catch { continue; }
      foreach (AutomationElement e in found) {
        try {
          var c = e.Cached; var r = c.BoundingRectangle;
          if (c.IsOffscreen || r.IsEmpty) continue;
          double x = r.X + r.Width / 2, y = r.Y + r.Height / 2;
          if (x < left || y < top || x >= right || y >= bottom) continue;
          bool hides = Hides(c);
          // Its name too: some programs name a box by what is in it.
          string text = hides ? "(hidden)" : (c.Name ?? "");
          if (!hides && (bool)e.GetCachedPropertyValue(AutomationElement.IsValuePatternAvailableProperty)) {
            string held = ((ValuePattern)e.GetCurrentPattern(ValuePattern.Pattern)).Current.Value ?? "";
            if (held.Length > 0 && held != text) text = text.Length > 0 ? text + ": " + held : held;
          }
          text = text.Trim(); if (text.Length == 0) continue; if (text.Length > 500) text = text.Substring(0, 500) + "\u2026";
          if (uncovered) { var at = GetAncestor(WindowFromPoint(new POINT { X = (int)x, Y = (int)y }), 2); if (at != h) continue; }
          string kind = c.ControlType.ProgrammaticName.Replace("ControlType.", "").ToLowerInvariant();
          if (!seen.Add(text + "|" + (int)x + "|" + (int)y)) continue;
          if (rows.Count >= limit) { More = true; return rows; }
          rows.Add(new object[] { kind, text, (int)Math.Round(x), (int)Math.Round(y) });
        } catch { }
      }
    }
    return rows;
  }
}
'@
$tops = @()
if ($null -ne $A.windowId) {
  if (-not [JairaDesk]::Exists([long]$A.windowId)) { Out-Refusal "there is no window $($A.windowId) — list_windows lists them"; return }
  $tops = @([IntPtr][long]$A.windowId)
} else {
  $tops = @(foreach ($line in [JairaDesk]::List()) { $f = $line -split '\\|', 9; if ($f[3] -ne '1') { [IntPtr][long]$f[0] } })
}
$g = $A.region
$rows = [JairaRead]::Read([IntPtr[]]$tops, ($null -eq $A.windowId), [double]$g.x, [double]$g.y, [double]($g.x + $g.width), [double]($g.y + $g.height), [int]$A.limit)
Out-Result @{ more = [JairaRead]::More; elements = @(foreach ($r in $rows) { @{ kind = $r[0]; text = $r[1]; x = $r[2]; y = $r[3] } }) }
`;

const SCREENSHOT = `
${DESK_TYPE}
${DPI_AWARE}
Add-Type -AssemblyName System.Windows.Forms
$x = 0; $y = 0
if ($A.windowId) {
  if (-not [JairaDesk]::Exists([long]$A.windowId)) { Out-Refusal "there is no window $($A.windowId) — list_windows lists them"; return }
  $h = [long]$A.windowId
  $parked = $null; $stale = $false
  if ([JairaDesk]::Minimized($h)) {
    # A minimized window draws only a stub of its title bar: it is shown where it opens, unseen and
    # without being activated, for the picture, and minimized again.
    if (-not [JairaDesk]::CanShowUnseen($h)) { Out-Refusal "window $($A.windowId) is minimized, and it is a see-through kind JaiRA cannot show unseen for a picture — open_app focus restores it"; return }
    $parked = 'minimized'
    $ex = [JairaDesk]::ShowUnseen($h)
    try { Start-Sleep -Milliseconds 500; $shot = [JairaDesk]::Window($h, [ref]$x, [ref]$y) } finally { [JairaDesk]::HideAgain($h, $ex) }
  } else {
    $shot = [JairaDesk]::Window($h, [ref]$x, [ref]$y)
    # Chromium stops drawing a window nothing of which can be seen, unless it was started not to.
    if ([JairaDesk]::Chromium($h) -and [JairaDesk]::Hidden($h) -and -not [JairaDesk]::DrawsCovered([JairaDesk]::PidOf($h))) { $stale = $true }
  }
  if (-not $shot) { Out-Refusal "window $($A.windowId) would not draw itself — take the screen instead"; return }
} else {
  $screens = [Windows.Forms.Screen]::AllScreens
  $screen = if ($null -ne $A.display) { if ([int]$A.display -ge $screens.Length) { Out-Refusal "there are $($screens.Length) displays, numbered from 0"; return }; $screens[[int]$A.display] } else { [Windows.Forms.Screen]::PrimaryScreen }
  $b = $screen.Bounds
  $x = $b.X; $y = $b.Y
  $shot = [JairaDesk]::Screen($b.X, $b.Y, $b.Width, $b.Height)
}
$w = 0; $h = 0
$full = @{ width = $shot.Width; height = $shot.Height }
$png = [JairaDesk]::Png($shot, [int]$A.maxSide, [ref]$w, [ref]$h)
$shot.Dispose()
[System.IO.File]::WriteAllBytes([string]$A.file, $png)
$result = @{ width = $w; height = $h; screen_width = $full.width; screen_height = $full.height; x = $x; y = $y }
if ($parked) { $result.parked = $parked }
if ($stale) { $result.stale = $true }
Out-Result $result
`;

/**
 * Input, one step at a time in the order given — the computer-use action set, in the screen's own
 * pixels (the tool has already turned a picture's coordinates into these). `$A.mode` is the
 * {@link InputMode}.
 *
 * **Posted** (`best_effort`, the default): the messages the real mouse or keyboard would make are posted
 * to the window under the point — or, when the last screenshot was of one window, to that window even
 * where another covers it — and the real pointer and keyboard are left alone. A window reads ctrl, alt
 * and shift from its thread's key state, not from the message, so for a chord or a click with one held
 * this joins that thread's input (`AttachThreadInput`), marks the keys down in the state it reads
 * (`SetKeyboardState`), posts, waits for the window to take the messages, and puts the state back.
 * What no message carries goes as the **real** mouse and keyboard (`SendInput`), the window brought
 * forward first: a key of Windows itself (win), a held key, a drag from one window to another; and a
 * window that does not answer, or will not share its key state, gets the real ones too (nothing was
 * posted to it, so nothing acts twice). `guarantee` posts only what `$A.verified` lists for the window's
 * class; `real` posts nothing.
 *
 * **The real mouse and keyboard are shared.** Before its first real step a call takes the machine-wide
 * lock ({@link REAL_INPUT_LOCK}) and waits for the mouse and keyboard to have been left alone for
 * `$A.realInput.idleMs` — both within `waitMs`, else `whenBusy` says what happens. While it holds them a
 * low-level hook watches for input that is not its own (its own carries a mark in `dwExtraInfo`): with
 * `stopWhenTouched`, the call stops where it stands, keys and buttons it held let go.
 *
 * **After**, in the posted modes, what the person had is put back: the pointer where it was, and their
 * window in front again — unless someone else's input was seen, or the agent's window has a menu or a new
 * window open. The window the agent's last step went to, and its pointer, come back to the engine
 * (`window`, `cursor`), which hands them to the next call (`$A.keysTo`, `$A.pointer`).
 *
 * **The page check** (`guarantee`, `$A.check`): a step to a browser JaiRA's harness started is asked of
 * its page over a pipe the engine serves for the call (`pageCheck.ts`); one the page did not take stops
 * the call, never sent again.
 *
 * Posted input is best effort: a window may check the real pointer (a WinForms button looks at what is
 * under it on mouse-up, so a push button is sent `BM_CLICK`, which it takes as a click), and one that
 * runs as administrator takes no message from JaiRA, as it takes no `SendInput`.
 */
const INPUT = `
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public class JairaNotPosted : Exception { public JairaNotPosted(string m) : base("not posted: " + m) { } }
public static class JairaReal {
  public const long MARK = 0x4A414952;
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [StructLayout(LayoutKind.Sequential)] struct KEYHOOK { public uint vkCode, scanCode, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct MOUSEHOOK { public POINT pt; public uint mouseData, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam, lParam; public uint time; public POINT pt; }
  delegate IntPtr HookProc(int code, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUTINFO info);
  [DllImport("kernel32.dll")] static extern uint GetTickCount();
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandleW(string name);
  [DllImport("user32.dll")] static extern IntPtr SetWindowsHookExW(int id, HookProc proc, IntPtr module, uint thread);
  [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern int GetMessageW(out MSG msg, IntPtr h, uint min, uint max);
  [DllImport("user32.dll")] static extern bool PeekMessageW(out MSG msg, IntPtr h, uint min, uint max, uint remove);
  [DllImport("user32.dll")] static extern bool PostThreadMessageW(uint thread, uint msg, IntPtr w, IntPtr l);

  static Mutex mutex;
  static bool owned;
  static Thread watcher;
  static uint watcherId;
  static volatile string touched;
  static int expectX = int.MinValue, expectY = int.MinValue;
  static readonly HookProc keyProc = KeyHook, mouseProc = MouseHook;

  /** Take the lock within waitMs: the ms it took, or -1. A holder that died leaves it abandoned, which is ours then. */
  public static int Lock(string name, int waitMs) {
    if (owned) return 0;
    var clock = Stopwatch.StartNew();
    if (mutex == null) mutex = new Mutex(false, name);
    try { owned = mutex.WaitOne(Math.Max(0, waitMs)); } catch (AbandonedMutexException) { owned = true; }
    return owned ? (int)clock.ElapsedMilliseconds : -1;
  }
  /** Wait until no input of anyone's has come for idleMs, within waitMs: the ms it took, or -1. */
  public static int WaitIdle(int idleMs, int waitMs) {
    var clock = Stopwatch.StartNew();
    var info = new LASTINPUTINFO(); info.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
    while (true) {
      if (GetLastInputInfo(ref info) && unchecked(GetTickCount() - info.dwTime) >= (uint)idleMs) return (int)clock.ElapsedMilliseconds;
      if (clock.ElapsedMilliseconds >= waitMs) return -1;
      Thread.Sleep(50);
    }
  }
  /** Watch for input that is not this call's own, from now until Done. */
  public static void Watch() {
    if (watcher != null) return;
    touched = null;
    var ready = new ManualResetEvent(false);
    watcher = new Thread(() => {
      watcherId = GetCurrentThreadId();
      MSG msg;
      PeekMessageW(out msg, IntPtr.Zero, 0, 0, 0);
      IntPtr module = GetModuleHandleW(null);
      IntPtr keys = SetWindowsHookExW(13, keyProc, module, 0), mouse = SetWindowsHookExW(14, mouseProc, module, 0);
      ready.Set();
      while (GetMessageW(out msg, IntPtr.Zero, 0, 0) > 0) { }
      if (keys != IntPtr.Zero) UnhookWindowsHookEx(keys);
      if (mouse != IntPtr.Zero) UnhookWindowsHookEx(mouse);
    });
    watcher.IsBackground = true;
    watcher.Start();
    ready.WaitOne(2000);
  }
  /** The real pointer is about to be put at (x, y) by this call: a move there that is not marked is still its own. */
  public static void Expect(int x, int y) { expectX = x; expectY = y; }
  static void Judge(bool injected, IntPtr extra) {
    if (injected && extra.ToInt64() == MARK) return;
    if (touched == null) touched = injected ? "another program sent mouse or keyboard input" : "the person used the mouse or keyboard";
  }
  static IntPtr KeyHook(int code, IntPtr w, IntPtr l) {
    if (code >= 0) { var k = (KEYHOOK)Marshal.PtrToStructure(l, typeof(KEYHOOK)); Judge((k.flags & 0x10) != 0, k.extra); }
    return CallNextHookEx(IntPtr.Zero, code, w, l);
  }
  static IntPtr MouseHook(int code, IntPtr w, IntPtr l) {
    if (code >= 0) {
      var m = (MOUSEHOOK)Marshal.PtrToStructure(l, typeof(MOUSEHOOK));
      bool injected = (m.flags & 0x1) != 0;
      if (!(w.ToInt64() == 0x200 && !injected && m.pt.X == expectX && m.pt.Y == expectY)) Judge(injected, m.extra);
    }
    return CallNextHookEx(IntPtr.Zero, code, w, l);
  }
  /** How long since anyone's last input, ms. */
  public static uint IdleMs() {
    var info = new LASTINPUTINFO(); info.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
    return GetLastInputInfo(ref info) ? unchecked(GetTickCount() - info.dwTime) : uint.MaxValue;
  }
  /** Throws once someone else has used the mouse or keyboard since Watch. */
  public static void Check() { string why = touched; if (why != null) throw new Exception("stopped: " + why); }
  /** Watched since the call took the mouse and keyboard, and no one else has used them. */
  public static bool Untouched() { return watcher != null && touched == null; }
  public static void Done() {
    if (watcher != null) { PostThreadMessageW(watcherId, 0x0012, IntPtr.Zero, IntPtr.Zero); watcher.Join(1000); watcher = null; }
    if (owned) { try { mutex.ReleaseMutex(); } catch { } owned = false; }
  }
}
public static class JairaPost {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] struct GUITHREADINFO { public int cbSize; public uint flags; public IntPtr hwndActive, hwndFocus, hwndCapture, hwndMenuOwner, hwndMoveSize, hwndCaret; public RECT rcCaret; }
  [DllImport("user32.dll", SetLastError = true)] static extern bool PostMessageW(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeoutW(IntPtr h, uint msg, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr result);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll")] static extern IntPtr ChildWindowFromPointEx(IntPtr h, POINT p, uint flags);
  [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref GUITHREADINFO info);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] static extern uint MapVirtualKeyW(uint code, uint type);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr h, int index);
  [DllImport("user32.dll")] static extern IntPtr GetWindowDpiAwarenessContext(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern bool PhysicalToLogicalPointForPerMonitorDPI(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern bool GetKeyboardState(byte[] state);
  [DllImport("user32.dll")] static extern bool SetKeyboardState(byte[] state);

  public static IntPtr Root(IntPtr h) { if (h == IntPtr.Zero) return h; IntPtr root = GetAncestor(h, 2); return root == IntPtr.Zero ? h : root; }
  /** The top-level window at a point of the screen, as the person sees it. */
  public static IntPtr RootAt(int x, int y) { POINT p; p.X = x; p.Y = y; return Root(WindowFromPoint(p)); }
  public static IntPtr Foreground() { return Root(GetForegroundWindow()); }
  public static uint PidOf(IntPtr h) { if (h == IntPtr.Zero) return 0; uint pid; GetWindowThreadProcessId(Root(h), out pid); return pid; }
  /** A window that is there and drawn — a minimized one has nothing at any point. */
  public static bool Usable(IntPtr h) { return IsWindow(h) && !IsIconic(h); }
  public static string ClassOf(IntPtr h) { var s = new StringBuilder(256); GetClassNameW(h, s, 256); return s.ToString(); }

  /** A menu is open in the window's thread (a menu bar's, a pop-up's, the system menu). */
  public static bool InMenu(IntPtr top) {
    uint pid; uint thread = GetWindowThreadProcessId(top, out pid);
    var info = new GUITHREADINFO(); info.cbSize = Marshal.SizeOf(typeof(GUITHREADINFO));
    return GetGUIThreadInfo(thread, ref info) && (info.flags & 0x1C) != 0;
  }
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  delegate bool ChildProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, ChildProc proc, IntPtr l);
  /**
   * Where a Chromium window shows pages: each shown Chrome_RenderWidgetHostHWND child, as "left,top,right,bottom"
   * on the screen, joined by ";". Chromium takes input at its top window and finds the page itself; this
   * child only marks where the page is, which is what the page check needs.
   */
  public static string Pages(IntPtr top) {
    var found = new List<string>();
    EnumChildWindows(top, (h, l) => {
      if (IsWindowVisible(h) && ClassOf(h) == "Chrome_RenderWidgetHostHWND") { RECT r; if (GetWindowRect(h, out r) && r.Right > r.Left && r.Bottom > r.Top) found.Add(r.Left + "," + r.Top + "," + r.Right + "," + r.Bottom); }
      return true;
    }, IntPtr.Zero);
    return string.Join(";", found);
  }

  /**
   * Bring a window forward. Windows lets a process do that when the last input was its own: just after a
   * real step it may at once; else a press of a key no window gives a meaning to (0x88, unassigned) makes it
   * so. Not Alt, as before: a tap of Alt reaches the window in front and leaves it in its menu, where the
   * next keys it is sent are taken as the menu's.
   */
  public static void Forward(IntPtr h) {
    if (!SetForegroundWindow(h) || Root(GetForegroundWindow()) != Root(h)) {
      var mark = new UIntPtr((ulong)JairaReal.MARK);
      keybd_event(0x88, 0, 0, mark); keybd_event(0x88, 0, 2, mark);
      SetForegroundWindow(h);
    }
    Thread.Sleep(150);
  }

  /**
   * The deepest child of \`top\` under a point of the screen, and the point in its client area. Worked
   * in \`top\`'s own DPI awareness: a window that is not per-monitor aware is told its scaled pixels.
   */
  static IntPtr At(IntPtr top, int x, int y, out POINT client, out POINT screen) {
    IntPtr old = IntPtr.Zero;
    try { old = SetThreadDpiAwarenessContext(GetWindowDpiAwarenessContext(top)); } catch { }
    try {
      POINT s; s.X = x; s.Y = y;
      try { PhysicalToLogicalPointForPerMonitorDPI(top, ref s); } catch { }
      IntPtr h = top; POINT c = s; ScreenToClient(top, ref c);
      for (int depth = 0; depth < 32; depth++) {
        // CWP_SKIPINVISIBLE | CWP_SKIPDISABLED | CWP_SKIPTRANSPARENT
        IntPtr child = ChildWindowFromPointEx(h, c, 7);
        if (child == IntPtr.Zero || child == h) break;
        c = s; ScreenToClient(child, ref c); h = child;
      }
      client = c; screen = s;
      return h;
    } finally {
      if (old != IntPtr.Zero) try { SetThreadDpiAwarenessContext(old); } catch { }
    }
  }
  /** A point of the screen in \`h\`'s client area, in \`top\`'s DPI awareness — where a captured drag's moves go. */
  static POINT ClientOf(IntPtr top, IntPtr h, int x, int y) {
    IntPtr old = IntPtr.Zero;
    try { old = SetThreadDpiAwarenessContext(GetWindowDpiAwarenessContext(top)); } catch { }
    try {
      POINT s; s.X = x; s.Y = y;
      try { PhysicalToLogicalPointForPerMonitorDPI(top, ref s); } catch { }
      ScreenToClient(h, ref s);
      return s;
    } finally {
      if (old != IntPtr.Zero) try { SetThreadDpiAwarenessContext(old); } catch { }
    }
  }

  static IntPtr Pack(int lo, int hi) { return new IntPtr((int)(((uint)hi << 16) | ((uint)lo & 0xFFFF))); }
  static void Post(IntPtr h, uint msg, IntPtr w, IntPtr l) {
    if (!PostMessageW(h, msg, w, l)) throw new Exception("Windows refused the posted input (the window may run as administrator) - try again with emulated: false");
  }
  /** A push button, check box or radio button — not a group box (style 7), which takes no click. */
  static bool PushButton(IntPtr h) { return ClassOf(h).IndexOf("BUTTON", StringComparison.OrdinalIgnoreCase) >= 0 && (GetWindowLongW(h, -16) & 0xF) != 7; }

  /** Wait for \`top\`'s thread to take what was posted: each sent WM_NULL is answered on a later turn of its message loop. */
  static void Settle(IntPtr top, int posted) {
    IntPtr r;
    for (int i = 0; i <= posted; i++) SendMessageTimeoutW(top, 0, IntPtr.Zero, IntPtr.Zero, 2, 500, out r);
    Thread.Sleep(20);
  }

  /** The virtual keys that stand for ctrl, alt or shift in the key state: the key and its left one. */
  static int[] Sides(ushort vk) { return vk == 0x11 ? new[] { 0x11, 0xA2 } : vk == 0x12 ? new[] { 0x12, 0xA4 } : vk == 0x10 ? new[] { 0x10, 0xA0 } : new[] { (int)vk }; }

  /** How long the person must have left the keyboard alone before keys are held for the window they are in, ms. */
  public const int QuietForForeground = 700;

  /**
   * Run \`act\` (which posts \`posted\` messages) with \`mods\` down in the key state \`top\`'s thread reads,
   * then wait for the window to take the messages and let the keys go again — only those this set, so a
   * key someone pressed meanwhile stays as it is. Throws JairaNotPosted before anything is posted.
   *
   * The key state is the thread's, shared by everyone who sends it input: one call at a time holds keys
   * for a thread (\`Local\\JairaHeldKeys.<thread>\`, which every engine takes), and the window the person
   * is in is used only while they have left the keyboard alone, else a key of theirs would arrive with
   * ctrl down.
   */
  static void Held(IntPtr top, ushort[] mods, int posted, Action act) {
    if (mods.Length == 0) { act(); return; }
    uint pid;
    uint them = GetWindowThreadProcessId(top, out pid), me = GetCurrentThreadId();
    uint fgPid;
    if (GetWindowThreadProcessId(GetForegroundWindow(), out fgPid) == them && JairaReal.IdleMs() < QuietForForeground) throw new JairaNotPosted("the window has the person's keyboard and they are typing, so holding keys for it would reach their keys too");
    var turn = new Mutex(false, "Local\\\\JairaHeldKeys." + them);
    bool mine;
    try { mine = turn.WaitOne(5000); } catch (AbandonedMutexException) { mine = true; }
    if (!mine) { turn.Dispose(); throw new JairaNotPosted("another call is holding keys for that window"); }
    try {
      HeldTurn(top, them, me, mods, posted, act);
    } finally {
      turn.ReleaseMutex();
      turn.Dispose();
    }
  }

  static void HeldTurn(IntPtr top, uint them, uint me, ushort[] mods, int posted, Action act) {
    IntPtr r;
    if (SendMessageTimeoutW(top, 0, IntPtr.Zero, IntPtr.Zero, 2, 1000, out r) == IntPtr.Zero) throw new JairaNotPosted("the window is not answering");
    if (!AttachThreadInput(me, them, true)) throw new JairaNotPosted("Windows would not share the window's key state (it may run as administrator)");
    try {
      var state = new byte[256];
      GetKeyboardState(state);
      var set = new List<int>();
      foreach (var vk in mods) foreach (int side in Sides(vk)) if ((state[side] & 0x80) == 0) { state[side] |= 0x80; set.Add(side); }
      SetKeyboardState(state);
      try { act(); Settle(top, posted); }
      finally {
        var now = new byte[256];
        GetKeyboardState(now);
        foreach (int side in set) now[side] &= 0x7F;
        SetKeyboardState(now);
      }
    } finally {
      AttachThreadInput(me, them, false);
    }
  }

  public static void Move(IntPtr top, int x, int y) { POINT c, s; IntPtr h = At(top, x, y, out c, out s); Post(h, 0x0200, IntPtr.Zero, Pack(c.X, c.Y)); }

  /** \`times\` presses of a button, as Windows makes them: down, up, then a double-click message for the second. \`mk\`: MK_SHIFT, MK_CONTROL held. */
  public static void Click(IntPtr top, int x, int y, string which, int times, int mk) {
    POINT c, s; IntPtr h = At(top, x, y, out c, out s);
    if (which == "left" && times == 1 && mk == 0 && PushButton(h)) { Post(h, 0x00F5, IntPtr.Zero, IntPtr.Zero); return; }
    uint down = which == "right" ? 0x0204u : which == "middle" ? 0x0207u : 0x0201u;
    int button = which == "right" ? 0x02 : which == "middle" ? 0x10 : 0x01;
    IntPtr at = Pack(c.X, c.Y);
    Post(h, 0x0200, new IntPtr(mk), at);
    for (int i = 0; i < times; i++) {
      Post(h, i == 1 ? down + 2 : down, new IntPtr(button | mk), at);
      Post(h, down + 1, new IntPtr(mk), at);
    }
  }
  /** A left click with ctrl, alt or shift held. */
  public static void ClickHeld(IntPtr top, int x, int y, ushort[] mods) {
    int mk = 0;
    foreach (var vk in mods) { if (vk == 0x10) mk |= 0x04; if (vk == 0x11) mk |= 0x08; }
    Held(top, mods, 3, () => Click(top, x, y, "left", 1, mk));
  }

  public static void Button(IntPtr top, int x, int y, bool press) {
    POINT c, s; IntPtr h = At(top, x, y, out c, out s);
    Post(h, press ? 0x0201u : 0x0202u, new IntPtr(press ? 1 : 0), Pack(c.X, c.Y));
  }

  /** A drag inside one window: down where it starts, moves with the button held, up where it ends — the moves go where the down went, which most windows capture. */
  public static void Drag(IntPtr top, int fx, int fy, int tx, int ty) {
    POINT c, s; IntPtr h = At(top, fx, fy, out c, out s);
    Post(h, 0x0200, IntPtr.Zero, Pack(c.X, c.Y));
    Post(h, 0x0201, new IntPtr(1), Pack(c.X, c.Y));
    Settle(top, 2);
    for (int i = 1; i <= 10; i++) {
      POINT p = ClientOf(top, h, fx + (tx - fx) * i / 10, fy + (ty - fy) * i / 10);
      Post(h, 0x0200, new IntPtr(1), Pack(p.X, p.Y));
      Thread.Sleep(15);
    }
    POINT end = ClientOf(top, h, tx, ty);
    Post(h, 0x0202, IntPtr.Zero, Pack(end.X, end.Y));
  }

  /** Wheel notches: up and right positive, as Windows counts them. A wheel message carries the screen point. */
  public static void Wheel(IntPtr top, int x, int y, bool horizontal, int notches) {
    POINT c, s; IntPtr h = At(top, x, y, out c, out s);
    Post(h, horizontal ? 0x020Eu : 0x020Au, Pack(0, notches * 120), Pack(s.X, s.Y));
  }

  /** Where \`top\`'s thread has its keyboard focus, if it is in \`top\`; else \`top\` itself. */
  public static IntPtr FocusOf(IntPtr top) {
    uint pid; uint thread = GetWindowThreadProcessId(top, out pid);
    var info = new GUITHREADINFO(); info.cbSize = Marshal.SizeOf(typeof(GUITHREADINFO));
    if (GetGUIThreadInfo(thread, ref info) && info.hwndFocus != IntPtr.Zero && Root(info.hwndFocus) == top) return info.hwndFocus;
    return top;
  }

  static bool Extended(ushort vk) { return vk == 0x21 || vk == 0x22 || vk == 0x23 || vk == 0x24 || vk == 0x25 || vk == 0x26 || vk == 0x27 || vk == 0x28 || vk == 0x2D || vk == 0x2E || vk == 0x5B || vk == 0x5C || vk == 0xA3 || vk == 0xA5; }
  static IntPtr KeyData(ushort vk, bool up, bool alt) {
    uint scan = MapVirtualKeyW(vk, 0) & 0xFF;
    uint data = 1u | (scan << 16) | (Extended(vk) ? 1u << 24 : 0u) | (alt ? 1u << 29 : 0u) | (up ? 0xC0000000u : 0u);
    return new IntPtr(unchecked((int)data));
  }
  /**
   * Keys pressed in order and let go in reverse, as Windows sends them: with alt held and not ctrl,
   * the system-key messages. The window's own message loop makes the characters of those that type
   * one; ctrl, alt and shift are held in its key state while it takes them.
   */
  public static void Keys(IntPtr top, IntPtr target, ushort[] chord) {
    var mods = new List<ushort>();
    foreach (var vk in chord) if (vk == 0x10 || vk == 0x11 || vk == 0x12) mods.Add(vk);
    bool alt = mods.Contains(0x12), sys = alt && !mods.Contains(0x11);
    Held(top, mods.ToArray(), chord.Length * 2, () => {
      foreach (var vk in chord) Post(target, sys ? 0x0104u : 0x0100u, new IntPtr(vk), KeyData(vk, false, sys));
      for (int i = chord.Length - 1; i >= 0; i--) Post(target, sys ? 0x0105u : 0x0101u, new IntPtr(chord[i]), KeyData(chord[i], true, sys));
    });
  }
  /** Text as characters; a new line and a tab as their keys, as a person types them. */
  public static void Type(IntPtr top, IntPtr target, string text) {
    int n = 0;
    foreach (char ch in text) {
      if (ch == '\\r') continue;
      if (ch == '\\n') Keys(top, target, new ushort[] { 0x0D });
      else if (ch == '\\t') Keys(top, target, new ushort[] { 0x09 });
      else Post(target, 0x0102, new IntPtr(ch), new IntPtr(1));
      if (++n % 64 == 0) Thread.Sleep(10);
    }
  }
}
public static class JairaInput {
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION u; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  public static void Aware() { try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch { } try { SetProcessDPIAware(); } catch { } }

  static uint PidOf(IntPtr h) { if (h == IntPtr.Zero) return 0; IntPtr root = GetAncestor(h, 2); uint pid; GetWindowThreadProcessId(root == IntPtr.Zero ? h : root, out pid); return pid; }
  /** The program whose window is at a point of the screen. */
  public static uint PidAt(int x, int y) { POINT p; p.X = x; p.Y = y; return PidOf(WindowFromPoint(p)); }
  /** The program whose window has the keyboard. */
  public static uint FocusedPid() { return PidOf(GetForegroundWindow()); }

  /** The keys and buttons this call holds down: what a stop lets go. */
  static readonly HashSet<ushort> heldKeys = new HashSet<ushort>();
  static readonly HashSet<string> heldButtons = new HashSet<string>();

  static void Send(INPUT[] inputs) {
    JairaReal.Check();
    if (SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT))) != inputs.Length) throw new Exception("Windows refused the input (another program, or a window running as administrator, may be blocking it)");
  }
  static INPUT Mouse(uint flags, uint data) { var i = new INPUT(); i.type = 0; i.u.mi.dwFlags = flags; i.u.mi.mouseData = data; i.u.mi.extra = new IntPtr(JairaReal.MARK); return i; }
  static INPUT Key(ushort vk, ushort scan, uint flags) { var i = new INPUT(); i.type = 1; i.u.ki.wVk = vk; i.u.ki.wScan = scan; i.u.ki.dwFlags = flags; i.u.ki.extra = new IntPtr(JairaReal.MARK); return i; }

  /** The pointer to a point of the screen, as marked input; set exactly where the scaling to 0..65535 lands a pixel off. */
  public static void Move(int x, int y) {
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = Math.Max(2, GetSystemMetrics(78)), vh = Math.Max(2, GetSystemMetrics(79));
    var move = Mouse(0x0001 | 0x4000 | 0x8000, 0);
    move.u.mi.dx = (int)Math.Round((x - vx) * 65535.0 / (vw - 1));
    move.u.mi.dy = (int)Math.Round((y - vy) * 65535.0 / (vh - 1));
    JairaReal.Expect(x, y);
    Send(new[] { move });
    POINT p;
    if (GetCursorPos(out p) && (p.X != x || p.Y != y)) SetCursorPos(x, y);
    Thread.Sleep(30);
  }
  public static void Button(string which, bool down) {
    uint flag = which == "right" ? (down ? 0x0008u : 0x0010u) : which == "middle" ? (down ? 0x0020u : 0x0040u) : (down ? 0x0002u : 0x0004u);
    Send(new[] { Mouse(flag, 0) });
    if (down) heldButtons.Add(which); else heldButtons.Remove(which);
  }
  public static void Click(string which, int times) {
    for (int i = 0; i < times; i++) { Button(which, true); Button(which, false); Thread.Sleep(40); }
  }
  /** Wheel notches: up and left positive, as Windows counts them. */
  public static void Scroll(bool horizontal, int notches) { Send(new[] { Mouse(horizontal ? 0x01000u : 0x0800u, (uint)(notches * 120)) }); }
  public static void Type(string text) {
    var inputs = new List<INPUT>();
    foreach (char c in text) {
      if (c == '\\n') { inputs.Add(Key(0x0D, 0, 0)); inputs.Add(Key(0x0D, 0, 2)); continue; }
      if (c == '\\t') { inputs.Add(Key(0x09, 0, 0)); inputs.Add(Key(0x09, 0, 2)); continue; }
      if (c == '\\r') continue;
      inputs.Add(Key(0, c, 0x0004)); inputs.Add(Key(0, c, 0x0004 | 0x0002));
    }
    for (int at = 0; at < inputs.Count; at += 64) { Send(inputs.GetRange(at, Math.Min(64, inputs.Count - at)).ToArray()); Thread.Sleep(10); }
  }
  static bool Extended(ushort vk) { return vk == 0x21 || vk == 0x22 || vk == 0x23 || vk == 0x24 || vk == 0x25 || vk == 0x26 || vk == 0x27 || vk == 0x28 || vk == 0x2D || vk == 0x2E || vk == 0x5B || vk == 0x5C || vk == 0xA3 || vk == 0xA5; }
  public static void Keys(ushort[] chord, bool down, bool up) {
    var inputs = new List<INPUT>();
    if (down) foreach (var vk in chord) inputs.Add(Key(vk, 0, Extended(vk) ? 1u : 0u));
    if (up) for (int i = chord.Length - 1; i >= 0; i--) inputs.Add(Key(chord[i], 0, (Extended(chord[i]) ? 1u : 0u) | 2u));
    if (inputs.Count > 0) Send(inputs.ToArray());
    if (down && !up) foreach (var vk in chord) heldKeys.Add(vk);
    if (up) foreach (var vk in chord) heldKeys.Remove(vk);
  }
  /** Let go of every key and button this call holds — after a stop, unmarked by the check so it always goes. */
  public static void ReleaseAll() {
    var inputs = new List<INPUT>();
    foreach (var vk in heldKeys) inputs.Add(Key(vk, 0, (Extended(vk) ? 1u : 0u) | 2u));
    foreach (var b in heldButtons) inputs.Add(Mouse(b == "right" ? 0x0010u : b == "middle" ? 0x0040u : 0x0004u, 0));
    heldKeys.Clear(); heldButtons.Clear();
    if (inputs.Count > 0) SendInput((uint)inputs.Count, inputs.ToArray(), Marshal.SizeOf(typeof(INPUT)));
  }
}
'@
[JairaInput]::Aware()
$named = @{
  'enter' = 0x0D; 'return' = 0x0D; 'tab' = 0x09; 'escape' = 0x1B; 'esc' = 0x1B; 'space' = 0x20; 'backspace' = 0x08; 'delete' = 0x2E; 'del' = 0x2E; 'insert' = 0x2D
  'home' = 0x24; 'end' = 0x23; 'page_up' = 0x21; 'pageup' = 0x21; 'prior' = 0x21; 'page_down' = 0x22; 'pagedown' = 0x22; 'next' = 0x22
  'left' = 0x25; 'up' = 0x26; 'right' = 0x27; 'down' = 0x28
  'ctrl' = 0x11; 'control' = 0x11; 'shift' = 0x10; 'alt' = 0x12; 'option' = 0x12; 'super' = 0x5B; 'win' = 0x5B; 'windows' = 0x5B; 'cmd' = 0x5B; 'meta' = 0x5B
  'capslock' = 0x14; 'caps_lock' = 0x14; 'printscreen' = 0x2C; 'print' = 0x2C; 'menu' = 0x5D; 'apps' = 0x5D; 'pause' = 0x13
  'minus' = 0xBD; 'plus' = 0xBB; 'equal' = 0xBB; 'comma' = 0xBC; 'period' = 0xBE; 'slash' = 0xBF; 'semicolon' = 0xBA; 'apostrophe' = 0xDE; 'quote' = 0xDE; 'bracketleft' = 0xDB; 'bracketright' = 0xDD; 'backslash' = 0xDC; 'grave' = 0xC0
  '-' = 0xBD; '=' = 0xBB; ',' = 0xBC; '.' = 0xBE; '/' = 0xBF; ';' = 0xBA; "'" = 0xDE; '[' = 0xDB; ']' = 0xDD; '\\' = 0xDC; '\`' = 0xC0
}
function Chord([string]$keys) {
  $codes = foreach ($part in ($keys -split '\\+')) {
    $k = $part.Trim().ToLower()
    if ($named.ContainsKey($k)) { [uint16]$named[$k] }
    elseif ($k -match '^f([1-9]|1[0-9]|2[0-4])$') { [uint16](0x70 + [int]$matches[1] - 1) }
    elseif ($k -match '^[a-z0-9]$') { [uint16][char]$k.ToUpper() }
    else { throw "'$part' is not a key this knows — use a letter, a digit, a name like enter, tab, escape, f5, page_down, or a modifier ctrl, shift, alt, super" }
  }
  return [uint16[]]@($codes)
}
# ctrl, alt and shift: what a posted step holds in the window's key state. Win is Windows' own.
function Mods($chord) { return [uint16[]]@($chord | Where-Object { @(0x10, 0x11, 0x12) -contains [int]$_ }) }
$guarded = @($A.protected | ForEach-Object { [int]$_ })
# JaiRA's own windows take no input from an agent — a click there could answer the agent's own approval.
function Refused([uint32]$owner, [string]$what) {
  if ($guarded -contains [int]$owner) { throw "refused: $what JaiRA's own window — an agent may not click or type into JaiRA. Focus another window first (open_app focus)" }
}
function Here() { $p = New-Object JairaInput+POINT; [void][JairaInput]::GetCursorPos([ref]$p); return @{ x = $p.X; y = $p.Y } }
$mode = if ($A.mode) { [string]$A.mode } else { 'best_effort' }
$policy = $A.realInput
$verified = @($A.verified)
# The window the last screenshot showed: posted steps go to it, covered or not.
$window = [IntPtr]::Zero
if ($mode -ne 'real' -and $A.windowId) {
  $window = [IntPtr][long]$A.windowId
  if (-not [JairaPost]::Usable($window)) { Out-Refusal "window $($A.windowId), the one the last screenshot showed, is closed or minimized - restore a minimized one with open_app focus, then take a new screenshot"; return }
}
# Where the agent's pointer is: where its last call left it (the engine keeps it — the real one may have
# been put back for the person since), else the real one; then the point of each step.
$pointer = if ($mode -ne 'real' -and $A.pointer) { @{ x = [int]$A.pointer.x; y = [int]$A.pointer.y } } else { Here }
# The window the last step went to: where the keyboard's steps go next. Before any, the window the
# agent's last call worked in (the engine keeps it): not whatever the person has in front, which after
# a call put their window back is theirs.
$lastTop = $window
if ($lastTop -eq [IntPtr]::Zero -and $mode -ne 'real' -and $A.keysTo) {
  $kept = [IntPtr][long]$A.keysTo
  if ([JairaPost]::Usable($kept) -and $guarded -notcontains [int][JairaPost]::PidOf($kept)) { $lastTop = $kept }
}
$posted = 0; $real = 0; $confirmed = 0; $fallbacks = @(); $index = 0; $waited = 0; $taken = $false
# What the person had when the call took the real mouse and keyboard, put back after; the windows this call worked in.
$before = $null; $restored = @()
$worked = New-Object 'System.Collections.Generic.HashSet[long]'
if ($lastTop -ne [IntPtr]::Zero) { [void]$worked.Add($lastTop.ToInt64()) }

# The page check (guarantee): a browser JaiRA's harness started says, over DevTools, whether its page took
# a posted step. The engine serves it on a pipe for this call.
$checkPids = @(if ($A.check) { $A.check.pids | ForEach-Object { [int]$_ } })
$checker = $null
function Ask($request) {
  if ($null -eq $script:checker) {
    $p = New-Object System.IO.Pipes.NamedPipeClientStream('.', [string]$A.check.pipe, [System.IO.Pipes.PipeDirection]::InOut)
    $p.Connect(3000)
    $w = New-Object System.IO.StreamWriter($p, (New-Object System.Text.UTF8Encoding($false)))
    $w.AutoFlush = $true
    $script:checker = @{ pipe = $p; reader = New-Object System.IO.StreamReader($p, (New-Object System.Text.UTF8Encoding($false))); writer = $w }
  }
  $script:checker.writer.WriteLine(($request | ConvertTo-Json -Compress -Depth 6))
  $line = $script:checker.reader.ReadLine()
  if ($null -eq $line) { throw 'the page check closed' }
  return ($line | ConvertFrom-Json)
}
# Arm the page check for this step: its pid once armed, or $null when the step cannot be checked —
# a pointer step outside the page (on the browser's own controls), a window that shows no page.
function Arm() {
  if ($checkPids.Count -eq 0) { return $null }
  $owner = [int][JairaPost]::PidOf($top)
  if ($checkPids -notcontains $owner) { return $null }
  $pages = @(([JairaPost]::Pages($top)) -split ';' | Where-Object { $_ } | ForEach-Object { $r = $_ -split ','; @{ l = [int]$r[0]; t = [int]$r[1]; r = [int]$r[2]; b = [int]$r[3] } })
  if ($pages.Count -eq 0) { return $null }
  $from = if ($action -eq 'left_click_drag') { @{ x = [int]$step.from.x; y = [int]$step.from.y } } else { $at }
  if ($keyStep) {
    # The keys go where the browser has its focus, which may be its own controls: the page says whether it took them.
    $page = $pages | Sort-Object { ($_.r - $_.l) * ($_.b - $_.t) } -Descending | Select-Object -First 1
  } else {
    $page = $pages | Where-Object { $from.x -ge $_.l -and $from.x -lt $_.r -and $from.y -ge $_.t -and $from.y -lt $_.b } | Select-Object -First 1
    if ($null -eq $page) { return $null }
    if ($action -eq 'left_click_drag' -and -not ($at.x -ge $page.l -and $at.x -lt $page.r -and $at.y -ge $page.t -and $at.y -lt $page.b)) { return $null }
  }
  $check = @{ action = $action; size = @{ width = $page.r - $page.l; height = $page.b - $page.t } }
  if (-not $keyStep) { $check.point = @{ x = $from.x - $page.l; y = $from.y - $page.t } }
  $held = if ($action -eq 'key') { Mods $chord } elseif ($action -eq 'left_click' -and $step.keys) { Mods (Chord ([string]$step.keys)) } else { @() }
  if (@($held).Count -gt 0) { $check.mods = @{ ctrl = (@($held) -contains 0x11); shift = (@($held) -contains 0x10); alt = (@($held) -contains 0x12) } }
  if ($action -eq 'double_click') { $check.times = 2 } elseif ($action -eq 'triple_click') { $check.times = 3 }
  try { $armed = Ask @{ op = 'arm'; pid = $owner; step = $check } } catch { return $null }
  if ($armed.status -ne 'armed') { return $null }
  return $owner
}
# Why a step cannot be posted at all — what no message carries — or $null.
function PostWhy() {
  if ($action -eq 'hold_key') { return 'a held key needs the real keyboard' }
  if ($action -eq 'key' -and @($chord | Where-Object { [int]$_ -eq 0x5B }).Count -gt 0) { return "$($step.keys) is a key of Windows itself, which only the real keyboard reaches" }
  if ($action -eq 'left_click' -and $step.keys) {
    $held = Chord ([string]$step.keys)
    if (@($held | Where-Object { @(0x10, 0x11, 0x12) -notcontains [int]$_ }).Count -gt 0) { return "a click with $($step.keys) held needs the real keyboard" }
  }
  if ($action -eq 'left_click_drag' -and $window -eq [IntPtr]::Zero -and [JairaPost]::RootAt([int]$step.from.x, [int]$step.from.y) -ne [JairaPost]::RootAt([int]$step.x, [int]$step.y)) { return 'a drag from one window to another needs the real mouse' }
  return $null
}
# The kind of step, as VERIFIED_POSTED names them.
function Kind() {
  if ($action -eq 'left_click' -and $step.keys) { $m = Mods (Chord ([string]$step.keys)) } elseif ($action -eq 'key') { $m = Mods $chord } else { return $action }
  if (@($m).Count -eq 0) { return $action }
  if (@($m) -contains 0x12) { return "$action+alt" }
  return "$action+mods"
}
function Verified([IntPtr]$top, [string]$kind) {
  $class = [JairaPost]::ClassOf($top)
  foreach ($v in $verified) { if ($class.StartsWith([string]$v.classPrefix) -and @($v.steps) -contains $kind) { return $true } }
  return $false
}
# Post this step: $null once it is, or why nothing was (the window would not take it), to go as real input.
function PostStep() {
  if ($null -eq $top -or $top -eq [IntPtr]::Zero) { throw "refused: step $($index): no window has the keyboard - click in one first" }
  Refused ([JairaPost]::PidOf($top)) $(if ($keyStep) { 'the keyboard is in' } else { 'that point is on' })
  try {
    switch ($action) {
      'mouse_move' { [JairaPost]::Move($top, $at.x, $at.y) }
      'left_click' { if ($step.keys) { [JairaPost]::ClickHeld($top, $at.x, $at.y, (Mods (Chord ([string]$step.keys)))) } else { [JairaPost]::Click($top, $at.x, $at.y, 'left', 1, 0) } }
      'right_click' { [JairaPost]::Click($top, $at.x, $at.y, 'right', 1, 0) }
      'middle_click' { [JairaPost]::Click($top, $at.x, $at.y, 'middle', 1, 0) }
      'double_click' { [JairaPost]::Click($top, $at.x, $at.y, 'left', 2, 0) }
      'triple_click' { [JairaPost]::Click($top, $at.x, $at.y, 'left', 3, 0) }
      'left_mouse_down' { [JairaPost]::Button($top, $at.x, $at.y, $true) }
      'left_mouse_up' { [JairaPost]::Button($top, $at.x, $at.y, $false) }
      'left_click_drag' { [JairaPost]::Drag($top, [int]$step.from.x, [int]$step.from.y, $at.x, $at.y) }
      'scroll' {
        $n = [int]$step.amount
        switch ([string]$step.direction) { 'up' { [JairaPost]::Wheel($top, $at.x, $at.y, $false, $n) } 'down' { [JairaPost]::Wheel($top, $at.x, $at.y, $false, -$n) } 'left' { [JairaPost]::Wheel($top, $at.x, $at.y, $true, -$n) } 'right' { [JairaPost]::Wheel($top, $at.x, $at.y, $true, $n) } }
      }
      'type' { [JairaPost]::Type($top, [JairaPost]::FocusOf($top), [string]$step.text) }
      'key' { [JairaPost]::Keys($top, [JairaPost]::FocusOf($top), [uint16[]]$chord) }
    }
  } catch {
    $m = $_.Exception.GetBaseException().Message
    if ($m -like 'not posted: *') { return $m.Substring(12) }
    throw
  }
  if ($pointerStep) { $script:pointer = $at }
  $script:lastTop = $top; $script:posted++; [void]$script:worked.Add($top.ToInt64())
  Start-Sleep -Milliseconds 50
  return $null
}
# Take the real mouse and keyboard: the machine-wide lock, then the person's quiet. $null once taken, or why not.
function TakeReal() {
  if ($script:taken) { return $null }
  $clock = [Diagnostics.Stopwatch]::StartNew()
  if ([JairaReal]::Lock([string]$A.lockName, [int]$policy.waitMs) -lt 0) { return 'another program is using the mouse and keyboard' }
  if ([int]$policy.idleMs -gt 0) {
    $left = [Math]::Max(0, [int]$policy.waitMs - [int]$clock.ElapsedMilliseconds)
    if ([JairaReal]::WaitIdle([int]$policy.idleMs, $left) -lt 0 -and [string]$policy.whenBusy -ne 'proceed') { [JairaReal]::Done(); return 'the person was using the mouse or keyboard' }
  }
  $script:waited += [int]$clock.ElapsedMilliseconds
  if ($policy.stopWhenTouched) { [JairaReal]::Watch() }
  $script:taken = $true
  $script:before = @{ top = [JairaPost]::Foreground(); at = Here }
  return $null
}
# Put back what the person had once the call's real steps are done: the pointer where it was, and the
# window they had in front. Only in the posted modes (with emulated: false the agent drives the desktop
# as a person would), only when the watch saw nothing of anyone else's meanwhile, and not when the
# agent's window has a menu open or something else came up in front (it is part-way through).
function Restore() {
  if (-not $script:taken -or $mode -eq 'real' -or $null -eq $script:before -or -not [JairaReal]::Untouched()) { return }
  $now = Here
  if ($now.x -ne $before.at.x -or $now.y -ne $before.at.y) { [JairaInput]::Move([int]$before.at.x, [int]$before.at.y); $script:restored += 'pointer' }
  $front = [JairaPost]::Foreground()
  if ($front -ne $before.top -and $before.top -ne [IntPtr]::Zero -and [JairaPost]::Usable($before.top) -and $worked.Contains($front.ToInt64()) -and -not [JairaPost]::InMenu($front)) {
    [JairaPost]::Forward($before.top)
    $script:restored += 'foreground'
  }
}

try {
  foreach ($step in @($A.steps)) {
    $index++
    $action = [string]$step.action
    if ($action -eq 'wait') { Start-Sleep -Milliseconds ([int]([double]$step.seconds * 1000)); [JairaReal]::Check(); continue }
    if ($action -eq 'cursor_position') { continue }
    $at = if ($null -ne $step.x) { @{ x = [int]$step.x; y = [int]$step.y } } else { $pointer }
    $pointerStep = $action -match '^(mouse_move|left_click|right_click|middle_click|double_click|triple_click|left_mouse_down|left_mouse_up|scroll|left_click_drag)$'
    $keyStep = $action -match '^(type|key|hold_key)$'
    $chord = if ($action -eq 'key' -or $action -eq 'hold_key') { Chord ([string]$step.keys) } else { $null }
    $top = if ($pointerStep) {
      if ($window -ne [IntPtr]::Zero) { $window } elseif ($action -eq 'left_click_drag') { [JairaPost]::RootAt([int]$step.from.x, [int]$step.from.y) } else { [JairaPost]::RootAt($at.x, $at.y) }
    } else { if ($lastTop -ne [IntPtr]::Zero) { $lastTop } else { [JairaPost]::Foreground() } }
    # Why this step goes as the real mouse and keyboard though it was to be posted; $null: it is posted.
    $why = $null
    $post = $false
    $checking = $null
    if ($mode -ne 'real') {
      $why = PostWhy
      if ($null -eq $why -and $mode -eq 'guarantee' -and $null -ne $top -and $top -ne [IntPtr]::Zero) {
        # Checked by the page itself where it can be; else only what is known to work in that kind of window.
        $checking = Arm
        if ($null -eq $checking -and -not (Verified $top (Kind))) { $why = "posted $(Kind) is not known to work in a $([JairaPost]::ClassOf($top)) window (emulated: guarantee)" }
      }
      $post = $null -eq $why
    }
    if ($post) {
      $why = PostStep
      if ($null -eq $why -and $null -ne $checking) {
        $seen = try { Ask @{ op = 'check'; pid = $checking } } catch { @{ status = 'wrong'; why = "the page check failed ($($_.Exception.GetBaseException().Message))" } }
        if ($seen.status -eq 'seen') { $confirmed++; continue }
        # Not taken, or taken in part. It was posted, and what the page did not see the browser's own controls
        # may have taken (a bubble over the page, the address bar holding the focus): it is not sent again,
        # which could act twice, and the call stops here, so no step after it builds on one that did not happen.
        $said = if ($seen.status -eq 'unseen') { 'the page did not take it' } elseif ($seen.why) { $seen.why } else { 'the page could not say it took it' }
        throw "refused: step $($index) ($action): posted to the browser, and $said (checked over DevTools; emulated: guarantee). It was not sent again, so as not to act twice - take a screenshot to see where it went. $($index - 1) steps were done before it"
      }
      if ($null -eq $why) { continue }
    }
    $busy = TakeReal
    if ($null -ne $busy) {
      # The person's setting: a step that can be posted is, rather than wait longer.
      if ($mode -ne 'real' -and [string]$policy.whenBusy -eq 'post' -and -not $post -and $null -eq (PostWhy)) {
        $notPosted = PostStep
        if ($null -eq $notPosted) { $fallbacks += "step $($index) ($action): $busy, so it was posted instead"; continue }
      }
      throw "busy: $busy"
    }
    if ($null -ne $why) {
      # The real mouse and keyboard reach what is in front: bring the window this call works in forward first.
      $note = "step $($index) ($action$(if ($step.keys) { ' ' + $step.keys })): $why, so it went as real input"
      if ($lastTop -ne [IntPtr]::Zero -and [JairaPost]::Usable($lastTop)) {
        $from = if ($action -eq 'left_click_drag') { @{ x = [int]$step.from.x; y = [int]$step.from.y } } else { $at }
        $front = if ($keyStep) { [JairaPost]::Foreground() } else { [JairaPost]::RootAt($from.x, $from.y) }
        if ($front -ne $lastTop) {
          Refused ([JairaPost]::PidOf($lastTop)) 'the window this call works in is'
          [JairaPost]::Forward($lastTop)
          [void]$worked.Add($lastTop.ToInt64())
          $note += ', after bringing its window to the front'
        }
      }
      # A click with no point is at the pointer, which a posted step may have left away from the real one.
      if ($action -eq 'left_click' -and $null -eq $step.x) { $step | Add-Member -NotePropertyName x -NotePropertyValue $at.x -Force; $step | Add-Member -NotePropertyName y -NotePropertyValue $at.y -Force }
      $fallbacks += $note
    }
    switch -regex ($action) {
      '^(left_click|right_click|middle_click|double_click|triple_click|left_mouse_down|scroll)$' { Refused ([JairaInput]::PidAt($at.x, $at.y)) 'that point is on' }
      '^left_click_drag$' { Refused ([JairaInput]::PidAt([int]$step.from.x, [int]$step.from.y)) 'the drag starts on'; Refused ([JairaInput]::PidAt([int]$step.x, [int]$step.y)) 'the drag ends on' }
      '^(type|key|hold_key)$' { Refused ([JairaInput]::FocusedPid()) 'the keyboard is in' }
    }
    switch ($action) {
      'mouse_move' { [JairaInput]::Move([int]$step.x, [int]$step.y) }
      'left_click' { if ($null -ne $step.x) { [JairaInput]::Move([int]$step.x, [int]$step.y) }; if ($step.keys) { [JairaInput]::Keys((Chord $step.keys), $true, $false) }; [JairaInput]::Click('left', 1); if ($step.keys) { [JairaInput]::Keys((Chord $step.keys), $false, $true) } }
      'right_click' { if ($null -ne $step.x) { [JairaInput]::Move([int]$step.x, [int]$step.y) }; [JairaInput]::Click('right', 1) }
      'middle_click' { if ($null -ne $step.x) { [JairaInput]::Move([int]$step.x, [int]$step.y) }; [JairaInput]::Click('middle', 1) }
      'double_click' { if ($null -ne $step.x) { [JairaInput]::Move([int]$step.x, [int]$step.y) }; [JairaInput]::Click('left', 2) }
      'triple_click' { if ($null -ne $step.x) { [JairaInput]::Move([int]$step.x, [int]$step.y) }; [JairaInput]::Click('left', 3) }
      'left_mouse_down' { [JairaInput]::Button('left', $true) }
      'left_mouse_up' { [JairaInput]::Button('left', $false) }
      'left_click_drag' {
        [JairaInput]::Move([int]$step.from.x, [int]$step.from.y); [JairaInput]::Button('left', $true); Start-Sleep -Milliseconds 80
        [JairaInput]::Move([int]$step.x, [int]$step.y); Start-Sleep -Milliseconds 80; [JairaInput]::Button('left', $false)
      }
      'scroll' {
        if ($null -ne $step.x) { [JairaInput]::Move([int]$step.x, [int]$step.y) }
        $n = [int]$step.amount
        switch ([string]$step.direction) { 'up' { [JairaInput]::Scroll($false, $n) } 'down' { [JairaInput]::Scroll($false, -$n) } 'left' { [JairaInput]::Scroll($true, -$n) } 'right' { [JairaInput]::Scroll($true, $n) } }
      }
      'type' { [JairaInput]::Type([string]$step.text) }
      'key' { [JairaInput]::Keys($chord, $true, $true) }
      'hold_key' { [JairaInput]::Keys($chord, $true, $false); Start-Sleep -Milliseconds ([int]([double]$step.seconds * 1000)); [JairaReal]::Check(); [JairaInput]::Keys($chord, $false, $true) }
    }
    $real++; $pointer = Here
    # The window the real step went to: where the next keys go, and one this call worked in.
    $went = if ($keyStep) { [JairaPost]::Foreground() } elseif ($action -eq 'left_click_drag' -or $null -ne $step.x) { [JairaPost]::RootAt($at.x, $at.y) } else { [IntPtr]::Zero }
    if ($went -ne [IntPtr]::Zero) { $lastTop = $went; [void]$worked.Add($went.ToInt64()) }
    Start-Sleep -Milliseconds 50
    [JairaReal]::Check()
  }
  # The steps are done: a put-back that fails does not undo that.
  try { Restore } catch { }
} catch {
  $m = $_.Exception.GetBaseException().Message
  try { [JairaInput]::ReleaseAll() } catch { }
  if ($m -like 'refused: *') { try { Restore } catch { }; Out-Refusal $m.Substring(9); return }
  if ($m -like 'stopped: *') { Out-Refusal "step $($index): $($m.Substring(9)), so the agent let go of the mouse and keyboard there - $($index - 1) steps were done before it"; return }
  if ($m -like 'busy: *') { Out-Refusal "step $($index): $($m.Substring(6)) - waited $([Math]::Round([int]$policy.waitMs / 1000)) s for the real mouse and keyboard; $($index - 1) steps were done before it. Settings > Runs > Desktop says how long to wait and what to do then"; return }
  throw
} finally {
  [JairaReal]::Done()
  if ($null -ne $checker) { try { $checker.pipe.Dispose() } catch { } }
}
$result = @{ cursor = $pointer; posted = $posted; real = $real }
if ($fallbacks.Count -gt 0) { $result.fallbacks = @($fallbacks) }
if ($waited -gt 0) { $result.waited_ms = $waited }
if ($lastTop -ne [IntPtr]::Zero) { $result.window = $lastTop.ToInt64() }
if ($restored.Count -gt 0) { $result.restored = @($restored) }
if ($confirmed -gt 0) { $result.confirmed = $confirmed }
Out-Result $result
`;

/** A registry key as the provider reads one: `HKCU\\Software\\X` (or `HKEY_CURRENT_USER\\…`, `HKCU:\\…`) → `Registry::HKEY_CURRENT_USER\\Software\\X`. */
export function registryPath(key: string): string {
  const hives: Record<string, string> = {
    hklm: "HKEY_LOCAL_MACHINE",
    hkey_local_machine: "HKEY_LOCAL_MACHINE",
    hkcu: "HKEY_CURRENT_USER",
    hkey_current_user: "HKEY_CURRENT_USER",
    hkcr: "HKEY_CLASSES_ROOT",
    hkey_classes_root: "HKEY_CLASSES_ROOT",
    hku: "HKEY_USERS",
    hkey_users: "HKEY_USERS",
    hkcc: "HKEY_CURRENT_CONFIG",
    hkey_current_config: "HKEY_CURRENT_CONFIG",
  };
  const trimmed = key.trim().replace(/^registry::/i, "").replace(/\//g, "\\");
  const match = /^([a-z_]+):?(?:\\(.*))?$/i.exec(trimmed);
  const hive = match !== null ? hives[match[1]!.toLowerCase()] : undefined;
  if (match === null || hive === undefined) throw new SystemToolRefusal(`'${key}' is not a registry key — start it with a hive: HKCU\\…, HKLM\\…, HKCR\\…, HKU\\… or HKCC\\…`);
  const rest = (match[2] ?? "").replace(/\\+$/, "");
  return `Registry::${hive}${rest.length > 0 ? `\\${rest}` : ""}`;
}

/** The last lines a program wrote, without the progress bars it redraws with carriage returns. */
function tailOf(text: string, lines = 40): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.slice(line.lastIndexOf("\r") + 1).replace(/[\u2580-\u259f\u2800-\u28ff]/g, "").trimEnd())
    .filter((line) => line.trim().length > 0 && !/^[-\\|/\s]+$/.test(line))
    .slice(-lines)
    .join("\n");
}

/** Run a program to its end with arguments as an array — never a command line. */
function runProgram(program: string, args: readonly string[], timeoutMs: number): Promise<{ code: number; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, [...args], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    child.stdout!.on("data", (c: Buffer) => chunks.push(c));
    child.stderr!.on("data", (c: Buffer) => chunks.push(c));
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`${program} did not finish within ${Math.round(timeoutMs / 60_000)} min`));
    }, timeoutMs);
    child.on("error", (e) => {
      clearTimeout(timer);
      reject((e as NodeJS.ErrnoException).code === "ENOENT" ? new SystemToolRefusal(`${program} is not installed on this machine`) : e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, output: Buffer.concat(chunks).toString("utf8") });
    });
  });
}

/**
 * Where a process's stdout and stderr go (decision 0032, ruling 6): its standard handles, read from its
 * process block (the PEB's process parameters, 64-bit or WOW64), each duplicated into this script to
 * ask what it is. A disk file is named; a console handle answers `GetConsoleMode` (the null device, a
 * character device too, does not); a pipe is another program's. Needs no administrator for the user's
 * own unelevated processes; an elevated one, or another account's, cannot be opened, and says so.
 */
const STDIO = `
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class JairaStdio {
  [StructLayout(LayoutKind.Sequential)] struct Pbi { public IntPtr ExitStatus; public IntPtr PebBaseAddress; public IntPtr AffinityMask; public IntPtr BasePriority; public IntPtr UniqueProcessId; public IntPtr InheritedFrom; }
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool DuplicateHandle(IntPtr sourceProcess, IntPtr source, IntPtr targetProcess, out IntPtr target, uint access, bool inherit, uint options);
  [DllImport("kernel32.dll")] static extern uint GetFileType(IntPtr handle);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern uint GetFinalPathNameByHandleW(IntPtr handle, StringBuilder path, uint length, uint flags);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool ReadProcessMemory(IntPtr process, IntPtr address, byte[] buffer, IntPtr size, out IntPtr read);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool IsWow64Process(IntPtr process, out bool wow);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetConsoleMode(IntPtr handle, out uint mode);
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr process, int infoClass, ref Pbi info, int length, out int returned);
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr process, int infoClass, ref IntPtr info, int length, out int returned);

  static long Read(IntPtr process, long address, int size) {
    byte[] buffer = new byte[size]; IntPtr got;
    if (!ReadProcessMemory(process, new IntPtr(address), buffer, new IntPtr(size), out got)) throw new Exception("its memory could not be read (error " + Marshal.GetLastWin32Error() + ")");
    return size == 8 ? BitConverter.ToInt64(buffer, 0) : (long)BitConverter.ToUInt32(buffer, 0);
  }

  static Dictionary<string, object> Kind(string kind) { var answer = new Dictionary<string, object>(); answer["kind"] = kind; return answer; }

  static Dictionary<string, object> Target(IntPtr process, long value) {
    if (value == 0) return Kind("none");
    IntPtr dup;
    if (!DuplicateHandle(process, new IntPtr(value), GetCurrentProcess(), out dup, 0, false, 2)) return Kind("none");
    try {
      uint type = GetFileType(dup);
      if (type == 1) {
        var path = new StringBuilder(4096);
        uint n = GetFinalPathNameByHandleW(dup, path, 4096, 0);
        if (n == 0 || n >= 4096) { var denied = Kind("denied"); denied["why"] = "its output goes to a file that could not be named (error " + Marshal.GetLastWin32Error() + ")"; return denied; }
        string p = path.ToString();
        if (p.StartsWith(@"\\\\?\\UNC\\")) p = @"\\\\" + p.Substring(8); else if (p.StartsWith(@"\\\\?\\")) p = p.Substring(4);
        var file = Kind("file"); file["path"] = p; return file;
      }
      uint mode;
      if (type == 2) return Kind(GetConsoleMode(dup, out mode) ? "console" : "none");
      if (type == 3) return Kind("pipe");
      return Kind("none");
    } finally { CloseHandle(dup); }
  }

  static Dictionary<string, object> Both(string why) {
    var denied = Kind("denied"); denied["why"] = why;
    var answer = new Dictionary<string, object>(); answer["stdout"] = denied; answer["stderr"] = denied; return answer;
  }

  public static Dictionary<string, object> Of(int pid) {
    // PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_DUP_HANDLE | PROCESS_VM_READ
    IntPtr process = OpenProcess(0x1000 | 0x0040 | 0x0010, false, pid);
    if (process == IntPtr.Zero) {
      int error = Marshal.GetLastWin32Error();
      return Both(error == 5 ? "it runs as an administrator or as another account, which JaiRA may not look into" : error == 87 ? "no process " + pid + " is running" : "it could not be opened (error " + error + ")");
    }
    try {
      bool wow; IsWow64Process(process, out wow);
      bool self64 = IntPtr.Size == 8;
      long parameters; int width; int got;
      if (self64 && wow) {
        IntPtr peb32 = IntPtr.Zero;
        if (NtQueryInformationProcess(process, 26, ref peb32, IntPtr.Size, out got) != 0 || peb32 == IntPtr.Zero) return Both("its 32-bit process block could not be found");
        width = 4; parameters = Read(process, peb32.ToInt64() + 0x10, 4);
      } else if (!self64 && !wow && Environment.Is64BitOperatingSystem) {
        return Both("it is a 64-bit process, and this reader runs as 32-bit");
      } else {
        Pbi pbi = new Pbi();
        if (NtQueryInformationProcess(process, 0, ref pbi, Marshal.SizeOf(typeof(Pbi)), out got) != 0) return Both("its process block could not be found");
        width = IntPtr.Size;
        parameters = Read(process, pbi.PebBaseAddress.ToInt64() + (width == 8 ? 0x20 : 0x10), width);
      }
      var answer = new Dictionary<string, object>();
      answer["stdout"] = Target(process, Read(process, parameters + (width == 8 ? 0x28 : 0x1C), width));
      answer["stderr"] = Target(process, Read(process, parameters + (width == 8 ? 0x30 : 0x20), width));
      return answer;
    } catch (Exception e) {
      return Both(e.Message);
    } finally { CloseHandle(process); }
  }
}
'@
Out-Result ([JairaStdio]::Of([int]$A.pid))
`;

/**
 * Reading a console's screen and scrollback (decision 0032, ruling 6): the reader leaves its own
 * console, attaches to the target's, reads the screen buffer from its top through the cursor's row
 * (each row's trailing blanks trimmed), and leaves it again. One request a line on stdin (a pid), one
 * JSON answer a line on stdout — so one PowerShell serves every read while it is wanted.
 */
const CONSOLE_READER = `
$ErrorActionPreference = 'Stop'
$JairaIn = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), (New-Object System.Text.UTF8Encoding($false)))
$JairaOut = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), (New-Object System.Text.UTF8Encoding($false)))
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class JairaConsole {
  [StructLayout(LayoutKind.Sequential)] public struct Coord { public short X; public short Y; }
  [StructLayout(LayoutKind.Sequential)] struct Rect { public short Left; public short Top; public short Right; public short Bottom; }
  [StructLayout(LayoutKind.Sequential)] struct Info { public Coord Size; public Coord Cursor; public ushort Attributes; public Rect Window; public Coord MaxWindow; }
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool FreeConsole();
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AttachConsole(int pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateFileW(string name, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetConsoleScreenBufferInfo(IntPtr handle, out Info info);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool ReadConsoleOutputCharacterW(IntPtr handle, [Out] char[] buffer, uint length, Coord at, out uint read);
  public static string Read(int pid) {
    FreeConsole();
    if (!AttachConsole(pid)) {
      int error = Marshal.GetLastWin32Error();
      throw new Exception(error == 5 ? "its console could not be attached to (access denied)" : error == 6 || error == 31 ? "it has no console" : error == 87 ? "no process " + pid + " is running" : "its console could not be attached to (error " + error + ")");
    }
    IntPtr screen = new IntPtr(-1);
    try {
      screen = CreateFileW("CONOUT$", 0x80000000 | 0x40000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
      if (screen == new IntPtr(-1)) throw new Exception("its console's screen could not be opened (error " + Marshal.GetLastWin32Error() + ")");
      Info info;
      if (!GetConsoleScreenBufferInfo(screen, out info)) throw new Exception("its console's screen could not be read (error " + Marshal.GetLastWin32Error() + ")");
      int width = Math.Max(1, (int)info.Size.X), rows = info.Cursor.Y + 1;
      int chunk = Math.Max(1, 32000 / width);
      char[] buffer = new char[width * chunk];
      var text = new StringBuilder();
      for (int row = 0; row < rows; row += chunk) {
        int n = Math.Min(chunk, rows - row);
        uint got; Coord at = new Coord(); at.X = 0; at.Y = (short)row;
        if (!ReadConsoleOutputCharacterW(screen, buffer, (uint)(width * n), at, out got)) throw new Exception("its console's screen could not be read (error " + Marshal.GetLastWin32Error() + ")");
        for (int i = 0; i < n; i++) {
          if (row + i > 0) text.Append('\\n');
          text.Append(new string(buffer, i * width, width).TrimEnd(' ', '\\0'));
        }
      }
      return text.ToString();
    } finally {
      if (screen != new IntPtr(-1)) CloseHandle(screen);
      FreeConsole();
    }
  }
}
'@
while ($true) {
  $line = $JairaIn.ReadLine()
  if ($null -eq $line) { break }
  try { $answer = @{ text = [JairaConsole]::Read([int]$line) } }
  catch { $e = $_.Exception; if ($e.InnerException) { $e = $e.InnerException }; $answer = @{ error = $e.Message } }
  $JairaOut.WriteLine((ConvertTo-Json -InputObject $answer -Compress)); $JairaOut.Flush()
}
`;

/** How long the console reader is kept after its last read. */
const CONSOLE_READER_IDLE_MS = 60_000;

/** The console reader's PowerShell, started on the first read and let go after a minute without one. */
class ConsoleReader {
  private child: ReturnType<typeof spawn> | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private idle: ReturnType<typeof setTimeout> | undefined;
  private pending: { resolve: (text: string) => void; reject: (error: Error) => void } | undefined;
  private buffer = "";

  read(pid: number): Promise<string> {
    const next = this.queue.then(() => this.ask(pid));
    this.queue = next.catch(() => undefined);
    return next;
  }

  private ask(pid: number): Promise<string> {
    if (this.idle !== undefined) clearTimeout(this.idle);
    const child = this.start();
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.stop();
        settle(() => reject(new Error("reading its console did not finish within 30 s")));
      }, 30_000);
      const settle = (fn: () => void): void => {
        clearTimeout(timer);
        this.pending = undefined;
        this.idle = setTimeout(() => this.stop(), CONSOLE_READER_IDLE_MS);
        this.idle.unref?.();
        fn();
      };
      this.pending = { resolve: (text) => settle(() => resolve(text)), reject: (error) => settle(() => reject(error)) };
      child.stdin!.write(`${pid}\n`);
    });
  }

  private start(): ReturnType<typeof spawn> {
    if (this.child !== undefined) return this.child;
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-MTA", "-EncodedCommand", Buffer.from(CONSOLE_READER, "utf16le").toString("base64")], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    this.child = child;
    let errors = "";
    child.stdout!.setEncoding("utf8");
    child.stdout!.on("data", (chunk: string) => {
      this.buffer += chunk;
      for (let at = this.buffer.indexOf("\n"); at >= 0; at = this.buffer.indexOf("\n")) {
        const line = this.buffer.slice(0, at).trim();
        this.buffer = this.buffer.slice(at + 1);
        if (line.length === 0) continue;
        let answer: { text?: string; error?: string };
        try {
          answer = JSON.parse(line) as { text?: string; error?: string };
        } catch {
          answer = { error: `the console reader answered something that is not JSON: ${line.slice(0, 200)}` };
        }
        if (typeof answer.text === "string") this.pending?.resolve(answer.text);
        else this.pending?.reject(new SystemToolRefusal(answer.error ?? "its console could not be read"));
      }
    });
    child.stderr!.on("data", (chunk: Buffer) => (errors = (errors + chunk.toString("utf8")).slice(-2_000)));
    const gone = (why: string): void => {
      if (this.child === child) this.child = undefined;
      this.buffer = "";
      this.pending?.reject(new Error(why));
    };
    child.on("error", (e) => gone(e.message));
    child.on("close", (code) => gone(`the console reader exited (${code ?? "no code"})${errors.trim().length > 0 ? `: ${errors.trim().split(/\r?\n/)[0]}` : ""}`));
    child.stdin!.on("error", () => undefined);
    // Kept only while reads want it: it never holds the engine open.
    child.unref();
    (child.stdin as unknown as { unref?: () => void }).unref?.();
    (child.stdout as unknown as { unref?: () => void }).unref?.();
    (child.stderr as unknown as { unref?: () => void }).unref?.();
    return child;
  }

  private stop(): void {
    const child = this.child;
    this.child = undefined;
    try {
      child?.stdin?.end();
      child?.kill();
    } catch {
      // Gone already.
    }
  }
}

/** A scratch file for a script to write into, removed after. */
function withScratch<T>(name: string, use: (file: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "jaira-system-"));
  return use(join(dir, name)).finally(() => rmSync(dir, { recursive: true, force: true }));
}

export class WindowsSystem implements SystemBackend {
  readonly os = "windows" as const;

  readSystem(about: SystemAbout, log: LogQuery): Promise<JsonValue> {
    return ps<JsonValue>(READ_SYSTEM, { about, ...log });
  }

  async power(action: PowerAction, delaySeconds: number): Promise<JsonValue> {
    const delay = String(Math.max(0, Math.min(315_360_000, Math.round(delaySeconds))));
    const run = async (args: string[], what: string): Promise<JsonValue> => {
      const { code, output } = await runProgram("shutdown.exe", args, 30_000);
      if (code !== 0) throw new Error(`shutdown.exe ${args.join(" ")} failed (${code}): ${tailOf(output, 3)}`);
      return { done: what };
    };
    switch (action) {
      case "restart":
        return run(["/r", "/t", delay, "/c", "Restarted by an agent through JaiRA"], `restarting in ${delay} s — 'cancel' stops it until then`);
      case "shut_down":
        return run(["/s", "/t", delay, "/c", "Shut down by an agent through JaiRA"], `shutting down in ${delay} s — 'cancel' stops it until then`);
      case "sign_out":
        return run(["/l"], "signing out");
      case "cancel":
        return run(["/a"], "the pending restart or shut-down is cancelled");
      case "lock": {
        const { code } = await runProgram("rundll32.exe", ["user32.dll,LockWorkStation"], 15_000);
        if (code !== 0) throw new Error(`locking failed (${code})`);
        return { done: "locked" };
      }
      case "sleep":
      case "hibernate": {
        // Suspending returns only on waking, so it is started apart from this call, a moment later.
        const state = action === "sleep" ? "Suspend" : "Hibernate";
        const script = `Start-Sleep -Seconds 2; Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.Application]::SetSuspendState([System.Windows.Forms.PowerState]::${state}, $false, $false)`;
        const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], { windowsHide: true, detached: true, stdio: "ignore" });
        child.unref();
        return { done: action === "sleep" ? "going to sleep in a moment" : "hibernating in a moment" };
      }
    }
  }

  async processes(): Promise<ProcessRow[]> {
    return listOf<ProcessRow>(await ps(PROCESSES, null));
  }

  async owners(): Promise<Record<string, string>> {
    const answer = await ps<Record<string, string> | null>(OWNERS, null);
    return answer ?? {};
  }

  async groupMembers(group: string): Promise<string[]> {
    return listOf<string>(await ps(GROUP_MEMBERS, { group }));
  }

  stopProcess(pid: number, options: { started?: string; tree: boolean; force: boolean }): Promise<{ stopped: boolean; how: string }> {
    return ps(STOP_PROCESS, { pid, started: options.started ?? null, tree: options.tree, force: options.force });
  }

  /** Where `pid`'s stdout and stderr go, from its standard handles (decision 0032, ruling 6). */
  outputTargets(pid: number): Promise<OutputTargets> {
    return ps<OutputTargets>(STDIO, { pid });
  }

  private consoles: ConsoleReader | undefined;

  /** `pid`'s console screen and scrollback, through one PowerShell kept while reads come. */
  readConsole(pid: number): Promise<string> {
    return (this.consoles ??= new ConsoleReader()).read(pid);
  }

  async services(): Promise<ServiceRow[]> {
    return listOf<ServiceRow>(await ps(SERVICES, null));
  }

  controlService(name: string, action: ServiceAction, startType?: StartType): Promise<ServiceRow> {
    return ps(CONTROL_SERVICE, { name, action, startType: startType ?? null }, { timeoutMs: 90_000 });
  }

  async software(kind: SoftwareKind): Promise<SoftwareRow[]> {
    if (kind === "packages") {
      // What winget knows of what is installed, by the id `install_program` takes.
      return withScratch("packages.json", async (file) => {
        const { code, output } = await runProgram("winget", ["export", "-o", file, "--accept-source-agreements", "--disable-interactivity"], 180_000);
        let parsed: { Sources?: Array<{ SourceDetails?: { Name?: string }; Packages?: Array<{ PackageIdentifier?: string; Version?: string }> }> };
        try {
          parsed = JSON.parse(readFileSync(file, "utf8"));
        } catch {
          throw new Error(`winget export failed (${code}): ${tailOf(output, 3)}`);
        }
        return (parsed.Sources ?? []).flatMap((source) =>
          (source.Packages ?? []).flatMap((p) => (p.PackageIdentifier !== undefined ? [{ name: p.PackageIdentifier, id: p.PackageIdentifier, ...(p.Version !== undefined ? { version: p.Version } : {}), ...(source.SourceDetails?.Name !== undefined ? { publisher: source.SourceDetails.Name } : {}), kind: "package" as const }] : [])),
        );
      });
    }
    return listOf<SoftwareRow>(await ps(SOFTWARE, { kind }, { timeoutMs: 120_000 }));
  }

  async installSoftware(request: InstallRequest, timeoutMs: number): Promise<InstallResult> {
    if (request.manager === "powershell") {
      const script = `
if (-not (Get-PackageProvider -ListAvailable -Name NuGet -ErrorAction SilentlyContinue)) { Install-PackageProvider -Name NuGet -MinimumVersion 2.8.5.201 -Force -Scope CurrentUser | Out-Null }
$out = switch ([string]$A.action) {
  'install' { if ($A.version) { Install-Module -Name ([string]$A.id) -RequiredVersion ([string]$A.version) -Scope CurrentUser -Force -AllowClobber -ErrorAction Stop } else { Install-Module -Name ([string]$A.id) -Scope CurrentUser -Force -AllowClobber -ErrorAction Stop } }
  'uninstall' { Uninstall-Module -Name ([string]$A.id) -AllVersions -Force -ErrorAction Stop }
  'upgrade' { Update-Module -Name ([string]$A.id) -Force -ErrorAction Stop }
}
$now = @(Get-InstalledModule -Name ([string]$A.id) -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Name) $($_.Version)" })
Out-Result @{ exit_code = 0; output = $(if ($now.Count -gt 0) { 'installed now: ' + ($now -join ', ') } else { 'not installed now' }) }
`;
      return ps<InstallResult>(script, request, { timeoutMs });
    }
    if (request.manager !== "winget") throw new SystemToolRefusal(`'${request.manager}' is not a package manager on Windows — use winget, or powershell for a PowerShell module`);
    const common = ["--id", request.id, "--exact", "--silent", "--disable-interactivity"];
    const agree = ["--accept-package-agreements", "--accept-source-agreements"];
    const args =
      request.action === "install"
        ? ["install", ...common, ...agree, ...(request.version !== undefined ? ["--version", request.version] : [])]
        : request.action === "upgrade"
          ? ["upgrade", ...common, ...agree]
          : ["uninstall", ...common, "--accept-source-agreements"];
    const { code, output } = await runProgram("winget", args, timeoutMs);
    return { exit_code: code, output: tailOf(output) };
  }

  readSettings(request: ReadSettingsRequest): Promise<JsonValue> {
    if (request.area === "defaults") throw new SystemToolRefusal("'defaults' are macOS' — on Windows a program's settings are in the registry: area 'registry'");
    if (request.area === "registry" && request.key === undefined) throw new SystemToolRefusal("name the registry key: `key`, like HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer");
    return ps<JsonValue>(READ_SETTINGS, { ...request, ...(request.area === "registry" ? { path: registryPath(request.key!) } : {}) });
  }

  writeSettings(request: WriteSettingsRequest): Promise<JsonValue> {
    if (request.area === "defaults") throw new SystemToolRefusal("'defaults' are macOS' — on Windows a program's settings are in the registry: area 'registry'");
    if (request.area === "registry" && request.key === undefined) throw new SystemToolRefusal("name the registry key: `key`");
    return ps<JsonValue>(WRITE_SETTINGS, { ...request, ...(request.area === "registry" ? { path: registryPath(request.key!) } : {}) });
  }

  async readClipboard(): Promise<ClipboardContent> {
    return withScratch("clipboard.png", async (imageFile) => {
      const read = await ps<{ text?: string; files?: string[] | string; image?: { width: number; height: number } }>(READ_CLIPBOARD, { imageFile });
      return {
        ...(read.text !== undefined ? { text: read.text } : {}),
        ...(read.files !== undefined ? { files: listOf<string>(read.files) } : {}),
        ...(read.image !== undefined ? { image: { png: readFileSync(imageFile), width: read.image.width, height: read.image.height } } : {}),
      };
    });
  }

  async writeClipboard(write: ClipboardWrite): Promise<void> {
    await ps(WRITE_CLIPBOARD, write);
  }

  async windows(): Promise<WindowRow[]> {
    return listOf<WindowRow>(await ps(WINDOWS, null));
  }

  /** The program a window belongs to, and whether it is still there. */
  windowOwner(windowId: number): Promise<{ pid: number; exists: boolean }> {
    return ps(WINDOW_PID, { windowId });
  }

  async openApp(request: OpenRequest): Promise<JsonValue> {
    if (request.action === "launch" || request.action === "open") {
      // Through the harness (decision 0019 §The harness): JaiRA's child, in a job that ends with JaiRA.
      const started = await appHarness().open(request);
      const what = request.action === "launch" ? { launched: request.app ?? "" } : { opened: request.target ?? "", ...(request.app !== undefined ? { with: request.app } : {}) };
      return { ...what, ...started } as unknown as JsonValue;
    }
    return ps<JsonValue>(WINDOW_ACTION, request);
  }

  async screenshot(request: ScreenshotRequest): Promise<ScreenPicture> {
    return withScratch("screen.png", async (file) => {
      const shot = await ps<{ width: number; height: number; screen_width: number; screen_height: number; x: number; y: number; parked?: "minimized"; stale?: boolean }>(SCREENSHOT, { ...request, file });
      return {
        png: readFileSync(file),
        width: shot.width,
        height: shot.height,
        region: { x: shot.x, y: shot.y, width: shot.screen_width, height: shot.screen_height },
        ...(shot.parked !== undefined ? { parked: shot.parked } : {}),
        ...(shot.stale === true ? { stale: true } : {}),
      };
    });
  }

  async screenText(request: ScreenTextRequest): Promise<{ elements: ScreenElement[]; more: boolean }> {
    const read = await ps<{ elements: ScreenElement | ScreenElement[] | null; more: boolean }>(SCREEN_TEXT, request, { timeoutMs: 45_000 });
    return { elements: listOf<ScreenElement>(read.elements), more: read.more };
  }

  async input(steps: readonly InputStep[], guarded: readonly number[], options: InputOptions = {}): Promise<InputDone> {
    const seconds = steps.reduce((sum, step) => sum + ("seconds" in step ? step.seconds : 0), 0);
    const { signal, mode = "best_effort", windowId, keysTo, pointer, realInput = DEFAULT_REAL_INPUT } = options;
    // The wait for the real mouse and keyboard, and the page checks, come on top of the steps' own time.
    const timeoutMs = 30_000 + seconds * 1000 + realInput.waitMs + (mode === "guarantee" ? steps.length * 2000 : 0);
    // `guarantee`: the browsers JaiRA's harness started check posted steps themselves, served to the script for this call.
    const browsers = mode === "guarantee" ? harnessBrowsers() : new Map<number, string>();
    let served: { close: () => Promise<void> } | undefined;
    let pipe: string | undefined;
    if (browsers.size > 0) {
      pipe = `jaira-check-${randomUUID()}`;
      const checks = new Map<number, PageCheck>();
      served = await serveChecks(pipePath(pipe, tmpdir()), (pid) => {
        const app = harnessBrowsers().get(pid);
        if (app === undefined) return undefined;
        let check = checks.get(pid);
        if (check === undefined) {
          check = new PageCheck((method, params, sessionId) => appHarness().devtools(app, method, params ?? {}, sessionId, 5000));
          checks.set(pid, check);
        }
        return check;
      });
    }
    try {
      return await ps<InputDone>(
        INPUT,
        {
          steps,
          protected: guarded,
          mode,
          verified: VERIFIED_POSTED,
          realInput,
          lockName: REAL_INPUT_LOCK,
          ...(windowId !== undefined ? { windowId } : {}),
          ...(keysTo !== undefined ? { keysTo } : {}),
          ...(pointer !== undefined ? { pointer } : {}),
          ...(pipe !== undefined ? { check: { pipe, pids: [...browsers.keys()] } } : {}),
        },
        { timeoutMs, ...(signal !== undefined ? { signal } : {}) },
      );
    } finally {
      await served?.close();
    }
  }
}
