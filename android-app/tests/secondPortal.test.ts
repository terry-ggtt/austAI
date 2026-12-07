import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { allowPortalNavigation, isPortalDocument, portalBootstrap, secondPortalBootstrapUrl, secondPortalOrigin, secondPortalWarmup } from '../src/secondPortal';
import { secondWebSession } from '../src/contracts';
import { createApi } from '../src/api';

const fixture = { url: 'https://win.9xueqi.com/#/home' as const,
  storage: { Token: 'SYNTHETIC-SCHOOL-TOKEN', schoolId: '10361', name: '</script><script>throw 7</script>' } };

test('portal warms the renderer without credentials and waits for a network document', () => {
  assert.equal(secondPortalWarmup.baseUrl, 'about:blank');
  assert.match(secondPortalWarmup.html, /rel="preconnect" href="https:\/\/win\.9xueqi\.com"/);
  assert.doesNotMatch(secondPortalWarmup.html, /<script|Token/);
  assert.equal(isPortalDocument(secondPortalWarmup.baseUrl), false);
  assert.equal(isPortalDocument(secondPortalBootstrapUrl), false);
  assert.equal(isPortalDocument(fixture.url), true);
});

/** Check the actual bootstrap JavaScript using a synthetic browser context, including hostile field escaping. */
test('official bootstrap clears stale owner storage and redirects without credentials in the URL', () => {
  const html = portalBootstrap(fixture);
  assert.equal((html.match(/<script>/g) ?? []).length, 1);
  const script = html.match(/<script>([\s\S]*)<\/script>/)![1];
  const values = new Map([['Token', 'OLD-OWNER'], ['oldOwner', 'remove']]);
  let sessionCleared = false;
  let destination = '';
  runInNewContext(script, { localStorage: {
    clear: () => values.clear(), setItem: (key: string, value: string) => values.set(key, value),
  }, sessionStorage: { clear: () => { sessionCleared = true; } }, location: { replace: (value: string) => { destination = value; } } });
  assert.equal(values.has('oldOwner'), false);
  assert.equal(values.get('Token'), fixture.storage.Token);
  assert.equal(values.get('name'), fixture.storage.name);
  assert.ok(sessionCleared);
  assert.equal(destination, fixture.url);
  assert.ok(!destination.includes(fixture.storage.Token));
});

/** Deny lookalike origins, plaintext, credentials and non-web schemes before a session-bearing page loads. */
test('official portal navigation remains on its exact HTTPS origin', () => {
  assert.ok(allowPortalNavigation(fixture.url));
  assert.ok(allowPortalNavigation('about:blank'));
  const boot = new URL(secondPortalBootstrapUrl);
  assert.equal(boot.origin, secondPortalOrigin);
  assert.notEqual(boot.pathname, '/');
  for (const value of ['https://win.9xueqi.com.evil.test/', 'https://evil.test/', 'http://win.9xueqi.com/',
    'https://user@win.9xueqi.com/', 'file:///data/', 'javascript:alert(1)']) assert.equal(allowPortalNavigation(value), false);
  assert.throws(() => secondWebSession.parse({ ...fixture, url: 'https://evil.test' }));
});

/** Verify one explicit authenticated POST and the handoff wire contract, without sending a school password. */
test('web session requires the current app credential and an explicit open action', async () => {
  let calls = 0;
  const api = createApi({ java: 'http://127.0.0.1:8081', agent: 'http://127.0.0.1:8001' }, async (url, init) => {
    calls++;
    assert.equal(String(url), 'http://127.0.0.1:8081/api/v1/second-classroom/auth/web-session');
    assert.equal(init?.method, 'POST');
    assert.deepEqual(JSON.parse(String(init?.body)), { confirmed: true });
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer synthetic-app-session');
    return Response.json(fixture);
  });
  api.setSession('synthetic-app-session');
  assert.deepEqual(await api.secondWebSession(), fixture);
  assert.equal(calls, 1);
});
