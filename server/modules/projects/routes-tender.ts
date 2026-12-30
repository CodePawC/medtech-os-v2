/**
 * tenders API 路由（薄入口：校验 → service → 统一响应包；不写 SQL、不写规则）。
 * 每条路由显式声明 config.permission（硬规则 4）与 zod schema。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import { emptyQuerySchema } from './schema.js';
import { errorResponses } from './schema-common.js';
import {
  bidderParamSchema,
  bidderResponseSchema,
  createBidderBodySchema,
  createTenderBodySchema,
  listTendersQuerySchema,
  tenderActionBodySchema,
  tenderDetailResponseSchema,
  tenderIdParamSchema,
  tenderListResponseSchema,
  tenderResponseSchema,
  updateBidderBodySchema,
  updateTenderBodySchema,
} from './schema-tender.js';
import { reqMeta, type ProjectsRouteDeps } from './routes-projects.js';

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['tenders'];

export async function registerTenderRoutes(app: AppServer, deps: ProjectsRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.projectsService;

  typed.get(
    `${API_PREFIX}/tenders`,
    {
      config: { permission: PERMISSIONS.TENDER_READ },
      schema: {
        tags: TAGS,
        summary: '招标项目列表（q 搜索 + 方式/状态/关联项目筛选 + 服务端分页；含投标人数）',
        querystring: listTendersQuerySchema,
        response: { 200: tenderListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listTenders(requirePrincipal(req), q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/tenders`,
    {
      config: { permission: PERMISSIONS.TENDER_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建招标项目（status=planned；version=1；同事务审计/outbox）',
        body: createTenderBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: tenderResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createTender(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/tenders/:id`,
    {
      config: { permission: PERMISSIONS.TENDER_READ },
      schema: {
        tags: TAGS,
        summary: '招标项目详情（含投标人登记列表）',
        params: tenderIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: tenderDetailResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const detail = await svc.getTenderDetail(requirePrincipal(req), req.params.id);
      return ok(detail);
    },
  );

  typed.put(
    `${API_PREFIX}/tenders/:id`,
    {
      config: { permission: PERMISSIONS.TENDER_WRITE },
      schema: {
        tags: TAGS,
        summary: '编辑招标项目（expectedVersion 乐观锁；终态 422 只读）',
        params: tenderIdParamSchema,
        body: updateTenderBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: tenderResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.updateTender(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/tenders/:id/action`,
    {
      config: { permission: PERMISSIONS.TENDER_WRITE },
      schema: {
        tags: TAGS,
        summary: '招标流程动作（announce/open_bids/evaluate/award/fail/cancel；expectedVersion 乐观锁；定标同步投标人结果）',
        params: tenderIdParamSchema,
        body: tenderActionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: tenderResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.tenderAction(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/tenders/:id/bidders`,
    {
      config: { permission: PERMISSIONS.TENDER_WRITE },
      schema: {
        tags: TAGS,
        summary: '登记投标人（同一招标同一投标人名称唯一；同事务审计/outbox）',
        params: tenderIdParamSchema,
        body: createBidderBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: bidderResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createBidder(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.put(
    `${API_PREFIX}/tenders/:id/bidders/:bidderId`,
    {
      config: { permission: PERMISSIONS.TENDER_WRITE },
      schema: {
        tags: TAGS,
        summary: '更新投标人登记（expectedVersion 乐观锁；招标终态 422）',
        params: bidderParamSchema,
        body: updateBidderBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: bidderResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.updateBidder(requirePrincipal(req), req.params.id, req.params.bidderId, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
