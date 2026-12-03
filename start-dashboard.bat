@echo off
chcp 65001 >nul
cd /d "%~dp0dashboard"
echo Starting Minecraft Web Dashboard...
echo Open http://localhost:3000 in your browser.
node server.js
pause
