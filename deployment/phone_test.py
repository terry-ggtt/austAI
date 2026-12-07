"""Windows USB launcher: isolated persistent test data, owned processes, no school actions.

Start installs/opens the local APK after explicit invocation; prepare builds without touching
a device. Runtime secrets are Windows-user protected and never placed in command arguments.
"""
from __future__ import annotations

import argparse
import base64
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
import urllib.request
import uuid

ROOT = Path(__file__).resolve().parents[1]
JAVA = ROOT / 'backend-java/backend-java'
ANDROID = ROOT / 'android-app'
PYTHON = ROOT / 'ai-service/.venv/Scripts/python.exe'
PACKAGE = 'dev.austai.campus.local'
OWNER = hashlib.sha256((str(ROOT).lower() + os.environ.get('USERPROFILE', '')).encode()).hexdigest()[:12]
RUNTIME = Path(os.environ.get('LOCALAPPDATA', str(ROOT))) / 'AustAI/phone-launcher' / OWNER
LABEL = 'dev.austai.phone-launcher'
DB = f'aust-phone-{OWNER}-db'
REDIS = f'aust-phone-{OWNER}-redis'
APK = ANDROID / 'artifacts/AUST-AI-Phone-Test-local.apk'


class LaunchError(Exception):
    """Safe, actionable message that can be shown without native command output."""


def run(args, *, env=None, cwd=None, timeout=60, log=None):
    """Run argument list with optional env/cwd and timeout; return stdout, or safe error.

    log redirects build output to a file. Native stdout/stderr are otherwise captured privately.
    Never include args or captured output in exceptions, as they may contain private values.
    """
    try:
        if log:
            with Path(log).open('w', encoding='utf8') as stream:
                result = subprocess.run([str(x) for x in args], cwd=cwd, env=env, timeout=timeout,
                                        stdout=stream, stderr=subprocess.STDOUT,
                                        creationflags=subprocess.CREATE_NO_WINDOW)
        else:
            result = subprocess.run([str(x) for x in args], cwd=cwd, env=env, timeout=timeout,
                                    capture_output=True, encoding='utf8', errors='replace',
                                    creationflags=subprocess.CREATE_NO_WINDOW)
        if result.returncode:
            raise LaunchError('步骤执行失败。' + (f'构建日志：{log}' if log else '请检查依赖、连接或本轮服务日志。'))
        return '' if log else result.stdout.strip()
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise LaunchError('启动依赖缺失或操作超时；请检查环境后重试。') from exc


def powershell(script, env=None):
    """Run fixed PowerShell script using env for variable/private data; return captured stdout."""
    child_env = dict(os.environ if env is None else env)
    # A parent PowerShell 7 session may point Windows PowerShell 5 at incompatible modules.
    child_env.pop('PSModulePath', None)
    return run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command',
                "$ErrorActionPreference='Stop'; " + script], env=child_env)


def read_json(path, default=None):
    """Read path's JSON; return default only when absent, reject damaged state safely."""
    try:
        return json.loads(Path(path).read_text(encoding='utf8'))
    except FileNotFoundError:
        return default
    except (ValueError, OSError) as exc:
        raise LaunchError('启动状态文件损坏，请保留文件并检查，勿删除数据库或密钥。') from exc


def write_json(path, value):
    """Atomically write nonsensitive value to path; callers must exclude credentials."""
    path = Path(path)
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding='utf8')
    temp.replace(path)


@contextmanager
def launcher_lock():
    """Hold a Windows byte lock for this launcher; release on exit, including exceptions."""
    import msvcrt
    RUNTIME.mkdir(parents=True, exist_ok=True)
    with (RUNTIME / 'launcher.lock').open('a+b') as stream:
        stream.seek(0); stream.write(b'0'); stream.flush(); stream.seek(0)
        try:
            msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError as exc:
            raise LaunchError('另一个启动/停止操作正在运行，请等待那个窗口完成。') from exc
        try:
            yield
        finally:
            stream.seek(0); msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)


