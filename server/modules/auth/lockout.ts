/**
 * 登录失败锁定（蓝图 §2.5：Redis + 进程内降级）：
 * - 计数键 login:fail:<username>；达到阈值后锁定 lockMs（默认 15 分钟）；
 * - 登录成功清零；TTL 与锁定窗口一致；
 * - Redis 不可用时自动降级为进程内 Map（单实例语义；多实例部署建议 Redis）；
 * - 仅存用户名与计数/时间，不存口令或令牌。
 */
export interface LockoutOptions {
  /** 连续失败阈值，默认 5。 */
  readonly maxFailures: number;
  /** 锁定时长（毫秒），默认 15 分钟。 */
  readonly lockMs: number;
  /** 计数窗口（毫秒），默认 15 分钟。 */
  readonly windowMs?: number;
  /** 可选 Redis 客户端（仅需 get/set/del/pexpire 子集）；不可用时自动降级。 */
  readonly redis?: RedisLike | null;
  readonly now?: () => number;
}

export interface RedisLike {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode?: string, duration?: number): Promise<unknown>;
  del(key: string): Promise<unknown>;
}

export interface LockStatus {
  readonly locked: boolean;
  readonly failures: number;
  readonly retryAfterMs: number;
}

interface Entry {
  failures: number;
  lockedUntil: number;
  windowStart: number;
}

const PREFIX = 'login:fail:';

export class LoginLockout {
  private readonly maxFailures: number;
  private readonly lockMs: number;
  private readonly windowMs: number;
  private readonly redis: RedisLike | null;
  private readonly now: () => number;
  private readonly memory = new Map<string, Entry>();
  private redisDown = false;

  constructor(opts: LockoutOptions) {
    this.maxFailures = opts.maxFailures;
    this.lockMs = opts.lockMs;
    this.windowMs = opts.windowMs ?? opts.lockMs;
    this.redis = opts.redis ?? null;
    this.now = opts.now ?? (() => Date.now());
  }

  /** 查询当前锁定状态（不修改计数）。 */
  async status(username: string): Promise<LockStatus> {
    const key = this.keyOf(username);
    const fromRedis = await this.redisGet(key);
    if (fromRedis !== undefined) {
      return this.parseStatus(fromRedis);
    }
    const entry = this.memory.get(key);
    if (!entry) return { locked: false, failures: 0, retryAfterMs: 0 };
    return this.entryStatus(entry);
  }

  /** 记录一次失败；返回记录后的状态（达到阈值即锁定）。 */
  async recordFailure(username: string): Promise<LockStatus> {
    const key = this.keyOf(username);
    const now = this.now();
    // Redis 路径：读改写（单实例内足够；并发极小误差可接受）
    const raw = await this.redisGet(key);
    const base: Entry = raw !== undefined ? this.parseEntry(raw) : (this.memory.get(key) ?? { failures: 0, lockedUntil: 0, windowStart: now });
    if (now - base.windowStart > this.windowMs && base.lockedUntil <= now) {
      base.failures = 0;
      base.windowStart = now;
    }
    base.failures += 1;
    if (base.failures >= this.maxFailures) base.lockedUntil = now + this.lockMs;
    const status = this.entryStatus(base);
    const stored = JSON.stringify({ f: base.failures, l: base.lockedUntil, w: base.windowStart });
    const ok = await this.redisSet(key, stored, base.lockedUntil > now ? base.lockedUntil - now : this.windowMs);
    this.memory.set(key, base);
    if (!ok) this.redisDown = true;
    return status;
  }

  /** 登录成功：清零计数。 */
  async reset(username: string): Promise<void> {
    const key = this.keyOf(username);
    this.memory.delete(key);
    await this.redisDel(key);
  }

  /** 仅测试/诊断用：当前是否走进程内降级。 */
  get isDegraded(): boolean {
    return this.redis === null || this.redisDown;
  }

  private keyOf(username: string): string {
    return `${PREFIX}${username.trim().toLowerCase()}`;
  }

  private entryStatus(entry: Entry): LockStatus {
    const now = this.now();
    if (entry.lockedUntil > now) return { locked: true, failures: entry.failures, retryAfterMs: entry.lockedUntil - now };
    // 窗口过期则计数归零（惰性清理）
    if (now - entry.windowStart > this.windowMs) {
      return { locked: false, failures: 0, retryAfterMs: 0 };
    }
    return { locked: false, failures: entry.failures, retryAfterMs: 0 };
  }

  private parseEntry(raw: string): Entry {
    try {
      const obj = JSON.parse(raw) as { f?: number; l?: number; w?: number };
      return { failures: Number(obj.f ?? 0), lockedUntil: Number(obj.l ?? 0), windowStart: Number(obj.w ?? this.now()) };
    } catch {
      return { failures: 0, lockedUntil: 0, windowStart: this.now() };
    }
  }

  private parseStatus(raw: string): LockStatus {
    return this.entryStatus(this.parseEntry(raw));
  }

  private async redisGet(key: string): Promise<string | undefined> {
    if (!this.redis) return undefined;
    try {
      const v = await this.redis.get(key);
      return v === null ? '' : v;
    } catch {
      this.redisDown = true;
      return undefined;
    }
  }

  private async redisSet(key: string, value: string, ttlMs: number): Promise<boolean> {
    if (!this.redis) return false;
    try {
      await this.redis.set(key, value, 'PX', Math.max(1000, Math.ceil(ttlMs)));
      this.redisDown = false;
      return true;
    } catch {
      this.redisDown = true;
      return false;
    }
  }

  private async redisDel(key: string): Promise<void> {
    if (!this.redis) return;
    try {
      await this.redis.del(key);
    } catch {
      this.redisDown = true;
    }
  }
}
