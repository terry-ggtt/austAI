#!/usr/bin/env bash
# Save and check a logical backup of the running production database. No automatic pruning.
set -euo pipefail
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=production-common.sh
source "$here/production-common.sh"
configure_production "${1:-/opt/aust-ai/config/production.env}"
backup_dir=/opt/aust-ai/backups
[[ -d $backup_dir && ! -L $backup_dir && $(stat -c '%u:%a' -- "$backup_dir") == 0:700 ]] || {
    echo 'Require a root-owned 0700 backup directory.' >&2
    exit 1
}
umask 077
exec 9>/run/lock/aust-ai-release.lock
flock -x 9
work=$(mktemp -d "$backup_dir/.aust-ai-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXXXX")
trap 'if [[ -d $work ]]; then rm -f -- "$work/aust_ai.dump" "$work/SHA256SUMS"; rmdir -- "$work"; fi' EXIT
"${compose[@]}" exec -T postgres sh -ec '
    export PGPASSWORD="$(cat /run/secrets/db_admin_password)"
    exec pg_dump -Fc -U postgres -d aust_ai
' >"$work/aust_ai.dump"
"${compose[@]}" exec -T postgres pg_restore --list <"$work/aust_ai.dump" >/dev/null
(cd "$work" && sha256sum aust_ai.dump >SHA256SUMS && sha256sum --check SHA256SUMS)
name=${work##*/}
target=$backup_dir/${name#.}
[[ ! -e $target && ! -L $target ]] || { echo 'Backup destination already exists.' >&2; exit 1; }
mv -T -- "$work" "$target"
printf 'Verified backup %s\n' "$target"
