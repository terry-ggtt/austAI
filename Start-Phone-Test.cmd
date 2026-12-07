@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
if not exist "ai-service\.venv\Scripts\python.exe" (
  echo Missing ai-service Python environment. Please restore it first.
  pause
  exit /b 1
)
"ai-service\.venv\Scripts\python.exe" -X utf8 "deployment\phone_test.py" start %*
set "result=%errorlevel%"
echo.
pause
exit /b %result%
