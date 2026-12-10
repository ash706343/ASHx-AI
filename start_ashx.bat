@echo off
title Launching TaskPilot AI System
echo ====================================================
echo        Starting TaskPilot AI (C:\Users\Hp\Desktop\ASHx)
echo ====================================================
echo.

echo [1/3] Starting TaskPilot Backend Engine on port 8000...
start "TaskPilot Backend" cmd /k "cd /d "%~dp0backend" && python -m uvicorn app:app --reload --port 8000"

timeout /t 2 /nobreak >nul

echo [2/3] Starting TaskPilot Frontend on port 5173...
start "TaskPilot Frontend" cmd /k "cd /d "%~dp0frontend" && npm run dev"

timeout /t 3 /nobreak >nul

echo [3/3] Opening TaskPilot in your browser...
start http://localhost:5173

echo.
echo ====================================================
echo  TaskPilot is now active at http://localhost:5173!
echo  (Keep the terminal windows open while using the app)
echo ====================================================
