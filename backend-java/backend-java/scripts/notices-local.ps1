<# Starts the notice-enabled Java build on 8081, or runs authenticated Python jobs.
Credentials remain in process environment and Windows user-protected storage, never printed. #>
param([ValidateSet('Start','Stop','Import','Incremental','Sync')][string]$Action='Start',[string]$InputFile='D:\AustAI\crawler_output\v2\final\notices.json',[string]$Report='D:\AustAI\notice_delivery\import.json',[string]$Proxy='socks5h://127.0.0.1:7897',[string]$RobotsCache='crawler_output/incremental/robots.json',[ValidateRange(1,1000)][int]$MaxPages=2,[string]$Resume='',[ValidateSet('due','recent','full')][string]$Mode='due',[string[]]$Source)
$ErrorActionPreference='Stop'
$projectRoot=Split-Path $PSScriptRoot -Parent
$workspace=Split-Path (Split-Path $projectRoot -Parent) -Parent
if ($Action -eq 'Stop') {
 $pidFile=Join-Path $workspace 'notice_delivery/java.pid'
 if (-not (Test-Path -LiteralPath $pidFile)) {throw 'No recorded notice service process'}
 $noticePid=[int](Get-Content -LiteralPath $pidFile)
 $process=Get-CimInstance Win32_Process -Filter "ProcessId=$noticePid"
 if ($process.CommandLine -notmatch 'backend-java-(notices-v1|campus-v1|campus-v11)\.jar' -or $process.CommandLine -notlike '*server.port=8081*') {throw 'Process identity mismatch; nothing stopped'}
 Stop-Process -Id $noticePid
 Write-Output 'Stopped the recorded notice service on 8081'
 return
}
$private=Join-Path $env:LOCALAPPDATA 'AustAI/notice-import'
New-Item -ItemType Directory -Force $private | Out-Null
$secretPath=Join-Path $private 'token.dpapi'
if (-not $env:AUST_NOTICE_IMPORT_TOKEN) {
 if (-not (Test-Path -LiteralPath $secretPath)) {
  $bytes=[byte[]]::new(32);$rng=[Security.Cryptography.RandomNumberGenerator]::Create();try {$rng.GetBytes($bytes)} finally {$rng.Dispose()}
  $secure=ConvertTo-SecureString ([Convert]::ToBase64String($bytes)) -AsPlainText -Force
  $secure | ConvertFrom-SecureString | Set-Content -LiteralPath $secretPath
 }
 $secure=(Get-Content -LiteralPath $secretPath -Raw).Trim() | ConvertTo-SecureString
 $env:AUST_NOTICE_IMPORT_TOKEN=[Net.NetworkCredential]::new('unused',$secure).Password
}
$python=Join-Path $workspace '.venv/Scripts/python.exe'
if ($Action -eq 'Start') {
 $metadata=& docker inspect --format '{{json .Config.Env}}' aust-ai-postgres
 if ($LASTEXITCODE -ne 0) {throw 'Existing PostgreSQL container unavailable'}
 $entries=$metadata | ConvertFrom-Json
 $entry=$entries | Where-Object {$_.StartsWith('POSTGRES_PASSWORD=')} | Select-Object -First 1
 if (-not $env:AUST_DB_PASSWORD) {$env:AUST_DB_PASSWORD=$entry.Substring('POSTGRES_PASSWORD='.Length)}
 if (-not $env:AUST_DB_URL) {$env:AUST_DB_URL='jdbc:postgresql://127.0.0.1:5433/aust_ai'}
 if (-not $env:AUST_DB_USER) {$env:AUST_DB_USER='aust'}
 $java=Join-Path $env:USERPROFILE '.jdks/openjdk-21.0.2/bin/java.exe'
 $jar=Join-Path $projectRoot 'target/backend-java-campus-v11.jar'
 if (-not (Test-Path -LiteralPath $jar)) {throw 'Build backend-java-campus-v11 first'}
 if (Get-NetTCPConnection -LocalPort 8081 -State Listen -ErrorAction SilentlyContinue) {throw 'Port 8081 already in use; inspect before restarting'}
 $evidence=Join-Path $workspace 'notice_delivery'
 $process=Start-Process -FilePath $java -ArgumentList @('-jar',$jar,'--server.port=8081','--server.address=127.0.0.1','--spring.profiles.active=local','--aust.academic.enabled=false','--aust.second-classroom.enabled=false') -WindowStyle Hidden -WorkingDirectory $projectRoot -PassThru -RedirectStandardOutput (Join-Path $evidence 'campus-v11-java.log') -RedirectStandardError (Join-Path $evidence 'campus-v11-java.err.log')
 $process.Id | Set-Content (Join-Path $evidence 'java.pid')
 Write-Output ('Started notice API process '+$process.Id+' on 8081; check /actuator/health')
} else {
 Push-Location $workspace
 try {
  if ($Action -eq 'Import') {& $python -m notice_crawler.import_client --input $InputFile --report $Report}
  elseif ($Action -eq 'Sync') {
   $syncArgs=@('--mode',$Mode)
   foreach ($code in $Source) {$syncArgs+=@('--source',$code)}
   if ($PSBoundParameters.ContainsKey('Proxy') -and $Proxy) {$syncArgs+=@('--proxy',$Proxy)}
   & $python -m notice_crawler.scheduler @syncArgs
  }
  else {
   $pipelineArgs=@('--max-pages', $MaxPages, '--output', 'crawler_output/incremental', '--robots-cache', $RobotsCache)
   if ($Proxy -and ($PSBoundParameters.ContainsKey('Proxy') -or -not $env:AUST_NOTICE_PROXY)) {$pipelineArgs+=@('--proxy',$Proxy)}
   if ($Resume) {$pipelineArgs+=@('--resume',$Resume)}
   & $python -m notice_crawler.pipeline @pipelineArgs
  }
  if ($LASTEXITCODE -ne 0) {throw 'Job incomplete; inspect saved report'}
 } finally {Pop-Location}
}

