import type { z } from 'zod';
import { creditLabels } from './activityPresentation';
import type { Activity, CourseOccurrence, timetable } from './contracts';

/** Select the requested Shanghai day from the current semester window, in chronological order. */
export function coursesForDay(window: z.infer<typeof timetable>, day: string) {
  const rows = window.courses.filter(({ course }) => course.date === day
    && (!window.semesterId || course.semesterId === window.semesterId));
  rows.sort((a, b) => a.course.startTime.localeCompare(b.course.startTime) || a.id - b.id);
  if (window.status === 'SYNC_STALE') {
    // A verified snapshot may have aged out. It can preview known classes, never prove an empty day.
    return window.semesterId && window.lastSyncedAt && rows.length
      ? { state: 'previous', rows } as const : { state: 'stale' } as const;
  }
  return { state: 'ready', rows } as const;
}

/**
 * Prioritize ongoing and upcoming classes, without hiding overlaps or dropping the day's history.
 * Input has already been filtered and ordered by coursesForDay.
 */
export function agendaPreview(rows: CourseOccurrence[], now: number) {
  const remaining = rows.filter(({ course }) => Date.parse(course.date + 'T' + course.endTime + '+08:00') > now);
  const current = remaining.filter(({ course }) => Date.parse(course.date + 'T' + course.startTime + '+08:00') <= now);
  if (!remaining.length) return { visible: rows.slice(-1), title: '今日课程已结束' };
  return { visible: remaining.slice(0, Math.max(2, current.length)), title: current.length ? '正在上课' : '接下来' };
}

/** Format period numbers only when the course supplies a valid start period. */
export function coursePeriods({ course: { startUnit, endUnit } }: CourseOccurrence) {
  if (startUnit == null || !Number.isInteger(startUnit) || startUnit < 1) return undefined;
  if (endUnit == null || endUnit === startUnit) return `第 ${startUnit} 节`;
  if (Number.isInteger(endUnit) && endUnit > startUnit) return `第 ${startUnit}–${endUnit} 节`;
  return undefined;
}

/** Choose an even shortcut grid from available screen width and system text scale. */
export function shortcutColumns(width: number, fontScale: number) {
  if (width >= 380 && fontScale <= 1.1) return 4;
  return width >= 350 && fontScale < 1.35 ? 3 : 2;
}

const onlineVenue = /线上|在线活动|腾讯会议|钉钉|飞书会议|Zoom\b|Teams\b|QQ\s*群/i;
const offlineVenue = /线下|校区|教学楼|楼\s*[A-Z0-9]|实验楼|报告厅|会议室|教室|体育馆|图书馆|操场|广场|礼堂|活动室|[\p{Script=Han}]{2,}楼(?:$|[\s、，,（(·-])/iu;

/**
 * Format the activity list's published metadata for the home card.
 * `formatTime` converts a platform timestamp to Shanghai display text or returns an empty string.
 */
export function homeActivityDetails(item: Activity, formatTime: (value: unknown) => string) {
  const address = typeof item.fields.address === 'string' ? item.fields.address.trim() : '';
  const place = /^\s*(?:[-—]+|null|undefined|无|暂无)\s*$/i.test(address) ? '' : address;
  const online = onlineVenue.test(place);
  const offline = /线下/.test(place) || !online && offlineVenue.test(place);
  const format = online && offline ? '线上及线下' : online ? '线上' : offline ? '线下' : '形式待确认';
  const start = formatTime(item.fields.startTime);
  const end = formatTime(item.fields.endTime);
  const time = start ? [start, end].filter(Boolean).join(' – ') : end ? `开始待公布 · 结束 ${end}` : '时间待公布';
  const hasCredits = item.creditStatus === 'AVAILABLE' && !!item.credits?.length;
  const hours = hasCredits ? creditLabels(item) : [item.creditStatus === 'UNAVAILABLE' ? '学时暂未获取' : '学时待公布'];
  return { format, place: place || '地点待公布', time, hours, hasCredits };
}
