#!/usr/bin/env bash
# Prepare the compose command for a selected release env file. Does not read the file as shell code.
configure_production() {
    local env_file=$1 deployment switches
    deployment=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
    [[ -f $env_file && -r $env_file ]] || { echo 'Production env file is unavailable.' >&2; return 1; }
    compose=(docker compose --project-name aust-ai-production --env-file "$env_file" \
        -f "$deployment/compose.yaml" -f "$deployment/compose.production.yaml")
    switches=$("${compose[@]}" config --format json | python3 -c '
import json, sys
services = json.load(sys.stdin)["services"]
if str(services["java"]["environment"].get("AUST_SECOND_CLASSROOM_ENABLED", "false")).lower() in {"true", "yes", "on", "1"}:
    print("campus")
if services["agent"]["environment"].get("AUST_AGENT_VISION_PROVIDER") == "compatible":
    print("vision")
') || return 1
    if [[ $switches == *campus* ]]; then compose+=(-f "$deployment/campus-integrations.yaml"); fi
    if [[ $switches == *vision* ]]; then compose+=(-f "$deployment/vision-provider.yaml"); fi
}

# Check the two prepared app images. Prints their immutable local IDs for the release record.
verify_release_images() {
    local refs ref last id count=0
    refs=$("${compose[@]}" config --format json | python3 -c '
import json, sys
services = json.load(sys.stdin)["services"]
for name in ("java", "agent"):
    print(services[name]["image"])
') || return 1
    while IFS= read -r ref; do
        [[ -n $ref ]] || continue
        last=${ref##*/}
        if [[ ! $ref =~ (^|@)sha256:[a-f0-9]{64}$ && ( $last != *:* || $last == *:latest || $last == *:release-example ) ]]; then
            echo 'Use a fixed Java and Agent release image reference.' >&2
            return 1
        fi
        id=$(docker image inspect --format '{{.Id}} {{.Os}}/{{.Architecture}}' "$ref")
        [[ $id == *' linux/amd64' ]] || { echo 'Release images must be linux/amd64.' >&2; return 1; }
        printf '%s %s\n' "$ref" "$id"
        count=$((count + 1))
    done <<< "$refs"
    [[ $count -eq 2 ]]
}
