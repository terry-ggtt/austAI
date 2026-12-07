@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"
if not exist "ai-service\.venv\Scripts\python.exe" (
  echo Missing ai-service Python environment. Please restore it first.
  pause
  exit /b 1
)

rem Usage: Start-Hotspot-Test.cmd [--host IP] [--port PORT]
rem Without --host this launcher reuses the hotspot address of this computer,
rem so the script keeps working after the network or hotspot address changes.
echo %* | findstr /i /c:"--host" >nul
if not errorlevel 1 goto :have_host

set "HOST="
set "BEST=0"
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /i "IPv4"') do (
  for /f "tokens=1" %%b in ("%%a") do call :consider "%%b"
)
if not defined HOST goto :no_host
echo Hotspot address: %HOST%
set "HOSTARG=--host %HOST%"
goto :firewall

:have_host
set "HOSTARG="
goto :firewall

:no_host
echo No private IPv4 address found on this computer.
echo Connect this computer to the hotspot first, or pass the address explicitly:
echo   Start-Hotspot-Test.cmd --host 192.168.43.130
pause
exit /b 1

:firewall
netsh advfirewall firewall show rule name="AUST AI Hotspot 8787" >nul 2>&1
if errorlevel 1 (
  echo Firewall rule "AUST AI Hotspot 8787" is missing.
  echo Run Enable-Hotspot-Access.cmd as administrator before testing from the phone.
) else (
  echo Firewall rule "AUST AI Hotspot 8787" is present.
)

"ai-service\.venv\Scripts\python.exe" -X utf8 "deployment\hotspot_test.py" %HOSTARG% %*
set "result=%errorlevel%"
echo.
pause
exit /b %result%

rem Rank private IPv4 addresses so the hotspot address wins over VPN, WSL,
rem virtual machine and USB sharing adapters. Higher score replaces current.
:consider
if "%~1"=="" exit /b
set "IP=%~1"
set "SCORE=0"
for /f "tokens=1,2,3 delims=." %%x in ("%~1") do (
  if "%%x.%%y"=="192.168" set "SCORE=3"
  if "%%x.%%y.%%z"=="192.168.42" set "SCORE=4"
  if "%%x.%%y.%%z"=="192.168.43" set "SCORE=5"
  if "%%x.%%y.%%z"=="192.168.137" set "SCORE=5"
  if "%%x.%%y.%%z"=="172.20.10" set "SCORE=5"
  if "%%x"=="10" set "SCORE=2"
  if "%%x"=="172" if %%y GEQ 16 if %%y LEQ 31 set "SCORE=2"
)
if %SCORE% GTR %BEST% (
  set "BEST=%SCORE%"
  set "HOST=%IP%"
)
exit /b
