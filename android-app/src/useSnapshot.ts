import { useEffect, useState } from 'react';
import type { z } from 'zod';
import type { AcademicCache } from './academicCache';
import type { RetainedRead } from './useRetainedRead';
import type { Remote } from './useRemote';

export function useSnapshot<T>(cache: AcademicCache | undefined, key: string, schema: z.ZodType<T>,
  live: RetainedRead<T>, offline = false) {
  const [saved, setSaved] = useState<{ cache: AcademicCache; key: string; data?: T }>();
  const state = live.state;
  const data = state.type === 'ready' ? state.data : undefined;
  const failure = state.type === 'error' ? state.kind : undefined;
  useEffect(() => {
    if (!cache || !key) return;
    if (failure && ['authentication', 'expired', 'binding', 'forbidden'].includes(failure)) {
      setSaved(undefined);
      void cache.clear();
      return;
    }
    if (data !== undefined) {
      void cache.write(key, data);
      return;
    }
    let active = true;
    void cache.read(key, schema).then(row => {
      if (active) setSaved({ cache, key, data: row?.data });
    });
    return () => { active = false; };
  }, [cache, key, data, schema, failure]);
  const matching = !!saved && saved.cache === cache && saved.key === key;
  const fallback = matching && saved.data !== undefined && (state.type === 'loading'
    || failure === 'network' || failure === 'timeout' || failure === 'server');
  const visible: Remote<T> = fallback ? { type: 'ready', data: saved.data! }
    : offline && matching && state.type === 'loading' ? { type: 'error', message: '本机暂无此项缓存，联网读取后可离线查看。' } : state;
  return { ...live, state: visible, cached: fallback,
    refreshError: fallback ? '正在显示本机缓存，安排与成绩以教务最新数据为准。' : live.refreshError };
}
