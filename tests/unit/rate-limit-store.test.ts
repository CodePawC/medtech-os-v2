import { describe, it, expect } from 'vitest';
import Fastify from 'fastify';
import { type ZodTypeProvider } from '@fastify/type-provider-zod';
import fastifyRateLimit from '@fastify/rate-limit';
import { registerErrorHandlers } from '../../server/error-handler.js';
import { createRateLimitStore, type RateLimitStore } from '../../server/rate-limit-store.js';
import { AppError, ERROR_CODES } from '../../server/shared/errors.js';
import { HTTP_STATUS } from '../../server/config/constants.js';
import type { AppInstance } from '../../server/shared/types.js';
describe('rate-limit store（Redis Lua + 进程内降级）', () => {
  function call(store: RateLimitStore, method: 'incr' | 'read' | 'decr', key: string, timeWindow: number, max: number): Promise<{ current: number; ttl: number }> {
    return new Promise((resolve, reject) => {
      store[method](key, (err, res) => (err ? reject(err) : resolve(res!)), timeWindow, max);
    });
  }

  it('无 Redis：进程内固定窗口计数、读取、退减；窗口过期归零', async () => {
    let now = 1000;
    const Store = createRateLimitStore(null, { now: () => now, maxEntries: 2 });
    const store = new Store({});
    expect(await call(store, 'incr', 'ip1', 10_000, 2)).toEqual({ current: 1, ttl: 10_000 });
    expect(await call(store, 'incr', 'ip1', 10_000, 2)).toEqual({ current: 2, ttl: 10_000 });
    expect(await call(store, 'read', 'ip1', 10_000, 2)).toEqual({ current: 2, ttl: 10_000 });
    expect(await call(store, 'decr', 'ip1', 10_000, 2)).toEqual({ current: 1, ttl: 10_000 });
    expect(await call(store, 'decr', 'ip1', 10_000, 2)).toEqual({ current: 0, ttl: 10_000 });
    expect(await call(store, 'decr', 'ip1', 10_000, 2)).toEqual({ current: 0, ttl: 10_000 });
    expect(await call(store, 'read', 'missing', 10_000, 2)).toEqual({ current: 0, ttl: 0 });
    now += 10_001;
    expect(await call(store, 'read', 'ip1', 10_000, 2)).toEqual({ current: 0, ttl: 0 });
    expect(await call(store, 'incr', 'ip1', 10_000, 2)).toEqual({ current: 1, ttl: 10_000 });
    // 超过 maxEntries 淘汰最旧键（不无限增长）
    await call(store, 'incr', 'ip2', 10_000, 2);
    await call(store, 'incr', 'ip3', 10_000, 2);
    expect(await call(store, 'read', 'ip1', 10_000, 2)).toEqual({ current: 0, ttl: 0 });
    expect(await call(store, 'read', 'ip3', 10_000, 2)).toEqual({ current: 1, ttl: 10_000 });
  });

  it('Redis 可用：走 eval（keys 带前缀），child 按路由加前缀；返回值解析为 {current,ttl}', async () => {
    const calls: Array<{ script: string; keys: string[]; arguments: string[] }> = [];
    const fakeRedis = {
      async eval(script: string, options: { keys: string[]; arguments: string[] }): Promise<unknown> {
        calls.push({ script, keys: options.keys, arguments: options.arguments });
        return [3, 4200];
      },
    };
    const Store = createRateLimitStore(fakeRedis);
    const store = new Store({});
    expect(await call(store, 'incr', 'ip9', 60_000, 5)).toEqual({ current: 3, ttl: 4200 });
    expect(calls[0]!.keys).toEqual(['ratelimit:ip9']);
    expect(calls[0]!.arguments).toEqual(['60000', '5']);
    expect(calls[0]!.script).toContain('INCR');
    const child = store.child({ routeInfo: { method: 'GET', url: '/api/health' } });
    expect(await call(child, 'incr', 'ip9', 60_000, 120)).toEqual({ current: 3, ttl: 4200 });
    expect(calls[1]!.keys).toEqual(['ratelimit:GET/api/health-ip9']);
    expect(await call(child, 'read', 'ip9', 60_000, 120)).toEqual({ current: 3, ttl: 4200 });
    expect(calls[2]!.arguments).toEqual(['60000', '120']);
    expect(await call(child, 'decr', 'ip9', 60_000, 120)).toEqual({ current: 3, ttl: 4200 });
    expect(calls[3]!.arguments).toEqual(['60000']);
  });

  it('Redis 抛错或返回异常：自动回退进程内计数（不向上抛错）', async () => {
    const failing = {
      async eval(): Promise<unknown> {
        throw new Error('redis down');
      },
    };
    const Store = createRateLimitStore(failing, { now: () => 5000 });
    const store = new Store({});
    expect(await call(store, 'incr', 'ip2', 60_000, 2)).toEqual({ current: 1, ttl: 60_000 });
    expect(await call(store, 'incr', 'ip2', 60_000, 2)).toEqual({ current: 2, ttl: 60_000 });
    const weird = { async eval(): Promise<unknown> { return 'oops'; } };
    const Store2 = createRateLimitStore(weird, { now: () => 5000 });
    expect(await call(new Store2({}), 'incr', 'ip3', 60_000, 2)).toEqual({ current: 1, ttl: 60_000 });
  });

  it('全局限流集成：超过 max 返回 429 + 统一失败包 RATE_LIMITED + Retry-After', async () => {
    const app = Fastify().withTypeProvider<ZodTypeProvider>();
    registerErrorHandlers(app as unknown as AppInstance);
    await app.register(fastifyRateLimit, {
      global: true,
      max: 1,
      timeWindow: '1 minute',
      store: createRateLimitStore(null) as never,
      skipOnError: true,
      errorResponseBuilder: () => new AppError(ERROR_CODES.RATE_LIMITED, HTTP_STATUS.tooMany, '请求过于频繁，请稍后再试'),
    });
    app.get('/x', async () => ({ success: true, data: { ok: true } }));
    try {
      const first = await app.inject({ method: 'GET', url: '/x' });
      expect(first.statusCode).toBe(200);
      const second = await app.inject({ method: 'GET', url: '/x' });
      expect(second.statusCode).toBe(429);
      expect(second.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.RATE_LIMITED } });
      expect(second.headers['retry-after']).toBeDefined();
    } finally {
      await app.close();
    }
  });
});

