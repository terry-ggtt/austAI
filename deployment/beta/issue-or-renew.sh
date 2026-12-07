#!/usr/bin/env bash
# After approval only. First run obtains the IP cert, subsequent runs renew when due.
set -euo pipefail
ip=43.143.94.32
webroot=/var/lib/qingtu-acme
: "${ACME_EMAIL:?set the administrator email on the host}"
command -v certbot >/dev/null
dpkg --compare-versions "$(certbot --version | awk '{print $2}')" ge 5.4
certbot certonly --non-interactive --agree-tos --email "$ACME_EMAIL" --preferred-profile shortlived --webroot --webroot-path "$webroot" --cert-name qingtu-beta-ip --ip-address "$ip" --keep-until-expiring --deploy-hook /opt/aust-ai/beta/reload-ip-cert.sh
