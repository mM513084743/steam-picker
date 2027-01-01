# Only the Windows x64 assisted installer is supported. Leave the portable
# launcher and electron-builder's actual uninstaller entirely untouched.
!ifndef APP_64
  !error "The protected installer requires an embedded x64 archive."
!endif
!if "${COMPRESSION_METHOD}" != "7z"
  !error "Review staging before changing the archive format."
!endif
!ifdef UNINSTALLER_ICON
  !error "A separate uninstaller icon must be staged with the application."
!endif
!include "nsis\payload.nsh"

# In electron-builder 26.18 the two install macros are defined late, after
# customHeader. Keep the original shell-link logic, then bind our replacements
# where those macros are in scope. Fail compilation if the hook stops running.
Function spSetLinks
  !insertmacro setLinkVars
FunctionEnd
!macroundef setLinkVars
!macro setLinkVars
  Call spSetLinks
  !include "nsis\hooks.nsh"
!macroend

Var spPrevious
Var spMode
Var spWork
Var spInPlace
Var spCreated
Var spSaved
Var spActivated
Var spRegistered
Var spRetries
Var spFrom
Var spTo
!include "nsis\registration.nsh"

# Reject drive roots, aliases through reparse points and truncated paths.
# Use only absolute local paths. Both rename operations must stay on one volume.
Function spValidatePath
  StrCpy $spOk 0
  StrLen $0 "$spDir"
  IntCmp $0 ${SP_MAX_TARGET} 0 0 invalid
  StrCpy $0 "$spDir" 2 1
  StrCmp $0 ":\" 0 invalid
  GetFullPathName $0 "$spDir"
  StrCmp $0 "$spDir" 0 invalid
  StrLen $1 "$spDir"
  IntCmp $1 3 invalid invalid
  loop:
    System::Call 'kernel32::GetFileAttributesW(w r0) i.r1'
    ${If} $1 != -1
      IntOp $1 $1 & 0x410
      StrCmp $1 16 0 invalid
    ${EndIf}
    ${GetParent} "$0" $0
    StrLen $1 $0
    IntCmp $1 3 valid valid loop
  valid:
    StrCpy $spOk 1
  invalid:
FunctionEnd

# Only an empty destination may be used for a fresh install or relocation.
Function spEmptyTarget
  StrCpy $spDir "$INSTDIR"
  StrCpy $spItem "$INSTDIR"
  StrCpy $spUnexpected 1
  StrCpy $spStrict 0
  StrCpy $spOk 1
  Call spInspectDirectory
  ${If} $spUnexpected != 0
    StrCpy $spOk 0
  ${EndIf}
FunctionEnd

Function spDiscardEmptyTarget
  ; Only remove the empty destination we created, never a previous install.
  ${If} $spCreated == 1
    RMDir "$INSTDIR"
  ${EndIf}
FunctionEnd

# Inspect the registered installation twice and again before removal. Keep
# the previous version's optional paths out of staging and recovery cleanup.
!macro spVisitPrevious Action
  StrCpy $spStrict 0
  StrCpy $spPriorVersion "$spWasDisplayVersion"
  Call ${Action}
  StrCpy $spPriorVersion ""
!macroend

