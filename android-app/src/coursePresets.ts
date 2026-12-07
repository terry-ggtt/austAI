/**
 * Verified AUST 12-period schedule presets and term week helpers.
 * Unit clock boundaries match backend classroom-times.properties.
 */

export type TimePreset = {
  id: string;
  label: string;
  sublabel: string;
  startUnit: number;
  endUnit: number;
  startTime: string;
  endTime: string;
  period: 'morning' | 'noon' | 'afternoon' | 'day' | 'evening';
};

export const UNIT_TIMES: readonly { unit: number; start: string; end: string }[] = [
  { unit: 1, start: '08:00', end: '08:45' },
  { unit: 2, start: '08:55', end: '09:40' },
  { unit: 3, start: '10:00', end: '10:45' },
  { unit: 4, start: '10:55', end: '11:40' },
  { unit: 5, start: '14:00', end: '14:45' },
  { unit: 6, start: '14:55', end: '15:40' },
  { unit: 7, start: '16:00', end: '16:45' },
  { unit: 8, start: '16:55', end: '17:40' },
  { unit: 9, start: '17:50', end: '18:35' },
  { unit: 10, start: '19:20', end: '20:05' },
  { unit: 11, start: '20:15', end: '21:00' },
  { unit: 12, start: '21:10', end: '21:55' },
];

export const COURSE_TIME_PRESETS: readonly TimePreset[] = [
  { id: '1-2', label: '第1-2节', sublabel: '08:00–09:40', startUnit: 1, endUnit: 2, startTime: '08:00', endTime: '09:40', period: 'morning' },
  { id: '3-4', label: '第3-4节', sublabel: '10:00–11:40', startUnit: 3, endUnit: 4, startTime: '10:00', endTime: '11:40', period: 'morning' },
  { id: '5-6', label: '第5-6节', sublabel: '14:00–15:40', startUnit: 5, endUnit: 6, startTime: '14:00', endTime: '15:40', period: 'afternoon' },
  { id: '7-8', label: '第7-8节', sublabel: '16:00–17:40', startUnit: 7, endUnit: 8, startTime: '16:00', endTime: '17:40', period: 'afternoon' },
  { id: '9', label: '第9节', sublabel: '17:50–18:35', startUnit: 9, endUnit: 9, startTime: '17:50', endTime: '18:35', period: 'evening' },
  { id: '10-11', label: '第10-11节', sublabel: '19:20–21:00', startUnit: 10, endUnit: 11, startTime: '19:20', endTime: '21:00', period: 'evening' },
  { id: '1-4', label: '一上午 (1-4节)', sublabel: '08:00–11:40', startUnit: 1, endUnit: 4, startTime: '08:00', endTime: '11:40', period: 'morning' },
  { id: '5-8', label: '一下午 (5-8节)', sublabel: '14:00–17:40', startUnit: 5, endUnit: 8, startTime: '14:00', endTime: '17:40', period: 'afternoon' },
  { id: '3-6', label: '一中午 (3-6节)', sublabel: '10:00–15:40', startUnit: 3, endUnit: 6, startTime: '10:00', endTime: '15:40', period: 'noon' },
  { id: '1-8', label: '一整天 (不包括晚上)', sublabel: '08:00–17:40', startUnit: 1, endUnit: 8, startTime: '08:00', endTime: '17:40', period: 'day' },
  { id: '9-11', label: '一晚上 (9-11节)', sublabel: '17:50–21:00', startUnit: 9, endUnit: 11, startTime: '17:50', endTime: '21:00', period: 'evening' },
  { id: '9-12', label: '晚上全段 (9-12节)', sublabel: '17:50–21:55', startUnit: 9, endUnit: 12, startTime: '17:50', endTime: '21:55', period: 'evening' },
];

export const WEEKDAY_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const;

/** Finds a matching preset by unit bounds first, then by exact HH:MM clock bounds. */
export function matchTimePreset(
  startUnit?: number | null,
  endUnit?: number | null,
  startTime?: string | null,
  endTime?: string | null,
): TimePreset | undefined {
  if (startUnit != null && endUnit != null) {
    const byUnits = COURSE_TIME_PRESETS.find(item => item.startUnit === startUnit && item.endUnit === endUnit);
    if (byUnits) return byUnits;
  }
  const start = startTime?.slice(0, 5);
  const end = endTime?.slice(0, 5);
  if (start && end) {
    return COURSE_TIME_PRESETS.find(item => item.startTime === start && item.endTime === end);
  }
  return undefined;
}

/** Computes the verified full-week count of a term within [1, 33] so any weekday 1..7 stays in bounds. */
export function termMaxWeeks(term?: { startsOn: string; endsOn: string } | null): number {
  if (!term) return 20;
  const fullWeeks = Math.floor((Date.parse(term.endsOn) - Date.parse(term.startsOn) + 86_400_000) / 604_800_000);
  return Number.isFinite(fullWeeks) ? Math.max(1, Math.min(33, fullWeeks)) : 20;
}

/** Returns ISO weekday 1..7 (Monday=1) for a YYYY-MM-DD calendar string. */
export function isoWeekday(day: string): number {
  const raw = new Date(`${day}T00:00:00Z`).getUTCDay();
  return Number.isFinite(raw) ? ((raw + 6) % 7) + 1 : 1;
}
