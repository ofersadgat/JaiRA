# The half of `nativeDriver.mts` that is Win32's: a window of JaiRA for Windows found by its process,
# sized, pressed, typed into and photographed, all by messages to that window and its own pixels
# (`PrintWindow`). The person's screen, pointer and keyboard are never touched. One command a line on
# stdin, one answer a line on stdout.
#   window <pid>            its handle, scale and content size, once it is up
#   size <w> <h>            in the content's own points
#   mouse <x> <y> <msg> <w> a mouse message at a point (`JairaTestInput`, development builds only)
#   page <x> <y> <msg> <w>  the same to the page (a web view) that stands there, as Windows sends it one: a
#                           page's window hears the mouse itself, and React Native does not
#   pagekey <vk> <code>     a key to the page that has the keyboard, and the character it writes (0 for none)
#   char <code>             a character to what has the keyboard's focus in it
#   key <vk>                a key pressed and let go
#   ctrlkey <vk>            the same with Control held, for the window's own thread alone
#   pick <pid> <file>       the file given to the file dialog that is open, and the dialog's Open pressed
#   tooltip <pid>           the size of the tooltip showing, or none
#   shot <file>
$ErrorActionPreference = "Stop"
Add-Type -ReferencedAssemblies System.Drawing @"
using System; using System.Runtime.InteropServices; using System.Drawing; using System.Drawing.Imaging; using System.Text;
public class W {
  public struct RECT { public int L, T, R, B; }
  public struct POINT { public int X, Y; }
  delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint flags);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterWindowMessage(string s);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  static IntPtr win;
  public static void Aware() { SetProcessDpiAwarenessContext((IntPtr)(-4)); }
  public static string Window(uint pid) {
    long best = 0; win = IntPtr.Zero;
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p != pid || !IsWindowVisible(h)) return true;
      var s = new StringBuilder(128); GetClassName(h, s, 128); if (s.ToString() != "Microsoft.UI.Windowing.Window") return true;
      RECT r; GetWindowRect(h, out r); long a = (long)(r.R - r.L) * (r.B - r.T); if (a > best) { best = a; win = h; } return true; }, IntPtr.Zero);
    if (win == IntPtr.Zero) return "none";
    RECT c; GetClientRect(win, out c); double k = GetDpiForWindow(win) / 96.0;
    return win.ToInt64() + " " + k.ToString(System.Globalization.CultureInfo.InvariantCulture) + " " + c.R + " " + c.B;
  }
  public static string Size(int w, int h) {
    double k = GetDpiForWindow(win) / 96.0; RECT o, c; GetWindowRect(win, out o); GetClientRect(win, out c);
    // Behind everything, and never made the active window.
    SetWindowPos(win, (IntPtr)1, 0, 0, (int)(w * k) + (o.R - o.L - c.R), (int)(h * k) + (o.B - o.T - c.B), 0x0010 | 0x0002);
    return "ok";
  }
  public static string Mouse(int x, int y, long m, long w) {
    // A wheel's point is the screen's, as Windows sends it.
    if (m == 0x020a) { var p = new POINT { X = x, Y = y }; ClientToScreen(win, ref p); x = p.X; y = p.Y; }
    PostMessage(win, RegisterWindowMessage("JairaTestInput"), (IntPtr)((m << 32) | w), (IntPtr)(((long)(y & 0xffff) << 16) | (uint)(x & 0xffff))); return "ok";
  }
  static IntPtr page;
  public static string Page(int x, int y, long m, long w) {
    var p = new POINT { X = x, Y = y }; ClientToScreen(win, ref p); IntPtr found = IntPtr.Zero;
    EnumChildWindows(win, (h, l) => { var s = new StringBuilder(128); GetClassName(h, s, 128); RECT r; GetWindowRect(h, out r);
      if (s.ToString() == "JairaWebViewHost" && IsWindowVisible(h) && p.X >= r.L && p.X < r.R && p.Y >= r.T && p.Y < r.B) found = h; return true; }, IntPtr.Zero);
    if (found == IntPtr.Zero) return "nopage";
    page = found; RECT at; GetWindowRect(found, out at);
    // A wheel's point is the screen's.
    if (m != 0x020a) { p.X -= at.L; p.Y -= at.T; }
    PostMessage(found, (uint)m, (IntPtr)w, (IntPtr)(((long)(p.Y & 0xffff) << 16) | (uint)(p.X & 0xffff))); return "ok";
  }
  public static string PageKey(int vk, int c) {
    IntPtr found = IntPtr.Zero;
    EnumChildWindows(page, (h, l) => { var s = new StringBuilder(128); GetClassName(h, s, 128); if (s.ToString().StartsWith("Chrome_WidgetWin")) found = h; return true; }, IntPtr.Zero);
    if (found == IntPtr.Zero) return "nofocus";
    PostMessage(found, 0x0100, (IntPtr)vk, (IntPtr)1); if (c != 0) PostMessage(found, 0x0102, (IntPtr)c, (IntPtr)1); PostMessage(found, 0x0101, (IntPtr)vk, (IntPtr)unchecked((int)0xC0000001)); return "ok";
  }
  // The content's own window, which is given keys whether or not JaiRA is the window in front.
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, Each f, IntPtr l);
  static IntPtr Focus() {
    IntPtr found = IntPtr.Zero;
    EnumChildWindows(win, (h, l) => { var s = new StringBuilder(128); GetClassName(h, s, 128); if (s.ToString() == "InputSiteWindowClass") found = h; return true; }, IntPtr.Zero);
    return found;
  }
  public static string Char(int c) { var f = Focus(); if (f == IntPtr.Zero) return "nofocus"; PostMessage(f, 0x0102, (IntPtr)c, (IntPtr)1); return "ok"; }
  public static string Key(int vk) { var f = Focus(); if (f == IntPtr.Zero) return "nofocus"; PostMessage(f, 0x0100, (IntPtr)vk, (IntPtr)1); PostMessage(f, 0x0101, (IntPtr)vk, (IntPtr)unchecked((int)0xC0000001)); return "ok"; }
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool on);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern bool GetKeyboardState(byte[] s);
  [DllImport("user32.dll")] static extern bool SetKeyboardState(byte[] s);
  public static string CtrlKey(int vk) {
    var f = Focus(); if (f == IntPtr.Zero) return "nofocus"; uint p; uint t = GetWindowThreadProcessId(f, out p), me = GetCurrentThreadId();
    AttachThreadInput(me, t, true); var was = new byte[256]; GetKeyboardState(was); var held = (byte[])was.Clone(); held[0x11] = 0x80; held[0xA2] = 0x80; SetKeyboardState(held);
    PostMessage(f, 0x0100, (IntPtr)vk, (IntPtr)1); System.Threading.Thread.Sleep(120); PostMessage(f, 0x0101, (IntPtr)vk, (IntPtr)unchecked((int)0xC0000001)); System.Threading.Thread.Sleep(60);
    SetKeyboardState(was); AttachThreadInput(me, t, false); return "ok";
  }
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, string l);
  public static string Pick(uint pid, string file) {
    IntPtr dialog = IntPtr.Zero, box = IntPtr.Zero;
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); var s = new StringBuilder(128); GetClassName(h, s, 128); if (p == pid && IsWindowVisible(h) && s.ToString() == "#32770") dialog = h; return true; }, IntPtr.Zero);
    if (dialog == IntPtr.Zero) return "none";
    // The box for a file's name, by the number Windows has always given it.
    EnumChildWindows(dialog, (h, l) => { var s = new StringBuilder(128); GetClassName(h, s, 128); if (s.ToString() == "Edit" && GetDlgCtrlID(h) == 1148) box = h; return true; }, IntPtr.Zero);
    if (box == IntPtr.Zero) return "none";
    SendMessage(box, 0x000C, IntPtr.Zero, file); PostMessage(dialog, 0x0111, (IntPtr)1, IntPtr.Zero); return "ok";
  }
  public static string Tooltip(uint pid) {
    string said = "none";
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p != pid || !IsWindowVisible(h)) return true;
      var s = new StringBuilder(128); GetClassName(h, s, 128); if (s.ToString() != "RN_TOOLTIP") return true;
      RECT r; GetWindowRect(h, out r); said = (r.R - r.L) + "x" + (r.B - r.T); return false; }, IntPtr.Zero);
    return said;
  }
  public static string Shot(string file) {
    RECT o, c; GetWindowRect(win, out o); GetClientRect(win, out c); var p = new POINT(); ClientToScreen(win, ref p);
    using (var b = new Bitmap(o.R - o.L, o.B - o.T, PixelFormat.Format32bppArgb)) {
      using (var g = Graphics.FromImage(b)) { IntPtr dc = g.GetHdc(); PrintWindow(win, dc, 2); g.ReleaseHdc(dc); }
      using (var cut = b.Clone(new Rectangle(p.X - o.L, p.Y - o.T, c.R, c.B), PixelFormat.Format24bppRgb)) cut.Save(file, ImageFormat.Png);
    }
    return "ok";
  }
}
"@
[W]::Aware()
[Console]::Out.WriteLine("ready")
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $p = $line.Split(" ")
  try {
    $said = switch ($p[0]) {
      "window" { [W]::Window([uint32]$p[1]) }
      "size" { [W]::Size([int]$p[1], [int]$p[2]) }
      "mouse" { [W]::Mouse([int]$p[1], [int]$p[2], [long]$p[3], [long]$p[4]) }
      "page" { [W]::Page([int]$p[1], [int]$p[2], [long]$p[3], [long]$p[4]) }
      "pagekey" { [W]::PageKey([int]$p[1], [int]$p[2]) }
      "char" { [W]::Char([int]$p[1]) }
      "key" { [W]::Key([int]$p[1]) }
      "ctrlkey" { [W]::CtrlKey([int]$p[1]) }
      "pick" { [W]::Pick([uint32]$p[1], $line.Substring(6 + $p[1].Length)) }
      "tooltip" { [W]::Tooltip([uint32]$p[1]) }
      "shot" { [W]::Shot($line.Substring(5)) }
    }
  } catch { $said = "error " + $_.Exception.Message.Replace("`n", " ") }
  [Console]::Out.WriteLine($said)
}
