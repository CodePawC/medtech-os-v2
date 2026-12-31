/**
 * LiveKit Webhook 入口（服务端调用，无 Origin；声明 public + csrf:false，由签名验签保护）：
 * POST /api/v2/negotiations/livekit/webhook
 * - Content-Type application/webhook+json（原始体用于验签；registerNegotiationModule 注册 raw parser）；
 * - 验签失败 401；未配置 LiveKit 503 LIVEKIT_NOT_CONFIGURED；
 * - 仅回写参会/录制状态（participant_joined/left、egress_started/updated/ended），不改变议价业务状态机。
 */
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS, PUBLIC_PERMISSION } from '../../shared/rbac.js';
import { fail } from '../../shared/response.js';
import { ERROR_CODES, AppError } from '../../shared/errors.js';
import { HTTP_STATUS, API_PREFIX } from '../../config/constants.js';
import { getLiveKitAdapter } from '../../adapters/index.js';
import * as repo from './repository.js';
import { z } from 'zod';

const webhookBodySchema = z.object({ event: z.string(), room: z.object({ name: z.string() }).optional(), participant: z.object({ identity: z.string() }).optional(), egressInfo: z.object({ egressId: z.string(), status: z.string().optional() }).optional() }).passthrough();

export interface NegotiationWebhookDeps {
  readonly pool?: import('pg').Pool;
}

export async function registerNegotiationWebhook(app: AppServer, deps: NegotiationWebhookDeps): Promise<void> {
  // 原始体解析：LiveKit Webhook 的 Content-Type 为 application/webhook+json，验签需原始字节
  app.addContentTypeParser('application/webhook+json', { parseAs: 'string' }, (_req, body, done) => {
    done(null, typeof body === 'string' ? body : String(body));
  });

  app.post(
    `${API_PREFIX}/negotiations/livekit/webhook`,
    {
      config: { permission: PUBLIC_PERMISSION, csrf: false },
      schema: {
        tags: ['negotiations'],
        summary: 'LiveKit Webhook（签名验签；仅回写参会/录制状态，不改业务状态机）',
        querystring: z.object({}).strict(),
        response: { 200: z.object({ success: z.literal(true), data: z.object({ received: z.boolean() }) }), 401: z.any(), 503: z.any() },
      },
    } as never,
    async (req, reply) => {
      const adapter = getLiveKitAdapter();
      if (!adapter.configured) {
        return reply.status(HTTP_STATUS.serviceUnavailable).send(fail({ code: ERROR_CODES.LIVEKIT_NOT_CONFIGURED, message: 'LiveKit 未配置' }));
      }
      const rawBody = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
      const auth = String((req.headers as Record<string, unknown>)['authorization'] ?? '');
      if (!adapter.verifyWebhook(rawBody, auth)) {
        return reply.status(HTTP_STATUS.unauthorized).send(fail({ code: ERROR_CODES.AUTH_SESSION_INVALID, message: 'Webhook 签名校验失败' }));
      }
      let payload: z.infer<typeof webhookBodySchema>;
      try {
        payload = webhookBodySchema.parse(JSON.parse(rawBody));
      } catch {
        return reply.status(400).send(fail({ code: ERROR_CODES.VALIDATION_ERROR, message: 'Webhook 载荷无效' }));
      }
      try {
        const pool = deps.pool;
        if (!pool) throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, HTTP_STATUS.serviceUnavailable, '数据库未就绪');
        const room = payload.room?.name;
        const event = payload.event;
        if (event === 'participant_joined' || event === 'participant_left') {
          const identity = payload.participant?.identity;
          if (room && identity) {
            const p = await repo.findParticipant(pool, room, identity);
            if (p) {
              const nextStatus = event === 'participant_left' ? 'left' : p.status === 'admitted' ? 'admitted' : 'checked_in';
              await pool.query(
                `UPDATE negotiation_participants
                    SET status = $3,
                        admitted_at = CASE WHEN $3 = 'admitted' THEN COALESCE(admitted_at, now()) ELSE admitted_at END,
                        updated_at = now(),
                        version = version + 1
                  WHERE id = $1 AND version = $2`,
                [p.id, p.version, nextStatus],
              );
            }
          }
        } else if (event === 'egress_started' || event === 'egress_updated' || event === 'egress_ended') {
          const info = payload.egressInfo;
          if (info?.egressId) {
            const status = event === 'egress_ended' ? 'stopped' : event === 'egress_started' ? 'active' : (info.status === 'EGRESS_ACTIVE' ? 'active' : info.status === 'EGRESS_FAILED' ? 'failed' : 'pending');
            const client = await pool.connect();
            try {
              await repo.updateRecordingByEgressId(client, info.egressId, { status, endedAt: event === 'egress_ended' ? new Date().toISOString() : undefined });
            } finally {
              client.release();
            }
          }
        }
      } catch {
        // Webhook 处理失败不影响业务状态机；返回 200 由 LiveKit 重试
      }
      return ok({ received: true });
    },
  );
}

export { PERMISSIONS };
