import assert from 'node:assert/strict';
import test from 'node:test';
import { createApi } from '../src/api';
import { checkinState } from '../src/cpdailyPresentation';
import { phonePosition } from '../src/phonePosition';

const endpoints = { java: 'https://java.test', agent: 'https://agent.test' };
const position = phonePosition({ longitude: 1, latitude: 2, accuracyMeters: 10, timestamp: Date.now() });

test('fresh detail overrides a stale pending list after returning from 今日校园', () => {
  const task = { group: 'unSignedTasks', status: '2' } as const;
  assert.deepEqual(checkinState(task, '2'), { label: '未签到', pending: true });
  assert.deepEqual(checkinState(task, '1'), { label: '已签到', pending: false });
  for (const status of ['3', '4', 'unexpected']) assert.equal(checkinState(task, status).pending, false);
  assert.equal(checkinState({ group: 'codeRcvdTasks', status: '2' }, '2').pending, false);
});

test('outside reason is supplied only on a new confirmed request, with a fresh position and same task', async () => {
  const sent: object[] = [];
  const api = createApi(endpoints, async (url, options) => {
    assert.equal(new URL(String(url)).pathname, '/api/v1/cpdaily/checkins/sign/task/instance/submit');
    assert.equal(options?.method, 'POST');
    sent.push(JSON.parse(String(options?.body)));
    return sent.length === 1
      ? Response.json({ code: 'CPDAILY_CHECKIN_REASON_REQUIRED' }, { status: 409 })
      : Response.json({ instanceId: 'instance', status: 'SIGNED' });
  });
  api.setSession('test');
  await assert.rejects(api.cpdailySubmitCheckin('sign', 'task', 'instance', position),
    { code: 'CPDAILY_CHECKIN_REASON_REQUIRED' });
  assert.equal(sent.length, 1);
  const next = { ...position, longitude: '1.0000123', capturedAt: new Date().toISOString(), abnormalReason: '实习' };
  const receipt = await api.cpdailySubmitCheckin('sign', 'task', 'instance', next);
  assert.equal(receipt.status, 'SIGNED');
  assert.deepEqual(sent, [position, next].map(item => ({ ...item, position: '手机实时定位', confirmed: true })));
});

test('a school refusal, lost response or unrelated receipt never causes a second sign-in', async () => {
  for (const [reply, code] of [
    [Response.json({ code: 'CPDAILY_CHECKIN_REJECTED' }, { status: 409 }), 'CPDAILY_CHECKIN_REJECTED'],
    [Response.json({ code: 'CPDAILY_UPSTREAM' }, { status: 502 }), 'CPDAILY_UPSTREAM'],
    [Response.json({ instanceId: 'other', status: 'SIGNED' }), 'CPDAILY_WRITE_UNKNOWN'],
    [Response.json({ instanceId: 'instance', status: 'PENDING' }), 'CPDAILY_WRITE_UNKNOWN'],
    [null, 'CPDAILY_WRITE_UNKNOWN'],
  ] as const) {
    let requests = 0;
    const api = createApi(endpoints, async () => {
      requests++;
      if (!reply) throw new TypeError('offline');
      return reply;
    });
    api.setSession('test');
    await assert.rejects(api.cpdailySubmitCheckin('dorm', 'task', 'instance', position), { code });
    assert.equal(requests, 1);
  }
});
