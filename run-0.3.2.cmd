@echo off
REM Launch the packaged Steam Picker 0.3.2 (directory build under release-0.3.2).
REM Usage:  run-0.3.2.cmd                 normal launch
REM         run-0.3.2.cmd --no-sandbox    launch with the Chromium sandbox disabled
REM NOTE: this .cmd avoids the Windows SmartScreen prompt that appears when you
REM       double-click the unsigned .exe directly for the first time.
REM NOTE: dev build and packaged build share %APPDATA%\steam-picker and use a
REM       single-instance lock. If another copy is already running, the new
REM       window closes immediately -- close the other one first.
REM This file intentionally contains no non-ASCII characters, and the exe is
REM resolved by wildcard, so it is safe under any console code page.
setlocal
cd /d "%~dp0"

set "APP_DIR=%~dp0release-0.3.2\win-unpacked"
if not exist "%APP_DIR%" (
  echo [ERROR] Not found: %APP_DIR%
  echo         Package it first -- see HANDOFF.md section 0.3
  pause
  exit /b 1
)

set "EXE="
for %%f in ("%APP_DIR%\*.exe") do set "EXE=%%~f"
if not defined EXE (
  echo [ERROR] No .exe found in %APP_DIR%
  pause
  exit /b 1
)

echo [INFO] Launching: %EXE%
start "" "%EXE%" %*
endlocal
