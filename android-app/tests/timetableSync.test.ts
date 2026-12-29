import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createApi } from '../src/api';
import { AppError } from '../src/network';
import { createTodayReader, SYNC_POLL_MS, type DayWindow } from '../src/timetableSync';
import { coursesForDay } from '../src/homePresentation';

const day = '2026-12-29';
const stale = { status: 'SYNC_STALE', semesterId: 'term', lastSyncedAt: '2026-12-26T08:00:00Z',
  courses: [{ id: 1, course: { semesterId: 'term', date: day, courseName: '合成课程', startTime: '08:00', endTime: '09:40' } }] };
const empty = { status: 'NO_DATA', semesterId: 'term', courses: [] };
const windowPath = 'GET timetable?start=' + day + '&end=' + day;
const statusPath = 'GET schedule/sync-status';
const post = 'POST schedule/current/sync';

function fixture(...responses: [unknown, number?][]) {
  const calls: string[] = [];
  const api = createApi({ java: 'http://localhost:8081', agent: 'http://localhost:8001' }, async (url, init) => {
    calls.push(init?.method + ' ' + String(url).split('/academic/')[1]);
    const [body, status = 200] = responses.shift() ?? [{}, 500];
    return Response.json(body, { status });
  });
  api.setSession('x'.repeat(43));
  const read = createTodayReader(api);
  const controller = new AbortController();
  const previews: (DayWindow | undefined)[] = [];
  return { calls, controller, previews, load: (manual = false) =>
    read(day, controller.signal, manual, previous => previews.push(previous)) };
}

test('verified empty days and unrelated failures never launch a semester sync', async () => {
  const f = fixture([empty], [{}, 503]);
  assert.deepEqual(await f.load(), empty);
  await assert.rejects(f.load(), { kind: 'server' });
  assert.deepEqual(f.calls, [windowPath, windowPath]);
  assert.equal(f.previews.length, 0);
});

test('an aged day with SUCCESS starts one sync, follows progress and returns the new verified day', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture([stale], [{ status: 'SUCCESS' }], [{ connected: true }], [{ status: 'SUCCESS' }], [stale], [{ status: 'WAITING' }, 202],
    [{ status: 'RUNNING' }], [{ status: 'SUCCESS' }], [empty]);
  const result = f.load();
  await setImmediate();
  const preview = f.previews[0]!;
  assert.equal(coursesForDay(preview, day).state, 'previous');
  assert.equal(coursesForDay(preview, '2026-12-30').state, 'stale');
  assert.equal(coursesForDay({ ...preview, semesterId: 'other' }, day).state, 'stale');
  assert.equal(coursesForDay({ ...preview, lastSyncedAt: null }, day).state, 'stale');
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(SYNC_POLL_MS);
    await setImmediate();
  }
  assert.deepEqual(await result, empty);
  assert.deepEqual(f.calls, [windowPath, statusPath, 'GET session', statusPath, windowPath, post, statusPath, statusPath, windowPath]);
});

test('a sync completed during session recovery is never submitted again', async () => {
  const f = fixture([stale], [{ status: 'NOT_SYNCED' }], [{ connected: true }], [{ status: 'SUCCESS' }], [empty]);
  assert.deepEqual(await f.load(), empty);
  assert.deepEqual(f.calls, [windowPath, statusPath, 'GET session', statusPath, windowPath]);
});

test('login with an unresolved term joins the running job and reads today without a second submission', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture([{ code: 'CURRENT_TERM_UNAVAILABLE' }, 409], [{ status: 'RUNNING' }],
    [{ status: 'SUCCESS' }], [{ ...stale, status: 'READY' }]);
  const result = f.load();
  await setImmediate();
  t.mock.timers.tick(SYNC_POLL_MS);
  assert.equal((await result).status, 'READY');
  assert.deepEqual(f.calls, [windowPath, statusPath, statusPath, windowPath]);
});

test('a failed job is throttled, manual retry still requires a verified day after SUCCESS', async () => {
  const failed = { status: 'FAILED', errorCode: 'SCHOOL_TIMEOUT' };
  const f = fixture([stale], [failed], [{ connected: true }], [failed], [failed, 202],
    [stale], [failed], [stale], [failed], [{ connected: true }], [failed], [{ status: 'SUCCESS' }, 202], [stale]);
  await assert.rejects(f.load(), { code: 'SCHOOL_TIMEOUT' });
  await assert.rejects(f.load(), { code: 'SCHOOL_TIMEOUT' });
  assert.equal(f.calls.filter(path => path === post).length, 1);
  await assert.rejects(f.load(true), /尚未核验/);
  assert.equal(f.calls.filter(path => path === post).length, 2);
});

test('leaving home stops polling and a rejected school session stops before the sync POST', async () => {
  const f = fixture([stale], [{ status: 'RUNNING' }]);
  const waiting = f.load();
  await setImmediate();
  f.controller.abort();
  await assert.rejects(waiting, { kind: 'cancelled' });
  assert.deepEqual(f.calls, [windowPath, statusPath]);

  const expired = fixture([stale], [{ status: 'SUCCESS' }], [{ code: 'SCHOOL_REAUTHENTICATION_REQUIRED' }, 409]);
  await assert.rejects(expired.load(), error => error instanceof AppError && error.kind === 'expired');
  assert.deepEqual(expired.calls, [windowPath, statusPath, 'GET session']);
});
