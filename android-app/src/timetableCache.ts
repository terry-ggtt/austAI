import { z } from 'zod';
import { syncState, timetable } from './contracts';

const saved = z.object({
  owner: z.string(),
  sync: syncState,
  weeks: z.array(z.object({ start: z.string(), cachedAt: z.number(), data: timetable })).max(4),
});
type Snapshot = z.infer<typeof saved>;
const MAX_AGE = 14 * 86_400_000;

type Store = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
};

/** A bounded, encrypted cache for the active account on one configured origin. */
export class TimetableCache {
  private queue: Promise<unknown> = Promise.resolve();
  private owner?: string;
  private generation = 0;

  constructor(private readonly store: Store, private readonly key: string) {}

  activate(owner: string) {
    if (this.owner !== owner) {
      this.owner = owner;
      this.generation++;
    }
  }

  private serial<T>(run: () => Promise<T>): Promise<T> {
    const next = this.queue.then(run);
    this.queue = next.catch(() => {});
    return next;
  }

  private async snapshot(owner: string): Promise<Snapshot | undefined> {
    try {
      const text = await this.store.getItemAsync(this.key);
      const result = text ? saved.safeParse(JSON.parse(text)) : undefined;
      if (!result?.success || result.data.owner !== owner || !result.data.sync.term) return;
      const now = Date.now();
      const weeks = result.data.weeks.filter(week => week.cachedAt <= now && now - week.cachedAt <= MAX_AGE
        && week.data.status !== 'SYNC_STALE' && week.data.semesterId === result.data.sync.term?.id);
      if (weeks.length) return { ...result.data, weeks };
    } catch {
      // A malformed or unavailable device entry is an ordinary cache miss.
    }
  }

  read(owner: string) {
    const generation = this.generation;
    return this.serial(async () => {
      if (owner !== this.owner || generation !== this.generation) return;
      const snapshot = await this.snapshot(owner);
      if (generation === this.generation) return snapshot;
    });
  }

  save(owner: string, start: string, sync: Snapshot['sync'], data: Snapshot['weeks'][number]['data'],
    signal: AbortSignal) {
    const generation = this.generation;
    return this.serial(async () => {
      const active = () => !signal.aborted && owner === this.owner && generation === this.generation;
      if (!active() || data.status === 'SYNC_STALE' || !sync.term || data.semesterId !== sync.term.id) return;
      const previous = await this.snapshot(owner);
      if (!active()) return;
      const weeks = [{ start, cachedAt: Date.now(), data }, ...(previous?.sync.term?.id === sync.term.id
        ? previous.weeks.filter(week => week.start !== start) : [])].slice(0, 4);
      while (weeks.length) {
        const text = JSON.stringify({ owner, sync, weeks });
        if (text.length <= 32_768) {
          await this.store.setItemAsync(this.key, text);
          return;
        }
        weeks.pop();
      }
    });
  }

  clear() {
    this.owner = undefined;
    this.generation++;
    return this.serial(() => this.store.deleteItemAsync(this.key));
  }
}
