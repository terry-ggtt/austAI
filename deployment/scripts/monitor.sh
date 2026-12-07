#!/usr/bin/env bash
# Print memory, swap, disk, container resource use and OOM flags for the selected deployment.
set -euo pipefail
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
source "$here/production-common.sh"
configure_production "${1:-/opt/aust-ai/config/production.env}"
free -h
swapon --show
df -h /opt/aust-ai
"${compose[@]}" ps
mapfile -t containers < <("${compose[@]}" ps --quiet)
if (( ${#containers[@]} )); then
    docker stats --no-stream --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.PIDs}}' "${containers[@]}"
    docker inspect --format '{{.Name}} oom={{.State.OOMKilled}} restarts={{.RestartCount}}' "${containers[@]}"
fi
