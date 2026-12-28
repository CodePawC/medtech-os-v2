import { describe, it, expect } from 'vitest';
import { LoginLockout, type RedisLike } from '../../server/modules/auth/lockout.js';

/** 进程内 Redis 假实现（验证 Redis 路径与降级）。 */
function makeFakeRedis(): RedisLike & { store: Map<string, { value: string; ttlMs?: number }>; fail: boolean; calls: string[] } {
  const store = new Map<string, { value: string; ttlMs?: number }>();
  const redis = {
    store,
    fail: false,
    calls: [] as string[],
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
  return redis;
}

describe('auth/lockout（登录失败锁定：Redis + 进程内降级）', () => {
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

  it('Redis 可用时走 Redis（键 login:fail:<username>，SET PX TTL），不依赖进程内状态', async () => {
    const redis = makeFakeRedis();
    const lockout = new LoginLockout({ maxFailures: 2, lockMs: 15_000, windowMs: 60_000, redis, now: () => 1000 });
    expect(lockout.isDegraded).toBe(false);
    await lockout.recordFailure('dave');
    await lockout.recordFailure('dave');
    const stored = redis.store.get('login:fail:dave');
    expect(stored).toBeDefined();
    expect(JSON.parse(stored!.value)).toMatchObject({ f: 2, l: 16_000 });
    expect(redis.calls.some((c) => c === 'set:login:fail:dave:PX:15000')).toBe(true);
    // 新实例共享 Redis 状态
    const other = new LoginLockout({ maxFailures: 2, lockMs: 15_000, windowMs: 60_000, redis, now: () => 1000 });
    expect(await other.status('dave')).toEqual({ locked: true, failures: 2, retryAfterMs: 15_000 });
    await other.reset('dave');
    expect(redis.store.has('login:fail:dave')).toBe(false);
    expect(await lockout.status('dave')).toEqual({ locked: false, failures: 0, retryAfterMs: 0 });
  });

  it('Redis 故障自动降级为进程内 Map，并标记 isDegraded', async () => {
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

  it('Redis 中损坏的 JSON 视为无状态（不抛错）', async () => {
    const redis = makeFakeRedis();
    redis.store.set('login:fail:frank', { value: '{bad json' });
    const lockout = new LoginLockout({ maxFailures: 2, lockMs: 5000, redis, now: () => 0 });
    expect(await lockout.status('frank')).toEqual({ locked: false, failures: 0, retryAfterMs: 0 });
  });
});
