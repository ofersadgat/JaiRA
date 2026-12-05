# Grows the machine's paging file before a release build, at once (NtCreatePagingFile, no restart), so MSVC
# can reserve the memory its precompiled headers need. windows-11-arm's image 20261127 (builds on D:) left
# react-native-windows' PCH without it: C3859 "Failed to create virtual memory for PCH" with only two
# compilers at once, where the image of 2026-11-23 (on C:) built with one per core (2026-12-05).
#
# Usage: pwsh pagefile.ps1 [-GiB 32]. A machine where it cannot be grown is reported, and the build goes on.
param([long]$GiB = 32)
$ErrorActionPreference = "Stop"

function Show-Memory($when) {
  $os = Get-CimInstance Win32_OperatingSystem
  $files = (Get-CimInstance Win32_PageFileUsage | ForEach-Object { "$($_.Name) $($_.AllocatedBaseSize) MB" }) -join ", "
  Write-Host ("{0}: memory {1:N1} GB ({2:N1} free), commit limit {3:N1} GB, paging files: {4}" -f $when,
    ($os.TotalVisibleMemorySize / 1MB), ($os.FreePhysicalMemory / 1MB), ($os.TotalVirtualMemorySize / 1MB),
    ($(if ($files) { $files } else { "none" })))
}

Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class JairaPagingFile {
  [StructLayout(LayoutKind.Sequential)]
  struct UnicodeString { public ushort Length; public ushort MaximumLength; public IntPtr Buffer; }
  [DllImport("ntdll.dll")]
  static extern int RtlAdjustPrivilege(int privilege, [MarshalAs(UnmanagedType.U1)] bool enable,
    [MarshalAs(UnmanagedType.U1)] bool currentThread, [MarshalAs(UnmanagedType.U1)] out bool wasEnabled);
  [DllImport("ntdll.dll")]
  static extern int NtCreatePagingFile(ref UnicodeString name, ref long minimum, ref long maximum, uint priority);
  // An NTSTATUS: 0 when the file was made or grown.
  public static int Create(string ntPath, long bytes) {
    bool was;
    int status = RtlAdjustPrivilege(15 /* SeCreatePagefilePrivilege */, true, false, out was);
    if (status != 0) return status;
    var name = new UnicodeString {
      Length = (ushort)(ntPath.Length * 2), MaximumLength = (ushort)(ntPath.Length * 2 + 2),
      Buffer = Marshal.StringToHGlobalUni(ntPath) };
    try { long minimum = bytes, maximum = bytes; return NtCreatePagingFile(ref name, ref minimum, ref maximum, 0); }
    finally { Marshal.FreeHGlobal(name.Buffer); }
  }
}
"@

Show-Memory "before"
# The build's own drive, which has the room; keep 20 GB of it for the build.
$drive = if ($env:GITHUB_WORKSPACE) { Split-Path $env:GITHUB_WORKSPACE -Qualifier } else { $env:SystemDrive }
$free = (Get-PSDrive $drive.TrimEnd(":")).Free
$bytes = [Math]::Min($GiB * 1GB, $free - 20GB)
if ($bytes -lt 4GB) {
  Write-Host "::warning::Only $([Math]::Round($free / 1GB)) GB free on $drive; the paging file is left as it is."
  exit 0
}
$status = [JairaPagingFile]::Create("\??\$drive\pagefile.sys", $bytes)
if ($status -ne 0) {
  Write-Host ("::warning::The paging file on $drive could not be grown (NTSTATUS 0x{0:X8})." -f $status)
} else {
  Write-Host ("A {0:N0} GB paging file on $drive." -f ($bytes / 1GB))
}
Show-Memory "after"
