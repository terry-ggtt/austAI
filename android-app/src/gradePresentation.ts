import type { GradeOverview } from './contracts';

// Format the school's value for display only. Preserve zero, fractional credits and unknown status.
const credits = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2, useGrouping: false });

export function creditText(field: GradeOverview['totalCredits']) {
  if (field?.status !== 'PARSED' || field.value == null || !Number.isFinite(field.value)) return '未提供';
  return credits.format(field.value);
}

export function stackGradeMetrics(width: number, fontScale: number) {
  // Allow for screen and panel padding, then leave room for a value such as 123.75.
  return (width - 72) / Math.max(fontScale, 1) < 288;
}
