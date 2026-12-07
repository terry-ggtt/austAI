#!/usr/bin/env bash
# Restore a verified AUST AI backup into a new, isolated drill database.
set -euo pipefail
if [[ $# != 3 || ! $3 =~ ^aust_restore_[a-z0-9_]{1,40}$ ]]; then
    echo 'Usage: restore-drill.sh ENV_FILE BACKUP_DIR aust_restore_NAME' >&2
    exit 2
fi
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
source "$here/production-common.sh"
configure_production "$1"
dir=$(realpath -e -- "$2")
[[ $dir == /opt/aust-ai/backups/aust-ai-* && -f $dir/aust_ai.dump && -f $dir/SHA256SUMS ]]
[[ ! -L $dir/aust_ai.dump && ! -L $dir/SHA256SUMS ]]
db=$3
exec 9>/run/lock/aust-ai-release.lock
flock -x 9
(cd "$dir" && grep -Eq '^[a-f0-9]{64}  aust_ai\.dump$' SHA256SUMS && [[ $(wc -l < SHA256SUMS) == 1 ]] && sha256sum --check --strict SHA256SUMS)
"${compose[@]}" exec -T postgres createdb -U postgres -O aust "$db"
"${compose[@]}" exec -T postgres pg_restore -U postgres --role=aust --exit-on-error \
    --no-owner --no-privileges --single-transaction -d "$db" <"$dir/aust_ai.dump"
"${compose[@]}" exec -T postgres psql -X -U postgres -d "$db" -Atqc \
    "select 'restored_public_tables='||count(*) from pg_tables where schemaname='public';"