def find_jdk(major):
    """Return an installed JDK home matching major; fail without downloading runtimes."""
    candidates = [Path(os.environ.get('JAVA_HOME', '_missing_'))]
    candidates += sorted((Path.home() / '.jdks').glob('*'), reverse=True)
    for home in candidates:
        release = home / 'release'
        if (home / 'bin/java.exe').is_file() and release.is_file():
            if f'JAVA_VERSION="{major}.' in release.read_text(encoding='utf8'):
                return home
    raise LaunchError(f'未找到 JDK {major}，请安装到用户 .jdks 或设置 JAVA_HOME。')


def sdk_path():
    """Return Android SDK with adb; search explicit env then this workspace's known installation."""
    for candidate in [os.environ.get('ANDROID_HOME'), os.environ.get('ANDROID_SDK_ROOT'), 'D:/Android/Sdk']:
        if candidate and (Path(candidate) / 'platform-tools/adb.exe').is_file():
            return Path(candidate)
    raise LaunchError('未找到 Android SDK，请设置 ANDROID_HOME。')


def fingerprint():
    """Hash only build inputs plus launcher; do not read .env, dependencies, or private artifacts."""
    paths = [Path(__file__), JAVA / 'pom.xml', JAVA / 'mvnw.cmd']
    paths += list((JAVA / '.mvn').rglob('*'))
    paths += list((JAVA / 'src/main').rglob('*'))
    for folder in ['src', 'assets', 'plugins']:
        paths += list((ANDROID / folder).rglob('*'))
    paths += [p for p in ANDROID.iterdir() if p.is_file() and p.suffix in {'.json', '.js', '.ts', '.tsx'}]
    digest = hashlib.sha256()
    for path in sorted(p for p in paths if p.is_file()):
        digest.update(path.relative_to(ROOT).as_posix().encode())
        digest.update(path.read_bytes())
    return digest.hexdigest()


def build_backend(jar, env):
    """Package the Java service outside the working tree and copy the result to jar.

    jar is the launcher's cached artifact path. env supplies the selected JDK.
    A packaging failure propagates and leaves the cached artifact untouched.
    """
    # A running Windows JVM can keep the working tree's target JAR open.
    with TemporaryDirectory(prefix='java-build-', dir=RUNTIME) as directory:
        staging = Path(directory)
        for name in ('pom.xml', 'mvnw.cmd'):
            shutil.copy2(JAVA / name, staging / name)
        shutil.copytree(JAVA / '.mvn', staging / '.mvn')
        shutil.copytree(JAVA / 'src/main', staging / 'src/main')
        run([staging / 'mvnw.cmd', '-B', '-Dmaven.test.skip=true', 'package'],
            cwd=staging, env=env, timeout=900, log=RUNTIME / 'build-java.log')
        shutil.copy2(staging / 'target/backend-java-0.0.1-SNAPSHOT.jar', jar)


