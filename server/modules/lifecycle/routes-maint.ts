/**
 * lifecycle HTTP API 路由（维保）：/api/v2/lifecycle/maintenance/{plans,records}*。
 * 薄入口：校验 → service → 统一响应包；每条路由显式声明 config.permission 与 zod schema。
 */
import { z } from 'zod';
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  actionBodySchema,
  activeStatusBodySchema,
  createMaintenanceRecordBodySchema,
  errorResponses,
  listMaintenancePlansQuerySchema,
  listMaintenanceRecordsQuerySchema,
  maintenancePlanBodySchema,
  maintenancePlanListResponseSchema,
  maintenancePlanResponseSchema,
  maintenanceRecordListResponseSchema,
  maintenanceRecordResponseSchema,
  mrIdSchema,
  mpIdSchema,
  updateMaintenancePlanBodySchema,
} from './schema.js';
import type { LifecycleService } from './service.js';
import { EMPTY_QUERY, LIFECYCLE_TAGS, reqMeta } from './route-kit.js';

const mpParams = z.object({ id: mpIdSchema });
const mrParams = z.object({ id: mrIdSchema });

export async function registerLifecycleMaintRoutes(app: AppServer, svc: LifecycleService): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const TAGS = LIFECYCLE_TAGS;
  const base = `${API_PREFIX}/lifecycle/maintenance`;

  // ---------- 维保计划 ----------
  typed.get(
    `${base}/plans`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_READ },
      schema: {
        tags: TAGS,
        summary: '维保计划列表（q 搜索 + 状态/频次/设备筛选 + 服务端分页）',
        querystring: listMaintenancePlansQuerySchema,
        response: { 200: maintenancePlanListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listMaintenancePlans(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${base}/plans`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建维保计划（version=1；同事务审计/outbox）',
        body: maintenancePlanBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: maintenancePlanResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createMaintenancePlan(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${base}/plans/:id`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_READ },
      schema: {
        tags: TAGS,
        summary: '维保计划详情（含超期标记 overdue）',
        params: mpParams,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: maintenancePlanResponseSchema, ...errorResponses },
      },
    },
    async (req) => ok({ item: await svc.getMaintenancePlan(req.params.id) }),
  );

  typed.put(
    `${base}/plans/:id`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '编辑维保计划（expectedVersion 乐观锁）',
        params: mpParams,
        body: updateMaintenancePlanBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: maintenancePlanResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.updateMaintenancePlan(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${base}/plans/:id/status`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '启用/停用维保计划（active ↔ inactive；expectedVersion 乐观锁）',
        params: mpParams,
        body: activeStatusBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: maintenancePlanResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.setMaintenancePlanStatus(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  // ---------- 维保记录 ----------
  typed.get(
    `${base}/records`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_READ },
      schema: {
        tags: TAGS,
        summary: '维保记录列表（q 搜索 + 状态/设备/计划筛选 + 服务端分页）',
        querystring: listMaintenanceRecordsQuerySchema,
        response: { 200: maintenanceRecordListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listMaintenanceRecords(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${base}/records`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '登记维保记录（status=completed；更新计划下次到期日；同事务审计/outbox）',
        body: createMaintenanceRecordBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: maintenanceRecordResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createMaintenanceRecord(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${base}/records/:id`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_READ },
      schema: {
        tags: TAGS,
        summary: '维保记录详情',
        params: mrParams,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: maintenanceRecordResponseSchema, ...errorResponses },
      },
    },
    async (req) => ok({ item: await svc.getMaintenanceRecord(req.params.id) }),
  );

  typed.post(
    `${base}/records/:id/cancel`,
    {
      config: { permission: PERMISSIONS.LIFECYCLE_WRITE },
      schema: {
        tags: TAGS,
        summary: '作废维保记录（completed → cancelled；expectedVersion 乐观锁）',
        params: mrParams,
        body: actionBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: maintenanceRecordResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.cancelMaintenanceRecord(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