Function spPrepare
  StrCpy $spCreated 0
  ClearErrors
  SetOutPath "$PLUGINSDIR"
  IfErrors unsafe
  StrCpy $spDir "$INSTDIR"
  Call spValidatePath
  StrCmp $spOk 1 0 unsafe
  StrCpy $spMode "/currentuser"
  ${If} $installMode == "all"
    StrCpy $spMode "/allusers"
    ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ReadRegStr $1 HKCU "${UNINSTALL_REGISTRY_KEY}" UninstallString
  ${Else}
    ReadRegStr $0 HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
    ReadRegStr $1 HKLM "${UNINSTALL_REGISTRY_KEY}" UninstallString
  ${EndIf}
  StrCmp $0 "" 0 scope
  StrCmp $1 "" 0 scope

  Call spSaveRegistration
  StrCpy $spPrevious $spWasInstallLocation
  StrCpy $0 $spWasUninstallString
  StrCpy $spInPlace 0
  StrCpy $spSaved 0
  StrCpy $spActivated 0
  StrCpy $spRegistered 0
  ${If} $spPrevious == ""
    StrCmp $0 "" 0 unsafe
    StrCmp $spWasDisplayVersion "" 0 unsafe
  ${Else}
    StrCmp $0 '"$spPrevious\${UNINSTALL_FILENAME}" $spMode' 0 unsafe
    StrCmp $spWasDisplayVersion "" unsafe
    StrCmp $spWasDisplayName "" unsafe
    StrCmp $oldDesktopLink $newDesktopLink 0 unsafe
    StrCmp $oldStartMenuLink $newStartMenuLink 0 unsafe
    StrCpy $spDir "$spPrevious"
    Call spValidatePath
    StrCmp $spOk 1 0 unsafe
    IfFileExists "$spPrevious\${APP_EXECUTABLE_FILENAME}" 0 unsafe
    IfFileExists "$spPrevious\${UNINSTALL_FILENAME}" 0 unsafe
    IfFileExists "$spPrevious\resources\app.asar" 0 unsafe
    ${If} $spWasDisplayVersion == "0.6.0"
      StrLen $0 "$spPrevious"
      IntCmp $0 ${SP_MAX_PREVIOUS_060} 0 0 unsafe
    ${EndIf}
    !insertmacro spVisitPrevious spInspect
    StrCmp $spOk 1 0 unsafe
    ${If} $spPrevious == $INSTDIR
      StrCpy $spInPlace 1
    ${Else}
      StrCpy $0 $spPrevious
      StrCpy $1 $INSTDIR
      System::Call 'shlwapi::PathIsPrefixW(w r0, w r1) i.r2'
      StrCmp $2 0 0 unsafe
      System::Call 'shlwapi::PathIsPrefixW(w r1, w r0) i.r2'
      StrCmp $2 0 0 unsafe
    ${EndIf}
  ${EndIf}

  ${If} $spInPlace != 1
    ClearErrors
    StrCpy $0 "$INSTDIR"
    System::Call 'kernel32::GetFileAttributesW(w r0) i.r1'
    ${If} $1 == -1
      CreateDirectory "$INSTDIR"
      IfErrors unsafe
      StrCpy $spCreated 1
    ${EndIf}
    Call spEmptyTarget
    StrCmp $spOk 1 0 unsafe
  ${EndIf}
  # Never adopt a pre-existing workspace, including a saved previous version.
  StrCpy $spWork "$INSTDIR.sp-txn"
  StrCpy $0 $spWork
  System::Call 'kernel32::CreateDirectoryW(w r0, p 0) i.r1'
  StrCmp $1 0 busy
  StrCpy $0 "$spWork\new"
  System::Call 'kernel32::CreateDirectoryW(w r0, p 0) i.r1'
  StrCmp $1 0 0 +3
    RMDir "$spWork"
    Goto unsafe
  Call spSaveLinks
  StrCmp $spOk 1 0 failed
  ClearErrors
  Return

  failed:
    Call spClean
  unsafe:
    Call spDiscardEmptyTarget
    MessageBox MB_OK|MB_ICONSTOP "无法安全安装到这个位置。请检查原安装目录、额外文件和写入权限。已有程序未替换。" /SD IDOK
    SetErrorLevel 2
    Quit
  scope:
    MessageBox MB_OK|MB_ICONSTOP "检测到另一种安装范围的版本。请沿用原来的安装范围，已有程序未替换。" /SD IDOK
    SetErrorLevel 2
    Quit
  busy:
    Call spDiscardEmptyTarget
    MessageBox MB_OK|MB_ICONSTOP "无法创建升级临时目录。请先检查写入权限和上次保留的文件，已有程序未替换。$\r$\n$spWork" /SD IDOK
    SetErrorLevel 2
    Quit
FunctionEnd

# Rename only, with a bounded wait for transient handles. No copying over
# existing paths, delayed deletion or automatic restart.
Function spRename
  StrCpy $spOk 0
  StrCpy $spRetries 0
  retry:
    ClearErrors
    Rename "$spFrom" "$spTo"
    IfErrors locked
    StrCpy $spOk 1
    Return
  locked:
    IntOp $spRetries $spRetries + 1
    IntCmp $spRetries 6 failed
    Sleep 1000
    Goto retry
  failed:
FunctionEnd

# Do not follow a replaced workspace into someone else's directory.
Function spCheckWork
  StrCpy $spOk 0
  StrCpy $0 "$spWork"
  System::Call 'kernel32::GetFileAttributesW(w r0) i.r1'
  IntOp $1 $1 & 0x410
  StrCmp $1 16 0 +2
    StrCpy $spOk 1
FunctionEnd

Function spClean
  Call spCheckWork
  StrCmp $spOk 1 0 done
  StrCpy $spDir "$spWork\new"
  Call spRemovePayload
  Delete "$spWork\desktop.lnk"
  Delete "$spWork\start.lnk"
  RMDir "$spWork"
  done:
  ClearErrors
FunctionEnd

