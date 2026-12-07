"""Validate the isolated deployment with disposable TLS, secrets and PostgreSQL."""
import base64
import argparse
import json
import os
import secrets
import shutil
import socket
import ssl
import subprocess
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def main():
    """Start a uniquely named local stack, test its public surface, and remove its test data."""
    parser = argparse.ArgumentParser()
    parser.add_argument("--no-build", action="store_true", help="Use the explicitly prebuilt local images")
    args = parser.parse_args()
    openssl = shutil.which("openssl")
    if not openssl or not (ROOT / "java/aust-production.jar").is_file():
        raise SystemExit("Install openssl and stage java/aust-production.jar before the smoke test")

    with tempfile.TemporaryDirectory(prefix="aust-v13-") as directory, socket.socket() as free_port:
        root = Path(directory)
        os.chmod(root, 0o700)
        free_port.bind(("127.0.0.1", 0))
        port = free_port.getsockname()[1]
        free_port.close()
        password = secrets.token_urlsafe(24)
        (root / "db_admin_password").write_text(secrets.token_urlsafe(24), encoding="ascii")
        (root / "db_password").write_text(secrets.token_urlsafe(24), encoding="ascii")
        (root / "model_key").write_text("integration-placeholder", encoding="ascii")
        hashed = subprocess.check_output([openssl, "passwd", "-apr1", "-stdin"], input=password.encode()).decode().strip()
        (root / "pilot.htpasswd").write_text(f"pilot:{hashed}\n", encoding="ascii")
        subprocess.run([openssl, "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj",
                        "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1", "-keyout", "privkey.pem",
                        "-out", "fullchain.pem"], cwd=root, check=True, capture_output=True)

        env = os.environ | {"AUST_BIND_ADDRESS": "127.0.0.1", "AUST_HTTPS_PORT": str(port),
                            "AUST_TLS_DIR": root.as_posix(), "AUST_DB_PASSWORD_FILE": (root / "db_password").as_posix(),
                            "AUST_DB_ADMIN_PASSWORD_FILE": (root / "db_admin_password").as_posix(),
                            "AUST_MODEL_KEY_FILE": (root / "model_key").as_posix(),
                            "AUST_PILOT_HTPASSWD_FILE": (root / "pilot.htpasswd").as_posix(),
                            "AUST_AGENT_LLM_PROVIDER": "openai", "AUST_AGENT_LLM_MODEL": "layout-smoke",
                            "AUST_AGENT_LLM_BASE_URL": "https://example.invalid/v1"}
        project = "aust-v13-smoke-" + secrets.token_hex(4)
        cli = ["docker", "compose", "-p", project, "--env-file", ".env.example"]
        compose = json.loads(subprocess.check_output([*cli, "config", "--format", "json"], cwd=ROOT, env=env))
        services = compose["services"]
        assert [name for name, svc in services.items() if svc.get("ports")] == ["java"]
        assert services["java"]["ports"][0]["target"] == 443
        assert compose["networks"]["data"]["internal"] is True

        def request(path, *, authorized=True, payload=None, password_override=None):
            """Return HTTP status and bytes after sending path and optional JSON over verified test TLS."""
            headers = {"Content-Type": "application/json"} if payload is not None else {}
            if authorized:
                supplied = password if password_override is None else password_override
                headers["Authorization"] = "Basic " + base64.b64encode(f"pilot:{supplied}".encode()).decode()
            req = urllib.request.Request(f"https://127.0.0.1:{port}{path}", headers=headers,
                                         data=json.dumps(payload).encode() if payload is not None else None)
            ctx = ssl.create_default_context(cafile=str(root / "fullchain.pem"))
            try:
                with urllib.request.urlopen(req, context=ctx, timeout=10) as response:
                    return response.status, response.read()
            except urllib.error.HTTPError as error:
                return error.code, error.read()

        try:
            subprocess.run([*cli, "up", "--no-build" if args.no_build else "--build", "-d", "--wait", "--wait-timeout", "180"],
                           cwd=ROOT, env=env, check=True)
            role = subprocess.check_output([*cli, "exec", "-T", "postgres", "psql", "-U", "postgres", "-Atc",
                                            "select rolsuper from pg_roles where rolname = 'aust'"], cwd=ROOT, env=env)
            assert role.strip() == b"f"
            colleges = "/api/v1/colleges"
            chat = "/api/v1/agent/chat"
            question = {"question": "材料学院最近有什么通知？"}
            assert request(colleges, authorized=False)[0] == 401
            assert request(colleges, password_override="incorrect")[0] == 401
            status, units = request(colleges)
            assert status == 200 and len(json.loads(units)) == 23
            assert request("/api/v1/notices?size=1")[0] == 200
            assert request("/api/v1/notices/coverage?collegeId=7")[0] == 200
            assert request("/actuator/health")[0] == 404 and request("/docs")[0] == 404
            assert request("/api/v1/notices/import", payload={})[0] == 404
            assert request("/api/v1/academic/timetable?start=2026-11-20&end=2026-11-20")[0] == 401
            assert request("/api/v1/second-classroom/activities/1/enroll", payload={})[0] == 404
            assert request(colleges, payload={})[0] == 403
            status, outcome = request(chat, payload=question)
            assert status == 200 and json.loads(outcome)["outcome"] == "NO_SOURCE"
            assert json.loads(outcome)["composition"] == "NOT_REQUIRED"
            assert 429 in [request(chat, payload=question)[0] for _ in range(7)]
            with socket.create_connection(("127.0.0.1", port), timeout=5) as plain:
                plain.sendall(b"GET /api/v1/colleges HTTP/1.0\r\n\r\n")
                assert plain.recv(128).startswith(b"HTTP/1.1 400")
            print("PASS: TLS, 401, read-only routes, Java, Agent, 429, plaintext rejected, and isolated PostgreSQL")
        finally:
            subprocess.run([*cli, "down", "-v"], cwd=ROOT, env=env, check=True)


if __name__ == "__main__":
    main()
