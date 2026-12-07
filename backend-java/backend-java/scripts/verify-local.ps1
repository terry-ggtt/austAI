# Builds must run first. Uses a NEW disposable DB and restarts the packaged app.
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$jar = Join-Path $projectRoot 'target\backend-java-0.0.1-SNAPSHOT.jar'
if (-not (Test-Path -LiteralPath $jar)) { throw 'Run .\mvnw.cmd clean verify first.' }
$java = if ($env:JAVA_HOME) { Join-Path $env:JAVA_HOME 'bin\java.exe' } else { (Get-Command java).Source }
$previous = @{}
foreach ($key in @('AUST_DB_URL','AUST_DB_USER','AUST_DB_PASSWORD','POSTGRES_PASSWORD','AUST_ACADEMIC_ENABLED')) { $previous[$key] = [Environment]::GetEnvironmentVariable($key,'Process') }
$containerId = $null
$app = $null
# Select an unused local app port; no existing service is stopped.
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
$listener.Start()
$appPort = $listener.LocalEndpoint.Port
$listener.Stop()
$base = "http://127.0.0.1:$appPort"

function Start-TestApplication {
    <# .SYNOPSIS Starts the packaged app and waits for database-aware health; returns its process.
       .PARAMETER Run Labels this launch's output files. Throws if startup fails. #>
    param([int]$Run)
    $process = Start-Process -FilePath $java -ArgumentList @('-jar', ('"'+$jar+'"'), '--spring.profiles.active=local', "--server.port=$appPort") -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $projectRoot "target\smoke-$Run.log") -RedirectStandardError (Join-Path $projectRoot "target\smoke-$Run.err")
    try {
        for ($i=0; $i -lt 120; $i++) {
            if ($process.HasExited) { throw 'Application exited during startup; inspect target/smoke logs.' }
            try {
                $health = Invoke-RestMethod "$base/actuator/health" -TimeoutSec 2
                if ($health.status -eq 'UP') { return $process }
            } catch { # Connection refusal, timeout or 503 while the app warms up; bounded retry below.
            }
            Start-Sleep -Seconds 1
        }
        throw 'Application health timed out.'
    } catch {
        if (-not $process.HasExited) { Stop-Process -Id $process.Id }
        throw
    }
}
try {
    $env:AUST_ACADEMIC_ENABLED='false'
    $env:AUST_DB_USER='aust_verify'
    $env:AUST_DB_PASSWORD=[Guid]::NewGuid().ToString('N')
    # Pass the password through environment, never through command arguments or logs.
    $env:POSTGRES_PASSWORD=$env:AUST_DB_PASSWORD
    $containerId = docker run -d --rm -e POSTGRES_PASSWORD -e POSTGRES_USER=aust_verify -e POSTGRES_DB=aust_verify -p '127.0.0.1::5432' postgres:17-alpine
    if ($LASTEXITCODE -ne 0) { throw 'Cannot create disposable PostgreSQL.' }
    $containerId = $containerId.Trim()
    if ($containerId -notmatch '^[0-9a-f]{64}$') { throw 'Unexpected container identifier.' }
    $mapping = docker port $containerId 5432/tcp
    $dbPort = ($mapping.Trim() -split ':')[-1]
    $env:AUST_DB_URL="jdbc:postgresql://127.0.0.1:$dbPort/aust_verify"
    for ($i=0; $i -lt 60; $i++) {
        docker exec $containerId pg_isready -U aust_verify -d aust_verify *> $null
        if ($LASTEXITCODE -eq 0) { break }
        Start-Sleep -Seconds 1
    }
    $app = Start-TestApplication 1
    $page = Invoke-WebRequest "$base/academic"
    if ($page.StatusCode -ne 200 -or -not $page.Content.Contains('id="password"')) { throw 'Local login page unavailable.' }
    $script = Invoke-WebRequest "$base/academic/app.js"
    if (-not $script.Content.Contains('/api/v1/schedule/sync')) { throw 'Session resync UI unavailable.' }
    $disabled = Invoke-WebRequest "$base/api/v1/auth/login" -Method Post -ContentType 'application/json' -Body '{"studentId":"synthetic","password":"test-only"}' -SkipHttpErrorCheck
    if ($disabled.StatusCode -ne 503 -or -not $disabled.Content.Contains('LIVE_ACCESS_DISABLED')) { throw 'Live access must be disabled in smoke verification.' }

    $anonymous = Invoke-WebRequest "$base/api/v1/schedule/today" -SkipHttpErrorCheck
    if ($anonymous.StatusCode -ne 401) { throw 'Anonymous schedule access must be rejected.' }
    # Synthetic app session in THIS script's disposable database only. No school login is bypassed in production.
    $randomBytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($randomBytes) } finally { $rng.Dispose() }
    $testToken = [Convert]::ToBase64String($randomBytes).TrimEnd('=').Replace('+','-').Replace('/','_')
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $tokenHash = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::ASCII.GetBytes($testToken))).Replace('-','').ToLowerInvariant() } finally { $sha.Dispose() }
    $testSession = [Guid]::NewGuid().ToString()
    $fixtureSql = "INSERT INTO users(id,auth_provider,student_id,display_name,account_status) VALUES ('smoke-user','test','synthetic','Synthetic','ACTIVE'); INSERT INTO auth_sessions(id,user_id,token_hash,device_label,created_at,expires_at) VALUES ('$testSession','smoke-user','$tokenHash','smoke',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+interval '1 day');"
    $fixtureSql | docker exec -i $containerId psql -v ON_ERROR_STOP=1 -U aust_verify -d aust_verify *> $null
    if ($LASTEXITCODE -ne 0) { throw 'Synthetic session setup failed.' }
    $authHeaders = @{ Authorization = "Bearer $testToken" }

    $courses = Get-Content (Join-Path $projectRoot 'demo-schedule.json') -Raw | ConvertFrom-Json
    $body = ConvertTo-Json -InputObject @($courses) -Depth 10
    $import = Invoke-RestMethod -Headers $authHeaders "$base/api/v1/schedule/import?semesterId=340" -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body))
    if ($import.imported -ne 2) { throw 'Unexpected import count.' }
    $null = Invoke-RestMethod -Headers $authHeaders "$base/api/v1/schedule/import?semesterId=340" -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body))
    $rows = Invoke-RestMethod -Headers $authHeaders "$base/api/v1/schedule?start=2026-11-01&end=2026-11-30"
    if ($rows.Count -ne 2) { throw 'Duplicate import created extra rows.' }
    $courses[0].courseName='Updated demo course'
    $body=ConvertTo-Json -InputObject @($courses[0]) -Depth 10
    $null = Invoke-RestMethod -Headers $authHeaders "$base/api/v1/schedule/import?semesterId=340" -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body))
    # Stage two: synthetic raw academic response, with two dates sharing one lesson ID.
    $academicResponse = Get-Content (Join-Path $projectRoot 'examples\academic-response.synthetic.json') -Raw | ConvertFrom-Json
    $academicBody = @{ semesterId='340'; response=$academicResponse } | ConvertTo-Json -Depth 20
    $academicFirst = Invoke-RestMethod -Headers $authHeaders "$base/api/v1/schedule/import/academic" -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($academicBody))
    if ($academicFirst.inserted -ne 2) { throw 'Academic insertion statistics incorrect.' }
    $academicAgain = Invoke-RestMethod -Headers $authHeaders "$base/api/v1/schedule/import/academic" -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($academicBody))
    if ($academicAgain.unchanged -ne 2 -or $academicAgain.inserted -ne 0) { throw 'Academic repeat statistics incorrect.' }
    $decoded = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($academicResponse.business_data)) | ConvertFrom-Json
    $decoded[0].course_name = 'Updated academic demo'
    $decodedJson = ConvertTo-Json -InputObject @($decoded) -Depth 20
    $academicResponse.business_data = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($decodedJson))
    $academicBody = @{ semesterId='340'; response=$academicResponse } | ConvertTo-Json -Depth 20
    $academicUpdate = Invoke-RestMethod -Headers $authHeaders "$base/api/v1/schedule/import/academic" -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($academicBody))
    if ($academicUpdate.updated -ne 1 -or $academicUpdate.unchanged -ne 1) { throw 'Academic update statistics incorrect.' }
    Stop-Process -Id $app.Id
    $app.WaitForExit()
    $app = Start-TestApplication 2
    $rows = Invoke-RestMethod -Headers $authHeaders "$base/api/v1/schedule?start=2026-11-01&end=2026-11-30"
    if ($rows.Count -ne 4 -or @($rows | Where-Object courseName -eq 'Updated demo course').Count -ne 1 -or @($rows | Where-Object courseName -eq 'Updated academic demo').Count -ne 1) { throw 'Data was not preserved after application restart.' }
    $afterRestart = Invoke-RestMethod -Headers $authHeaders "$base/api/v1/schedule/import/academic" -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($academicBody))
    if ($afterRestart.unchanged -ne 2) { throw 'Academic data or statistics changed after restart.' }
    $me = Invoke-RestMethod "$base/api/v1/auth/me" -Headers $authHeaders
    if ($me.id -ne 'smoke-user') { throw 'App session did not survive restart.' }
    $sync = Invoke-WebRequest "$base/api/v1/schedule/sync" -Headers $authHeaders -Method Post -ContentType 'application/json' -Body '{}' -SkipHttpErrorCheck
    if ($sync.StatusCode -ne 409 -or -not $sync.Content.Contains('SCHOOL_REAUTHENTICATION_REQUIRED')) { throw 'Missing school session must request reauthentication.' }
    $null = Invoke-RestMethod "$base/api/v1/auth/logout" -Headers $authHeaders -Method Post
    $revoked = Invoke-WebRequest "$base/api/v1/auth/me" -Headers $authHeaders -SkipHttpErrorCheck
    if ($revoked.StatusCode -ne 401) { throw 'Revoked app token remained usable.' }
    'PASS: Bearer protection, local page, disabled live access, imports, updates, restart persistence, school reauthentication and logout. Synthetic disposable DB only.'
} finally {
    if ($app -and -not $app.HasExited) { Stop-Process -Id $app.Id }
    # Only remove the disposable container created by this run; never touch project volumes.
    if ($containerId -match '^[0-9a-f]{64}$') { docker stop $containerId | Out-Null }
    foreach ($key in $previous.Keys) { [Environment]::SetEnvironmentVariable($key,$previous[$key],'Process') }
}

