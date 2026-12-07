#!/usr/bin/env bash
# Update one operator-issued gateway account, then restart the existing gateway to remount its secret.
# Usage: sudo pilot-account.sh grant|revoke USER [production.env]
set -euo pipefail
umask 077
[[ $EUID == 0 && $# -ge 2 && $# -le 3 && $2 =~ ^[a-zA-Z0-9_.-]{1,64}$ && $2 != -* ]]
case "$1" in grant|revoke) ;; *) exit 2 ;; esac
here=$(cd "$(dirname "$0")/.." && pwd)
source "$here/scripts/production-common.sh"
configure_production "${3:-/opt/aust-ai/config/production.env}"
gateway=aust-ai-production-gateway-1
exec 9>/run/lock/aust-ai-release.lock
flock -x 9
[[ $(docker inspect -f '{{.State.Running}}' "$gateway") == true ]]
src=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/run/secrets/pilot_htpasswd"}}{{.Source}}{{end}}{{end}}' "$gateway")
[[ -f $src && ! -L $src && $(stat -c %u "$src") == 0 ]]
tmp=$(mktemp "$(dirname "$src")/.pilot-XXXXXXXX")
trap 'rm -f "$tmp"' EXIT
cp --preserve=mode,ownership "$src" "$tmp"
if [[ $1 == grant ]]; then
    htpasswd -B "$tmp" "$2"
else
    htpasswd -D "$tmp" "$2"
fi
chmod --reference="$src" "$tmp"
chown --reference="$src" "$tmp"
mv -T "$tmp" "$src"
if ! docker restart "$gateway" >/dev/null || ! docker exec "$gateway" nginx -t; then
    docker stop "$gateway" >/dev/null || true
    exit 1
fi
