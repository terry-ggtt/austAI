<#
.SYNOPSIS Starts or stops the local AUST AI application with reusable Windows-protected DB credentials.
.PARAMETER Action Start or Stop. Stop only affects a process created by this launcher.
.PARAMETER Port Local HTTP port; defaults to 8080.
.PARAMETER NoBrowser Does not open the local page after startup.
.PARAMETER DisableLive Keeps real school HTTP requests disabled for smoke checks.
.PARAMETER ResetPassword Prompts for the existing database password and replaces its encrypted local copy.
.PARAMETER EnableSecondClassroom Enables explicit second-classroom testing with a local DPAPI-protected encryption key.
.PARAMETER Rebuild Repackages Java even when the existing jar is newer than the sources.
#>
[CmdletBinding()]
param(
    [ValidateSet('Start','Stop')][string]$Action='Start',
    [ValidateRange(1024,65535)][int]$Port=8080,
    [switch]$NoBrowser,
    [switch]$DisableLive,
    [switch]$ResetPassword,
    [switch]$Rebuild,
    [switch]$EnableSecondClassroom
)
$ErrorActionPreference='Stop'
$projectRoot=Split-Path -Parent $PSScriptRoot
$jarPath=Join-Path $projectRoot 'target\backend-java-0.0.1-SNAPSHOT.jar'
$hash=[Security.Cryptography.SHA256]::Create()
try { $projectKey=([BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($projectRoot.ToLowerInvariant())))).Replace('-','').Substring(0,16) }
finally { $hash.Dispose() }
$privateRoot=Join-Path $env:LOCALAPPDATA "AustAI\$projectKey"
$runtimeRoot=Join-Path $projectRoot '.local-runtime'
$statePath=Join-Path $runtimeRoot "process-$Port.json"
$base="http://127.0.0.1:$Port"
$mutex=[Threading.Mutex]::new($false,"Local\AustAI-$projectKey-$Port")
$locked=$false
$started=$null
$originalEnvironment=@{}

function Test-AppHealth {
    <# .SYNOPSIS Returns true only for this application's healthy API and available login page. #>
    try {
        $identity=Invoke-RestMethod "$base/api/health" -TimeoutSec 2
        $health=Invoke-RestMethod "$base/actuator/health" -TimeoutSec 2
        $page=Invoke-WebRequest "$base/academic" -UseBasicParsing -TimeoutSec 2
        return $identity.service -eq 'aust-ai-backend' -and $health.status -eq 'UP' -and $page.StatusCode -eq 200
    } catch { return $false }
}

function Get-ManagedProcess {
    <# .SYNOPSIS Returns the recorded process only if its unique launcher marker still matches. #>
    if (-not (Test-Path -LiteralPath $statePath)) { return $null }
    try {
        $state=Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
        $process=Get-CimInstance Win32_Process -Filter "ProcessId = $([int]$state.pid)"
        if ($process -and $process.Name -eq 'java.exe' -and $state.marker -match '^[a-f0-9]{32}$' -and $process.CommandLine.Contains("-Daustai.launcher.id=$($state.marker) ")) { return $process }
    } catch { return $null }
    return $null
}

function Get-LocalDatabasePassword {
    <# .SYNOPSIS Returns the local DB password, protecting its saved copy with current-user Windows DPAPI.
       .NOTES Never prints the password, changes a DB password, or stores school credentials. #>
    $file=Join-Path $privateRoot 'database-password.dpapi'
    $secure=$null
    if (-not $ResetPassword -and (Test-Path -LiteralPath $file)) {
        try { $secure=(Get-Content -LiteralPath $file -Raw).Trim() | ConvertTo-SecureString }
        catch { throw 'Cannot unlock saved DB password. Run scripts\local-app.ps1 -ResetPassword under your Windows account.' }
    }
    if (-not $secure) {
        $plain=$null
        if (-not $ResetPassword) {
            if ($env:AUST_DB_PASSWORD) { $plain=$env:AUST_DB_PASSWORD }
            else {
                # Inspect only the known local container; capture metadata without displaying it.
                $savedPreference=$ErrorActionPreference
                $ErrorActionPreference='Continue'
                $metadata=& docker inspect --format '{{json .Config.Env}}' aust-ai-postgres 2>$null
                $ErrorActionPreference=$savedPreference
                if ($LASTEXITCODE -eq 0 -and $metadata) {
                    $entries=$metadata | ConvertFrom-Json
                    $entry=$entries | Where-Object { $_.StartsWith('POSTGRES_PASSWORD=') } | Select-Object -First 1
                    if ($entry) { $plain=$entry.Substring('POSTGRES_PASSWORD='.Length) }
                }
            }
        }
        if ($plain) { $secure=ConvertTo-SecureString $plain -AsPlainText -Force; $plain=$null }
        else { $secure=Read-Host 'Enter your existing PostgreSQL password (NOT your school password)' -AsSecureString }
        if ($secure.Length -eq 0) { throw 'Database password cannot be empty.' }
        New-Item -ItemType Directory -Path $privateRoot -Force | Out-Null
        $secure | ConvertFrom-SecureString | Set-Content -LiteralPath $file -Encoding ASCII
    }
    try { return [Net.NetworkCredential]::new('', $secure).Password }
    finally { $secure.Dispose() }
}

