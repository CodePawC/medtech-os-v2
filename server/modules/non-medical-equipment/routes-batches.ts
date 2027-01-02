/**
 * non-medical-equipment HTTP API 路由（入库批次，薄入口）：
 * - GET  /api/v2/non-medical-equipment/intake-batches              列表（q / status / supplierId / departmentId + 分页）
 * - POST /api/v2/non-medical-equipment/intake-batches              新建草稿批次
 * - GET  /api/v2/non-medical-equipment/intake-batches/:id          详情
 * - POST /api/v2/non-medical-equipment/intake-batches/:id/complete 完成（重算 item_count/total_amount）
 * - POST /api/v2/non-medical-equipment/intake-batches/:id/cancel   取消（已挂设备 422）
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  batchActionBodySchema,
  batchIdParamSchema,
  createBatchBodySchema,
  listBatchesQuerySchema,
} from './schema.js';
import { intakeBatchBodySchema } from './schema-intake.js';
import { emptyQuerySchema, errorResponses } from './schema-common.js';
import { batchListResponseSchema, batchResponseSchema } from './schema-views.js';
import { reqMeta, type NmeRouteDeps } from './routes-kit.js';

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['non-medical-equipment'];
const BASE = `${API_PREFIX}/non-medical-equipment/intake-batches`;

export async function registerNonMedicalEquipmentBatchRoutes(app: AppServer, deps: NmeRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.nonMedicalEquipmentService;

  typed.get(
    BASE,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ },
      schema: {
        tags: TAGS,
        summary: '非医设备入库批次列表（q 搜索 + 状态/供应商/科室筛选 + 服务端分页）',
        querystring: listBatchesQuerySchema,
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
    BASE,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建非医设备入库批次（草稿；批次编号唯一；同事务审计/outbox）',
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
    `${BASE}/:id`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ },
      schema: {
        tags: TAGS,
        summary: '非医设备入库批次详情',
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
    `${BASE}/:id/complete`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: {
        tags: TAGS,
        summary: '完成入库批次（重算 item_count/total_amount 并置 completed；仅 draft 可完成）',
        params: batchIdParamSchema,
        body: batchActionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: batchResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.completeBatch(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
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
        summary: '取消入库批次（仅 draft；已挂设备 422 LEDGER_INVALID_STATE）',
        params: batchIdParamSchema,
        body: batchActionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: batchResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.cancelBatch(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${BASE}/:id/intake`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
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