def build():
    """Build/cache matching Java and USB-only APK, verify package/signature, return build identity.

    Java and Android builds use isolated directories. Existing APKs are preserved.
    Builds do not execute the school's APIs, start services, or contact a phone.
    """
    identity = fingerprint()
    jar = RUNTIME / 'backend.jar'
    previous = read_json(RUNTIME / 'build.json', {})
    if (previous.get('source') == identity and jar.is_file() and APK.is_file()
            and previous.get('jar') == hashlib.sha256(jar.read_bytes()).hexdigest()
            and previous.get('apk') == hashlib.sha256(APK.read_bytes()).hexdigest()):
        print('安装包与当前源码一致，复用已验证的构建。', flush=True)
        return identity
    print('正在准备最新版后端与 USB 安装包；首次构建需要几分钟。', flush=True)
    env = os.environ.copy()
    env.update(JAVA_HOME=str(find_jdk(21)))
    build_backend(jar, env)
    sdk = sdk_path()
    env.update(JAVA_HOME=str(find_jdk(17)), ANDROID_HOME=str(sdk), ANDROID_SDK_ROOT=str(sdk),
               AUST_ANDROID_PROFILE='local', EXPO_NO_DOTENV='1', CI='1',
               EXPO_PUBLIC_USB_JAVA_URL='http://127.0.0.1:8081',
               EXPO_PUBLIC_USB_AGENT_URL='http://127.0.0.1:8001',
               EXPO_PUBLIC_EMULATOR_JAVA_URL='http://10.0.2.2:8081',
               EXPO_PUBLIC_EMULATOR_AGENT_URL='http://10.0.2.2:8001')
    node = shutil.which('node')
    if not node or not (ANDROID / 'node_modules/expo/bin/cli').is_file():
        raise LaunchError('缺少 Node.js 或 Android 项目依赖，请先完成 npm ci。')
    # IDEs/antivirus may hold the workspace's native build files open. Generate elsewhere;
    # never recursively delete or regenerate the user's android directory.
    # Gradle/Expo require the native project and resolved node_modules on the same drive.
    staging = ANDROID / '.phone-build' / identity[:16]
    staging.mkdir(parents=True, exist_ok=True)
    for folder in ['src', 'assets', 'plugins']:
        shutil.copytree(ANDROID / folder, staging / folder, dirs_exist_ok=True)
    for source in ANDROID.iterdir():
        if source.is_file() and source.suffix in {'.json', '.js', '.ts', '.tsx'}:
            shutil.copy2(source, staging / source.name)
    if not (staging / 'node_modules').exists():
        powershell("New-Item -ItemType Junction -Path $env:AUST_LINK_PATH -Target $env:AUST_LINK_TARGET | Out-Null",
                   {**os.environ, 'AUST_LINK_PATH': str(staging / 'node_modules'), 'AUST_LINK_TARGET': str(ANDROID / 'node_modules')})
    if not (staging / 'metro.config.js').exists():
        (staging / 'metro.config.js').write_text(
            "const {getDefaultConfig}=require('expo/metro-config');\n"
            "const fs=require('node:fs'); const path=require('node:path');\n"
            "const config=getDefaultConfig(__dirname);\n"
            "config.watchFolders=[fs.realpathSync(path.join(__dirname,'node_modules'))];\n"
            "module.exports=config;\n", encoding='utf8')
    cached = Path('D:/Android/AustGradle/gradle-9.3.1/bin/gradle.bat')
    run([node, ANDROID / 'node_modules/expo/bin/cli', 'prebuild', '--platform', 'android', '--no-install'],
        cwd=staging, env=env, timeout=180, log=RUNTIME / 'build-prebuild.log')
    gradle = cached if cached.is_file() else staging / 'android/gradlew.bat'
    android_log = RUNTIME / 'build-android.log'
    task = [gradle, ':app:assembleRelease', '-PreactNativeArchitectures=arm64-v8a,x86_64', '--no-daemon']
    try:
        run([*task, '--offline'], cwd=staging / 'android', env=env, timeout=1200, log=android_log)
    except LaunchError:
        if 'available for offline mode' not in android_log.read_text(encoding='utf8', errors='replace'):
            raise
        run(task, cwd=staging / 'android', env=env, timeout=1200, log=android_log)
    generated = staging / 'android/app/build/outputs/apk/release/app-release.apk'
    build_tools = sorted((sdk / 'build-tools').iterdir(), reverse=True)
    tool = next((p for p in build_tools if (p / 'aapt.exe').is_file() and (p / 'apksigner.bat').is_file()), None)
    if tool is None:
        raise LaunchError('SDK缺少aapt/apksigner，无法验证安装包。')
    badging = run([tool / 'aapt.exe', 'dump', 'badging', generated])
    if f"package: name='{PACKAGE}'" not in badging:
        raise LaunchError('构建不是 USB 本地测试包，已停止安装。')
    run([tool / 'apksigner.bat', 'verify', generated], env=env)
    APK.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(generated, APK)
    write_json(RUNTIME / 'build.json', {'source': identity, 'jar': hashlib.sha256(jar.read_bytes()).hexdigest(),
                                      'apk': hashlib.sha256(APK.read_bytes()).hexdigest()})
    return identity


