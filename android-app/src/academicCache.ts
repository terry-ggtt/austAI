import { z } from 'zod';

const entries = z.array(z.object({ key: z.string(), at: z.number(), data: z.unknown() }));
const saved = z.object({ owner: z.string(), entries });
type Storage = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
};

export function recentVerification(at?: number, now = Date.now()) {
  return !!at && now >= at && now - at < 86_400_000;
}

// Serialize mutations so simultaneous home, exam and grade requests cannot overwrite each other.
export class AcademicCache {
  private queue = Promise.resolve();
  private generation = 0;
  private rows?: z.infer<typeof entries>;
  constructor(private store: Storage, private key: string, readonly owner: string) {}

  private async load() {
    if (!this.rows) {
      const raw = await this.store.getItemAsync(this.key);
      let decoded: unknown;
      try { decoded = raw && JSON.parse(raw); } catch { /* Replace corrupted snapshots on the next successful read. */ }
      const result = saved.safeParse(decoded);
      this.rows = result.success && result.data.owner === this.owner ? result.data.entries : [];
    }
    return this.rows;
  }

  read<T>(key: string, schema: z.ZodType<T>) {
    const version = this.generation;
    const task = this.queue.then(async () => {
      const row = (await this.load()).find(item => item.key === key);
      if (!row || version !== this.generation || Date.now() < row.at || Date.now() - row.at > 14 * 86_400_000) return;
      const parsed = schema.safeParse(row.data);
      if (parsed.success) return { data: parsed.data, at: row.at };
    }).catch(() => undefined);
    this.queue = task.then(() => {});
    return task;
  }

  write(key: string, data: unknown) {
    const version = this.generation;
    return this.queue = this.queue.then(async () => {
      const previous = await this.load();
      if (version !== this.generation) return;
      this.rows = [{ key, data, at: Date.now() }, ...previous.filter(item => item.key !== key)].slice(0, 20);
      await this.store.setItemAsync(this.key, JSON.stringify({ owner: this.owner, entries: this.rows }));
    }).catch(() => {});
  }

  clear() {
    this.generation++;
    return this.queue = this.queue.then(async () => {
      this.rows = [];
      await this.store.deleteItemAsync(this.key);
    }).catch(() => {});
  }
}
