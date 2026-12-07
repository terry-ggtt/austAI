import type { Remote } from './useRemote';

type Failure = Extract<Remote<never>, { type: 'error' }>;
type Entry<T> = {
  state: Remote<T>;
  settledAt: number | null;
  refreshError?: string;
};

/** A small, view-owned cache keyed by the exact resource and query. */
export class RetainedReadCache<T> {
  private readonly entries = new Map<string, Entry<T>>();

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

  succeed(key: string, data: T, now: number) {
    this.write(key, { state: { type: 'ready', data }, settledAt: now });
  }

  fail(key: string, failure: Failure, now: number) {
    const previous = this.get(key)?.state;
    const revoked = failure.kind && ['authentication', 'binding', 'expired', 'forbidden'].includes(failure.kind);
    if (revoked) this.entries.clear();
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