def device_rows(output):
    """Parse adb devices output into (serial,state); omit headers and daemon diagnostics."""
    rows = []
    for line in output.splitlines():
        parts = line.split()
        if len(parts) >= 2 and parts[1] in {'device', 'offline', 'unauthorized', 'recovery', 'sideload', 'no'}:
            rows.append((parts[0], parts[1]))
    return rows


def select_device(adb, requested=None, *, wait_seconds=0):
    """Return the authorized physical device serial after a bounded connection wait.

    adb is the SDK executable, requested pins an optional serial, and wait_seconds
    allows USB enumeration and phone-side authorization to complete. Ambiguous or
    non-Android launch modes fail without installing or changing device settings.
    """
    deadline = time.monotonic() + wait_seconds
    while True:
        rows = device_rows(run([adb, 'devices'], timeout=5))
        physical = [(serial, status) for serial, status in rows if not serial.startswith('emulator-')]
        if requested:
            physical = [(serial, status) for serial, status in physical if serial == requested]
        if len(physical) > 1:
            raise LaunchError('检测到多台手机，请只保留目标手机，或通过 --serial 指定。')
        reason = ('指定的手机还未连接。请检查设备地址或重新连接。' if requested else
                  'ADB 仍未发现手机。请解锁手机并确认 USB 调试已开启，再检查数据线和电脑 USB 接口。')
        if physical:
            serial, status = physical[0]
            if status == 'device':
                try:
                    is_emulator = run([adb, '-s', serial, 'shell', 'getprop', 'ro.kernel.qemu'], timeout=5)
                except LaunchError:
                    reason = '手机连接在检测期间中断。请保持手机解锁并重新连接。'
                else:
                    if is_emulator == '1':
                        raise LaunchError('当前连接是模拟器，请连接实体 Android 手机。')
                    return serial
            elif status == 'unauthorized':
                reason = '已检测到手机，正在等待授权。请解锁手机并点选「允许 USB 调试」。'
            elif status == 'offline':
                reason = '手机处于离线状态。请保持解锁并重新连接。'
            else:
                raise LaunchError('手机当前无法进入 Android 调试。请正常开机后再连接。')
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise LaunchError(reason)
        time.sleep(min(1, remaining))


def docker_ready():
    """Start hidden Docker Desktop if required and wait boundedly for its daemon."""
    try:
        run(['docker', 'info', '--format', '{{.ServerVersion}}'], timeout=10)
        return
    except LaunchError:
        desktop = Path(os.environ.get('ProgramFiles', 'C:/Program Files')) / 'Docker/Docker/Docker Desktop.exe'
        if not desktop.is_file():
            raise LaunchError('请先安装并启动 Docker Desktop。')
        powershell("Start-Process -FilePath $env:AUST_DESKTOP_PATH -WindowStyle Hidden",
                   {**os.environ, 'AUST_DESKTOP_PATH': str(desktop)})
    deadline = time.monotonic() + 150
    while time.monotonic() < deadline:
        try:
            run(['docker', 'info', '--format', '{{.ServerVersion}}'], timeout=8)
            return
        except LaunchError:
            time.sleep(2)
    raise LaunchError('Docker 尚未就绪，请打开 Docker Desktop 检查后重试。')


def container_exists(name):
    """Return whether exact name exists; propagate daemon failures instead of assuming absence."""
    return name in run(['docker', 'ps', '-a', '--format', '{{.Names}}']).splitlines()


