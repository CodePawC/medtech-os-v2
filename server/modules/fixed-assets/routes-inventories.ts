/**
 * fixed-assets 盘点单 API 路由（薄入口）：列表 / 新建 / 详情（含明细）/ 开始 / 登记明细 / 完成 / 取消。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  createInventoryBodySchema,
  emptyQuerySchema,
  inventoryActionBodySchema,
  inventoryDetailResponseSchema,
  inventoryIdParamSchema,
  inventoryItemCheckBodySchema,
  inventoryItemParamSchema,
  inventoryItemResponseSchema,
  inventoryListResponseSchema,
  inventoryResponseSchema,
  listInventoriesQuerySchema,
} from './schema.js';
import { errorResponses } from './schema-common.js';
import { reqMeta, type FixedAssetsRouteDeps } from './routes-kit.js';

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['fixed-assets'];

export async function registerInventoryRoutes(app: AppServer, deps: FixedAssetsRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.fixedAssetsService;

  typed.get(
    `${API_PREFIX}/fixed-assets/inventories`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: {
        tags: TAGS,
        summary: '固定资产盘点单列表（q 搜索 + 状态筛选 + 分页；含明细/已盘/差异计数）',
        querystring: listInventoriesQuerySchema,
        response: { 200: inventoryListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listInventories(requirePrincipal(req), q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/fixed-assets/inventories`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建固定资产盘点单（draft）',
        body: createInventoryBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: inventoryResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createInventory(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/fixed-assets/inventories/:id`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_READ },
      schema: {
        tags: TAGS,
        summary: '固定资产盘点单详情（含盘点明细列表）',
        params: inventoryIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: inventoryDetailResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const detail = await svc.getInventoryDetail(requirePrincipal(req), req.params.id);
      return ok(detail);
    },
  );

  typed.post(
    `${API_PREFIX}/fixed-assets/inventories/:id/start`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: {
        tags: TAGS,
        summary: '开始盘点（draft→in_progress；快照全部未处置卡片为明细，expected_department=使用科室，result=pending；已有明细跳过）',
        params: inventoryIdParamSchema,
        body: inventoryActionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: inventoryResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.startInventory(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.put(
    `${API_PREFIX}/fixed-assets/inventories/:id/items/:itemId`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: {
        tags: TAGS,
        summary: '登记盘点明细结果（仅盘点中；matched/mismatch/missing/surplus + 实际位置 + 备注）',
        params: inventoryItemParamSchema,
        body: inventoryItemCheckBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: inventoryItemResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.checkInventoryItem(requirePrincipal(req), req.params.id, req.params.itemId, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/fixed-assets/inventories/:id/complete`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: {
        tags: TAGS,
        summary: '完成盘点（in_progress→completed；全部明细须已登记结果；写 completed_by/at）',
        params: inventoryIdParamSchema,
        body: inventoryActionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: inventoryResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.completeInventory(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/fixed-assets/inventories/:id/cancel`,
    {
      config: { permission: PERMISSIONS.FIXED_ASSET_WRITE },
      schema: {
        tags: TAGS,
        summary: '取消盘点单（draft/in_progress→cancelled）',
        params: inventoryIdParamSchema,
        body: inventoryActionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: inventoryResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.cancelInventory(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
