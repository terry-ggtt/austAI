export const QUICK_LEAVE_REASONS: readonly { label: string; text: string }[] = [
  { label: '身体不适就医', text: '因身体不适需要前往医院就诊检查，特此向导员申请请假' },
  { label: '感冒发烧休息', text: '因突发感冒发烧身体不适，需在宿舍休息调养，特此请假' },
  { label: '处理个人事务', text: '因有紧急个人事务需要本人前往现场处理，特此申请请假' },
  { label: '参加竞赛/活动', text: '因需参加学校组织的学科竞赛及集体实践活动，特此请假' },
  { label: '家中急事返家', text: '因家中突发紧急事务需要回家协助处理，特此申请请假' },
  { label: '考证/面试出行', text: '因需外出参加专业资格考试（或求职面试），特此申请请假' },
];

export const COMMON_REGIONS: readonly { label: string; prefix: string }[] = [
  { label: '淮南·田家庵区', prefix: '安徽省/淮南市/田家庵区' },
  { label: '淮南·山南新区', prefix: '安徽省/淮南市/山南新区' },
  { label: '合肥·蜀山区', prefix: '安徽省/合肥市/蜀山区' },
  { label: '合肥·包河区', prefix: '安徽省/合肥市/包河区' },
  { label: '合肥·双凤开发区', prefix: '安徽省/合肥市/长丰县' },
  { label: '芜湖·镜湖区', prefix: '安徽省/芜湖市/镜湖区' },
];

export const COURSE_TIME_SLOTS: readonly { label: string; start: string; end: string }[] = [
  { label: '上午课 (1-4节)', start: '08:00', end: '11:40' },
  { label: '下午课 (5-8节)', start: '14:00', end: '17:40' },
  { label: '晚课 (10-12节)', start: '19:20', end: '21:55' },
  { label: '全天 (08:00-21:55)', start: '08:00', end: '21:55' },
  { label: '1-2节 (08:00-09:40)', start: '08:00', end: '09:40' },
  { label: '3-4节 (10:00-11:40)', start: '10:00', end: '11:40' },
  { label: '5-6节 (14:00-15:40)', start: '14:00', end: '15:40' },
  { label: '7-8节 (16:00-17:40)', start: '16:00', end: '17:40' },
];

/** Deterministic client-side expansion so short reasons (< 10 chars) meet AUST rules cleanly. */
export function completeShortReasonClient(raw: string, minChars = 10): string {
  const clean = raw.trim().replace(/[。；;，,！!]+$/g, '');
  if (!clean || Array.from(clean).length >= minChars) return clean;
  if (/病|发烧|感冒|疼|痛|不舒服|不适|医院|就医|复诊|看牙|输液/.test(clean)) {
    const body = clean.replace(/^我/, '');
    return `因身体不适（${body}），需前往就诊并休息调养，特此请假`;
  }
  if (/家|父母|亲属|老家|回乡/.test(clean)) {
    return `因家中事务（${clean}）需本人及时处理，特此向导员申请请假`;
  }
  if (/比赛|竞赛|活动|志愿|训练|面试|考试|考证/.test(clean)) {
    return `因需参加${clean}相关安排，特此向导员申请请假`;
  }
  return `因个人事务（${clean}）需本人及时前往处理，特此申请请假`;
}

/** Compute human-readable leave duration (e.g. "3小时40分钟" or "1天2小时"). */
export function formatLeaveDuration(start: string, end: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(start.trim()) || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(end.trim())) {
    return null;
  }
  const s = Date.parse(start.trim().replace(' ', 'T') + ':00+08:00');
  const e = Date.parse(end.trim().replace(' ', 'T') + ':00+08:00');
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

export function splitDestination(dest: string): { region: string; detail: string } {
  const parts = dest.split('/').map(p => p.trim()).filter(Boolean);
  if (parts.length >= 4) {
    return { region: parts.slice(0, 3).join('/'), detail: parts.slice(3).join('/') };
  }
  if (parts.length === 3) {
    return { region: parts.join('/'), detail: '' };
  }
  return { region: COMMON_REGIONS[0].prefix, detail: dest.trim() };
}
