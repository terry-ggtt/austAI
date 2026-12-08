import type { CpdailyApprover, CpdailyCcPerson, CpdailyLeaveType, LeaveDraftAction } from './contracts';

export const leaveReasonShortcuts = [
  { label: '身体不适', reason: '因身体不适，需要休息调整。' },
  { label: '个人事务', reason: '因个人事务需要处理，申请请假。' },
  { label: '家庭事务', reason: '因家庭事务需要处理，申请请假。' },
] as const;

export function selectLeaveType(types: CpdailyLeaveType[], current: number | null, intent: LeaveDraftAction['leave_type']) {
  if (current !== null) return types.find(type => type.code === current);

  const campusName = /校内|(?:非|无需|无须|不(?:需(?:要)?|用)?)(?:离|出)校/;
  const cityName = /离(?:开)?(?:本市|淮南)|离淮|离市|出(?:本)?市|市(?:区)?外|跨市/;
  const localCityName = /市内|(?:无需|无须|不(?:需(?:要)?|用)?)(?:离(?:开)?(?:本市|淮南)|离淮|离市|出(?:本)?市|跨市)/;
  const offCampusName = /离校|出校|校外/;
  const inCampus = (type: CpdailyLeaveType) => campusName.test(type.name);
  const outOfCity = (type: CpdailyLeaveType) => !inCampus(type) && !localCityName.test(type.name) && cityName.test(type.name);
  const offCampus = (type: CpdailyLeaveType) => !inCampus(type) && offCampusName.test(type.name);

  if (intent === 'OUT_OF_CITY') {
    return types.find(outOfCity)
      ?? types.find(type => type.mustOut && !inCampus(type) && !localCityName.test(type.name))
      ?? types.find(type => offCampus(type) && !localCityName.test(type.name));
  }
  const optional = types.filter(type => !type.mustOut);
  return optional.find(inCampus) ?? optional.find(type => !outOfCity(type) && !offCampus(type))
    ?? (intent !== 'IN_CAMPUS' ? optional[0] : undefined);
}

export function leaveApproverId(flow: { approvers: CpdailyApprover[]; defaultApproverId: string }, preferred = '') {
  if (preferred && flow.approvers.some(person => person.id === preferred)) return preferred;
  if (flow.approvers.some(person => person.id === flow.defaultApproverId)) return flow.defaultApproverId;
  return flow.approvers.length === 1 ? flow.approvers[0].id : '';
}

export function ccPersonLabel(person: Pick<CpdailyCcPerson, 'name' | 'personType'>) {
  return `${person.name}（${person.personType === 1 ? '学生' : '老师'}）`;
}

/** Compute human-readable leave duration (e.g. "3小时40分钟" or "1天2小时"). */
export function formatLeaveDuration(start: string, end: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(start.trim()) || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(end.trim())) {
    return null;
  }
  const parse = (value: string) => {
    const iso = value.trim().replace(' ', 'T');
    const ms = Date.parse(iso + ':00Z');
    return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 16) === iso ? ms : NaN;
  };
  // Both values are Shanghai wall-clock time, which has no DST transitions for this form.
  const s = parse(start);
  const e = parse(end);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return null;
  const totalMinutes = Math.round((e - s) / 60_000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const mins = totalMinutes % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}天`);
  if (hours > 0) parts.push(`${hours}小时`);
  if (mins > 0) parts.push(`${mins}分钟`);
  return parts.join('') || '0分钟';
}
