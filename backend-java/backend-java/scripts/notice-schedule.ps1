<# Installs and controls the current user's five-minute notice scheduler tick. #>
param(
    [ValidateSet('Install','Start','Status','Run')][string]$Action='Status',
    [ValidateRange(1,60)][int]$TickMinutes=5
)
$ErrorActionPreference='Stop'
$taskName='AustAI-NoticeSync-V11'
$project=Split-Path -Parent $PSScriptRoot
$workspace=Split-Path -Parent (Split-Path -Parent $project)
if ($Action -eq 'Run') {
    $evidence=Join-Path $workspace 'notice_delivery'
    New-Item -ItemType Directory -Force $evidence | Out-Null
    $log=Join-Path $evidence 'campus-v11-scheduler-latest.log'
    (Get-Date -Format o) | Set-Content -Encoding utf8 $log
    try {
        & (Join-Path $PSScriptRoot 'notices-local.ps1') -Action Sync *>> $log
    } catch {
        'One or more sources did not complete or publish status. See their individual run reports.' |
            Add-Content -Encoding utf8 $log
        exit 1
    }
    exit 0
}
if ($Action -eq 'Install') {
    if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
        throw 'The task already exists. Review its current settings before changing it.'
    }
    $pwsh=(Get-Command pwsh.exe -ErrorAction Stop).Source
    $arguments='-NoProfile -NonInteractive -WindowStyle Hidden -File "{0}" -Action Run' -f $PSCommandPath
    $exec=New-ScheduledTaskAction -Execute $pwsh -Argument $arguments -WorkingDirectory $project
    $interval=New-TimeSpan -Minutes $TickMinutes
    $trigger=New-ScheduledTaskTrigger -Once -At (Get-Date).Add($interval) -RepetitionInterval $interval
    $account=[Security.Principal.WindowsIdentity]::GetCurrent().Name
    $owner=New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited
    $settings=New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskName $taskName -Action $exec -Trigger $trigger -Principal $owner -Settings $settings -Description 'Runs due AUST AI notice collection with independent source checkpoints.' |
        Select-Object TaskName, State
    return
}
if ($Action -eq 'Start') {
    Start-ScheduledTask -TaskName $taskName
}
Get-ScheduledTask -TaskName $taskName | Select-Object TaskName, State
Get-ScheduledTaskInfo -TaskName $taskName | Select-Object LastRunTime, LastTaskResult, NextRunTime
