export type Exam = { id: string; name: string; type: string; day: string; start: string; end: string; room: string };

type ExamTimes = Pick<Exam, 'day' | 'start' | 'end'>;

function campusTime(day: string, time: string) {
  return Date.parse(day + 'T' + (time.length === 5 ? time + ':00' : time) + '+08:00');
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
