import type { CourseTask, DraftTimePatch } from './contracts';
import { UNIT_TIMES, WEEKDAY_LABELS } from './coursePresets';

export type DraftGroup = CourseTask['groups'][number];
export type DraftParity = DraftGroup['parity'];
export type DraftField = 'course_name' | 'classroom' | 'teacher' | 'day_of_week' | 'time' | 'weeks' | 'parity';
export type DraftValues = Omit<DraftTimePatch, 'revision' | 'ids' | 'save_only' | 'only_missing_name'>;

export const draftLabels: Record<DraftField, string> = {
  course_name: '课程名称', classroom: '上课地点', teacher: '授课教师', day_of_week: '星期',
  time: '节次与时间', weeks: '周次', parity: '重复方式',
};
export const parityLabels: Record<DraftParity, string> = { EVERY: '每周', ODD: '单周', EVEN: '双周' };

export function weekRange(first: number, last: number, parity: DraftParity = 'EVERY') {
  return weeksForParity(Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => index + first), parity);
}

export function weeksForParity(weeks: number[], parity: DraftParity) {
  return weeks.filter(week => parity === 'EVERY' || week % 2 === (parity === 'ODD' ? 1 : 0));
}

export function requiredDraftFields(group: DraftGroup) {
  const required = ['course_name', 'classroom', 'time', 'start_time', 'end_time', 'start_section', 'end_section',
    ...(group.date ? ['date'] : ['weeks', 'day_of_week'])];
  return group.missing_fields.filter(key => required.includes(key));
}

export function dateLabel(date: string) {
  const [year, month, day] = date.split('-').map(Number);
  return `${year}年${month}月${day}日`;
}

export function draftValue(group: DraftGroup, field: DraftField): string {
  switch (field) {
    case 'day_of_week': return group.day_of_week ? WEEKDAY_LABELS[group.day_of_week - 1] : '';
    case 'weeks': {
      const [first] = group.weeks;
      const last = group.weeks.at(-1);
      if (group.date) return dateLabel(group.date);
      if (!first || !last) return '';
      if (first < last && group.week_mode !== 'LIST' && (group.week_mode === 'RANGE' || weekRange(first, last).join() === group.weeks.join())) return `第${first}–${last}周`;
      return `第${group.weeks.join('、')}周`;
    }
    case 'time': {
      const first = UNIT_TIMES.find(unit => unit.unit === group.start_section);
      const last = UNIT_TIMES.find(unit => unit.unit === group.end_section);
      if (first && last) return `第${first.unit}${first.unit === last.unit ? '' : `–${last.unit}`}节 · ${first.start}–${last.end}`;
      return group.start_time && group.end_time ? `${group.start_time}–${group.end_time}` : group.period ?? '';
    }
    case 'parity': return parityLabels[group.parity];
    default: return group[field] ?? '';
  }
}

export function changedDraftValues(group: DraftGroup, values: DraftValues): DraftValues {
  const changes: DraftValues = {};
  for (const [name, value] of Object.entries(values)) {
    const key = name as keyof DraftValues;
    const normalized = ['course_name', 'classroom', 'teacher'].includes(key) && typeof value === 'string' ? value.trim() || null : value;
    if (JSON.stringify(normalized ?? null) !== JSON.stringify(group[key] ?? null)) Object.assign(changes, { [key]: normalized });
  }
  // A time selection is atomic even when one boundary stays the same.
  if ('start_section' in changes || 'end_section' in changes) {
    Object.assign(changes, { start_section: values.start_section, end_section: values.end_section });
  }
  if ('start_time' in changes || 'end_time' in changes) {
    Object.assign(changes, { start_time: values.start_time, end_time: values.end_time });
  }
  return changes;
}

export function makeDraftPatch(task: CourseTask, ids: string[], values: DraftValues, onlyMissingName = false): DraftTimePatch | null {
  if (!task.revision || !ids.length || new Set(ids).size !== ids.length || !Object.keys(values).length ||
    !ids.every(id => task.groups.some(group => group.draft_item_id === id && (!onlyMissingName || !group.course_name)))) return null;
  return { revision: task.revision, ids, ...values, save_only: true, ...(onlyMissingName ? { only_missing_name: true } : {}) };
}

export function draftPatchApplied(task: CourseTask | null | undefined, patch: DraftTimePatch): task is CourseTask {
  if (!task?.active || task.committed || task.error || !task.revision || task.revision === patch.revision) return false;
  const { ids, revision, save_only, only_missing_name, ...values } = patch;
  return ids.every(id => {
    const group = task.groups.find(row => row.draft_item_id === id);
    return !!group && Object.keys(changedDraftValues(group, values)).length === 0;
  });
}

export function draftChanges(before: CourseTask, after: CourseTask, ids: string[]) {
  return before.groups.flatMap((old, index) => {
    const updated = after.groups.find(group => group.draft_item_id === old.draft_item_id);
    if (!old.draft_item_id || !ids.includes(old.draft_item_id) || !updated) return [];
    return (Object.keys(draftLabels) as DraftField[]).flatMap(field => {
      const previous = draftValue(old, field);
      const next = draftValue(updated, field);
      return previous === next ? [] : [`第${index + 1}组 · ${draftLabels[field]}：${previous || '待填写'} → ${next || '待填写'}`];
    });
  });
}
