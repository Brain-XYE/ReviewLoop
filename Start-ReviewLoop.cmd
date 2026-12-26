@echo off
setlocal
cd /d "%~dp0"
node -e "process.exit(Number(process.versions.node.split('.')[0])>=24?0:1)" 2>nul
if errorlevel 1 (
 echo ReviewLoop requires Node.js 24 or later.
 pause
 exit /b 1
)
if not exist node_modules\vite\bin\vite.js (
 call npm.cmd ci --ignore-scripts --no-audit --no-fund
 if errorlevel 1 goto failed
)
if not exist dist\index.html goto build
if exist .runtime\local.js goto start
:build
call npm.cmd run build
if errorlevel 1 goto failed
:start
node server\start.mjs %*
if errorlevel 1 goto failed
exit /b 0
:failed
echo ReviewLoop failed to start. Check the message above.
pause
exit /b 1
