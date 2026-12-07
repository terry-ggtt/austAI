#!/usr/bin/env bash
# Validate or apply the production stack. V0.1 runs check only.
set -euo pipefail
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=production-common.sh
source "$here/production-common.sh"

action=${1:-check}
env_file=${2:-/opt/aust-ai/config/production.env}
configure_production "$env_file"
"${compose[@]}" config --quiet
case "$action" in
    check)
        (( $# <= 2 )) || exit 2
        "${compose[@]}" config --images
        ;;
    apply)
        if [[ ${3:-} != --allow-flyway || ( $# != 3 && ${4:-} != --allow-public-https ) || $# -gt 4 ]]; then
            echo 'Usage: deploy.sh apply ENV_FILE --allow-flyway [--allow-public-https]' >&2
            exit 2
        fi
        "${compose[@]}" config --format json | python3 -c '
import json, sys
ports = json.load(sys.stdin)["services"]["java"].get("ports", [])
if len(ports) != 1 or str(ports[0].get("target")) != "443":
    sys.exit("Exactly one HTTPS route is required.")
if ports[0].get("host_ip") != "127.0.0.1":
    if sys.argv[1] != "--allow-public-https" or str(ports[0].get("published")) != "443":
        sys.exit("Public HTTPS on port 443 requires explicit approval.")
' "${4:-}"
        verify_release_images
        exec 9>/run/lock/aust-ai-release.lock
        flock -x 9
        "${compose[@]}" up -d --no-build --wait --wait-timeout 180
        "${compose[@]}" ps
        ;;
    *) echo 'Usage: deploy.sh check [ENV_FILE] or deploy.sh apply ENV_FILE --allow-flyway' >&2; exit 2 ;;
esac
