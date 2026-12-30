/**
 * lifecycle HTTP API 路由（报废）：/api/v2/lifecycle/scrap*。
 * 状态机 draft → pending → approved/rejected；approved → disposed（处置同事务生成报废处置单 + outbox）。
 */
import { z } from 'zod';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  createScrapBodySchema,
  errorResponses,
  listScrapQuerySchema,
  scrapDecisionBodySchema,
  scrapDisposeBodySchema,
  scrapListResponseSchema,
  scrapResponseSchema,
  scrapSubmitBodySchema,
  srIdSchema,
  updateScrapBodySchema,
} from './schema.js';
import type { LifecycleService } from './service.js';
import { EMPTY_QUERY, LIFECYCLE_TAGS, reqMeta } from './route-kit.js';

const srParams = z.object({ id: srIdSchema });

export async function registerLifecycleScrapRoutes(app: AppServer, svc: LifecycleService): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const TAGS = LIFECYCLE_TAGS;
  const base = `${API_PREFIX}/lifecycle/scrap`;

  typed.get(
    base,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_READ },
      schema: {
        tags: TAGS,
        summary: '报废申请列表（q 搜索 + 状态/设备筛选 + 服务端分页）',
        querystring: listScrapQuerySchema,
        response: { 200: scrapListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listScrap(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    base,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建报废申请（status=draft；version=1；同事务审计/outbox）',
        body: createScrapBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: scrapResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createScrap(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${base}/:id`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_READ },
      schema: {
        tags: TAGS,
        summary: '报废申请详情（含报废处置单 disposal）',
        params: srParams,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: scrapResponseSchema, ...errorResponses },
      },
    },
    async (req) => ok({ item: await svc.getScrap(req.params.id) }),
  );

  typed.put(
    `${base}/:id`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '编辑报废申请（仅 draft；expectedVersion 乐观锁）',
        params: srParams,
        body: updateScrapBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: scrapResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.updateScrap(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${base}/:id/submit`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '提交报废审批（draft → pending；可关联 0006 审批单号；expectedVersion 乐观锁）',
        params: srParams,
        body: scrapSubmitBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: scrapResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.submitScrap(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${base}/:id/approve`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '报废审批通过（pending → approved；expectedVersion 乐观锁）',
        params: srParams,
        body: scrapDecisionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: scrapResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.decideScrap(requirePrincipal(req), req.params.id, 'approved', req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${base}/:id/reject`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '报废审批驳回（pending → rejected；expectedVersion 乐观锁）',
        params: srParams,
        body: scrapDecisionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: scrapResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.decideScrap(requirePrincipal(req), req.params.id, 'rejected', req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${base}/:id/dispose`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '登记报废处置（approved → disposed；同事务生成 SD- 处置单 + 审计/outbox；expectedVersion 乐观锁）',
        params: srParams,
        body: scrapDisposeBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: scrapResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.disposeScrap(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
