# The top window and the input window of a JaiRA for Windows process: "<top hwnd> <input hwnd>" (scroll.mjs).
param([int]$ProcId)
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text; using System.Collections.Generic;
public class HW2 {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumProc p, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  public static string Find(uint pid) {
    long top = 0, input = 0;
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid && IsWindowVisible(h)) { var s = new StringBuilder(200); GetClassName(h, s, 200); if (s.ToString() == "Microsoft.UI.Windowing.Window") { top = h.ToInt64(); EnumChildWindows(h, (c, l2) => { var t = new StringBuilder(200); GetClassName(c, t, 200); if (t.ToString() == "InputSiteWindowClass") input = c.ToInt64(); return true; }, IntPtr.Zero); } } return true; }, IntPtr.Zero);
    return top + " " + input;
  }
}
"@
[HW2]::Find([uint32]$ProcId)
