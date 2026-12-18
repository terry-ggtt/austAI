import { AppError } from './network';
import type { Login } from './contracts';

export type PasswordPlatform = 'ACADEMIC' | 'CPDAILY';
export type Identity = Pick<Login, 'accessToken' | 'user'>;
export type DevicePasswords = {
  store: {
    getItemAsync(key: string): Promise<string | null>;
    setItemAsync(key: string, value: string): Promise<void>;
    deleteItemAsync(key: string): Promise<void>;
  };
  notify(message: string): void;
};

function stopLogin(error: unknown) {
  return error instanceof AppError && (error.kind === 'authentication' ||
    ['CPDAILY_CAPTCHA', 'CPDAILY_LOGIN_REJECTED', 'CPDAILY_ACCOUNT_MISMATCH'].includes(error.code ?? ''));
}

/** One slot per platform and Java gateway. Never use a password to recreate an app session. */
export class CampusReauth {
  private active?: { controller: AbortController; result: Promise<boolean> };
  private blockedUntil = 0;
  private disabled = false;
  private mutations = Promise.resolve();
  private readonly key: string;
  private version = 0;
  private restored = 0;

  constructor(private origin: string, key: string, private platform: PasswordPlatform,
    private device?: DevicePasswords) {
    this.key = key + '.renew.' + platform;
  }

  get available() { return !!this.device && this.origin.startsWith('https://'); }
  get stamp() { return { version: this.version, restored: this.restored }; }

  reset() {
    this.version++;
    this.active?.controller.abort();
    this.active = undefined;
    this.blockedUntil = 0;
    this.disabled = false;
  }

  private async read(owner: Identity) {
    if (!this.available || this.disabled) return;
    await this.mutations;
    try {
      const data = await this.device!.store.getItemAsync(this.key);
      if (!data) return;
      const saved = JSON.parse(data);
      if (saved?.origin === this.origin && saved.platform === this.platform &&
          saved.token === owner.accessToken && saved.id === owner.user.id && saved.student === owner.user.studentId &&
          typeof saved.password === 'string' && saved.password.length > 0) return saved.password as string;
    } catch { /* A locked or unreadable store never triggers login. */ }
  }

  async enabled(owner?: Identity) {
    return !!owner && !!(await this.read(owner));
  }

  /** Pause the old password during manual authorization, including forced school checks. */
  async manual<T>(login: () => Promise<T>) {
    this.reset();
    const version = this.version;
    this.disabled = true;
    try {
      const result = await login();
      if (this.version !== version) throw new AppError('cancelled');
      return result;
    } catch (error) {
      if (this.version === version) {
        if (stopLogin(error)) await this.save();
        else this.disabled = false;
      }
      throw error;
    }
  }

  /** Serialize erasure after any outstanding save, including when logout races a login. */
  save(owner?: Identity, password?: string) {
    this.reset();
    this.disabled = !owner || !password;
    if (!this.available) return Promise.resolve();
    const { store, notify } = this.device!;
    const version = this.version;
    this.mutations = this.mutations.then(async () => {
      try {
        if (!owner || !password) await store.deleteItemAsync(this.key);
        else await store.setItemAsync(this.key, JSON.stringify({ origin: this.origin, platform: this.platform,
          token: owner.accessToken, id: owner.user.id, student: owner.user.studentId, password }));
      } catch {
        if (version === this.version) this.disabled = true;
        try { await store.deleteItemAsync(this.key); }
        catch { notify('无法清除本机自动登录信息，请检查设备安全存储。'); return; }
        if (password) notify('本次连接成功，但本机未能保存密码，自动登录已关闭。');
      }
    });
    return this.mutations;
  }

  renew(owner: Identity | undefined, stamp: CampusReauth['stamp'],
    authenticate: (password: string, signal: AbortSignal) => Promise<void>): Promise<boolean> {
    if (!owner || !this.available || this.disabled || stamp.version !== this.version) return Promise.resolve(false);
    if (stamp.restored !== this.restored) return Promise.resolve(true);
    if (this.active) return this.active.result;
    if (Date.now() < this.blockedUntil) return Promise.resolve(false);

    const controller = new AbortController();
    const result = this.read(owner).then(async password => {
      if (!password || controller.signal.aborted) return false;
      this.blockedUntil = Date.now() + 60_000;
      try {
        await authenticate(password, controller.signal);
        if (controller.signal.aborted) return false;
        this.restored++;
        return true;
      } catch (error) {
        if (controller.signal.aborted) return false;
        if (error instanceof AppError && stopLogin(error)) {
          const name = this.platform === 'ACADEMIC' ? '教务系统' : '今日校园';
          await this.save();
          this.device!.notify(name + '已停止自动登录。' + error.message);
        }
        throw error;
      }
    }).finally(() => {
      if (this.active?.controller === controller) this.active = undefined;
    });
    this.active = { controller, result };
    return result;
  }
}
