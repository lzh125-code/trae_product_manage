@echo off
setlocal

set "DEBUG_PORT=9222"
set "PROFILE_DIR=%LOCALAPPDATA%\Trae\TeamsChromeProfile"
set "TEAMS_URL=https://teams.microsoft.com/"
set "CHROME_EXE="

if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
  set "CHROME_EXE=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
)
if not defined CHROME_EXE if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" (
  set "CHROME_EXE=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
)
if not defined CHROME_EXE if exist "%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe" (
  set "CHROME_EXE=%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
)

if not defined CHROME_EXE (
  echo Chrome was not found in the standard installation directories.
  echo Please update CHROME_EXE in this batch file and try again.
  pause
  exit /b 1
)

if not exist "%PROFILE_DIR%" mkdir "%PROFILE_DIR%"

start "Teams Debug Chrome" "%CHROME_EXE%" ^
  --remote-debugging-port=%DEBUG_PORT% ^
  --remote-debugging-address=127.0.0.1 ^
  --remote-allow-origins=* ^
  --user-data-dir="%PROFILE_DIR%" ^
  --new-window "%TEAMS_URL%"

exit /b 0
