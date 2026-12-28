/**
 * @fastify/rate-limit 自定义 store：Redis（Lua 原子 INCR+PEXPIRE）+ Redis 不可用时进程内降级。
 * @fastify/rate-limit 内置 RedisStore 依赖 node-redis v4 的 defineCommand 回调式 API，与 redis 6.4 不兼容，
 * 因此实现同一 store 契约（incr/read/decr/child，回调返回 { current, ttl }）。
 * 进程内降级语义与 LocalStore 一致：固定窗口，窗口过期后计数归零；上限 maxEntries 防止内存无限增长。
 */
export interface RateLimitResult {
  current: number;
  ttl: number;
}

export type RateLimitCallback = (err: Error | null, result?: RateLimitResult) => void;

export interface RateLimitStore {
  incr(key: string, cb: RateLimitCallback, timeWindow: number, max: number): void;
  read(key: string, cb: RateLimitCallback, timeWindow: number, max: number): void;
  decr(key: string, cb: RateLimitCallback, timeWindow: number, max: number): void;
  child(routeOptions: { routeInfo?: { method?: string; url?: string } }): RateLimitStore;
}

export interface RateLimitStoreCtor {
  new (options: unknown): RateLimitStore;
}

export interface RateLimitRedisClient {
  eval(script: string, options: { keys: string[]; arguments: string[] }): Promise<unknown>;
}

const LUA_INCR = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[1]))
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  ttl = tonumber(ARGV[1])
end
return {current, ttl}
`;

const LUA_READ = `
local current = redis.call('GET', KEYS[1])
if not current then
  return {0, 0}
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  ttl = 0
end
return {tonumber(current), ttl}
`;

const LUA_DECR = `
local current = redis.call('GET', KEYS[1])
if not current then
  return {0, 0}
end
local ttl = redis.call('PTTL', KEYS[1])
current = tonumber(current)
if current > 0 then
  current = current - 1
  redis.call('SET', KEYS[1], current)
  if ttl < 0 then
    ttl = tonumber(ARGV[1])
  end
  redis.call('PEXPIRE', KEYS[1], ttl)
elseif ttl < 0 then
  ttl = 0
end
return {current, ttl}
`;

const KEY_PREFIX = 'ratelimit:';
const DEFAULT_MAX_ENTRIES = 5000;

function parsePair(raw: unknown): RateLimitResult {
  if (Array.isArray(raw) && raw.length >= 2) {
    const current = Number(raw[0]);
    const ttl = Number(raw[1]);
    if (Number.isFinite(current) && Number.isFinite(ttl)) return { current, ttl };
  }
  throw new Error('unexpected redis rate-limit reply');
}

interface MemEntry {
  current: number;
  windowTtl: number;
  iterationStartMs: number;
}

class MemoryWindow {
  private readonly map = new Map<string, MemEntry>();

  constructor(
    private readonly maxEntries: number,
    private readonly now: () => number,
  ) {}

  incr(key: string, timeWindow: number): RateLimitResult {
    const now = this.now();
    let entry = this.map.get(key);
    if (!entry || entry.iterationStartMs + entry.windowTtl <= now) {
      entry = { current: 1, windowTtl: timeWindow, iterationStartMs: now };
    } else {
      entry.current += 1;
    }
    this.map.delete(key);
    this.map.set(key, entry);
    if (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
    return { current: entry.current, ttl: Math.max(0, entry.windowTtl - (now - entry.iterationStartMs)) };
  }

  read(key: string): RateLimitResult {
    const entry = this.map.get(key);
    const now = this.now();
    if (!entry || entry.iterationStartMs + entry.windowTtl <= now) return { current: 0, ttl: 0 };
    return { current: entry.current, ttl: Math.max(0, entry.windowTtl - (now - entry.iterationStartMs)) };
  }

  decr(key: string): RateLimitResult {
    const entry = this.map.get(key);
    const now = this.now();
    if (!entry || entry.iterationStartMs + entry.windowTtl <= now) return { current: 0, ttl: 0 };
    if (entry.current > 0) entry.current -= 1;
    return { current: entry.current, ttl: Math.max(0, entry.windowTtl - (now - entry.iterationStartMs)) };
  }
}

interface StoreConfig {
  readonly redis: RateLimitRedisClient | null;
  readonly prefix: string;
  readonly memory: MemoryWindow;
}

class HybridRateLimitStore implements RateLimitStore {
  private readonly config: StoreConfig;

  constructor(config: StoreConfig) {
    this.config = config;
  }

  incr(key: string, cb: RateLimitCallback, timeWindow: number, max: number): void {
    this.exec(LUA_INCR, key, cb, timeWindow, max, 'incr');
  }

  read(key: string, cb: RateLimitCallback, timeWindow: number, max: number): void {
    this.exec(LUA_READ, key, cb, timeWindow, max, 'read');
  }

  decr(key: string, cb: RateLimitCallback, timeWindow: number, max: number): void {
    this.exec(LUA_DECR, key, cb, timeWindow, max, 'decr');
  }

  child(routeOptions: { routeInfo?: { method?: string; url?: string } }): RateLimitStore {
    const info = routeOptions.routeInfo;
    const suffix = info ? `${info.method ?? ''}${info.url ?? ''}-` : '';
    return new HybridRateLimitStore({ redis: this.config.redis, prefix: `${this.config.prefix}${suffix}`, memory: this.config.memory });
  }

  private exec(
    script: string,
    key: string,
    cb: RateLimitCallback,
    timeWindow: number,
    max: number,
    op: 'incr' | 'read' | 'decr',
  ): void {
    const fullKey = this.config.prefix + key;
    const fallback = (): void => {
      const memory = this.config.memory;
      const result = op === 'incr' ? memory.incr(fullKey, timeWindow) : op === 'read' ? memory.read(fullKey) : memory.decr(fullKey);
      cb(null, result);
    };
    if (!this.config.redis) {
      fallback();
      return;
    }
    const args = op === 'decr' ? [String(timeWindow)] : [String(timeWindow), String(max)];
    this.config.redis
      .eval(script, { keys: [fullKey], arguments: args })
      .then((raw) => cb(null, parsePair(raw)))
      .catch(() => fallback());
  }
}

export function createRateLimitStore(
  redis: RateLimitRedisClient | null,
  opts: { maxEntries?: number; now?: () => number } = {},
): RateLimitStoreCtor {
  return class ConfiguredStore extends HybridRateLimitStore {
    constructor(_globalParams: unknown) {
      super({
        redis,
        prefix: KEY_PREFIX,
        memory: new MemoryWindow(opts.maxEntries ?? DEFAULT_MAX_ENTRIES, opts.now ?? (() => Date.now())),
      });
    }
  };
}
