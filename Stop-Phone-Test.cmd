@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
"ai-service\.venv\Scripts\python.exe" -X utf8 "deployment\phone_test.py" stop
set "result=%errorlevel%"
echo.
pause
exit /b %result%
