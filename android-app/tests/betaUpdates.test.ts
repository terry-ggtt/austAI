import assert from 'node:assert/strict';
import test from 'node:test';
import { createApi } from '../src/api';
import { readBetaUpdateProgress, updateSize } from '../src/betaUpdateProgress';

const endpoints = { java: 'https://beta.example.test', agent: 'https://beta.example.test' };
const metadata = { packageName: 'dev.austai.campus', versionCode: 7, versionName: '2.1.0-beta.4',
  size: 100, sha256: 'a'.repeat(64) } as const;
const authentication = 'Basic Zml4dHVyZTpmaXh0dXJl';

test('download progress uses actual full bytes and requires complete bytes to begin verification', () => {
  const release = { versionCode: 10, size: 104_857_600 };
  const event = { versionCode: 10, totalBytes: release.size, downloadedBytes: 52_428_800, phase: 'downloading' };
  const progress = readBetaUpdateProgress(event, release);
  assert.equal(progress?.percent, 50);
  assert.equal(updateSize(progress!.downloadedBytes), '50.0 MB');
  assert.equal(updateSize(progress!.totalBytes), '100.0 MB');
  assert.equal(readBetaUpdateProgress({ ...event, downloadedBytes: release.size - 1 }, release)?.percent, 99);
  assert.equal(readBetaUpdateProgress({ ...event, phase: 'verifying' }, release), null);
  assert.equal(readBetaUpdateProgress({ ...event, downloadedBytes: release.size, phase: 'verifying' }, release)?.percent, 100);
  assert.equal(readBetaUpdateProgress({ ...event, versionCode: 9 }, release), null);
  assert.equal(readBetaUpdateProgress({ ...event, totalBytes: 1 }, release), null);
  assert.equal(readBetaUpdateProgress({ ...event, downloadedBytes: release.size + 1 }, release), null);
});

test('startup accepts only a newer package and sends invitation credentials without a school session', async () => {
  const api = createApi(endpoints, async (input, init) => {
    assert.equal(String(input), 'https://beta.example.test/updates/beta/latest.json');
    assert.equal(init?.redirect, 'error');
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('Authorization'), authentication);
    assert.equal(headers.get('X-Aust-Session'), null);
    return Response.json(metadata);
  }, undefined, authentication);
  api.setSession('b'.repeat(43));
  assert.deepEqual(await api.latestBetaUpdate(6), metadata);
  assert.equal(await api.latestBetaUpdate(7), null);
  assert.equal(await api.latestBetaUpdate(8), null);
});

test('release notes survive update checks without changing installer arguments', async () => {
  const announced = { ...metadata, releaseNotes: '修复了一些已知的bug' };
  const api = createApi(endpoints, async () => Response.json(announced));
  const update = await api.latestBetaUpdate(6);
  assert.deepEqual(update, announced);
  await api.applyBetaUpdate(announced, async (...args) => {
    assert.deepEqual(args, [7, 100, metadata.sha256, '']);
    return 'READY';
  });
});

test('a missing feed is optional and an invalid manifest never reaches the installer', async () => {
  const empty = createApi(endpoints, async () => new Response(null, { status: 404 }), undefined, authentication);
  assert.equal(await empty.latestBetaUpdate(6), null);
  for (const invalid of [{ packageName: 'dev.austai.campus.local' }, { sha256: 'bad' }, { size: 250_000_001 }]) {
    const api = createApi(endpoints, async () => Response.json({ ...metadata, ...invalid }), undefined, authentication);
    await assert.rejects(api.latestBetaUpdate(6), { kind: 'response' });
  }
  const insecure = { java: 'http://127.0.0.1:8081', agent: 'http://127.0.0.1:8001' };
  await assert.rejects(createApi(insecure).latestBetaUpdate(6), { kind: 'config' });
});

test('installer receives only checked release metadata and the invitation header', async () => {
  const api = createApi(endpoints, fetch, undefined, authentication);
  assert.equal(await api.applyBetaUpdate(metadata, async (...args) => {
    assert.deepEqual(args, [7, 100, metadata.sha256, authentication]);
    return 'INSTALLER';
  }), 'INSTALLER');
});

test('a verified background transfer can finish without launching the installer', async () => {
  const api = createApi(endpoints);
  assert.equal(await api.applyBetaUpdate(metadata, async () => 'READY'), 'READY');
});

test('the public Beta gateway can update without a campus or invitation credential', async () => {
  const api = createApi(endpoints, async (input, init) => {
    assert.equal(String(input), 'https://beta.example.test/updates/beta/latest.json');
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('Authorization'), null);
    assert.equal(headers.get('X-Aust-Session'), null);
    return Response.json(metadata);
  });
  api.setSession('b'.repeat(43));
  const update = await api.latestBetaUpdate(6);
  assert.ok(update);
  assert.equal(await api.applyBetaUpdate(update, async (...args) => {
    assert.deepEqual(args, [7, 100, metadata.sha256, '']);
    return 'INSTALLER';
  }), 'INSTALLER');
});
