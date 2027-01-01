# Only the build process runs Node. The installer carries a fixed list of
# paths and SHA-256 hashes, including the actual generated uninstaller.
!tempfile SP_MANIFEST
!system 'node "${PROJECT_DIR}\scripts\installer-manifest.mjs" "${APP_64}" "${UNINSTALLER_OUT_FILE}" "${SP_MANIFEST}"' = 0
!include "${SP_MANIFEST}"
!delfile "${SP_MANIFEST}"
!undef SP_MANIFEST

Var spDir
Var spItem
Var spDigest
Var spStrict
Var spCheckHash
Var spPriorVersion
Var spOk
Var spUnexpected

# Walk only directories from our build, parents first. Count every entry, so
# unknown files (even hidden ones) cannot be mistaken for disposable app data.
Function spInspectDirectory
  StrCmp $spOk 1 0 done
  StrCpy $0 $spItem
  System::Call 'kernel32::GetFileAttributesW(w r0) i.r0'
  ${If} $0 == -1
    ${If} $spStrict == 1
    ${OrIf} $spItem == $spDir
      StrCpy $spOk 0
    ${EndIf}
    Return
  ${EndIf}
  IntOp $0 $0 & 0x410 ; directory, not a junction or other reparse point
  ${If} $0 != 16
    StrCpy $spOk 0
    Return
  ${EndIf}
  IntOp $spUnexpected $spUnexpected - 1
  ClearErrors
  FindFirst $1 $2 "$spItem\*"
  IfErrors failed
  loop:
    StrCmp $2 "" end
    StrCmp $2 "." next
    StrCmp $2 ".." next
    IntOp $spUnexpected $spUnexpected + 1
    next:
    FindNext $1 $2
    IfErrors end loop
  end:
    FindClose $1
    Return
  failed:
    StrCpy $spOk 0
  done:
FunctionEnd

Function spInspectFile
  StrCmp $spOk 1 0 done
  StrCpy $0 $spItem
  System::Call 'kernel32::GetFileAttributesW(w r0) i.r0'
  ${If} $0 == -1
    ${If} $spStrict == 1
      StrCpy $spOk 0
    ${EndIf}
    Return
  ${EndIf}
  IntOp $0 $0 & 0x410
  ${If} $0 != 0
    StrCpy $spOk 0
    Return
  ${EndIf}
  IntOp $spUnexpected $spUnexpected - 1
  ${If} $spCheckHash == 1
    ${StdUtils.HashFile} $0 "SHA2-256" "$spItem"
    ${If} $0 != $spDigest
      StrCpy $spOk 0
    ${EndIf}
  ${EndIf}
  done:
FunctionEnd

!macro spInspectDirEntry Name
  StrCpy $spItem "$spDir\${Name}"
  Call spInspectDirectory
!macroend
!macro spInspectFileEntry Name Hash
  StrCpy $spItem "$spDir\${Name}"
  StrCpy $spDigest "${Hash}"
  Call spInspectFile
!macroend

Function spInspect
  StrCpy $spOk 1
  StrCpy $spCheckHash $spStrict
  StrCpy $spUnexpected 1 ; root
  StrCpy $spItem $spDir
  Call spInspectDirectory
  !insertmacro spDirectories spInspectDirEntry
  !insertmacro spPayload spInspectFileEntry
  ${If} $spStrict != 1
    !insertmacro spLegacy spInspectFileEntry
    ${If} $spPriorVersion == "0.6.0"
      # Optional in a local v0.6.0, but never accept altered CI files.
      !insertmacro spOld060Directories spInspectDirEntry
      StrCpy $spCheckHash 1
      !insertmacro spOld060Files spInspectFileEntry
    ${EndIf}
  ${EndIf}
  ${If} $spUnexpected != 0
    StrCpy $spOk 0
  ${EndIf}
FunctionEnd

!macro spDeleteFile Name Hash
  Delete "$spDir\${Name}"
!macroend
!macro spDeleteDirectory Name
  RMDir "$spDir\${Name}"
!macroend

# No recursive removal. Never descend into an unrecognized installation.
Function spRemovePayload
  StrCpy $spStrict 0
  Call spInspect
  ${If} $spOk == 1
    !insertmacro spPayload spDeleteFile
    !insertmacro spLegacy spDeleteFile
    ${If} $spPriorVersion == "0.6.0"
      !insertmacro spOld060Files spDeleteFile
      !insertmacro spOld060Reverse spDeleteDirectory
    ${EndIf}
    !insertmacro spReverseDirectories spDeleteDirectory
    RMDir "$spDir"
  ${EndIf}
FunctionEnd
