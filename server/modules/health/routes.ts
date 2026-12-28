import { z } from 'zod';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { HEALTH_PATH } from '../../config/constants.js';
import { ok, fail, type SuccessEnvelope, type FailureEnvelope } from '../../shared/response.js';
import { ERROR_CODES } from '../../shared/errors.js';
import { PUBLIC_PERMISSION } from '../../shared/rbac.js';

const healthResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({ status: z.literal('ok'), db: z.literal('ok') }),
});
const errorResponseSchema = z.object({
  success: z.literal(false),
  error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }),
});

export interface HealthRouteDeps {
  readonly dbProbe: () => Promise<void>;
}

/**
 * GET /api/health：返回 { success: true, data: { status: 'ok', db: 'ok' } }，含 DB SELECT 1。
 * DB 不可用时返回 503 + 统一失败包（不泄露连接串）。
 */
export async function registerHealthRoutes(app: AppServer, deps: HealthRouteDeps): Promise<void> {
  app.withTypeProvider<ZodTypeProvider>().get(
    HEALTH_PATH,
    {
      schema: {
        tags: ['system'],
        summary: '健康检查（含数据库 SELECT 1）',
        response: { 200: healthResponseSchema, 503: errorResponseSchema },
      },
      config: { permission: PUBLIC_PERMISSION, rateLimit: { max: 120, timeWindow: '1 minute' } },
    },
    async (_req, reply): Promise<SuccessEnvelope<{ status: 'ok'; db: 'ok' }> | FailureEnvelope> => {
      try {
        await deps.dbProbe();
      } catch (err) {
        app.log.error({ code: (err as { code?: string }).code }, 'health db probe failed');
        return reply.status(503).send(fail({ code: ERROR_CODES.DB_UNAVAILABLE, message: '数据库不可用' }));
      }
      return ok({ status: 'ok' as const, db: 'ok' as const });
    },
  );
}
