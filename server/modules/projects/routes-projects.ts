/**
 * projects API 路由（薄入口：校验 → service → 统一响应包；不写 SQL、不写规则）。
 * 每条路由显式声明 config.permission（硬规则 4）与 zod schema。
 * 路径顺序：静态段（/key-projects、/tenders、子资源）在 :id 之前注册，避免被参数路由吞掉。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  createMilestoneBodySchema,
  createProjectBodySchema,
  createWeeklyReportBodySchema,
  emptyQuerySchema,
  keyProjectListResponseSchema,
  listKeyProjectsQuerySchema,
  listProjectsQuerySchema,
  milestoneParamSchema,
  milestoneResponseSchema,
  projectDetailResponseSchema,
  projectIdParamSchema,
  projectListResponseSchema,
  projectResponseSchema,
  projectStatusBodySchema,
  updateMilestoneBodySchema,
  updateProjectBodySchema,
  weeklyReportResponseSchema,
} from './schema.js';
import { errorResponses } from './schema-common.js';
import type { ProjectsService, RequestCtx } from './service.js';

export interface ProjectsRouteDeps {
  readonly projectsService: ProjectsService;
}

export function reqMeta(req: { ip?: string; headers: Record<string, unknown>; id: string }): RequestCtx {
  const idem = req.headers['idempotency-key'];
  return {
    ip: req.ip,
    requestId: req.id,
    idempotencyKey: typeof idem === 'string' && idem.trim() ? idem.trim().slice(0, 128) : undefined,
  };
}

const EMPTY_QUERY = { querystring: emptyQuerySchema } as const;
const TAGS = ['projects'];

export async function registerProjectsRoutes(app: AppServer, deps: ProjectsRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.projectsService;

  typed.get(
    `${API_PREFIX}/projects`,
    {
      config: { permission: PERMISSIONS.PROJECT_READ },
      schema: {
        tags: TAGS,
        summary: '项目台账列表（q 搜索 + 类型/状态/重点项目筛选 + 服务端分页；含进度与预警）',
        querystring: listProjectsQuerySchema,
        response: { 200: projectListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.list(requirePrincipal(req), q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.get(
    `${API_PREFIX}/projects/key-projects`,
    {
      config: { permission: PERMISSIONS.PROJECT_READ },
      schema: {
        tags: TAGS,
        summary: '重点项目监控列表（里程碑/进度/风险/预警；q + 状态/类型筛选 + 分页）',
        querystring: listKeyProjectsQuerySchema,
        response: { 200: keyProjectListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.listKeyProjects(requirePrincipal(req), q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/projects`,
    {
      config: { permission: PERMISSIONS.PROJECT_WRITE },
      schema: {
        tags: TAGS,
        summary: '新建项目（version=1；同事务审计/outbox）',
        body: createProjectBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: projectResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.create(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/projects/:id`,
    {
      config: { permission: PERMISSIONS.PROJECT_READ },
      schema: {
        tags: TAGS,
        summary: '项目详情（含里程碑列表与周报列表）',
        params: projectIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: projectDetailResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const detail = await svc.getDetail(requirePrincipal(req), req.params.id);
      return ok(detail);
    },
  );

  typed.put(
    `${API_PREFIX}/projects/:id`,
    {
      config: { permission: PERMISSIONS.PROJECT_WRITE },
      schema: {
        tags: TAGS,
        summary: '编辑项目（expectedVersion 乐观锁；已取消 422 只读）',
        params: projectIdParamSchema,
        body: updateProjectBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: projectResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.update(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/projects/:id/status`,
    {
      config: { permission: PERMISSIONS.PROJECT_WRITE },
      schema: {
        tags: TAGS,
        summary: '项目状态动作（start/pause/resume/complete/cancel；expectedVersion 乐观锁；同事务审计/outbox）',
        params: projectIdParamSchema,
        body: projectStatusBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: projectResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.changeStatus(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/projects/:id/milestones`,
    {
      config: { permission: PERMISSIONS.PROJECT_WRITE },
      schema: {
        tags: TAGS,
        summary: '新增项目里程碑（done 进度归一化 100、pending 归一化 0；同事务审计/outbox）',
        params: projectIdParamSchema,
        body: createMilestoneBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: milestoneResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createMilestone(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.put(
    `${API_PREFIX}/projects/:id/milestones/:milestoneId`,
    {
      config: { permission: PERMISSIONS.PROJECT_WRITE },
      schema: {
        tags: TAGS,
        summary: '更新里程碑（expectedVersion 乐观锁；项目终态 422）',
        params: milestoneParamSchema,
        body: updateMilestoneBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: milestoneResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.updateMilestone(requirePrincipal(req), req.params.id, req.params.milestoneId, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/projects/:id/weekly-reports`,
    {
      config: { permission: PERMISSIONS.PROJECT_WRITE },
      schema: {
        tags: TAGS,
        summary: '提交重点项目周报（仅重点项目；同一项目同一周唯一；同事务审计/outbox）',
        params: projectIdParamSchema,
        body: createWeeklyReportBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: weeklyReportResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.createWeeklyReport(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
