/**
 * equipment 模块 HTTP API 路由（薄入口：校验 → service → 统一响应包；不写 SQL、不写规则）：
 * - GET  /api/v2/equipment                    医械台账列表（q / categoryId / departmentId / status + 分页）
 * - POST /api/v2/equipment                    新增医疗设备（0016 起独立 medical_equipment，无 asset_kind）
 * - GET  /api/v2/equipment/:id                设备详情（含分类/科室/供应商/责任人名称）
 * - PUT  /api/v2/equipment/:id                更新医疗设备（expectedVersion 乐观锁；状态变更同事务写履历）
 * - GET  /api/v2/equipment/:id/history        设备履历时间线
 * 每条路由显式声明 config.permission（硬规则 4）与 zod schema。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  createEquipmentBodySchema,
  emptyQuerySchema,
  equipmentHistoryResponseSchema,
  equipmentIdParamSchema,
  equipmentListResponseSchema,
  equipmentResponseSchema,
  errorResponses,
  listEquipmentQuerySchema,
  updateEquipmentBodySchema,
} from './schema.js';
import type { EquipmentService, RequestCtx } from './service.js';
import { registerEquipmentBatchRoutes } from './routes-batch.js';
import { registerEquipmentExportRoutes } from './routes-export.js';

export interface EquipmentRouteDeps {
  readonly equipmentService: EquipmentService;
}

function reqMeta(req: { ip?: string; headers: Record<string, unknown>; id: string }): RequestCtx {
  const idem = req.headers['idempotency-key'];
  return {
    ip: req.ip,
    requestId: req.id,
    idempotencyKey: typeof idem === 'string' && idem.trim() ? idem.trim().slice(0, 128) : undefined,
  };
}

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['equipment'];

export async function registerEquipmentRoutes(app: AppServer, deps: EquipmentRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.equipmentService;

  // 入库批次路由先注册，避免 /equipment/:id 抢占 /equipment/intake-batches*。
  await registerEquipmentBatchRoutes(app, deps);
  // CSV 导出路由必须在 /equipment/:id 之前注册，避免被 :id 抢占。
  await registerEquipmentExportRoutes(app, deps);

  typed.get(
    `${API_PREFIX}/equipment`,
    {
      config: { permission: PERMISSIONS.EQUIPMENT_READ },
      schema: {
        tags: TAGS,
        summary: '医械台账列表（q 搜索 + 分类/科室/状态筛选 + 服务端分页）',
        querystring: listEquipmentQuerySchema,
        response: { 200: equipmentListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.list(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/equipment`,
    {
      config: { permission: PERMISSIONS.EQUIPMENT_WRITE },
      schema: {
        tags: TAGS,
        summary: '新增医疗设备（同事务写履历 + 审计/outbox）',
        body: createEquipmentBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: equipmentResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.create(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/equipment/:id`,
    {
      config: { permission: PERMISSIONS.EQUIPMENT_READ },
      schema: {
        tags: TAGS,
        summary: '设备详情（含分类/科室/供应商/责任人名称）',
        params: equipmentIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: equipmentResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.get(req.params.id);
      return ok({ item });
    },
  );

  typed.put(
    `${API_PREFIX}/equipment/:id`,
    {
      config: { permission: PERMISSIONS.EQUIPMENT_WRITE },
      schema: {
        tags: TAGS,
        summary: '更新医疗设备（expectedVersion 乐观锁；状态变更/信息更新同事务写履历）',
        params: equipmentIdParamSchema,
        body: updateEquipmentBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: equipmentResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.update(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/equipment/:id/history`,
    {
      config: { permission: PERMISSIONS.EQUIPMENT_READ },
      schema: {
        tags: TAGS,
        summary: '设备履历时间线（按时间正序；每版本一条）',
        params: equipmentIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: equipmentHistoryResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const items = await svc.history(req.params.id);
      return ok({ items }, { page: 1, pageSize: items.length, total: items.length });
    },
  );
}
