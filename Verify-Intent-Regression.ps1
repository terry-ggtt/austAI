# Run the related checks together against synthetic fixtures and disposable PostgreSQL.
$ErrorActionPreference = 'Stop'

Push-Location (Join-Path $PSScriptRoot 'ai-service')
try {
    Write-Output 'Agent offline regression'
    & ./.venv/Scripts/python.exe -m pytest -m "not live_java and not live_llm"
    if ($LASTEXITCODE) { throw "Agent regression exit code $LASTEXITCODE" }
} finally {
    Pop-Location
}

Push-Location (Join-Path $PSScriptRoot 'backend-java/backend-java')
$previousPython = $env:AUST_SPRINT_AGENT_PYTHON
try {
    Write-Output 'Java and PostgreSQL integration'
    $env:AUST_SPRINT_AGENT_PYTHON = Join-Path $PSScriptRoot 'ai-service/.venv/Scripts/python.exe'
    & .\mvnw.cmd verify
    if ($LASTEXITCODE) { throw "Java verification exit code $LASTEXITCODE" }
} finally {
    $env:AUST_SPRINT_AGENT_PYTHON = $previousPython
    Pop-Location
}

Write-Output 'Gateway policy regression'
& (Join-Path $PSScriptRoot 'ai-service/.venv/Scripts/python.exe') -m pytest (Join-Path $PSScriptRoot 'deployment/test_hotspot_test.py')
if ($LASTEXITCODE) { throw "Gateway regression exit code $LASTEXITCODE" }

Push-Location (Join-Path $PSScriptRoot 'android-app')
try {
    Write-Output 'Android types and contract tests'
    & npm.cmd run typecheck
    if ($LASTEXITCODE) { throw "Android typecheck exit code $LASTEXITCODE" }
    & npm.cmd test
    if ($LASTEXITCODE) { throw "Android regression exit code $LASTEXITCODE" }
} finally {
    Pop-Location
}
