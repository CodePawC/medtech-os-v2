/**
 * finance 固定资产 API 路由（薄入口）：列表 / 详情（含折旧明细）/ 新建 / 编辑。
 * 每条路由显式声明 config.permission 与 zod schema。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  assetDetailResponseSchema,
  assetIdParamSchema,
  assetListResponseSchema,
  assetResponseSchema,
  createAssetBodySchema,
  emptyQuerySchema,
  listAssetsQuerySchema,
  updateAssetBodySchema,
} from './schema.js';
import { errorResponses } from './schema-common.js';
import { reqMeta, type FinanceRouteDeps } from './routes-kit.js';

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['finance'];

export async function registerAssetRoutes(app: AppServer, deps: FinanceRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.financeService;

  typed.get(
    `${API_PREFIX}/finance/fixed-assets`,
    {
      config: { permission: PERMISSIONS.FINANCE_READ },
      schema: {
        tags: TAGS,
        summary: '固定资产卡片列表（q 搜索 + 分类/状态筛选 + 服务端分页；含累计折旧/净值）',
        querystring: listAssetsQuerySchema,
        response: { 200: assetListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listAssets(requirePrincipal(req), q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/finance/fixed-assets`,
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建固定资产卡片（card_no 唯一；净值=原值；version=1；同事务审计/outbox）',
        body: createAssetBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: assetResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createAsset(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/finance/fixed-assets/:id`,
    {
      config: { permission: PERMISSIONS.FINANCE_READ },
      schema: {
        tags: TAGS,
        summary: '固定资产详情（含折旧计提明细列表）',
        params: assetIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: assetDetailResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const detail = await svc.getAssetDetail(requirePrincipal(req), req.params.id);
      return ok(detail);
    },
  );

  typed.put(
    `${API_PREFIX}/finance/fixed-assets/:id`,
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: {
        tags: TAGS,
        summary: '编辑固定资产卡片（净值=原值-累计折旧且不得为负；已处置 422 只读；expectedVersion 乐观锁）',
        params: assetIdParamSchema,
        body: updateAssetBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: assetResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.updateAsset(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
