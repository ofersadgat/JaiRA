# The Windows taskbar's strip photographed, and what it says of JaiRA's buttons: one line each, the
# button's name, then its badge's words (the overlay's description, which Windows gives as help text).
#   powershell -File taskbar.ps1 <picture.png>
param([string]$out)
Add-Type -AssemblyName System.Drawing, UIAutomationClient, UIAutomationTypes
Add-Type @"
using System; using System.Runtime.InteropServices;
public class T { public struct R { public int L,T,Rr,B; } [DllImport("user32.dll")] public static extern IntPtr FindWindow(string c, string n); [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r); [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr c); }
"@
[void][T]::SetProcessDpiAwarenessContext([IntPtr](-4))
$h = [T]::FindWindow("Shell_TrayWnd", $null); $r = New-Object T+R; [void][T]::GetWindowRect($h, [ref]$r)
$b = New-Object Drawing.Bitmap ($r.Rr - $r.L), ($r.B - $r.T); $g = [Drawing.Graphics]::FromImage($b); $g.CopyFromScreen($r.L, $r.T, 0, 0, $b.Size); $b.Save($out)
$root = [Windows.Automation.AutomationElement]::FromHandle($h)
$all = $root.FindAll([Windows.Automation.TreeScope]::Descendants, (New-Object Windows.Automation.PropertyCondition ([Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::Button)))
foreach ($e in $all) { $c = $e.Current; if ($c.Name -match "JaiRA|Electron") { "$($c.Name) | $($c.HelpText)" } }
