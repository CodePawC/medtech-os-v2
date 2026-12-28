import { describe, it, expect, afterEach } from 'vitest';
import { createRedisAdapter, closeRedisAdapter, type RedisRawClient, type RedisAdapter } from '../../server/db/redis.js';
describe('db/redis 适配器（redis 6.x 懒连接 + 降级 + 关闭）', () => {
  function fakeRaw(overrides: Partial<RedisRawClient> = {}): RedisRawClient & { destroyCalls: number; closeCalls: number; connectCalls: number; errorListeners: number } {
    const raw = {
      isOpen: false,
      isReady: false,
      destroyCalls: 0,
      closeCalls: 0,
      connectCalls: 0,
      errorListeners: 0,
      on(_event: 'error', _listener: (err: unknown) => void): unknown {
        raw.errorListeners += 1;
        return raw;
      },
      async connect(): Promise<unknown> {
        raw.connectCalls += 1;
        raw.isOpen = true;
        raw.isReady = true;
        return raw;
      },
      async close(): Promise<unknown> {
        raw.closeCalls += 1;
        raw.isOpen = false;
        raw.isReady = false;
        return 'OK';
      },
      destroy(): void {
        raw.destroyCalls += 1;
        raw.isOpen = false;
        raw.isReady = false;
      },
      async get(key: string): Promise<string | null> {
        return `v:${key}`;
      },
      async set(_key: string, _value: string, _options?: { expiration?: { type: 'PX' | 'EX'; value: number } }): Promise<unknown> {
        return 'OK';
      },
      async del(_key: string): Promise<unknown> {
        return 1;
      },
      async eval(_script: string, _options: { keys: string[]; arguments: string[] }): Promise<unknown> {
        return [1, 1000];
      },
      ...overrides,
    };
    return raw;
  }

  let adapter: RedisAdapter | null = null;
  afterEach(async () => {
    await closeRedisAdapter(adapter);
    adapter = null;
  });

  it('未配置 URL 返回 null（调用方直接进程内降级）', () => {
    expect(createRedisAdapter(undefined)).toBeNull();
    expect(createRedisAdapter('')).toBeNull();
  });

  it('懒连接：首次操作才 connect；set 把 (PX, ms) 转 { expiration: { type, value } }；已连接 close()', async () => {
    const raw = fakeRaw();
    const setCalls: unknown[] = [];
    raw.set = async (_k: string, _v: string, options?: unknown): Promise<unknown> => {
      setCalls.push(options);
      return 'OK';
    };
    adapter = createRedisAdapter('redis://unused', { client: raw });
    expect(adapter!.isReady).toBe(false);
    expect(raw.connectCalls).toBe(0);
    expect(raw.errorListeners).toBe(1);
    expect(await adapter!.get('k')).toBe('v:k');
    expect(raw.connectCalls).toBe(1);
    expect(adapter!.isReady).toBe(true);
    await adapter!.set('k', 'v', 'PX', 1500.2);
    expect(setCalls[0]).toEqual({ expiration: { type: 'PX', value: 1501 } });
    await adapter!.set('k', 'v');
    expect(setCalls[1]).toBeUndefined();
    await adapter!.set('k', 'v', 'EX', 10);
    expect(setCalls[2]).toEqual({ expiration: { type: 'EX', value: 10 } });
    await closeRedisAdapter(adapter);
    expect(raw.closeCalls).toBe(1);
    expect(raw.destroyCalls).toBe(0);
    await adapter!.get('k').catch(() => 'closed');
    expect(adapter!.isReady).toBe(false);
  });

  it('连接失败：记录冷却、销毁半开客户端、回调 onUnavailable；冷却期内不重复 connect；冷却后重试', async () => {
    let now = 0;
    let unavailable = 0;
    const raw = fakeRaw({
      async connect(): Promise<unknown> {
        raw.connectCalls += 1;
        raw.isOpen = true;
        throw Object.assign(new Error('ECONNREFUSED'), { code: 'ECONNREFUSED' });
      },
    });
    adapter = createRedisAdapter('redis://unused', { client: raw, cooldownMs: 5000, now: () => now, onUnavailable: () => { unavailable += 1; } });
    await expect(adapter!.get('k')).rejects.toThrow('ECONNREFUSED');
    expect(raw.connectCalls).toBe(1);
    expect(raw.destroyCalls).toBe(1);
    expect(unavailable).toBe(1);
    await expect(adapter!.get('k')).rejects.toThrow('cooldown');
    expect(raw.connectCalls).toBe(1);
    now = 5001;
    await expect(adapter!.get('k')).rejects.toThrow('ECONNREFUSED');
    expect(raw.connectCalls).toBe(2);
  });

  it('未就绪关闭：destroy() 同步中止连接；重复 close 幂等', async () => {
    const raw = fakeRaw({ isOpen: true, isReady: false });
    adapter = createRedisAdapter('redis://unused', { client: raw });
    await closeRedisAdapter(adapter);
    expect(raw.destroyCalls).toBe(1);
    expect(raw.closeCalls).toBe(0);
    await closeRedisAdapter(adapter);
    expect(raw.destroyCalls).toBe(1);
  });

  it('close() 抛错时回退 destroy() 且不向外抛错', async () => {
    const raw = fakeRaw({
      async close(): Promise<unknown> {
        raw.closeCalls += 1;
        throw new Error('close failed');
      },
    });
    raw.isReady = true;
    adapter = createRedisAdapter('redis://unused', { client: raw });
    await expect(closeRedisAdapter(adapter)).resolves.toBeUndefined();
    expect(raw.closeCalls).toBe(1);
    expect(raw.destroyCalls).toBe(1);
  });

  it('并发首次调用共享同一次 connect（不重复建连）', async () => {
    let resolveConnect: (() => void) | null = null;
    const raw = fakeRaw({
      connect(): Promise<unknown> {
        raw.connectCalls += 1;
        return new Promise<void>((resolve) => {
          resolveConnect = () => {
            raw.isOpen = true;
            raw.isReady = true;
            resolve();
          };
        });
      },
    });
    adapter = createRedisAdapter('redis://unused', { client: raw });
    const p1 = adapter!.get('a');
    const p2 = adapter!.get('b');
    expect(raw.connectCalls).toBe(1);
    resolveConnect!();
    expect(await p1).toBe('v:a');
    expect(await p2).toBe('v:b');
  });
});

