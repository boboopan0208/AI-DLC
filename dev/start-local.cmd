@echo off
pwsh -NoLogo -File "%~dp0local.ps1" -Action Launch
set "DLC_LAUNCH_RESULT=%ERRORLEVEL%"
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
