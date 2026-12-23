# Run in a dedicated local PowerShell window. The password stays in this process tree.
param([uri]$Gateway = "https://43.143.94.32", [string]$PreparedSha256)
$ErrorActionPreference = 'Stop'
function Get-ApkSha256([string]$Path) {
    $stream = [IO.File]::OpenRead($Path)
    try {
        $sha = [Security.Cryptography.SHA256]::Create()
        try {
            return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '').ToLowerInvariant()
        } finally { $sha.Dispose() }
    } finally { $stream.Dispose() }
}

$version = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'beta-version.json') -Encoding UTF8 -Raw | ConvertFrom-Json
if ($version.versionName -notmatch '^[0-9A-Za-z][0-9A-Za-z.-]{0,47}$' -or
    [long]$version.versionCode -le 5 -or [long]$version.versionCode -gt 2100000000) {
    throw 'Invalid Beta release version.'
}
if (!$Gateway.IsAbsoluteUri -or $Gateway.Scheme -ne 'https' -or $Gateway.IsLoopback -or
    $Gateway.AbsolutePath -ne '/' -or $Gateway.Query -or $Gateway.Fragment -or $Gateway.UserInfo) {
    throw 'Supply the approved HTTPS gateway origin.'
}
$store = Join-Path $env:LOCALAPPDATA 'AustAI/release-signing/austai-release.p12'
if (!(Test-Path -LiteralPath $store -PathType Leaf)) { throw 'Filed signing store missing.' }
$secure = $null
$stage = $null
Push-Location (Join-Path $PSScriptRoot 'android')
try {
    $env:AUST_ANDROID_PROFILE = 'beta'
    $env:AUST_BETA_GATEWAY = $Gateway.GetLeftPart([UriPartial]::Authority)
    $env:AUST_PREPARE_UNSIGNED = "1"
    Remove-Item Env:AUST_RELEASE_STORE_FILE -ErrorAction SilentlyContinue
    if (!$env:ANDROID_HOME -and (Test-Path D:/Android/Sdk)) { $env:ANDROID_HOME = "D:/Android/Sdk" }
    if (!$env:JAVA_HOME -and (Test-Path "$env:USERPROFILE/.jdks/ms-17.0.19")) { $env:JAVA_HOME = "$env:USERPROFILE/.jdks/ms-17.0.19" }
    $env:NODE_ENV = 'production'
    $env:EXPO_NO_DOTENV = '1'
    foreach ($name in 'EXPO_PUBLIC_USB_JAVA_URL','EXPO_PUBLIC_USB_AGENT_URL','EXPO_PUBLIC_EMULATOR_JAVA_URL','EXPO_PUBLIC_EMULATOR_AGENT_URL','EXPO_PUBLIC_JAVA_URL','EXPO_PUBLIC_AGENT_URL') {
        Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue
    }
    $gradle = if (Test-Path "D:/Android/AustGradle/gradle-9.3.1/bin/gradle.bat") {
        "D:/Android/AustGradle/gradle-9.3.1/bin/gradle.bat"
    } else { ".\gradlew.bat" }
    if (!$PreparedSha256) {
        & $gradle :app:assembleRelease --no-daemon --no-build-cache --rerun-tasks
        if ($LASTEXITCODE) { throw 'Release build failed.' }
    }
    $unsigned = Resolve-Path 'app/build/outputs/apk/release/app-release-unsigned.apk'
    if ($PreparedSha256 -and (Get-ApkSha256 $unsigned.Path) -ne $PreparedSha256) {
        throw 'Prepared APK changed before signing.'
    }
    $sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { $env:ANDROID_SDK_ROOT }
    $toolsDir = Join-Path $sdk 'build-tools/36.0.0'
    $badging = & "$toolsDir/aapt.exe" dump badging $unsigned
    $expected = [regex]::Escape("package: name='dev.austai.campus' versionCode='$($version.versionCode)' versionName='$($version.versionName)'")
    if ($LASTEXITCODE -or !($badging -match "^$expected") -or
        $badging -match '^application-debuggable') { throw 'Unexpected release manifest.' }
    if ($PSVersionTable.PSEdition -eq 'Desktop') {
        Add-Type -AssemblyName System.IO.Compression.FileSystem
    }
    $archive = [IO.Compression.ZipFile]::OpenRead($unsigned.Path)
    try {
        $reader = [IO.StreamReader]::new($archive.GetEntry('assets/app.config').Open())
        try { $config = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
        if ($config.extra.connectionProfile -ne 'beta' -or $config.extra.betaGateway -ne $env:AUST_BETA_GATEWAY -or
            $config.android.versionCode -ne $version.versionCode -or $config.version -ne $version.versionName) {
            throw 'Embedded endpoint does not match the requested beta gateway.'
        }
    } finally { $archive.Dispose() }
    $signer = Get-Item "$toolsDir/apksigner.bat"
    $stage = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ("qingtu-apk-" + [guid]::NewGuid()))
    $aligned = "$stage/aligned.apk"
    $apk = "$stage/signed.apk"
    & "$toolsDir/zipalign.exe" -P 16 -f 4 $unsigned $aligned
    if ($LASTEXITCODE) { throw 'APK alignment failed.' }
    $updates = Join-Path $PSScriptRoot 'artifacts/beta-updates'
    New-Item -ItemType Directory -Path $updates -Force | Out-Null
    $secure = Read-Host 'Filed PKCS12 password' -AsSecureString
    $env:AUST_RELEASE_STORE_PASSWORD = [Net.NetworkCredential]::new('', $secure).Password
    & $signer.FullName sign --ks $store --ks-key-alias austai-release --ks-pass env:AUST_RELEASE_STORE_PASSWORD --key-pass env:AUST_RELEASE_STORE_PASSWORD --out $apk $aligned
    if ($LASTEXITCODE) { throw 'APK signing failed.' }
    $result = & $signer.FullName verify --verbose --print-certs $apk
    if ($LASTEXITCODE -or !($result -match '^Signer #1 certificate SHA-256 digest: 172214bc28f647bbe641765efa9bac7d2231be9b7081017d1880d3d5316b2cb0$')) {
        throw 'Signed APK verification failed.'
    }
    $dest = Join-Path $PSScriptRoot "artifacts/QingTu-v$($version.versionName)-release.apk"
    $digest = Get-ApkSha256 $apk
    $size = (Get-Item -LiteralPath $apk).Length
    if ($size -gt 250000000) { throw 'Signed APK exceeds the updater size limit.' }
    if ((Test-Path -LiteralPath $dest) -and (Get-ApkSha256 $dest) -ne $digest) {
        throw 'A different APK already exists for this version. Increment the Beta version before publishing.'
    }
    Copy-Item -LiteralPath $apk -Destination $dest
    $release = Join-Path $updates "qingtu-$($version.versionCode)-$digest.apk"
    Copy-Item -LiteralPath $apk -Destination $release
    $manifest = Join-Path $updates 'latest.json'
    $next = Join-Path $updates ("latest-" + [guid]::NewGuid() + ".tmp")
    $metadata = [ordered]@{ packageName = 'dev.austai.campus'; versionCode = $version.versionCode
        versionName = $version.versionName; size = $size; sha256 = $digest }
    if ($version.releaseNotes) { $metadata['releaseNotes'] = $version.releaseNotes }
    [IO.File]::WriteAllText($next, ($metadata | ConvertTo-Json -Compress))
    if (Test-Path -LiteralPath $manifest) {
        $backup = "$next.previous"
        [IO.File]::Replace($next, $manifest, $backup)
        Remove-Item -LiteralPath $backup
    } else {
        [IO.File]::Move($next, $manifest)
    }
    Get-Item -LiteralPath $dest | Select-Object FullName,Length
    [pscustomobject]@{ Algorithm = 'SHA256'; Hash = $digest; Path = $dest }
    Get-Item -LiteralPath $manifest | Select-Object FullName
} finally {
    Remove-Item Env:AUST_RELEASE_STORE_PASSWORD,Env:AUST_RELEASE_KEY_PASSWORD -ErrorAction SilentlyContinue
    if ($secure) { $secure.Dispose() }
    if ($stage) {
        foreach ($file in "aligned.apk","signed.apk","signed.apk.idsig") {
            Remove-Item -LiteralPath (Join-Path $stage $file) -ErrorAction SilentlyContinue
        }
        if (!(Get-ChildItem -LiteralPath $stage -Force)) { Remove-Item -LiteralPath $stage }
    }
    Pop-Location
}
