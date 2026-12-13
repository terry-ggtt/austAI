import assert from 'node:assert/strict';
import test from 'node:test';
import { AcademicCache, recentVerification } from '../src/academicCache';
import { examSchedule, gradeOverview, semesters } from '../src/contracts';
import { freePair } from '../src/classroomPeriods';

test('offline access requires a recent verification and rejects clock rollback', () => {
  assert.equal(recentVerification(undefined), false);
  assert.equal(recentVerification(100, 99), false);
  assert.equal(recentVerification(100, 101), true);
  assert.equal(recentVerification(100, 86_400_100), false);
});

test('encrypted store adapter isolates owners and validates persisted academic results after restart', async () => {
  let raw: string | null = 'malformed';
  const store = {
    async getItemAsync() { return raw; },
    async setItemAsync(_: string, value: string) { raw = value; },
    async deleteItemAsync() { raw = null; },
  };
  const open = (owner = 'a') => new AcademicCache(store, 'example', owner);
  const cache = open();
  const exams = { semesterId: 'spring', tasks: [] };
  const grades = { totalCredits: { value: 3, status: 'OK' }, totalGp: { value: 4, status: 'OK' }, courseCount: 1, years: [], coverage: 'OFFICIAL_RESPONSE', fetchedAt: '2026-11-01' };
  await Promise.all([cache.write('exams', exams), cache.write('grades', grades)]);
  assert.deepEqual((await open().read('exams', examSchedule))?.data, exams);
  assert.deepEqual((await open().read('grades', gradeOverview))?.data, grades);
  assert.equal(await open('b').read('grades', gradeOverview), undefined);
  assert.equal(await open().read('exams', semesters), undefined);
  await Promise.all([cache.write('pending', exams), cache.clear()]);
  assert.equal(raw, null);
});

test('both periods must be available and an unknown school status cannot match', () => {
  const freeUnits = [{ unit: 1 }, { unit: 2 }];
  assert.equal(freePair({ freeUnits }, 1), true);
  assert.equal(freePair({ freeUnits: freeUnits.slice(1) }, 1), false);
  assert.equal(freePair({ freeUnits, units: [{ unit: 1, status: 'AVAILABLE' }, { unit: 2, status: 'UNKNOWN' }] }, 1), false);
});
