; JaiRA for Windows' installer (decision 0034 §3): a per-user install of the unpackaged app, with no
; administrator prompt, beside (never over) JaiRA's Electron install. Built by scripts/dist.mjs:
;
;   makensis /DVERSION=<x.y.z…> /DFILEVERSION=<a.b.c.d> /DSTAGE=<the staged app> /DOUTFILE=<setup.exe>\n;            /DTOOLS=<tools.ps1> /DICON=<JaiRA.ico> installer.nsi
;
; `/S` installs silently, which the app's updater uses; `--relaunch` starts the app once installed.
Unicode true
ManifestDPIAware true
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 64

!include "MUI2.nsh"
!include "FileFunc.nsh"

!define PRODUCT "JaiRA for Windows"
!define PUBLISHER "Mist"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\JaiRAForWindows"

Name "${PRODUCT}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\${PRODUCT}"
InstallDirRegKey HKCU "${UNINSTALL_KEY}" "InstallLocation"
BrandingText "${PRODUCT} ${VERSION}"
VIProductVersion "${FILEVERSION}"
VIAddVersionKey "ProductName" "${PRODUCT}"
VIAddVersionKey "CompanyName" "${PUBLISHER}"
VIAddVersionKey "FileDescription" "${PRODUCT} Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "${PUBLISHER}"

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_FINISHPAGE_RUN "$INSTDIR\JaiRA.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Start ${PRODUCT}"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

; tools.ps1, run from the temporary folder with one action.
!macro Tools ACTION
  nsExec::ExecToLog 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\tools.ps1" -Action ${ACTION} -InstallDir "$INSTDIR"'
  Pop $0
!macroend

Section "Install"
  InitPluginsDir
  File "/oname=$PLUGINSDIR\tools.ps1" "${TOOLS}"
  DetailPrint "Stopping ${PRODUCT} and its engine"
  !insertmacro Tools stop
  !insertmacro Tools fonts-remove
  ; The previous version's files, all of them: what this one no longer ships must not linger.
  RMDir /r "$INSTDIR"
  SetOutPath "$INSTDIR"
  File /r "${STAGE}\*.*"
  File "/oname=$INSTDIR\uninstall-tools.ps1" "${TOOLS}"
  DetailPrint "Registering the app's fonts"
  !insertmacro Tools fonts-add
  !insertmacro Tools shim-install

  CreateShortcut "$SMPROGRAMS\${PRODUCT}.lnk" "$INSTDIR\JaiRA.exe" "" "$INSTDIR\JaiRA.exe" 0
  ; The window's taskbar id on that shortcut and on any pin of this install's JaiRA.exe (an earlier
  ; version's window had none): without it the window is a taskbar button apart from its pin.
  !insertmacro Tools app-id
  WriteUninstaller "$INSTDIR\Uninstall ${PRODUCT}.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${PRODUCT}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\JaiRA.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall ${PRODUCT}.exe"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall ${PRODUCT}.exe" /S'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $1 $2 $3
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "EstimatedSize" $1

  ; The updater's restart: the app again, now updated.
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "--relaunch" $R1
  IfErrors +2 0
  Exec '"$INSTDIR\JaiRA.exe"'
SectionEnd

Section "Uninstall"
  InitPluginsDir
  CopyFiles /SILENT "$INSTDIR\uninstall-tools.ps1" "$PLUGINSDIR\tools.ps1"
  !insertmacro Tools stop
  !insertmacro Tools fonts-remove
  !insertmacro Tools shim-remove
  Delete "$SMPROGRAMS\${PRODUCT}.lnk"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  RMDir /r "$INSTDIR"
SectionEnd
