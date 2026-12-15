import assert from 'node:assert/strict';
import test from 'node:test';
import { creditText, stackGradeMetrics } from '../src/gradePresentation';

test('credit display removes floating-point tails while preserving real fractions and zero', () => {
  for (const [value, label] of [[123.74999999999999, '123.75'], [99.999999999, '100'],
    [2.5, '2.5'], [0.75, '0.75'], [1.125, '1.13'], [0, '0']] as const) {
    assert.equal(creditText({ status: 'PARSED', value }), label);
  }
});

test('missing and unparseable credits stay distinct from numeric zero', () => {
  assert.equal(creditText(null), '未提供');
  assert.equal(creditText({ status: 'UNPARSEABLE', value: 0 }), '未提供');
  assert.equal(creditText({ status: 'PARSED', value: null }), '未提供');
});

test('overview stacks metrics on narrow screens and at larger system font scales', () => {
  assert.equal(stackGradeMetrics(320, 1), true);
  assert.equal(stackGradeMetrics(390, 1.35), true);
  assert.equal(stackGradeMetrics(390, 1), false);
  assert.equal(stackGradeMetrics(768, 1.5), false);
});
