/**
 * negotiation 模块 HTTP API 路由（薄入口：校验 → service → 统一响应包；不写 SQL、不写规则）：
 * - GET  /api/v2/negotiations                    列表（q / status + 分页）
 * - POST /api/v2/negotiations                    创建（draft；version=1；同事务审计/outbox）
 * - GET  /api/v2/negotiations/:id                详情（供应商按身份隔离裁剪）
 * - PUT  /api/v2/negotiations/:id                编辑（仅 draft；expectedVersion 乐观锁）
 * - POST /api/v2/negotiations/:id/register       报名签到
 * - POST /api/v2/negotiations/:id/admit          准入（主持）
 * - POST /api/v2/negotiations/:id/mute           静音/解除静音（主持）
 * - POST /api/v2/negotiations/:id/open-round     开启轮次（主持）
 * - POST /api/v2/negotiations/:id/close-round    关闭轮次（主持）
 * - POST /api/v2/negotiations/:id/pause          暂停（主持）
 * - POST /api/v2/negotiations/:id/resume         恢复（主持）
 * - POST /api/v2/negotiations/:id/quote          提交报价（供应商；同轮同供应商唯一）
 * - POST /api/v2/negotiations/:id/quote-return   退回报价（主持）
 * - POST /api/v2/negotiations/:id/signoff        会签（signoff 状态）
 * - POST /api/v2/negotiations/:id/end            结束进入会签（主持）
 * - POST /api/v2/negotiations/:id/archive        归档（归档后只读）
 * - POST /api/v2/negotiations/:id/livekit-token  音视频 token（未配置 503 LIVEKIT_NOT_CONFIGURED）
 * - POST /api/v2/negotiations/:id/recording-start 开始 Egress 录制（未启用 503 RECORDING_UNAVAILABLE）
 * - POST /api/v2/negotiations/:id/recording-stop  停止录制
 * 每条路由显式声明 config.permission（硬规则 4）与 zod schema。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  actionBodySchema,
  admitBodySchema,
  createNegotiationBodySchema,
  emptyQuerySchema,
  errorResponses,
  listNegotiationsQuerySchema,
  livekitTokenBodySchema,
  livekitTokenResponseSchema,
  muteBodySchema,
  negotiationDetailResponseSchema,
  negotiationIdParamSchema,
  negotiationListResponseSchema,
  negotiationResponseSchema,
  recordingResponseSchema,
  registerBodySchema,
  updateNegotiationBodySchema,
} from './schema.js';
import type { NegotiationService } from './service.js';
import { registerNegotiationActionRoutes, reqMeta } from './routes-actions.js';
export interface NegotiationRouteDeps {
  readonly negotiationService: NegotiationService;
}
const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['negotiations'];
export async function registerNegotiationRoutes(app: AppServer, deps: NegotiationRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.negotiationService;
  typed.get(
    `${API_PREFIX}/negotiations`,
    {
      config: { permission: PERMISSIONS.NEGOTIATION_READ },
      schema: {
        tags: TAGS,
        summary: '阳光议价列表（q 搜索 + 状态筛选 + 服务端分页）',
        querystring: listNegotiationsQuerySchema,
        response: { 200: negotiationListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.list(requirePrincipal(req), q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );
  typed.post(
    `${API_PREFIX}/negotiations`,
    {
      config: { permission: PERMISSIONS.NEGOTIATION_CREATE },
      schema: {
        tags: TAGS,
        summary: '创建阳光议价会话（draft；version=1；同事务审计/outbox）',
        body: createNegotiationBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: negotiationResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.create(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
  typed.get(
    `${API_PREFIX}/negotiations/:id`,
    {
      config: { permission: PERMISSIONS.NEGOTIATION_READ },
      schema: {
        tags: TAGS,
        summary: '议价详情（供应商按身份隔离：仅自己报价与公开日志）',
        params: negotiationIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: negotiationDetailResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      return ok(await svc.detail(requirePrincipal(req), req.params.id));
    },
  );
  typed.put(
    `${API_PREFIX}/negotiations/:id`,
    {
      config: { permission: PERMISSIONS.NEGOTIATION_CREATE },
      schema: {
        tags: TAGS,
        summary: '编辑议价会话（仅 draft；expectedVersion 乐观锁）',
        params: negotiationIdParamSchema,
        body: updateNegotiationBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: negotiationResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.update(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
  typed.post(
    `${API_PREFIX}/negotiations/:id/register`,
    {
      config: { permission: PERMISSIONS.NEGOTIATION_READ },
      schema: {
        tags: TAGS,
        summary: '报名签到（participant waiting；幂等）',
        params: negotiationIdParamSchema,
        body: registerBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: negotiationResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.register(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
  typed.post(
    `${API_PREFIX}/negotiations/:id/admit`,
    {
      config: { permission: PERMISSIONS.NEGOTIATION_HOST },
      schema: {
        tags: TAGS,
        summary: '准入参会者（主持控制；expectedVersion 乐观锁）',
        params: negotiationIdParamSchema,
        body: admitBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: negotiationResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.admit(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
  typed.post(
    `${API_PREFIX}/negotiations/:id/mute`,
    {
      config: { permission: PERMISSIONS.NEGOTIATION_HOST },
      schema: {
        tags: TAGS,
        summary: '静音/解除静音（主持控制）',
        params: negotiationIdParamSchema,
        body: muteBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: negotiationResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.mute(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
  typed.post(
    `${API_PREFIX}/negotiations/:id/open-round`,
    {
      config: { permission: PERMISSIONS.NEGOTIATION_HOST },
      schema: {
        tags: TAGS,
        summary: '开启议价轮次（主持控制；draft/open 且无开放轮次）',
        params: negotiationIdParamSchema,
        body: actionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: negotiationResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.openRound(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
  typed.post(
    `${API_PREFIX}/negotiations/:id/close-round`,
    {
      config: { permission: PERMISSIONS.NEGOTIATION_HOST },
      schema: {
        tags: TAGS,
        summary: '关闭议价轮次（主持控制；open 且轮次开放）',
        params: negotiationIdParamSchema,
        body: actionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: negotiationResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.closeRound(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
  typed.post(
    `${API_PREFIX}/negotiations/:id/pause`,
    {
      config: { permission: PERMISSIONS.NEGOTIATION_HOST },
      schema: {
        tags: TAGS,
        summary: '暂停议价（主持控制；仅 open）',
        params: negotiationIdParamSchema,
        body: actionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: negotiationResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.pause(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
  typed.post(
    `${API_PREFIX}/negotiations/:id/resume`,
    {
      config: { permission: PERMISSIONS.NEGOTIATION_HOST },
      schema: {
        tags: TAGS,
        summary: '恢复议价（主持控制；仅 paused）',
        params: negotiationIdParamSchema,
        body: actionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: negotiationResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.resume(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
  await registerNegotiationActionRoutes(app, svc);
}
