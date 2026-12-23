import test from 'node:test';
import assert from 'node:assert/strict';
import { createApi } from '../src/api';
import { AppError } from '../src/network';
import { platformStatus, recoveryAfterFailure } from '../src/sessionRecovery';

const endpoints = { java: 'https://fixture.test', agent: 'https://fixture.test' };
const saved = { ownerId: 'fixture', verifiedAt: Date.now() - 1000 };

test('offline cache eligibility never limits recovery of an existing login', () => {
  const offline = new AppError('network');
  assert.deepEqual(recoveryAfterFailure(offline, saved), { kind: 'retry', offlineOwner: saved.ownerId });
  for (const older of [{ ...saved, verifiedAt: Date.now() - 86_400_001 }, {}]) {
    assert.deepEqual(recoveryAfterFailure(offline, older), { kind: 'retry', offlineOwner: undefined });
  }
  assert.equal(recoveryAfterFailure(offline).kind, 'missing');
  assert.deepEqual(recoveryAfterFailure(new AppError('forbidden'), saved), { kind: 'retry', offlineOwner: undefined });
});

test('only an explicit token rejection clears the application session during restore', async () => {
  for (const [status, code] of [[401, 'INVALID_TOKEN'], [401, 'GATEWAY'], [403, 'FORBIDDEN'],
    [429, 'RATE_LIMITED'], [503, 'AUTH_STORAGE_UNAVAILABLE']] as const) {
    const api = createApi(endpoints, async () => Response.json({ code }, { status }));
    api.setSession('fixture');
    await assert.rejects(api.me(), error => recoveryAfterFailure(error, saved).kind ===
      (code === 'INVALID_TOKEN' ? 'revoked' : 'retry'));
  }
});

test('restored device can verify all three existing authorizations without login after connectivity returns', async () => {
  const identity = { id: 'fixture', studentId: 'synthetic-student', displayName: '测试' };
  const states = { academic: { status: 'CONNECTED' }, secondClassroom: { status: 'ACTIVE' }, cpdaily: { status: 'UNKNOWN' } };
  let online = false;
  const api = createApi(endpoints, async (request, init) => {
    assert.equal(init?.method, 'GET');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer fixture');
    if (!online) throw new TypeError('offline');
    const path = new URL(String(request)).pathname;
    if (path === '/api/v1/auth/me') return Response.json(identity);
    if (path === '/api/v1/integrations/status') return Response.json(states);
    if (path === '/api/v1/academic/projects') return Response.json(['project']);
    if (path === '/api/v1/second-classroom/me') return Response.json({ grade: 2026 });
    if (path === '/api/v1/cpdaily/session') return Response.json({ connected: true });
    assert.fail('unexpected request');
  });
  api.setSession('fixture');
  await assert.rejects(api.me(), { kind: 'network' });
  online = true;
  assert.deepEqual(await api.me(), identity);
  const links = await api.integrations();
  const [projects, profile, daily] = await Promise.all([api.projects(), api.secondProfile(), api.cpdailySessionStatus()]);
  assert.deepEqual(projects, ['project']);
  assert.equal(profile.grade, 2026);
  assert.equal(daily.connected, true);
  for (const item of [links.academic, links.secondClassroom, links.cpdaily]) {
    assert.equal(platformStatus(item?.status, { state: { type: 'error', kind: 'network' } }), 'UNKNOWN');
    assert.equal(platformStatus(item?.status, { state: { type: 'ready' }, refreshError: 'offline' }), 'UNKNOWN');
    assert.equal(platformStatus(item?.status, { state: { type: 'ready' } }, item === links.cpdaily ? daily.connected : true), 'CONNECTED');
    assert.equal(platformStatus(item?.status, { state: { type: 'error', kind: 'expired' } }), 'SESSION_EXPIRED');
  }
  assert.equal(platformStatus('CONNECTED', { state: { type: 'ready' } }, false), 'NOT_BOUND');
});

test('older gateways can still verify through projects while an explicit permission denial is preserved', async () => {
  for (const html of [true, false]) {
    const requests: string[] = [];
    const api = createApi(endpoints, async (url, init) => {
      requests.push(String(url));
      assert.equal(init?.method, 'GET');
      if (String(url).endsWith('/projects')) return Response.json(['p']);
      return html ? new Response('denied', { status: 403, headers: { 'content-type': 'text/html' } })
        : Response.json({ code: 'SESSION_OWNER_MISMATCH' }, { status: 403 });
    });
    api.setSession('test');
    if (html) assert.equal((await api.academicSessionStatus()).connected, true);
    else await assert.rejects(api.academicSessionStatus(), { kind: 'forbidden' });
    assert.equal(requests.length, html ? 2 : 1);
  }
});

test('an expired authorization invalidates the visible status, without replaying the write', async () => {
  let sent = 0, changed = 0;
  const api = createApi(endpoints, async () => {
    sent++;
    return Response.json({ code: 'CPDAILY_SESSION_REQUIRED' }, { status: 409 });
  });
  api.setSession('fixture');
  const remove = api.onPlatformChanged(() => { changed++; });
  await assert.rejects(api.cpdailyLeaveConfirm('fixture', 'approver'), { kind: 'binding' });
  remove();
  assert.equal(sent, 1);
  assert.equal(changed, 1);
});
