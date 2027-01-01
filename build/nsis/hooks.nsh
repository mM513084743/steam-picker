# Expanded at the start of installSection.nsh, after electron-builder has
# defined the install helpers but before its first uninstallOldVersion call.
!define SP_PROTECTED_INSTALL
!macroundef uninstallOldVersion
!macro uninstallOldVersion Root
  !if "${Root}" == "SHELL_CONTEXT"
    StrCpy $spKeepLinks $keepShortcuts
    Call spPrepare
  !endif
  # Mark the vendor function as referenced for makensis -WX, but never
  # execute it, even if an old registry entry appears during installation.
  GetFunctionAddress $R0 uninstallOldVersion
  StrCpy $R0 0
  ClearErrors
!macroend

!macroundef installApplicationFiles
!macro installApplicationFiles
  !ifdef COMPRESS
    SetCompress off
  !endif
  ClearErrors
  SetOverwrite try
  !insertmacro x64_app_files
  SetOverwrite on
  IfErrors 0 +2
    Call spRollback
  !ifdef COMPRESS
    SetCompress "${COMPRESS}"
  !endif
  Call spCheckWork
  StrCmp $spOk 1 +2
    Call spRollback
  ClearErrors
  SetOutPath "$spWork\new"
  IfErrors 0 +2
    Call spRollback
  SetOverwrite try
  File "/oname=${UNINSTALL_FILENAME}" "${UNINSTALLER_OUT_FILE}"
  SetOverwrite on
  IfErrors 0 +2
    Call spRollback
  Call spInstall
  # Only the verified staged package can reach the registry and link macros.
!macroend
