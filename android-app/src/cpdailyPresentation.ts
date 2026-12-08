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
