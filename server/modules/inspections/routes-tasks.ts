/**
 * inspections 模块 HTTP API 路由（巡检任务）：/api/v2/inspections/tasks*。
 * 每条路由显式声明 config.permission（硬规则 4）与 zod schema。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  cancelTaskBodySchema,
  completeTaskBodySchema,
  createTaskBodySchema,
  errorResponses,
  listTasksQuerySchema,
  startTaskBodySchema,
  taskIdParamSchema,
  taskListResponseSchema,
  taskResponseSchema,
} from './schema.js';
import type { InspectionsService } from './service.js';
import { EMPTY_QUERY, INSPECTION_TAGS, reqMeta } from './route-kit.js';

export async function registerInspectionsTaskRoutes(app: AppServer, svc: InspectionsService): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const TAGS = INSPECTION_TAGS;

  // ---------- 巡检任务 ----------
  typed.get(
    `${API_PREFIX}/inspections/tasks`,
    {
      config: { permission: PERMISSIONS.INSPECTION_READ },
      schema: {
        tags: TAGS,
        summary: '巡检任务列表（q 搜索 + 状态/设备/巡检人/计划筛选 + 服务端分页）',
        querystring: listTasksQuerySchema,
        response: { 200: taskListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listTasks(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/inspections/tasks`,
    {
      config: { permission: PERMISSIONS.INSPECTION_WRITE },
      schema: {
        tags: TAGS,
        summary: '创建巡检任务（可关联启用中计划复制巡检项；status=pending；version=1）',
        body: createTaskBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: taskResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createTask(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/inspections/tasks/:id`,
    {
      config: { permission: PERMISSIONS.INSPECTION_READ },
      schema: {
        tags: TAGS,
        summary: '巡检任务详情（含巡检项结果）',
        params: taskIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: taskResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.getTask(req.params.id);
      return ok({ item });
    },
  );

  typed.post(
    `${API_PREFIX}/inspections/tasks/:id/start`,
    {
      config: { permission: PERMISSIONS.INSPECTION_WRITE },
      schema: {
        tags: TAGS,
        summary: '开始巡检（pending → in_progress；expectedVersion 乐观锁）',
        params: taskIdParamSchema,
        body: startTaskBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: taskResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.startTask(requirePrincipal(req), req.params.id, req.body.expectedVersion, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/inspections/tasks/:id/complete`,
    {
      config: { permission: PERMISSIONS.INSPECTION_WRITE },
      schema: {
        tags: TAGS,
        summary: '完成巡检（in_progress → completed；提交全部巡检项结果；必检项不可标记不适用）',
        params: taskIdParamSchema,
        body: completeTaskBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: taskResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.completeTask(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/inspections/tasks/:id/cancel`,
    {
      config: { permission: PERMISSIONS.INSPECTION_WRITE },
      schema: {
        tags: TAGS,
        summary: '取消巡检任务（pending/in_progress → cancelled；expectedVersion 乐观锁）',
        params: taskIdParamSchema,
        body: cancelTaskBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: taskResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.cancelTask(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
