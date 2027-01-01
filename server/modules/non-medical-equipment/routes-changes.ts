/**
 * non-medical-equipment HTTP API 路由（设备变动单，薄入口）：
 * - GET  /api/v2/non-medical-equipment/changes              列表（q / equipmentId / changeType / status + 分页）
 * - POST /api/v2/non-medical-equipment/changes              新建（pending）
 * - GET  /api/v2/non-medical-equipment/changes/:id          详情
 * - POST /api/v2/non-medical-equipment/changes/:id/approve  批准并同事务执行（写设备履历）
 * - POST /api/v2/non-medical-equipment/changes/:id/reject   驳回（仅 pending）
 * - POST /api/v2/non-medical-equipment/changes/:id/cancel   取消（仅 pending）
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  changeDecisionBodySchema,
  changeIdParamSchema,
  createChangeBodySchema,
  listChangesQuerySchema,
} from './schema.js';
import { emptyQuerySchema, errorResponses } from './schema-common.js';
import { changeListResponseSchema, changeResponseSchema } from './schema-views.js';
import { reqMeta, type NmeRouteDeps } from './routes-kit.js';

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['non-medical-equipment'];
const BASE = `${API_PREFIX}/non-medical-equipment/changes`;

export async function registerNonMedicalEquipmentChangeRoutes(app: AppServer, deps: NmeRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.nonMedicalEquipmentService;

  typed.get(
    BASE,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ },
      schema: {
        tags: TAGS,
        summary: '非医设备变动单列表（q 搜索 + 设备/类型/状态筛选 + 服务端分页）',
        querystring: listChangesQuerySchema,
        response: { 200: changeListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listChanges(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    BASE,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建非医设备变动单（pending；类型 transfer/assign/return/repair/scrap/dispose）',
        body: createChangeBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: changeResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createChange(requirePrincipal(req), req.body, reqMeta(req));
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
        summary: '非医设备变动单详情',
        params: changeIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: changeResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.getChange(req.params.id);
      return ok({ item });
    },
  );

  typed.post(
    `${BASE}/:id/approve`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: {
        tags: TAGS,
        summary: '批准变动单（pending→approved 同事务执行设备字段变更并写履历）',
        params: changeIdParamSchema,
        body: changeDecisionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: changeResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.approveChange(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${BASE}/:id/reject`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: {
        tags: TAGS,
        summary: '驳回变动单（仅 pending→rejected）',
        params: changeIdParamSchema,
        body: changeDecisionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: changeResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.rejectChange(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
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
        summary: '取消变动单（仅 pending→cancelled）',
        params: changeIdParamSchema,
        body: changeDecisionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: changeResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.cancelChange(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
