import { describe, it, expect } from 'vitest';
import { LoginLockout, IP_LOCKOUT_PREFIX, type RedisLike } from '../../server/modules/auth/lockout.js';

/**
 * 进程内 Redis 假实现（验证 Redis 路径与降级）：
 * - 默认带 eval：按 Lua 脚本语义同步执行（单线程内无 await = 原子），返回 [f, l, w] 并 SET PX；
 * - withEval=false：模拟仅 get/set/del 的旧客户端（兼容路径）；
 * - fail=true：模拟 Redis 故障（全部命令抛错）。
 */
function makeFakeRedis(opts: { withEval?: boolean } = {}): RedisLike & {
  store: Map<string, { value: string; ttlMs?: number }>;
  fail: boolean;
  calls: string[];
  scripts: string[];
} {
  const store = new Map<string, { value: string; ttlMs?: number }>();
  const redis = {
    store,
    fail: false,
    calls: [] as string[],
    scripts: [] as string[],
    async get(key: string): Promise<string | null> {
      redis.calls.push(`get:${key}`);
      if (redis.fail) throw new Error('redis down');
      return store.get(key)?.value ?? null;
    },
    async set(key: string, value: string, mode?: string, duration?: number): Promise<unknown> {
      redis.calls.push(`set:${key}:${mode}:${duration}`);
      if (redis.fail) throw new Error('redis down');
      store.set(key, { value, ttlMs: duration });
      return 'OK';
    },
    async del(key: string): Promise<unknown> {
      redis.calls.push(`del:${key}`);
      if (redis.fail) throw new Error('redis down');
      store.delete(key);
      return 1;
    },
  };
  if (opts.withEval === false) return redis;
  const withEval = redis as typeof redis & { eval?: RedisLike['eval'] };
  withEval.eval = async (script: string, options: { keys: string[]; arguments: string[] }): Promise<unknown> => {
    const key = options.keys[0]!;
    const [now, lockMs, windowMs, maxFailures] = options.arguments.map(Number) as [number, number, number, number];
    redis.calls.push(`eval:${key}:[${options.arguments.join(',')}]`);
    redis.scripts.push(script);
    if (redis.fail) throw new Error('redis down');
    let f = 0;
    let l = 0;
    let w = now;
    const raw = store.get(key)?.value;
    if (raw !== undefined) {
      try {
        const obj = JSON.parse(raw) as { f?: number; l?: number; w?: number };
        f = Number(obj.f ?? 0);
        l = Number(obj.l ?? 0);
        w = Number(obj.w ?? now);
      } catch {
        // 损坏 JSON 视为无状态
      }
    }
    if (now - w > windowMs && l <= now) {
      f = 0;
      w = now;
    }
    f += 1;
    if (f >= maxFailures) l = now + lockMs;
    let ttl = windowMs;
    if (l > now) ttl = l - now;
    if (ttl < 1000) ttl = 1000;
    store.set(key, { value: JSON.stringify({ f, l, w }), ttlMs: ttl });
    return [f, l, w];
  };
  return withEval;
}

