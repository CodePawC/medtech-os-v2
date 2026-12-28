import { z } from 'zod';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import type { AppEnv } from '../../config/env.js';
import type { EventBus } from '../../kernel/event-bus.js';
import { SSE_PATH } from '../../config/constants.js';
import { ERROR_CODES } from '../../shared/errors.js';
import { fail } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';

const eventsQuerySchema = z.object({}).strict();

export interface EventsRouteDeps {
  readonly eventBus: EventBus;
  readonly env: AppEnv;
  /** S2 真实会话鉴权：全局 auth 守卫已按 config.permission 校验会话 + 权限点，此处保留可选注入供单测。 */
  readonly authenticate?: (cookieHeader: string | undefined) => boolean | Promise<boolean>;
}

/**
 * GET /api/v2/events：SSE 事件流（text/event-stream）。
 * - S2：config.permission = events:read，由全局守卫实时校验 auth_sessions（匿名 401 AUTH_SESSION_INVALID；缺权限 403）。
 * - 心跳 15s（SSE_HEARTBEAT_MS）；支持 Last-Event-ID 重连补发。
 * - 事件载荷仅 {entity,id,version,type}（由 EventBus.sanitizeEvent 保证）。
 * - 多实例 PG LISTEN/NOTIFY 接口预留（EventBus.pgListener）。
 */
export async function registerEventsRoutes(app: AppServer, deps: EventsRouteDeps): Promise<void> {
  const extraAuth = deps.authenticate;

  app.withTypeProvider<ZodTypeProvider>().get(
    SSE_PATH,
    {
      config: { permission: PERMISSIONS.EVENTS_READ },
      schema: {
        tags: ['events'],
        summary: 'SSE 事件流（会话 + events:read 权限，心跳 15s）',
        querystring: eventsQuerySchema,
      },
    },
    async (req, reply) => {
      if (extraAuth && !(await extraAuth(req.headers.cookie))) {
        return reply.status(401).send(fail({ code: ERROR_CODES.UNAUTHORIZED, message: '未登录或会话已失效' }));
      }
      const lastEventIdHeader = req.headers['last-event-id'];
      const lastEventIdRaw = Array.isArray(lastEventIdHeader) ? lastEventIdHeader[0] : lastEventIdHeader;
      const lastEventId = lastEventIdRaw ? Number.parseInt(lastEventIdRaw, 10) : Number.NaN;

      reply.hijack();
      const res = reply.raw;
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(': connected\n\n');

      const writeEvent = (event: { entity: string; id: string; version: number; type: string }, eventId: number): void => {
        res.write(`id: ${eventId}\nevent: domain\ndata: ${JSON.stringify(event)}\n\n`);
      };
      if (Number.isFinite(lastEventId)) {
        for (const item of deps.eventBus.replaySince(lastEventId)) writeEvent(item.event, item.eventId);
      }
      let closed = false;
      const state: { heartbeat?: NodeJS.Timeout; unsubscribe?: (() => void) | null } = {};
      const close = (): void => {
        if (closed) return;
        closed = true;
        if (state.heartbeat) clearInterval(state.heartbeat);
        state.unsubscribe?.();
        res.end();
      };
      state.unsubscribe = deps.eventBus.subscribe((event, eventId) => writeEvent(event, eventId), close);
      if (!state.unsubscribe) {
        res.write(`event: error\ndata: ${JSON.stringify({ code: ERROR_CODES.RATE_LIMITED, message: '事件连接数已达上限' })}\n\n`);
        res.end();
        return;
      }
      state.heartbeat = setInterval(() => {
        if (!closed) res.write(': heartbeat\n\n');
      }, deps.env.SSE_HEARTBEAT_MS);
      state.heartbeat.unref?.();
      req.raw.on('close', close);
    },
  );
}
