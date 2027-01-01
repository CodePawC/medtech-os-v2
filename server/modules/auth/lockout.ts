/**
 * 登录失败锁定（蓝图 §2.5：Redis + 进程内降级）：
 * - 用户名计数键 login:fail:<username>；IP 维度计数键 login:fail:ip:<ip>（独立阈值，防撞库）；
 * - 达到阈值后锁定 lockMs（默认 15 分钟）；登录成功仅清零用户名计数；
 * - Redis 路径优先用 Lua 脚本原子读改写（GET + 解码 + 计数/锁定 + SET PX），避免并发请求丢计数绕过阈值；
 *   客户端未提供 eval 时退回 get/set 兼容路径；
 * - Redis 不可用时自动降级为进程内 Map（单实例语义；多实例部署建议 Redis）；
 * - 仅存用户名/IP 与计数/时间，不存口令或令牌。
 */
export interface LockoutOptions {
  /** 连续失败阈值（用户名默认 5，IP 默认 20）。 */
  readonly maxFailures: number;
  /** 锁定时长（毫秒），默认 15 分钟。 */
  readonly lockMs: number;
  /** 计数窗口（毫秒），默认与 lockMs 一致。 */
  readonly windowMs?: number;
  /** 可选 Redis 客户端（get/set/del + 可选 eval）；不可用时自动降级。 */
  readonly redis?: RedisLike | null;
  readonly now?: () => number;
  /** 计数键前缀；默认 login:fail:（用户名维度），IP 维度使用 login:fail:ip:。 */
  readonly prefix?: string;
}

export interface RedisLike {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode?: string, duration?: number): Promise<unknown>;
  del(key: string): Promise<unknown>;
  /** 可选 Lua eval（RedisAdapter 提供）；存在时 recordFailure 走原子脚本。 */
  eval?(script: string, options: { keys: string[]; arguments: string[] }): Promise<unknown>;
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

export const USER_LOCKOUT_PREFIX = 'login:fail:';
export const IP_LOCKOUT_PREFIX = 'login:fail:ip:';

/** 原子记录一次失败：读 JSON → 窗口过期归零 → 计数/达阈值锁定 → SET PX（损坏 JSON 视为无状态）。 */
const LUA_RECORD_FAILURE = `
local raw = redis.call('GET', KEYS[1])
local now = tonumber(ARGV[1])
local lockMs = tonumber(ARGV[2])
local windowMs = tonumber(ARGV[3])
local maxFailures = tonumber(ARGV[4])
local f = 0
local l = 0
local w = now
if raw then
  local ok, obj = pcall(cjson.decode, raw)
  if ok and type(obj) == 'table' then
    f = tonumber(obj['f']) or 0
    l = tonumber(obj['l']) or 0
    w = tonumber(obj['w']) or now
  end
end
if now - w > windowMs and l <= now then
  f = 0
  w = now
end
f = f + 1
if f >= maxFailures then
  l = now + lockMs
end
local ttl = windowMs
if l > now then
  ttl = l - now
end
if ttl < 1000 then
  ttl = 1000
end
redis.call('SET', KEYS[1], cjson.encode({ f = f, l = l, w = w }), 'PX', ttl)
return { f, l, w }
`;

export class LoginLockout {
  private readonly maxFailures: number;
  private readonly lockMs: number;
  private readonly windowMs: number;
  private readonly redis: RedisLike | null;
  private readonly now: () => number;
  private readonly prefix: string;
  private readonly memory = new Map<string, Entry>();
  private redisDown = false;

  constructor(opts: LockoutOptions) {
    this.maxFailures = opts.maxFailures;
    this.lockMs = opts.lockMs;
    this.windowMs = opts.windowMs ?? opts.lockMs;
    this.redis = opts.redis ?? null;
    this.now = opts.now ?? (() => Date.now());
    this.prefix = opts.prefix ?? USER_LOCKOUT_PREFIX;
  }

  /** 查询当前锁定状态（不修改计数）。 */
  async status(subject: string): Promise<LockStatus> {
    const key = this.keyOf(subject);
    const fromRedis = await this.redisGet(key);
    if (fromRedis !== undefined) {
      return this.statusAt(this.parseEntry(fromRedis), this.now());
    }
    const entry = this.memory.get(key);
    if (!entry) return { locked: false, failures: 0, retryAfterMs: 0 };
    return this.statusAt(entry, this.now());
  }

