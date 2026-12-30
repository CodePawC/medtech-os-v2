/**
 * inspections 路由公共工具（从 routes.ts 拆出，避免 routes ↔ routes-tasks/routes-risks 循环依赖）：
 * 请求元信息提取、空查询 schema、OpenAPI 标签。
 */
import { emptyQuerySchema } from './schema.js';
import type { RequestCtx } from './types.js';

export function reqMeta(req: { ip?: string; headers: Record<string, unknown>; id: string }): RequestCtx {
  const idem = req.headers['idempotency-key'];
  return {
    ip: req.ip,
    requestId: req.id,
    idempotencyKey: typeof idem === 'string' && idem.trim() ? idem.trim().slice(0, 128) : undefined,
  };
}

export const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
export const INSPECTION_TAGS = ['inspections'];
