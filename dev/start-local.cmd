@echo off
setlocal
set "DLC_ACTION=%~1"
if not defined DLC_ACTION set "DLC_ACTION=Launch"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -File "%~dp0bootstrap-local.ps1" -Action "%DLC_ACTION%"
set "DLC_LAUNCH_RESULT=%ERRORLEVEL%"
if /i not "%DLC_ACTION%"=="Launch" exit /b %DLC_LAUNCH_RESULT%
if "%DLC_LAUNCH_RESULT%"=="2" (
    start "" "http://127.0.0.1:3210/"
    echo AI DLC started, but some model checks need attention. See the results above.
    pause
    exit /b 2
)
if not "%DLC_LAUNCH_RESULT%"=="0" (
    pause
    exit /b %DLC_LAUNCH_RESULT%
)
start "" "http://127.0.0.1:3210/"
exit /b 0
