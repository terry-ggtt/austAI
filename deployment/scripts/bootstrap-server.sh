#!/usr/bin/env bash
# Prepare TencentOS host prerequisites without starting any application containers.
set -euo pipefail

if (( EUID != 0 )) || [[ $(uname -m) != x86_64 ]]; then
    echo 'TencentOS x86_64 and root are required.' >&2
    exit 1
fi
# shellcheck source=/dev/null
source /etc/os-release
[[ $ID == tencentos && $VERSION_ID == 4 ]] || { echo 'Expected TencentOS Server 4.' >&2; exit 1; }
exec 9>/run/lock/aust-ai-bootstrap.lock
flock -x 9

root=/opt/aust-ai
umask 027
for spec in ':0750' 'nginx:0750' 'nginx/tls:0700' 'config:0700' 'config/secrets:0700' \
    'data:0750' 'data/postgresql:0700' 'logs:0750' 'backups:0700' 'scripts:0750'; do
    part=${spec%:*}
    mode=${spec#*:}
    path=$root${part:+/$part}
    if [[ -L $path || ( -e $path && ! -d $path ) ]]; then
        echo "Unsafe deployment path: $path" >&2
        exit 1
    fi
    if [[ ! -d $path ]]; then
        install -d -m "$mode" -- "$path"
    elif [[ $(stat -c '%u:%a' -- "$path") != "0:${mode#0}" && $part != data/postgresql ]]; then
        echo "Existing directory requires review of owner or permissions: $path" >&2
        exit 1
    fi
done

swap=/swapfile
if ! swapon --noheadings --show=NAME | grep -Fxq "$swap"; then
    if [[ -z $(swapon --noheadings --show=NAME) ]]; then
        [[ ! -L $swap ]] || { echo 'Refusing symlink /swapfile.' >&2; exit 1; }
        if [[ ! -e $swap ]]; then
            fs=$(findmnt -n -o FSTYPE -T /)
            [[ $fs == xfs || $fs == ext4 ]] || { echo "Review swap support on $fs." >&2; exit 1; }
            available=$(df -B1 --output=avail / | tail -1)
            (( available >= 3221225472 )) || { echo 'Require at least 3 GiB free for swap.' >&2; exit 1; }
            (umask 077; set -o noclobber; : >"$swap")
            fallocate -l 2G "$swap"
            mkswap "$swap"
        fi
        [[ -f $swap && $(stat -c '%u:%a' -- "$swap") == 0:600 && $(blkid -p -s TYPE -o value "$swap") == swap ]] || {
            echo 'Existing /swapfile is not a root-owned 0600 swap file.' >&2
            exit 1
        }
        swapon "$swap"
    fi
fi
if swapon --noheadings --show=NAME | grep -Fxq "$swap"; then
    if ! awk '$1 == "/swapfile" && $3 == "swap" {found=1} END {exit !found}' /etc/fstab; then
        if awk '$1 == "/swapfile" {found=1} END {exit !found}' /etc/fstab; then
            echo 'Conflicting /swapfile entry in fstab.' >&2
            exit 1
        fi
        printf '\n/swapfile none swap sw 0 0\n' >> /etc/fstab
    fi
fi

tuning=/etc/sysctl.d/99-aust-ai.conf
if [[ -L $tuning || ( -e $tuning && ! -f $tuning ) ]]; then
    echo "Unsafe sysctl path: $tuning" >&2
    exit 1
fi
if [[ -f $tuning ]]; then
    if ! cmp -s "$tuning" <(printf '%s\n' vm.swappiness=10); then
        echo "Existing sysctl file requires review: $tuning" >&2
        exit 1
    fi
else
    (set -o noclobber; printf '%s\n' vm.swappiness=10 >"$tuning")
fi
if [[ $(sysctl -n vm.swappiness) != 10 ]]; then
    sysctl -p "$tuning"
fi

systemctl is-enabled docker
systemctl is-active docker
docker version --format 'Engine {{.Server.Version}}'
if ! docker compose version; then
    if dnf -q repoquery --available docker-compose-plugin --qf '%{name}' | grep -Fxq docker-compose-plugin; then
        dnf install -y docker-compose-plugin
    else
        version=v5.4.0
        asset=docker-compose-linux-x86_64
        base=https://github.com/docker/compose/releases/download/$version
        tmp=$(mktemp -d)
        trap 'rm -f -- "$tmp/$asset" "$tmp/checksums.txt" "$tmp/asset.sha256"; rmdir -- "$tmp"' EXIT
        curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --max-time 120 \
            "$base/$asset" -o "$tmp/$asset"
        curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --max-time 30 \
            "$base/checksums.txt" -o "$tmp/checksums.txt"
        printf '%s  %s\n' fa2598b6e5b7b2cecb3f99177fda42e80207c55c875aa8f0112af617895ac0d1 checksums.txt >"$tmp/asset.sha256"
        (cd "$tmp" && sha256sum --check --strict asset.sha256)
        awk -v file="$asset" '$2 == file || $2 == "*" file { print; count++ } END {exit count != 1}' \
            "$tmp/checksums.txt" >"$tmp/asset.sha256"
        (cd "$tmp" && sha256sum --check --strict asset.sha256)
        plugin=/usr/local/lib/docker/cli-plugins/docker-compose
        [[ ! -e $plugin && ! -L $plugin ]] || { echo "Existing plugin requires review: $plugin" >&2; exit 1; }
        install -D -m 0755 -- "$tmp/$asset" "$plugin"
    fi
fi
docker compose version
swapon --show
sysctl vm.swappiness
stat -c '%a %U:%G %n' "$root" "$root"/{nginx,config,data,logs,backups,scripts}
