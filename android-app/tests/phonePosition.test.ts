import assert from 'node:assert/strict';
import { test } from 'node:test';
import { phonePosition } from '../src/phonePosition';

const timestamp = Date.parse('2026-12-07T12:00:00Z');
const fixture = { longitude: 10.12345678, latitude: -20.12345678, accuracyMeters: 12, timestamp };

test('the campus request carries the actual fix and its time in WGS84', () => {
  assert.deepEqual(phonePosition(fixture, timestamp), {
    longitude: '10.1234568', latitude: '-20.1234568', accuracyMeters: 12,
    capturedAt: '2026-12-07T12:00:00.000Z', coordSystem: 'WGS84',
  });
});

test('inaccurate, stale, future and invalid positions cannot become a campus request', () => {
  for (const invalid of [
    { ...fixture, accuracyMeters: 51 },
    { ...fixture, timestamp: timestamp - 30_001 },
    { ...fixture, timestamp: timestamp + 5_001 },
    { ...fixture, longitude: 181 },
    { ...fixture, latitude: NaN },
    null,
  ]) assert.throws(() => phonePosition(invalid, timestamp));
});
