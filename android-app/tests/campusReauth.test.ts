import test from 'node:test';
import assert from 'node:assert/strict';
import { createApi } from '../src/api';

const endpoints = { java: 'https://java.test', agent: 'https://agent.test' };
const user = { id: 'synthetic-owner', studentId: 'synthetic-student', displayName: '测试用户' };
const login = { user, accessToken: 'a'.repeat(43), expiresAt: 'later', scheduleSync: { synced: true, code: 'SUCCESS' } };
const rejected = (code: string, status = 409) => Response.json({ code }, { status });
const school = () => rejected('SCHOOL_REAUTHENTICATION_REQUIRED');
const daily = () => rejected('CPDAILY_SESSION_REQUIRED');

function device() {
  const values = new Map<string, string>();
  const messages: string[] = [];
  const store = {
    async getItemAsync(key: string) { return values.get(key) ?? null; },
    async setItemAsync(key: string, value: string) { values.set(key, value); },
    async deleteItemAsync(key: string) { values.delete(key); },
  };
  const client = (transport: typeof fetch, target = endpoints) =>
    createApi(target, transport, undefined, undefined, { store, notify: msg => messages.push(msg) });
  return { client, messages, values };
}

async function enrolled() {
  const local = device();
  const api = local.client(async (url, options) => {
    if (String(url).endsWith('/auth/login')) return Response.json(login);
    assert.deepEqual(JSON.parse(String(options?.body)), { password: 'daily-fixture', verifyPassword: true });
    return Response.json({ connected: true, passwordVerified: true });
  });
  await api.login(user.studentId, 'academic-fixture', undefined, true);
  api.setSession(login.accessToken, user);
  await api.cpdailyLogin('daily-fixture', undefined, true);
  assert.equal(local.values.size, 2);
  return local;
}

test('automatic login is opt-in, HTTPS only and requires a verified password even if a Cookie still works', async () => {
  const local = device();
  const respond = async (url: RequestInfo | URL) => Response.json(String(url).endsWith('/auth/login') ? login : { connected: true });
  const api = local.client(respond);
  await api.login(user.studentId, 'academic-fixture');
  api.setSession(login.accessToken, user);
  await api.cpdailyLogin('daily-fixture', undefined, true);
  assert.equal(local.messages.length, 1);
  const plain = local.client(respond, { ...endpoints, java: 'http://localhost:8081' });
  assert.equal(plain.supportsAutoLogin, false);
  await plain.login(user.studentId, 'academic-fixture', undefined, true);
  assert.equal(local.values.size, 0);
});

test('an inconclusive session check keeps the password for an explicit same-session reconnect', async () => {
  const local = await enrolled();
  let connected = false;
  const sent: string[] = [];
  const api = local.client(async (url, options) => {
    const path = new URL(String(url)).pathname;
    sent.push(options?.method + ' ' + path);
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer ' + login.accessToken);
    if (path === '/api/v1/academic/session') {
      return connected ? Response.json({ connected: true }) : rejected('SCHOOL_RESPONSE_INVALID', 502);
    }
    assert.deepEqual(JSON.parse(String(options?.body)), { studentId: user.studentId, password: 'academic-fixture' });
    connected = true;
    return Response.json(login);
  });
  api.setSession(login.accessToken, user);
  await assert.rejects(api.academicSessionStatus(), { kind: 'server' });
  assert.equal(await api.autoLoginEnabled('ACADEMIC'), true);
  assert.deepEqual(await Promise.all([api.reconnectAcademic(), api.reconnectAcademic()]), [true, true]);
  assert.deepEqual(await api.academicSessionStatus(), { connected: true });
  assert.deepEqual(sent, ['GET /api/v1/academic/session', 'POST /api/v1/auth/login', 'GET /api/v1/academic/session']);
  assert.equal(await api.autoLoginEnabled('CPDAILY'), true);
  api.setSession('b'.repeat(43), user);
  assert.equal(await api.reconnectAcademic(), false);
  assert.equal(sent.length, 3);
});

