/**
 * non-medical-equipment API 路由公共依赖与请求上下文构造（幂等键读取）。
 */
import type { NonMedicalEquipmentService, RequestCtx } from './service.js';

export interface NmeRouteDeps {
  readonly nonMedicalEquipmentService: NonMedicalEquipmentService;
}

export function reqMeta(req: { ip?: string; headers: Record<string, unknown>; id: string }): RequestCtx {
  const idem = req.headers['idempotency-key'];
  return {
    ip: req.ip,
    requestId: req.id,
    idempotencyKey: typeof idem === 'string' && idem.trim() ? idem.trim().slice(0, 128) : undefined,
  };
}
