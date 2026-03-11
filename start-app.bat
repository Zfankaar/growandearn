@echo off
setlocal
echo ========================================
echo GROW & EARN - CLEAN STARTUP
echo ========================================

:: 1. Try to kill any process on port 3000
echo Checking for ghost processes on port 3000...
for /f "tokens=5" %%a in ('netstat -aon ^| findstr :3000') do (
    if NOT "%%a"=="0" (
        echo Killing process ID: %%a
        taskkill /F /PID %%a >nul 2>&1
    )
)

:: 2. Install dependencies just in case
echo Verifying dependencies...
call npm install --quiet

:: 3. Start the server
echo Starting Server version 2.0.2-final...
start "Grow & Earn Server" cmd /k "node server.js"

:: 4. Wait for server
echo Waiting for initialization...
timeout /t 5 /nobreak > nul

:: 5. Launch Browser
echo Opening App...
start http://localhost:3000/auth.html

echo ========================================
echo SERVER SHOULD BE RUNNING NOW!
echo Check the new black window for "SERVER VERSION: 2.0.2-final"
echo ========================================
pause
