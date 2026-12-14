import test from 'node:test';
import assert from 'node:assert/strict';
import { watchCpdailyQr } from '../src/cpdailyQr';
import { AppError } from '../src/network';

const connected = { status: 'CONNECTED', connected: true } as const;

test('background cancels the old mobile read, foreground immediately checks the same QR exactly once', async () => {
  const ids: string[] = [];
  const states: string[] = [];
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const watcher = watchCpdailyQr({ async cpdailyPollQr(id) {
    ids.push(id);
    if (ids.length === 1) { await blocked; return { status: 'EXPIRED', connected: false }; }
    return connected;
  } }, 'qr_test_01', status => states.push(status), () => assert.fail());
  const before = watcher.check();
  await watcher.check();
  watcher.pause();
  await watcher.check();
  release();
  await before;
  await watcher.check();
  assert.deepEqual(ids, ['qr_test_01', 'qr_test_01']);
  assert.deepEqual(states, ['CONNECTED']);
  watcher.dispose();
});

test('a temporary network interruption retries automatically, scanning continues through confirmation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const events: string[] = [];
  let calls = 0;
  const watcher = watchCpdailyQr({ async cpdailyPollQr() {
    if (++calls === 1) throw new AppError('timeout');
    return calls === 2 ? { status: 'SCANNED', connected: false } : connected;
  } }, 'qr_test_02', status => events.push(status), (_, retry) => events.push(retry ? 'retry' : 'stop'));
  await watcher.check();
  t.mock.timers.tick(3000);
  await Promise.resolve();
  t.mock.timers.tick(1500);
  await Promise.resolve();
  t.mock.timers.tick(15000);
  assert.deepEqual(events, ['retry', 'SCANNED', 'CONNECTED']);
  assert.equal(calls, 3);
  watcher.dispose();
});

test('mismatch, captcha, inconsistent responses and real expiry stop polling without success', async () => {
  for (const scenario of ['CPDAILY_ACCOUNT_MISMATCH', 'CPDAILY_CAPTCHA', 'invalid', 'expired']) {
    const events: string[] = [];
    const watcher = watchCpdailyQr({ async cpdailyPollQr() {
      if (scenario === 'invalid') return { status: 'CONNECTED', connected: false };
      if (scenario === 'expired') return { status: 'EXPIRED', connected: false };
      throw new AppError('server', 'synthetic', scenario);
    } }, 'qr_test_03', status => events.push(status), (_, retry) => events.push(retry ? 'retry' : 'stop'));
    await watcher.check();
    await watcher.check();
    assert.deepEqual(events, [scenario === 'expired' ? 'EXPIRED' : 'stop']);
    watcher.dispose();
  }
});
