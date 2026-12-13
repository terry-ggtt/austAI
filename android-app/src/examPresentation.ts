import type { ExamTask } from './contracts';

export type Exam = { id: string; name: string; type: string; day: string; start: string; end: string; room: string };

type ExamTimes = Pick<Exam, 'day' | 'start' | 'end'>;

function campusTime(day: string, time: string) {
  return Date.parse(day + 'T' + (time.length === 5 ? time + ':00' : time) + '+08:00');
}

/** Schedule the next visible countdown change. Only the final minute of official exams shows seconds. */
export function nextExamTick(official: ExamTask[], manual: Exam[], now: number) {
  let next = Infinity;
  function consider(day: string, from: string, until: string, seconds: boolean) {
    const start = campusTime(day, from);
    const end = campusTime(day, until);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end <= now) return;
    if (start <= now) { next = Math.min(next, end - now); return; }
    const remaining = start - now;
    const unit = seconds && remaining < 60000 ? 1000 : 60000;
    next = Math.min(next, remaining % unit || unit);
    if (seconds && remaining >= 60000) next = Math.min(next, remaining - 60000 + 1);
  }
  for (const task of official) if (!task.finished) consider(task.date, task.timeStart, task.timeEnd, true);
  for (const row of manual) consider(row.day, row.start, row.end, false);
  return Number.isFinite(next) ? Math.max(16, next) : null;
}

export function endAfter(start: string, minutes: number) {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(start) || !Number.isInteger(minutes) || minutes <= 0) return null;
  const total = Number(start.slice(0, 2)) * 60 + Number(start.slice(3)) + minutes;
  if (total >= 1440) return null;
  return String(Math.floor(total / 60)).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0');
}

/** The home agenda shows exams starting in less than 72 hours, ordered by campus time. */
export function upcomingExams(official: ExamTask[], manual: Exam[], now: number): Exam[] {
  const school: Exam[] = official.filter(task => !task.finished).map(task => ({
    id: 'official-' + task.examTaskId, name: task.courseName, type: task.examTypeName,
    day: task.date, start: task.timeStart, end: task.timeEnd, room: task.placeName,
  }));
  const seen = new Set<string>();
  return [...school, ...manual.map(exam => ({ ...exam, id: 'manual-' + exam.id }))]
    .map(exam => ({ exam, start: campusTime(exam.day, exam.start), end: campusTime(exam.day, exam.end) }))
    .filter(({ start, end }) => start >= now && start - now < 72 * 60 * 60_000 && end > start)
    .sort((a, b) => a.start - b.start)
    .flatMap(({ exam, start, end }) => {
      const key = JSON.stringify([exam.name.trim(), start, end]);
      if (seen.has(key)) return [];
      seen.add(key);
      return [exam];
    });
}

export function officialExamStatus(exam: ExamTimes, finished: boolean, now: number) {
  if (finished) return '已完成';
  const start = campusTime(exam.day, exam.start);
  const end = campusTime(exam.day, exam.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return '时间待确认';
  if (now >= end) return '时间已过 · 待教务确认';
  if (now >= start) return '考试进行中';
  if (start - now < 60_000) return '距开考 ' + Math.ceil((start - now) / 1000) + ' 秒';
  return '距开考 ' + remainingTime(start, now);
}

/** Formats the exam state from the scheduled campus-local time and a current clock reading. */
export function examStatus(exam: ExamTimes, now: number) {
  const start = campusTime(exam.day, exam.start);
  const end = campusTime(exam.day, exam.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return '时间待确认';
  if (now >= end) return '已考完';
  if (now >= start) return '考试进行中';
  const campusDate = new Date(now + 28_800_000).toISOString().slice(0, 10);
  return (exam.day === campusDate ? '今天考试' : '即将考试') + ' · 还剩 ' + remainingTime(start, now);
}

function remainingTime(start: number, now: number) {
  const minutes = Math.ceil((start - now) / 60_000);
  const hours = Math.floor(minutes / 60);
  return hours >= 24 ? Math.floor(hours / 24) + ' 天 ' + hours % 24 + ' 小时'
    : hours ? hours + ' 小时 ' + minutes % 60 + ' 分钟' : minutes + ' 分钟';
}
