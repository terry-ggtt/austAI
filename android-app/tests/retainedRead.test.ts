import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RetainedReadCache } from '../src/retainedReadCache';

test('reopening a fresh query preserves the last result and requests again once stale', () => {
  const cache = new RetainedReadCache<string[]>();
  assert.equal(cache.remaining('recommendations:1', 1_000, 120_000), 0);
  cache.succeed('recommendations:1', ['activity'], 1_000);
  assert.equal(cache.remaining('recommendations:1', 2_000, 120_000), 119_000);
  assert.equal(cache.remaining('recommendations:1', 121_000, 120_000), 0);
  assert.deepEqual(cache.get('recommendations:1')?.state, { type: 'ready', data: ['activity'] });
  assert.equal(cache.get('recommendations:2'), undefined);
  assert.equal(cache.get('all:1'), undefined);
});

test('manual refresh keeps the content and a transient error delays the next automatic attempt', () => {
  const cache = new RetainedReadCache<string>();
  cache.succeed('services', 'official directory', 1_000);
  cache.invalidate('services');
  assert.equal(cache.remaining('services', 2_000, 900_000), 0);
  cache.fail('services', { type: 'error', kind: 'network', message: 'network unavailable' }, 2_000);
  assert.equal(cache.remaining('services', 3_000, 900_000), 899_000);
  assert.equal(cache.get('services')?.refreshError, 'network unavailable');
  assert.deepEqual(cache.get('services')?.state, { type: 'ready', data: 'official directory' });
  cache.succeed('services', 'new directory', 3_000);
  assert.equal(cache.get('services')?.refreshError, undefined);
});

test('denied authorization drops private query snapshots and caches cannot share sessions', () => {
  const first = new RetainedReadCache<string>();
  const next = new RetainedReadCache<string>();
  first.succeed('mine:1', 'private content', 1_000);
  first.succeed('mine:2', 'more private content', 1_000);
  assert.equal(next.get('mine:1'), undefined);
  first.fail('mine:1', { type: 'error', kind: 'binding', message: 'authorization required' }, 5_000);
  assert.equal(first.get('mine:1')?.state.type, 'error');
  assert.equal(first.get('mine:2'), undefined);
});

test('two consumers share one request and leaving either page keeps the other request alive', async () => {
  const cache = new RetainedReadCache<string>();
  const home = new AbortController();
  const activities = new AbortController();
  let calls = 0;
  let finish!: (value: string) => void;
  const load = (signal: AbortSignal) => {
    assert.equal(signal.aborted, false);
    calls += 1;
    return new Promise<string>(resolve => { finish = resolve; });
  };
  const left = assert.rejects(cache.read('eligible:1', load, home.signal));
  const stayed = cache.read('eligible:1', load, activities.signal);
  home.abort();
  await Promise.resolve();
  assert.equal(calls, 1);
  finish('same page');
  await left;
  assert.equal(await stayed, 'same page');
});