  /** 记录一次失败；返回记录后的状态（达到阈值即锁定）。 */
  async recordFailure(subject: string): Promise<LockStatus> {
    const key = this.keyOf(subject);
    const now = this.now();
    if (this.redis?.eval) {
      const viaEval = await this.recordViaEval(key, now);
      if (viaEval) return viaEval;
      return this.statusAt(this.bumpMemory(key, now), now);
    }
    if (this.redis) {
      // 兼容旧客户端（无 eval）：get → 改 → set；同进程并发时以进程内已推进的计数为准，避免丢计数
      const raw = await this.redisGet(key);
      if (raw !== undefined) {
        const fromRedis = raw === '' ? null : this.parseEntry(raw);
        const cached = this.memory.get(key) ?? null;
        const base = cached && (!fromRedis || cached.failures >= fromRedis.failures) ? cached : fromRedis;
        const entry = this.bumpEntry(base, now);
        this.memory.set(key, entry);
        const ttlMs = entry.lockedUntil > now ? entry.lockedUntil - now : this.windowMs;
        await this.redisSet(key, JSON.stringify({ f: entry.failures, l: entry.lockedUntil, w: entry.windowStart }), ttlMs);
        return this.statusAt(entry, now);
      }
    }
    return this.statusAt(this.bumpMemory(key, now), now);
  }

  /** 登录成功：清零计数。 */
  async reset(subject: string): Promise<void> {
    const key = this.keyOf(subject);
    this.memory.delete(key);
    await this.redisDel(key);
  }

  /** 仅测试/诊断用：当前是否走进程内降级。 */
  get isDegraded(): boolean {
    return this.redis === null || this.redisDown;
  }

  private keyOf(subject: string): string {
    return `${this.prefix}${subject.trim().toLowerCase()}`;
  }

  private statusAt(entry: Entry, now: number): LockStatus {
    if (entry.lockedUntil > now) return { locked: true, failures: entry.failures, retryAfterMs: entry.lockedUntil - now };
    // 窗口过期则计数归零（惰性清理）
    if (now - entry.windowStart > this.windowMs) {
      return { locked: false, failures: 0, retryAfterMs: 0 };
    }
    return { locked: false, failures: entry.failures, retryAfterMs: 0 };
  }

  private bumpEntry(base: Entry | null, now: number): Entry {
    const entry: Entry = base ? { ...base } : { failures: 0, lockedUntil: 0, windowStart: now };
    if (now - entry.windowStart > this.windowMs && entry.lockedUntil <= now) {
      entry.failures = 0;
      entry.windowStart = now;
    }
    entry.failures += 1;
    if (entry.failures >= this.maxFailures) entry.lockedUntil = now + this.lockMs;
    return entry;
  }

  private bumpMemory(key: string, now: number): Entry {
    const entry = this.bumpEntry(this.memory.get(key) ?? null, now);
    this.memory.set(key, entry);
    return entry;
  }

  private async recordViaEval(key: string, now: number): Promise<LockStatus | null> {
    const redis = this.redis;
    if (!redis?.eval) return null;
    try {
      const raw = await redis.eval(LUA_RECORD_FAILURE, {
        keys: [key],
        arguments: [String(now), String(this.lockMs), String(this.windowMs), String(this.maxFailures)],
      });
      const entry = this.parseEvalEntry(raw);
      if (!entry) throw new Error('unexpected lockout eval reply');
      this.memory.set(key, entry);
      this.redisDown = false;
      return this.statusAt(entry, now);
    } catch {
      this.redisDown = true;
      return null;
    }
  }

  private parseEvalEntry(raw: unknown): Entry | null {
    if (!Array.isArray(raw) || raw.length < 3) return null;
    const failures = Number(raw[0]);
    const lockedUntil = Number(raw[1]);
    const windowStart = Number(raw[2]);
    if (!Number.isFinite(failures) || !Number.isFinite(lockedUntil) || !Number.isFinite(windowStart)) return null;
    return { failures, lockedUntil, windowStart };
  }

  private parseEntry(raw: string): Entry {
    try {
      const obj = JSON.parse(raw) as { f?: number; l?: number; w?: number };
      const failures = Number(obj.f ?? 0);
      const lockedUntil = Number(obj.l ?? 0);
      const windowStart = Number(obj.w ?? this.now());
      if (!Number.isFinite(failures) || !Number.isFinite(lockedUntil) || !Number.isFinite(windowStart)) {
        return { failures: 0, lockedUntil: 0, windowStart: this.now() };
      }
      return { failures, lockedUntil, windowStart };
    } catch {
      return { failures: 0, lockedUntil: 0, windowStart: this.now() };
    }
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
