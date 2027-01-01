/** fixed-assets API 路由共享辅助：reqMeta（请求上下文：IP/请求 ID/幂等键）与路由依赖接口。 */
import type { FixedAssetsService, RequestCtx } from './service.js';

export interface FixedAssetsRouteDeps {
  readonly fixedAssetsService: FixedAssetsService;
}

export function reqMeta(req: { ip?: string; headers: Record<string, unknown>; id: string }): RequestCtx {
  const idem = req.headers['idempotency-key'];
  return {
    ip: req.ip,
    requestId: req.id,
    idempotencyKey: typeof idem === 'string' && idem.trim() ? idem.trim().slice(0, 128) : undefined,
  };
}
