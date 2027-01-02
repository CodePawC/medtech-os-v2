/**
 * non-medical-equipment HTTP API 路由（设备台账，薄入口：校验 → service → 统一响应包；不写 SQL、不写规则）：
 * - GET  /api/v2/non-medical-equipment               列表（q / categoryId / departmentId / status + 分页）
 * - GET  /api/v2/non-medical-equipment/export        导出 CSV（同列表筛选口径，不分页；shared/csv 清洗/转义/BOM/下载头）
 * - POST /api/v2/non-medical-equipment               新增（同事务写履历 + 审计/outbox）
 * - GET  /api/v2/non-medical-equipment/:id           详情
 * - PUT  /api/v2/non-medical-equipment/:id           更新（expectedVersion 乐观锁；同事务写履历）
 * - POST /api/v2/non-medical-equipment/:id/status    状态变更（状态机；同事务写履历）
 * - GET  /api/v2/non-medical-equipment/:id/history   履历时间线
 * 每条路由显式声明 config.permission（硬规则 4）与 zod schema。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import { z } from 'zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  createEquipmentBodySchema,
  equipmentIdParamSchema,
  equipmentStatusBodySchema,
  exportEquipmentQuerySchema,
  listEquipmentQuerySchema,
  updateEquipmentBodySchema,
} from './schema.js';
import { emptyQuerySchema, errorResponses } from './schema-common.js';
import {
  equipmentHistoryResponseSchema,
  equipmentListResponseSchema,
  equipmentResponseSchema,
} from './schema-views.js';
import { reqMeta, type NmeRouteDeps } from './routes-kit.js';

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['non-medical-equipment'];

export async function registerNonMedicalEquipmentRoutes(app: AppServer, deps: NmeRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.nonMedicalEquipmentService;

  typed.get(
    `${API_PREFIX}/non-medical-equipment`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ },
      schema: {
        tags: TAGS,
        summary: '非医设备台账列表（q 搜索 + 分类/科室/状态筛选 + 服务端分页）',
        querystring: listEquipmentQuerySchema,
        response: { 200: equipmentListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listEquipment(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.get(
    `${API_PREFIX}/non-medical-equipment/export`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ },
      schema: {
        tags: TAGS,
        summary: '非医设备台账 CSV 导出（同列表筛选口径 q/分类/科室/状态，不分页；UTF-8 BOM + 公式注入清洗 + attachment 下载头）',
        querystring: exportEquipmentQuerySchema,
        response: { 200: z.string(), ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.exportEquipment(req.query);
      for (const [k, v] of Object.entries(out.headers)) reply.header(k, v);
      return reply.send(out.body);
    },
  );

  typed.post(
    `${API_PREFIX}/non-medical-equipment`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: {
        tags: TAGS,
        summary: '新增非医设备（分类须为 non_medical 且启用；同事务写履历 + 审计/outbox）',
        body: createEquipmentBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: equipmentResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createEquipment(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/non-medical-equipment/:id`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ },
      schema: {
        tags: TAGS,
        summary: '非医设备详情（含分类/科室/供应商/责任人/批次名称）',
        params: equipmentIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: equipmentResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.getEquipment(req.params.id);
      return ok({ item });
    },
  );

  typed.put(
    `${API_PREFIX}/non-medical-equipment/:id`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: {
        tags: TAGS,
        summary: '更新非医设备（expectedVersion 乐观锁；状态变更同事务写履历）',
        params: equipmentIdParamSchema,
        body: updateEquipmentBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: equipmentResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.updateEquipment(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/non-medical-equipment/:id/status`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: {
        tags: TAGS,
        summary: '非医设备状态变更（状态机校验；同事务写履历 + 审计/outbox）',
        params: equipmentIdParamSchema,
        body: equipmentStatusBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: equipmentResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.changeEquipmentStatus(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/non-medical-equipment/:id/history`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ },
      schema: {
        tags: TAGS,
        summary: '非医设备履历时间线（每版本一条）',
        params: equipmentIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: equipmentHistoryResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const items = await svc.equipmentHistory(req.params.id);
      return ok({ items }, { page: 1, pageSize: items.length, total: items.length });
    },
  );
}
