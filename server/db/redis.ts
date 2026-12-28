/**
 * Redis 客户端适配（蓝图 §2.4 限流 / §2.5 登录失败锁定：Redis + 不可用时进程内降级）。
 * - REDIS_URL 未配置时不创建客户端（调用方直接走进程内降级）；
 * - 懒连接 + 非阻塞启动：首次操作时尝试连接，连接超时/拒绝/断线均不阻塞应用启动；
 * - 失败后冷却期内直接降级，冷却结束再重试（有限重试：reconnectStrategy 返回 false）；
 * - 静默 error 事件（不输出连接串/口令）；关闭按 isReady 选择 close()/destroy()（redis 6.x 语义）。
 */
import { createClient } from 'redis';

/** 登录失败锁定（lockout.ts）所需最小子集；适配器结构满足。 */
export interface RedisLike {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode?: string, duration?: number): Promise<unknown>;
  del(key: string): Promise<unknown>;
}

/** 限流 store 所需 Lua eval 子集。 */
export interface RedisEvalClient {
  eval(script: string, options: { keys: string[]; arguments: string[] }): Promise<unknown>;
}

export interface RedisAdapter extends RedisLike, RedisEvalClient {
  readonly isReady: boolean;
  close(): Promise<void>;
}

/** 底层 redis 6.x 客户端最小接口（测试可注入假实现）。 */
export interface RedisRawClient {
  isOpen: boolean;
  isReady: boolean;
  on(event: 'error', listener: (err: unknown) => void): unknown;
  connect(): Promise<unknown>;
  close(): Promise<unknown>;
  destroy(): void;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, options?: { expiration?: { type: 'PX' | 'EX'; value: number } }): Promise<unknown>;
  del(key: string): Promise<unknown>;
  eval(script: string, options: { keys: string[]; arguments: string[] }): Promise<unknown>;
}

export interface RedisAdapterOptions {
  readonly client?: RedisRawClient;
  readonly connectTimeoutMs?: number;
  readonly cooldownMs?: number;
  readonly now?: () => number;
  /** 连接失败/不可用回调（仅用于日志提示降级，不携带连接串/口令）。 */
  readonly onUnavailable?: () => void;
}

const DEFAULT_CONNECT_TIMEOUT_MS = 1000;
const DEFAULT_COOLDOWN_MS = 5000;

class RedisAdapterImpl implements RedisAdapter {
  private readonly client: RedisRawClient;
  private readonly cooldownMs: number;
  private readonly now: () => number;
  private readonly onUnavailable: (() => void) | undefined;
  private connecting: Promise<void> | null = null;
  private lastFailureAt = Number.NEGATIVE_INFINITY;
  private closed = false;

  constructor(client: RedisRawClient, opts: RedisAdapterOptions) {
    this.client = client;
    this.cooldownMs = opts.cooldownMs ?? DEFAULT_COOLDOWN_MS;
    this.now = opts.now ?? (() => Date.now());
    this.onUnavailable = opts.onUnavailable;
    // 必须监听 error：node-redis 在连接失败/断线时会 emit，未监听会触发 unhandled 'error' 事件。
    client.on('error', () => undefined);
  }

  get isReady(): boolean {
    return this.client.isReady && !this.closed;
  }

  async get(key: string): Promise<string | null> {
    await this.ready();
    return this.client.get(key);
  }

  async set(key: string, value: string, mode?: string, duration?: number): Promise<unknown> {
    await this.ready();
    if ((mode === 'PX' || mode === 'EX') && typeof duration === 'number') {
      return this.client.set(key, value, { expiration: { type: mode, value: Math.max(1, Math.ceil(duration)) } });
    }
    return this.client.set(key, value);
  }

  async del(key: string): Promise<unknown> {
    await this.ready();
    return this.client.del(key);
  }

  async eval(script: string, options: { keys: string[]; arguments: string[] }): Promise<unknown> {
    await this.ready();
    return this.client.eval(script, options);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    try {
      if (this.client.isReady) await this.client.close();
      else this.client.destroy();
    } catch {
      try {
        this.client.destroy();
      } catch {
        // 已关闭/已销毁：忽略
      }
    }
  }

  private async ready(): Promise<void> {
    if (this.closed) throw new Error('redis adapter closed');
    if (this.client.isReady) return;
    if (this.connecting) {
      await this.connecting;
      return;
    }
    if (this.now() - this.lastFailureAt < this.cooldownMs) throw new Error('redis unavailable (cooldown)');
    const attempt = (async () => {
      try {
        await this.client.connect();
      } catch (err) {
        this.lastFailureAt = this.now();
        if (this.client.isOpen) {
          try {
            this.client.destroy();
          } catch {
            // 忽略销毁错误
          }
        }
        this.onUnavailable?.();
        throw err;
      } finally {
        this.connecting = null;
      }
    })();
    this.connecting = attempt;
    await attempt;
  }
}

/** 关闭策略（redis 6.x）：已连接用 close()，否则 destroy() 同步中止正在进行的连接。 */
export function closeRedisAdapter(redis: RedisAdapter | null | undefined): Promise<void> {
  return redis ? redis.close().catch(() => undefined) : Promise.resolve();
}

export function createRedisAdapter(url: string | undefined | null, opts: RedisAdapterOptions = {}): RedisAdapter | null {
  const client =
    opts.client ??
    (url
      ? (createClient({
          url,
          disableOfflineQueue: true,
          socket: {
            connectTimeout: opts.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS,
            // 有限重试：失败后由适配器冷却重试，不由 node-redis 无限重连（避免定时器阻止进程退出）
            reconnectStrategy: () => false,
          },
        }) as unknown as RedisRawClient)
      : undefined);
  if (!client) return null;
  return new RedisAdapterImpl(client, opts);
}
