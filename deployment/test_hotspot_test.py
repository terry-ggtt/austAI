"""Offline gateway tests using local synthetic upstreams; no Docker or school access."""
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Event, Thread
import unittest
import hotspot_test as app


class Upstream(BaseHTTPRequestHandler):
    """Capture synthetic requests to assert transport and no-retry behavior."""
    calls = []

    def log_message(self, format, *args):
        """Discard supplied access-log format/arguments; returns None."""

    def handle_request(self):
        """Record this request and return fixed JSON, with POST deliberately failing; returns None."""
        body = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        self.calls.append((self.command, self.path, dict(self.headers), body))
        payload = b'{"fixture":true}'
        self.send_response(503 if self.command == 'POST' else 200)
        self.send_header('Content-Length', str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    do_GET = do_POST = handle_request


class HotspotTests(unittest.TestCase):
    """Verify the actual Nginx-derived route policy and loopback forwarding."""
    def test_policy(self):
        """Accept public/user API routes, rejecting internal, unrelated and wrong-method requests."""
        allowed = app.routes()
        state = {'java_port': 1234, 'agent_port': 5678}
        self.assertEqual(app.target('/api/v1/agent/chat', 'POST', state, allowed), 5678)
        self.assertEqual(app.target('/api/v1/notices', 'GET', state, allowed), 1234)
        self.assertEqual(app.target('/api/v1/auth/login', 'POST', state, allowed), 1234)
        for path in ('exams/me', 'schedule/max-unit', 'schedule/semester-lessons'):
            url = '/api/v1/academic/' + path
            self.assertEqual(app.target(url, 'GET', state, allowed), 1234)
            self.assertIsNone(app.target(url, 'POST', state, allowed))
        operations = '/api/v1/academic/schedule/manual-courses/assistant/operations'
        for path in (operations, operations + '/64d0c6f9-68e7-4132-80a8-634bd12594e4/confirm',
                     operations + '/64d0c6f9-68e7-4132-80a8-634bd12594e4/cancel'):
            self.assertEqual(app.target(path, 'POST', state, allowed), 1234)
            self.assertIsNone(app.target(path, 'GET', state, allowed))
        self.assertEqual(app.target('/api/v1/second-classroom/auth/web-session', 'POST', state, allowed), 1234)
        self.assertIsNone(app.target('/api/v1/second-classroom/auth/web-session', 'GET', state, allowed))
        for path, method in [('session', 'POST'), ('session', 'DELETE'), ('leaves', 'GET'), ('leaves/example', 'GET'),
                             ('leave-types', 'GET'), ('leave-form-rules', 'GET'), ('cc-candidates', 'GET'),
                             ('approve-flow', 'POST'), ('attachments', 'POST'),
                             ('leave-preview', 'POST'), ('leave-confirm', 'POST'),
                             ('checkins', 'GET'), ('checkins/sign/history', 'GET'), ('checkins/dorm/task/instance', 'GET')]:
            self.assertEqual(app.target('/api/v1/cpdaily/' + path, method, state, allowed), 1234)
        for path, method in [('checkins', 'POST'), ('checkins/unknown/history', 'GET'), ('leave-confirm', 'GET')]:
            self.assertIsNone(app.target('/api/v1/cpdaily/' + path, method, state, allowed))
        for path, method in [('/internal/v1/notices/import','POST'),('/actuator/env','GET'),
                             ('/api/v1/notices','POST'),('/api/v1/auth/login','GET'),
                             ('/api/v1/notices/../internal','GET'),('/api/v1/agent/chat','GET')]:
            self.assertIsNone(app.target(path, method, state, allowed))

    def test_forwarding(self):
        """Forward auth/body once to loopback, drop spoofed forwarding headers, and preserve upstream failures."""
        Upstream.calls = []
        with ThreadingHTTPServer(('127.0.0.1', 0), Upstream) as upstream, ThreadingHTTPServer(('127.0.0.1', 0), app.Gateway) as gateway:
            gateway.state = {'java_port': upstream.server_port, 'agent_port': upstream.server_port}
            gateway.allowed = app.routes()
            Thread(target=upstream.serve_forever, daemon=True).start()
            Thread(target=gateway.serve_forever, daemon=True).start()
            client = HTTPConnection('127.0.0.1', gateway.server_port, timeout=4)
            try:
                client.request('POST', '/api/v1/auth/login', b'{"fixture":true}',
                    {'Authorization':'Bearer synthetic', 'Content-Type':'application/json', 'X-Forwarded-Host':'evil.example'})
                response = client.getresponse()
                self.assertEqual(response.status, 503)
                self.assertEqual(response.read(), b'{"fixture":true}')
                self.assertEqual(len(Upstream.calls), 1)
                method, path, headers, body = Upstream.calls[0]
                self.assertEqual(headers['Authorization'], 'Bearer synthetic')
                self.assertTrue(headers['Host'].startswith('127.0.0.1:'))
                self.assertNotIn('X-Forwarded-Host', headers)
                self.assertEqual(body, b'{"fixture":true}')
                client.request('GET', '/internal/v1/notices/import')
                response = client.getresponse()
                self.assertEqual(response.status, 404)
                response.read()
                self.assertEqual(len(Upstream.calls), 1)
            finally:
                client.close()
                gateway.shutdown()
                upstream.shutdown()


    def test_stream_progress_is_forwarded_before_upstream_finishes(self):
        finish = Event()
        first = b'event: status\ndata: {"stage":"campus_read"}\n\n'
        final = b'event: done\ndata: {}\n\n'

        class EventUpstream(BaseHTTPRequestHandler):
            def do_POST(self):
                self.send_response(200)
                self.send_header('Content-Type', 'text/event-stream')
                self.end_headers()
                self.wfile.write(first)
                self.wfile.flush()
                if finish.wait(5):
                    self.wfile.write(final)

        with ThreadingHTTPServer(('127.0.0.1', 0), EventUpstream) as upstream, ThreadingHTTPServer(('127.0.0.1', 0), app.Gateway) as gateway:
            gateway.state = {'agent_port': upstream.server_port}
            gateway.allowed = app.routes()
            Thread(target=upstream.serve_forever, daemon=True).start()
            Thread(target=gateway.serve_forever, daemon=True).start()
            client = HTTPConnection('127.0.0.1', gateway.server_port, timeout=3)
            try:
                client.request('POST', '/api/v1/agent/chat', b'{}', {'Accept': 'text/event-stream'})
                response = client.getresponse()
                self.assertEqual(response.read(len(first)), first)
                finish.set()
                self.assertEqual(response.read(), final)
            finally:
                finish.set()
                client.close()
                gateway.shutdown()
                upstream.shutdown()


if __name__ == '__main__':
    unittest.main()
