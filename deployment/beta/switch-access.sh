#!/usr/bin/env bash
# open ENV switches an already validated release to its approved HTTPS binding; close ENV restores loopback.
# check ENV renders both configurations without starting containers or touching firewall rules.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
source "$here/scripts/production-common.sh"
[[ $# == 2 && ( $1 == check || $1 == open || $1 == close ) ]] || exit 2
mode=$1
configure_production "$2"
export AUST_BIND_ADDRESS=127.0.0.1 AUST_HTTPS_PORT=443
base=("${compose[@]}")
beta=("${base[@]}" -f "$here/compose.beta-ip.yaml")
private() {
    # Restore the baseline binding and original TLS directory; take ingress offline on error.
    "${base[@]}" up -d --no-build --pull never --no-deps --force-recreate --wait --wait-timeout 180 java agent gateway || {
        "${base[@]}" stop gateway
        return 1
    }
}
if [[ $mode == close ]]; then
    exec 9>/run/lock/aust-ai-release.lock
    flock -x 9
    if [[ $(docker port "$("${base[@]}" ps -q java)" 443/tcp) == 127.0.0.1:443 ]]; then
        "${beta[@]}" stop acme-challenge
        exit 0
    fi
    # Close first; preserve the running binaries even if the release env was edited since cutover.
    "${base[@]}" stop gateway
    export AUST_JAVA_IMAGE=$(docker inspect -f '{{.Image}}' "$("${base[@]}" ps --all -q java)")
    export AUST_AGENT_IMAGE=$(docker inspect -f '{{.Image}}' "$("${base[@]}" ps --all -q agent)")
    [[ $AUST_JAVA_IMAGE =~ ^sha256:[0-9a-f]{64}$ && $AUST_AGENT_IMAGE =~ ^sha256:[0-9a-f]{64}$ ]]
    "${beta[@]}" stop acme-challenge
    private
    exit
fi
"${base[@]}" config --format json | python3 -c '
import json,sys
s=json.load(sys.stdin)["services"]
bindings=[(k,p.get("host_ip"),p["target"],str(p["published"])) for k,v in s.items() for p in v.get("ports",[])]
if bindings != [("java","127.0.0.1",443,"443")]: sys.exit("Rollback must restore loopback HTTPS only")
'
public=("${beta[@]}" -f "$here/beta/public.compose.yaml")
"${public[@]}" config --quiet
"${public[@]}" config --format json | python3 -c '
import json,sys,ipaddress
s=json.load(sys.stdin)["services"]
bind=ipaddress.IPv4Address(sys.argv[1])
if bind.is_unspecified or bind.is_loopback or bind.is_multicast: sys.exit("Select the specific authorized host NIC")
for name,v in s.items():
    for p in v.get("ports",[]):
        if name=="acme-challenge" and p["target"]==80 and (p["host_ip"]=="127.0.0.1" or (p["host_ip"]==str(bind) and str(p["published"])=="80")): continue
        if (name,p["target"],str(p["published"]),p["host_ip"])!=("java",443,"443",str(bind)): sys.exit("Unexpected published port")
' "$QINGTU_PUBLIC_BIND"
[[ $mode == open ]] || exit 0
[[ ${QINGTU_PUBLIC_APPROVED:-} == yes && $QINGTU_GATEWAY_IMAGE =~ ^sha256:[0-9a-f]{64}$ ]] || exit 2
exec 9>/run/lock/aust-ai-release.lock
flock -x 9
verify_release_images
for service in java agent; do
    configured=$("${base[@]}" config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["services"][sys.argv[1]]["image"])' "$service")
    actual=$(docker inspect -f '{{.Image}}' "$("${base[@]}" ps -q "$service")")
    [[ $(docker image inspect -f '{{.Id}}' "$configured") == "$actual" ]] || { echo "Validate $service release privately first" >&2; exit 1; }
done
openssl verify -CApath /etc/ssl/certs -untrusted /etc/letsencrypt/live/qingtu-beta-ip/chain.pem -verify_ip 43.143.94.32 /etc/letsencrypt/live/qingtu-beta-ip/cert.pem
openssl x509 -in /etc/letsencrypt/live/qingtu-beta-ip/cert.pem -noout -checkend 86400
if ! "${public[@]}" up -d --no-build --pull never --no-deps --force-recreate --wait --wait-timeout 180 java agent gateway ||
   [[ $(curl --silent --show-error --noproxy '*' --max-time 10 --connect-to "43.143.94.32:443:$QINGTU_PUBLIC_BIND:443" -o /dev/null -w '%{http_code}' https://43.143.94.32/api/v1/colleges) != 200 ]]; then
    "${base[@]}" stop gateway
    private
    exit 1
fi
