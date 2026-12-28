import fastifyRateLimit from '@fastify/rate-limit';
import type { AppServer } from './shared/types.js';
import type { AppEnv } from './config/env.js';
import { AppError, ERROR_CODES } from './shared/errors.js';
import { HTTP_STATUS } from './config/constants.js';
import { createRateLimitStore, type RateLimitRedisClient } from './rate-limit-store.js';

/**
 * 全局限流（蓝图 §2.4：Redis + 不可用时进程内降级）。
 * 存储：自定义 store（redis 6.x eval Lua 原子计数；Redis 不可用时回退进程内固定窗口）。
 * 超限：429 + 统一失败包 RATE_LIMITED（AppError 交给统一错误处理器）。
 */
export async function registerRateLimit(app: AppServer, env: AppEnv, redis: RateLimitRedisClient | null): Promise<void> {
  await app.register(fastifyRateLimit, {
    global: true,
    max: env.RATE_LIMIT_MAX,
    timeWindow: env.RATE_LIMIT_WINDOW,
    store: createRateLimitStore(redis) as never,
    skipOnError: true,
    allowList: (req) => req.url.startsWith('/public/') || req.url.startsWith('/healthz'),
    errorResponseBuilder: () => new AppError(ERROR_CODES.RATE_LIMITED, HTTP_STATUS.tooMany, '请求过于频繁，请稍后再试'),
  });
}
