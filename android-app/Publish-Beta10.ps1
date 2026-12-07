# One-step local PKCS12 signing + atomic upload of Beta 10 (versionCode 13) to Shanghai Lighthouse.
# Run in a local PowerShell window so your PKCS12 password stays strictly in hidden local input.
$ErrorActionPreference = 'Stop'
$preparedSha = 'a749b5afdb40a764646c3642eed5090dca63b1c5783b58dbd2503913b7193577'

& (Join-Path $PSScriptRoot 'Build-Beta.ps1') -Gateway 'https://43.143.94.32' -PreparedSha256 $preparedSha

$updatesDir = Join-Path $PSScriptRoot 'artifacts/beta-updates'
$manifestPath = Join-Path $updatesDir 'latest.json'
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
if ($manifest.versionCode -ne 13 -or $manifest.versionName -ne '2.1.0-beta.10') {
    throw "Unexpected latest.json after signing: $($manifest | ConvertTo-Json -Compress)"
}
$apkName = "qingtu-13-$($manifest.sha256).apk"
$apkPath = Join-Path $updatesDir $apkName
if (!(Test-Path -LiteralPath $apkPath -PathType Leaf)) {
    throw "Signed update APK missing: $apkPath"
}

$sshOpts = @(
    '-o', 'BatchMode=yes',
    '-o', 'StrictHostKeyChecking=yes',
    '-o', "UserKnownHostsFile=$env:USERPROFILE/.ssh/known_hosts_aust_ai_lighthouse",
    '-o', 'IdentitiesOnly=yes',
    '-i', "$env:USERPROFILE/.ssh/aust_ai_tencentos"
)

$remoteStage = '/home/ubuntu/qingtu-beta10-9p6bf98X'
& scp @sshOpts $apkPath $manifestPath "ubuntu@43.143.94.32:$remoteStage/"
if ($LASTEXITCODE -ne 0) { throw 'SCP upload of signed APK failed.' }

$remoteScript = @"
set -euo pipefail
stage='$remoteStage'
updates='/opt/aust-ai/beta-updates'
apk='$apkName'
digest='$($manifest.sha256)'
test "`$(sha256sum "`$stage/`$apk" | cut -d ' ' -f1)" = "`$digest"
tmp_apk="`$(mktemp "`$updates/.apk-beta10-XXXXXXXX")"
install -m 0644 "`$stage/`$apk" "`$tmp_apk"
mv -T "`$tmp_apk" "`$updates/`$apk"
tmp_json="`$(mktemp "`$updates/.latest-beta10-XXXXXXXX")"
install -m 0644 "`$stage/latest.json" "`$tmp_json"
mv -T "`$tmp_json" "`$updates/latest.json"
curl --noproxy '*' --connect-to 43.143.94.32:443:10.0.0.15:443 --max-time 15 -fsS --head "https://43.143.94.32/updates/beta/`$apk" >/dev/null
test "`$(curl --noproxy '*' --connect-to 43.143.94.32:443:10.0.0.15:443 --max-time 15 -fsS https://43.143.94.32/updates/beta/latest.json)" = "`$(cat "`$stage/latest.json")"
echo "BETA10_OTA_LIVE=https://43.143.94.32/updates/beta/`$apk"
"@ -replace "`r", ""

$remoteScript | & ssh @sshOpts 'ubuntu@43.143.94.32' 'sudo -n bash -s'
if ($LASTEXITCODE -ne 0) { throw 'Atomic remote OTA publish failed.' }
Write-Host "Beta 10 (versionCode 13) signed and published to https://43.143.94.32/updates/beta/latest.json" -ForegroundColor Green
