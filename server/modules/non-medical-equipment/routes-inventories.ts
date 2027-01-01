/**
 * non-medical-equipment HTTP API 路由（盘点单与盘点明细，薄入口）：
 * - GET  /api/v2/non-medical-equipment/inventories                          列表（q / status / departmentId + 分页）
 * - POST /api/v2/non-medical-equipment/inventories                          新建（draft）
 * - GET  /api/v2/non-medical-equipment/inventories/:id                      详情（含 items 明细）
 * - POST /api/v2/non-medical-equipment/inventories/:id/start                开始（draft→in_progress 生成快照明细）
 * - PUT  /api/v2/non-medical-equipment/inventories/:id/items/:itemId        明细登记（仅 in_progress）
 * - POST /api/v2/non-medical-equipment/inventories/:id/complete             完成（in_progress→completed；不自动改设备）
 * - POST /api/v2/non-medical-equipment/inventories/:id/cancel               取消（draft/in_progress）
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  createInventoryBodySchema,
  inventoryActionBodySchema,
  inventoryIdParamSchema,
  inventoryItemParamSchema,
  inventoryItemUpdateBodySchema,
  listInventoriesQuerySchema,
} from './schema.js';
import { emptyQuerySchema, errorResponses } from './schema-common.js';
import {
  inventoryDetailResponseSchema,
  inventoryItemResponseSchema,
  inventoryListResponseSchema,
  inventoryResponseSchema,
} from './schema-views.js';
import { reqMeta, type NmeRouteDeps } from './routes-kit.js';

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['non-medical-equipment'];
const BASE = `${API_PREFIX}/non-medical-equipment/inventories`;

export async function registerNonMedicalEquipmentInventoryRoutes(app: AppServer, deps: NmeRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.nonMedicalEquipmentService;

  typed.get(
    BASE,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ },
      schema: {
        tags: TAGS,
        summary: '非医设备盘点单列表（q 搜索 + 状态/科室筛选 + 服务端分页；含明细计数）',
        querystring: listInventoriesQuerySchema,
        response: { 200: inventoryListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listInventories(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    BASE,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建非医设备盘点单（草稿；departmentId 可空表示全部未处置设备）',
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
    `${BASE}/:id`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ },
      schema: {
        tags: TAGS,
        summary: '非医设备盘点单详情（含盘点明细 items 与计数）',
        params: inventoryIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: inventoryDetailResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const inventory = await svc.getInventory(req.params.id);
      const items = await svc.inventoryItems(req.params.id);
      return ok({ item: { ...inventory, items } });
    },
  );

  typed.post(
    `${BASE}/:id/start`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: {
        tags: TAGS,
        summary: '开始盘点（draft→in_progress，按科室或全部未处置设备快照生成明细；已有明细跳过）',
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
    `${BASE}/:id/items/:itemId`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: {
        tags: TAGS,
        summary: '登记盘点明细（result/actualLocation/remark；仅 in_progress；记录 checked_by/checked_at）',
        params: inventoryItemParamSchema,
        body: inventoryItemUpdateBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: inventoryItemResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.checkInventoryItem(
        requirePrincipal(req),
        req.params.id,
        String(req.params.itemId),
        req.body,
        reqMeta(req),
      );
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${BASE}/:id/complete`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: {
        tags: TAGS,
        summary: '完成盘点（in_progress→completed，写 completed_by/completed_at；不自动改设备）',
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
    `${BASE}/:id/cancel`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: {
        tags: TAGS,
        summary: '取消盘点单（仅 draft/in_progress）',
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
