@echo off
setlocal
pushd "%~dp0"
echo Qingtu - DeepSeek Flash live A/B. Billable API calls. Synthetic data only.
".venv\Scripts\python.exe" -B benchmark_qingtu_live.py --live
if errorlevel 1 (echo Incomplete. See error and report above.) else (echo Test complete.)
popd
pause
