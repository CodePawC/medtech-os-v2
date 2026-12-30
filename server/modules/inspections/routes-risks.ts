/**
 * inspections 模块 HTTP API 路由（风险待办）：/api/v2/inspection-risks*。
 * 每条路由显式声明 config.permission（硬规则 4）与 zod schema。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  createRiskBodySchema,
  errorResponses,
  listRisksQuerySchema,
  rectifyRiskBodySchema,
  riskActionBodySchema,
  riskIdParamSchema,
  riskListResponseSchema,
  riskLogListResponseSchema,
  riskResponseSchema,
} from './schema.js';
import type { InspectionsService } from './service.js';
import { EMPTY_QUERY, reqMeta } from './route-kit.js';

const RISK_TAGS = ['inspection-risks'];

export async function registerInspectionRiskRoutes(app: AppServer, svc: InspectionsService): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const TAGS = RISK_TAGS;

  // ---------- 风险待办 ----------
  typed.get(
    `${API_PREFIX}/inspection-risks`,
    {
      config: { permission: PERMISSIONS.INSPECTION_READ },
      schema: {
        tags: TAGS,
        summary: '风险待办列表（q 搜索 + 状态/等级/设备/处理人/超期筛选 + 服务端分页）',
        querystring: listRisksQuerySchema,
        response: { 200: riskListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listRisks(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/inspection-risks`,
    {
      config: { permission: PERMISSIONS.INSPECTION_WRITE },
      schema: {
        tags: TAGS,
        summary: '登记风险待办（status=open；version=1；同事务写入流转日志/审计/outbox）',
        body: createRiskBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: riskResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createRisk(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/inspection-risks/:id`,
    {
      config: { permission: PERMISSIONS.INSPECTION_READ },
      schema: {
        tags: TAGS,
        summary: '风险待办详情（含超期标记 overdue）',
        params: riskIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: riskResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.getRisk(req.params.id);
      return ok({ item });
    },
  );

  typed.get(
    `${API_PREFIX}/inspection-risks/:id/logs`,
    {
      config: { permission: PERMISSIONS.INSPECTION_READ },
      schema: {
        tags: TAGS,
        summary: '风险待办流转日志（按时间正序）',
        params: riskIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: riskLogListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const items = await svc.riskLogs(req.params.id);
      return ok({ items });
    },
  );

  typed.post(
    `${API_PREFIX}/inspection-risks/:id/start`,
    {
      config: { permission: PERMISSIONS.INSPECTION_WRITE },
      schema: {
        tags: TAGS,
        summary: '开始处理风险待办（open → processing；expectedVersion 乐观锁）',
        params: riskIdParamSchema,
        body: riskActionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: riskResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.startRisk(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/inspection-risks/:id/rectify`,
    {
      config: { permission: PERMISSIONS.INSPECTION_WRITE },
      schema: {
        tags: TAGS,
        summary: '登记整改（open/processing → rectified；expectedVersion 乐观锁）',
        params: riskIdParamSchema,
        body: rectifyRiskBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: riskResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.rectifyRisk(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/inspection-risks/:id/verify`,
    {
      config: { permission: PERMISSIONS.INSPECTION_VERIFY },
      schema: {
        tags: TAGS,
        summary: '验证风险待办（rectified → verified；仅 inspection:verify，默认仅 admin）',
        params: riskIdParamSchema,
        body: riskActionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: riskResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.verifyRisk(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/inspection-risks/:id/close`,
    {
      config: { permission: PERMISSIONS.INSPECTION_VERIFY },
      schema: {
        tags: TAGS,
        summary: '关闭风险待办（verified → closed；仅 inspection:verify，默认仅 admin）',
        params: riskIdParamSchema,
        body: riskActionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: riskResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.closeRisk(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
