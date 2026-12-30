/**
 * negotiation API 路由（动作子集：报价/退回/会签/结束/归档/LiveKit token/录制）。
 * 由 routes.ts 的 registerNegotiationRoutes 调用；拆分保持单文件 ≤400 行门禁。
 */
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import { z } from 'zod';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  actionBodySchema,
  emptyQuerySchema,
  errorResponses,
  livekitTokenBodySchema,
  livekitTokenResponseSchema,
  negotiationIdParamSchema,
  negotiationResponseSchema,
  quoteResponseSchema,
  quoteReturnBodySchema,
  quoteSubmitBodySchema,
  recordingStartBodySchema,
  recordingStopBodySchema,
  signoffBodySchema,
} from './schema.js';
import type { NegotiationService, RequestCtx } from './service.js';

export interface RouteMetaReq {
  readonly ip?: string;
  readonly headers: Record<string, unknown>;
  readonly id: string;
}

export function reqMeta(req: RouteMetaReq): RequestCtx {
  const idem = req.headers['idempotency-key'];
  return {
    ip: req.ip,
    requestId: req.id,
    idempotencyKey: typeof idem === 'string' && idem.trim() ? idem.trim().slice(0, 128) : undefined,
    actorUserId: '',
    actorName: '',
    actorRole: '',
    actorPermissions: [],
  };
}

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['negotiations'];
const okEnvelope0 = z.object({ success: z.literal(true), data: z.object({ recordingId: z.string() }) });

export async function registerNegotiationActionRoutes(app: FastifyInstance, svc: NegotiationService): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  typed.post(
    `${API_PREFIX}/negotiations/:id/quote`,
    {
      config: { permission: PERMISSIONS.NEGOTIATION_QUOTE },
      schema: {
        tags: TAGS,
        summary: '提交供应商正式报价（仅 open 且轮次开放；同轮同供应商仅一条 submitted）',
        params: negotiationIdParamSchema,
        body: quoteSubmitBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: quoteResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.quoteSubmit(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.quote });
    },
  );
  typed.post(
    `${API_PREFIX}/negotiations/:id/quote-return`,
    {
      config: { permission: PERMISSIONS.NEGOTIATION_HOST },
      schema: {
        tags: TAGS,
        summary: '退回报价（主持控制；仅 open 且已提交报价）',
        params: negotiationIdParamSchema,
        body: quoteReturnBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: negotiationResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.quoteReturn(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
  typed.post(
    `${API_PREFIX}/negotiations/:id/signoff`,
    {
      config: { permission: PERMISSIONS.NEGOTIATION_SIGNOFF },
      schema: {
        tags: TAGS,
        summary: '提交会签意见（仅 signoff 状态；每人一条，重复提交更新）',
        params: negotiationIdParamSchema,
        body: signoffBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: negotiationResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.signoff(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
  typed.post(
    `${API_PREFIX}/negotiations/:id/end`,
    {
      config: { permission: PERMISSIONS.NEGOTIATION_HOST },
      schema: {
        tags: TAGS,
        summary: '结束议价进入会签（主持控制；自动关闭开放轮次）',
        params: negotiationIdParamSchema,
        body: actionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: negotiationResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.end(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
  typed.post(
    `${API_PREFIX}/negotiations/:id/archive`,
    {
      config: { permission: PERMISSIONS.NEGOTIATION_ARCHIVE },
      schema: {
        tags: TAGS,
        summary: '归档议价（仅 signoff；归档后只读 409 ARCHIVED_READONLY）',
        params: negotiationIdParamSchema,
        body: actionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: negotiationResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.archive(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
  typed.post(
    `${API_PREFIX}/negotiations/:id/livekit-token`,
    {
      config: { permission: PERMISSIONS.NEGOTIATION_READ },
      schema: {
        tags: TAGS,
        summary: '获取 LiveKit 音视频 token（未配置 503 LIVEKIT_NOT_CONFIGURED，降级仅信令议价）',
        params: negotiationIdParamSchema,
        body: livekitTokenBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: livekitTokenResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const out = await svc.livekitToken(requirePrincipal(req), req.params.id);
      return ok(out);
    },
  );
  typed.post(
    `${API_PREFIX}/negotiations/:id/recording-start`,
    {
      config: { permission: PERMISSIONS.NEGOTIATION_HOST },
      schema: {
        tags: TAGS,
        summary: '开始服务端 Egress 录制（未启用 503 RECORDING_UNAVAILABLE）',
        params: negotiationIdParamSchema,
        body: recordingStartBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: okEnvelope0, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.recordingStart(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ recordingId: out.recordingId });
    },
  );
  typed.post(
    `${API_PREFIX}/negotiations/:id/recording-stop`,
    {
      config: { permission: PERMISSIONS.NEGOTIATION_HOST },
      schema: {
        tags: TAGS,
        summary: '停止服务端 Egress 录制',
        params: negotiationIdParamSchema,
        body: recordingStopBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: negotiationResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.recordingStop(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}