def private_config():
    """Load/create DPAPI-protected test DB/key values; refuse key replacement for an existing DB."""
    path = RUNTIME / 'secrets.dpapi'
    env = {**os.environ, 'AUST_PRIVATE_PATH': str(path)}
    if not path.exists():
        if container_exists(DB):
            raise LaunchError('联调数据库已存在但其加密配置缺失；请恢复原Windows用户配置，不要重置数据库。')
        value = {'password': secrets.token_urlsafe(32), 'key': base64.b64encode(secrets.token_bytes(32)).decode()}
        env['AUST_PRIVATE_PAYLOAD'] = json.dumps(value)
        powershell("Add-Type -AssemblyName System.Security; "
                   "$b=[Text.Encoding]::UTF8.GetBytes($env:AUST_PRIVATE_PAYLOAD); "
                   "$v=[Security.Cryptography.ProtectedData]::Protect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); "
                   "[IO.File]::WriteAllBytes($env:AUST_PRIVATE_PATH,$v)", env)
        return value
    raw = powershell("Add-Type -AssemblyName System.Security; "
                     "$b=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($env:AUST_PRIVATE_PATH),"
                     "$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Text.Encoding]::UTF8.GetString($b)", env)
    try:
        value = json.loads(raw)
        if len(value['password']) < 32 or len(base64.b64decode(value['key'], validate=True)) != 32:
            raise ValueError()
        return value
    except (ValueError, KeyError, TypeError) as exc:
        raise LaunchError('无法读取本Windows用户的联调加密配置，请保留原文件。') from exc


def ensure_container(name, args, env=None):
    """Create labeled container with args or start matching owned one; return loopback mapped port."""
    if container_exists(name):
        owner = run(['docker', 'inspect', '--format', '{{index .Config.Labels "' + LABEL + '"}}', name])
        if owner != OWNER:
            raise LaunchError('同名容器不属于此启动器，已停止操作。')
        run(['docker', 'start', name])
    else:
        run(['docker', 'run', '-d', '--name', name, '--label', LABEL + '=' + OWNER, *args], env=env, timeout=180)
    inside = '5432/tcp' if name == DB else '6379/tcp'
    mapping = run(['docker', 'port', name, inside])
    if not mapping.startswith('127.0.0.1:') or '\n' in mapping:
        raise LaunchError('联调容器端口不是单一回环映射，已停止操作。')
    return int(mapping.rsplit(':', 1)[1])


def unused_port():
    """Return an unused loopback port; readiness checks catch any bind race after release."""
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


def http_json(url, *, payload=None, token=None):
    """GET JSON or POST payload to local URL; optional import token stays in headers, never logs."""
    headers = {'Content-Type': 'application/json'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    data = None if payload is None else json.dumps(payload).encode()
    request = urllib.request.Request(url, data=data, headers=headers)
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request, timeout=3) as response:
        return json.load(response)


def healthy(state):
    """Return true only for database-aware Java readiness plus Agent readiness in state."""
    try:
        java = f"http://127.0.0.1:{state['java_port']}"
        return (http_json(java + '/api/health').get('service') == 'aust-ai-backend'
                and http_json(java + '/actuator/health').get('status') == 'UP'
                and http_json(f"http://127.0.0.1:{state['agent_port']}/health").get('status') == 'UP')
    except Exception:
        return False


def owned_process(item, stop=False):
    """Check pid against expected marker/executable; optionally terminate only that matched process."""
    if not isinstance(item.get('pid'), int) or not isinstance(item.get('marker'), str):
        return False
    if len(item['marker']) != 32 or any(c not in '0123456789abcdef' for c in item['marker']):
        return False
    if item.get('exe') not in {'java.exe', 'python.exe'}:
        return False
    env = {**os.environ, 'AUST_OWNED_PID': str(item['pid']), 'AUST_OWNED_MARKER': item['marker'],
           'AUST_OWNED_EXE': item['exe']}
    script = "$p=Get-CimInstance Win32_Process -Filter ('ProcessId = '+$env:AUST_OWNED_PID); "
    script += "if ($p -and $p.Name -eq $env:AUST_OWNED_EXE -and $p.CommandLine.Contains($env:AUST_OWNED_MARKER)) { "
    if stop:
        script += "$r=Invoke-CimMethod -InputObject $p -MethodName Terminate; if ($r.ReturnValue -ne 0) { throw 'Stop failed' }; "
    script += "'owned' }"
    return powershell(script, env) == 'owned'


