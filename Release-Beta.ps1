# Run in an interactive PowerShell window. No secrets are accepted as arguments.
param([ValidateSet('check','run','agent','ota','verify')][string]$Step = 'check', [switch]$AppOnly)
$ErrorActionPreference = 'Stop'
$python = Join-Path $PSScriptRoot 'ai-service/.venv/Scripts/python.exe'
if (!(Test-Path -LiteralPath $python)) { $python = 'D:/AustAI/ai-service/.venv/Scripts/python.exe' }
if (!(Test-Path -LiteralPath $python)) { throw 'Install the Agent test environment first.' }
if (!$env:ANDROID_HOME) { $env:ANDROID_HOME = 'D:/Android/Sdk' }
if (!$env:JAVA_HOME) { $env:JAVA_HOME = "$HOME/.jdks/ms-17.0.19" }
$env:PYTHONUTF8 = '1'
$options = @()
if ($AppOnly) { $options += '--app-only' }
& $python -u (Join-Path $PSScriptRoot 'deployment/release_beta.py') $Step @options
if ($LASTEXITCODE) { throw "Beta release step $Step failed. Review the last completed step before resuming." }
