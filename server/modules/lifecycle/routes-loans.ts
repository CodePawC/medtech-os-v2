/**
 * lifecycle HTTP API 路由（借用/应急调配）：/api/v2/lifecycle/loans*。
 * 状态机 pending → approved/cancelled；approved → loaned/cancelled；loaned/overdue → returned；延期 → overdue。
 */
import { z } from 'zod';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  actionBodySchema,
  createLoanBodySchema,
  errorResponses,
  listLoansQuerySchema,
  lnIdSchema,
  loanExtendBodySchema,
  loanListResponseSchema,
  loanLoanBodySchema,
  loanResponseSchema,
  loanReturnBodySchema,
  loanEventListResponseSchema,
} from './schema.js';
import type { LifecycleService } from './service.js';
import { EMPTY_QUERY, LIFECYCLE_TAGS, reqMeta } from './route-kit.js';

const lnParams = z.object({ id: lnIdSchema });

export async function registerLifecycleLoanRoutes(app: AppServer, svc: LifecycleService): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const TAGS = LIFECYCLE_TAGS;
  const base = `${API_PREFIX}/lifecycle/loans`;

  typed.get(
    base,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_READ },
      schema: {
        tags: TAGS,
        summary: '借用/应急调配列表（q 搜索 + 状态/设备筛选 + 服务端分页）',
        querystring: listLoansQuerySchema,
        response: { 200: loanListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listLoans(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    base,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建借用/调配单（status=pending；version=1；同事务审计/outbox）',
        body: createLoanBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: loanResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createLoan(requirePrincipal(req), req.body, reqMeta(req));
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
        summary: '借用/调配单详情（含逾期标记 overdue）',
        params: lnParams,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: loanResponseSchema, ...errorResponses },
      },
    },
    async (req) => ok({ item: await svc.getLoan(req.params.id) }),
  );

  typed.get(
    `${base}/:id/events`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_READ },
      schema: {
        tags: TAGS,
        summary: '借用/调配单流转日志（按时间正序）',
        params: lnParams,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: loanEventListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      await svc.getLoan(req.params.id);
      return ok({ items: await svc.loanEvents(req.params.id) });
    },
  );

  typed.post(
    `${base}/:id/approve`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '批准借用（pending → approved；expectedVersion 乐观锁）',
        params: lnParams,
        body: actionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: loanResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.loanAction(requirePrincipal(req), req.params.id, 'approve', req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${base}/:id/cancel`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '取消借用（pending/approved → cancelled；expectedVersion 乐观锁）',
        params: lnParams,
        body: actionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: loanResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.loanAction(requirePrincipal(req), req.params.id, 'cancel', req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${base}/:id/loan`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '确认借出（approved → loaned；expectedVersion 乐观锁）',
        params: lnParams,
        body: loanLoanBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: loanResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.loanOut(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${base}/:id/return`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '归还入库（loaned/overdue → returned；expectedVersion 乐观锁）',
        params: lnParams,
        body: loanReturnBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: loanResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.returnLoan(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${base}/:id/extend`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '借用延期（approved/loaned/overdue → overdue；可关联 0006 延期审批单；expectedVersion 乐观锁）',
        params: lnParams,
        body: loanExtendBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: loanResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.extendLoan(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