def stop_processes(state):
    """Stop only marker-verified processes from state; never kill by port or process name."""
    for item in reversed(state.get('processes', [])):
        owned_process(item, stop=True)


def spawn(args, env, log, marker):
    """Launch hidden owned child with redirected log; return nonsecret identity for durable cleanup."""
    with log.open('w', encoding='utf8') as stream:
        process = subprocess.Popen([str(a) for a in args], env=env, cwd=ROOT,
                                   stdin=subprocess.DEVNULL, stdout=stream, stderr=subprocess.STDOUT,
                                   creationflags=subprocess.CREATE_NO_WINDOW | subprocess.DETACHED_PROCESS)
    return {'pid': process.pid, 'marker': marker, 'exe': Path(args[0]).name}


def seed_public_notices(port, token):
    """Import only already-captured official public samples into the launcher's own Java database."""
    sys.path.insert(0, str(ROOT))
    from notice_crawler.crawler import parse_list, parse_detail
    from notice_crawler.import_client import to_wire
    evidence = ROOT / 'crawler_evidence/agent-upgrade'
    records = []
    for source in read_json(evidence / 'verified_sources.json', []):
        if source['status'] != 'VERIFIED_SAMPLE':
            continue
        rows, _ = parse_list((evidence / source['code'] / 'list.html').read_bytes(),
                             source['verified_list_url'], source['rules'])
        row = next(row for row in rows if row['detail_url'] == source['detail_url'])
        row.update(parse_detail((evidence / source['code'] / 'detail.html').read_bytes(),
                                source['detail_url'], source['rules']))
        records.append(to_wire(row, len(records)))
    if not records:
        raise LaunchError('缺少已核验的公开公告样本，未伪装为空库已就绪。')
    http_json(f'http://127.0.0.1:{port}/internal/v1/notices/import', payload={'notices': records}, token=token)
    return len(records)


def agent_env(port, redis_port=None, offline=False):
    """Return Agent environment for Java port/optional Redis; offline selects explicit rules mode."""
    env = os.environ.copy()
    env.update(AUST_AGENT_JAVA_BASE_URL=f'http://127.0.0.1:{port}',
               AUST_AGENT_ENVIRONMENT='development' if offline else 'production',
               AUST_AGENT_LLM_PROVIDER='disabled' if offline else 'deepseek', PYTHONUTF8='1')
    if offline:
        env['AUST_AGENT_VISION_PROVIDER'] = 'disabled'
    if redis_port:
        env['AUST_AGENT_REDIS_URL'] = f'redis://127.0.0.1:{redis_port}/0'
    else:
        env['AUST_AGENT_REDIS_URL'] = ''
    return env