Function spRollback
  SetOutPath "$PLUGINSDIR"
  Call spCheckWork
  StrCmp $spOk 1 0 blocked
  ${If} $spActivated == 1
    StrCpy $spFrom "$INSTDIR"
    StrCpy $spTo "$spWork\new"
    Call spRename
    StrCmp $spOk 1 0 blocked
  ${EndIf}
  ${If} $spSaved == 1
    StrCpy $spFrom "$spWork\old"
    StrCpy $spTo "$spPrevious"
    Call spRename
    StrCmp $spOk 1 0 blocked
  ${EndIf}
  ${If} $spRegistered == 1
    Call spRestoreRegistration
    StrCmp $spOk 1 0 blocked
  ${EndIf}
  Call spClean
  Call spDiscardEmptyTarget
  ${If} $spPrevious == ""
    MessageBox MB_OK|MB_ICONSTOP "安装未完成。请检查磁盘空间和目录权限，核对安装包后重试。" /SD IDOK
  ${Else}
    MessageBox MB_OK|MB_ICONSTOP "升级未完成，原来的程序仍在原位置。请关闭占用文件的程序，检查磁盘空间后重试。" /SD IDOK
  ${EndIf}
  SetErrorLevel 2
  Quit
  blocked:
    # Never run cleanup when a rename or the registry restore failed.
    MessageBox MB_OK|MB_ICONSTOP "安装失败，自动恢复未完成。请保留以下目录，不要启动残缺程序。$\r$\n$INSTDIR$\r$\n$spWork" /SD IDOK
    SetErrorLevel 3
    Quit
FunctionEnd

Function spInstall
  # Use one private sibling on the destination volume. The original is still
  # executable throughout extraction, retries and all pre-commit checks.
  StrCpy $spRetries 0
  extract:
    Call spCheckWork
    StrCmp $spOk 1 0 fail
    ClearErrors
    SetOutPath "$spWork\new"
    IfErrors fail
    Nsis7z::Extract "$PLUGINSDIR\app-64.7z"
    SetOutPath "$PLUGINSDIR"
    StrCpy $spDir "$spWork\new"
    StrCpy $spStrict 1
    Call spInspect
    StrCmp $spOk 1 verified
    StrCmp $spRetries 1 fail
    StrCpy $spRetries 1
    # A missing or corrupt file may be repaired. Do not extract through a
    # junction, an unexpected directory or a path we no longer own.
    StrCpy $spStrict 0
    Call spInspect
    StrCmp $spOk 1 extract fail

  verified:
    Call spCheckWork
    StrCmp $spOk 1 0 fail
    # Files may have been added while we were extracting.
    ${If} $spPrevious != ""
      StrCpy $spDir "$spPrevious"
      !insertmacro spVisitPrevious spInspect
      StrCmp $spOk 1 0 fail
    ${EndIf}
    ${If} $spInPlace == 1
      StrCpy $spFrom "$spPrevious"
      StrCpy $spTo "$spWork\old"
      Call spRename
      StrCmp $spOk 1 0 fail
      StrCpy $spSaved 1
    ${Else}
      ClearErrors
      RMDir "$INSTDIR"
      IfErrors fail
    ${EndIf}
    StrCpy $spFrom "$spWork\new"
    StrCpy $spTo "$INSTDIR"
    Call spRename
    StrCmp $spOk 1 0 fail
    StrCpy $spActivated 1
    ClearErrors
    SetOutPath "$INSTDIR"
    IfErrors fail
    StrCpy $spRegistered 1
    ClearErrors
    Return
  fail:
    Call spRollback
FunctionEnd

# Called after registryAddInstallInfo and both shortcut macros, before the
# finish page or launch. Keep the saved tree until the new entry checks out.
Function spFinish
  ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
  StrCmp $0 "$INSTDIR" 0 fail
  ReadRegStr $0 SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayVersion
  StrCmp $0 "${VERSION}" 0 fail
  ReadRegStr $0 SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString
  StrCmp $0 '"$INSTDIR\${UNINSTALL_FILENAME}" $spMode' 0 fail
  ReadRegStr $0 SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" QuietUninstallString
  StrCmp $0 '"$INSTDIR\${UNINSTALL_FILENAME}" $spMode /S' 0 fail
  ReadRegStr $0 SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayIcon
  StrCmp $0 "$appExe,0" 0 fail
  ${If} $spKeepLinks != "true"
    IfFileExists "$newStartMenuLink" 0 fail
    ${IfNot} ${isNoDesktopShortcut}
      IfFileExists "$newDesktopLink" 0 fail
    ${EndIf}
  ${EndIf}
  # Catch even late file loss after the rename and registration. Nothing
  # from the old installation has been deleted, and the app hasn't started.
  StrCpy $spDir "$INSTDIR"
  StrCpy $spStrict 1
  Call spInspect
  StrCmp $spOk 1 0 fail
  Call spCheckWork
  StrCmp $spOk 1 0 fail
  ${If} $spSaved == 1
    StrCpy $spDir "$spWork\old"
    !insertmacro spVisitPrevious spRemovePayload
  ${ElseIf} $spPrevious != ""
    # Relocation: old install was never touched before this point.
    StrCpy $spDir "$spPrevious"
    !insertmacro spVisitPrevious spRemovePayload
  ${EndIf}
  Call spClean
  IfFileExists "$spWork\*.*" 0 +2
    MessageBox MB_OK|MB_ICONEXCLAMATION "新版已安装，部分临时文件未清理。请检查以下目录，确认没有需要保留的内容。$\r$\n$spWork" /SD IDOK
  ClearErrors
  Return
  fail:
    Call spRollback
FunctionEnd