test('concurrent expired reads share a login and reuse the same app session after restarting', async () => {
  const local = await enrolled();
  let renewals = 0, reads = 0;
  const api = local.client(async (url, options) => {
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer ' + login.accessToken);
    if (String(url).endsWith('/auth/login')) {
      renewals++;
      assert.deepEqual(JSON.parse(String(options?.body)), { studentId: user.studentId, password: 'academic-fixture' });
      return Response.json(login);
    }
    return ++reads <= 3 ? school() : Response.json(['current']);
  });
  api.setSession(login.accessToken, user);
  const results = await Promise.all([api.projects(), api.projects(), api.projects()]);
  assert.deepEqual(results, [['current'], ['current'], ['current']]);
  assert.equal(renewals, 1);
  assert.equal(reads, 6);
});

test('a false campus status restores its own Cookie without replaying submissions', async () => {
  for (const write of [false, true]) {
    const local = await enrolled();
    const sent: string[] = [];
    const api = local.client(async (url, options) => {
      const path = String(url).split('/cpdaily/')[1];
      sent.push(options?.method + ' ' + path);
      if (path === 'session' && options?.method === 'POST') {
        assert.deepEqual(JSON.parse(String(options.body)), { password: 'daily-fixture' });
        return Response.json({ connected: true });
      }
      if (path === 'session') return Response.json({ connected: sent.length > 1 });
      return daily();
    });
    api.setSession(login.accessToken, user);
    if (write) {
      await assert.rejects(api.cpdailyLeaveConfirm('preview', 'teacher'), /未自动重试/);
      assert.deepEqual(sent, ['POST leave-confirm', 'POST session']);
    } else {
      assert.equal((await api.cpdailySessionStatus()).connected, true);
      assert.deepEqual(sent, ['GET session', 'POST session', 'GET session']);
    }
  }
});

test('captcha, password rejection and returned identity changes stop attempts until manual authorization', async () => {
  for (const code of ['CPDAILY_CAPTCHA', 'ADDITIONAL_VERIFICATION_REQUIRED', 'AUTHENTICATION_REJECTED', 'IDENTITY_MISMATCH']) {
    const local = await enrolled();
    let renewals = 0;
    const platform = code === 'CPDAILY_CAPTCHA' ? 'CPDAILY' : 'ACADEMIC';
    const api = local.client(async (_, options) => {
      if (options?.method === 'GET') return platform === 'CPDAILY' ? daily() : school();
      renewals++;
      return code === 'IDENTITY_MISMATCH' ? Response.json({ ...login, accessToken: 'b'.repeat(43) })
        : rejected(code, code === 'AUTHENTICATION_REJECTED' ? 401 : 409);
    });
    api.setSession(login.accessToken, user);
    const read = () => platform === 'CPDAILY' ? api.cpdailyLeaves(1) : api.projects();
    await assert.rejects(read(), { code });
    await assert.rejects(read());
    assert.equal(renewals, 1);
    assert.equal(await api.autoLoginEnabled(platform), false);
    assert.equal(local.messages.length, 1);
    assert.equal(local.values.size, 1);
  }
});

test('manual verification failure clears the old password and login endpoint rejection cannot loop', async () => {
  const local = await enrolled();
  let submissions = 0;
  const api = local.client(async (url, options) => {
    if (options?.method === 'GET') return String(url).includes('/cpdaily/') ? daily() : rejected('SCHOOL_SESSION_REJECTED', 401);
    submissions++;
    return String(url).endsWith('/auth/login') ? rejected('SCHOOL_SESSION_REJECTED', 401) : rejected('CPDAILY_CAPTCHA');
  });
  api.setSession(login.accessToken, user);
  await assert.rejects(api.cpdailyLogin('replacement', undefined, true), { code: 'CPDAILY_CAPTCHA' });
  await assert.rejects(api.cpdailyLeaves(1), { kind: 'binding' });
  await assert.rejects(api.projects(), { code: 'SCHOOL_SESSION_REJECTED', kind: 'authentication' });
  await assert.rejects(api.projects(), { kind: 'expired' });
  assert.equal(submissions, 2);
  assert.equal(local.values.size, 0);
});

