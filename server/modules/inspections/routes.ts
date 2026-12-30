/**
 * inspections 模块 HTTP API 路由（薄入口：校验 → service → 统一响应包；不写 SQL、不写规则）：
 * 巡检计划：GET/POST /api/v2/inspections/plans、GET/PUT /api/v2/inspections/plans/:id、POST /api/v2/inspections/plans/:id/status
 * 巡检任务：GET/POST /api/v2/inspections/tasks、GET /api/v2/inspections/tasks/:id、POST /api/v2/inspections/tasks/:id/{start,complete,cancel}
 * 风险待办：GET/POST /api/v2/inspection-risks、GET /api/v2/inspection-risks/:id、GET /api/v2/inspection-risks/:id/logs、
 *   POST /api/v2/inspection-risks/:id/{start,rectify,verify,close}
 * 每条路由显式声明 config.permission（硬规则 4）与 zod schema。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  createPlanBodySchema,
  emptyQuerySchema,
  errorResponses,
  listPlansQuerySchema,
  planIdParamSchema,
  planListResponseSchema,
  planResponseSchema,
  planStatusBodySchema,
  updatePlanBodySchema,
} from './schema.js';
import type { RequestCtx, InspectionsService } from './service.js';
import { registerInspectionsTaskRoutes } from './routes-tasks.js';
import { registerInspectionRiskRoutes } from './routes-risks.js';

export interface InspectionsRouteDeps {
  readonly inspectionsService: InspectionsService;
}

export function reqMeta(req: { ip?: string; headers: Record<string, unknown>; id: string }): RequestCtx {
  const idem = req.headers['idempotency-key'];
  return {
    ip: req.ip,
    requestId: req.id,
    idempotencyKey: typeof idem === 'string' && idem.trim() ? idem.trim().slice(0, 128) : undefined,
  };
}

export const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
export const INSPECTION_TAGS = ['inspections'];

export async function registerInspectionsRoutes(app: AppServer, deps: InspectionsRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.inspectionsService;
  const TAGS = INSPECTION_TAGS;

  // ---------- 巡检计划 ----------
  typed.get(
    `${API_PREFIX}/inspections/plans`,
    {
      config: { permission: PERMISSIONS.INSPECTION_READ },
      schema: {
        tags: TAGS,
        summary: '巡检计划列表（q 搜索 + 状态/周期/设备筛选 + 服务端分页）',
        querystring: listPlansQuerySchema,
        response: { 200: planListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listPlans(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/inspections/plans`,
    {
      config: { permission: PERMISSIONS.INSPECTION_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建巡检计划（version=1；同事务审计/outbox）',
        body: createPlanBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: planResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createPlan(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/inspections/plans/:id`,
    {
      config: { permission: PERMISSIONS.INSPECTION_READ },
      schema: {
        tags: TAGS,
        summary: '巡检计划详情（含巡检项）',
        params: planIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: planResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.getPlan(req.params.id);
      return ok({ item });
    },
  );

  typed.put(
    `${API_PREFIX}/inspections/plans/:id`,
    {
      config: { permission: PERMISSIONS.INSPECTION_WRITE },
      schema: {
        tags: TAGS,
        summary: '编辑巡检计划（替换巡检项；expectedVersion 乐观锁）',
        params: planIdParamSchema,
        body: updatePlanBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: planResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.updatePlan(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/inspections/plans/:id/status`,
    {
      config: { permission: PERMISSIONS.INSPECTION_WRITE },
      schema: {
        tags: TAGS,
        summary: '启用/停用巡检计划（expectedVersion 乐观锁）',
        params: planIdParamSchema,
        body: planStatusBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: planResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.setPlanStatus(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  await registerInspectionsTaskRoutes(app, svc);
  await registerInspectionRiskRoutes(app, svc);
}
