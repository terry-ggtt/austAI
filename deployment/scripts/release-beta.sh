#!/usr/bin/env bash
# Run from the trusted Git checkout over SSH. Only Agent code and signed APKs are accepted.
set -euo pipefail
umask 077
cd /opt/aust-ai
mode=$1 stage=$2 revision=$3 code=$4 digest=$5 previous=$6
[[ $stage =~ ^/home/ubuntu/qt-release-[[:alnum:]]{8}$ && $revision =~ ^[a-f0-9]{40}$ ]]
[[ $digest =~ ^[a-f0-9]{64}$ && $previous =~ ^[a-f0-9]{64}$ && $code =~ ^[1-9][0-9]{0,8}$ ]]
updates=/opt/aust-ai/beta-updates
url=https://43.143.94.32
http=(curl --noproxy '*' -fsS --connect-timeout 6 --max-time 100 --resolve 43.143.94.32:443:10.0.0.15)
prod=config/production.env
agent=aust-ai-production-agent-1
compose=(docker compose --project-name aust-ai-production --env-file "$prod" --env-file config/beta-access.env
         -f compose.yaml -f compose.production.yaml -f campus-integrations.yaml -f compose.beta-ip.yaml -f beta/public.compose.yaml)
hash() { sha256sum "$1" | cut -d' ' -f1; }
lock_release() {
    exec 9>/run/lock/aust-ai-release.lock
    flock -x -w 120 9
    python3 - "$updates/latest.json" "$code" "$previous" <<'PY'
import json,sys
m=json.load(open(sys.argv[1]))
if m['packageName']!='dev.austai.campus' or m['versionCode']!=int(sys.argv[2])-1 or m['sha256']!=sys.argv[3]:
    sys.exit("Production manifest changed. Recheck release base.")
PY
}
others() {
    docker ps --filter label=com.docker.compose.project=aust-ai-production --format '{{.Names}} {{.ID}}' |
        grep -v "^$agent " | sort
}
if [[ $mode == agent ]]; then
    archive=$stage/agent.tar.gz
    [[ $(hash "$archive") == "$digest" ]]
    old=$(docker inspect -f '{{.Image}}' "$agent")
    base=$(docker image inspect -f '{{index .RepoTags 0}}' "$old")
    [[ $base =~ ^aust-ai/agent:[a-zA-Z0-9._-]+$ ]]
    build=$(mktemp -d /opt/aust-ai/releases/agent-"${revision:0:8}"-XXXXXXXX)
    tar xzf "$archive" -C "$build" --no-same-owner
    [[ $(docker exec "$agent" sh -c 'tr -d "\r" < pyproject.toml' | sha256sum | cut -d' ' -f1) == "$(hash "$build/pyproject.toml")" ]] || {
        echo 'Agent dependencies changed. Build a fresh dependency image.' >&2
        exit 1
    }
    tag=aust-ai/agent:beta-$code-${revision:0:10}
    # Inherit only from the verified local runtime. Replace the entire module directory.
    [[ $(docker image inspect -f '{{.Id}}' "$base") == "$old" ]]
    docker build --network none --pull=false -q -t "$tag" -f - "$build" <<EOF
FROM $base
USER root
RUN rm -rf /app/app
COPY app /app/app
USER 10001:10001
LABEL org.opencontainers.image.revision="$revision"
EOF
    new=$(docker image inspect -f '{{.Id}}' "$tag")
    docker run --rm --network none --entrypoint python "$new" -c 'from app.main import create_app; from app.agent.fast_routes import schedule_call; from datetime import datetime,timezone; assert schedule_call("明天有什么课", datetime.now(timezone.utc))'
    bash scripts/backup.sh
    lock_release
    [[ $(docker inspect -f '{{.Image}} {{.State.Health.Status}}' "$agent") == "$old healthy" ]]
    snap=$(mktemp -d /opt/aust-ai/backups/cutover-agent-XXXXXXXX)
    cp -a "$prod" "$snap/production.env"
    printf '%s\n' "$old" "$new" >"$snap/images"
    echo "Agent rollback snapshot $snap"
    before=$(others)
    [[ $(printf '%s\n' "$before" | wc -l) == 5 ]]
    [[ $(grep -c '^AUST_AGENT_IMAGE=' "$prod") == 1 ]]
    tmp=$(mktemp config/.release-XXXXXXXX)
    sed "s|^AUST_AGENT_IMAGE=.*|AUST_AGENT_IMAGE=$new|" "$prod" >"$tmp"
    restart_agent() { "${compose[@]}" up -d --no-build --no-deps --force-recreate --wait --wait-timeout 75 agent; }
    rollback() {
        echo "Restoring $old" >&2
        cp -p "$snap/production.env" "$tmp"
        mv -Tf "$tmp" "$prod"
        restart_agent
    }
    trap rollback EXIT
    mv -Tf "$tmp" "$prod"
    "${compose[@]}" config --format json | python3 -c 'import json,sys; assert json.load(sys.stdin)["services"]["agent"]["image"]==sys.argv[1]' "$new"
    restart_agent
    [[ $(others) == "$before" && $(docker inspect -f '{{.Image}} {{.State.Health.Status}}' "$agent") == "$new healthy" ]]
    docker exec -i "$agent" python - <<'PY'
