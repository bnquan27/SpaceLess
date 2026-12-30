@echo off
setlocal
cd /d "%~dp0.tools\noodle-pr" || exit /b 1
if not exist ".git\HEAD" goto missing_repo
set "NOODLE_TODOS_FILE=%~dp0todos.md"
set "NOODLE_PR_SCRIPT=%~dp0adapters\github-pr.mjs"
set "NOODLE_PR_DIR=%CD%\.git\noodle-prs"
if /i "%~1"=="sync" goto sync
if /i not "%~1"=="start" goto ready
set "DUAL_BRANCH="
for /f %%I in ('git branch --show-current') do set "DUAL_BRANCH=%%I"
if not "%DUAL_BRANCH%"=="main" goto wrong_branch
git diff --quiet HEAD --
if errorlevel 1 goto dirty
echo Starting Noodle in "%CD%"
git fetch origin main || exit /b 1
git merge --ff-only origin/main || exit /b 1
:ready
set "DUAL_CODEX="
for %%I in (codex.exe) do set "DUAL_CODEX=%%~$PATH:I"
if not defined DUAL_CODEX for /f "delims=" %%I in ('powershell.exe -NoProfile -Command "(Get-AppxPackage OpenAI.Codex).InstallLocation"') do set "DUAL_CODEX=%%I\app\resources\codex.exe"
if not exist "%DUAL_CODEX%" set "DUAL_CODEX=%APPDATA%\npm\node_modules\@openai\codex\node_modules\@openai\codex-win32-x64\vendor\x86_64-pc-windows-msvc\bin\codex.exe"
if not exist "%DUAL_CODEX%" goto missing_codex
set "CODEX_HOME=%USERPROFILE%\.codex"
"%DUAL_CODEX%" login status || goto login_error
set "CODEX_HOME=%USERPROFILE%\.codex-noodle-b"
"%DUAL_CODEX%" login status || goto login_error
set "CODEX_HOME=%USERPROFILE%\.codex"
go build -trimpath -o .noodle\dual\codex.exe "%~dp0adapters\dual.go" || exit /b 1
set "NOODLE_HOME=%USERPROFILE%\.local\share\noodle"
set "DUAL_ROOT=%CD%"
set "NOODLE_CODEX=%CD%\.noodle\dual\codex.exe"
set "DUAL_PATH=%ProgramFiles%\Git\bin;%PATH%"
set "PATH=%NOODLE_HOME%;%DUAL_PATH%"
"%~dp0.tools\noodle-src\noodle-pr-core.exe" %*
exit /b %errorlevel%

:sync
node "%NOODLE_PR_SCRIPT%" sync
exit /b %errorlevel%

:missing_repo
echo Missing Git checkout in "%CD%". 1>&2
exit /b 1
:wrong_branch
echo Expected main in "%CD%". Current branch: "%DUAL_BRANCH%". 1>&2
exit /b 1
:dirty
echo Cannot start with uncommitted changes in "%CD%". 1>&2
git status --short
exit /b 1
:missing_codex
echo Codex executable not found in PATH, Windows apps or npm. 1>&2
exit /b 1
:login_error
echo Check Codex login for "%CODEX_HOME%". 1>&2
exit /b 1
