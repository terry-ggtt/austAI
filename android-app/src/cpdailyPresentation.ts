import type { CpdailyApprover, CpdailyCcPerson, CpdailyLeaveDetail, CpdailyLeaveRow, CpdailyLeaveType, CpdailyTask, LeaveDraftAction } from './contracts';

/** A task may have been completed in 今日校园 while its 青途 list was still open. */
export function checkinState(task: Pick<CpdailyTask, 'group' | 'status'>, detailStatus?: string) {
  const status = detailStatus || task.status;
  const pending = task.group === 'unSignedTasks' && (!status || status === '2');
  if (status === '1') return { label: '已签到', pending };
  if (status === '3' || task.group === 'leaveTasks') return { label: '请假', pending };
  if (status === '4') return { label: '已登记离校', pending };
  if (task.group === 'codeRcvdTasks') return { label: '扫码任务', pending };
  return { label: pending && !detailStatus ? '待签' : status === '2' ? '未签到' : '状态待核实', pending };
}

/** Approval and actual leave progress use different school code tables. */
export function leaveStatus({ status, actStatus }: Pick<CpdailyLeaveRow, 'status' | 'actStatus'>) {
  const progress = ['1', '3', '4', '10'].includes(status) ? status
    : actStatus === '4' ? '3' : actStatus === '8' ? '4'
    : ['5', '6', '7', '10', '100'].includes(actStatus) ? actStatus : status;
  switch (progress) {
    case '1': return { text: '审批中', pending: true };
    case '2':
    case '9': return { text: '审批通过' };
    case '3': return { text: '已驳回' };
    case '4': return { text: '已完成', completed: true };
    case '5': return { text: '即将休假' };
    case '6': return { text: '正在休假中' };
    case '7': return { text: '销假逾期', overdue: true };
    case '10': return { text: '逾期自动驳回' };
    case '100': return { text: '已过期' };
    default: return { text: '状态待核实' };
  }
}

export function leaveReportRule({ reportScope, reportRule }: CpdailyLeaveDetail) {
  if (reportScope === 'REQUIRED') return '离校、非离校请假需要销假';
  if (reportScope === 'OUT_ONLY') return '仅离校请假需要销假';
  if (reportRule === 'SELF') return '本人办理销假';
  if (reportRule === 'APPROVAL') return '销假需审批';
  return '学校暂未提供';
}

export const leaveReasonShortcuts = [
  { label: '身体不适', reasons: [
    '因身体不适，现提交本次请假申请。',
    '目前身体状况不佳，特申请请假。',
    '因个人身体原因，申请这段时间请假。',
    '身体有些不适，现申请本次请假。',
  ] },
  { label: '个人事务', reasons: [
    '有个人事务需要处理，现申请请假。',
    '因个人事务安排，申请这段时间请假。',
    '这段时间需处理个人事务，特此请假。',
    '个人事务需要处理，现提交本次请假申请。',
  ] },
  { label: '家庭事务', reasons: [
    '有家庭事务需要处理，现申请请假。',
    '因家中事务安排，申请这段时间请假。',
    '这段时间需处理家中事务，特此请假。',
    '家中有事务需要处理，现提交本次请假申请。',
  ] },
] as const;

export function chooseLeaveReason(reasons: readonly string[], current: string, minimum: number): string | undefined {
  const eligible = reasons.filter(reason => {
    const length = Array.from(reason).length;
    return length >= minimum && length <= 300;
  });
  const alternatives = eligible.filter(reason => reason !== current.trim());
  const choices = alternatives.length ? alternatives : eligible;
  return choices[Math.floor(Math.random() * choices.length)];
}

export function expandLeaveReason(value: string): string[] {
  const reason = value.trim().replace(/^[，,。；;！!？?\s]+|[，,。；;！!？?\s]+$/g, '');
  if (!reason) return [];
  return [
    `本次请假原因是${reason}，现提交请假申请。`,
    `因${reason}，申请在所填时段内请假。`,
    `因${reason}，特提出本次请假申请。`,
    `现申请在所填时段请假，事由为${reason}。`,
  ];
}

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
