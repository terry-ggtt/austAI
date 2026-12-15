#!/usr/bin/env bash
# Activate a separate SNI site without interrupting the IP certificate used by the app.
set -euo pipefail
umask 077
cd /opt/aust-ai
host=www.austai.top
apex=austai.top
tls=nginx/beta-ip
lineage=/etc/letsencrypt/live/qingtu-www
gateway=aust-ai-production-gateway-1
if [[ -f $tls/domains/www.conf && -f $tls/www.pem ]] &&
    openssl x509 -in "$tls/www.pem" -noout -checkhost "$apex" | grep -q 'does match certificate' &&
    openssl x509 -in "$tls/www.pem" -noout -checkend 1728000 >/dev/null; then
    exit 0
fi
# Never request a certificate for an unconfigured or misdirected domain.
for domain in "$host" "$apex"; do
    if [[ $(dig +short A "$domain" | sort -u) != 43.143.94.32 || -n $(dig +short AAAA "$domain") ]]; then
        echo "Waiting for $domain DNS"
        exit 0
    fi
done
exec 9>/run/lock/aust-ai-release.lock
flock -x -w 120 9
if [[ -n $(find /run -maxdepth 1 -name qingtu-www.attempt -mmin -360 -print -quit) ]]; then
    echo "Waiting before next ACME attempt"
    exit 0
fi
touch /run/qingtu-www.attempt
/opt/qingtu-certbot/bin/certbot certonly --non-interactive --agree-tos --keep-until-expiring \
    --webroot -w /var/lib/qingtu-acme --cert-name qingtu-www --expand -d "$host" -d "$apex"
for domain in "$host" "$apex"; do
    openssl verify -CApath /etc/ssl/certs -verify_hostname "$domain" \
        -untrusted "$lineage/chain.pem" "$lineage/cert.pem"
done
openssl x509 -in "$lineage/cert.pem" -noout -checkend 86400
# The gateway already mounts this root-only directory read-only. Swap a single PEM atomically.
tmp=$(mktemp -d "$tls/.www-XXXXXXXX")
install -d -m 0700 "$tls/domains"
if [[ -f $tls/www.pem ]]; then cp -p "$tls/www.pem" "$tmp/previous.pem"; fi
if [[ -f $tls/domains/www.conf ]]; then cp -p "$tls/domains/www.conf" "$tmp/previous.conf"; fi
restore() {
    if [[ -f $tmp/previous.pem ]]; then mv -f "$tmp/previous.pem" "$tls/www.pem"; else rm -f "$tls/www.pem"; fi
    if [[ -f $tmp/previous.conf ]]; then mv -f "$tmp/previous.conf" "$tls/domains/www.conf"; else rm -f "$tls/domains/www.conf"; fi
    docker exec "$gateway" nginx -t && docker exec "$gateway" nginx -s reload
}
trap restore EXIT
cat "$lineage/fullchain.pem" "$lineage/privkey.pem" > "$tmp/www.pem"
mv -f "$tmp/www.pem" "$tls/www.pem"
install -m 0600 beta/www.conf "$tmp/www.conf"
mv -f "$tmp/www.conf" "$tls/domains/www.conf"
docker exec "$gateway" nginx -t
docker exec "$gateway" nginx -s reload
curl --noproxy '*' --retry 5 --retry-delay 1 --retry-all-errors --max-time 8 \
    --resolve "$host:443:10.0.0.15" -fsS "https://$host/" | cmp - beta-updates/site/index.html
[[ $(curl --noproxy '*' --retry 5 --retry-all-errors --max-time 8 --resolve "$apex:443:10.0.0.15" \
    -fsS -o /dev/null -w '%{http_code} %{redirect_url}' "https://$apex/download") == "308 https://$host/download" ]]
trap - EXIT
rm -f "$tmp/previous.pem" "$tmp/previous.conf" /run/qingtu-www.attempt
rmdir "$tmp"
echo "Verified https://$host/"
