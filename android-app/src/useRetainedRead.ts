import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { errorMessage } from './api';
import { AppError } from './network';
import { RetainedReadCache } from './retainedReadCache';
import type { Remote } from './useRemote';

export const ACTIVITY_REFRESH = 2 * 60_000;
export const DIRECTORY_REFRESH = 15 * 60_000;

/** Revalidate while visible and foregrounded, retaining the exact query's last good value. */
export function useRetainedRead<T>(
  active: boolean, key: string, load: (signal: AbortSignal) => Promise<T>,
  interval: number, scope: unknown, shared?: RetainedReadCache<T>,
) {
  const cache = useMemo(() => shared ?? new RetainedReadCache<T>(), [scope, shared]);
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
      const delay = cache.remaining(key, Date.now(), interval);
      if (delay > 0) {
        timer = setTimeout(check, delay);
        return;
      }
      const attempt = new AbortController();
      controller = attempt;
      pending.current = request;
      update();
      void (async () => {
        try {
          const data = await cache.read(key, load, attempt.signal);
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

    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') check();
      else clearTimeout(timer);
    });
    check();
    return () => {
      disposed = true;
      clearTimeout(timer);
      listener.remove();
      controller?.abort();
      if (pending.current === request) pending.current = null;
    };
  }, [active, key, load, interval, cache, requestVersion]);

  const retry = useCallback(() => {
    if (pending.current?.cache === cache && pending.current.key === key) return;
    cache.invalidate(key);
    setRequestVersion(value => value + 1);
  }, [cache, key]);
  const state: Remote<T> = entry?.state ?? { type: 'loading' };
  const refreshing = active && pending.current?.cache === cache && pending.current.key === key;
  return { state, retry, refreshing, refreshError: entry?.refreshError };
}

export type RetainedRead<T> = ReturnType<typeof useRetainedRead<T>>;
