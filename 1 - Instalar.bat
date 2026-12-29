@echo off
chcp 65001 >nul
title Guild
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0programa\guilda.ps1" instalar
echo.
pause