function Get-SecondClassroomKey {
    <# .SYNOPSIS Returns a stable random AES key protected with current-user Windows DPAPI.
       .NOTES Never prints the key. Existing environment keys take precedence; unreadable saved keys fail closed. #>
    if ($env:AUST_SECOND_CLASSROOM_TOKEN_KEY) { return $env:AUST_SECOND_CLASSROOM_TOKEN_KEY }
    $file=Join-Path $privateRoot 'second-classroom-key.dpapi'
    $secure=$null
    try {
        if (Test-Path -LiteralPath $file) {
            $secure=(Get-Content -LiteralPath $file -Raw).Trim() | ConvertTo-SecureString
        } else {
            $bytes=New-Object byte[] 32
            $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
            try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
            $secure=ConvertTo-SecureString ([Convert]::ToBase64String($bytes)) -AsPlainText -Force
            [Array]::Clear($bytes,0,$bytes.Length)
            New-Item -ItemType Directory -Path $privateRoot -Force | Out-Null
            $secure | ConvertFrom-SecureString | Set-Content -LiteralPath $file -Encoding ASCII
        }
        return [Net.NetworkCredential]::new('', $secure).Password
    } catch { throw 'Cannot unlock the second-classroom key under this Windows account. Do not delete or replace it while stored sessions are in use.' }
    finally { if ($secure) { $secure.Dispose() } }
}

function Test-DockerReady {
    <# .SYNOPSIS Returns whether Docker responds, including when Windows PowerShell receives native stderr. #>
    $ErrorActionPreference='Continue'
    & docker info --format '{{.ServerVersion}}' *> $null
    return $LASTEXITCODE -eq 0
}

function Get-SourceFingerprint {
    <# .SYNOPSIS Returns a content fingerprint; Maven reproducible jars can have a fixed 1980 timestamp. #>
    $files=@(Get-ChildItem (Join-Path $projectRoot 'src\main') -Recurse -File)
    $files+=Get-Item (Join-Path $projectRoot 'pom.xml')
    $lines=foreach ($file in ($files | Sort-Object FullName)) {
        $file.FullName.Substring($projectRoot.Length)+':'+(Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
    }
    $digest=[Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($digest.ComputeHash([Text.Encoding]::UTF8.GetBytes(($lines -join "`n"))))).Replace('-','') }
    finally { $digest.Dispose() }
}

function Find-Java21 {
    <# .SYNOPSIS Returns a usable Java 21 home, or fails with an actionable message. #>
    # Java writes its version to stderr even on success; Windows PowerShell treats that as an error record.
    $ErrorActionPreference='Continue'
    $candidates=@()
    if ($env:JAVA_HOME) { $candidates+=$env:JAVA_HOME }
    $candidates+=@(Get-ChildItem (Join-Path $env:USERPROFILE '.jdks') -Directory -ErrorAction SilentlyContinue | Where-Object Name -Match '21' | Select-Object -ExpandProperty FullName)
    foreach ($candidate in $candidates) {
        $exe=Join-Path $candidate 'bin\java.exe'
        if (Test-Path -LiteralPath $exe) {
            $version=& $exe -version 2>&1 | Out-String
            if ($version -match 'version "21[.\"]') { return $candidate }
        }
    }
    throw 'Java 21 not found. Set JAVA_HOME to your Java 21 installation and retry.'
}

