import type { z } from 'zod';
import type { enrollmentResult } from './contracts';
import type { CampusApi } from './api';
import { AppError } from './network';

type Submission = z.infer<typeof enrollmentResult>['submission'];
type Participation =
  | { kind: 'not-enrolled' }
  | { kind: 'enrolled'; record: Record<string, unknown>; detailsUnavailable: boolean };

/** Check the same authenticated activity category used by Java's write preflight. */
export async function readActivityParticipation(
  api: Pick<CampusApi, 'myActivities' | 'participant'>,
  id: string,
  signal: AbortSignal,
): Promise<Participation> {
  const details = await api.participant(id, signal).catch(error => {
    if (signal.aborted) throw error;
    return null;
  });
  if (details?.membership === 'ABSENT') return { kind: 'not-enrolled' };
  if (details?.membership === 'PRESENT') return { kind: 'enrolled', record: details, detailsUnavailable: false };
  const seen = new Set<string>();
  let expected: number | undefined;
  for (let page = 1; page <= 10; page++) {
    const result = await api.myActivities('all', page, signal, 100);
    if (result.pageNum !== page || !Number.isSafeInteger(result.total)
      || (expected !== undefined && result.total !== expected)) break;
    expected = result.total;
    for (const row of result.list) {
      if (!/^[1-9][0-9]{0,18}$/.test(row.id) || seen.has(row.id)) {
        throw new AppError('response', '暂时无法核实本人报名记录，请刷新后重试。');
      }
      seen.add(row.id);
    }
    if (seen.size > expected) break;
    const match = result.list.find(row => row.id === id);
    if (match) return { kind: 'enrolled', record: { ...details, ...match.fields }, detailsUnavailable: details === null };
    if (seen.size === expected) return { kind: 'not-enrolled' };
    if (result.list.length === 0) break;
  }
  throw new AppError('response', '暂时无法核实本人报名记录，请刷新后重试。');
}

export function participationState(participation?: Participation) {
  if (!participation) return { label: '报名状态待核实', action: 'none' } as const;
  if (participation.kind === 'not-enrolled') return { label: '未报名', action: 'enroll' } as const;
  if (participation.record.membership === 'PRESENT') {
    const { cancelLabel, applyLabel, canRequestCancellation } = participation.record;
    const label = typeof cancelLabel === 'string' && cancelLabel ? cancelLabel
      : typeof applyLabel === 'string' && applyLabel ? applyLabel : '报名状态待核实';
    return { label, action: canRequestCancellation === true ? 'cancel' : 'none' } as const;
  }
  const cancellation = participation.record.cancelStatus;
  const hasCancellation = cancellation != null && cancellation !== '' && cancellation !== 0 && cancellation !== '0';
  if (hasCancellation) return { label: '取消申请状态请到平台核实', action: 'none' } as const;
  if (participation.detailsUnavailable) return { label: '已报名 · 参与详情暂不可用', action: 'none' } as const;
  return { label: '已报名', action: 'cancel' } as const;
}

export function participationAction(
  current: ReturnType<typeof participationState>['action'],
  enrollment: Submission | undefined,
  cancellation: Submission | undefined,
  allowEnrollment?: boolean,
) {
  if (cancellation || current === 'none') return 'none';
  if (current === 'cancel') return 'cancel';
  if (enrollment || allowEnrollment === false) return 'none';
  return 'enroll';
}

/** Convert a validated server result to honest display text; unknown enum values never imply success. */
export function enrollmentMessage(result: z.infer<typeof enrollmentResult>): string {
  if (result.submission === 'UNKNOWN') return '报名结果待核实。学校可能已收到请求，请查询参与状态，不要重复提交。';
  return result.refreshError || !result.participant
    ? '学校已受理报名请求，但参与状态暂时读取失败。请稍后查询，勿重复提交。'
    : '学校已受理报名请求。是否通过审核及最终参与状态，请以平台记录为准。';
}

/** Convert a cancellation application result to honest display text; submission never implies audit completion. */
export function cancellationMessage(result: z.infer<typeof enrollmentResult>): string {
  if (result.submission === 'UNKNOWN') return '取消申请结果待核实。学校平台可能已收到申请，请查看本人参与状态，不要重复提交。';
  return result.refreshError || !result.participant
    ? '学校平台已受理取消报名申请（不代表已取消完成），参与状态暂时读取失败，请稍后查询，勿重复提交。'
    : '学校平台已受理取消报名申请（不代表审核已通过或取消完成）。最终状态请以本人参与记录为准。';
}

/** Generate an RFC 4122 v4 idempotency UUID across Node and Hermes runtimes. */
export function newRequestUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, ch => {
    const rand = Math.floor(Math.random() * 16);
    return (ch === 'x' ? rand : (rand & 0x3) | 0x8).toString(16);
  });
}
