import assert from 'node:assert/strict';
import test from 'node:test';
import { activity, timetable } from '../src/contracts';
import { agendaPreview, coursePeriods, coursesForDay, homeActivityDetails, shortcutColumns } from '../src/homePresentation';

const day = '2026-11-26';

test('today distinguishes a verified empty day from stale data and preserves a single course', () => {
  const row = { id: 1, course: { semesterId: 'active', courseName: '合成课程', date: day, startTime: '08:00', endTime: '09:45',
    classroom: '合成教室', startUnit: 1, endUnit: 2 } };
  assert.deepEqual(coursesForDay(timetable.parse({ status: 'NO_DATA', semesterId: 'active', courses: [] }), day),
    { state: 'ready', rows: [] });
  assert.deepEqual(coursesForDay(timetable.parse({ status: 'SYNC_STALE', courses: [row] }), day), { state: 'stale' });
  const ready = coursesForDay(timetable.parse({ status: 'READY', semesterId: 'active', courses: [row] }), day);
  assert.equal(ready.state, 'ready');
  if (ready.state === 'ready') {
    assert.equal(ready.rows[0].course.classroom, row.course.classroom);
    assert.equal(ready.rows[0].course.endTime, '09:45');
    assert.equal(coursePeriods(ready.rows[0]), '第 1–2 节');
  }
});

test('sorts all courses today and excludes other days or semesters', () => {
  const course = { semesterId: 'active', courseName: '合成课程', date: day, startTime: '14:00', endTime: '15:00' };
  const window = timetable.parse({ status: 'READY', semesterId: 'active', courses: [
    { id: 3, course }, { id: 1, course: { ...course, startTime: '08:00', endTime: '09:00' } },
    { id: 2, course: { ...course, startTime: '10:00', endTime: '11:00' }, source: 'MANUAL' },
    { id: 4, course: { ...course, date: '2026-11-27' } },
    { id: 5, course: { ...course, semesterId: 'old' } },
  ] });
  const ready = coursesForDay(window, day);
  assert.equal(ready.state, 'ready');
  if (ready.state === 'ready') {
    assert.deepEqual(ready.rows.map(item => item.id), [1, 2, 3]);
    assert.equal(coursePeriods(ready.rows[0]), undefined);
  }
});

/** Use canonical strings as timestamp fixtures without loading the native UI module. */
function time(value: unknown) { return typeof value === 'string' ? value : ''; }

test('presents each announced credit and the published venue and time', () => {
  const credits = [{ categoryId: null, category: '志愿服务', hours: 2 }, { categoryId: null, category: '创新实践', hours: 0.5 }];
  const item = activity.parse({ id: '11', name: '合成线下活动', creditStatus: 'AVAILABLE', credits,
    fields: { address: '明德楼 A301', startTime: '11月26日 14:00', endTime: '11月26日 16:00' } });
  assert.deepEqual(homeActivityDetails(item, time), {
    format: '线下', place: '明德楼 A301', time: '11月26日 14:00 – 11月26日 16:00',
    hours: ['志愿服务 · 2 学时', '创新实践 · 0.5 学时'], hasCredits: true,
  });
  const online = { ...item, fields: { ...item.fields, address: '腾讯会议室' } };
  assert.equal(homeActivityDetails(online, time).format, '线上');
  assert.equal(homeActivityDetails(online, time).place, '腾讯会议室');
});

test('missing venue, times and unpublished credits stay explicit', () => {
  const item = activity.parse({ id: '12', name: '合成活动', creditStatus: 'NOT_PUBLISHED',
    hours: null, fields: { address: null, startTime: null, endTime: null } });
  assert.deepEqual(homeActivityDetails(item, time), {
    format: '形式待确认', place: '地点待公布', time: '时间待公布', hours: ['学时待公布'], hasCredits: false,
  });
  const missing = { ...item, creditStatus: 'UNAVAILABLE' as const,
    fields: { address: 'undefined', endTime: '11月27日 00:15' } };
  assert.equal(homeActivityDetails(missing, time).place, '地点待公布');
  assert.equal(homeActivityDetails(missing, time).time, '开始待公布 · 结束 11月27日 00:15');
  assert.deepEqual(homeActivityDetails(missing, time).hours, ['学时暂未获取']);
  assert.equal(homeActivityDetails({ ...item, fields: { address: '待通知' } }, time).format, '形式待确认');
});

test('shortcuts use fewer columns on small or larger-text screens', () => {
  assert.equal(shortcutColumns(320, 1), 2);
  assert.equal(shortcutColumns(360, 1), 3);
  assert.equal(shortcutColumns(430, 1.5), 2);
});

test('home preview keeps simultaneous classes, moves on at end time and stays compact after class', () => {
  const rows = timetable.parse({ status: 'READY', semesterId: 'active', courses:
    ['08:00', '09:00', '09:10', '09:20', '11:00'].map((startTime, id) => ({
      id: id + 1, course: { semesterId: 'active', courseName: '课程' + id, date: day,
        startTime, endTime: id === 0 ? '09:00' : id === 4 ? '12:00' : '10:30' },
    })) }).courses;
  const preview = (time: string) => agendaPreview(rows, Date.parse(day + 'T' + time + '+08:00'));
  assert.deepEqual(preview('07:59').visible.map(row => row.id), [1, 2]);
  assert.deepEqual(preview('09:20').visible.map(row => row.id), [2, 3, 4]);
  assert.equal(preview('10:30').title, '接下来');
  assert.deepEqual(preview('12:00'), { visible: rows.slice(-1), title: '今日课程已结束' });
  assert.equal(shortcutColumns(390, 1), 4);
});
