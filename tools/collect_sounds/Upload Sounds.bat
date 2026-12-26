@echo off
title Upload Sounds
if not exist "%~dp0program\python.exe" (
    echo Unzip the whole folder first, then start this file from there.
    pause
    exit /b 1
)
"%~dp0program\python.exe" -m publish --folder "%~dp0Collected Sounds" %*
