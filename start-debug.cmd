@echo off
REM 排查用启动：带 Chromium 日志运行，且无论成功失败都保留窗口，方便看到崩溃原因。
REM 日志同时写入 logs\start-last.log（可把该文件发给别人排查）。
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found in PATH. Install Node.js 20+ and retry.
  pause
  exit /b 1
)
node "scripts\start.mjs" --quick --verbose %*
set CODE=%ERRORLEVEL%
echo.
echo [exit code %CODE%]  log: logs\start-last.log
pause
endlocal & exit /b %CODE%
