/** lifecycle 路由公共工具：请求元数据（幂等键/请求 ID）与空 query schema。 */
import type { RequestCtx } from './types.js';
import { emptyQuerySchema } from './schema-base.js';

export const LIFECYCLE_TAGS = ['lifecycle'];
export const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;

export function reqMeta(req: { headers?: Record<string, unknown>; id?: string; ip?: string }): RequestCtx {
  const raw = req.headers?.['idempotency-key'];
  const key = typeof raw === 'string' ? raw.trim().slice(0, 128) : undefined;
  return {
    ip: req.ip,
    requestId: typeof req.id === 'string' ? req.id : undefined,
    ...(key ? { idempotencyKey: key } : {}),
  };
}
