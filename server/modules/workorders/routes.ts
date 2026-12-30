/**
 * workorders 模块 HTTP API 路由（薄入口：校验 → service → 统一响应包；不写 SQL、不写规则）：
 * - GET  /api/v2/workorders                    工单列表（q / status / priority / equipmentId / assignedTo + 分页）
 * - POST /api/v2/workorders                    报修（创建工单 pending_dispatch；version=1；同事务审计/outbox）
 * - GET  /api/v2/workorders/:id                工单详情
 * - PUT  /api/v2/workorders/:id                编辑工单（仅待派工；expectedVersion 乐观锁）
 * - GET  /api/v2/workorders/:id/history        工单流转历史
 * - POST /api/v2/workorders/:id/dispatch       派工（pending_dispatch → dispatched；workorder:dispatch）
 * - POST /api/v2/workorders/:id/accept         接单（dispatched → accepted）
 * - POST /api/v2/workorders/:id/arrive         到场（accepted → arrived）
 * - POST /api/v2/workorders/:id/complete       完工（arrived → completed）
 * - POST /api/v2/workorders/:id/clinical-accept 临床验收（completed → clinically_accepted）
 * - POST /api/v2/workorders/:id/close          关闭（clinically_accepted → closed）
 * - POST /api/v2/workorders/:id/cancel         取消（待派工/已派工/已接单/已到场 → cancelled）
 * 每条路由显式声明 config.permission（硬规则 4）与 zod schema。
 */
import type { ZodTypeProvider } from '@fastify/type-provider-zod';
import type { AppServer } from '../../shared/types.js';
import { ok } from '../../shared/response.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { requirePrincipal } from '../../shared/request-auth.js';
import { API_PREFIX } from '../../config/constants.js';
import {
  acceptWorkorderBodySchema,
  arriveWorkorderBodySchema,
  cancelWorkorderBodySchema,
  clinicalAcceptWorkorderBodySchema,
  closeWorkorderBodySchema,
  completeWorkorderBodySchema,
  createWorkorderBodySchema,
  dispatchWorkorderBodySchema,
  emptyQuerySchema,
  errorResponses,
  listWorkordersQuerySchema,
  updateWorkorderBodySchema,
  workorderHistoryResponseSchema,
  workorderIdParamSchema,
  workorderListResponseSchema,
  workorderResponseSchema,
} from './schema.js';
import type { RequestCtx, WorkordersService } from './service.js';

