param([int64]$Hwnd, [int64]$InputHwnd, [int]$Frames = 150, [int]$Notches = 60, [int]$GapMs = 30, [int]$X0 = 680, [int]$X1 = 1400, [int]$Y0 = 70, [int]$Y1 = 890, [int]$WheelX = 1300, [int]$WheelY = 700, [string]$Dump = "")
# Capture a window's own pixels (PrintWindow: nothing on the screen is touched) while wheel messages are
# posted to it, and say how far the content moved between each pair of frames.
Add-Type -ReferencedAssemblies System.Drawing @"
using System; using System.Runtime.InteropServices; using System.Drawing; using System.Drawing.Imaging; using System.Diagnostics; using System.Threading; using System.Collections.Generic;
public class Cap {
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  struct RECT { public int L, T, R, B; }
  public static string Run(IntPtr hwnd, IntPtr input, int frames, int notches, int gapMs, int x0, int x1, int y0, int y1, int wx, int wy, string dump) {
    RECT r; GetWindowRect(hwnd, out r); int w = r.R - r.L, h = r.B - r.T;
    var sigs = new List<long[]>(); var times = new List<long>();
    var sw = Stopwatch.StartNew();
    // The wheel, from another thread, starting half a second in.
    var wheel = new Thread(() => { Thread.Sleep(500); for (int i = 0; i < notches; i++) { PostMessage(input, 0x020A, (IntPtr)((long)120 << 16), (IntPtr)((long)((wy & 0xFFFF) << 16) | (long)(wx & 0xFFFF))); Thread.Sleep(gapMs); } });
    wheel.Start();
    using (var bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb)) {
      for (int f = 0; f < frames; f++) {
        // No faster than the 31 ms a frame the caller counted on: a quick capture must not end before the scroll does.
        while (sw.ElapsedMilliseconds < f * 31L) Thread.Sleep(1);
        using (var g = Graphics.FromImage(bmp)) { IntPtr dc = g.GetHdc(); PrintWindow(hwnd, dc, 2); g.ReleaseHdc(dc); }
        times.Add(sw.ElapsedMilliseconds);
        var data = bmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        var sig = new long[h]; var row = new int[w];
        for (int y = 0; y < h; y++) { Marshal.Copy(data.Scan0 + y * data.Stride, row, 0, w); long s = 0; for (int x = x0; x < x1 && x < w; x++) { int p = row[x]; s += (p & 0xFF) + ((p >> 8) & 0xFF) + ((p >> 16) & 0xFF); } sig[y] = s; }
        bmp.UnlockBits(data);
        sigs.Add(sig);
        if (dump != "" && (f == 0 || f == frames - 1)) bmp.Save(dump + (f == 0 ? "-first.png" : "-last.png"));
      }
    }
    wheel.Join();
    // Between each pair of frames: the shift (content moving down is positive) that most rows agree on.
    var sb = new System.Text.StringBuilder();
    for (int f = 1; f < sigs.Count; f++) {
      long[] a = sigs[f - 1], b = sigs[f]; int best = 0; double bestCost = double.MaxValue, zero = 0;
      int span = y1 - y0;
      for (int s = -(span - 160); s <= span - 160; s++) {
        double cost = 0; int n = 0;
        for (int y = Math.Max(y0, y0 + s); y < Math.Min(y1, y1 + s); y++) { cost += Math.Abs(b[y] - a[y - s]); n++; }
        cost /= n;
        if (s == 0) zero = cost;
        // A nearer shift wins unless a further one is clearly better.
        if (cost < bestCost * 0.9 || (cost < bestCost && Math.Abs(s) < Math.Abs(best))) { bestCost = cost; best = s; }
      }
      sb.Append(times[f]).Append(' ').Append(best).Append(' ').Append((int)bestCost).Append(' ').Append((int)zero).Append((char)10);
    }
    return sb.ToString();
  }
}
"@
[Cap]::Run([IntPtr]$Hwnd, [IntPtr]$InputHwnd, $Frames, $Notches, $GapMs, $X0, $X1, $Y0, $Y1, $WheelX, $WheelY, $Dump)
