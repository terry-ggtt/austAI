"""Windows release entry point for the QingTu Agent and signed Android beta."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from urllib.request import getproxies

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / 'android-app'
VERSION = APP / 'beta-version.json'
UPDATES = APP / 'artifacts/beta-updates'
HOST = 'ubuntu@43.143.94.32'
GATEWAY = 'https://43.143.94.32'
URL = GATEWAY + '/updates/beta/'
SSH = ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'IdentitiesOnly=yes',
       '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=15',
       '-o', f'UserKnownHostsFile={Path.home()}/.ssh/known_hosts_aust_ai_lighthouse',
       '-i', str(Path.home()/'.ssh/aust_ai_tencentos')]
CURL = ['curl.exe', '--noproxy', '*', '-fsS', '--connect-timeout', '10', '--max-time', '360']
PACKAGE = 'dev.austai.campus'


def require(ok, reason):
    if not ok:
        raise SystemExit(reason)


def run(*args, cwd=ROOT, capture=False, **kwargs):
    if capture:
        kwargs['stdout'] = subprocess.PIPE
    result = subprocess.run(args, cwd=cwd, check=True, **kwargs)
    if capture:
        return result.stdout.decode('utf-8').strip()


def check_step(label, *args, **kwargs):
    """Keep lengthy build and test output outside the chat. Never wrap the signing prompt."""
    logs = APP/'artifacts/logs'
    logs.mkdir(parents=True, exist_ok=True)
    log = logs/(label+'.log')
    with log.open('wb') as output:
        try:
            run(*args, stdout=output, stderr=subprocess.STDOUT, **kwargs)
        except subprocess.CalledProcessError:
            raise SystemExit(f'{label} failed. See {log}') from None
    print(f'{label} passed', flush=True)


def git(*args):
    # Use the existing Windows loopback proxy for Git only. No global configuration edits.
    proxy = getproxies().get('https', '')
    options = ['-c', 'http.proxy=' + proxy] if re.fullmatch(r'https?://127\.0\.0\.1:\d+', proxy) else []
    return run('git', *options, *args, capture=True)


def sha(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def version(code):
    return dict(versionName=f'2.1.0-beta.{code-3}', versionCode=code)


def validate(m):
    n = m['versionCode']
    require(type(n) is int and n > 5 and m['versionName'] == version(n)['versionName']
            and m['packageName'] == PACKAGE and re.fullmatch('[0-9a-f]{64}', m['sha256'])
            and 0 < m['size'] <= 250_000_000, 'Invalid QingTu beta manifest')
    return m


def live():
    return validate(json.loads(run(*CURL, '--retry', '3', URL+'latest.json', capture=True)))


def filename(m):
    return f"qingtu-{m['versionCode']}-{m['sha256']}.apk"


def target():
    v = json.loads(VERSION.read_text(encoding='utf-8'))
    if 'releaseNotes' in v:
        notes = v.pop('releaseNotes')
        require(isinstance(notes, str) and 0 < len(notes) <= 240 and notes.strip() == notes, 'Invalid release notes')
    require(v == version(v['versionCode']), 'Unexpected version file')
    return v['versionCode']


def clean():
    require(not git('status', '--porcelain', '--untracked-files=normal'), 'Review uncommitted files first')
    require(git('branch', '--show-current') == 'main', 'Use the reviewed release checkout on main')
    require(git('remote', 'get-url', 'origin') == 'https://github.com/terry-ggtt/austAI.git', 'Unexpected remote')
    return git('rev-parse', 'HEAD')


def unchanged_agent(rev):
    """Java and Agent may have separate cutovers. Verify each running service against its own source tree."""
    running = run('ssh', *SSH, HOST,
                  'sudo -n docker inspect --format \'{{.State.Health.Status}} {{index .Config.Labels "org.opencontainers.image.revision"}}\' '
                  'aust-ai-production-agent-1 aust-ai-production-java-1', capture=True).splitlines()
    require(len(running) == 2, 'Unverified backend revisions')
    for path, line in zip(('ai-service', 'backend-java'), running):
        require(re.fullmatch('healthy [0-9a-f]{40}', line), f'Unverified {path} revision or health')
        deployed = line.split()[1]
        git('merge-base', '--is-ancestor', deployed, rev)
        require(git('rev-parse', deployed+':'+path) == git('rev-parse', rev+':'+path),
                f'{path} differs from the deployed baseline. Review the backend release first.')
    return running[0].split()[1]


def prepare(app_only=False):
    rev = clean()
    git('fetch', 'origin', 'main')
    git('merge-base', '--is-ancestor', 'origin/main', rev)
    changed = git('diff', '--name-only', 'origin/main', rev).splitlines()
    require(not any(path.startswith(('backend-java/', 'notice_crawler/')) or
                    (path.startswith('deployment/') and path not in ('deployment/release_beta.py', 'deployment/scripts/release-beta.sh'))
                    or path == 'ai-service/pyproject.toml' for path in changed),
            'This update needs a separate backend, infrastructure or dependency release.')
    if app_only:
        unchanged_agent(rev)
    current = live()['versionCode']
    require(changed or target() == current+1, 'No new commits to release')
    require(target() in (current, current+1), 'Checkout and production are not consecutive')
    if target() == current:
        VERSION.write_text(json.dumps(version(current+1), separators=(',', ':'))+'\n', encoding='utf-8')
        git('commit', '-m', f'Bump QingTu beta to {current-2}', '--', 'android-app/beta-version.json')
    if not app_only:
        check_step('agent', sys.executable, '-m', 'pytest', '-q', '-m', 'not live_java and not live_llm', '--tb=short', cwd=ROOT/'ai-service')
    check_step('npm', 'npm.cmd', 'ci', '--prefer-offline', '--no-fund', '--no-audit', cwd=APP)
    for args in [('run', 'typecheck'), ('test',)]:
        check_step(args[-1], 'npm.cmd', *args, cwd=APP)
    env = dict(os.environ, AUST_ANDROID_PROFILE='beta', AUST_BETA_GATEWAY=GATEWAY,
               EXPO_NO_DOTENV='1', NODE_ENV='production', CI='1')
    check_step('prebuild', APP/'node_modules/.bin/expo.cmd', 'prebuild', '--platform', 'android', '--no-install', cwd=APP, env=env)
    gradle = APP/'android/app/build.gradle'
    text = gradle.read_text(encoding='utf-8')
    text, count = re.subn(r'(release\s*\{(?:\s*//[^\n]*\n)*\s*signingConfig )signingConfigs\.debug', r'\1null', text)
    require(count <= 1 and 'signingConfig null' in text, 'Check generated release signing configuration')
    gradle.write_text(text, encoding='utf-8')
    clean()
    gradle_bin = Path('D:/Android/AustGradle/gradle-9.3.1/bin/gradle.bat')
    check_step('apk', gradle_bin if gradle_bin.exists() else APP/'android/gradlew.bat',
               ':app:assembleRelease', '--no-daemon', '--max-workers=4', cwd=APP/'android',
               env=dict(env, AUST_PREPARE_UNSIGNED='1'))
    unsigned = APP/'android/app/build/outputs/apk/release/app-release-unsigned.apk'
    run(shutil.which('pwsh') or 'powershell.exe', '-NoProfile', '-File', APP/'Build-Beta.ps1',
        '-PreparedSha256', sha(unsigned), cwd=APP)


def upload(mode, revision, paths, digest, previous):
    stage = run('ssh', *SSH, HOST, 'mktemp -d /home/ubuntu/qt-release-XXXXXXXX', capture=True)
    require(re.fullmatch('/home/ubuntu/qt-release-[A-Za-z0-9]{8}', stage), 'Unexpected staging path')
    run('scp', '-q', *SSH, *paths, HOST+':'+stage+'/')
    command = f"sudo -n bash -s -- {mode} {stage} {revision} {target()} {digest} {previous['sha256']}"
    script = (ROOT/'deployment/scripts/release-beta.sh').read_bytes().replace(b'\r\n', b'\n')
    run('ssh', *SSH, HOST, command, input=script)


def deploy(rev, previous):
    with tempfile.TemporaryDirectory() as temp:
        archive = Path(temp)/'agent.tar.gz'
        git('-c', 'core.autocrlf=false', 'archive', '--format=tar.gz', '-o', str(archive), rev+':ai-service', 'app', 'pyproject.toml')
        upload('agent', rev, [archive], sha(archive), previous)


def verify(m):
    require(live() == m, 'Public manifest mismatch')
    url = URL+filename(m)
    # Exercise the same version comparison used by the Android app.
    # A .cmd wrapper can truncate multiline -e scripts and start a Node REPL on Windows.
    run('node', '--import', 'tsx', '-e', """
        const {createApi} = require('./src/api.ts');
        const m=JSON.parse(process.argv[1]);
        const api=createApi({java:'https://beta.example.test', agent:'https://beta.example.test'},
                            async () => Response.json(m));
        Promise.all([api.latestBetaUpdate(m.versionCode-1),api.latestBetaUpdate(m.versionCode)])
          .then(([older,current])=>{if(older?.sha256!==m.sha256 || current!==null) process.exit(1)});
    """, json.dumps(m), cwd=APP, stdin=subprocess.DEVNULL, timeout=30)
    response = run(*CURL, '-r', '0-31', '-o', os.devnull, '-w', '%{http_code}', url, capture=True)
    require(response == '206', 'Range download unavailable')
    with tempfile.TemporaryDirectory() as temp:
        download = Path(temp)/filename(m)
        for attempt in range(5):
            try:
                run(*CURL, '--retry', '3', '--retry-delay', '5', '-C', '-', '-o', download, url)
                break
            except subprocess.CalledProcessError:
                if attempt == 4:
                    raise
        require(download.stat().st_size == m['size'] and sha(download) == m['sha256'], 'Public APK mismatch')
    print('Verified public APK', url, m['size'], 'bytes')


def publish(agent_rev, previous):
    manifest = UPDATES/'latest.json'
    m = validate(json.loads(manifest.read_text(encoding='utf-8-sig')))
    require(m.get('releaseNotes') == json.loads(VERSION.read_text(encoding='utf-8')).get('releaseNotes'),
            'Release notes differ from the reviewed version')
    apk = UPDATES/filename(m)
    require(m['versionCode'] == target() and apk.stat().st_size == m['size'] and sha(apk) == m['sha256'],
            'Signed APK or version mismatch')
    sdk = Path(os.environ.get('ANDROID_HOME') or 'D:/Android/Sdk')/'build-tools/36.0.0'
    cert = run(sdk/'apksigner.bat', 'verify', '--verbose', '--print-certs', apk, capture=True)
    require('Verified using v2 scheme (APK Signature Scheme v2): true' in cert and
            'Signer #1 certificate SHA-256 digest: 172214bc28f647bbe641765efa9bac7d2231be9b7081017d1880d3d5316b2cb0' in cert,
            'Unexpected APK signer')
    info = run(sdk/'aapt.exe', 'dump', 'badging', apk, capture=True)
    require(info.startswith(f"package: name='{PACKAGE}' versionCode='{target()}' versionName='{m['versionName']}'")
            and 'application-debuggable' not in info, 'Unexpected APK manifest')
    upload('ota', agent_rev, [apk, manifest], m['sha256'], previous)
    verify(m)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('step', choices=['check', 'run', 'agent', 'ota', 'verify'], nargs='?', default='check')
    parser.add_argument('--app-only', action='store_true', help='Keep the verified unchanged Agent running')
    args = parser.parse_args()
    step = args.step
    require(not args.app_only or step in ('run', 'ota'), '--app-only requires run or ota')
    if step == 'run':
        prepare(args.app_only)
    previous = live()
    print('Production', previous['versionName'], 'checkout', version(target())['versionName'], flush=True)
    if step == 'check':
        return
    if step == 'verify':
        require(target() == previous['versionCode'], 'Unexpected live version')
        return verify(previous)
    rev = clean()
    require(target() == previous['versionCode']+1, 'Already published or production base changed')
    agent_rev = unchanged_agent(rev) if args.app_only else rev
    if step in ('agent', 'run') or args.app_only:
        git('push', 'origin', rev+':refs/heads/main')
    require(git('ls-remote', 'origin', 'refs/heads/main').split()[0] == rev, 'Remote HEAD changed')
    if step in ('agent', 'run') and not args.app_only:
        deploy(rev, previous)
    if step in ('ota', 'run'):
        publish(agent_rev, previous)


if __name__ == '__main__':
    main()
