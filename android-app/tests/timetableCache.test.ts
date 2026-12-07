import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TimetableCache } from '../src/timetableCache';

const sync = { status: 'SUCCESS', term: { id: 'term', name: '测试学期',
  startsOn: '2026-09-01', endsOn: '2027-01-31', currentWeek: 12 } } as const;
const ready = { status: 'NO_DATA', semesterId: 'term', courses: [] } as const;
const valid = { ...ready, courses: [] };

test('encrypted cache persists weeks across restarts and rejects a different account or stale result', async () => {
  let value: string | null = null;
  const store = {
    getItemAsync: async () => value,
    setItemAsync: async (_key: string, next: string) => { value = next; },
    deleteItemAsync: async () => { value = null; },
  };
  const cache = new TimetableCache(store, 'test');
  const signal = new AbortController().signal;
  cache.activate('alice');
  await cache.save('alice', '2026-11-16', sync, valid, signal);
  await cache.save('alice', '2026-11-23', sync, { ...valid, status: 'SYNC_STALE' }, signal);
  const restarted = new TimetableCache(store, 'test');
  restarted.activate('bob');
  assert.equal(await restarted.read('bob'), undefined);
  restarted.activate('alice');
  assert.deepEqual((await restarted.read('alice'))?.weeks.map(week => week.start), ['2026-11-16']);
  await restarted.clear();
  assert.equal(value, null);
});

test('logout serializes deletion behind an in-flight save and rejects late requests', async () => {
  let value: string | null = null;
  let release!: () => void;
  let writing!: () => void;
  const started = new Promise<void>(resolve => { writing = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const cache = new TimetableCache({
    getItemAsync: async () => value,
    setItemAsync: async (_key, next) => { writing(); await gate; value = next; },
    deleteItemAsync: async () => { value = null; },
  }, 'test');
  cache.activate('alice');
  const signal = new AbortController().signal;
  const save = cache.save('alice', '2026-11-16', sync, valid, signal);
  await started;
  const clear = cache.clear();
  cache.activate('bob');
  release();
  await Promise.all([save, clear]);
  await cache.save('alice', '2026-11-30', sync, valid, signal);
  assert.equal(value, null);
});
