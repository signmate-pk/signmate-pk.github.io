@echo off
rem SignBridge for the exhibition: runs the finished (built) app instead of the developer server.
rem It starts faster, never reloads itself mid-demo, and works fully offline.
rem   START-EXHIBITION.bat          use the existing build in dist\ (build it first if missing)
rem   START-EXHIBITION.bat rebuild  build again first (after changing the code)
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get the LTS version from https://nodejs.org and run this again. & pause & exit /b 1)
if not exist node_modules (
  echo Installing SignBridge ^(first run only, needs internet once^)...
  call npm install || (echo Install failed. & pause & exit /b 1)
)
if /i "%~1"=="rebuild" goto build
if exist dist\index.html goto serve
:build
echo Building SignBridge...
call npm run build || (
  if exist dist\index.html (
    echo Build failed: starting the previous build instead.
  ) else (
    echo Build failed and there is no previous build. Use START.bat instead.
    pause
    exit /b 1
  )
)
:serve
echo.
echo SignBridge is running at http://localhost:5180
echo Open it in Chrome or Edge and click Allow for the camera. Keep this window open.
echo Kiosk mode: Ctrl + Shift + K.
echo.
call npm run preview -- --port 5180 --open
pause
