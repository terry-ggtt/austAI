import assert from 'node:assert/strict';
import test from 'node:test';
import { endAfter, nextExamTick, examStatus, officialExamStatus, upcomingExams } from '../src/examPresentation';
import { createApi } from '../src/api';
import { timetableRows } from '../src/timetableGrid';

const exam = { id: 'local1', name: 'Fixture exam', type: '期末', day: '2026-12-07',
  start: '10:00', end: '11:20', room: 'Fixture room' };

test('exam status uses the Shanghai date and switches at the exact start and end', () => {
  assert.equal(examStatus(exam, Date.parse('2026-12-06T15:00:00Z')), '即将考试 · 还剩 11 小时 0 分钟');
  assert.equal(examStatus(exam, Date.parse('2026-12-07T01:59:59Z')), '今天考试 · 还剩 1 分钟');
  assert.equal(examStatus(exam, Date.parse('2026-12-07T02:00:00Z')), '考试进行中');
  assert.equal(examStatus(exam, Date.parse('2026-12-07T03:20:00Z')), '已考完');
});

test('official countdown handles seconds and keeps school completion authoritative', () => {
  const official = { day: exam.day, start: '10:00:00', end: '11:20' };
  assert.equal(officialExamStatus(official, false, Date.parse('2026-12-06T15:00:00Z')), '距开考 11 小时 0 分钟');
  assert.equal(officialExamStatus(official, false, Date.parse('2026-12-07T01:59:59Z')), '距开考 1 秒');
  assert.equal(officialExamStatus(official, false, Date.parse('2026-12-07T02:00:00Z')), '考试进行中');
  assert.equal(officialExamStatus(official, false, Date.parse('2026-12-07T03:20:00Z')), '时间已过 · 待教务确认');
  assert.equal(officialExamStatus(official, true, Date.parse('2026-12-06T15:00:00Z')), '已完成');
});

test('the home agenda orders upcoming exams and excludes the exact 72-hour boundary', () => {
  const task = { courseCode: 'C-1', courseName: exam.name, date: exam.day,
    examTaskId: '11', examType: 2, examTypeName: '期末', finished: false, lessonId: '21',
    lessonNo: 'L-1', placeName: '教务考场', timeStart: '10:00:00', timeEnd: '11:20' };
  const now = Date.parse('2026-12-07T00:00:00+08:00');
  const manual = [
    exam,
    { ...exam, id: 'earlier', name: '另一门考试', start: '09:00' },
    { ...exam, id: 'almost', day: '2026-12-09', start: '23:59', end: '23:59:59' },
    { ...exam, id: 'boundary', day: '2026-12-10', start: '00:00' },
    { ...exam, id: 'past', day: '2026-12-06' },
    { ...exam, id: 'invalid', start: '待定' },
  ];

  const upcoming = upcomingExams([task, { ...task, examTaskId: '12', date: '2026-12-08', finished: true }], manual, now);
  assert.deepEqual(upcoming.map(row => row.id), ['manual-earlier', 'official-11', 'manual-almost']);
  assert.equal(upcoming[1].room, '教务考场');
});

test('weekly grid places distinct exams in an exact clock row without creating course occurrences', () => {
  const days = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'];
  const anotherDay = { ...exam, id: 'local2', day: days[1] };
  const outsideWeek = { ...exam, id: 'local3', day: '2026-12-14' };
  const rows = timetableRows(days, [], [exam, anotherDay, outsideWeek]);
  const examRows = rows.filter(row => row.label === '考试');
  assert.equal(examRows.length, 1);
  assert.deepEqual(examRows[0].examCells, [[exam], [anotherDay], [], [], [], [], []]);
  assert.equal(rows.flatMap(row => row.cells.flat()).length, 0);
});

test('official exam reads bind semester and project, force refresh, and trust finished', async () => {
  const task = { courseCode: 'C-1', courseName: 'Fixture exam', date: '2026-12-07',
    examTaskId: '11', examType: 2, examTypeName: '期末', finished: false, lessonId: '21',
    lessonNo: 'L-1', placeName: 'Fixture room', timeStart: '10:00:00', timeEnd: '11:20' };
  let response = { semesterId: '280', tasks: [task] };
  const api = createApi({ java: 'http://127.0.0.1:8080', agent: 'http://127.0.0.1:8000' }, async (input, init) => {
    const request = new URL(String(input));
    assert.equal(request.pathname, '/api/v1/academic/exams/me');
    assert.equal(request.searchParams.get('semesterId'), '280');
    assert.equal(request.searchParams.get('bizTypeId'), 'project-1');
    assert.equal(request.searchParams.get('refresh'), 'true');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer ' + 'x'.repeat(43));
    return new Response(JSON.stringify(response));
  });
  api.setSession('x'.repeat(43));
  const result = await api.examSchedule('280', 'project-1', true);
  assert.equal(result.tasks[0].finished, false);
  assert.notEqual(result.tasks[0].examTaskId, result.tasks[0].lessonId);
  response = { semesterId: '280', tasks: [] };
  assert.deepEqual((await api.examSchedule('280', 'project-1', true)).tasks, []);
  response = { semesterId: '300', tasks: [] };
  await assert.rejects(api.examSchedule('280', 'project-1', true));
});

test('a matched exam chat with verified evidence passes the Android SSE response checks', async () => {
  const question = '我的考试';
  const card = { kind: 'ACADEMIC_INFO', id: 'get_exam_schedule', title: '教务考试安排' };
  const payload = { answer: '学期 340 共 1 条符合条件的考试。', notices: [], citations: [],
    warnings: [], coverage: { status: 'NOT_CHECKED' }, request_id: 'exam-fixture',
    outcome: 'MATCHES', error_code: null, composition: 'DATA_ONLY', campus_cards: [card] };
  const events = [
    'event: card\ndata: ' + JSON.stringify(card) + '\n\n',
    'event: done\ndata: ' + JSON.stringify({ status: 200, response: payload }) + '\n\n',
  ].join('');
  const api = createApi({ java: 'http://localhost:8080', agent: 'http://localhost:8000' }, async (_, init) => {
    assert.equal(JSON.parse(String(init?.body)).question, question);
    return new Response(events, { headers: { 'Content-Type': 'text/event-stream' } });
  });
  api.setSession('x'.repeat(43));
  const response = await api.ask(question, 'exam-fixture', undefined, undefined, undefined,
    undefined, undefined, { receive: () => {} });
  assert.deepEqual(response.campus_cards, [card]);
  assert.equal(response.answer, payload.answer);
});

test('exam timers stop when idle and only tick by second for imminent official exams', () => {
  const start = Date.parse(exam.day + 'T10:00:00+08:00');
  const task = { courseCode: 'C-1', courseName: exam.name, date: exam.day,
    examTaskId: '11', examType: 2, examTypeName: '期末', finished: false, lessonId: '21',
    lessonNo: 'L-1', placeName: '教务考场', timeStart: '10:00:00', timeEnd: '11:20' };
  assert.equal(nextExamTick([task], [], start - 3600000), 60000);
  assert.equal(nextExamTick([task], [], start - 50000), 1000);
  assert.equal(nextExamTick([], [exam], start - 50000), 50000);
  assert.equal(nextExamTick([{ ...task, finished: true }], [], start - 10000), null);
  assert.equal(nextExamTick([task], [exam], start), 80 * 60000);
  assert.equal(nextExamTick([task], [exam], start + 80 * 60000), null);
  assert.equal(endAfter('09:45', 90), '11:15');
  assert.equal(endAfter('23:00', 60), null);
  assert.equal(endAfter('09:6', 90), null);
});
