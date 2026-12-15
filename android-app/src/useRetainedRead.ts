import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { errorMessage } from './api';
import { AppError } from './network';
import { RetainedReadCache } from './retainedReadCache';
import { onReconnect } from './connectivity';
import type { Remote } from './useRemote';

export const ACTIVITY_REFRESH = 2 * 60_000;
export const DIRECTORY_REFRESH = 15 * 60_000;

/** Revalidate while visible and foregrounded, retaining the exact query's last good value. */
export function useRetainedRead<T>(
  active: boolean, key: string, load: (signal: AbortSignal, manual: boolean) => Promise<T>,
  interval: number, scope: unknown, shared?: RetainedReadCache<T>, failureInterval = interval,
) {
  const requestScope = useMemo(() => ({ cache: shared ?? new RetainedReadCache<T>(), manualKey: undefined as string | undefined }), [scope, shared]);
  const { cache } = requestScope;
  const [, render] = useState(0);
  const [requestVersion, setRequestVersion] = useState(0);
  const pending = useRef<{ cache: RetainedReadCache<T>; key: string } | null>(null);
  const entry = cache.get(key);

  useEffect(() => {
    if (!active) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    const request = { cache, key };
    const update = () => render(value => value + 1);

    function check() {
      clearTimeout(timer);
      if (disposed || controller || (AppState.currentState && AppState.currentState !== 'active')) return;
      const latest = cache.get(key);
      const failed = latest?.state.type === 'error' || latest?.refreshError !== undefined;
      const delay = cache.remaining(key, Date.now(), failed ? failureInterval : interval);
      if (delay > 0) {
        timer = setTimeout(check, delay);
        return;
      }
      const attempt = new AbortController();
      controller = attempt;
      pending.current = request;
      const manual = requestScope.manualKey === key;
      if (manual) requestScope.manualKey = undefined;
      update();
      void (async () => {
        try {
          const data = await cache.read(key, signal => load(signal, manual), attempt.signal);
          if (!attempt.signal.aborted) cache.succeed(key, data, Date.now());
        } catch (error) {
          if (!attempt.signal.aborted && !(error instanceof AppError && error.kind === 'cancelled')) cache.fail(key, {
            type: 'error', message: errorMessage(error), kind: error instanceof AppError ? error.kind : undefined,
          }, Date.now());
        }
      })().finally(() => {
        if (disposed) return;
        controller = undefined;
        if (pending.current === request) pending.current = null;
        update();
        check();
      });
    }

    function retryFailedRead() {
      const last = cache.get(key);
      if (last?.refreshError || last?.state.type === 'error' &&
        ['network', 'timeout', 'server'].includes(last.state.kind ?? '')) cache.invalidate(key);
      check();
    }
    const unsubscribe = onReconnect(retryFailedRead);
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') retryFailedRead();
      else clearTimeout(timer);
    });
    retryFailedRead();
    return () => {
      disposed = true;
      clearTimeout(timer);
      unsubscribe();
      listener.remove();
      controller?.abort();
      if (pending.current === request) pending.current = null;
    };
  }, [active, key, load, interval, failureInterval, cache, requestScope, requestVersion]);

  const retry = useCallback(() => {
    if (pending.current?.cache === cache && pending.current.key === key) return;
    cache.invalidate(key);
    requestScope.manualKey = key;
    setRequestVersion(value => value + 1);
  }, [cache, key, requestScope]);
  const state: Remote<T> = entry?.state ?? { type: 'loading' };
  const refreshing = active && pending.current?.cache === cache && pending.current.key === key;
  return { state, retry, refreshing, refreshError: entry?.refreshError };
}

export type RetainedRead<T> = ReturnType<typeof useRetainedRead<T>>;