def start_services(build_id, offline=False):
    """Start/reuse dedicated DB/Redis/Java/Agent; save cleanup state before waiting for health.

    offline disables real school integrations and model for local smoke checks. No school
    login or enrollment is submitted here. Existing user databases are never migrated.
    """
    previous = read_json(RUNTIME / 'state.json', {})
    if (previous.get('build') == build_id and previous.get('offline') == offline
            and previous.get('ready') and all(owned_process(p) for p in previous.get('processes', []))
            and healthy(previous)):
        print('复用本启动器已就绪的服务。', flush=True)
        return previous
    if previous:
        stop_processes(previous)
    run([PYTHON, '-X', 'utf8', __file__, 'worker-check'], env=agent_env(1, offline=offline))
    docker_ready()
    private = private_config()
    db_port = ensure_container(DB, ['-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_USER=aust',
        '-e', 'POSTGRES_DB=aust_ai', '-p', '127.0.0.1::5432', '-v', DB + ':/var/lib/postgresql/data',
        'postgres:17-alpine'], {**os.environ, 'POSTGRES_PASSWORD': private['password']})
    redis_port = ensure_container(REDIS, ['-p', '127.0.0.1::6379', 'redis:7-alpine',
        'redis-server', '--save', '', '--appendonly', 'no', '--maxmemory', '128mb', '--maxmemory-policy', 'volatile-lru'])
    ready = False
    for _ in range(45):
        try:
            run(['docker', 'exec', DB, 'pg_isready', '-U', 'aust', '-d', 'aust_ai'])
            run(['docker', 'exec', REDIS, 'redis-cli', 'ping'])
            ready = True
            break
        except LaunchError:
            time.sleep(1)
    if not ready:
        raise LaunchError('独立联调数据库/Redis未就绪，请检查Docker。')
    marker = uuid.uuid4().hex
    java_port, agent_port = unused_port(), unused_port()
    while agent_port == java_port:
        agent_port = unused_port()
    state = {'build': build_id, 'offline': offline, 'java_port': java_port, 'agent_port': agent_port,
             'processes': [], 'ready': False}
    token = secrets.token_urlsafe(32)
    env = {k: v for k, v in os.environ.items() if not k.startswith(('AUST_', 'SPRING_'))}
    env.update(AUST_DB_URL=f'jdbc:postgresql://127.0.0.1:{db_port}/aust_ai', AUST_DB_USER='aust',
               AUST_DB_PASSWORD=private['password'], AUST_SECOND_CLASSROOM_TOKEN_KEY=private['key'],
               AUST_ACADEMIC_ENABLED=str(not offline).lower(), AUST_SECOND_CLASSROOM_ENABLED=str(not offline).lower(),
               AUST_NOTICE_IMPORT_TOKEN=token, SPRING_FLYWAY_ENABLED='true')
    try:
        # Keep the running jar independent from the next Maven/package operation.
        running_jar = RUNTIME / 'running-backend.jar'
        shutil.copy2(RUNTIME / 'backend.jar', running_jar)
        state['processes'].append(spawn([find_jdk(21) / 'bin/java.exe', '-Daustai.phone.id=' + marker,
            '-jar', running_jar, '--spring.profiles.active=local', '--server.address=127.0.0.1',
            f'--server.port={java_port}'], env, RUNTIME / 'java.log', marker))
        write_json(RUNTIME / 'state.json', state)
        state['processes'].append(spawn([PYTHON, '-X', 'utf8', __file__, 'worker-agent', '--port', str(agent_port),
            '--marker', marker], agent_env(java_port, redis_port, offline), RUNTIME / 'agent.log', marker))
        write_json(RUNTIME / 'state.json', state)
        for _ in range(90):
            if healthy(state):
                break
            time.sleep(1)
        else:
            raise LaunchError(f'服务未通过就绪检查。日志目录：{RUNTIME}')
        count = seed_public_notices(java_port, token)
        state.update(ready=True, public_samples=count)
        write_json(RUNTIME / 'state.json', state)
        print(f'服务已就绪；独立库已导入/核对 {count} 条公开公告样本（不代表最新全量公告）。', flush=True)
        return state
    except Exception:
        stop_processes(state)
        state['ready'] = False
        write_json(RUNTIME / 'state.json', state)
        raise


def connect_phone(adb, serial, state):
    """Set two USB reverse mappings, update local package without wiping data, and open Activity."""
    for phone, host in [(8081, state['java_port']), (8001, state['agent_port'])]:
        run([adb, '-s', serial, 'reverse', f'tcp:{phone}', f'tcp:{host}'])
    mappings = run([adb, '-s', serial, 'reverse', '--list'])
    for phone, host in [(8081, state['java_port']), (8001, state['agent_port'])]:
        if f'tcp:{phone} tcp:{host}' not in mappings:
            raise LaunchError('手机端口映射未确认，请重插数据线后再启动。')
    print('正在更新手机上的本地测试版，请留意手机安装确认。', flush=True)
    output = run([adb, '-s', serial, 'install', '--no-streaming', '-r', APK], timeout=180)
    if 'Success' not in output:
        raise LaunchError('未收到安装成功确认；不会卸载旧版或清除数据，请检查手机授权。')
    output = run([adb, '-s', serial, 'shell', 'am', 'start', '-W', '-n', PACKAGE + '/.MainActivity'])
    if 'Status: ok' not in output or 'Error' in output:
        raise LaunchError('安装完成，但应用启动未确认，请在手机手动打开本地测试版。')


