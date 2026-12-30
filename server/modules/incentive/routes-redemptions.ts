/**
 * incentive 兑换申请 API 路由（薄入口）：列表 / 详情 / 提交兑换 / 审核动作（approve/reject/issue/verify/cancel）。
 * 提交兑换：reward 行锁防超兑 + 账户行锁扣分 + 库存扣减 + redeem 流水同事务；
 * 审核动作：incentive:manage 专属（admin）；驳回/取消同事务退分退库存。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  createRedemptionBodySchema,
  emptyQuerySchema,
  listRedemptionsQuerySchema,
  redemptionActionBodySchema,
  redemptionIdParamSchema,
  redemptionListResponseSchema,
  redemptionResponseSchema,
} from './schema.js';
import { errorResponses } from './schema-common.js';
import { reqMeta, type IncentiveRouteDeps } from './routes-kit.js';

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['incentive'];

export async function registerRedemptionRoutes(app: AppServer, deps: IncentiveRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.incentiveService;

  typed.get(
    `${API_PREFIX}/repair-incentive/redemptions`,
    {
      config: { permission: PERMISSIONS.INCENTIVE_READ },
      schema: {
        tags: TAGS,
        summary: '兑换申请列表（q 搜索 + 状态/商品筛选 + mine=true 仅本人 + 服务端分页）',
        querystring: listRedemptionsQuerySchema,
        response: { 200: redemptionListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listRedemptions(requirePrincipal(req), q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/repair-incentive/redemptions`,
    {
      config: { permission: PERMISSIONS.INCENTIVE_REDEEM },
      schema: {
        tags: TAGS,
        summary: '提交兑换申请（商品行锁防超兑 + 积分账户行锁扣分 + 库存扣减 + 流水；幂等键防重复提交）',
        body: createRedemptionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: redemptionResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createRedemption(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/repair-incentive/redemptions/:id`,
    {
      config: { permission: PERMISSIONS.INCENTIVE_READ },
      schema: {
        tags: TAGS,
        summary: '兑换申请详情',
        params: redemptionIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: redemptionResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.getRedemption(requirePrincipal(req), req.params.id);
      return ok({ item });
    },
  );

  typed.post(
    `${API_PREFIX}/repair-incentive/redemptions/:id/action`,
    {
      config: { permission: PERMISSIONS.INCENTIVE_MANAGE },
      schema: {
        tags: TAGS,
        summary: '兑换审核动作（approve/reject/issue/verify/cancel；expectedVersion 乐观锁；驳回/取消退分退库存）',
        params: redemptionIdParamSchema,
        body: redemptionActionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: redemptionResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.redemptionAction(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
