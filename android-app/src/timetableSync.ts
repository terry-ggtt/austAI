import type { CampusApi } from './api';
import { AppError } from './network';

export type DayWindow = Awaited<ReturnType<CampusApi['timetable']>>;
type SyncState = Awaited<ReturnType<CampusApi['syncState']>>;
type ScheduleApi = Pick<CampusApi, 'timetable' | 'syncState' | 'synchronize' | 'academicSessionStatus'>;

export const SYNC_POLL_MS = 1700;
const AUTO_SYNC_COOLDOWN = 15 * 60_000;

export function syncInProgress(status?: SyncState['status']) {
  return status === 'WAITING' || status === 'RUNNING';
}

/** Translates confirmed sync codes without relaying raw school messages. */
export function syncMessage(code: string) {
  if (code === 'WAITING') return '等待同步';
  if (code === 'RUNNING') return '正在同步';
  if (code === 'SUCCESS') return '已同步';
  if (code === 'NOT_SYNCED') return '尚未同步';
  if (code === 'WEEKLY_RESYNC_REQUIRED') return '旧课表不完整，请同步课表';
  if (code === 'ACADEMIC_CALENDAR_UNAVAILABLE') return '同步失败：当前学期校历尚未配置。';
  if (['SEMESTER_SELECTION_REQUIRED', 'PROJECT_SELECTION_REQUIRED'].includes(code)) return '教务返回多个项目或未确认当前学期，请联系管理员。';
  if (['SCHOOL_SESSION_REJECTED', 'SCHOOL_REAUTHENTICATION_REQUIRED'].includes(code)) return '教务授权已过期，请重新连接。';
  if (code === 'SCHOOL_TIMEOUT') return '教务平台响应超时，请重试。';
  return '同步未完成。请检查教务连接，成功同步前继续显示已有快照。';
}

function syncFailure(state: SyncState) {
  const code = state.errorCode ?? '';
  const expired = code === 'SCHOOL_SESSION_REJECTED' || code === 'SCHOOL_REAUTHENTICATION_REQUIRED';
  return new AppError(expired ? 'expired' : 'server', syncMessage(code), code);
}

function waitForPoll(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new AppError('cancelled'));
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, SYNC_POLL_MS);
    function cancel() {
      clearTimeout(timer);
      reject(new AppError('cancelled'));
    }
    signal.addEventListener('abort', cancel, { once: true });
  });
}

/** One reader per authenticated scope. Only a verified day can enter either success cache. */
export function createTodayReader(api: ScheduleApi) {
  let nextAutomaticSync = 0;
  return async (day: string, signal: AbortSignal, manual: boolean, onStale: (previous?: DayWindow) => void) => {
    const read = () => api.timetable(day, day, undefined, signal);
    let previous: DayWindow | undefined;
    try {
      previous = await read();
      if (previous.status !== 'SYNC_STALE') return previous;
    } catch (error) {
      // Login can queue a job before the worker has resolved the semester.
      if (!(error instanceof AppError && error.code === 'CURRENT_TERM_UNAVAILABLE')) throw error;
    }
    if (signal.aborted) throw new AppError('cancelled');
    onStale(previous);
    let state = await api.syncState(signal);
    if (!syncInProgress(state.status) && !(state.status === 'SUCCESS' && !previous)) {
      if (!manual && (Date.now() < nextAutomaticSync ||
          ['ACADEMIC_CALENDAR_UNAVAILABLE', 'PROJECT_SELECTION_REQUIRED', 'SEMESTER_SELECTION_REQUIRED'].includes(state.errorCode ?? ''))) {
        throw syncFailure(state);
      }
      // A read can renew an opted-in school session. The sync POST itself is never replayed.
      await api.academicSessionStatus(signal);
      // Reauthorization may have queued or even completed its own sync.
      state = await api.syncState(signal);
      if (state.status === 'SUCCESS') {
        const updated = await read();
        if (updated.status !== 'SYNC_STALE') return updated;
      }
      if (!syncInProgress(state.status)) {
        if (signal.aborted) throw new AppError('cancelled');
        nextAutomaticSync = Date.now() + AUTO_SYNC_COOLDOWN;
        state = await api.synchronize(signal);
      }
    }
    for (let attempt = 0; attempt < 18 && syncInProgress(state.status); attempt++) {
      await waitForPoll(signal);
      state = await api.syncState(signal);
    }
    if (syncInProgress(state.status)) throw new AppError('timeout', '课表仍在同步，稍后会自动更新。');
    if (state.status !== 'SUCCESS') throw syncFailure(state);
    const current = await read();
    if (current.status === 'SYNC_STALE') throw new AppError('server', '今日课表尚未核验，请稍后重试。');
    return current;
  };
}
