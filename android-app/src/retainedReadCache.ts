import type { Remote } from './useRemote';
import { AppError } from './network';

type Failure = Extract<Remote<never>, { type: 'error' }>;
type Entry<T> = {
  state: Remote<T>;
  settledAt: number | null;
  refreshError?: string;
};

/** A small, view-owned cache keyed by the exact resource and query. */
export class RetainedReadCache<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private readonly requests = new Map<string, {
    controller: AbortController;
    promise: Promise<T>;
    consumers: number;
  }>();

  constructor(private readonly capacity = 20) {}

  get(key: string): Entry<T> | undefined {
    return this.entries.get(key);
  }

  remaining(key: string, now: number, interval: number): number {
    const settledAt = this.get(key)?.settledAt;
    return settledAt == null ? 0 : Math.max(0, settledAt + interval - now);
  }

  invalidate(key: string) {
    const entry = this.get(key);
    if (entry) entry.settledAt = null;
  }

  async read(key: string, load: (signal: AbortSignal) => Promise<T>, signal: AbortSignal): Promise<T> {
    if (signal.aborted) throw new AppError('cancelled');
    let request = this.requests.get(key);
    if (!request) {
      const controller = new AbortController();
      const promise = Promise.resolve().then(() => load(controller.signal));
      request = { controller, promise, consumers: 0 };
      this.requests.set(key, request);
    }
    const active = request;
    active.consumers += 1;
    const release = () => {
      if (this.requests.get(key) !== active) return;
      if (--active.consumers === 0) {
        this.requests.delete(key);
        active.controller.abort();
      }
    };
    signal.addEventListener('abort', release, { once: true });
    try {
      const data = await active.promise;
      if (signal.aborted || active.controller.signal.aborted) throw new AppError('cancelled');
      return data;
    } finally {
      signal.removeEventListener('abort', release);
      if (!signal.aborted) release();
    }
  }

  succeed(key: string, data: T, now: number) {
    this.write(key, { state: { type: 'ready', data }, settledAt: now });
  }

  fail(key: string, failure: Failure, now: number) {
    const previous = this.get(key)?.state;
    const revoked = failure.kind && ['authentication', 'binding', 'expired', 'forbidden'].includes(failure.kind);
    if (revoked) {
      this.entries.clear();
      for (const request of this.requests.values()) request.controller.abort();
      this.requests.clear();
    }
    this.write(key, !revoked && previous?.type === 'ready'
      ? { state: previous, settledAt: now, refreshError: failure.message }
      : { state: failure, settledAt: now });
  }

  private write(key: string, entry: Entry<T>) {
    this.entries.delete(key);
    this.entries.set(key, entry);
    if (this.entries.size > this.capacity) {
      const oldest = this.entries.keys().next();
      if (!oldest.done) this.entries.delete(oldest.value);
    }
  }
}
