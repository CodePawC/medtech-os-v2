/** terminals 路由公共工具：请求元数据（幂等键/请求 ID）、空 query schema 与 API 前缀常量。 */
import type { RequestCtx } from './types.js';
import { API_PREFIX } from '../../config/constants.js';

export const TERMINALS_TAGS = ['terminals'];
export const TERMINALS_BASE = `${API_PREFIX}/terminals`;

export function reqMeta(req: { headers?: Record<string, unknown>; id?: string; ip?: string }): RequestCtx {
  const raw = req.headers?.['idempotency-key'];
  const key = typeof raw === 'string' ? raw.trim().slice(0, 128) : undefined;
  return {
    ip: req.ip,
    requestId: typeof req.id === 'string' ? req.id : undefined,
    ...(key ? { idempotencyKey: key } : {}),
  };
}
