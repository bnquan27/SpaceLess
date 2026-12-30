@echo off
setlocal
set "MOCHI_QA_CONTEXT=1"
set "SPACELESS_DESKTOP_STAGING=1"
start "" /D "%~dp0" "%~dp0target\debug\spaceless.exe"
