# Tests the local key helper in isolation; never starts the app or calls a school endpoint.
$ErrorActionPreference='Stop'
$projectRoot=Split-Path -Parent $PSScriptRoot
$tokens=$null
$errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'local-app.ps1'),[ref]$tokens,[ref]$errors)
if ($errors.Count) { throw 'Launcher parse failed.' }
$helper=$ast.Find({param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Get-SecondClassroomKey'},$true)
if (-not $helper) { throw 'Key helper missing.' }
. ([scriptblock]::Create($helper.Extent.Text))
$privateRoot=Join-Path $projectRoot ('target\key-test-'+[Guid]::NewGuid().ToString('N'))
$originalKey=$env:AUST_SECOND_CLASSROOM_TOKEN_KEY
$env:AUST_SECOND_CLASSROOM_TOKEN_KEY=$null
try {
    $first=Get-SecondClassroomKey
    if ([Convert]::FromBase64String($first).Length -ne 32) { throw 'Invalid key length.' }
    $file=Join-Path $privateRoot 'second-classroom-key.dpapi'
    $saved=Get-Content -LiteralPath $file -Raw
    if ($saved.Contains($first)) { throw 'Plaintext key was persisted.' }
    $second=Get-SecondClassroomKey
    if ($first -ne $second) { throw 'Key changed between launches.' }
    $env:AUST_SECOND_CLASSROOM_TOKEN_KEY='environment-test-key'
    if ((Get-SecondClassroomKey) -ne 'environment-test-key') { throw 'Environment override ignored.' }
    $env:AUST_SECOND_CLASSROOM_TOKEN_KEY=$null
    Set-Content -LiteralPath $file -Value 'corrupted-test-data'
    $rejected=$false
    try { $null=Get-SecondClassroomKey } catch { $rejected=$true }
    if (-not $rejected) { throw 'Corrupt key was silently replaced.' }
    Write-Host 'PASS: random 32-byte key; protected storage; stable reload; environment priority; corrupt-file rejection (5 checks).'
} finally {
    $env:AUST_SECOND_CLASSROOM_TOKEN_KEY=$originalKey
    if (Test-Path -LiteralPath (Join-Path $privateRoot 'second-classroom-key.dpapi')) { Remove-Item -LiteralPath (Join-Path $privateRoot 'second-classroom-key.dpapi') }
    if (Test-Path -LiteralPath $privateRoot) { Remove-Item -LiteralPath $privateRoot }
}
