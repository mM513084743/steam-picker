# Keep the directory page and preserve manually removed shortcuts when
# upgrading in place. electron-builder 26 emits the page before this hook.
!macro customPageAfterChangeDir
  !ifdef allowToChangeInstallationDirectory
    !undef allowToChangeInstallationDirectory
  !endif
!macroend

!macro customHeader
  !ifndef BUILD_UNINSTALLER
    !include "nsis\upgrade.nsh"
  !endif
!macroend

!macro customInstall
  !ifndef SP_PROTECTED_INSTALL
    !error "Missing the protected install section. Check the electron-builder template."
  !endif
  Call spFinish
  # Preserve electron-builder's installer cache, but only after commit.
  ${If} $installMode == "all"
    SetShellVarContext current
  ${EndIf}
  !insertmacro copyFile "$EXEPATH" "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  ${If} $installMode == "all"
    SetShellVarContext all
  ${EndIf}
  ClearErrors
!macroend