test('no password is submitted for app failures, transient errors, another user, device session or gateway', async () => {
  const local = await enrolled();
  let submitted = 0;
  for (const [identity, token, target, status] of [
    [user, login.accessToken, endpoints, 401], [user, login.accessToken, endpoints, 503],
    [{ ...user, id: 'other' }, login.accessToken, endpoints, 409], [user, 'b'.repeat(43), endpoints, 409],
    [user, login.accessToken, { ...endpoints, java: 'https://other.test' }, 409],
  ] as const) {
    const api = local.client(async (_, options) => {
      if (options?.method !== 'GET') submitted++;
      return status === 409 ? school() : rejected('INVALID_TOKEN', status);
    }, target);
    api.setSession(token, identity);
    await assert.rejects(api.projects());
  }
  assert.equal(submitted, 0);
  assert.equal(local.values.size, 2);
});

test('disconnect aborts pending renewal and logout erases both passwords', async () => {
  const local = await enrolled();
  let started!: () => void;
  const pending = new Promise<void>(resolve => { started = resolve; });
  let reads = 0;
  const api = local.client(async (url, options) => {
    if (options?.method === 'DELETE') return new Response(null, { status: 204 });
    if (String(url).endsWith('/auth/logout')) return Response.json({ loggedOut: true });
    if (options?.method === 'GET') { reads++; return daily(); }
    started();
    await new Promise(resolve => options?.signal?.addEventListener('abort', resolve));
    return Response.json({ connected: true });
  });
  api.setSession(login.accessToken, user);
  const list = assert.rejects(api.cpdailyLeaves(1));
  await pending;
  await api.cpdailyDisconnect();
  await list;
  assert.equal(reads, 1);
  assert.equal(await api.autoLoginEnabled('CPDAILY'), false);
  assert.equal(await api.autoLoginEnabled('ACADEMIC'), true);
  await api.logout();
  assert.equal(local.values.size, 0);
});

test('an AI leave lookup verifies with Java, restores authorization and repeats the typed read only once', async () => {
  const local = await enrolled();
  let connected = false, chats = 0;
  const api = local.client(async (url, options) => {
    if (String(url).startsWith(endpoints.agent)) {
      chats++;
      assert.equal(String(options?.body).includes('daily-fixture'), false);
      return Response.json({ answer: connected ? '已核验' : '请授权', notices: [], citations: [], warnings: [],
        request_id: 'fixture', coverage: { status: 'NOT_CHECKED' }, outcome: 'ACTION', error_code: null,
        authorization_required: connected ? null : 'CPDAILY', leave_action: { kind: 'REPORT' } });
    }
    assert.equal(String(url), endpoints.java + '/api/v1/cpdaily/session');
    if (options?.method === 'POST') connected = true;
    return Response.json({ connected });
  });
  api.setSession(login.accessToken, user);
  assert.equal((await api.ask('查看待销假', 'conversation')).answer, '已核验');
  assert.equal(chats, 2);
});

test('AI confirmation is never repeated and credentials are not sent to the Agent', async () => {
  const local = await enrolled();
  let connected = false, chats = 0;
  const api = local.client(async (url, options) => {
    if (String(url).startsWith(endpoints.agent)) {
      chats++;
      assert.equal(String(options?.body).includes('academic-fixture'), false);
      return Response.json({ answer: '请授权', notices: [], citations: [], warnings: [], request_id: 'fixture',
        coverage: { status: 'NOT_CHECKED' }, outcome: 'CLARIFY', error_code: null, composition: 'DATA_ONLY',
        authorization_required: 'ACADEMIC', tool_status: 'SESSION_EXPIRED', course_action: 'CONFIRMATION_REQUIRED' });
    }
    if (String(url).endsWith('/auth/login')) { connected = true; return Response.json(login); }
    assert.equal(String(url), endpoints.java + '/api/v1/academic/session');
    return connected ? Response.json({ connected: true }) : school();
  });
  api.setSession(login.accessToken, user);
  assert.match((await api.ask('确认', 'conversation')).answer, /没有自动重试/);
  assert.equal(chats, 1);
});