export interface WorkordersRouteDeps {
  readonly workordersService: WorkordersService;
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
const TAGS = ['workorders'];

export async function registerWorkordersRoutes(app: AppServer, deps: WorkordersRouteDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const svc = deps.workordersService;

  typed.get(
    `${API_PREFIX}/workorders`,
    {
      config: { permission: PERMISSIONS.WORKORDER_READ },
      schema: {
        tags: TAGS,
        summary: '工单列表（q 搜索 + 状态/优先级/设备/派工对象筛选 + 服务端分页）',
        querystring: listWorkordersQuerySchema,
        response: { 200: workorderListResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const q = req.query;
      const { items, total } = await svc.list(q);
      return ok({ items }, { page: q.page, pageSize: q.pageSize, total });
    },
  );

  typed.post(
    `${API_PREFIX}/workorders`,
    {
      config: { permission: PERMISSIONS.WORKORDER_WRITE },
      schema: {
        tags: TAGS,
        summary: '报修（创建工单 pending_dispatch；version=1；同事务审计/outbox）',
        body: createWorkorderBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: workorderResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.create(requirePrincipal(req), req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.get(
    `${API_PREFIX}/workorders/:id`,
    {
      config: { permission: PERMISSIONS.WORKORDER_READ },
      schema: {
        tags: TAGS,
        summary: '工单详情',
        params: workorderIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: workorderResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const item = await svc.get(req.params.id);
      return ok({ item });
    },
  );

  typed.get(
    `${API_PREFIX}/workorders/:id/history`,
    {
      config: { permission: PERMISSIONS.WORKORDER_READ },
      schema: {
        tags: TAGS,
        summary: '工单流转历史（按时间正序）',
        params: workorderIdParamSchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: workorderHistoryResponseSchema, ...errorResponses },
      },
    },
    async (req) => {
      const items = await svc.history(req.params.id);
      return ok({ items });
    },
  );

  typed.put(
    `${API_PREFIX}/workorders/:id`,
    {
      config: { permission: PERMISSIONS.WORKORDER_WRITE },
      schema: {
        tags: TAGS,
        summary: '编辑工单（仅待派工可编辑；expectedVersion 乐观锁）',
        params: workorderIdParamSchema,
        body: updateWorkorderBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: workorderResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.update(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/workorders/:id/dispatch`,
    {
      config: { permission: PERMISSIONS.WORKORDER_DISPATCH },
      schema: {
        tags: TAGS,
        summary: '派工（仅待派工可派工；expectedVersion 乐观锁；同事务审计/outbox）',
        params: workorderIdParamSchema,
        body: dispatchWorkorderBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: workorderResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.dispatch(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/workorders/:id/accept`,
    {
      config: { permission: PERMISSIONS.WORKORDER_WRITE },
      schema: {
        tags: TAGS,
        summary: '接单（仅已派工可接单；expectedVersion 乐观锁；同事务审计/outbox）',
        params: workorderIdParamSchema,
        body: acceptWorkorderBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: workorderResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.accept(requirePrincipal(req), req.params.id, req.body.expectedVersion, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/workorders/:id/arrive`,
    {
      config: { permission: PERMISSIONS.WORKORDER_WRITE },
      schema: {
        tags: TAGS,
        summary: '到场（仅已接单可到场；expectedVersion 乐观锁；同事务审计/outbox）',
        params: workorderIdParamSchema,
        body: arriveWorkorderBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: workorderResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.arrive(requirePrincipal(req), req.params.id, req.body.expectedVersion, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/workorders/:id/complete`,
    {
      config: { permission: PERMISSIONS.WORKORDER_WRITE },
      schema: {
        tags: TAGS,
        summary: '完工（仅已到场可完工；expectedVersion 乐观锁；同事务审计/outbox）',
        params: workorderIdParamSchema,
        body: completeWorkorderBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: workorderResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.complete(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/workorders/:id/clinical-accept`,
    {
      config: { permission: PERMISSIONS.WORKORDER_WRITE },
      schema: {
        tags: TAGS,
        summary: '临床验收（仅已完工可验收；expectedVersion 乐观锁；同事务审计/outbox）',
        params: workorderIdParamSchema,
        body: clinicalAcceptWorkorderBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: workorderResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.clinicalAccept(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/workorders/:id/close`,
    {
      config: { permission: PERMISSIONS.WORKORDER_WRITE },
      schema: {
        tags: TAGS,
        summary: '关闭工单（仅临床已验收可关闭；expectedVersion 乐观锁；同事务审计/outbox）',
        params: workorderIdParamSchema,
        body: closeWorkorderBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: workorderResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.close(requirePrincipal(req), req.params.id, req.body.expectedVersion, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );

  typed.post(
    `${API_PREFIX}/workorders/:id/cancel`,
    {
      config: { permission: PERMISSIONS.WORKORDER_WRITE },
      schema: {
        tags: TAGS,
        summary: '取消工单（待派工/已派工/已接单/已到场可取消；expectedVersion 乐观锁）',
        params: workorderIdParamSchema,
        body: cancelWorkorderBodySchema,
        querystring: EMPTY_QUERY.querystring,
        response: { 200: workorderResponseSchema, ...errorResponses },
      },
    },
    async (req, reply) => {
      const out = await svc.cancel(requirePrincipal(req), req.params.id, req.body, reqMeta(req));
      reply.header('Idempotency-Replayed', out.replayed ? 'true' : 'false');
      return ok({ item: out.item });
    },
  );
}
