import assert from 'node:assert/strict';
import { test } from 'node:test';
import { courseTask } from '../src/contracts';
import { changedDraftValues, dateLabel, draftChanges, draftPatchApplied, draftValue, makeDraftPatch, requiredDraftFields, weekRange, weeksForParity } from '../src/courseDraftEditor';

const first = '65e1de85-36a3-4ce2-8733-03a634e54511';
const second = '65e1de85-36a3-4ce2-8733-03a634e54512';
const revision = '65e1de85-36a3-4ce2-8733-03a634e54513';
const next = '65e1de85-36a3-4ce2-8733-03a634e54514';
const task = courseTask.parse({ active: true, revision, groups: [
  { draft_item_id: first, course_name: '实验课', classroom: 'A302', teacher: '合成教师（TEST01）', date: null,
    weeks: [4, 7, 9, 11], day_of_week: 3, start_section: 9, end_section: 12,
    source: 'AI_IMAGE', missing_fields: [], uncertain_fields: [] },
  { draft_item_id: second, weeks: [7], source: 'AI_IMAGE', missing_fields: ['course_name'], uncertain_fields: [] },
] });

test('isolates direct edit fields and keeps time updates atomic', () => {
  const [group] = task.groups;
  assert.deepEqual(changedDraftValues(group, { course_name: '  Python实验 ', classroom: 'A302' }), { course_name: 'Python实验' });
  assert.deepEqual(changedDraftValues(group, { teacher: '  ' }), { teacher: null });
  assert.deepEqual(changedDraftValues(group, { day_of_week: 4 }), { day_of_week: 4 });
  assert.deepEqual(changedDraftValues(group, { start_section: 9, end_section: 11 }), { start_section: 9, end_section: 11 });
  assert.deepEqual(changedDraftValues(group, { start_time: '14:00', end_time: '16:00' }), { start_time: '14:00', end_time: '16:00' });
  assert.deepEqual(changedDraftValues(group, { date: '2026-12-09' }), { date: '2026-12-09' });
  assert.equal(dateLabel('2026-12-09'), '2026年12月9日');
  assert.equal(draftValue(group, 'time'), '第9–12节 · 17:50–21:55');
  assert.equal(group.course_name, '实验课');
  assert.equal(group.teacher, '合成教师（TEST01）');
});

test('preserves selected weeks, uses the requested repeat mode and displays ranges', () => {
  const [group] = task.groups;
  assert.equal(draftValue(group, 'weeks'), '第4、7、9、11周');
  assert.deepEqual(weeksForParity(group.weeks, 'EVERY'), [4, 7, 9, 11]);
  assert.deepEqual(weeksForParity(group.weeks, 'ODD'), [7, 9, 11]);
  assert.deepEqual(weeksForParity(group.weeks, 'EVEN'), [4]);
  assert.deepEqual(weekRange(7, 17, 'EVEN'), [8, 10, 12, 14, 16]);
  assert.deepEqual(changedDraftValues(group, { parity: 'ODD' }), { parity: 'ODD' });
  assert.equal(draftValue({ ...group, weeks: weekRange(7, 17), week_mode: 'RANGE' }, 'weeks'), '第7–17周');
});

test('optional draft fields do not block preview and dated drafts retain their schedule', () => {
  const [group] = task.groups;
  assert.deepEqual(requiredDraftFields({ ...group, missing_fields: ['teacher', 'course_type', 'parity', 'semester_id', 'weeks'] }), ['weeks']);
  const dated = { ...group, date: '2026-12-09', weeks: [], missing_fields: ['weeks', 'day_of_week', 'teacher'] };
  assert.equal(draftValue(dated, 'weeks'), '2026年12月9日');
  assert.deepEqual(requiredDraftFields(dated), []);
});

test('targets only selected draft IDs and verifies the new revision before displaying feedback', () => {
  assert.equal(makeDraftPatch(task, [first], { course_name: 'Python实验' }, true), null);
  assert.equal(makeDraftPatch(task, [second, second], { course_name: 'Python实验' }), null);
  const patch = makeDraftPatch(task, [second], { course_name: 'Python实验' }, true);
  assert.deepEqual(patch, { revision, ids: [second], course_name: 'Python实验', only_missing_name: true, save_only: true });
  assert.ok(patch);
  assert.equal(draftPatchApplied(task, patch), false);
  const updated = { ...task, revision: next, groups: [task.groups[0], { ...task.groups[1], course_name: 'Python实验' }] };
  assert.equal(draftPatchApplied(updated, patch), true);
  assert.deepEqual(draftChanges(task, updated, patch.ids), ['第2组 · 课程名称：待填写 → Python实验']);
  assert.equal(task.groups[1].course_name, undefined);
});