try {
    try { $locked=$mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $locked=$true }
    if (-not $locked) { throw 'Another launcher is already working on this port. Wait for it to finish.' }
    if ($Action -eq 'Stop') {
        $managed=Get-ManagedProcess
        if ($managed) {
            Stop-Process -Id $managed.ProcessId
            Wait-Process -Id $managed.ProcessId -Timeout 20 -ErrorAction SilentlyContinue
            Remove-Item -LiteralPath $statePath -ErrorAction SilentlyContinue
            Write-Host 'AUST AI stopped. PostgreSQL and your course data are kept.'
        } elseif (Test-AppHealth) {
            Write-Host 'This server was started outside the launcher. Press Ctrl+C in its original terminal or Stop in IDEA.'
        } else { Write-Host 'No launcher-managed AUST AI process is running.' }
        exit 0
    }
    if (Test-AppHealth) {
        Write-Host "AUST AI is already running: $base/academic"
        if (-not $NoBrowser) { Start-Process "$base/academic" }
        exit 0
    }
    if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { throw "Port $Port is occupied or the existing application is unhealthy. Check the existing process first." }
    $javaHome=Find-Java21
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw 'Docker Desktop is required.' }
    Write-Host '[1/4] Checking Docker...'
    if (-not (Test-DockerReady)) {
        $desktop=Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
        if (-not (Test-Path -LiteralPath $desktop)) { throw 'Docker Desktop executable not found.' }
        Start-Process -FilePath $desktop -WindowStyle Hidden
        $deadline=(Get-Date).AddSeconds(120)
        do {
            Start-Sleep -Seconds 2
            if (Test-DockerReady) { break }
        } while ((Get-Date) -lt $deadline)
        if (-not (Test-DockerReady)) { throw 'Docker did not become ready. Open Docker Desktop and retry.' }
    }
    foreach ($key in @('JAVA_HOME','AUST_DB_PASSWORD','AUST_DB_USER','AUST_DB_URL','AUST_ACADEMIC_ENABLED','AUST_PORT','AUST_SECOND_CLASSROOM_ENABLED','AUST_SECOND_CLASSROOM_TOKEN_KEY')) { $originalEnvironment[$key]=[Environment]::GetEnvironmentVariable($key,'Process') }
    $env:JAVA_HOME=$javaHome
    $env:AUST_DB_PASSWORD=Get-LocalDatabasePassword
    $env:AUST_DB_USER='aust'
    $env:AUST_DB_URL='jdbc:postgresql://localhost:5433/aust_ai'
    $env:AUST_ACADEMIC_ENABLED=if ($DisableLive) { 'false' } else { 'true' }
    if ($EnableSecondClassroom -and -not $DisableLive) {
        $env:AUST_SECOND_CLASSROOM_TOKEN_KEY=Get-SecondClassroomKey
        $env:AUST_SECOND_CLASSROOM_ENABLED='true'
    } else { $env:AUST_SECOND_CLASSROOM_ENABLED='false' }
    $env:AUST_PORT=[string]$Port
    Write-Host '[2/4] Starting PostgreSQL...'
    Push-Location $projectRoot
    try {
        & docker compose up -d postgres
        if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL startup failed.' }
        $deadline=(Get-Date).AddSeconds(90)
        do {
            $health=& docker inspect --format '{{.State.Health.Status}}' aust-ai-postgres 2>$null
            if ($LASTEXITCODE -eq 0 -and $health -eq 'healthy') { break }
            Start-Sleep -Seconds 2
        } while ((Get-Date) -lt $deadline)
        if ($health -ne 'healthy') { throw 'PostgreSQL did not become healthy.' }
        New-Item -ItemType Directory -Path $runtimeRoot -Force | Out-Null
        $fingerprint=Get-SourceFingerprint
        $fingerprintFile=Join-Path $runtimeRoot 'build-fingerprint.txt'
        $cachedFingerprint=if (Test-Path -LiteralPath $fingerprintFile) { (Get-Content -LiteralPath $fingerprintFile -Raw).Trim() } else { '' }
        $needsBuild=$Rebuild -or -not (Test-Path -LiteralPath $jarPath) -or $cachedFingerprint -ne $fingerprint
        if ($needsBuild) {
            Write-Host '[3/4] Packaging changed code (first startup may take longer)...'
            & .\mvnw.cmd -B -DskipTests package *> (Join-Path $runtimeRoot 'build.log')
            if ($LASTEXITCODE -ne 0) { throw "Build failed. See $runtimeRoot\build.log" }
            Set-Content -LiteralPath $fingerprintFile -Value $fingerprint -Encoding ASCII
        } else { Write-Host '[3/4] Reusing the existing application package.' }
        Write-Host '[4/4] Starting local application...'
        $marker=[Guid]::NewGuid().ToString('N')
        $started=Start-Process -FilePath (Join-Path $javaHome 'bin\java.exe') -ArgumentList @("-Daustai.launcher.id=$marker",'-jar',('"'+$jarPath+'"'),'--spring.profiles.active=local',"--server.port=$Port") -WindowStyle Hidden -PassThru -WorkingDirectory $projectRoot -RedirectStandardOutput (Join-Path $runtimeRoot "app-$Port.log") -RedirectStandardError (Join-Path $runtimeRoot "app-$Port.err.log")
        @{pid=$started.Id;marker=$marker;port=$Port} | ConvertTo-Json | Set-Content -LiteralPath $statePath -Encoding UTF8
        $deadline=(Get-Date).AddSeconds(120)
        do {
            if ($started.HasExited) { throw "Application exited. Check $runtimeRoot\app-$Port.log. For a changed DB password use -ResetPassword." }
            if (Test-AppHealth) {
                Write-Host "Ready: $base/academic"
                Write-Host 'The app runs in the background. Use Stop-AustAI.cmd when finished.'
                if (-not $NoBrowser) { Start-Process "$base/academic" }
                exit 0
            }
            Start-Sleep -Seconds 1
        } while ((Get-Date) -lt $deadline)
        throw "Application readiness timed out. See $runtimeRoot\app-$Port.log"
    } finally { Pop-Location }
} catch {
    if ($started -and -not $started.HasExited) { Stop-Process -Id $started.Id -ErrorAction SilentlyContinue }
    Write-Host ('Startup/stop failed: '+$_.Exception.Message) -ForegroundColor Red
    exit 1
} finally {
    foreach ($key in $originalEnvironment.Keys) { [Environment]::SetEnvironmentVariable($key,$originalEnvironment[$key],'Process') }
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
