# What JaiRA for Windows' installer and uninstaller do beyond copying files (decision 0034 §2–§3),
# run by installer.nsi from its temporary folder:
#
#   stop          stop this install's engine (`jaira server stop`, which drains its runs) when it is the
#                 one running, then end whatever still runs from the install folder
#   fonts-add     register the app's faces for this user, where they are installed (DirectWrite's system
#                 collection reads the per-user list; React Native for Windows draws from nothing else)
#   fonts-remove  unregister them
#   shim-install  point the `jaira` command at this install when there is none, or it points at an install
#                 that is gone
#   shim-remove   remove the `jaira` command when it points at this install
#   app-id        give every shortcut to this install's JaiRA.exe (the Start menu's, the desktop's, the
#                 taskbar's pins) the app's AppUserModelID, which its window carries (`AppIdentity` in
#                 JaiRA.cpp): a pin without it is a taskbar button of its own beside the window's
param(
  [Parameter(Mandatory = $true)][ValidateSet("stop", "fonts-add", "fonts-remove", "shim-install", "shim-remove", "app-id")][string]$Action,
  [Parameter(Mandatory = $true)][string]$InstallDir
)
$ErrorActionPreference = "Continue"
$InstallDir = $InstallDir.TrimEnd("\")
$fontsKey = "HKCU:\Software\Microsoft\Windows NT\CurrentVersion\Fonts"
$shim = Join-Path $env:LOCALAPPDATA "Microsoft\WindowsApps\jaira.cmd"
$jaira = Join-Path $InstallDir "engine\jaira.cmd"

function Under([string]$path) {
  return $path -ne $null -and $path.StartsWith("$InstallDir\", [StringComparison]::OrdinalIgnoreCase)
}

Add-Type -Namespace JairaSetup -Name Native -MemberDefinition @'
[DllImport("gdi32.dll", CharSet = CharSet.Unicode)] public static extern int AddFontResourceW(string file);
[DllImport("gdi32.dll", CharSet = CharSet.Unicode)] public static extern bool RemoveFontResourceW(string file);
[DllImport("user32.dll")] public static extern IntPtr SendMessageTimeoutW(IntPtr hwnd, uint msg, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
'@

function Announce-Fonts {
  $result = [IntPtr]::Zero
  [JairaSetup.Native]::SendMessageTimeoutW([IntPtr]0xffff, 0x1D, [IntPtr]::Zero, [IntPtr]::Zero, 2, 2000, [ref]$result) | Out-Null
}

switch ($Action) {
  "stop" {
    # The engine is this install's when its Node runs from here: stopped through its own command, so it
    # drains its runs, which resume at its next start.
    $engine = Get-Process node -ErrorAction SilentlyContinue | Where-Object { Under $_.Path }
    if ($engine -and (Test-Path $jaira)) {
      & cmd.exe /d /s /c "`"`"$jaira`" server stop`"" | Out-Null
    }
    # The window, closing itself for an update, may still be on its way out.
    $deadline = (Get-Date).AddSeconds(20)
    while ((Get-Date) -lt $deadline) {
      $left = Get-Process | Where-Object { Under $_.Path }
      if (-not $left) { break }
      Start-Sleep -Milliseconds 300
    }
    Get-Process | Where-Object { Under $_.Path } | Stop-Process -Force -ErrorAction SilentlyContinue
  }
  "fonts-add" {
    $fonts = Join-Path $InstallDir "Fonts"
    foreach ($font in Get-ChildItem $fonts -Filter *.ttf) {
      New-ItemProperty -Path $fontsKey -Name "JaiRA $($font.BaseName) (TrueType)" -Value $font.FullName -PropertyType String -Force | Out-Null
      [JairaSetup.Native]::AddFontResourceW($font.FullName) | Out-Null
    }
    Announce-Fonts
  }
  "fonts-remove" {
    $key = Get-Item $fontsKey -ErrorAction SilentlyContinue
    if ($key) {
      foreach ($name in $key.Property) {
        $value = (Get-ItemProperty $fontsKey).$name
        if ($name -like "JaiRA * (TrueType)" -and (Under $value)) {
          [JairaSetup.Native]::RemoveFontResourceW($value) | Out-Null
          Remove-ItemProperty -Path $fontsKey -Name $name
        }
      }
    }
    Announce-Fonts
  }
  "shim-install" {
    $write = $true
    if (Test-Path $shim) {
      $text = Get-Content $shim -Raw
      # The quoted command it forwards to: kept while that install is still there.
      if ($text -match '"([^"]+\.cmd)"' -and (Test-Path $Matches[1])) { $write = $false }
    }
    if ($write) {
      New-Item -ItemType Directory -Force (Split-Path $shim) | Out-Null
      Set-Content -Path $shim -Encoding ASCII -Value "@echo off`r`nrem Installed by JaiRA for Windows: the jaira command.`r`n`"$jaira`" %*"
    }
  }
  "shim-remove" {
    if ((Test-Path $shim) -and (Get-Content $shim -Raw).Contains($jaira)) { Remove-Item $shim -Force }
  }
  "app-id" {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
namespace JairaSetup {
  [ComImport, Guid("00021401-0000-0000-C000-000000000046")] class ShellLink {}
  [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("0000010b-0000-0000-C000-000000000046")]
  interface IPersistFile {
    void GetClassID(out Guid id);
    [PreserveSig] int IsDirty();
    void Load([MarshalAs(UnmanagedType.LPWStr)] string file, uint mode);
    void Save([MarshalAs(UnmanagedType.LPWStr)] string file, [MarshalAs(UnmanagedType.Bool)] bool remember);
  }
  [StructLayout(LayoutKind.Sequential, Pack = 4)] struct PropertyKey { public Guid Format; public uint Id; }
  [StructLayout(LayoutKind.Explicit)] struct PropVariant {
    [FieldOffset(0)] public ushort Type;
    [FieldOffset(8)] public IntPtr Value;
    [FieldOffset(16)] public IntPtr Rest;
  }
  [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]
  interface IPropertyStore {
    uint GetCount();
    void GetAt(uint index, out PropertyKey key);
    void GetValue(ref PropertyKey key, out PropVariant value);
    void SetValue(ref PropertyKey key, ref PropVariant value);
    void Commit();
  }
  public static class Shortcut {
    // System.AppUserModel.ID
    static PropertyKey AppId() { return new PropertyKey { Format = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), Id = 5 }; }
    [DllImport("ole32.dll")] static extern int PropVariantClear(ref PropVariant value);
    public static string GetAppId(string path) {
      var link = new ShellLink();
      ((IPersistFile)link).Load(path, 0);
      var key = AppId();
      PropVariant value;
      ((IPropertyStore)link).GetValue(ref key, out value);
      string id = value.Type == 31 ? Marshal.PtrToStringUni(value.Value) : null;
      PropVariantClear(ref value);
      return id;
    }
    public static void SetAppId(string path, string id) {
      var link = new ShellLink();
      ((IPersistFile)link).Load(path, 2 /* STGM_READWRITE */);
      var key = AppId();
      var value = new PropVariant { Type = 31 /* VT_LPWSTR */, Value = Marshal.StringToCoTaskMemUni(id) };
      try {
        var store = (IPropertyStore)link;
        store.SetValue(ref key, ref value);
        store.Commit();
      } finally {
        Marshal.FreeCoTaskMem(value.Value);
      }
      ((IPersistFile)link).Save(path, true);
    }
  }
}
'@
    $appId = "com.mistlabs.jaira.windows"
    $exe = Join-Path $InstallDir "JaiRA.exe"
    $shell = New-Object -ComObject WScript.Shell
    $places = @(
      [Environment]::GetFolderPath("Programs"),
      [Environment]::GetFolderPath("Desktop"),
      (Join-Path $env:APPDATA "Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar")
    )
    foreach ($place in $places) {
      if (-not (Test-Path $place)) { continue }
      foreach ($file in Get-ChildItem $place -Filter *.lnk -File) {
        try {
          if (-not [string]::Equals($shell.CreateShortcut($file.FullName).TargetPath, $exe, [StringComparison]::OrdinalIgnoreCase)) { continue }
          if ([JairaSetup.Shortcut]::GetAppId($file.FullName) -ne $appId) { [JairaSetup.Shortcut]::SetAppId($file.FullName, $appId) }
        } catch {
          Write-Output "app-id: $($file.FullName): $($_.Exception.Message)"
        }
      }
    }
  }
}
exit 0
