#!/usr/bin/env bash
# Reload the running gateway after issuance or renewal. Keep the old workers if validation fails.
set -euo pipefail
[[ ${RENEWED_LINEAGE:-} == /etc/letsencrypt/live/qingtu-beta-ip ]] || exit 0
openssl x509 -in "$RENEWED_LINEAGE/cert.pem" -checkip 43.143.94.32 -noout | grep -F 'does match certificate'
docker exec aust-ai-production-gateway-1 nginx -t
docker exec aust-ai-production-gateway-1 nginx -s reload
