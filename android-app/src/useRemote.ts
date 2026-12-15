import { useCallback, useEffect, useState } from 'react';
import { errorMessage } from './api';
import { AppError } from './network';
import { onReconnect } from './connectivity';

export type Remote<T> = { type: 'loading' } | { type: 'ready'; data: T } | { type: 'error'; message: string; kind?: AppError['kind'] };

/** Load one cancellable resource when active. A retry invalidates the previous request. */
export function useRemote<T>(active: boolean, load: (signal: AbortSignal) => Promise<T>) {
  const [state, setState] = useState<Remote<T>>({ type: 'loading' });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setState({ type: 'loading' });
    load(controller.signal).then(
      data => { if (!controller.signal.aborted) setState({ type: 'ready', data }); },
      error => { if (!controller.signal.aborted) setState({ type: 'error', message: errorMessage(error), kind: error instanceof AppError ? error.kind : undefined }); },
    );
    return () => controller.abort();
  }, [active, load, revision]);
  const retry = useCallback(() => setRevision(previous => previous + 1), []);
  useEffect(() => {
    if (active && state.type === 'error' && ['network', 'timeout', 'server'].includes(state.kind ?? '')) {
      return onReconnect(retry);
    }
  }, [active, state, retry]);
  return { state, retry };
}
