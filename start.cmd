@echo off
REM 一键启动：校验 + 构建 + 启动应用。把参数原样透传给 scripts/start.mjs。
REM 例：start.cmd --smoke   /   start.cmd --quick   /   start.cmd --help
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found in PATH. Install Node.js 20+ and retry.
  pause
  exit /b 1
)
node "scripts\start.mjs" %*
set CODE=%ERRORLEVEL%
if not "%CODE%"=="0" (
  echo.
  echo [FAILED] exit code %CODE%
  pause
)
endlocal & exit /b %CODE%
