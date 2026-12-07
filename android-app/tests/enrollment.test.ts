import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApi } from '../src/api';
import { cancellationMessage, enrollmentMessage, newRequestUuid, participationAction, participationState, readActivityParticipation } from '../src/enrollment';

test('an enrollment receipt hides repeat signup while cancellation requires a verified record', () => {
  const empty = participationState({ kind: 'not-enrolled' });
  assert.deepEqual(empty, { label: '未报名', action: 'enroll' });
  assert.equal(participationAction(empty.action, undefined, undefined, true), 'enroll');
  assert.equal(participationAction(empty.action, 'ACKNOWLEDGED', undefined, true), 'none');
  assert.equal(participationAction(empty.action, 'UNKNOWN', undefined, true), 'none');
  assert.equal(participationAction('cancel', undefined, undefined, false), 'cancel');
  assert.equal(participationAction('cancel', 'ACKNOWLEDGED', 'ACKNOWLEDGED', true), 'none');
  assert.equal(participationState({ kind: 'enrolled', record: { cancelStatus: 1 }, detailsUnavailable: false }).action, 'none');
  assert.deepEqual(participationState(), { label: '报名状态待核实', action: 'none' });
});

test('a platform default applyStatus of 3 can never establish membership', async () => {
  const calls: string[] = [];
  const api = createApi({ java: 'http://localhost:8081', agent: 'http://localhost:8001' }, async url => {
    const endpoint = new URL(String(url));
    calls.push(endpoint.pathname);
    if (endpoint.pathname.endsWith('/participant')) return Response.json({ applyStatus: 3, signInCount: 0 });
    assert.equal(endpoint.searchParams.get('category'), 'all');
    assert.equal(endpoint.searchParams.get('pageSize'), '100');
    return Response.json({ pageNum: 1, pageSize: 100, total: 1, list: [{ id: '43', name: 'Owned' }] });
  });
  api.setSession('A'.repeat(43));
  const signal = new AbortController().signal;

  assert.deepEqual(participationState(await readActivityParticipation(api, '42', signal)),
    { label: '未报名', action: 'enroll' });
  assert.deepEqual(calls, ['/api/v1/second-classroom/activities/42/participant', '/api/v1/second-classroom/my-activities']);
  assert.deepEqual(participationState(await readActivityParticipation(api, '43', signal)),
    { label: '已报名', action: 'cancel' });
  assert.match(calls.at(-2)!, /\/43\/participant$/);
});

test('server interprets application and cancellation after membership verification', async () => {
  const signal = new AbortController().signal;
  const api = {
    myActivities: async () => { throw new Error('Server membership must not be rechecked by the client'); },
    participant: async () => ({ membership: 'PRESENT', applyLabel: '报名被驳回', canRequestCancellation: false }),
  };
  assert.deepEqual(participationState(await readActivityParticipation(api, '42', signal)),
    { label: '报名被驳回', action: 'none' });
  assert.deepEqual(participationState(await readActivityParticipation({ ...api,
    participant: async () => ({ membership: 'PRESENT', applyLabel: '报名已通过', cancelLabel: '取消报名待审核',
      canRequestCancellation: false }),
  }, '42', signal)), { label: '取消报名待审核', action: 'none' });
});

test('incomplete or repeated member pages never establish absence', async () => {
  const item = { id: '43', name: 'Owned', fields: { id: '43', name: 'Owned' } };
  const signal = new AbortController().signal;
  const unexpectedRead = async () => { throw new Error('Unexpected participant read'); };
  const pageWith = (list: typeof item[], total: number, pageNum: number) => ({ pageNum, pageSize: 100, total, list });
  const incomplete = { myActivities: async (_: string, page: number) => pageWith(page === 1 ? [item] : [], 2, page),
    participant: unexpectedRead };
  const repeated = { myActivities: async (_: string, page: number) => pageWith([item], 2, page),
    participant: unexpectedRead };
  await assert.rejects(readActivityParticipation(incomplete, '42', signal), /无法核实/);
  await assert.rejects(readActivityParticipation(repeated, '42', signal), /无法核实/);
  const laterPage = { myActivities: async (_: string, page: number) => pageWith(page === 1 ? [item] :
    [{ ...item, id: '42', fields: { ...item.fields, id: '42' } }], 2, page),
    participant: async () => ({ applyStatus: 3 }) };
  assert.equal(participationState(await readActivityParticipation(laterPage, '42', signal)).action, 'cancel');
  assert.equal(participationState(await readActivityParticipation({ ...laterPage, participant: unexpectedRead }, '42', signal)).action, 'none');
});

test('enrollment sends only app auth and an explicit confirmed UUID once', async () => {
  const calls: string[] = [];
  const api = createApi({ java: 'http://localhost:8081', agent: 'http://localhost:8001' }, async (url, init) => {
    calls.push(String(url));
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer ' + 'A'.repeat(43));
    assert.deepEqual(JSON.parse(String(init?.body)), { requestId: '7d429412-c6ec-4abd-8bf7-f63f807b4549',
      confirmed: true, personMaterial: [] });
    return Response.json({ submission: 'UNKNOWN', acknowledgement: {}, participant: null, refreshError: 'TIMEOUT' });
  });
  api.setSession('A'.repeat(43));
  const result = await api.enrollActivity('42', '7d429412-c6ec-4abd-8bf7-f63f807b4549');
  assert.equal(calls.length, 1);
  assert.match(enrollmentMessage(result), /待核实/);
  assert.doesNotMatch(enrollmentMessage(result), /报名成功/);
});

test('acknowledged unknown enums never become approved enrollment', () => {
  assert.doesNotMatch(enrollmentMessage({ submission: 'ACKNOWLEDGED', acknowledgement: { applyStatus: 999 },
    participant: { applyStatus: 999 }, refreshError: null }), /报名成功/);
});

test('HTTP or transport errors are not retried for enrollment', async () => {
  let calls = 0;
  const api = createApi({ java: 'http://localhost:8081', agent: 'http://localhost:8001' }, async () => {
    calls += 1;
    return Response.json({ code: 'SECOND_CLASSROOM_DUPLICATE_OPERATION' }, { status: 409 });
  });
  api.setSession('A'.repeat(43));
  await assert.rejects(api.enrollActivity('42', '7d429412-c6ec-4abd-8bf7-f63f807b4549'), /不要重复提交/);
  assert.equal(calls, 1);
});

test('cancellation sends confirmed applyInfo once and never equates acknowledgement with completed cancellation', async () => {
  const sent: unknown[] = [];
  const reqId = newRequestUuid();
  const api = createApi({ java: 'http://localhost:8081', agent: 'http://localhost:8001' }, async (url, init) => {
    assert.ok(String(url).endsWith('/api/v1/second-classroom/activities/42/cancel'));
    sent.push(JSON.parse(String(init?.body)));
    return Response.json({ submission: 'ACKNOWLEDGED', acknowledgement: {}, participant: { cancelStatus: 1 }, refreshError: null });
  });
  api.setSession('A'.repeat(43));
  const result = await api.cancelActivity('42', reqId, '  误报合肥校区活动  ');
  assert.deepEqual(sent, [{ requestId: reqId, confirmed: true, applyInfo: '误报合肥校区活动' }]);
  const msg = cancellationMessage(result);
  assert.match(msg, /不代表审核已通过或取消完成/);
  assert.doesNotMatch(msg, /已取消成功/);
});
