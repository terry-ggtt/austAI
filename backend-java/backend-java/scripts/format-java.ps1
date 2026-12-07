param([switch]$Check)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$version = '1.24.0'
$expectedHash = '812F805F58112460EDF01BF202A8E61D0FD1F35C0D4FABD54220640776EC57A1'
$cacheDirectory = Join-Path $env:LOCALAPPDATA 'AustAI/formatters'
$formatter = Join-Path $cacheDirectory "google-java-format-$version-all-deps.jar"

if (-not (Test-Path -LiteralPath $formatter)) {
    New-Item -ItemType Directory -Force -Path $cacheDirectory | Out-Null
    $uri = "https://repo.maven.apache.org/maven2/com/google/googlejavaformat/google-java-format/$version/google-java-format-$version-all-deps.jar"
    Invoke-WebRequest -Uri $uri -OutFile $formatter -UseBasicParsing
}

if ((Get-FileHash -LiteralPath $formatter -Algorithm SHA256).Hash -ne $expectedHash) {
    throw 'Formatter checksum mismatch. Remove the cached formatter and retry.'
}

$javaExecutable = if ($env:JAVA_HOME) { Join-Path $env:JAVA_HOME 'bin/java.exe' } else { 'java' }
$javaFiles = @(Get-ChildItem -LiteralPath (Join-Path $projectRoot 'src') -Filter '*.java' -Recurse |
    Sort-Object FullName | ForEach-Object FullName)
$formatterArguments = @('-jar', $formatter, '--aosp')
if ($Check) {
    $formatterArguments += @('--dry-run', '--set-exit-if-changed')
} else {
    $formatterArguments += '--replace'
}

& $javaExecutable @formatterArguments @javaFiles
if ($LASTEXITCODE -ne 0) {
    throw 'Java formatting failed or files need formatting. Run scripts/format-java.ps1 without -Check.'
}
