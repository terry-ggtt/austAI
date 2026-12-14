import type { CampusApi } from './api';
import { AppError } from './network';

type Result = Awaited<ReturnType<CampusApi['cpdailyPollQr']>>;

/** Mobile reads only the current challenge. The server owns the school long poll. */
export function watchCpdailyQr(api: Pick<CampusApi, 'cpdailyPollQr'>, id: string,
  update: (status: Result['status']) => void, failed: (issue: unknown, retrying: boolean) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: AbortController | undefined;
  let stopped = false;
  let failures = 0;

  function pause() {
    clearTimeout(timer);
    pending?.abort();
    pending = undefined;
  }

  async function check() {
    if (stopped || pending) return;
    clearTimeout(timer);
    const controller = new AbortController();
    pending = controller;
    try {
      const result = await api.cpdailyPollQr(id, controller.signal);
      if (controller.signal.aborted) return;
      if (result.connected !== (result.status === 'CONNECTED')) throw new AppError('response');
      failures = 0;
      stopped = result.status === 'CONNECTED' || result.status === 'EXPIRED';
      update(result.status);
    } catch (issue) {
      if (controller.signal.aborted) return;
      const transient = issue instanceof AppError && !issue.code &&
        ['network', 'timeout', 'rate_limited', 'server'].includes(issue.kind);
      stopped = !transient || ++failures > 5;
      failed(issue, !stopped);
    } finally {
      if (pending === controller) {
        pending = undefined;
        if (!stopped) timer = setTimeout(check, Math.min(8000, 1500 * 2 ** failures));
      }
    }
  }

  return { check, pause, dispose() { stopped = true; pause(); } };
}
