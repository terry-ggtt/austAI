import assert from 'node:assert/strict';
import test from 'node:test';
import { PERSONA_CATALOG, resolvePersonaMeta } from '../src/personaCatalog';

test('persona catalog covers moe, cartoon, luxury, female-oriented, male-oriented, and robot styles', () => {
  const ids = PERSONA_CATALOG.map(item => item.id);
  assert.deepEqual(ids, ['moe', 'cartoon', 'luxury', 'senior_boy', 'senior_girl', 'robot']);
  for (const item of PERSONA_CATALOG) {
    assert.ok(item.name.length > 0);
    assert.ok(item.badge.length > 0);
    assert.equal(item.tips.length, 3);
    assert.ok(item.tips.every(tip => tip.length >= 10));
  }
  assert.equal(resolvePersonaMeta('senior_boy').name, '陆星河');
  assert.equal(resolvePersonaMeta('senior_girl').name, '林知夏');
  assert.equal(resolvePersonaMeta('unknown-id').id, 'moe');
});
