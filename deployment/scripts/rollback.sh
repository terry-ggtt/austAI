#!/usr/bin/env bash
# Switch app images on the current infrastructure with Flyway disabled. No schema or restore operation.
set -euo pipefail
if [[ $# != 4 || ( $1 != check && $1 != --apply-compatible ) ]]; then
    echo 'Usage: rollback.sh check|--apply-compatible ENV_FILE PREVIOUS_JAVA_IMAGE PREVIOUS_AGENT_IMAGE' >&2
    exit 2
fi
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=production-common.sh
source "$here/production-common.sh"
configure_production "$2"
export AUST_JAVA_IMAGE=$3 AUST_AGENT_IMAGE=$4
"${compose[@]}" config --quiet
verify_release_images
[[ $1 == --apply-compatible ]] || exit 0

exec 9>/run/lock/aust-ai-release.lock
flock -x 9
running=$("${compose[@]}" ps --status running --services)
grep -Fxq postgres <<< "$running"
grep -Fxq redis <<< "$running"
previous_java=$("${compose[@]}" ps --all --quiet java)
[[ -n $previous_java ]] || { echo 'No current Java container to compare HTTPS bindings.' >&2; exit 1; }
bindings=$(docker inspect --format '{{json .HostConfig.PortBindings}}' "$previous_java")
"${compose[@]}" config --format json | python3 -c '
import json, sys
current = json.loads(sys.argv[1]).get("443/tcp", [])
wanted = json.load(sys.stdin)["services"]["java"].get("ports", [])
existing = {(p["HostIp"], p["HostPort"]) for p in current}
planned = {(p["host_ip"], str(p["published"])) for p in wanted if str(p["target"]) == "443"}
if len(wanted) != 1 or existing != planned:
    sys.exit("The rollback would change an HTTPS binding.")
' "$bindings"
umask 077
override=$(mktemp /tmp/aust-ai-rollback.XXXXXXXX.yaml)
trap 'rm -f -- "$override"' EXIT
printf 'services:\n  java:\n    environment:\n      SPRING_FLYWAY_ENABLED: "false"\n' >"$override"
"${compose[@]}" -f "$override" up -d --no-build --pull never --no-deps --force-recreate --wait --wait-timeout 180 java agent gateway
"${compose[@]}" ps
