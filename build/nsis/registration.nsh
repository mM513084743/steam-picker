# Only snapshot values that registryAddInstallInfo in app-builder-lib writes.
# Preserve both the old value and absence. Unknown values are never removed.
!macro spRegistryFields Action
  !insertmacro ${Action} Str "${INSTALL_REGISTRY_KEY}" InstallLocation
  !insertmacro ${Action} Str "${INSTALL_REGISTRY_KEY}" KeepShortcuts
  !insertmacro ${Action} Str "${INSTALL_REGISTRY_KEY}" ShortcutName
  !ifdef MENU_FILENAME
    !insertmacro ${Action} Str "${INSTALL_REGISTRY_KEY}" MenuDirectory
  !endif
  !insertmacro ${Action} Str "${UNINSTALL_REGISTRY_KEY}" DisplayName
  !insertmacro ${Action} Str "${UNINSTALL_REGISTRY_KEY}" UninstallString
  !insertmacro ${Action} Str "${UNINSTALL_REGISTRY_KEY}" QuietUninstallString
  !insertmacro ${Action} Str "${UNINSTALL_REGISTRY_KEY}" DisplayVersion
  !insertmacro ${Action} Str "${UNINSTALL_REGISTRY_KEY}" DisplayIcon
  !ifdef COMPANY_NAME
    !insertmacro ${Action} Str "${UNINSTALL_REGISTRY_KEY}" Publisher
  !endif
  !ifdef APP_DESCRIPTION
    !insertmacro ${Action} Str "${UNINSTALL_REGISTRY_KEY}" Comments
  !endif
  !ifdef UNINSTALL_URL_HELP
    !insertmacro ${Action} Str "${UNINSTALL_REGISTRY_KEY}" HelpLink
  !endif
  !ifdef UNINSTALL_URL_INFO_ABOUT
    !insertmacro ${Action} Str "${UNINSTALL_REGISTRY_KEY}" URLInfoAbout
  !endif
  !ifdef UNINSTALL_URL_UPDATE_INFO
    !insertmacro ${Action} Str "${UNINSTALL_REGISTRY_KEY}" URLUpdateInfo
  !endif
  !ifdef UNINSTALL_URL_README
    !insertmacro ${Action} Str "${UNINSTALL_REGISTRY_KEY}" Readme
  !endif
  !insertmacro ${Action} DWORD "${UNINSTALL_REGISTRY_KEY}" NoModify
  !insertmacro ${Action} DWORD "${UNINSTALL_REGISTRY_KEY}" NoRepair
  !insertmacro ${Action} DWORD "${UNINSTALL_REGISTRY_KEY}" EstimatedSize
!macroend

!macro spSaveValue Type Key Name
  Var /GLOBAL spWas${Name}
  Var /GLOBAL spHad${Name}
  ClearErrors
  ReadReg${Type} $spWas${Name} SHELL_CONTEXT "${Key}" "${Name}"
  StrCpy $spHad${Name} 1
  IfErrors 0 +2
    StrCpy $spHad${Name} 0
!macroend
Function spSaveRegistration
  !insertmacro spRegistryFields spSaveValue
  ClearErrors
FunctionEnd

!macro spRestoreValue Type Key Name
  ClearErrors
  ReadReg${Type} $0 SHELL_CONTEXT "${Key}" "${Name}"
  ${If} $spHad${Name} == 1
    ${If} ${Errors}
    ${OrIf} $0 S!= $spWas${Name}
      ClearErrors
      WriteReg${Type} SHELL_CONTEXT "${Key}" "${Name}" $spWas${Name}
      IfErrors 0 +2
        StrCpy $spOk 0
    ${EndIf}
  ${ElseIfNot} ${Errors}
    DeleteRegValue SHELL_CONTEXT "${Key}" "${Name}"
    IfErrors 0 +2
      StrCpy $spOk 0
  ${EndIf}
!macroend

# Save only links the template can change. In-place upgrades that preserve
# shortcuts must never recreate a link the user removed.
Var spKeepLinks
!macro spSaveLink Path Name
  StrCpy $0 "${Path}"
  System::Call 'kernel32::GetFileAttributesW(w r0) i.r1'
  ${If} $1 != -1
    IntOp $1 $1 & 0x410
    StrCmp $1 0 0 failed
    StrCpy $1 "$spWork\${Name}.lnk"
    System::Call 'kernel32::CopyFileW(w r0, w r1, i 1) i.r2'
    StrCmp $2 0 failed
  ${EndIf}
!macroend
Function spSaveLinks
  StrCpy $spOk 1
  StrCmp $spKeepLinks "true" done
  !insertmacro spSaveLink "$newStartMenuLink" start
  ${IfNot} ${isNoDesktopShortcut}
    !insertmacro spSaveLink "$newDesktopLink" desktop
  ${EndIf}
  Return
  failed:
    StrCpy $spOk 0
  done:
FunctionEnd

!macro spRestoreLink Path Name
  ${If} ${FileExists} "$spWork\${Name}.lnk"
    StrCpy $0 "$spWork\${Name}.lnk"
    StrCpy $1 "${Path}"
    System::Call 'kernel32::CopyFileW(w r0, w r1, i 0) i.r2'
    ${If} $2 == 0
      StrCpy $spOk 0
    ${EndIf}
  ${ElseIf} ${FileExists} "${Path}"
    ClearErrors
    Delete "${Path}"
    IfErrors 0 +2
      StrCpy $spOk 0
  ${EndIf}
!macroend
Function spRestoreRegistration
  StrCpy $spOk 1
  !insertmacro spRegistryFields spRestoreValue
  ${If} $spPrevious == ""
    DeleteRegKey /ifempty SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}"
    DeleteRegKey /ifempty SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}"
  ${EndIf}
  ${If} $spKeepLinks != "true"
    !insertmacro spRestoreLink "$newStartMenuLink" start
    ${IfNot} ${isNoDesktopShortcut}
      !insertmacro spRestoreLink "$newDesktopLink" desktop
    ${EndIf}
  ${EndIf}
  ClearErrors
FunctionEnd
