# electron-builder 26 emits the directory page before this hook. Keep that page,
# then use its built-in --keep-shortcuts path on manual same-directory upgrades
# too. It checks the previous KeepShortcuts flag and the destination EXE.
!macro customPageAfterChangeDir
  !ifdef allowToChangeInstallationDirectory
    !undef allowToChangeInstallationDirectory
  !endif
!macroend

# The 7z fallback can ignore failed writes. Check critical runtime files after
# installing the uninstaller, so even a failed setup can still be removed.
!macro customInstall
  Var /GLOBAL pickerRetried
  StrCpy $pickerRetried 0
  pickerVerify:
  ${IfNot} ${FileExists} "$appExe"
  ${OrIfNot} ${FileExists} "$INSTDIR\d3dcompiler_47.dll"
  ${OrIfNot} ${FileExists} "$INSTDIR\vulkan-1.dll"
  ${OrIfNot} ${FileExists} "$INSTDIR\resources\app.asar"
  ${OrIfNot} ${FileExists} "$INSTDIR\resources\app.asar.unpacked\node_modules\better-sqlite3\prebuilds\win32-x64.node"
    ${If} $pickerRetried == 0
    ${AndIf} ${FileExists} "$PLUGINSDIR\app-64.7z"
      StrCpy $pickerRetried 1
      SetOutPath "$INSTDIR"
      Nsis7z::Extract "$PLUGINSDIR\app-64.7z"
      Goto pickerVerify
    ${EndIf}
    MessageBox MB_OK|MB_ICONSTOP "$(decompressionFailed)" /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
!macroend