def stop():
    """Stop verified owned Java/Agent and labeled containers, preserving DB volume and DPAPI keys."""
    state = read_json(RUNTIME / 'state.json', {})
    stop_processes(state)
    for name in [REDIS, DB]:
        if container_exists(name):
            owner = run(['docker', 'inspect', '--format', '{{index .Config.Labels "' + LABEL + '"}}', name])
            if owner != OWNER:
                raise LaunchError('容器所有权不匹配，未停止该容器。')
            run(['docker', 'stop', name], timeout=45)
    write_json(RUNTIME / 'state.json', {})
    print('已停止本启动器的服务。测试数据、手机应用和其他项目服务均保留。')


def main():
    """Dispatch explicit CLI action; catch failures without dumping credentials or raw exceptions."""
    parser = argparse.ArgumentParser(description='AUST AI USB phone launcher')
    parser.add_argument('action', choices=['start', 'stop', 'prepare', 'worker-agent', 'worker-check'])
    parser.add_argument('--serial')
    parser.add_argument('--check-device', action='store_true', help='Check an authorized phone without building or installing')
    parser.add_argument('--wait-seconds', type=int, default=25, help='Seconds to wait for the phone (0 to 60)')
    parser.add_argument('--services-only', action='store_true')
    parser.add_argument('--offline', action='store_true', help='Disable school/model access for smoke verification')
    parser.add_argument('--port', type=int)
    parser.add_argument('--marker')
    args = parser.parse_args()
    if not 0 <= args.wait_seconds <= 60:
        parser.error('--wait-seconds must be from 0 to 60')
    try:
        if args.action.startswith('worker-'):
            sys.path.insert(0, str(ROOT / 'ai-service'))
            from app.config import Settings
            Settings()  # Validate without rendering configuration or secret-bearing validation errors.
            if args.action == 'worker-agent':
                import uvicorn
                uvicorn.run('app.main:create_app', factory=True, host='127.0.0.1', port=args.port, access_log=False)
            return 0
        if os.name != 'nt':
            raise LaunchError('此一键入口用于Windows电脑。')
        if args.check_device:
            select_device(sdk_path() / 'platform-tools/adb.exe', args.serial, wait_seconds=args.wait_seconds)
            print('实体手机调试连接与授权已确认。')
            return 0
        with launcher_lock():
            if args.action == 'stop':
                stop()
                return 0
            if args.action == 'start' and not args.services_only:
                adb = sdk_path() / 'platform-tools/adb.exe'
                print(f'正在检查手机连接，最多等待 {args.wait_seconds} 秒。请解锁手机。', flush=True)
                serial = select_device(adb, args.serial, wait_seconds=args.wait_seconds)
                print('手机已连接并授权，开始准备测试环境。', flush=True)
            build_id = build()
            if args.action == 'prepare':
                print(f'准备完成（未连接或安装手机）：{APK}')
                return 0
            print('正在检查独立数据库、Java 与 Agent 服务……', flush=True)
            state = start_services(build_id, args.offline)
            if not args.services_only:
                select_device(adb, serial, wait_seconds=args.wait_seconds)
                connect_phone(adb, serial, state)
            print(f"启动完成。Java: http://127.0.0.1:{state['java_port']}  Agent: http://127.0.0.1:{state['agent_port']}")
            print('这是独立联调库。首次请在 App「我的」登录并分别授权教务、二课。')
            print('断线重连后再次双击启动即可；结束时双击 Stop-Phone-Test.cmd。')
            print(f'日志目录：{RUNTIME}')
            return 0
    except LaunchError as exc:
        print(f'未完成：{exc}', file=sys.stderr)
    except Exception as exc:
        print(f'未完成：{type(exc).__name__}。请检查环境；未输出可能含隐私的异常详情。', file=sys.stderr)
    return 1


if __name__ == '__main__':
    raise SystemExit(main())
