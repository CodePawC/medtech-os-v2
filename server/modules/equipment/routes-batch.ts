/**
 * equipment 入库批次 HTTP API 路由（薄入口：校验 → service → 统一响应包；不写 SQL、不写规则）：
 * - GET  /api/v2/equipment/intake-batches                 批次列表（q / status + 分页）
 * - POST /api/v2/equipment/intake-batches                 新建草稿批次（batchNo 可省略自动生成）
 * - GET  /api/v2/equipment/intake-batches/:id             批次详情
 * - POST /api/v2/equipment/intake-batches/:id/complete    完成批次（仅 draft；重算 item_count/total_amount）
 * - POST /api/v2/equipment/intake-batches/:id/cancel      取消批次（仅 draft；已关联设备 422 LEDGER_INVALID_STATE）
 * - POST /api/v2/equipment/intake-batches/:id/intake      批量入库（rows 数组；单事务整批原子，任一行失败 422 + 行号/字段）
 * 注意：本文件路由必须在 /api/v2/equipment/:id 之前注册（routes.ts 先调用 registerEquipmentBatchRoutes）。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  batchIdParamSchema,
  batchListQuerySchema,
  batchListResponseSchema,
  batchResponseSchema,
  cancelBatchBodySchema,
  completeBatchBodySchema,
  createBatchBodySchema,
  intakeBatchBodySchema,
} from './schema-batch.js';
import { emptyQuerySchema, errorResponses } from './schema.js';
import type { EquipmentService, RequestCtx } from './service.js';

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

export async function registerEquipmentBatchRoutes(app: AppServer, deps: EquipmentRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.equipmentService;

  typed.get(
    `${API_PREFIX}/equipment/intake-batches`,
    {
      config: { permission: PERMISSIONS.EQUIPMENT_READ },
      schema: {
        tags: TAGS,
        summary: '医械入库批次列表（q 搜索批次号/备注/供应商/科室 + 状态筛选 + 服务端分页）',
        querystring: batchListQuerySchema,
        response: { 200: batchListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listBatches(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/equipment/intake-batches`,
    {
      config: { permission: PERMISSIONS.EQUIPMENT_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建医械入库批次（batchNo 可省略自动生成；version=1；同事务审计/outbox）',
        body: createBatchBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: batchResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createBatch(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/equipment/intake-batches/:id`,
    {
      config: { permission: PERMISSIONS.EQUIPMENT_READ },
      schema: {
        tags: TAGS,
        summary: '医械入库批次详情（含供应商/科室/创建人名称、设备数量与合计金额）',
        params: batchIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: batchResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.getBatch(req.params.id);
      return ok({ item });
    },
  );

  typed.post(
    `${API_PREFIX}/equipment/intake-batches/:id/complete`,
    {
      config: { permission: PERMISSIONS.EQUIPMENT_WRITE },
      schema: {
        tags: TAGS,
        summary: '完成医械入库批次（仅草稿可完成；重算 item_count/total_amount；expectedVersion 乐观锁）',
        params: batchIdParamSchema,
        body: completeBatchBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: batchResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const meta = reqMeta(req);
      const ctx: RequestCtx = { ...meta, idempotencyKey: meta.idempotencyKey ?? req.body._idempotencyKey };
      const out = await svc.completeBatch(requirePrincipal(req), req.params.id, req.body.expectedVersion, req.body.comment, ctx);
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/equipment/intake-batches/:id/cancel`,
    {
      config: { permission: PERMISSIONS.EQUIPMENT_WRITE },
      schema: {
        tags: TAGS,
        summary: '取消医械入库批次（仅草稿可取消；已关联设备返回 422 LEDGER_INVALID_STATE）',
        params: batchIdParamSchema,
        body: cancelBatchBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: batchResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const meta = reqMeta(req);
      const ctx: RequestCtx = { ...meta, idempotencyKey: meta.idempotencyKey ?? req.body._idempotencyKey };
      const out = await svc.cancelBatch(requirePrincipal(req), req.params.id, req.body.expectedVersion, req.body.comment, ctx);
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/equipment/intake-batches/:id/intake`,
    {
      config: { permission: PERMISSIONS.EQUIPMENT_WRITE },
      schema: {
        tags: TAGS,
        summary: '批量入库（rows 数组；单事务整批原子，任一行失败返回 422 含行号/字段错误且不产生部分数据）',
        params: batchIdParamSchema,
        body: intakeBatchBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: batchResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.intakeBatch(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
