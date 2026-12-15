# Package the existing artwork and film for mobile browsers. No server access required.
param([string]$Output = (Join-Path $PSScriptRoot '../artifacts/landing'))
$ErrorActionPreference = 'Stop'
$root = Resolve-Path "$PSScriptRoot/../.."
$ffmpeg = (Get-Command ffmpeg.exe).Source
New-Item -ItemType Directory -Path $Output -Force | Out-Null
Copy-Item "$PSScriptRoot/landing/*" -Destination $Output
Copy-Item "$root/docs/media/qingtu-cover-portrait-v4.png" -Destination "$Output/cover-v4.png"
& $ffmpeg -nostdin -v error -y -i "$root/android-app/assets/icon.png" -vf scale=144:144:flags=lanczos -frames:v 1 -update 1 "$Output/icon.png"
if ($LASTEXITCODE) { throw 'Icon encoding failed' }
& $ffmpeg -nostdin -v error -y -i "$Output/cover-v4.png" -c:v libwebp -quality 86 -frames:v 1 "$Output/cover-v4.webp"
if ($LASTEXITCODE) { throw 'Cover encoding failed' }
& $ffmpeg -nostdin -v error -y -i "$root/docs/media/qingtu-promo-portrait-v4.mp4" `
    -vf 'fps=30,scale=720:1280:flags=lanczos' -c:v libx264 -crf 20 -preset fast -maxrate 2100k -bufsize 3600k `
    -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart "$Output/film-v4.mp4"
if ($LASTEXITCODE) { throw 'Video encoding failed' }
