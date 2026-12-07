#!/usr/bin/env bash
# Probe HTTPS egress without secrets. HTTP 401/403/404 can still prove transport reachability.
set -euo pipefail

if (( $# == 0 )); then
    set -- https://www.aust.edu.cn/ https://cxcy.aust.edu.cn/ \
        https://jwglyd.aust.edu.cn/app-ws/ws/app-service/ https://win.9xueqi.com/ \
        https://api.deepseek.com/ https://github.com/ https://registry-1.docker.io/v2/ \
        https://auth.docker.io/ https://mirror.ccs.tencentyun.com/v2/ https://public.ecr.aws/v2/
fi
for url in "$@"; do
    [[ $url =~ ^https://[[:alnum:].-]+(/[^[:space:]?#]*)?$ ]] || {
        echo 'Only HTTPS URLs with a hostname and optional path are allowed.' >&2
        exit 2
    }
done

# Probe one HTTPS URL. Returns failure for DNS, connection, TLS or HTTP-transport failure.
# HTTP status itself is reported separately. All requests bypass environment proxies.
probe() {
    local url=$1 host addresses values code=0
    host=${url#https://}
    host=${host%%/*}
    addresses=$(timeout 6 getent ahosts "$host" | awk '!seen[$1]++ {print $1}' | paste -sd, -) || true
    printf 'target=%s dns_addresses=%s\n' "$url" "${addresses:-none}"
    values=$(curl --silent --show-error --head --location --max-redirs 4 \
        --noproxy '*' --proto '=https' --proto-redir '=https' --connect-timeout 8 --max-time 15 \
        --output /dev/null --write-out \
        'http=%{http_code} remote_ip=%{remote_ip} dns_s=%{time_namelookup} tcp_s=%{time_connect} tls_s=%{time_appconnect} tls_verify=%{ssl_verify_result} first_byte_s=%{time_starttransfer} total_s=%{time_total} redirects=%{num_redirects}' \
        "$url" 2>/dev/null) || code=$?
    printf 'curl=%s %s\n' "$code" "$values"
    return "$code"
}

proxy_vars=()
for name in https_proxy http_proxy all_proxy HTTPS_PROXY HTTP_PROXY ALL_PROXY; do
    if [[ -n ${!name:-} ]]; then proxy_vars+=("$name"); fi
done
printf 'probe_mode=direct proxy_environment=%s\n' "${proxy_vars[*]:-unset}"
tmp=$(mktemp -d)
trap 'for file in "$tmp"/*.out; do [[ ! -f $file ]] || rm -f -- "$file"; done; rmdir -- "$tmp"' EXIT
pids=()
for url in "$@"; do
    index=${#pids[@]}
    probe "$url" >"$tmp/$index.out" &
    pids+=("$!")
done
failed=0
for index in "${!pids[@]}"; do
    if ! wait "${pids[index]}"; then failed=1; fi
    cat -- "$tmp/$index.out"
done
exit "$failed"
