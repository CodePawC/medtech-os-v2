/**
 * fixed-assets 固定资产卡片 API 路由（薄入口）：
 * 列表 / CSV 导出 / 新建 / 详情（含折旧明细）/ 编辑 / 状态变更 / 履历 / 折旧计提 / 批量折旧 / 折旧明细列表。
 * 每条路由显式声明 config.permission 与 zod schema。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import { z } from 'zod';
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
  assetStatusBodySchema,
  batchDepreciateBodySchema,
  batchDepreciateResponseSchema,
  createAssetBodySchema,
  depreciateBodySchema,
  depreciationListResponseSchema,
  depreciationResponseSchema,
  emptyQuerySchema,
  exportAssetsQuerySchema,
  historyListResponseSchema,
  listAssetsQuerySchema,
  updateAssetBodySchema,
} from './schema.js';
import { errorResponses } from './schema-common.js';
import { reqMeta, type FixedAssetsRouteDeps } from './routes-kit.js';

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['fixed-assets'];

export async function registerCardRoutes(app: AppServer, deps: FixedAssetsRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.fixedAssetsService;

  typed.get(
    `${API_PREFIX}/fixed-assets`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: {
        tags: TAGS,
        summary: '固定资产台账卡片列表（q 搜索 + 分类/状态/使用科室筛选 + 服务端分页；含累计折旧/净值）',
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
    `${API_PREFIX}/fixed-assets`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建固定资产卡片（card_no 留空自动生成；同事务写履历 action=create + 审计/outbox）',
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

  typed.post(
    `${API_PREFIX}/fixed-assets/depreciations/batch`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: {
        tags: TAGS,
        summary: '批量计提月度折旧（锁定全部未处置卡片逐卡计提/跳过；单事务全部成功或全部回滚；返回 { period, total, accrued, skipped, items }；幂等重放原样返回）',
        body: batchDepreciateBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: batchDepreciateResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.depreciateBatch(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/fixed-assets/export`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: {
        tags: TAGS,
        summary: '固定资产台账 CSV 导出（同列表筛选口径 q/分类/状态/使用科室，不分页；UTF-8 BOM + 公式注入清洗 + attachment 下载头）',
        querystring: exportAssetsQuerySchema,
        response: { 200: z.string(), ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.exportAssets(requirePrincipal(req), req.query);
      for (const [k, v] of Object.entries(out.headers)) reply.header(k, v);
      return reply.send(out.body);
    },
  );

  typed.get(
    `${API_PREFIX}/fixed-assets/:id`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: {
        tags: TAGS,
        summary: '固定资产卡片详情（含折旧计提明细列表）',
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
    `${API_PREFIX}/fixed-assets/:id`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: {
        tags: TAGS,
        summary: '编辑固定资产卡片（净值=原值-累计折旧且不得为负；已处置 422 只读；expectedVersion 乐观锁；同事务写履历）',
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

  typed.post(
    `${API_PREFIX}/fixed-assets/:id/status`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: {
        tags: TAGS,
        summary: '变更固定资产状态（在用/闲置/待报废/已处置；已处置终态只读；expectedVersion 乐观锁；同事务写履历）',
        params: assetIdParamSchema,
        body: assetStatusBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: assetResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.changeAssetStatus(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/fixed-assets/:id/history`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: {
        tags: TAGS,
        summary: '固定资产卡片履历时间线（只追加；按 decided_at, id 升序）',
        params: assetIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: historyListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const history = await svc.getAssetHistory(requirePrincipal(req), req.params.id);
      return ok(history);
    },
  );

  typed.post(
    `${API_PREFIX}/fixed-assets/:id/depreciate`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: {
        tags: TAGS,
        summary: '计提月度折旧（同资产同期间唯一；已处置/已提足 422；期间不得早于启用月份；同步更新卡片累计折旧/净值/version 并写履历）',
        params: assetIdParamSchema,
        body: depreciateBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: depreciationResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.depreciate(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/fixed-assets/:id/depreciations`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: {
        tags: TAGS,
        summary: '固定资产折旧计提明细列表（按期间倒序）',
        params: assetIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: depreciationListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const items = await svc.listAssetDepreciations(requirePrincipal(req), req.params.id);
      return ok({ items }, { page: 1, pageSize: items.length, total: items.length });
    },
  );
}