describe('auth/lockout（登录失败锁定：Redis Lua 原子 + 进程内降级）', () => {
  it('无 Redis：进程内计数，达到阈值锁定并返回 retryAfterMs；reset 清零', async () => {
    let now = 1_000_000;
    const lockout = new LoginLockout({ maxFailures: 3, lockMs: 10_000, windowMs: 60_000, now: () => now });
    expect(lockout.isDegraded).toBe(true);
    expect(await lockout.status('alice')).toEqual({ locked: false, failures: 0, retryAfterMs: 0 });
    expect((await lockout.recordFailure('alice')).failures).toBe(1);
    expect((await lockout.recordFailure('alice')).failures).toBe(2);
    const third = await lockout.recordFailure('alice');
    expect(third).toEqual({ locked: true, failures: 3, retryAfterMs: 10_000 });
    expect(await lockout.status('alice')).toEqual({ locked: true, failures: 3, retryAfterMs: 10_000 });
    // 锁定到期后自动解除
    now += 10_001;
    expect(await lockout.status('alice')).toEqual({ locked: false, failures: 3, retryAfterMs: 0 });
    // reset 清零
    await lockout.reset('alice');
    expect(await lockout.status('alice')).toEqual({ locked: false, failures: 0, retryAfterMs: 0 });
  });

  it('用户名大小写/空白归一化（同一键）', async () => {
    const lockout = new LoginLockout({ maxFailures: 2, lockMs: 1000, now: () => 5000 });
    await lockout.recordFailure('  Bob ');
    const s = await lockout.recordFailure('bob');
    expect(s.locked).toBe(true);
  });

  it('窗口过期后计数重置（惰性清理）', async () => {
    let now = 0;
    const lockout = new LoginLockout({ maxFailures: 3, lockMs: 10_000, windowMs: 5_000, now: () => now });
    await lockout.recordFailure('carol');
    await lockout.recordFailure('carol');
    now = 5_001;
    expect((await lockout.status('carol')).failures).toBe(0);
    expect((await lockout.recordFailure('carol')).failures).toBe(1);
  });

  it('Redis 可用（带 eval）：走 Lua 原子脚本（键 login:fail:<username>），不依赖进程内状态', async () => {
    const redis = makeFakeRedis();
    const lockout = new LoginLockout({ maxFailures: 2, lockMs: 15_000, windowMs: 60_000, redis, now: () => 1000 });
    expect(lockout.isDegraded).toBe(false);
    await lockout.recordFailure('dave');
    const second = await lockout.recordFailure('dave');
    expect(second).toEqual({ locked: true, failures: 2, retryAfterMs: 15_000 });
    const stored = redis.store.get('login:fail:dave');
    expect(stored).toBeDefined();
    expect(JSON.parse(stored!.value)).toEqual({ f: 2, l: 16_000, w: 1000 });
    // 锁定期内 TTL = 锁定剩余时长（15000ms）
    expect(stored!.ttlMs).toBe(15_000);
    expect(redis.calls.some((c) => c === 'eval:login:fail:dave:[1000,15000,60000,2]')).toBe(true);
    expect(redis.scripts[0]).toContain("redis.call('SET'");
    expect(redis.scripts[0]).toContain("redis.call('GET'");
    // 新实例共享 Redis 状态
    const other = new LoginLockout({ maxFailures: 2, lockMs: 15_000, windowMs: 60_000, redis, now: () => 1000 });
    expect(await other.status('dave')).toEqual({ locked: true, failures: 2, retryAfterMs: 15_000 });
    await other.reset('dave');
    expect(redis.store.has('login:fail:dave')).toBe(false);
    expect(await lockout.status('dave')).toEqual({ locked: false, failures: 0, retryAfterMs: 0 });
  });

  it('IP 维度使用独立前缀 login:fail:ip:<ip>，与用户名计数互不干扰', async () => {
    const redis = makeFakeRedis();
    const ipLock = new LoginLockout({ maxFailures: 3, lockMs: 5000, windowMs: 60_000, redis, now: () => 1000, prefix: IP_LOCKOUT_PREFIX });
    await ipLock.recordFailure('203.0.113.9');
    await ipLock.recordFailure('203.0.113.9');
    expect(redis.store.has('login:fail:ip:203.0.113.9')).toBe(true);
    expect(redis.store.has('login:fail:203.0.113.9')).toBe(false);
    const third = await ipLock.recordFailure('203.0.113.9');
    expect(third).toEqual({ locked: true, failures: 3, retryAfterMs: 5000 });
    const userLock = new LoginLockout({ maxFailures: 3, lockMs: 5000, windowMs: 60_000, redis, now: () => 1000 });
    expect(await userLock.status('203.0.113.9')).toEqual({ locked: false, failures: 0, retryAfterMs: 0 });
  });

  it('并发失败不丢计数（Lua 原子）：10 个并发 recordFailure 计数连续 1..10，达到阈值后均返回锁定', async () => {
    const redis = makeFakeRedis();
    const lockout = new LoginLockout({ maxFailures: 5, lockMs: 30_000, windowMs: 60_000, redis, now: () => 2000 });
    const results = await Promise.all(Array.from({ length: 10 }, () => lockout.recordFailure('burst')));
    expect(results.map((r) => r.failures).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(results.filter((r) => r.locked)).toHaveLength(6);
    expect(redis.store.get('login:fail:burst')!.value).toBe(JSON.stringify({ f: 10, l: 32_000, w: 2000 }));
    expect(redis.calls.filter((c) => c.startsWith('eval:login:fail:burst:'))).toHaveLength(10);
  });

  it('兼容路径（Redis 客户端无 eval）：退回 get/set，同进程并发计数不丢', async () => {
    const redis = makeFakeRedis({ withEval: false });
    const lockout = new LoginLockout({ maxFailures: 3, lockMs: 15_000, windowMs: 60_000, redis, now: () => 1000 });
    expect(lockout.isDegraded).toBe(false);
    const results = await Promise.all(Array.from({ length: 5 }, () => lockout.recordFailure('legacy')));
    expect(results.map((r) => r.failures).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
    expect(results.filter((r) => r.locked)).toHaveLength(3);
    expect(JSON.parse(redis.store.get('login:fail:legacy')!.value)).toEqual({ f: 5, l: 16_000, w: 1000 });
    expect(redis.calls.some((c) => c === 'set:login:fail:legacy:PX:15000')).toBe(true);
    // 新实例可读取 Redis 中已写入的状态
    const other = new LoginLockout({ maxFailures: 3, lockMs: 15_000, windowMs: 60_000, redis, now: () => 1000 });
    expect(await other.status('legacy')).toEqual({ locked: true, failures: 5, retryAfterMs: 15_000 });
  });

  it('Redis 故障（eval 抛错）自动降级为进程内 Map，并标记 isDegraded', async () => {
    const redis = makeFakeRedis();
    redis.fail = true;
    const lockout = new LoginLockout({ maxFailures: 2, lockMs: 5_000, redis, now: () => 2000 });
    expect(lockout.isDegraded).toBe(false);
    const first = await lockout.recordFailure('erin');
    expect(first).toEqual({ locked: false, failures: 1, retryAfterMs: 0 });
    expect(lockout.isDegraded).toBe(true);
    const second = await lockout.recordFailure('erin');
    expect(second).toEqual({ locked: true, failures: 2, retryAfterMs: 5_000 });
    expect(await lockout.status('erin')).toEqual({ locked: true, failures: 2, retryAfterMs: 5_000 });
  });

  it('eval 返回异常格式：视为 Redis 故障并降级进程内计数（不抛错）', async () => {
    const redis = {
      store: new Map<string, { value: string; ttlMs?: number }>(),
      calls: [] as string[],
      async get(): Promise<string | null> {
        return null;
      },
      async set(): Promise<unknown> {
        return 'OK';
      },
      async del(): Promise<unknown> {
        return 1;
      },
      async eval(): Promise<unknown> {
        return 'oops';
      },
    };
    const lockout = new LoginLockout({ maxFailures: 2, lockMs: 5000, redis, now: () => 100 });
    expect(await lockout.recordFailure('weird')).toEqual({ locked: false, failures: 1, retryAfterMs: 0 });
    expect(lockout.isDegraded).toBe(true);
    expect(await lockout.recordFailure('weird')).toEqual({ locked: true, failures: 2, retryAfterMs: 5000 });
  });

  it('TTL 下限 1000ms：短窗口/短锁定时也不写小于 1 秒的过期时间', async () => {
    const redis = makeFakeRedis();
    const lockout = new LoginLockout({ maxFailures: 5, lockMs: 200, windowMs: 200, redis, now: () => 1000 });
    await lockout.recordFailure('short');
    expect(redis.store.get('login:fail:short')!.ttlMs).toBe(1000);
  });

  it('Redis 中损坏的 JSON 视为无状态（不抛错）；Lua 路径同样重置计数', async () => {
    const redis = makeFakeRedis();
    redis.store.set('login:fail:frank', { value: '{bad json' });
    const lockout = new LoginLockout({ maxFailures: 2, lockMs: 5000, redis, now: () => 0 });
    expect(await lockout.status('frank')).toEqual({ locked: false, failures: 0, retryAfterMs: 0 });
    expect(await lockout.recordFailure('frank')).toEqual({ locked: false, failures: 1, retryAfterMs: 0 });
  });
});
