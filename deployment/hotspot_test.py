"""Serve the local app and an allowlisted hotspot gateway; backend data stays in the existing isolated test environment."""
import argparse
import hashlib
from http.client import HTTPConnection, HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from ipaddress import IPv4Address, IPv4Network
import os
from pathlib import Path
import re
from urllib.parse import urlsplit

import phone_test as phone

APK = phone.ANDROID / 'artifacts/AUST-AI-Experience-Hotspot.apk'
PRIVATE = [IPv4Network(value) for value in ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16')]


def routes():
    """Return regex/method/upstream entries from the maintained Nginx API allowlist; reject missing routes."""
    source = (phone.ROOT / 'deployment/nginx.conf').read_text(encoding='utf8')
    entries = []
    for kind, pattern, block in re.findall(r'location (~|=) (\S+) \{(.*?)\n        \}', source, re.S):
        if kind == "~" and not pattern.startswith("^"):
            continue
        methods = re.search(r'limit_except ([A-Z ]+) \{', block)
        upstream = re.search(r'proxy_pass http://127.0.0.1:(8081|8001)', block)
        if methods and upstream:
            entries.append((re.compile(re.escape(pattern) if kind == "=" else pattern), methods[1].split(), upstream[1]))
    if not entries:
        raise phone.LaunchError('API allowlist could not be loaded.')
    return entries


def target(path, method, state, allowed):
    """Resolve path/method through allowed entries and state ports; return a loopback port or None."""
    for pattern, methods, upstream in allowed:
        if method in methods and pattern.fullmatch(path):
            return state['agent_port' if upstream == '8001' else 'java_port']
    return None


class Gateway(BaseHTTPRequestHandler):
    """Forward allowlisted routes once without storing bodies or credentials; serve only the fixed APK."""

    def log_message(self, format, *args):
        """Suppress format/args access logs so user queries and credentials never reach terminal logs."""

    def reply(self, status, body, content_type='application/json'):
        """Send status/body bytes with content_type and no caching; returns None, writes response once."""
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.end_headers()
        self.wfile.write(body)

    def handle_request(self):
        """Handle this request using fixed server state; reject unknown paths, oversized/chunked input and transport errors."""
        self.connection.settimeout(80)
        path = urlsplit(self.path)
        if self.command == 'GET' and path.path == '/':
            return self.reply(200, b'<meta name="viewport" content="width=device-width"><h1>AUST AI</h1><p><a href="/download.apk">Download Android APK</a></p>', 'text/html; charset=utf-8')
        if self.command == 'GET' and path.path == '/download.apk':
            return self.reply(200, APK.read_bytes(), 'application/vnd.android.package-archive')
        if self.command == 'GET' and path.path == '/healthz':
            return self.reply(200 if phone.healthy(self.server.state) else 503, b'{"service":"hotspot"}')
        port = target(path.path, self.command, self.server.state, self.server.allowed)
        if port is None:
            return self.reply(404, b'{"code":"NOT_FOUND"}')
        if self.headers.get('Transfer-Encoding'):
            return self.reply(400, b'{"code":"INVALID_BODY"}')
        try:
            length = int(self.headers.get('Content-Length', '0'))
        except ValueError:
            return self.reply(400, b'{"code":"INVALID_BODY"}')
        if not 0 <= length <= 4120 * 1024:
            return self.reply(413, b'{"code":"BODY_TOO_LARGE"}')
        headers = {key: self.headers[key] for key in ('Authorization', 'Content-Type', 'Accept') if self.headers.get(key)}
        connection = HTTPConnection('127.0.0.1', port, timeout=70)
        streaming = False
        try:
            body = self.rfile.read(length) if length else None
            connection.request(self.command, path.path + ('?' + path.query if path.query else ''), body=body, headers=headers)
            response = connection.getresponse()
            content_type = response.getheader('Content-Type', 'application/json')
            if content_type.split(';', 1)[0].lower() == 'text/event-stream':
                streaming = True
                self.close_connection = True
                self.send_response(response.status)
                self.send_header('Content-Type', content_type)
                self.send_header('Cache-Control', 'no-store')
                self.send_header('Connection', 'close')
                self.end_headers()
                while piece := response.read1(8192):
                    self.wfile.write(piece)
                    self.wfile.flush()
            else:
                self.reply(response.status, response.read(), content_type)
        except (OSError, TimeoutError, HTTPException):
            if not streaming:
                self.reply(502, b'{"code":"UPSTREAM_UNAVAILABLE"}')
        finally:
            connection.close()

    do_GET = do_POST = do_PUT = do_DELETE = handle_request


def main():
    """Parse LAN bind arguments; build/reuse owned backends and serve until the launcher is closed. Returns None."""
    parser = argparse.ArgumentParser()
    parser.add_argument('--host', required=True)
    parser.add_argument('--port', type=int, default=8787)
    args = parser.parse_args()
    address = IPv4Address(args.host)
    if not any(address in block for block in PRIVATE):
        parser.error('Use an RFC1918 hotspot address')
    probe = HTTPConnection(args.host, args.port, timeout=2)
    try:
        probe.request('GET', '/healthz')
        response = probe.getresponse()
        if response.status == 200 and response.read() == b'{"service":"hotspot"}':
            print(f'Hotspot already ready: http://{args.host}:{args.port}/', flush=True)
            return
    except (OSError, HTTPException):
        pass
    finally:
        probe.close()
    # Bind before touching services, rejecting an unavailable/wrong hotspot address immediately.
    server = ThreadingHTTPServer((args.host, args.port), Gateway)
    server.timeout = 10
    server.allowed = routes()
    if not APK.is_file():
        raise phone.LaunchError('Hotspot APK is missing.')
    with phone.launcher_lock():
        identity = phone.fingerprint()
        record = phone.read_json(phone.RUNTIME / 'hotspot-build.json', {})
        jar = phone.RUNTIME / 'backend.jar'
        if record.get('source') != identity or not jar.is_file() or record.get('jar') != hashlib.sha256(jar.read_bytes()).hexdigest():
            print('Preparing backend...', flush=True)
            phone.build_backend(jar, {**os.environ, 'JAVA_HOME': str(phone.find_jdk(21))})
            phone.write_json(phone.RUNTIME / 'hotspot-build.json', {'source': identity, 'jar': hashlib.sha256(jar.read_bytes()).hexdigest()})
        server.state = phone.start_services(identity)
    print(f'Hotspot ready: http://{args.host}:{args.port}/  (keep this computer running)', flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()


if __name__ == '__main__':
    try:
        main()
    except (phone.LaunchError, OSError, ValueError) as error:
        print('Hotspot unavailable: ' + (str(error) if isinstance(error, phone.LaunchError) else type(error).__name__))
        raise SystemExit(1)
