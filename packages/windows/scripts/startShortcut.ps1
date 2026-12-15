# A Start menu shortcut with an AppUserModelID, written by scripts/dev.mjs (`startShortcut`): a checkout's
# build command, which "Pin to taskbar" on its window pins, since the window carries the same id
# (`AppIdFor` in windows/JaiRA/JaiRA.cpp). WScript.Shell writes the shortcut; the id, which it cannot
# write, goes on through the shortcut's property store (as installer/tools.ps1 `app-id` does).
param(
  [Parameter(Mandatory = $true)][string]$Link,
  [Parameter(Mandatory = $true)][string]$Target,
  [string]$Arguments = "",
  [string]$WorkingDirectory = "",
  [string]$Icon = "",
  [string]$Description = "",
  [Parameter(Mandatory = $true)][string]$AppId
)
$ErrorActionPreference = "Stop"
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
namespace JairaDev {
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
    public static void SetAppId(string path, string id) {
      var link = new ShellLink();
      ((IPersistFile)link).Load(path, 2 /* STGM_READWRITE */);
      // System.AppUserModel.ID
      var key = new PropertyKey { Format = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), Id = 5 };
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
New-Item -ItemType Directory -Force (Split-Path $Link) | Out-Null
$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($Link)
$shortcut.TargetPath = $Target
$shortcut.Arguments = $Arguments
$shortcut.WorkingDirectory = $WorkingDirectory
if ($Icon -ne "") { $shortcut.IconLocation = $Icon }
$shortcut.Description = $Description
$shortcut.Save()
[JairaDev.Shortcut]::SetAppId($Link, $AppId)
