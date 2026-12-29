@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 24.12 or newer is required. & pause & exit /b 1)
node launcher.ts
if errorlevel 1 pause