import json, urllib.request
for kind in ('application/json', 'text/event-stream'):
    req=urllib.request.Request('http://127.0.0.1:8001/api/v1/agent/chat',
        data=json.dumps({'question':'怎么手动加课啊？'}).encode(),
        headers={'Content-Type':'application/json','Accept':kind})
    with urllib.request.urlopen(req,timeout=12) as r:
        data=r.read().decode()
        assert 'no-store' in r.headers.get('Cache-Control','')
        if kind=='application/json':
            assert '预览' in json.loads(data)['answer']
        else:
            assert r.headers['Content-Type'].startswith(kind) and 'event: done' in data
PY
    "${http[@]}" "$url/api/v1/colleges" -o /dev/null
    [[ $("${http[@]}" -s -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{}' "$url/api/v1/agent/chat" 2>/dev/null || true) == 401 ]]
    trap - EXIT
    printf 'Agent healthy %s\n' "$new"
    rm -f -- "$archive"
elif [[ $mode == ota ]]; then
    lock_release
    [[ $(docker inspect -f '{{.State.Health.Status}}' "$agent") == healthy ]]
    [[ $(docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$agent") == "$revision" ]]
    apk=qingtu-$code-$digest.apk
    cd "$updates"
    [[ $(hash "$stage/$apk") == "$digest" ]]
    python3 - "$stage/latest.json" "$code" "$digest" "$stage/$apk" <<'PY'
import sys,json,os
m=json.load(open(sys.argv[1]))
if 'releaseNotes' in m:
    notes=m.pop('releaseNotes')
    if not isinstance(notes,str) or not 0<len(notes)<=240 or notes!=notes.strip():
        sys.exit("Invalid release notes")
size=os.stat(sys.argv[4]).st_size
n=int(sys.argv[2])
if not (0<size<=250000000 and m==dict(packageName="dev.austai.campus",versionCode=n,
         versionName="2.1.0-beta."+str(n-3),sha256=sys.argv[3],size=size)):
    sys.exit("Unexpected signed package metadata")
PY
    tmp=$(mktemp .apk-XXXXXXXX)
    install -m 0644 "$stage/$apk" "$tmp"
    [[ $(hash "$tmp") == "$digest" ]]
    mv -Tf "$tmp" "$apk"
    "${http[@]}" "$url/updates/beta/$apk" | sha256sum | grep -F "$digest"
    snap=$(mktemp -d /opt/aust-ai/backups/ota-XXXXXXXX)
    cp -a latest.json "$snap/latest.json"
    # Keep the public /download link on the same verified release as the app feed.
    if [[ -L latest.apk ]]; then cp -P latest.apk "$snap/latest.apk"; fi
    echo "Previous manifest $snap/latest.json"
    tmp=$(mktemp .manifest-XXXXXXXX)
    install -m 0644 "$stage/latest.json" "$tmp"
    restore_feed() {
        cp -p "$snap/latest.json" "$tmp"
        mv -Tf "$tmp" latest.json
        if [[ -L $snap/latest.apk ]]; then
            rm -f -- "$tmp.link"
            cp -P "$snap/latest.apk" "$tmp.link"
            mv -Tf "$tmp.link" latest.apk
        fi
    }
    trap restore_feed EXIT
    mv -Tf "$tmp" latest.json
    "${http[@]}" "$url/updates/beta/latest.json" | cmp - "$stage/latest.json"
    if [[ -L latest.apk ]]; then
        ln -s "$apk" "$tmp.link"
        mv -Tf "$tmp.link" latest.apk
        "${http[@]}" "$url/download" | sha256sum | grep -F "$digest"
    fi
    trap - EXIT
    echo "Published $url/updates/beta/$apk"
    rm -f -- "$stage/$apk" "$stage/latest.json"
else
    exit 2
fi
rmdir "$stage"
