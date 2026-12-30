/**
 * incentive 兑换商品 API 路由（薄入口）：列表 / 详情 / 新建 / 编辑 / 上下架。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  createRewardBodySchema,
  emptyQuerySchema,
  listRewardsQuerySchema,
  rewardIdParamSchema,
  rewardListResponseSchema,
  rewardResponseSchema,
  toggleRewardBodySchema,
  updateRewardBodySchema,
} from './schema.js';
import { errorResponses } from './schema-common.js';
import { reqMeta, type IncentiveRouteDeps } from './routes-kit.js';

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['incentive'];

export async function registerRewardRoutes(app: AppServer, deps: IncentiveRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.incentiveService;

  typed.get(
    `${API_PREFIX}/repair-incentive/rewards`,
    {
      config: { permission: PERMISSIONS.INCENTIVE_READ },
      schema: {
        tags: TAGS,
        summary: '兑换商品列表（q 搜索 + 分类/上架筛选 + 服务端分页；含所需积分/库存/已兑换数）',
        querystring: listRewardsQuerySchema,
        response: { 200: rewardListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listRewards(requirePrincipal(req), q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/repair-incentive/rewards`,
    {
      config: { permission: PERMISSIONS.INCENTIVE_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建兑换商品（编号唯一；所需积分为正整数；库存为非负整数；version=1）',
        body: createRewardBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: rewardResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createReward(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/repair-incentive/rewards/:id`,
    {
      config: { permission: PERMISSIONS.INCENTIVE_READ },
      schema: {
        tags: TAGS,
        summary: '兑换商品详情',
        params: rewardIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: rewardResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.getReward(requirePrincipal(req), req.params.id);
      return ok({ item });
    },
  );

  typed.put(
    `${API_PREFIX}/repair-incentive/rewards/:id`,
    {
      config: { permission: PERMISSIONS.INCENTIVE_WRITE },
      schema: {
        tags: TAGS,
        summary: '编辑兑换商品（expectedVersion 乐观锁；编号唯一）',
        params: rewardIdParamSchema,
        body: updateRewardBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: rewardResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.updateReward(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/repair-incentive/rewards/:id/toggle`,
    {
      config: { permission: PERMISSIONS.INCENTIVE_WRITE },
      schema: {
        tags: TAGS,
        summary: '上架/下架兑换商品（expectedVersion 乐观锁；下架后不可兑换）',
        params: rewardIdParamSchema,
        body: toggleRewardBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: rewardResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.toggleReward(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
