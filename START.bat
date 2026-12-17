@echo off
rem SignMate: double-click to start. First run needs internet once (npm install); after that it works offline.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get the LTS version from https://nodejs.org and run this again. & pause & exit /b 1)
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=12)||(a===20&&b>=19)?0:1)" || (echo Your Node.js is too old: SignMate needs version 22.12 or newer. Get the LTS version from https://nodejs.org and run this again. & pause & exit /b 1)
if not exist node_modules (
  echo Installing SignMate ^(first run only^)...
  call npm install || (echo Install failed. & pause & exit /b 1)
)
echo Starting SignMate on http://localhost:5180 ...
call npm run dev -- --open
pause
