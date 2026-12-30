/**
 * finance 折旧 API 路由（薄入口）：计提明细列表 / 详情 / 月度计提（accrue）。
 * 每条路由显式声明 config.permission 与 zod schema。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  accrueDepreciationBodySchema,
  depreciationIdParamSchema,
  depreciationListResponseSchema,
  depreciationResponseSchema,
  emptyQuerySchema,
  listDepreciationQuerySchema,
} from './schema.js';
import { errorResponses } from './schema-common.js';
import { reqMeta, type FinanceRouteDeps } from './routes-kit.js';

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['finance'];

export async function registerDepreciationRoutes(app: AppServer, deps: FinanceRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.financeService;

  typed.get(
    `${API_PREFIX}/finance/depreciation`,
    {
      config: { permission: PERMISSIONS.FINANCE_READ },
      schema: {
        tags: TAGS,
        summary: '折旧计提明细列表（资产/期间筛选 + 服务端分页；含累计折旧/净值）',
        querystring: listDepreciationQuerySchema,
        response: { 200: depreciationListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listDepreciation(requirePrincipal(req), q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/finance/depreciation`,
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: {
        tags: TAGS,
        summary: '月度折旧计提（同资产同期间唯一；年限平均法/双倍余额递减法；同步更新资产累计折旧/净值；同事务审计/outbox）',
        body: accrueDepreciationBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: depreciationResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.accrueDepreciation(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/finance/depreciation/:id`,
    {
      config: { permission: PERMISSIONS.FINANCE_READ },
      schema: {
        tags: TAGS,
        summary: '折旧计提明细详情',
        params: depreciationIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: depreciationResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.getDepreciation(requirePrincipal(req), req.params.id);
      return ok({ item });
    },
  );
}
