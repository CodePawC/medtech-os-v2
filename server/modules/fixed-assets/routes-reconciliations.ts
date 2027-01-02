/**
 * fixed-assets 对账单 API 路由（薄入口）：列表 / 新建 / 对账明细 CSV 导出 / 详情 / 计算 / 关闭 / 取消。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import { z } from 'zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  createReconciliationBodySchema,
  emptyQuerySchema,
  listReconciliationsQuerySchema,
  reconciliationActionBodySchema,
  reconciliationIdParamSchema,
  reconciliationListResponseSchema,
  reconciliationResponseSchema,
} from './schema.js';
import { errorResponses } from './schema-common.js';
import { reqMeta, type FixedAssetsRouteDeps } from './routes-kit.js';

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['fixed-assets'];

export async function registerReconciliationRoutes(app: AppServer, deps: FixedAssetsRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.fixedAssetsService;

  typed.get(
    `${API_PREFIX}/fixed-assets/reconciliations`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: {
        tags: TAGS,
        summary: '固定资产对账单列表（q 搜索 + 期间/状态筛选 + 分页）',
        querystring: listReconciliationsQuerySchema,
        response: { 200: reconciliationListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listReconciliations(requirePrincipal(req), q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/fixed-assets/reconciliations`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建固定资产对账单（draft；期间 YYYY-MM）',
        body: createReconciliationBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: reconciliationResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createReconciliation(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/fixed-assets/reconciliations/:id/export`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: {
        tags: TAGS,
        summary: '固定资产对账明细 CSV 导出（对账单信息 + 汇总 + 逐卡台账/财务口径与差异；复用 compute 口径；不存在 404）',
        params: reconciliationIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: z.string(), ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.exportReconciliationDetail(requirePrincipal(req), req.params.id);
      for (const [k, v] of Object.entries(out.headers)) reply.header(k, v);
      return reply.send(out.body);
    },
  );

  typed.get(
    `${API_PREFIX}/fixed-assets/reconciliations/:id`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: {
        tags: TAGS,
        summary: '固定资产对账单详情',
        params: reconciliationIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: reconciliationResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.getReconciliation(requirePrincipal(req), req.params.id);
      return ok({ item });
    },
  );

  typed.post(
    `${API_PREFIX}/fixed-assets/reconciliations/:id/compute`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: {
        tags: TAGS,
        summary: '计算对账结果（仅 draft/in_progress；台账口径=启用且未处置卡片数量+原值；财务口径=期末净值；difference=ledger-finance；balanced/unbalanced）',
        params: reconciliationIdParamSchema,
        body: reconciliationActionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: reconciliationResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.computeReconciliation(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/fixed-assets/reconciliations/:id/close`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: {
        tags: TAGS,
        summary: '关闭对账单（balanced/unbalanced→closed；写 closed_by/at）',
        params: reconciliationIdParamSchema,
        body: reconciliationActionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: reconciliationResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.closeReconciliation(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/fixed-assets/reconciliations/:id/cancel`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: {
        tags: TAGS,
        summary: '取消对账单（非 closed/cancelled→cancelled）',
        params: reconciliationIdParamSchema,
        body: reconciliationActionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: reconciliationResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.cancelReconciliation(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
